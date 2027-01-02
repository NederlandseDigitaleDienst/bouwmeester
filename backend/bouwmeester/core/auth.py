"""OIDC authentication helpers.

When ``OIDC_ISSUER`` is configured the module validates Bearer tokens against
the Keycloak (or any OIDC-compatible) provider.  When it is *not* configured
(local development) the dependency simply returns ``None`` so the rest of the
application can run without authentication.
"""

from __future__ import annotations

import logging
import time
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

import httpx
from authlib.integrations.starlette_client import OAuth
from authlib.jose import JsonWebKey
from authlib.jose import jwt as authlib_jwt
from authlib.jose.errors import JoseError
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.async_cache import AsyncTTLCache
from bouwmeester.core.config import Settings, get_settings
from bouwmeester.core.database import get_db
from bouwmeester.core.personal_api_key import PERSON_KEY
from bouwmeester.core.query_utils import find_person_by_email, normalize_email
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail

logger = logging.getLogger(__name__)

# Throttle last_seen_at updates: at most once per 60s per person per worker.
_LAST_SEEN_THROTTLE_SECONDS = 60
_LAST_SEEN_MAX_ENTRIES = 2000
_last_seen_updated: dict[str, float] = {}

# Revalidate the access token against Keycloak at most every 5 minutes.
_TOKEN_REVALIDATION_INTERVAL = 300

# Grace period: if Keycloak is unreachable, allow recently-validated sessions
# for up to this many seconds beyond the last successful validation.
_NETWORK_ERROR_GRACE_SECONDS = 120

# Shared httpx client for outbound OIDC requests (connection pooling).
_http_client: httpx.AsyncClient | None = None


def get_http_client() -> httpx.AsyncClient:
    """Return a shared httpx.AsyncClient, creating it on first call."""
    global _http_client  # noqa: PLW0603
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(timeout=10)
    return _http_client


async def close_http_client() -> None:
    """Close the shared httpx client (called during app shutdown)."""
    global _http_client  # noqa: PLW0603
    if _http_client and not _http_client.is_closed:
        await _http_client.aclose()
        _http_client = None


def require_https(url: str, label: str) -> bool:
    """Return True if the URL uses HTTPS.  Log a warning and return False otherwise."""
    if url.startswith("https://"):
        return True
    logger.warning("%s is not HTTPS, refusing to send credentials: %s", label, url)
    return False


def _get_discovery_url(settings: Settings) -> str:
    """Return the OIDC discovery URL from settings.

    Prefers ``OIDC_DISCOVERY_URL`` (set by ZAD platform), falls back to
    constructing it from ``OIDC_ISSUER``.
    """
    if settings.OIDC_DISCOVERY_URL:
        return settings.OIDC_DISCOVERY_URL
    return f"{settings.OIDC_ISSUER.rstrip('/')}/.well-known/openid-configuration"


# ---------------------------------------------------------------------------
# Cached OIDC discovery metadata & JWKS keys (1-hour TTL each)
# ---------------------------------------------------------------------------

_oidc_cache: AsyncTTLCache[dict[str, Any]] = AsyncTTLCache(ttl=3600)
_jwks_cache: AsyncTTLCache[Any] = AsyncTTLCache(ttl=3600)


async def get_oidc_metadata(settings: Settings) -> dict[str, Any] | None:
    """Return cached OIDC discovery metadata, fetching if stale."""
    if not settings.OIDC_ISSUER:
        return None

    cached = _oidc_cache.get_if_fresh()
    if cached is not None:
        return cached

    async with _oidc_cache.lock:
        cached = _oidc_cache.get_if_fresh()
        if cached is not None:
            return cached

        url = _get_discovery_url(settings)
        if not require_https(url, "OIDC discovery URL"):
            return None
        client = get_http_client()
        resp = await client.get(url)
        resp.raise_for_status()
        metadata = resp.json()
        _oidc_cache.set(metadata)
        return metadata


async def get_jwks(settings: Settings) -> Any | None:
    """Return cached JWKS key set, fetching if stale."""
    cached = _jwks_cache.get_if_fresh()
    if cached is not None:
        return cached

    async with _jwks_cache.lock:
        cached = _jwks_cache.get_if_fresh()
        if cached is not None:
            return cached

        metadata = await get_oidc_metadata(settings)
        if not metadata:
            return None

        jwks_uri = metadata.get("jwks_uri")
        if not jwks_uri:
            return None

        if not require_https(jwks_uri, "JWKS URI"):
            return None

        client = get_http_client()
        try:
            resp = await client.get(jwks_uri)
            resp.raise_for_status()
            keys = JsonWebKey.import_key_set(resp.json())
            _jwks_cache.set(keys)
            return keys
        except (httpx.HTTPError, Exception) as exc:
            logger.warning("Failed to fetch JWKS: %s", exc)
            return _jwks_cache.get_stale()  # Return stale keys if available


def validate_jwt_locally(
    token: str,
    jwks: Any,
    settings: Settings,
) -> dict[str, Any] | None:
    """Validate a JWT access token locally using cached JWKS keys.

    Returns the decoded claims on success, or ``None`` if validation fails.
    """
    try:
        claims = authlib_jwt.decode(token, jwks)
        claims.validate()

        # Verify issuer matches our configured OIDC_ISSUER.
        if claims.get("iss") != settings.OIDC_ISSUER:
            logger.debug(
                "JWT issuer mismatch: %s != %s",
                claims.get("iss"),
                settings.OIDC_ISSUER,
            )
            return None

        # Verify audience — the token must be intended for this client.
        # Keycloak puts the client_id in ``azp`` (authorized party) for
        # access tokens and in ``aud`` for ID tokens.
        aud = claims.get("aud")
        azp = claims.get("azp")
        client_id = settings.OIDC_CLIENT_ID

        # ``aud`` can be a string or a list.
        aud_list = [aud] if isinstance(aud, str) else (aud or [])
        if client_id not in aud_list and azp != client_id:
            logger.debug(
                "JWT audience mismatch: aud=%s, azp=%s, expected=%s",
                aud,
                azp,
                client_id,
            )
            return None

        return dict(claims)
    except (JoseError, KeyError, ValueError) as exc:
        # KeyError and ValueError: a key of another type, or an unknown key id.
        logger.debug("Local JWT validation failed: %s", exc)
        return None


# ---------------------------------------------------------------------------
# OAuth / OIDC client singleton
# ---------------------------------------------------------------------------

_oauth: OAuth | None = None


def get_oauth(settings: Settings | None = None) -> OAuth | None:
    """Return the global :class:`OAuth` instance, creating it on first call.

    Returns ``None`` when OIDC is not configured.
    """
    global _oauth  # noqa: PLW0603
    if _oauth is not None:
        return _oauth

    if settings is None:
        settings = get_settings()

    if not settings.OIDC_ISSUER:
        return None

    _oauth = OAuth()

    _oauth.register(
        name="keycloak",
        client_id=settings.OIDC_CLIENT_ID,
        client_secret=settings.OIDC_CLIENT_SECRET,
        server_metadata_url=_get_discovery_url(settings),
        client_kwargs={
            "scope": "openid email profile",
            "code_challenge_method": "S256",
        },
    )

    return _oauth


# ---------------------------------------------------------------------------
# Helper: find or create Person from OIDC claims
# ---------------------------------------------------------------------------


async def _ensure_email_linked(db: AsyncSession, person_id: UUID, email: str) -> None:
    """Add email to person_email if not already present (is_default=False)."""
    email = normalize_email(email)

    existing = await db.execute(
        select(PersonEmail).where(func.lower(PersonEmail.email) == email)
    )
    existing_row = existing.scalars().first()
    if existing_row is not None:
        if existing_row.person_id != person_id:
            logger.warning(
                "Email %s already linked to person %s, not to %s",
                email,
                existing_row.person_id,
                person_id,
            )
        return
    try:
        async with db.begin_nested():
            db.add(PersonEmail(person_id=person_id, email=email, is_default=False))
            await db.flush()
    except IntegrityError:
        pass  # Concurrent insert — ignore (savepoint already rolled back)


async def _requested_naam(
    db: AsyncSession, email: str, email_verified: bool
) -> str | None:
    """The name someone wrote in their own approved access request.

    The name from the login is put together by the identity provider, which can
    drop the infix ("van der").  What people wrote themselves is right.
    """
    from bouwmeester.models.access_request import AccessRequest

    if not email_verified:
        return None
    naam = await db.scalar(
        select(AccessRequest.naam)
        .where(
            func.lower(AccessRequest.email) == email,
            AccessRequest.status == "approved",
        )
        .order_by(AccessRequest.requested_at.desc())
        .limit(1)
    )
    return (naam or "").strip() or None


async def get_or_create_person(
    db: AsyncSession,
    sub: str,
    email: str,
    name: str,
    email_verified: bool = False,
) -> Person:
    """Return existing ``Person`` by ``oidc_subject``, or create a new one.

    Handles race conditions where two concurrent requests might try to
    create the same person simultaneously.

    Only links an existing Person by email if ``email_verified`` is True,
    to prevent account takeover via unverified email claims.
    """
    # The ZAD realm marks SSO Rijk addresses verified (trustEmail on the
    # broker) and only admins create local accounts, so a real login always
    # arrives with email_verified=true.
    email = normalize_email(email)

    stmt = select(Person).where(Person.oidc_subject == sub)
    result = await db.execute(stmt)
    person = result.scalar_one_or_none()

    if person is not None:
        # Only an address the IdP vouched for becomes the login address.
        if email_verified:
            if person.oidc_email != email:
                person.oidc_email = email
                await db.flush()
            await _ensure_email_linked(db, person.id, email)
        return person

    email_owner = await find_person_by_email(db, email)

    # Link to an existing Person only on a verified email, and only if that
    # Person is not already bound to another identity.
    if email_owner is not None and email_verified:
        if email_owner.oidc_subject is None:
            email_owner.oidc_subject = sub
            email_owner.oidc_email = email
            if name and not email_owner.naam:
                email_owner.naam = name
            await db.flush()
            await db.refresh(email_owner)
            return email_owner
        logger.warning(
            "Verified email %s belongs to person %s with another OIDC subject; "
            "creating a separate person for subject %s",
            email,
            email_owner.id,
            sub,
        )
    elif email_owner is not None:
        logger.warning(
            "Unverified email %s belongs to person %s; not linking subject %s",
            email,
            email_owner.id,
            sub,
        )

    # Create a brand-new Person.  It only claims the email address when
    # nobody holds it yet; a duplicate can be merged by an admin later.
    # Savepoints keep a lost race from rolling back the whole request.
    try:
        async with db.begin_nested():
            person = Person(
                naam=await _requested_naam(db, email, email_verified) or name or email,
                email=email,
                oidc_subject=sub,
                oidc_email=email if email_verified else None,
            )
            db.add(person)
            await db.flush()
    except IntegrityError:
        # A concurrent login with the same subject won; use its row.
        result = await db.execute(select(Person).where(Person.oidc_subject == sub))
        return result.scalar_one()
    if email_owner is None:
        try:
            async with db.begin_nested():
                db.add(PersonEmail(person_id=person.id, email=email, is_default=True))
                await db.flush()
        except IntegrityError:
            pass  # claimed concurrently by someone else; keep the person
    await db.refresh(person)
    return person


# ---------------------------------------------------------------------------
# Token validation + refresh
# ---------------------------------------------------------------------------


async def _try_refresh_token(
    session: dict[str, Any],
    settings: Settings,
) -> bool:
    """Attempt to refresh the access token using the stored refresh_token.

    Updates the session in-place on success.  Returns ``True`` if successful.
    """
    refresh_token = session.get("refresh_token")
    if not refresh_token:
        return False

    metadata = await get_oidc_metadata(settings)
    if not metadata:
        return False

    token_url = metadata.get("token_endpoint")
    if not token_url:
        return False

    if not require_https(token_url, "Token endpoint"):
        return False

    client = get_http_client()
    try:
        resp = await client.post(
            token_url,
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
                "client_id": settings.OIDC_CLIENT_ID,
                "client_secret": settings.OIDC_CLIENT_SECRET,
            },
        )
        if resp.status_code != 200:
            logger.info("Token refresh failed with status %d", resp.status_code)
            return False

        tokens = resp.json()
        session["access_token"] = tokens["access_token"]
        if "refresh_token" in tokens:
            session["refresh_token"] = tokens["refresh_token"]
        if "id_token" in tokens:
            session["id_token"] = tokens["id_token"]
        session["token_validated_at"] = time.time()
        logger.debug("Token refreshed successfully")
        return True
    except httpx.HTTPError as exc:
        logger.warning("Token refresh HTTP error: %s", exc)
        return False


async def validate_session_token(
    session: dict[str, Any],
    settings: Settings,
) -> bool:
    """Validate the session's access token against Keycloak.

    Uses a cached validation timestamp to avoid hitting Keycloak on every
    request.  If the token is expired, attempts a refresh first.

    Returns ``True`` if the session is valid, ``False`` if it should be
    rejected (session will be cleared).
    """
    access_token = session.get("access_token")
    if not access_token:
        return False

    # Skip revalidation if recently validated.
    validated_at = session.get("token_validated_at")
    recently_validated = (
        validated_at and (time.time() - validated_at) < _TOKEN_REVALIDATION_INTERVAL
    )
    if recently_validated:
        return True

    # Try local JWT validation first (no network call).
    jwks = await get_jwks(settings)
    if jwks:
        claims = validate_jwt_locally(access_token, jwks, settings)
        if claims:
            session["token_validated_at"] = time.time()
            return True
        # Local validation failed — token might be expired or keys rotated.
        # Fall through to userinfo check / refresh.

    metadata = await get_oidc_metadata(settings)
    if not metadata:
        return False

    userinfo_url = metadata.get("userinfo_endpoint")
    if not userinfo_url:
        return False

    if not require_https(userinfo_url, "Userinfo endpoint"):
        return False

    client = get_http_client()
    try:
        resp = await client.get(
            userinfo_url,
            headers={"Authorization": f"Bearer {access_token}"},
        )
    except httpx.HTTPError as exc:
        logger.warning("Token validation HTTP error: %s", exc)
        # Network error — only allow if validated within the grace period.
        if validated_at and (time.time() - validated_at) < _NETWORK_ERROR_GRACE_SECONDS:
            logger.info("Keycloak unreachable, allowing session within grace period")
            return True
        logger.warning(
            "Keycloak unreachable and grace period expired, rejecting session"
        )
        return False

    if resp.status_code == 200:
        session["token_validated_at"] = time.time()
        return True

    # Token is invalid/expired at Keycloak — try refresh.
    if await _try_refresh_token(session, settings):
        return True

    # Refresh also failed — session is dead.
    logger.info("Token invalid and refresh failed, clearing session")
    session.clear()
    return False


async def validate_bearer_token(token: str, settings: Settings) -> dict | None:
    """Validate a Bearer token from the ``Authorization`` header.

    Stricter than a session token: it must be a JWT that validates locally
    against our issuer *and* our client (``aud``/``azp``), and its email
    must be on the whitelist.  There is no userinfo fallback, because
    userinfo accepts any token of any client in the realm.
    """
    from bouwmeester.core.whitelist import is_email_allowed

    jwks = await get_jwks(settings)
    if not jwks:
        return None
    claims = validate_jwt_locally(token, jwks, settings)
    if not claims:
        return None
    if not is_email_allowed(claims.get("email") or ""):
        logger.warning("Bearer token rejected: email not on whitelist")
        return None
    return claims


async def _validate_token(request: Request, settings: Settings) -> dict | None:
    """Validate the Bearer token or session access token.

    Checks in order:
    1. ``Authorization: Bearer`` header (for API clients)
    2. ``request.session["access_token"]`` (for browser sessions)

    For session-based tokens, if the token is expired this function attempts
    a refresh before giving up — mirroring the behaviour of
    :func:`validate_session_token`.

    Returns the userinfo claims dict on success, or ``None`` when no token is
    present.  Raises ``HTTPException(401)`` when the token is invalid.
    """
    # 1. Check Authorization header
    auth_header = request.headers.get("Authorization")
    token: str | None = None
    is_bearer = False
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.removeprefix("Bearer ").strip() or None
        is_bearer = token is not None

    # 2. Fall back to session token
    session: dict | None = None
    if token is None:
        session = getattr(request, "session", None) or request.scope.get("session", {})
        token = session.get("access_token") if session else None

    if not token:
        return None

    if is_bearer:
        return await validate_bearer_token(token, settings)

    # Try local JWT validation first (avoids network call).
    jwks = await get_jwks(settings)
    if jwks:
        claims = validate_jwt_locally(token, jwks, settings)
        if claims:
            return claims

    # Fall back to userinfo endpoint.
    metadata = await get_oidc_metadata(settings)
    if not metadata:
        return None

    userinfo_url = metadata.get("userinfo_endpoint")
    if not userinfo_url:
        return None

    if not require_https(userinfo_url, "Userinfo endpoint"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="OIDC userinfo endpoint is not HTTPS",
        )

    client = get_http_client()
    try:
        resp = await client.get(
            userinfo_url,
            headers={"Authorization": f"Bearer {token}"},
        )
        if resp.status_code == 200:
            return resp.json()

        # Token invalid/expired — try refresh for session-based tokens.
        if not is_bearer and session and session.get("refresh_token"):
            if await _try_refresh_token(session, settings):
                # Re-validate with the refreshed token.
                new_token = session.get("access_token")
                if new_token:
                    resp2 = await client.get(
                        userinfo_url,
                        headers={"Authorization": f"Bearer {new_token}"},
                    )
                    if resp2.status_code == 200:
                        return resp2.json()

        # All attempts failed — clear auth keys (preserve CSRF and other state).
        if session and "access_token" in session:
            for key in (
                "access_token",
                "refresh_token",
                "id_token",
                "_oidc_last_validated",
            ):
                session.pop(key, None)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
        )
    except httpx.HTTPError as exc:
        logger.warning("OIDC token validation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token validation failed",
        ) from exc


# ---------------------------------------------------------------------------
# Token revocation (best-effort, for logout)
# ---------------------------------------------------------------------------


async def revoke_tokens(
    settings: Settings,
    access_token: str | None = None,
    refresh_token: str | None = None,
) -> None:
    """Revoke access and/or refresh tokens at Keycloak (best-effort).

    Failures are logged but never raised — logout should always succeed locally.
    """
    if not access_token and not refresh_token:
        return

    metadata = await get_oidc_metadata(settings)
    if not metadata:
        return

    # Use the revocation_endpoint from discovery, or fall back to the
    # standard Keycloak revocation path.
    revocation_url = metadata.get(
        "revocation_endpoint",
        f"{settings.OIDC_ISSUER.rstrip('/')}/protocol/openid-connect/revoke",
    )

    if not require_https(revocation_url, "Revocation endpoint"):
        return

    client = get_http_client()
    for token_value, token_type in [
        (refresh_token, "refresh_token"),
        (access_token, "access_token"),
    ]:
        if not token_value:
            continue
        try:
            resp = await client.post(
                revocation_url,
                data={
                    "token": token_value,
                    "token_type_hint": token_type,
                    "client_id": settings.OIDC_CLIENT_ID,
                    "client_secret": settings.OIDC_CLIENT_SECRET,
                },
            )
            if resp.status_code != 200:
                logger.info(
                    "Token revocation returned %d for %s", resp.status_code, token_type
                )
        except httpx.HTTPError as exc:
            logger.warning("Token revocation failed for %s: %s", token_type, exc)


# ---------------------------------------------------------------------------
# FastAPI dependencies
# ---------------------------------------------------------------------------


async def _person_from_api_key(
    request: Request,
    db: AsyncSession,
) -> Person | None:
    """Resolve the current request to a :class:`Person` via API key.

    The middleware already validated the key and stored the person's UUID in
    ``request.scope["_api_key_person_id"]``.  We load the Person by PK
    (fast, no re-hashing needed).
    """
    person_id = request.scope.get("_api_key_person_id")
    if person_id is None:
        return None

    person = await db.get(Person, person_id)
    # Double-check the person is still active and is an agent (race guard).
    if person is not None and person.is_active and person.is_agent:
        return person
    return None


async def _person_from_personal_key(
    request: Request, db: AsyncSession
) -> Person | None:
    """The person whose personal key the middleware accepted.

    Never falls through to another way of logging in.  The transaction becomes
    read-only: a key reads, also when a route turns out to write.
    """
    person_id = request.scope.get(PERSON_KEY)
    if person_id is None:
        return None
    await db.execute(text("SET TRANSACTION READ ONLY"))
    person = await db.get(Person, person_id)
    if person is None or not person.is_active or person.is_agent:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Ongeldige API-sleutel"
        )
    return person


async def _person_from_claims(
    db: AsyncSession,
    claims: dict[str, Any],
) -> Person | None:
    """Extract OIDC claims and resolve to a :class:`Person`.

    Returns ``None`` if required claims (``sub``, ``email``) are missing.
    """
    sub: str = claims.get("sub", "")
    email: str = claims.get("email", "")
    name: str = claims.get("name", claims.get("preferred_username", ""))
    email_verified: bool = claims.get("email_verified", False)

    if not sub or not email:
        return None

    return await get_or_create_person(
        db, sub=sub, email=email, name=name, email_verified=email_verified
    )


def is_webauthn_session(session: dict) -> bool:
    """Return True if the session dict represents a WebAuthn-only session."""
    return bool(session.get("webauthn_session") and session.get("person_db_id"))


def is_webauthn_session_expired(session: dict, ttl_seconds: int) -> bool:
    """Return True if the WebAuthn session has exceeded the given TTL.

    Should only be called after :func:`is_webauthn_session` returns True.
    """
    created_at = session.get("webauthn_created_at")
    if not created_at:
        return True
    return (time.time() - created_at) > ttl_seconds


async def _person_from_webauthn_session(
    request: Request,
    db: AsyncSession,
) -> Person | None:
    """Resolve the current request to a :class:`Person` via WebAuthn session.

    WebAuthn-only sessions store ``person_db_id`` in the session (no OIDC
    tokens).  The middleware has already validated the session; we just need
    to load the Person by PK.
    """
    session = getattr(request, "session", None) or request.scope.get("session", {})
    if not session or not is_webauthn_session(session):
        return None

    person_id_str = session.get("person_db_id")
    if not person_id_str:
        return None

    try:
        person_id = UUID(person_id_str)
    except (ValueError, AttributeError):
        return None

    person = await db.get(Person, person_id)
    if person is not None and person.is_active:
        return person
    return None


async def _touch_last_seen(db: AsyncSession, person: Person) -> None:
    """Update ``last_seen_at`` with throttling (≤1 write/60s/person/worker).

    The throttle timestamp is recorded *after* flush so that a rolled-back
    transaction doesn't suppress the next retry.  Errors are swallowed —
    failing to record activity must never break authentication.
    """
    now = time.monotonic()
    key = str(person.id)
    last = _last_seen_updated.get(key, 0.0)
    if (now - last) < _LAST_SEEN_THROTTLE_SECONDS:
        return
    try:
        person.last_seen_at = datetime.now(UTC)
        await db.flush()
    except Exception:
        logger.warning(
            "Failed to update last_seen_at for person %s", key, exc_info=True
        )
        await db.rollback()
        return
    _last_seen_updated[key] = time.monotonic()
    # Evict oldest entries if the throttle dict grows too large.
    if len(_last_seen_updated) > _LAST_SEEN_MAX_ENTRIES:
        oldest = min(_last_seen_updated, key=_last_seen_updated.get)  # type: ignore[arg-type]
        del _last_seen_updated[oldest]


# Cookie set by the frontend's dev-mode person picker.  Only read when no
# identity provider is configured, which Settings refuses outside local dev.
DEV_PERSON_COOKIE = "bm_dev_person"


async def _dev_person(request: Request, db: AsyncSession) -> Person | None:
    raw = request.cookies.get(DEV_PERSON_COOKIE)
    if not raw:
        return None
    try:
        person = await db.get(Person, UUID(raw))
    except ValueError:
        return None
    return person if person is not None and person.is_active else None


# Set on the scope by code of our own that runs a route for a person who is not
# logged in here (the assistant in Mattermost). A client cannot set a scope key.
ACTING_PERSON_KEY = "_acting_person_id"


async def _acting_person(request: Request, db: AsyncSession) -> Person | None:
    """The person a call inside the process is made for.

    Never falls through to another way of logging in: no person here would mean
    "allow everything" in local development.
    """
    person_id = request.scope.get(ACTING_PERSON_KEY)
    if person_id is None:
        return None
    person = await db.get(Person, person_id)
    if person is None or not person.is_active or person.is_agent:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Niet ingelogd"
        )
    return person


async def _resolve_user(
    request: Request,
    db: AsyncSession,
    settings: Settings,
) -> Person | None:
    """Common auth chain: API key → WebAuthn session → OIDC (or dev pick).

    Returns the authenticated :class:`Person` or ``None`` if no valid
    authentication method was found.
    """
    # 0. A call for someone from inside the process. It does not count as being
    # seen: that says when they were last logged in.
    person = await _acting_person(request, db)
    if person is not None:
        return person

    # 1. Personal key. Not being seen either: a key only works for who logged in
    # lately, so it must not keep itself alive.
    person = await _person_from_personal_key(request, db)
    if person is not None:
        return person

    # 1b. API key of an agent (works with or without OIDC).
    person = await _person_from_api_key(request, db)
    if person is not None:
        await _touch_last_seen(db, person)
        return person

    # 2. WebAuthn session auth.
    # Not being seen: a passkey does not ask the identity provider whether the
    # account still exists, so it must not keep itself (or a key) alive.
    person = await _person_from_webauthn_session(request, db)
    if person is not None:
        return person

    # 3. No identity provider: local development.  The person picked in the
    # frontend's dev picker stands in for a login, so local testing runs with
    # that person's real rights.  Without a pick everything is allowed.
    if not settings.OIDC_ISSUER:
        return await _dev_person(request, db)

    # 4. OIDC auth.

    claims = await _validate_token(request, settings)
    if claims is None:
        return None

    person = await _person_from_claims(db, claims)
    # As for a key and a passkey: a profile that is switched off lets nobody in.
    if person is None or not person.is_active:
        return None
    await _touch_last_seen(db, person)
    return person


async def get_current_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Person:
    """Dependency that requires a valid token (API key, OIDC, or WebAuthn).

    Checks API key first, then WebAuthn session, then OIDC.  In development
    mode without OIDC and without an API key this raises 401 — prefer
    :func:`get_optional_user` for endpoints that should also work
    unauthenticated.
    """
    person = await _resolve_user(request, db, settings)
    if person is not None:
        return person
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required",
    )


async def get_optional_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Person | None:
    """Dependency that returns the current user when authenticated, or ``None``.

    Checks API key first, then WebAuthn session, then OIDC.  If none are
    present/configured, returns ``None`` (dev mode).

    With OIDC configured, ``None`` is only returned on public routes.  Many
    handlers treat ``None`` as "dev mode, allow everything", so a request
    that got past the middleware but maps to no Person (e.g. a token
    without an ``email`` claim) must be rejected here instead of silently
    running as that dev-mode user.
    """
    person = await _resolve_user(request, db, settings)
    if person is None and settings.OIDC_ISSUER:
        from bouwmeester.middleware.auth_required import is_public_path

        if not is_public_path(request.url.path):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Niet ingelogd",
            )
    return person


# Type aliases for convenient use in route signatures.
#
# NOTE ON AUTHORIZATION:
# - CurrentUser: raises 401 when OIDC is not configured.  Use this to
#   **enforce** authentication (blocks unauthenticated access).
# - OptionalUser: returns None when OIDC is not configured (dev mode).
#   It does NOT enforce authentication — it only provides identity context
#   so handlers can apply authorization logic (e.g. prevent sender spoofing)
#   when a user *is* authenticated.  All endpoints currently use OptionalUser
#   so the app keeps working in dev without an OIDC provider.  When deployed
#   behind the Keycloak gateway, every request carries a valid token and
#   OptionalUser returns the authenticated Person.
# - AdminUser / SuperAdminUser: see core.permissions (they build on the
#   PermissionContext).
CurrentUser = Annotated[Person, Depends(get_current_user)]
OptionalUser = Annotated[Person | None, Depends(get_optional_user)]


def effective_person_id(
    current_user: Person | None,
    person_id: UUID | None = None,
) -> UUID:
    """Return the authenticated user's ID, falling back to *person_id* in dev mode.

    When OIDC is active *current_user* is always set and the query-param is
    ignored — this prevents impersonation.  In dev mode (no OIDC,
    *current_user* is ``None``) the explicit *person_id* is accepted so
    local development keeps working without an identity provider.
    """
    if current_user is not None:
        return current_user.id
    if person_id is not None:
        return person_id
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="person_id is required when not authenticated",
    )
