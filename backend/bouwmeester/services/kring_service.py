"""Who is in which circle (kring), and what follows from it.

Membership is derived from current placements and current
samenwerkingsverband memberships, on a given date (today by default). An
ended placement drops the person from the circle without anyone having to
remember it. Everything that decides visibility by circle goes through this
module: the smoelenboek, photos, ended placements of circle units and the
plate's "zonder plek" check.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.kring import Kring, KringEenheid, KringSamenwerkingsverband
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.repositories.org_tree import get_subtree_ids

# Suffix of the key of an eenheid that is in the circle without its subunits.
ZELF = ":zelf"


@dataclass
class Onderdeel:
    """One thing a super admin put in a circle: an eenheid (expanded to what
    is below it) or a samenwerkingsverband, with the people it brings in.

    ``key`` is what photo consent refers to, so it must stay stable.
    """

    key: str
    naam: str
    eenheid_ids: set[UUID] = field(default_factory=set)
    samenwerkingsverband_id: UUID | None = None
    leden: set[UUID] = field(default_factory=set)


@dataclass
class KringScope:
    """The parts of one circle."""

    kring: Kring
    onderdelen: list[Onderdeel] = field(default_factory=list)

    @property
    def eenheid_ids(self) -> set[UUID]:
        return set().union(*(o.eenheid_ids for o in self.onderdelen))

    @property
    def samenwerkingsverband_ids(self) -> set[UUID]:
        return {
            o.samenwerkingsverband_id
            for o in self.onderdelen
            if o.samenwerkingsverband_id is not None
        }

    def gedekt(self, keys: set[str]) -> list[Onderdeel]:
        """The parts that consent for *keys* covers.

        A part added later is not covered, unless everything in it was
        already covered: a team below a directie that was in the consent, or
        an eenheid that lost its subunits.
        """
        direct = [
            o
            for o in self.onderdelen
            if o.key in keys or o.key.removesuffix(ZELF) in keys
        ]
        eenheden = set().union(*(o.eenheid_ids for o in direct))
        return [
            o
            for o in self.onderdelen
            if o in direct or (o.eenheid_ids and o.eenheid_ids <= eenheden)
        ]


def _current_on(start_col, end_col, op: date):
    return and_(start_col <= op, or_(end_col.is_(None), end_col >= op))


async def kring_scope(db: AsyncSession, kring: Kring) -> KringScope:
    """Expand a circle to every eenheid id it covers, part by part."""
    onderdelen: list[Onderdeel] = []
    eenheden = await db.execute(
        select(
            KringEenheid.organisatie_eenheid_id,
            KringEenheid.met_subeenheden,
            OrganisatieEenheid.naam,
        )
        .join(
            OrganisatieEenheid,
            OrganisatieEenheid.id == KringEenheid.organisatie_eenheid_id,
        )
        .where(KringEenheid.kring_id == kring.id)
        .order_by(OrganisatieEenheid.naam, OrganisatieEenheid.id)
    )
    for eenheid_id, met_sub, naam in eenheden.all():
        onderdelen.append(
            Onderdeel(
                key=f"eenheid:{eenheid_id}" + ("" if met_sub else ZELF),
                naam=f"{naam} met alles eronder" if met_sub else naam,
                eenheid_ids=(
                    await get_subtree_ids(db, [eenheid_id]) if met_sub else {eenheid_id}
                ),
            )
        )
    svbs = await db.execute(
        select(Samenwerkingsverband.id, Samenwerkingsverband.naam)
        .join(
            KringSamenwerkingsverband,
            KringSamenwerkingsverband.samenwerkingsverband_id
            == Samenwerkingsverband.id,
        )
        .where(KringSamenwerkingsverband.kring_id == kring.id)
        .order_by(Samenwerkingsverband.naam, Samenwerkingsverband.id)
    )
    for svb_id, naam in svbs.all():
        onderdelen.append(
            Onderdeel(key=f"svb:{svb_id}", naam=naam, samenwerkingsverband_id=svb_id)
        )
    return KringScope(kring=kring, onderdelen=onderdelen)


async def alle_scopes(db: AsyncSession) -> list[KringScope]:
    kringen = (await db.execute(select(Kring).order_by(Kring.naam))).scalars().all()
    return [await kring_scope(db, k) for k in kringen]


async def leden(
    db: AsyncSession, scope: KringScope, op: date | None = None
) -> set[UUID]:
    """Person ids in the circle on *op* (today by default).

    Also fills ``leden`` of every part of *scope*.
    """
    op = op or date.today()
    eenheid_ids = scope.eenheid_ids
    svb_ids = scope.samenwerkingsverband_ids
    per_eenheid: dict[UUID, set[UUID]] = {}
    per_svb: dict[UUID, set[UUID]] = {}
    if eenheid_ids:
        rows = await db.execute(
            select(
                PersonOrganisatieEenheid.organisatie_eenheid_id,
                PersonOrganisatieEenheid.person_id,
            ).where(
                PersonOrganisatieEenheid.organisatie_eenheid_id.in_(eenheid_ids),
                _current_on(
                    PersonOrganisatieEenheid.start_datum,
                    PersonOrganisatieEenheid.eind_datum,
                    op,
                ),
            )
        )
        for eenheid_id, person_id in rows.all():
            per_eenheid.setdefault(eenheid_id, set()).add(person_id)
    if svb_ids:
        rows = await db.execute(
            select(
                PersoonSamenwerkingsverband.samenwerkingsverband_id,
                PersoonSamenwerkingsverband.person_id,
            ).where(
                PersoonSamenwerkingsverband.samenwerkingsverband_id.in_(svb_ids),
                _current_on(
                    PersoonSamenwerkingsverband.start_datum,
                    PersoonSamenwerkingsverband.eind_datum,
                    op,
                ),
            )
        )
        for svb_id, person_id in rows.all():
            per_svb.setdefault(svb_id, set()).add(person_id)
    for o in scope.onderdelen:
        if o.samenwerkingsverband_id is not None:
            o.leden = set(per_svb.get(o.samenwerkingsverband_id, set()))
        else:
            o.leden = set().union(*(per_eenheid.get(e, set()) for e in o.eenheid_ids))
    return set().union(*(o.leden for o in scope.onderdelen))


@dataclass
class KringIndex:
    """Every circle with its members, built once per request."""

    scopes: list[KringScope]
    leden_per_kring: dict[UUID, set[UUID]]

    def kringen_van(self, person_id: UUID) -> set[UUID]:
        return {kid for kid, ids in self.leden_per_kring.items() if person_id in ids}

    def scope(self, kring_id: UUID) -> KringScope | None:
        return next((s for s in self.scopes if s.kring.id == kring_id), None)

    def eenheid_in_kring(self, eenheid_id: UUID) -> set[UUID]:
        return {s.kring.id for s in self.scopes if eenheid_id in s.eenheid_ids}


async def kring_index(db: AsyncSession, op: date | None = None) -> KringIndex:
    scopes = await alle_scopes(db)
    return KringIndex(
        scopes=scopes,
        leden_per_kring={s.kring.id: await leden(db, s, op) for s in scopes},
    )


async def kringen_van(db: AsyncSession, person_id: UUID) -> set[UUID]:
    """Circle ids the person is in today."""
    return (await kring_index(db)).kringen_van(person_id)
