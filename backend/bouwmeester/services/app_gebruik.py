"""The day someone last opened Bouwmeester as an installed app on their phone.

It is there to stop suggesting the app to who already uses it. So only the last
day is kept: no device, no history. After ``KEEP_DAYS`` without use it is wiped.
The person sees it at Instellingen and a super admin at Beheer; nobody else.
"""

from datetime import date, datetime, timedelta

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.person import Person
from bouwmeester.utils.dutch_time import AMSTERDAM

KEEP_DAYS = 90


def today_nl() -> date:
    return datetime.now(AMSTERDAM).date()


def _oldest_kept() -> date:
    return today_nl() - timedelta(days=KEEP_DAYS)


def used_recently(day: date | None) -> bool:
    return day is not None and day >= _oldest_kept()


async def wipe_old(db: AsyncSession) -> int:
    """Forget who has not opened the app for a while. Returns how many."""
    result = await db.execute(
        update(Person)
        .where(Person.app_geopend_op < _oldest_kept())
        .values(app_geopend_op=None)
    )
    return result.rowcount
