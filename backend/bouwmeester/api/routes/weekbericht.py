"""The weekly message about leads: what someone wants to get, and an example."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.deps import require_found
from bouwmeester.api.routes.mattermost import _get_person_id
from bouwmeester.core.database import get_db
from bouwmeester.core.rate_limit import InMemoryRateLimiter
from bouwmeester.models.person import Person
from bouwmeester.schema.mattermost_user import (
    WeekberichtInstelling,
    WeekberichtInstellingResponse,
)
from bouwmeester.services import weekbericht

router = APIRouter(prefix="/mattermost/weekbericht", tags=["weekbericht"])

_limiter = InMemoryRateLimiter(window=300, max_requests=3)


async def _get_self(
    person_id: UUID = Depends(_get_person_id), db: AsyncSession = Depends(get_db)
) -> Person:
    return require_found(await db.get(Person, person_id), "Persoon")


async def _instelling(
    db: AsyncSession, person: Person
) -> WeekberichtInstellingResponse:
    return WeekberichtInstellingResponse(
        actief=await weekbericht.staat_aan(db),
        **{part: part not in person.weekbericht_uit for part in weekbericht.ONDERDELEN},
    )


@router.get("", response_model=WeekberichtInstellingResponse)
async def get_weekbericht(
    person: Person = Depends(_get_self), db: AsyncSession = Depends(get_db)
) -> WeekberichtInstellingResponse:
    """What the weekly message about leads holds for the current user."""
    return await _instelling(db, person)


@router.put("", response_model=WeekberichtInstellingResponse)
async def update_weekbericht(
    data: WeekberichtInstelling,
    person: Person = Depends(_get_self),
    db: AsyncSession = Depends(get_db),
) -> WeekberichtInstellingResponse:
    """Turn parts of it on or off, for yourself."""
    person.weekbericht_uit = [
        part for part in weekbericht.ONDERDELEN if not getattr(data, part)
    ]
    await db.flush()
    return await _instelling(db, person)


@router.post("/voorbeeld")
async def stuur_weekbericht_voorbeeld(
    person: Person = Depends(_get_self), db: AsyncSession = Depends(get_db)
) -> dict:
    """Send yourself what you would get now.  Also while it is off."""
    _limiter.check_key(str(person.id))
    if not await weekbericht.stuur_voorbeeld(db, person):
        raise HTTPException(
            status_code=409,
            detail="Dat lukte niet. Is je Mattermost-account gekoppeld?",
        )
    return {"ok": True}
