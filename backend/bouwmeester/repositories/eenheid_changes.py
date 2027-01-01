"""The one place where the name, place, type or end of an eenheid changes.

``OrganisatieEenheid`` says what holds now. Its history holds only what is over:
``OrganisatieEenheidNaam`` and ``OrganisatieEenheidParent`` get a row when a value
ends, never one for the value of today, so the two cannot contradict each other.

The app and the syncs both go through ``change_eenheid``. What someone changes by
hand on an eenheid from TOOI is remembered in ``by_hand``, and a sync leaves that
alone until the source says the same.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.org_naam import OrganisatieEenheidNaam
from bouwmeester.models.org_parent import OrganisatieEenheidParent
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.role import PersonRole

_HISTORY: dict[str, type[OrganisatieEenheidNaam] | type[OrganisatieEenheidParent]] = {
    "naam": OrganisatieEenheidNaam,
    "parent_id": OrganisatieEenheidParent,
}
CHANGEABLE = ("naam", "parent_id", "type", "afkorting", "geldig_tot")


@dataclass
class Change:
    """What ``change_eenheid`` did."""

    before: dict[str, Any] = field(default_factory=dict)
    """The old value of every field that changed."""
    kept: list[str] = field(default_factory=list)
    """What a sync wanted to change but someone had changed by hand."""


@dataclass(frozen=True)
class Period:
    """A name or place, and when it held. The running one has the eenheid's id."""

    id: UUID
    value: Any
    geldig_van: date
    geldig_tot: date | None


async def _past(
    session: AsyncSession, eenheid_id: UUID, name: str
) -> list[OrganisatieEenheidNaam] | list[OrganisatieEenheidParent]:
    """The periods that are over, latest first."""
    model = _HISTORY[name]
    rows = await session.scalars(
        select(model)
        .where(model.eenheid_id == eenheid_id)
        .order_by(
            model.geldig_tot.desc(), model.geldig_van.desc(), model.created_at.desc()
        )
    )
    return list(rows)


async def periods(
    session: AsyncSession,
    eenheid: OrganisatieEenheid,
    name: Literal["naam", "parent_id"],
) -> list[Period]:
    """Every name or place of an eenheid, the one of today first."""
    past = await _past(session, eenheid.id, name)
    now = Period(
        id=eenheid.id,
        value=getattr(eenheid, name),
        geldig_van=past[0].geldig_tot if past else eenheid.geldig_van,
        geldig_tot=eenheid.geldig_tot,
    )
    return [now] + [
        Period(p.id, getattr(p, name), p.geldig_van, p.geldig_tot) for p in past
    ]


async def record_past(
    session: AsyncSession, eenheid: OrganisatieEenheid, name: str, until: date
) -> None:
    """Write down that the present name or place holds until *until*."""
    past = await _past(session, eenheid.id, name)
    # A first change may be dated before the day the eenheid came into the app.
    since = past[0].geldig_tot if past else min(eenheid.geldig_van, until)
    session.add(
        _HISTORY[name](
            eenheid_id=eenheid.id,
            geldig_van=since,
            geldig_tot=max(since, until),
            # Not now() of the database, which is the same for a whole transaction.
            created_at=datetime.now(UTC),
            **{name: getattr(eenheid, name)},
        )
    )
    await session.flush()


async def change_eenheid(
    session: AsyncSession,
    eenheid: OrganisatieEenheid,
    values: Mapping[str, Any],
    *,
    on: date | None = None,
    by_sync: bool = False,
) -> Change:
    """Give the eenheid these values, from *on* (today) onwards.

    Rights follow the tree at once, also when *on* lies in the past: whether
    someone may do this is checked by the caller (``core/authority.py``).
    """
    change = Change()
    by_hand = set(eenheid.by_hand or ())
    for name, value in values.items():
        if name not in CHANGEABLE:
            raise ValueError(f"{name} does not change here")
        old = getattr(eenheid, name)
        if old == value:
            if by_sync:
                by_hand.discard(name)
            continue
        if by_sync and name in by_hand:
            change.kept.append(name)
            continue
        if name in _HISTORY:
            await record_past(session, eenheid, name, on or date.today())
        setattr(eenheid, name, value)
        change.before[name] = old
        if not by_sync and eenheid.tooi_uri is not None:
            by_hand.add(name)
    if by_hand != set(eenheid.by_hand or ()):
        eenheid.by_hand = sorted(by_hand)
    return change


async def end_manager_roles(
    session: AsyncSession,
    eenheid_id: UUID,
    last_day: date,
    person_id: UUID | None = None,
) -> int:
    """End every unit_manager role that would count after *last_day*.

    The end date is the last day that counts, so who stops today gets
    yesterday: otherwise they would keep their rights until midnight.
    Returns how many roles ended.
    """
    stmt = select(PersonRole).where(
        PersonRole.organisatie_eenheid_id == eenheid_id,
        PersonRole.role_id == "unit_manager",
        or_(PersonRole.eind_datum.is_(None), PersonRole.eind_datum > last_day),
    )
    if person_id is not None:
        stmt = stmt.where(PersonRole.person_id == person_id)
    roles = (await session.scalars(stmt)).all()
    for role in roles:
        if role.start_datum > max(last_day, date.today()):
            # Planned and called off: they never managed this eenheid.
            await session.delete(role)
        else:
            role.eind_datum = last_day
    return len(roles)
