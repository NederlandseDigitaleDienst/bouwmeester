"""Does the FCC import work, and since when not?

Every round of the worker leaves a ``SyncRun``, also when nothing changed:
``fcc_sync_log`` only says what changed. Before 1 January 2027 there were no
runs, so the start of an older failure comes from that log.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.fcc_sync_log import FccSyncLog
from bouwmeester.models.sync_run import FAILED, OK, SyncRun
from bouwmeester.services.fcc_fout import FccUnreadableError
from bouwmeester.services.syncs.runner import tell_admins

BRON = "fcc"

# It is read every hour. A day without an error means that it worked in between.
_SAME_FAILURE = timedelta(days=1)

# A project or a field that failed has details; FCC itself failing has none.
_FETCH_FAILED = (
    FccSyncLog.direction == "inbound",
    FccSyncLog.action == "error",
    FccSyncLog.opdracht_id.is_(None),
    func.coalesce(func.json_typeof(FccSyncLog.details), "null") == "null",
)


@dataclass(frozen=True)
class FccStatus:
    last_import: datetime | None
    failing_since: datetime | None = None
    reden: str | None = None


async def record_run(
    session: AsyncSession,
    started_at: datetime,
    changed: int,
    error: FccUnreadableError | None,
) -> None:
    """Keep how this round went, and tell the admins after a day of failures."""
    run = SyncRun(
        bron=BRON,
        status=FAILED if error else OK,
        changed=changed,
        message=error.reden if error else None,
        started_at=started_at,
        finished_at=datetime.now(UTC),
    )
    session.add(run)
    await session.commit()
    await tell_admins(session, run, naam="bedragen uit FCC", waar="Beheer > Systeem")


async def fcc_status(session: AsyncSession) -> FccStatus:
    last_ok = await session.scalar(
        select(func.max(SyncRun.finished_at)).where(
            SyncRun.bron == BRON, SyncRun.status == OK
        )
    )
    last_change = await session.scalar(
        select(func.max(FccSyncLog.created_at)).where(
            FccSyncLog.direction == "inbound", FccSyncLog.action != "error"
        )
    )
    last_import = max((t for t in (last_ok, last_change) if t), default=None)

    last_run = await session.scalar(
        select(SyncRun)
        .where(SyncRun.bron == BRON)
        .order_by(SyncRun.created_at.desc())
        .limit(1)
    )
    if last_run is None or last_run.status != FAILED:
        return FccStatus(last_import)
    errors = (
        select(FccSyncLog.created_at)
        .where(*_FETCH_FAILED)
        .order_by(FccSyncLog.created_at.desc())
    )
    if last_import is not None:
        errors = errors.where(FccSyncLog.created_at > last_import)
    since = last_run.created_at
    for moment in (await session.execute(errors)).scalars():
        if since - moment > _SAME_FAILURE:
            break
        since = min(since, moment)
    return FccStatus(last_import, since, last_run.message)
