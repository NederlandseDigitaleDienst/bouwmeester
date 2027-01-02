"""Mensen die volgens een openbare bron zijn vertrokken, maar nog in de app staan.

GET  /api/admin/vertrek                - wie, volgens welk bericht, en wat er eindigt
POST /api/admin/vertrek/{id}/bevestig  - geef plaatsing en leiding een einddatum
POST /api/admin/vertrek/{id}/wijs-af   - het klopt niet; niets verandert
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import require_can_place, require_can_revoke_role
from bouwmeester.core.permissions import (
    PermissionContext,
    get_permission_context,
    require_system_permission,
)
from bouwmeester.core.visibility import unrestricted_db
from bouwmeester.models.pending_reconciliation import PendingReconciliation
from bouwmeester.models.person import Person
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.vertrek import (
    REDEN,
    RESOURCE_TYPE,
    beeindig,
    open_functies,
    open_signalen,
)
from bouwmeester.services.werkgever import onderdeel_van

router = APIRouter(prefix="/admin/vertrek", tags=["vertrek"])
system_db = unrestricted_db("een beheerder ziet alle functies van wie vertrok")
_may_manage = require_system_permission("org:manage")


class FunctieInEenheid(BaseModel):
    eenheid_id: uuid.UUID
    eenheid_naam: str
    # What it is a part of, in short ("NLDD"), to show behind the name.
    onderdeel_van: str | None = None
    functietitel: str | None = None
    sinds: date


class VertrekResponse(BaseModel):
    id: uuid.UUID
    person_id: uuid.UUID
    naam: str
    functie: str | None
    kop: str
    url: str
    gepubliceerd: date
    # Leeg als het bericht geen datum noemt.
    per: date | None
    plaatsingen: list[FunctieInEenheid]
    leidt: list[FunctieInEenheid]


class VertrekBevestigen(BaseModel):
    per: date = Field(description="Vanaf deze dag is de persoon weg, niet later dan nu")


async def _open_signaal(db: AsyncSession, signaal_id: uuid.UUID):
    signaal = await db.scalar(
        select(PendingReconciliation)
        .where(
            PendingReconciliation.id == signaal_id,
            PendingReconciliation.resource_type == RESOURCE_TYPE,
            PendingReconciliation.match_reden == REDEN,
            PendingReconciliation.status == "open",
        )
        .with_for_update()
    )
    if signaal is None:
        raise HTTPException(status_code=404, detail="Dit signaal staat niet meer open")
    return signaal


@router.get("", response_model=list[VertrekResponse])
async def list_departures(
    db: AsyncSession = Depends(system_db), _perm=Depends(_may_manage)
) -> list[VertrekResponse]:
    """Wie waarschijnlijk vertrokken is en nog in een functie staat."""
    signalen = await open_signalen(db)
    eenheden = [
        eenheid
        for _, _, functies in signalen
        for _, eenheid in (*functies.plaatsingen, *functies.leidt)
    ]
    onder = await onderdeel_van(db, [e.id for e in eenheden], eenheden)
    return [
        VertrekResponse(
            id=signaal.id,
            person_id=persoon.id,
            naam=persoon.naam,
            functie=persoon.functie,
            **(signaal.details or {}),
            plaatsingen=[
                FunctieInEenheid(
                    eenheid_id=eenheid.id,
                    eenheid_naam=eenheid.naam,
                    onderdeel_van=onder[eenheid.id],
                    functietitel=plaatsing.functietitel,
                    sinds=plaatsing.start_datum,
                )
                for plaatsing, eenheid in functies.plaatsingen
            ],
            leidt=[
                FunctieInEenheid(
                    eenheid_id=eenheid.id,
                    eenheid_naam=eenheid.naam,
                    onderdeel_van=onder[eenheid.id],
                    sinds=rol.start_datum,
                )
                for rol, eenheid in functies.leidt
            ],
        )
        for signaal, persoon, functies in signalen
    ]


@router.post("/{signaal_id}/bevestig", status_code=204)
async def confirm_departure(
    signaal_id: uuid.UUID,
    body: VertrekBevestigen,
    current_user: OptionalUser,
    db: AsyncSession = Depends(system_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
    _perm=Depends(_may_manage),
) -> None:
    """Geef de plaatsingen en de rol van leidinggevende een einddatum.

    Het account, andere rollen en het werk van de persoon blijven zoals ze zijn.
    """
    if body.per > date.today():
        raise HTTPException(
            status_code=400,
            detail="De datum ligt in de toekomst. Bevestig het op de dag zelf.",
        )
    signaal = await _open_signaal(db, signaal_id)
    persoon = await db.get(Person, signaal.handmatige_id)
    functies = (await open_functies(db, [signaal.handmatige_id])).get(
        signaal.handmatige_id
    )
    if persoon is None or functies is None:
        raise HTTPException(
            status_code=404, detail="Deze persoon staat al nergens meer in een functie"
        )
    for _, eenheid in functies.plaatsingen:
        await require_can_place(db, perm_ctx, persoon, eenheid, ending=True)
    for rol, _ in functies.leidt:
        await require_can_revoke_role(db, perm_ctx, rol)

    beeindig(functies, body.per)
    signaal.status = "merged"
    signaal.resolved_by = perm_ctx.person_id
    signaal.resolved_at = datetime.now()
    await log_activity(
        db,
        current_user,
        None,
        "person.departure_confirmed",
        details={
            "person_id": str(persoon.id),
            "per": body.per.isoformat(),
            "bericht": (signaal.details or {}).get("url"),
            "eenheden": sorted(
                {e.naam for _, e in (*functies.plaatsingen, *functies.leidt)}
            ),
        },
    )


@router.post("/{signaal_id}/wijs-af", status_code=204)
async def dismiss_departure(
    signaal_id: uuid.UUID,
    db: AsyncSession = Depends(system_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
    _perm=Depends(_may_manage),
) -> None:
    """Het bericht gaat over iemand anders, of klopt niet. Het komt niet terug."""
    signaal = await _open_signaal(db, signaal_id)
    signaal.status = "ignored"
    signaal.resolved_by = perm_ctx.person_id
    signaal.resolved_at = datetime.now()
    await log_activity(
        db,
        None,
        perm_ctx.person_id,
        "person.departure_dismissed",
        details={"person_id": str(signaal.handmatige_id)},
    )
