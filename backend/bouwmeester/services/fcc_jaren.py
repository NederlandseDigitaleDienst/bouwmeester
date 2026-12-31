"""Begrotingsjaren of FCC projects.

FCC has no field for the begrotingsjaar: a project carries only the budget and
the costs of the "huidig jaar". We keep an opdracht per year for it, all with
the same fcc_id. Only the last one still follows FCC; the ones before it are
closed books.

FCC does not say when it moves its "huidig jaar" on. So on 1 January we stop
taking over amounts until someone confirms which year they are about
(``FCC_BEGROTINGSJAAR`` in app_config). Guessing from the calendar would book
the costs of one year in another.
"""

from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, exists, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.app_config import AppConfig
from bouwmeester.models.opdracht import Opdracht

FCC_JAAR_SLEUTEL = "FCC_BEGROTINGSJAAR"

_AMSTERDAM = ZoneInfo("Europe/Amsterdam")


def current_begrotingsjaar() -> int:
    """The calendar year in the Netherlands."""
    return datetime.now(_AMSTERDAM).year


@dataclass(frozen=True)
class FccStand:
    """Which year the amounts in FCC are about."""

    jaar: int  # the last confirmed year
    huidig_jaar: int  # the calendar year

    @property
    def wacht(self) -> bool:
        """A new year began and nobody confirmed yet that FCC moved along."""
        return self.huidig_jaar > self.jaar


async def fcc_stand(session: AsyncSession) -> FccStand:
    """The confirmed year; the first time that is the calendar year."""
    huidig = current_begrotingsjaar()
    lees = select(AppConfig.value).where(AppConfig.key == FCC_JAAR_SLEUTEL)
    waarde = await session.scalar(lees)
    if not waarde:
        await zet_fcc_jaar(session, huidig)
        return FccStand(jaar=huidig, huidig_jaar=huidig)
    return FccStand(jaar=int(waarde), huidig_jaar=huidig)


async def zet_fcc_jaar(
    session: AsyncSession, jaar: int, door: str | None = None
) -> None:
    waarden = {"value": str(jaar), "updated_by": door}
    await session.execute(
        insert(AppConfig)
        .values(
            key=FCC_JAAR_SLEUTEL,
            description="Begrotingsjaar van de bedragen in FCC",
            is_secret=False,
            **waarden,
        )
        .on_conflict_do_update(index_elements=["key"], set_=waarden)
    )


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
    with unrestricted(session, "alleen of er een later jaar is"):
        return (await session.execute(stmt)).first() is not None
