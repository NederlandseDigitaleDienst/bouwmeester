"""Recursive queries over the organisatie-eenheid tree and memberships.

``OrganisatieEenheid.parent_id`` says where an eenheid hangs now, for access
and for every list and count.  ``OrganisatieEenheidParent`` holds only the places
it left.  Changing the tree goes through ``eenheid_changes``.

The queries use ``UNION`` rather than ``UNION ALL``: Postgres then
drops rows it has already produced, so a cycle in the data ends the
recursion instead of looping forever.
"""

from datetime import date
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid


async def get_self_and_ancestor_ids(
    session: AsyncSession, eenheid_id: UUID
) -> set[UUID]:
    """Return *eenheid_id* plus every eenheid above it."""
    cte = (
        select(OrganisatieEenheid.id, OrganisatieEenheid.parent_id)
        .where(OrganisatieEenheid.id == eenheid_id)
        .cte(name="ancestors", recursive=True)
    )
    cte = cte.union(
        select(OrganisatieEenheid.id, OrganisatieEenheid.parent_id).where(
            OrganisatieEenheid.id == cte.c.parent_id
        )
    )
    result = await session.execute(select(cte.c.id))
    return set(result.scalars().all())


async def get_ancestor_chains(
    session: AsyncSession, eenheid_ids: list[UUID]
) -> dict[UUID, list[UUID]]:
    """For each eenheid, return its ordered ancestor chain (parent, grandparent, ...).

    One recursive query for the whole tree above them. ``UNION`` drops rows it
    has already seen, so a cycle in the data ends the recursion.
    """
    if not eenheid_ids:
        return {}
    cte = (
        select(OrganisatieEenheid.id, OrganisatieEenheid.parent_id)
        .where(OrganisatieEenheid.id.in_(eenheid_ids))
        .cte(name="ancestors", recursive=True)
    )
    cte = cte.union(
        select(OrganisatieEenheid.id, OrganisatieEenheid.parent_id).where(
            OrganisatieEenheid.id == cte.c.parent_id
        )
    )
    rows = await session.execute(select(cte.c.id, cte.c.parent_id))
    parent_map: dict[UUID, UUID | None] = {eid: pid for eid, pid in rows.all()}

    chains: dict[UUID, list[UUID]] = {}
    for eid in eenheid_ids:
        chain: list[UUID] = []
        current = eid
        visited: set[UUID] = {eid}
        while True:
            pid = parent_map.get(current)
            if pid is None or pid in visited:
                break
            chain.append(pid)
            visited.add(pid)
            current = pid
        chains[eid] = chain

    return chains


async def get_ancestor_ids(session: AsyncSession, eenheid_ids: list[UUID]) -> set[UUID]:
    """Return every eenheid above any of *eenheid_ids* (not the ids themselves)."""
    if not eenheid_ids:
        return set()
    cte = (
        select(OrganisatieEenheid.parent_id.label("id"))
        .where(
            OrganisatieEenheid.id.in_(eenheid_ids),
            OrganisatieEenheid.parent_id.isnot(None),
        )
        .cte(name="parents", recursive=True)
    )
    cte = cte.union(
        select(OrganisatieEenheid.parent_id).where(
            OrganisatieEenheid.id == cte.c.id,
            OrganisatieEenheid.parent_id.isnot(None),
        )
    )
    result = await session.execute(select(cte.c.id))
    return set(result.scalars().all())


async def get_subtree_ids(session: AsyncSession, eenheid_ids: list[UUID]) -> set[UUID]:
    """Return *eenheid_ids* plus every eenheid below any of them."""
    if not eenheid_ids:
        return set()
    cte = (
        select(OrganisatieEenheid.id)
        .where(OrganisatieEenheid.id.in_(eenheid_ids))
        .cte(name="subtree", recursive=True)
    )
    cte = cte.union(
        select(OrganisatieEenheid.id).where(OrganisatieEenheid.parent_id == cte.c.id)
    )
    result = await session.execute(select(cte.c.id))
    return set(result.scalars().all())


async def get_membership_ids(session: AsyncSession, person_id: UUID) -> list[UUID]:
    """Return the eenheden where *person_id* has an active placement today."""
    today = date.today()
    stmt = select(PersonOrganisatieEenheid.organisatie_eenheid_id).where(
        PersonOrganisatieEenheid.person_id == person_id,
        PersonOrganisatieEenheid.start_datum <= today,
        or_(
            PersonOrganisatieEenheid.eind_datum.is_(None),
            PersonOrganisatieEenheid.eind_datum >= today,
        ),
    )
    result = await session.execute(stmt)
    return list(result.scalars().all())


async def get_descendant_ids(
    session: AsyncSession,
    root_id: UUID,
    *,
    cte_name: str = "descendants",
) -> list[UUID]:
    """Return *root_id* plus every eenheid below it that still exists."""
    cte = (
        select(OrganisatieEenheid.id)
        .where(OrganisatieEenheid.id == root_id)
        .cte(name=cte_name, recursive=True)
    )
    cte = cte.union(
        select(OrganisatieEenheid.id).where(
            OrganisatieEenheid.parent_id == cte.c.id,
            OrganisatieEenheid.geldig_tot.is_(None),
        )
    )
    stmt = select(cte.c.id)
    result = await session.execute(stmt)
    return list(result.scalars().all())
