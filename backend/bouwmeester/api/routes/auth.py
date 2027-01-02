"""Auth routes -- OIDC login/callback/logout/status/onboarding/access requests."""

from __future__ import annotations

import logging
import time
from datetime import UTC, date, datetime
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import (
    CurrentUser,
    get_oauth,
    get_or_create_person,
    is_webauthn_session,
    is_webauthn_session_expired,
    revoke_tokens,
    validate_session_token,
)
from bouwmeester.core.config import Settings, get_settings
from bouwmeester.core.database import get_db
from bouwmeester.core.onboarding import get_feature, get_pending_onboarding_features
from bouwmeester.core.org_context import build_org_context
from bouwmeester.core.query_utils import normalize_email
from bouwmeester.core.rate_limit import InMemoryRateLimiter
from bouwmeester.core.whitelist import is_email_allowed
from bouwmeester.models.access_request import AccessRequest
from bouwmeester.models.onboarding_dismissal import OnboardingDismissal
from bouwmeester.models.org_placement_request import OrgPlacementRequest
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.repositories.person import PersonRepository
from bouwmeester.schema.access_request import (
    AccessRequestCreate,
    AccessRequestStatusResponse,
)
from bouwmeester.schema.person import (
    KloptDitRequest,
    KloptDitResponse,
    OnboardingDismissRequest,
    OnboardingRequest,
    PersonDetailResponse,
)
from bouwmeester.services.app_gebruik import today_nl
from bouwmeester.services.eigen_leiding import teams_with_leaders
from bouwmeester.services.notification_service import NotificationService
from bouwmeester.services.werkgever import checked_werkgever

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

# Rate limiter for auth endpoints (login/callback/logout).
_rate_limiter = InMemoryRateLimiter(window=60, max_requests=30)


# ---------------------------------------------------------------------------
# GET /login -- redirect to Keycloak authorization page
# ---------------------------------------------------------------------------


@router.get("/login")
async def login(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    """Redirect the user to the OIDC provider login page."""
    _rate_limiter.check(request)
    oauth = get_oauth(settings)
    if oauth is None:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="OIDC is not configured",
        )

    # Build callback URI from settings to prevent Host header manipulation.
    backend_url = settings.BACKEND_URL
    redirect_uri = f"{backend_url}/api/auth/callback"
    return await oauth.keycloak.authorize_redirect(request, redirect_uri)


# ---------------------------------------------------------------------------
# GET /callback -- handle OIDC redirect after login
# ---------------------------------------------------------------------------


@router.get("/callback")
async def callback(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    """Handle the OIDC callback.

    Exchanges the authorization code for tokens, stores them in the
    server-side session, and redirects the user to the frontend.
    """
    _rate_limiter.check(request)
    oauth = get_oauth(settings)
    if oauth is None:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="OIDC is not configured",
        )

    token = await oauth.keycloak.authorize_access_token(request)

    # Rotate the session ID to prevent session fixation attacks.
    # Clear the old session and populate a fresh one (the session middleware
    # will detect the clear + re-population and issue a new session ID).
    session = request.session
    session.clear()

    session["access_token"] = token.get("access_token")
    session["refresh_token"] = token.get("refresh_token")
    session["id_token"] = token.get("id_token")
    # Mark session as needing a new ID (picked up by session middleware).
    session["_rotate"] = True

    # Extract user info for quick access.
    userinfo = token.get("userinfo", {})
    if userinfo:
        session["person_sub"] = userinfo.get("sub", "")
        session["person_email"] = userinfo.get("email", "")
        session["person_email_verified"] = bool(userinfo.get("email_verified"))
        session["person_name"] = userinfo.get(
            "name", userinfo.get("preferred_username", "")
        )

    logger.info("OIDC login successful for %s", session.get("person_email", "?"))

    return RedirectResponse(url=settings.FRONTEND_URL, status_code=302)


# ---------------------------------------------------------------------------
# GET /logout -- clear session and redirect to Keycloak logout
# ---------------------------------------------------------------------------


@router.get("/logout")
async def logout(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    """Clear local session state and redirect to the OIDC end-session endpoint."""
    _rate_limiter.check(request)
    id_token = request.session.get("id_token")
    access_token = request.session.get("access_token")
    refresh_token = request.session.get("refresh_token")

    # Clear all session data.
    request.session.clear()

    if not settings.OIDC_ISSUER:
        return RedirectResponse(url=settings.FRONTEND_URL, status_code=302)

    # Best-effort token revocation (don't block logout on failure).
    await revoke_tokens(
        settings=settings,
        access_token=access_token,
        refresh_token=refresh_token,
    )

    # Build the OIDC end-session URL.
    end_session_url = (
        f"{settings.OIDC_ISSUER.rstrip('/')}/protocol/openid-connect/logout"
    )

    params: dict[str, str] = {
        "post_logout_redirect_uri": settings.FRONTEND_URL,
        "client_id": settings.OIDC_CLIENT_ID,
    }
    if id_token:
        params["id_token_hint"] = id_token

    return RedirectResponse(
        url=f"{end_session_url}?{urlencode(params)}", status_code=302
    )


def _get_session_dismissed(request: Request) -> set[str]:
    """Return the set of onboarding feature keys dismissed in this session."""
    return set(request.session.get("onboarding_dismissed", []))


async def _current_eenheden(db: AsyncSession, person_id: UUID) -> list[dict]:
    """The eenheden someone is placed in, also when the end date is known."""
    rows = await db.execute(
        select(OrganisatieEenheid.id, OrganisatieEenheid.naam, OrganisatieEenheid.type)
        .join(
            PersonOrganisatieEenheid,
            PersonOrganisatieEenheid.organisatie_eenheid_id == OrganisatieEenheid.id,
        )
        .where(
            PersonOrganisatieEenheid.person_id == person_id,
            or_(
                PersonOrganisatieEenheid.eind_datum.is_(None),
                PersonOrganisatieEenheid.eind_datum >= date.today(),
            ),
        )
        .order_by(OrganisatieEenheid.naam)
    )
    return [{"id": str(r.id), "naam": r.naam, "type": r.type} for r in rows]


# ---------------------------------------------------------------------------
# GET /status -- check auth status (used by frontend on load)
# ---------------------------------------------------------------------------


@router.get("/status")
async def auth_status(
    request: Request,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Return authentication status for the current session."""
    # No rate limit here — this is called on every page load by the frontend.
    oidc_configured = bool(settings.OIDC_ISSUER)
    authenticated = False

    # WebAuthn-only sessions have no OIDC tokens — the session itself is
    # the sole authentication mechanism (bounded by session TTL).
    # We must verify the person is still active since this endpoint is on a
    # public prefix and skips the auth middleware entirely.
    webauthn_session = False
    if is_webauthn_session(request.session):
        ttl = settings.WEBAUTHN_SESSION_TTL_SECONDS
        if is_webauthn_session_expired(request.session, ttl):
            request.session.clear()
        else:
            try:
                person_obj = await db.get(Person, UUID(request.session["person_db_id"]))
                if person_obj is not None and person_obj.is_active:
                    authenticated = True
                    webauthn_session = True
                else:
                    # Person deactivated — clear the stale session.
                    request.session.clear()
            except Exception:
                request.session.clear()
    else:
        try:
            if request.session.get("access_token") and oidc_configured:
                authenticated = await validate_session_token(request.session, settings)
        except Exception:
            logger.exception("Token validation failed in auth_status")
            authenticated = False
            return {
                "authenticated": False,
                "oidc_configured": oidc_configured,
                "error": "token_validation_failed",
            }

    result: dict = {
        "authenticated": authenticated,
        "oidc_configured": oidc_configured,
        "webauthn_session": webauthn_session,
    }

    if authenticated:
        sub = request.session.get("person_sub", "")
        email = request.session.get("person_email", "")
        name = request.session.get("person_name", "")

        if not is_email_allowed(email):
            logger.warning("Access denied for %s — not on whitelist", email)
            verified = request.session.get("person_email_verified", False)
            request.session.clear()
            # Proof of who asks, for the two routes of an access request.
            request.session["denied_email"] = email
            if verified:
                request.session["denied_sub"] = sub
            return {
                "authenticated": False,
                "oidc_configured": oidc_configured,
                "access_denied": True,
                "denied_email": email,
            }

        try:
            from bouwmeester.core.permissions import build_permission_context

            # Use cached values from session to avoid DB queries on every
            # page load.
            person_id = request.session.get("person_db_id")
            if person_id is not None and sub and not webauthn_session:
                known = await db.get(Person, UUID(person_id))
                if known is not None and known.oidc_subject != sub:
                    # The profile has moved on to another login.
                    request.session.clear()
                    return {"authenticated": False, "oidc_configured": oidc_configured}
            onboarding_features = request.session.get("onboarding_features")

            is_admin = request.session.get("is_admin")
            perm_ctx = None  # reused below for roles/permissions

            # Resolve from DB on first call.
            if person_id is None and sub and email:
                person = await get_or_create_person(
                    db,
                    sub=sub,
                    email=email,
                    name=name,
                    email_verified=request.session.get("person_email_verified", False),
                )
                person_id = str(person.id)

                session_dismissed = _get_session_dismissed(request)
                onboarding_features = await get_pending_onboarding_features(
                    db, person.id, session_dismissed
                )

                perm_ctx = await build_permission_context(db, person)
                is_admin = perm_ctx.is_super_admin

                # Cache in session.
                request.session["person_db_id"] = person_id
                request.session["onboarding_features"] = onboarding_features
                request.session["is_admin"] = is_admin
            elif person_id is not None:
                # Re-fetch is_admin from RBAC periodically so admin-role
                # changes take effect without requiring the target user to
                # re-login.  Throttled to at most once per 60s to avoid a
                # DB query on every page load.
                last_check = request.session.get("is_admin_checked_at", 0)
                if time.time() - last_check > 60:
                    person_obj = await db.get(Person, UUID(person_id))
                    if person_obj is not None:
                        perm_ctx = await build_permission_context(db, person_obj)
                        is_admin = perm_ctx.is_super_admin
                        request.session["is_admin"] = is_admin
                    request.session["is_admin_checked_at"] = time.time()
                    # A placement someone else approved brings new questions,
                    # like the photo: do not wait for the next login.
                    onboarding_features = None

                # Re-compute onboarding features when cache was invalidated
                # (e.g. after onboarding submit or dismiss).
                if onboarding_features is None:
                    session_dismissed = _get_session_dismissed(request)
                    onboarding_features = await get_pending_onboarding_features(
                        db, UUID(person_id), session_dismissed
                    )
                    request.session["onboarding_features"] = onboarding_features

            # Fetch org eenheid info for the person
            org_eenheden: list[dict] = []
            managed_eenheden_list: list[dict] = []
            needs_placement = False
            has_pending_placement = False
            placement_denied = False
            if person_id:
                pid = UUID(person_id)
                org_eenheden = await _current_eenheden(db, pid)
                needs_placement = len(org_eenheden) == 0

                # Check for pending/denied placement request
                if needs_placement:
                    latest_req_stmt = (
                        select(
                            OrgPlacementRequest.status,
                        )
                        .where(
                            OrgPlacementRequest.person_id == pid,
                        )
                        .order_by(OrgPlacementRequest.requested_at.desc())
                        .limit(1)
                    )
                    latest_req_result = await db.execute(latest_req_stmt)
                    latest_req = latest_req_result.scalar_one_or_none()
                    if latest_req == "pending":
                        has_pending_placement = True
                    elif latest_req == "denied":
                        placement_denied = True

            # Build org context once: it derives the managed eenheden and
            # the managed subtree without duplicate queries.
            managed_subtree_ids_list: list[str] = []
            org_ctx = None
            person_for_org = None
            if person_id:
                person_for_org = await db.get(Person, UUID(person_id))
                if person_for_org:
                    org_ctx = await build_org_context(
                        db, person_for_org, perm_ctx=perm_ctx
                    )

                    if org_ctx.is_admin:
                        managed_subtree_ids_list = ["*"]
                    else:
                        managed_subtree_ids_list = [
                            str(eid) for eid in org_ctx.managed_subtree_ids
                        ]

                    # Managed eenheden details (from org context)
                    if org_ctx.managed_eenheid_ids:
                        managed_detail_stmt = select(
                            OrganisatieEenheid.id,
                            OrganisatieEenheid.naam,
                            OrganisatieEenheid.type,
                        ).where(OrganisatieEenheid.id.in_(org_ctx.managed_eenheid_ids))
                        managed_detail_result = await db.execute(managed_detail_stmt)
                        managed_eenheden_list = [
                            {"id": str(r.id), "naam": r.naam, "type": r.type}
                            for r in managed_detail_result.all()
                        ]

            # Resolve RBAC roles and permissions
            roles_list: list[dict] = []
            permissions_list: list[str] = []
            system_permissions_list: list[str] = []
            if person_id:
                from bouwmeester.repositories.role import (
                    PersonRoleRepository,
                )

                pid_uuid = UUID(person_id)
                # Reuse perm_ctx if already built above, otherwise build it
                if perm_ctx is None:
                    person_for_perm = await db.get(Person, pid_uuid)
                    if person_for_perm:
                        perm_ctx = await build_permission_context(db, person_for_perm)
                if perm_ctx is not None:
                    permissions_list = sorted(perm_ctx.effective_permissions)
                    if not perm_ctx.is_super_admin:
                        system_permissions_list = sorted(perm_ctx.system_permissions)

                    pr_repo = PersonRoleRepository(db)
                    assignments = await pr_repo.list_for_person(pid_uuid)
                    roles_list = [
                        {
                            "role_id": a.role_id,
                            "role_naam": (a.role.naam if a.role else None),
                            "organisatie_eenheid_id": (
                                str(a.organisatie_eenheid_id)
                                if a.organisatie_eenheid_id
                                else None
                            ),
                            "eenheid_naam": (
                                a.organisatie_eenheid.naam
                                if a.organisatie_eenheid
                                else None
                            ),
                        }
                        for a in assignments
                    ]

            # Derive needs_onboarding for backward compat: True when profile
            # step is still pending (first feature in the list).
            features = onboarding_features or []
            needs_onboarding = bool(features and features[0].get("key") == "profile")

            result["person"] = {
                "sub": sub,
                "email": email,
                "name": name,
                "id": person_id,
                "needs_onboarding": needs_onboarding,
                "onboarding_features": features,
                "is_admin": bool(is_admin),
                "managed_eenheden": managed_eenheden_list,
                # What the profile step starts with.
                "naam": person_for_org.naam if person_for_org else name,
                "functie": person_for_org.functie if person_for_org else None,
                # Shown to the person at Instellingen.
                "app_geopend_op": (
                    person_for_org.app_geopend_op.isoformat()
                    if person_for_org and person_for_org.app_geopend_op
                    else None
                ),
                "eenheden": org_eenheden,
                "needs_placement": needs_placement,
                "has_pending_placement": has_pending_placement,
                "placement_denied": placement_denied,
                "roles": roles_list,
                "permissions": permissions_list,
                # Eenheden whose members this person manages ("*" = all).
                "managed_subtree_ids": managed_subtree_ids_list,
                "system_permissions": system_permissions_list,
            }
        except Exception:
            logger.exception(
                "Failed to resolve person in auth_status for email=%s sub=%s",
                email,
                sub,
            )
            # Clear stale session cache so next request retries cleanly.
            request.session.pop("person_db_id", None)
            request.session.pop("onboarding_features", None)
            request.session.pop("is_admin", None)
            # Degrade gracefully instead of returning 500 — the frontend
            # will see authenticated=False and redirect to login.
            return {
                "authenticated": False,
                "oidc_configured": oidc_configured,
                "error": "person_resolution_failed",
            }

    return result


# ---------------------------------------------------------------------------
# GET /me -- return the currently authenticated user
# ---------------------------------------------------------------------------


@router.get("/me", response_model=PersonDetailResponse)
async def me(current_user: CurrentUser) -> PersonDetailResponse:
    """Return information about the currently authenticated user."""
    return PersonDetailResponse.model_validate(current_user)


# ---------------------------------------------------------------------------
# POST /onboarding -- complete onboarding for a new SSO user
# ---------------------------------------------------------------------------


@router.post("/onboarding", response_model=PersonDetailResponse)
async def complete_onboarding(
    request: Request,
    body: OnboardingRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> PersonDetailResponse:
    """Complete the onboarding flow for a newly-created SSO user.

    Updates the person's name and functie immediately. Instead of creating
    an org placement directly, a placement *request* is created which must
    be approved by the team manager or an admin. Who is placed already keeps
    that placement and is not asked for an eenheid.
    """
    # Create a placement request if the user has no active placement.
    # If pending requests exist for other eenheden, withdraw them first --
    # a person can only request one team at a time, and the wizard is the
    # latest expression of intent.
    if not await _current_eenheden(db, current_user.id):
        if body.organisatie_eenheid_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Er moet een eenheid gekozen zijn",
            )
        # Validate that the org unit exists.
        org_stmt = select(
            OrganisatieEenheid.id, OrganisatieEenheid.naam, OrganisatieEenheid.type
        ).where(OrganisatieEenheid.id == body.organisatie_eenheid_id)
        org_result = await db.execute(org_stmt)
        org_row = org_result.first()
        if org_row is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Organisatie-eenheid niet gevonden",
            )
        if org_row.type == "ministerie":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Selecteer een organisatie-eenheid onder ministerie-niveau",
            )

        await checked_werkgever(
            db,
            eenheid_id=body.organisatie_eenheid_id,
            dienstverband=body.dienstverband,
            werkgever_id=body.werkgever_eenheid_id,
        )

        # Idempotent: a pending request for this same eenheid means the
        # user re-submitted; do nothing. For other eenheden, drop them.
        existing_pending = await db.execute(
            select(OrgPlacementRequest).where(
                OrgPlacementRequest.person_id == current_user.id,
                OrgPlacementRequest.status == "pending",
            )
        )
        same_eenheid = False
        for req in existing_pending.scalars().all():
            if req.organisatie_eenheid_id == body.organisatie_eenheid_id:
                same_eenheid = True
            else:
                await db.delete(req)
        await db.flush()

        if not same_eenheid:
            placement_req = OrgPlacementRequest(
                person_id=current_user.id,
                organisatie_eenheid_id=body.organisatie_eenheid_id,
                dienstverband=body.dienstverband,
                werkgever_eenheid_id=body.werkgever_eenheid_id,
            )
            db.add(placement_req)
            await db.flush()

            # Notify team manager and admins
            notif_svc = NotificationService(db)
            await notif_svc.notify_placement_request(
                person_naam=body.naam,
                eenheid_id=body.organisatie_eenheid_id,
                eenheid_naam=org_row.naam,
            )

    # Always update naam and functie (allows corrections on re-submit).
    current_user.naam = body.naam
    current_user.functie = body.functie
    current_user.profiel_bevestigd_at = datetime.now(UTC)
    await db.flush()

    # Invalidate the session cache so /status re-checks from DB.
    request.session.pop("onboarding_features", None)
    request.session.pop("person_db_id", None)

    # Re-fetch with eager loading so emails/phones are included in response
    repo = PersonRepository(db)
    person = await repo.get(current_user.id)
    return PersonDetailResponse.model_validate(person)


# ---------------------------------------------------------------------------
# POST /onboarding/refresh -- invalidate the cached onboarding feature list
# ---------------------------------------------------------------------------


@router.post("/onboarding/refresh")
async def refresh_onboarding_features(
    request: Request,
    _current_user: CurrentUser,
) -> dict:
    """Invalidate the session cache so /status recomputes pending features.

    Called by the onboarding wizard once a step's underlying data has been
    saved (profile.functie, MattermostUser row, etc.). The check_complete
    functions then drop the step from pending on the next /status call.
    """
    request.session.pop("onboarding_features", None)
    return {"ok": True}


# ---------------------------------------------------------------------------
# /onboarding/klopt-dit -- confirm functie and leidinggevende
# ---------------------------------------------------------------------------


@router.get("/onboarding/klopt-dit", response_model=KloptDitResponse)
async def get_klopt_dit(
    current_user: CurrentUser, db: AsyncSession = Depends(get_db)
) -> KloptDitResponse:
    """What we have about this person, for them to say whether it is right."""
    return KloptDitResponse(
        functie=current_user.functie,
        teams=await teams_with_leaders(db, current_user.id),
    )


@router.post("/onboarding/klopt-dit")
async def confirm_klopt_dit(
    request: Request,
    body: KloptDitRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Save the functie, and pass on that a leidinggevende is wrong.

    Who leads an eenheid gives rights, so nobody changes that here.
    """
    current_user.functie = body.functie
    current_user.profiel_bevestigd_at = datetime.now(UTC)
    if body.leidinggevende_klopt_niet:
        teams = await teams_with_leaders(db, current_user.id)
        await NotificationService(db).notify_wrong_leader(
            current_user, [t["naam"] for t in teams], body.wie_wel
        )
    request.session.pop("onboarding_features", None)
    return {"ok": True}


# ---------------------------------------------------------------------------
# POST /app-geopend -- the installed app was opened on a phone
# ---------------------------------------------------------------------------


@router.post("/app-geopend")
async def app_geopend(request: Request, current_user: CurrentUser) -> dict:
    """Remember that this person opened the installed app today.

    Takes no input on purpose: a day is all that is kept, no device.
    """
    current_user.app_geopend_op = today_nl()
    request.session.pop("onboarding_features", None)
    return {"ok": True}


# ---------------------------------------------------------------------------
# POST /onboarding/dismiss -- dismiss an onboarding feature step
# ---------------------------------------------------------------------------


@router.post("/onboarding/dismiss")
async def dismiss_onboarding_feature(
    request: Request,
    body: OnboardingDismissRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Dismiss an onboarding feature step (temporarily or permanently)."""
    feature = get_feature(body.feature_key)
    if feature is None or not feature.dismissible:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Ongeldige of niet-overslaan-bare onboarding stap",
        )

    if body.permanent:
        # Persist in database -- idempotent via ON CONFLICT DO NOTHING.
        dismissal = OnboardingDismissal(
            person_id=current_user.id,
            feature_key=body.feature_key,
        )
        db.add(dismissal)
        try:
            await db.flush()
        except IntegrityError:
            await db.rollback()

    # Store in session too (for immediate effect).
    dismissed: set[str] = set(request.session.get("onboarding_dismissed", []))
    dismissed.add(body.feature_key)
    request.session["onboarding_dismissed"] = list(dismissed)

    # Invalidate cached features so /status recomputes.
    request.session.pop("onboarding_features", None)

    return {"ok": True}


# ---------------------------------------------------------------------------
# POST /request-access -- submit an access request (public, rate-limited)
# ---------------------------------------------------------------------------

# Stricter rate limiter for access requests.
_access_request_rate_limiter = InMemoryRateLimiter(window=300, max_requests=5)


def _is_own_denied_email(request: Request, settings: Settings, email: str) -> bool:
    """These routes work without a login, but only about the address someone just
    logged in with: whether another one has access is nobody's business."""
    denied = request.session.get("denied_email") or ""
    return not settings.OIDC_ISSUER or normalize_email(denied) == email


@router.post("/request-access", response_model=AccessRequestStatusResponse)
async def request_access(
    request: Request,
    body: AccessRequestCreate,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AccessRequestStatusResponse:
    """Submit an access request. Public endpoint (no auth required)."""
    _access_request_rate_limiter.check(request)

    email = normalize_email(body.email)
    if not _is_own_denied_email(request, settings, email):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Log eerst in met het adres waarvoor je toegang vraagt",
        )

    # If already on whitelist, tell the user
    if is_email_allowed(email):
        return AccessRequestStatusResponse(
            has_pending=False,
            status="already_allowed",
        )

    # Check for existing pending request
    existing = await db.execute(
        select(AccessRequest).where(
            AccessRequest.email == email,
            AccessRequest.status == "pending",
        )
    )
    if existing.scalar_one_or_none() is not None:
        return AccessRequestStatusResponse(
            has_pending=True,
            status="already_pending",
        )

    # Create the request — the partial unique index on (email) WHERE status='pending'
    # prevents duplicates at the DB level even under concurrent requests.
    # The old address is only passed on: the answer never says whether there is
    # a profile with it.
    oude_email = normalize_email(body.oude_email) if body.oude_email else None
    access_request = AccessRequest(
        email=email,
        naam=body.naam,
        oude_email=oude_email if oude_email != email else None,
        oidc_subject=request.session.get("denied_sub") or None,
    )
    db.add(access_request)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        return AccessRequestStatusResponse(
            has_pending=True,
            status="already_pending",
        )

    # Notify admins
    notification_service = NotificationService(db)
    await notification_service.notify_access_request(
        email, body.naam, had_profile=access_request.oude_email is not None
    )

    return AccessRequestStatusResponse(
        has_pending=True,
        status="pending",
    )


# ---------------------------------------------------------------------------
# GET /access-request-status -- check status of an access request (public)
# ---------------------------------------------------------------------------


@router.get("/access-request-status", response_model=AccessRequestStatusResponse)
async def access_request_status(
    request: Request,
    email: str = Query(...),
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AccessRequestStatusResponse:
    """Check the status of the latest access request for an email."""
    email = normalize_email(email)
    if not _is_own_denied_email(request, settings, email):
        return AccessRequestStatusResponse(has_pending=False, status=None)

    # If already on whitelist, they're allowed now
    if is_email_allowed(email):
        return AccessRequestStatusResponse(
            has_pending=False,
            status="approved",
        )

    # Find the most recent request for this email
    result = await db.execute(
        select(AccessRequest)
        .where(AccessRequest.email == email)
        .order_by(AccessRequest.requested_at.desc())
        .limit(1)
    )
    latest = result.scalar_one_or_none()

    if latest is None:
        return AccessRequestStatusResponse(
            has_pending=False,
            status=None,
        )

    if latest.status == "approved":
        # Approved once, but not allowed by this process' cache. Either
        # another process approved it a moment ago, or the address was taken
        # off the whitelist since. Saying "approved" in the second case makes
        # the page reload forever; without a status they can ask again.
        listed = await db.execute(
            select(WhitelistEmail.id).where(WhitelistEmail.email == email)
        )
        if listed.scalar_one_or_none() is None:
            return AccessRequestStatusResponse(has_pending=False, status=None)

    return AccessRequestStatusResponse(
        has_pending=latest.status == "pending",
        status=latest.status,
        deny_reason=latest.deny_reason,
    )
