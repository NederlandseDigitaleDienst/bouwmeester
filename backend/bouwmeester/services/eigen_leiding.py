"""Whom someone answers to, for them to check."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.repositories.org_tree import get_ancestor_chains, get_membership_ids
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository


async def teams_with_leaders(db: AsyncSession, person_id: UUID) -> list[dict]:
    """Per eenheid of this person who leads it.

    Who leads it themselves, or works where nobody is named, answers to the
    first eenheid above that has someone else.
    """
    own = await get_membership_ids(db, person_id)
    chains = await get_ancestor_chains(db, own)
    leaders = await OrganisatieEenheidRepository(db).get_unit_managers_batch(
        list({*own, *(e for chain in chains.values() for e in chain)})
    )
    names = dict(
        (
            await db.execute(
                select(OrganisatieEenheid.id, OrganisatieEenheid.naam)
                .where(OrganisatieEenheid.id.in_(own))
                .order_by(OrganisatieEenheid.naam)
            )
        )
        .tuples()
        .all()
    )

    def above(eenheid_id: UUID) -> list[str]:
        for eid in dict.fromkeys([eenheid_id, *chains.get(eenheid_id, [])]):
            if others := [p.naam for p in leaders.get(eid, []) if p.id != person_id]:
                return others
        return []

    return [
        {"naam": naam, "leidinggevenden": above(eenheid_id)}
        for eenheid_id, naam in names.items()
    ]
