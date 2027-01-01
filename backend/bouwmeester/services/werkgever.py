"""Who employs someone, when that is not the eenheid they work in."""

from collections.abc import Sequence
from datetime import date
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import (
    GEEN_WERKGEVER_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.repositories.org_tree import get_descendant_ids
from bouwmeester.schema.organisatie_eenheid import MijnOrganisatie


def korte_naam(eenheid: OrganisatieEenheid | None) -> str | None:
    """The afkorting: "ODI" says more on a small card than the name in full."""
    return (eenheid.afkorting or eenheid.naam) if eenheid else None


async def checked_werkgever(
    db: AsyncSession,
    *,
    eenheid_id: UUID,
    dienstverband: str,
    werkgever_id: UUID | None,
) -> OrganisatieEenheid | None:
    """The employer that goes with this placement, or an error that says why not."""
    if werkgever_id is None:
        return None
    if dienstverband == "in_dienst":
        raise HTTPException(
            400,
            "Wie hier in dienst is, heeft geen andere werkgever. "
            "Kies een ander dienstverband.",
        )
    if werkgever_id == eenheid_id:
        raise HTTPException(
            400,
            "De werkgever is de eenheid zelf. Kies 'In dienst' of een andere "
            "organisatie.",
        )
    werkgever = await db.get(OrganisatieEenheid, werkgever_id)
    if werkgever is None:
        raise HTTPException(400, "Werkgever niet gevonden")
    if werkgever.type in GEEN_WERKGEVER_TYPES:
        raise HTTPException(
            400,
            "Dit onderdeel is geen werkgever. Kies het ministerie, het agentschap "
            "of de organisatie erboven.",
        )
    return werkgever


async def werkgevers_van(
    db: AsyncSession, plaatsingen: Sequence[PersonOrganisatieEenheid]
) -> dict[UUID, OrganisatieEenheid | None]:
    """Who employs someone in each of these placements, by id of the placement.

    That is the employer on the placement. Who is in dienst at the eenheid itself
    is employed by the first organisation at or above it that is not a part of
    another one. None when nobody recorded it, or nothing above it is an employer.

    For a date, pass the placements of that date (``listed_on``). The tree is the
    one of today: its history is not complete enough to answer with.
    """
    boven: dict[UUID, OrganisatieEenheid] = {}
    gevraagd: set[UUID] = set()
    nodig = {p.werkgever_eenheid_id or p.organisatie_eenheid_id for p in plaatsingen}
    while nodig:
        gevraagd |= nodig
        rijen = await db.scalars(
            select(OrganisatieEenheid).where(OrganisatieEenheid.id.in_(nodig))
        )
        nieuw = {e.id: e for e in rijen}
        boven |= nieuw
        nodig = {e.parent_id for e in nieuw.values() if e.parent_id} - gevraagd

    def eigen(eenheid_id: UUID) -> OrganisatieEenheid | None:
        eenheid = boven.get(eenheid_id)
        gezien: set[UUID] = set()
        while (
            eenheid
            and eenheid.type in GEEN_WERKGEVER_TYPES
            and eenheid.id not in gezien
        ):
            gezien.add(eenheid.id)
            eenheid = boven.get(eenheid.parent_id) if eenheid.parent_id else None
        return None if eenheid and eenheid.id in gezien else eenheid

    def werkgever(p: PersonOrganisatieEenheid) -> OrganisatieEenheid | None:
        if p.werkgever_eenheid_id:
            return boven.get(p.werkgever_eenheid_id)
        if p.dienstverband != "in_dienst":
            return None
        return eigen(p.organisatie_eenheid_id)

    return {p.id: werkgever(p) for p in plaatsingen}


async def mijn_organisaties(db: AsyncSession, person_id: UUID) -> list[MijnOrganisatie]:
    """The organisations someone belongs to, for the first view of the organisation.

    Where they work and who employs them, each as a whole: who works in a team of
    an agency belongs to the agency. Within a ministry it stops at the eenheid of
    the placement. This only chooses what is shown first and gives no rights.
    """
    plaatsingen = await db.scalars(
        select(PersonOrganisatieEenheid).where(
            PersonOrganisatieEenheid.person_id == person_id,
            PersonOrganisatieEenheid.listed_on(date.today()),
        )
    )
    geheel: dict[UUID, bool] = {}
    for p in plaatsingen:
        organisatie = await _organisatie_van(db, p.organisatie_eenheid_id)
        if organisatie and organisatie.type != "ministerie":
            geheel[organisatie.id] = True
        else:
            # Placed in the ministry itself: that is not all of it either.
            geheel[p.organisatie_eenheid_id] = (
                organisatie is None or organisatie.id != p.organisatie_eenheid_id
            )
        if p.werkgever_eenheid_id:
            werkgever = await db.get(OrganisatieEenheid, p.werkgever_eenheid_id)
            if werkgever:
                geheel.setdefault(werkgever.id, werkgever.type != "ministerie")
    uit = []
    for eenheid_id, alles in geheel.items():
        eenheid = await db.get(OrganisatieEenheid, eenheid_id)
        if eenheid is None:
            continue
        ids = await get_descendant_ids(db, eenheid_id) if alles else [eenheid_id]
        uit.append(
            MijnOrganisatie(
                id=eenheid_id, naam=eenheid.naam, geheel=alles, eenheid_ids=ids
            )
        )
    return uit


async def _organisatie_van(
    db: AsyncSession, eenheid_id: UUID
) -> OrganisatieEenheid | None:
    """The first at or above this one that is not a part of another organisation."""
    gezien: set[UUID] = set()
    eenheid = await db.get(OrganisatieEenheid, eenheid_id)
    while eenheid and eenheid.type in GEEN_WERKGEVER_TYPES and eenheid.id not in gezien:
        gezien.add(eenheid.id)
        eenheid = (
            await db.get(OrganisatieEenheid, eenheid.parent_id)
            if eenheid.parent_id
            else None
        )
    return None if eenheid and eenheid.id in gezien else eenheid
