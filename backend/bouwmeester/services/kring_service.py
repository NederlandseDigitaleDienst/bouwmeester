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
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.repositories.org_tree import get_subtree_ids


@dataclass
class KringScope:
    """The eenheden (expanded) and samenwerkingsverbanden of one circle."""

    kring: Kring
    eenheid_ids: set[UUID] = field(default_factory=set)
    samenwerkingsverband_ids: set[UUID] = field(default_factory=set)


def _current_on(start_col, end_col, op: date):
    return and_(start_col <= op, or_(end_col.is_(None), end_col >= op))


async def kring_scope(db: AsyncSession, kring: Kring) -> KringScope:
    """Expand a circle to every eenheid id it covers."""
    rows = (
        await db.execute(
            select(
                KringEenheid.organisatie_eenheid_id, KringEenheid.met_subeenheden
            ).where(KringEenheid.kring_id == kring.id)
        )
    ).all()
    met_sub = [r.organisatie_eenheid_id for r in rows if r.met_subeenheden]
    zonder_sub = {r.organisatie_eenheid_id for r in rows if not r.met_subeenheden}
    eenheid_ids = set(zonder_sub)
    if met_sub:
        eenheid_ids |= await get_subtree_ids(db, met_sub)
    svb_ids = set(
        (
            await db.execute(
                select(KringSamenwerkingsverband.samenwerkingsverband_id).where(
                    KringSamenwerkingsverband.kring_id == kring.id
                )
            )
        ).scalars()
    )
    return KringScope(
        kring=kring, eenheid_ids=eenheid_ids, samenwerkingsverband_ids=svb_ids
    )


async def alle_scopes(db: AsyncSession) -> list[KringScope]:
    kringen = (await db.execute(select(Kring).order_by(Kring.naam))).scalars().all()
    return [await kring_scope(db, k) for k in kringen]


async def leden(
    db: AsyncSession, scope: KringScope, op: date | None = None
) -> set[UUID]:
    """Person ids in the circle on *op* (today by default)."""
    op = op or date.today()
    ids: set[UUID] = set()
    if scope.eenheid_ids:
        ids |= set(
            (
                await db.execute(
                    select(PersonOrganisatieEenheid.person_id).where(
                        PersonOrganisatieEenheid.organisatie_eenheid_id.in_(
                            scope.eenheid_ids
                        ),
                        _current_on(
                            PersonOrganisatieEenheid.start_datum,
                            PersonOrganisatieEenheid.eind_datum,
                            op,
                        ),
                    )
                )
            ).scalars()
        )
    if scope.samenwerkingsverband_ids:
        ids |= set(
            (
                await db.execute(
                    select(PersoonSamenwerkingsverband.person_id).where(
                        PersoonSamenwerkingsverband.samenwerkingsverband_id.in_(
                            scope.samenwerkingsverband_ids
                        ),
                        _current_on(
                            PersoonSamenwerkingsverband.start_datum,
                            PersoonSamenwerkingsverband.eind_datum,
                            op,
                        ),
                    )
                )
            ).scalars()
        )
    return ids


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
