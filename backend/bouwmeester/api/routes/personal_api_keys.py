"""Personal API keys: make, see and revoke your own; an admin revokes any."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import CurrentUser, OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import require_system_permission
from bouwmeester.core.personal_api_key import (
    KEY_ID_KEY,
    MAX_KEYS,
    login_needed_before,
)
from bouwmeester.models.person import Person
from bouwmeester.models.personal_api_key import PersonalApiKey
from bouwmeester.repositories.personal_api_key import PersonalApiKeyRepository
from bouwmeester.schema.personal_api_key import (
    PersonalApiKeyAdminResponse,
    PersonalApiKeyCreate,
    PersonalApiKeyCreated,
    PersonalApiKeyCurrent,
    PersonalApiKeyResponse,
)
from bouwmeester.services.activity_service import log_activity

router = APIRouter(tags=["api-keys"])


async def _revoke(
    db: AsyncSession, key: PersonalApiKey | None, by: Person | None
) -> None:
    if key is None:
        raise HTTPException(status_code=404, detail="API-sleutel niet gevonden")
    details = {"person_id": str(key.person_id), "hint": key.hint}
    await PersonalApiKeyRepository(db).delete(key)
    await log_activity(db, by, None, "personal_api_key.revoked", details=details)


@router.get("/api-keys", response_model=list[PersonalApiKeyResponse])
async def list_my_api_keys(
    current_user: CurrentUser, db: AsyncSession = Depends(get_db)
) -> list[PersonalApiKeyResponse]:
    keys = await PersonalApiKeyRepository(db).list_for_person(current_user.id)
    return [PersonalApiKeyResponse.model_validate(key) for key in keys]


@router.post(
    "/api-keys",
    response_model=PersonalApiKeyCreated,
    status_code=status.HTTP_201_CREATED,
)
async def create_my_api_key(
    data: PersonalApiKeyCreate,
    response: Response,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> PersonalApiKeyCreated:
    """Make a key that reads as the caller. The key is in this answer only."""
    if current_user.is_agent:
        raise HTTPException(
            status_code=403,
            detail="Een agent heeft een eigen sleutel, te vernieuwen bij Personen",
        )
    repo = PersonalApiKeyRepository(db)
    if await repo.count_working(current_user.id) >= MAX_KEYS:
        raise HTTPException(
            status_code=409,
            detail=f"Je hebt al {MAX_KEYS} werkende sleutels. Trek er eerst een in.",
        )
    key, plaintext = await repo.create(current_user.id, data.naam)
    await log_activity(
        db,
        current_user,
        None,
        "personal_api_key.created",
        details={"person_id": str(current_user.id), "hint": key.hint},
    )
    response.headers["Cache-Control"] = "no-store"
    shown = PersonalApiKeyResponse.model_validate(key).model_dump()
    return PersonalApiKeyCreated(**shown, api_key=plaintext)


@router.get("/api-keys/current", response_model=PersonalApiKeyCurrent)
async def get_current_api_key(
    request: Request, current_user: CurrentUser, db: AsyncSession = Depends(get_db)
) -> PersonalApiKeyCurrent:
    """Until when the key of this request works, so a program can warn in time."""
    key_id = request.scope.get(KEY_ID_KEY)
    key = await PersonalApiKeyRepository(db).get(key_id) if key_id else None
    if key is None:
        raise HTTPException(
            status_code=404, detail="Dit verzoek gebruikt geen persoonlijke API-sleutel"
        )
    return PersonalApiKeyCurrent(
        naam=key.naam,
        expires_at=key.expires_at,
        login_needed_before=login_needed_before(current_user),
    )


@router.delete("/api-keys/{key_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_my_api_key(
    key_id: UUID, current_user: CurrentUser, db: AsyncSession = Depends(get_db)
) -> None:
    key = await PersonalApiKeyRepository(db).get(key_id)
    if key is not None and key.person_id != current_user.id:
        key = None
    await _revoke(db, key, current_user)


# The right that decides who gets into the application.
_admin = Depends(require_system_permission("whitelist:manage"))


@router.get(
    "/admin/api-keys",
    response_model=list[PersonalApiKeyAdminResponse],
    dependencies=[_admin],
)
async def list_all_api_keys(
    db: AsyncSession = Depends(get_db),
) -> list[PersonalApiKeyAdminResponse]:
    return [
        PersonalApiKeyAdminResponse(
            **PersonalApiKeyResponse.model_validate(key).model_dump(),
            person_id=key.person_id,
            person_naam=naam,
        )
        for key, naam in await PersonalApiKeyRepository(db).list_all()
    ]


@router.delete(
    "/admin/api-keys/{key_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[_admin],
)
async def revoke_any_api_key(
    key_id: UUID, current_user: OptionalUser, db: AsyncSession = Depends(get_db)
) -> None:
    await _revoke(db, await PersonalApiKeyRepository(db).get(key_id), current_user)
