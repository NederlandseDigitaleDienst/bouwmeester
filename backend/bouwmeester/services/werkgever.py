"""Where someone works and who employs them: two questions, one answer each.

*Werkt bij* is the eenheid of the placement. *In dienst bij* is the employer, and
only this module says who that is: for lists, cards, the orgplaat and the assistant.
"""

from collections.abc import Iterable, Sequence
from datetime import date
from typing import NamedTuple, Protocol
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
from bouwmeester.schema.person import Werkgever

# The employers with a color of their own, by afkorting. The same code is the color
# of the dot on the orgplaat; the colors are in frontend/src/utils/werkgever.ts.
KLEUREN = {
    "bzk": "bzk",
    "ezk": "ezk",
    "odi": "odi",
    "logius": "logius",
    "geonovum": "geo",
    "kvk": "kvk",
}


class Plek(Protocol):
    """What it takes to say who employs someone: a placement, or a request for one."""

    id: UUID
    organisatie_eenheid_id: UUID
    dienstverband: str
    werkgever_eenheid_id: UUID | None


class LossePlek(NamedTuple):
    """The same for something that is no placement yet."""

    id: UUID
    organisatie_eenheid_id: UUID
    dienstverband: str = "in_dienst"
    werkgever_eenheid_id: UUID | None = None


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
            "Geef aan hoe deze persoon hier werkt, bijvoorbeeld op opdracht.",
        )
    if werkgever_id == eenheid_id:
        raise HTTPException(
            400,
            "De werkgever is de eenheid zelf. Kies die bij "
            "'In dienst bij', of een andere organisatie.",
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


class _Boom:
    """Some eenheden and everything above them."""

    def __init__(self, eenheden: dict[UUID, OrganisatieEenheid]) -> None:
        self._eenheden = eenheden

    @classmethod
    async def boven(
        cls,
        db: AsyncSession,
        ids: Iterable[UUID],
        bekend: Iterable[OrganisatieEenheid] = (),
    ) -> "_Boom":
        """*bekend* was read already and is not asked for again."""
        eenheden = {e.id: e for e in bekend}
        gevraagd = set(eenheden)
        boven = {e.parent_id for e in eenheden.values() if e.parent_id}
        nodig = (set(ids) | boven) - gevraagd
        while nodig:
            gevraagd |= nodig
            rijen = await db.scalars(
                select(OrganisatieEenheid).where(OrganisatieEenheid.id.in_(nodig))
            )
            nieuw = {e.id: e for e in rijen}
            eenheden |= nieuw
            nodig = {e.parent_id for e in nieuw.values() if e.parent_id} - gevraagd
        return cls(eenheden)

    def pad(self, eenheid_id: UUID | None) -> list[OrganisatieEenheid]:
        """The eenheid and what is above it, from the bottom up."""
        pad: list[OrganisatieEenheid] = []
        eenheid = self._eenheden.get(eenheid_id) if eenheid_id else None
        while eenheid and eenheid not in pad:
            pad.append(eenheid)
            eenheid = (
                self._eenheden.get(eenheid.parent_id) if eenheid.parent_id else None
            )
        return pad

    def organisatie(self, eenheid_id: UUID) -> OrganisatieEenheid | None:
        """The first at or above it that is not a part of another organisation."""
        return next(
            (e for e in self.pad(eenheid_id) if e.type not in GEEN_WERKGEVER_TYPES),
            None,
        )

    def onderdeel_van(self, eenheid_id: UUID) -> str | None:
        """What a part is a part of: the first above it that goes by an afkorting."""
        eenheid, *boven = self.pad(eenheid_id) or [None]
        if eenheid is None or eenheid.type not in GEEN_WERKGEVER_TYPES:
            return None
        # The name of a group of our own ("Gemeenten") says nothing about a part.
        boven = [e for e in boven if e.type != "synthetische_groep"]
        organisatie = (e for e in boven if e.type not in GEEN_WERKGEVER_TYPES)
        return next((e.afkorting for e in boven if e.afkorting), None) or korte_naam(
            next(organisatie, boven[0] if boven else None)
        )

    def werkgever(self, plek: Plek) -> OrganisatieEenheid | None:
        if plek.werkgever_eenheid_id:
            return self._eenheden.get(plek.werkgever_eenheid_id)
        if plek.dienstverband != "in_dienst":
            return None
        return self.organisatie(plek.organisatie_eenheid_id)

    def antwoord(self, werkgever: OrganisatieEenheid | None) -> Werkgever | None:
        if werkgever is None:
            return None
        # Its own color, or that of what it is a part of.
        kleuren = (
            KLEUREN.get((korte_naam(e) or "").casefold())
            for e in self.pad(werkgever.id)
        )
        return Werkgever(
            id=werkgever.id,
            naam=werkgever.naam,
            kort=korte_naam(werkgever) or "",
            kleur=next((k for k in kleuren if k), None),
        )


async def in_dienst_bij(
    db: AsyncSession, plekken: Sequence[Plek]
) -> dict[UUID, Werkgever | None]:
    """Who employs someone in each of these placements, by id of the placement.

    That is the employer on the placement. Who is in dienst at the eenheid itself
    is employed by the first organisation at or above it that is not a part of
    another one. None when nobody recorded it, or nothing above it is an employer.

    For a date, pass the placements of that date (``listed_on``). The tree is the
    one of today: its history is not complete enough to answer with.
    """
    boom = await _Boom.boven(
        db, {p.werkgever_eenheid_id or p.organisatie_eenheid_id for p in plekken}
    )
    return {p.id: boom.antwoord(boom.werkgever(p)) for p in plekken}


async def onderdeel_van(
    db: AsyncSession,
    ids: Iterable[UUID | None],
    bekend: Iterable[OrganisatieEenheid] = (),
) -> dict[UUID | None, str | None]:
    """What each eenheid is a part of, in short, to stand behind its name.

    "Kwartiermakersteam" says nothing by itself, "Kwartiermakersteam · NLDD" does.
    None for an organisation that stands on its own, such as a ministry.
    """
    gevraagd = {i for i in ids if i}
    boom = await _Boom.boven(db, gevraagd, bekend)
    return {None: None} | {i: boom.onderdeel_van(i) for i in gevraagd}


async def werkgever_van_eenheid(db: AsyncSession, eenheid_id: UUID) -> Werkgever | None:
    """Who employs the people who are simply in dienst in this eenheid."""
    plek = LossePlek(eenheid_id, eenheid_id)
    return (await in_dienst_bij(db, [plek]))[eenheid_id]


async def mijn_organisaties(db: AsyncSession, person_id: UUID) -> list[MijnOrganisatie]:
    """The organisations someone belongs to, for the first view of the organisation.

    Where they work and who employs them, each as a whole: who works in a team of
    an agency belongs to the agency. Within a ministry it stops at the eenheid of
    the placement. This only chooses what is shown first and gives no rights.
    """
    plaatsingen = (
        await db.scalars(
            select(PersonOrganisatieEenheid).where(
                PersonOrganisatieEenheid.person_id == person_id,
                PersonOrganisatieEenheid.listed_on(date.today()),
            )
        )
    ).all()
    boom = await _Boom.boven(
        db,
        {
            eenheid_id
            for p in plaatsingen
            for eenheid_id in (p.organisatie_eenheid_id, p.werkgever_eenheid_id)
            if eenheid_id
        },
    )
    geheel: dict[UUID, bool] = {}
    for p in plaatsingen:
        organisatie = boom.organisatie(p.organisatie_eenheid_id)
        if organisatie and organisatie.type != "ministerie":
            geheel[organisatie.id] = True
        else:
            # Placed in the ministry itself: that is not all of it either.
            geheel[p.organisatie_eenheid_id] = (
                organisatie is None or organisatie.id != p.organisatie_eenheid_id
            )
        if p.werkgever_eenheid_id and (werkgever := boom.werkgever(p)):
            geheel.setdefault(werkgever.id, werkgever.type != "ministerie")
    uit = []
    for eenheid_id, alles in geheel.items():
        ids = await get_descendant_ids(db, eenheid_id) if alles else [eenheid_id]
        uit.append(
            MijnOrganisatie(
                id=eenheid_id,
                naam=boom.pad(eenheid_id)[0].naam,
                geheel=alles,
                eenheid_ids=ids,
            )
        )
    return uit
