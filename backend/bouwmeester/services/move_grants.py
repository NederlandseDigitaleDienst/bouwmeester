"""Move resource grants when two persons or two eenheden become one."""

import uuid
from typing import Any, Literal

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.permissions import RESOURCE_ROLE_PERMISSIONS
from bouwmeester.models.resource_permission import ResourcePermission

# Resources where a unique index allows a holder one rol; elsewhere different
# roles all stay.
ONE_ROL_PER_HOLDER = frozenset({"initiatief"})


def _weight(resource_type: str, rol: str) -> int:
    """How much a rol allows, so the heaviest one survives a merge."""
    return len(RESOURCE_ROLE_PERMISSIONS.get(resource_type, {}).get(rol, ()))


async def move_grants(
    session: AsyncSession,
    column: Literal["person_id", "organisatie_eenheid_id"],
    source_id: uuid.UUID,
    target_id: uuid.UUID,
) -> int:
    """Give the grants of *source* to *target*; returns how many were dropped.

    The same rol twice becomes one row. Different roles all stay, except on an
    initiatief, which allows one: there the heaviest stays, so a merge never
    costs an initiatief its eigenaar. Deleting comes before moving because
    initiatieven and casusteams have a unique index per holder.
    """
    holder = getattr(ResourcePermission, column)
    rows = (
        await session.execute(
            select(
                ResourcePermission.id,
                ResourcePermission.resource_type,
                ResourcePermission.resource_id,
                ResourcePermission.rol,
                holder.label("holder_id"),
            )
            .where(or_(holder == source_id, holder == target_id))
            .order_by(ResourcePermission.created_at, ResourcePermission.id)
        )
    ).all()

    # Heaviest first, then what the target already had, then the oldest.
    ordered = sorted(
        rows,
        key=lambda r: (-_weight(r.resource_type, r.rol), r.holder_id != target_id),
    )
    seen: set[tuple[Any, ...]] = set()
    surplus: list[uuid.UUID] = []
    for row in ordered:
        key: tuple[Any, ...] = (row.resource_type, row.resource_id)
        if row.resource_type not in ONE_ROL_PER_HOLDER:
            key += (row.rol,)
        if key in seen:
            surplus.append(row.id)
        seen.add(key)

    if surplus:
        await session.execute(
            delete(ResourcePermission).where(ResourcePermission.id.in_(surplus))
        )
    await session.execute(
        update(ResourcePermission)
        .where(holder == source_id)
        .values({column: target_id})
    )
    return len(surplus)
