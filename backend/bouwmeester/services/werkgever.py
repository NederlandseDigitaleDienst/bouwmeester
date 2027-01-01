"""Who employs someone, when that is not the eenheid they work in."""

from collections.abc import Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import (
    INTERNAL_EENHEID_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid

# Parts of an organisation: who works there is employed by what is above it.
# A dienst is left out, because it often is an employer of its own.
ONDERDEEL_TYPES = INTERNAL_EENHEID_TYPES - {"ministerie", "dienst"}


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
        while eenheid and eenheid.type in ONDERDEEL_TYPES and eenheid.id not in gezien:
            gezien.add(eenheid.id)
            eenheid = boven.get(eenheid.parent_id) if eenheid.parent_id else None
        # A category ("Gemeenten") groups organisations and employs nobody.
        if eenheid is None or eenheid.type in ONDERDEEL_TYPES | {"synthetische_groep"}:
            return None
        return eenheid

    def werkgever(p: PersonOrganisatieEenheid) -> OrganisatieEenheid | None:
        if p.werkgever_eenheid_id:
            return boven.get(p.werkgever_eenheid_id)
        if p.dienstverband != "in_dienst":
            return None
        return eigen(p.organisatie_eenheid_id)

    return {p.id: werkgever(p) for p in plaatsingen}
