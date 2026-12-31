"""Begrotingsjaren of FCC projects.

FCC has no field for the begrotingsjaar: a project carries only the budget and
the costs of the "huidig jaar". We keep an opdracht per year for it, all with
the same fcc_id. Only the last one still follows FCC; the ones before it are
closed books.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, exists, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from bouwmeester.models.opdracht import Opdracht

_AMSTERDAM = ZoneInfo("Europe/Amsterdam")


def current_begrotingsjaar() -> int:
    """The year that FCC means by "huidig jaar"."""
    return datetime.now(_AMSTERDAM).year


def superseded_by_later_year() -> ColumnElement[bool]:
    """SQL condition: the same FCC project has an opdracht for a later year."""
    later = aliased(Opdracht)
    return exists().where(
        later.fcc_id == Opdracht.fcc_id,
        later.begrotingsjaar > Opdracht.begrotingsjaar,
    )


async def is_superseded(session: AsyncSession, opdracht: Opdracht) -> bool:
    if not opdracht.fcc_id:
        return False
    stmt = select(Opdracht.id).where(
        Opdracht.id == opdracht.id, superseded_by_later_year()
    )
    return (await session.execute(stmt)).first() is not None
