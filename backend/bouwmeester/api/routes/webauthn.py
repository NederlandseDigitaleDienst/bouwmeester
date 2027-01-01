"""WebAuthn routes -- passkey registration and authentication."""

from __future__ import annotations

import json as _json
import logging
import time
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import delete, select
from sqlalchemy import func as sa_func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from bouwmeester.core.auth import CurrentUser
from bouwmeester.core.config import Settings, get_settings
from bouwmeester.core.database import get_db
from bouwmeester.core.personal_api_key import could_log_in_now
from bouwmeester.core.rate_limit import InMemoryRateLimiter
from bouwmeester.core.whitelist import is_email_allowed
from bouwmeester.models.person import Person
from bouwmeester.models.webauthn_credential import WebAuthnCredential
from bouwmeester.schema.webauthn import (
    AuthenticateOptionsRequest,
    AuthenticateVerifyRequest,
    RegisterVerifyRequest,
    WebAuthnCredentialResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/webauthn", tags=["webauthn"])

_MAX_CREDENTIALS_PER_USER = 10


async def _init_webauthn_session(
    session: dict, person: Person, db: AsyncSession
) -> None:
    """Populate a cleared session dict for a WebAuthn-only login."""
    from bouwmeester.core.permissions import build_permission_context

    perm_ctx = await build_permission_context(db, person)
    session["webauthn_session"] = True
    session["webauthn_created_at"] = time.time()
    session["person_db_id"] = str(person.id)
    session["person_email"] = person.oidc_email or ""
    session["person_name"] = person.naam
    session["person_sub"] = person.oidc_subject or ""
    session["is_admin"] = perm_ctx.is_super_admin
    session["needs_onboarding"] = not person.functie
    session["_rotate"] = True


# Rate limiter for unauthenticated WebAuthn endpoints.
_rate_limiter = InMemoryRateLimiter(window=60, max_requests=20)


# ---------------------------------------------------------------------------
# GET /credentials -- list user's registered credentials
# ---------------------------------------------------------------------------


@router.get("/credentials", response_model=list[WebAuthnCredentialResponse])
async def list_credentials(
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> list[WebAuthnCredentialResponse]:
    result = await db.execute(
        select(WebAuthnCredential)
        .where(WebAuthnCredential.person_id == current_user.id)
        .order_by(WebAuthnCredential.created_at.desc())
    )
    return [
        WebAuthnCredentialResponse.model_validate(c) for c in result.scalars().all()
    ]


# ---------------------------------------------------------------------------
# DELETE /credentials/{id} -- delete a credential
# ---------------------------------------------------------------------------


@router.delete("/credentials/{credential_id}", status_code=204)
async def delete_credential(
    credential_id: UUID,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> None:
    result = await db.execute(
        delete(WebAuthnCredential).where(
            WebAuthnCredential.id == credential_id,
            WebAuthnCredential.person_id == current_user.id,
        )
    )
    if result.rowcount == 0:  # type: ignore[union-attr]
        raise HTTPException(status_code=404, detail="Passkey niet gevonden")


# ---------------------------------------------------------------------------
# POST /register/options -- generate registration challenge
# ---------------------------------------------------------------------------


@router.post("/register/options")
async def register_options(
    request: Request,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    # Check credential count limit.
    count_result = await db.execute(
        select(sa_func.count())
        .select_from(WebAuthnCredential)
        .where(WebAuthnCredential.person_id == current_user.id)
    )
    if (count_result.scalar() or 0) >= _MAX_CREDENTIALS_PER_USER:
        raise HTTPException(
            status_code=400,
            detail=f"Maximaal {_MAX_CREDENTIALS_PER_USER} credentials toegestaan",
        )

    # Get existing credentials to exclude them.
    result = await db.execute(
        select(WebAuthnCredential.credential_id).where(
            WebAuthnCredential.person_id == current_user.id
        )
    )
    existing = [PublicKeyCredentialDescriptor(id=row[0]) for row in result.all()]

    options = generate_registration_options(
        rp_id=settings.WEBAUTHN_RP_ID,
        rp_name=settings.WEBAUTHN_RP_NAME,
        user_name=current_user.email or current_user.naam,
        user_id=current_user.id.bytes,
        user_display_name=current_user.naam,
        exclude_credentials=existing,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        timeout=60000,
    )

    options_json = options_to_json(options)

    # Store the challenge in the session for verification.
    request.session["webauthn_reg_challenge"] = options.challenge.hex()

    return {"options_json": options_json}


# ---------------------------------------------------------------------------
# POST /register/verify -- verify attestation and store credential
# ---------------------------------------------------------------------------


@router.post("/register/verify", response_model=WebAuthnCredentialResponse)
async def register_verify(
    request: Request,
    body: RegisterVerifyRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> WebAuthnCredentialResponse:
    challenge_hex = request.session.pop("webauthn_reg_challenge", None)
    if not challenge_hex:
        raise HTTPException(
            status_code=400,
            detail="Geen registratie-uitdaging gevonden",
        )

    expected_challenge = bytes.fromhex(challenge_hex)

    try:
        verification = verify_registration_response(
            credential=body.credential,
            expected_challenge=expected_challenge,
            expected_rp_id=settings.WEBAUTHN_RP_ID,
            expected_origin=settings.WEBAUTHN_ORIGIN,
            require_user_verification=True,
        )
    except Exception as e:
        logger.warning("WebAuthn registration verification failed: %s", e)
        raise HTTPException(
            status_code=400,
            detail="De passkey toevoegen is niet gelukt",
        ) from e

    credential = WebAuthnCredential(
        person_id=current_user.id,
        credential_id=verification.credential_id,
        public_key=verification.credential_public_key,
        sign_count=verification.sign_count,
        label=body.label,
    )
    db.add(credential)
    try:
        await db.flush()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Deze passkey is al toegevoegd",
        ) from e

    return WebAuthnCredentialResponse.model_validate(credential)


# ---------------------------------------------------------------------------
# POST /authenticate/options -- generate authentication challenge
# ---------------------------------------------------------------------------


@router.post("/authenticate/options")
async def authenticate_options(
    request: Request,
    body: AuthenticateOptionsRequest,
    settings: Settings = Depends(get_settings),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _rate_limiter.check(request)

    # Verify the person exists before checking credentials to prevent
    # enumeration of valid person IDs (both cases return the same 400).
    person = await db.get(Person, body.person_id)
    if not person or not person.is_active:
        raise HTTPException(
            status_code=400,
            detail="Authenticatie niet beschikbaar",
        )

    # Look up credentials for the given person.
    result = await db.execute(
        select(WebAuthnCredential.credential_id).where(
            WebAuthnCredential.person_id == body.person_id
        )
    )
    allow_credentials = [
        PublicKeyCredentialDescriptor(id=row[0]) for row in result.all()
    ]

    if not allow_credentials:
        raise HTTPException(
            status_code=400,
            detail="Authenticatie niet beschikbaar",
        )

    options = generate_authentication_options(
        rp_id=settings.WEBAUTHN_RP_ID,
        allow_credentials=allow_credentials,
        user_verification=UserVerificationRequirement.REQUIRED,
        timeout=60000,
    )

    options_json = options_to_json(options)

    # Store challenge and person_id in session for verification.
    request.session["webauthn_auth_challenge"] = options.challenge.hex()
    request.session["webauthn_auth_person_id"] = str(body.person_id)

    return {"options_json": options_json}


# ---------------------------------------------------------------------------
# POST /authenticate/verify -- verify assertion and issue session
# ---------------------------------------------------------------------------


@router.post("/authenticate/verify")
async def authenticate_verify(
    request: Request,
    body: AuthenticateVerifyRequest,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict:
    _rate_limiter.check(request)

    challenge_hex = request.session.pop("webauthn_auth_challenge", None)
    expected_person_id = request.session.pop("webauthn_auth_person_id", None)

    if not challenge_hex or not expected_person_id:
        raise HTTPException(
            status_code=400,
            detail="Geen authenticatie-uitdaging gevonden",
        )

    if str(body.person_id) != expected_person_id:
        raise HTTPException(status_code=400, detail="person_id komt niet overeen")

    expected_challenge = bytes.fromhex(challenge_hex)

    # Extract the credential ID from the browser's assertion response so we
    # can look up the exact credential rather than iterating all of them.
    try:
        cred_data = _json.loads(body.credential)
        raw_id_b64 = cred_data.get("rawId") or cred_data.get("id")
        if not raw_id_b64:
            raise ValueError("missing rawId/id")
        credential_id_bytes = base64url_to_bytes(raw_id_b64)
    except Exception as e:
        raise HTTPException(
            status_code=400, detail="Ongeldig credential formaat"
        ) from e

    result = await db.execute(
        select(WebAuthnCredential).where(
            WebAuthnCredential.credential_id == credential_id_bytes,
            WebAuthnCredential.person_id == body.person_id,
        )
    )
    matched_credential = result.scalar_one_or_none()

    if not matched_credential:
        raise HTTPException(
            status_code=400, detail="Inloggen met de passkey is niet gelukt"
        )

    try:
        verified = verify_authentication_response(
            credential=body.credential,
            expected_challenge=expected_challenge,
            expected_rp_id=settings.WEBAUTHN_RP_ID,
            expected_origin=settings.WEBAUTHN_ORIGIN,
            credential_public_key=matched_credential.public_key,
            credential_current_sign_count=matched_credential.sign_count,
            require_user_verification=True,
        )
    except Exception as e:
        raise HTTPException(
            status_code=400, detail="Inloggen met de passkey is niet gelukt"
        ) from e

    # Update sign count and last_used_at.
    matched_credential.sign_count = verified.new_sign_count
    matched_credential.last_used_at = datetime.now(UTC)

    # Load the person to check whitelist and set up session.
    person = await db.get(Person, body.person_id)
    if person is None or not person.is_active:
        raise HTTPException(
            status_code=403,
            detail="Gebruiker niet gevonden of inactief",
        )

    # Check the whitelist against the address Keycloak last vouched for, not
    # the editable profile email.  No OIDC login yet means no passkey login.
    email = person.oidc_email or ""
    if not email or not is_email_allowed(email):
        raise HTTPException(
            status_code=403,
            detail="Toegang geweigerd — niet op de whitelist",
        )

    # A passkey stands in for a login at the identity provider, for a while.
    if not could_log_in_now(person):
        raise HTTPException(
            status_code=403,
            detail="Log eerst weer een keer gewoon in, daarna werkt je passkey weer",
        )

    # Create a WebAuthn-only session (no OIDC tokens).
    session = request.session
    session.clear()
    await _init_webauthn_session(session, person, db)

    logger.info("WebAuthn authentication successful for %s", email)

    return {"authenticated": True}
