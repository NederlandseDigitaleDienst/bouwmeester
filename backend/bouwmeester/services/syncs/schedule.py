"""What is due, and the round of the worker.

The schedule lives in the database, not in a sleeping loop.  A deploy restarts
the worker several times a day; that must neither run everything again nor push
a weekly source ever further away.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.sync_run import (
    ABORTED,
    FAILED,
    HELD,
    OPEN_STATUSES,
    REQUESTED,
    RUNNING,
    SyncRun,
)
from bouwmeester.services.syncs.base import SyncSource
from bouwmeester.services.syncs.registry import SOURCES, SOURCES_BY_BRON
from bouwmeester.services.syncs.runner import (
    execute_run,
    last_finished_runs,
    request_run,
)

log = logging.getLogger(__name__)

# A source that failed is tried again sooner than its rhythm says.
RETRY_AFTER_FAILURE = timedelta(hours=3)
RETRY_AFTER_HELD = timedelta(days=1)
# Not at once: if it was the run itself that took the worker down, the other
# sources and loops get their turn before it tries again.
RETRY_AFTER_ABORT = timedelta(minutes=10)
# No good run for this many rounds: the schedule itself is in trouble.
OVERDUE_ROUNDS = 2


def next_due(source: SyncSource, last: SyncRun | None) -> datetime | None:
    """When *source* should run again.  ``None``: only when asked."""
    if source.every is None:
        return None
    if last is None or last.finished_at is None:
        return datetime.min.replace(tzinfo=UTC)
    wait = source.every
    if last.status == FAILED:
        wait = min(wait, RETRY_AFTER_FAILURE)
    elif last.status == HELD:
        wait = min(wait, RETRY_AFTER_HELD)
    elif last.status == ABORTED:
        wait = RETRY_AFTER_ABORT
    return last.finished_at + wait


def is_overdue(source: SyncSource, last_good: SyncRun | None, now: datetime) -> bool:
    """Has a source with a rhythm gone without a good run for too long?"""
    return (
        source.every is not None
        and last_good is not None
        and last_good.finished_at is not None
        and now - last_good.finished_at > source.every * OVERDUE_ROUNDS
    )


async def abort_interrupted(session: AsyncSession) -> int:
    """Close the runs a stopped worker left behind.

    Only for the start of the worker, which holds the lock that makes it the
    only one: a run that says "running" then belongs to a process that is gone.
    """
    result = await session.execute(
        update(SyncRun)
        .where(SyncRun.status == RUNNING)
        .values(
            status=ABORTED,
            finished_at=datetime.now(UTC),
            message="Afgebroken doordat de worker stopte.",
        )
    )
    await session.commit()
    return result.rowcount


async def pick_next(
    session: AsyncSession, now: datetime | None = None
) -> tuple[SyncSource, SyncRun] | None:
    """The run to do now: first what someone asked for, then what is due."""
    now = now or datetime.now(UTC)
    waiting = {
        run.bron: run
        for run in (
            await session.execute(
                select(SyncRun).where(SyncRun.status.in_(OPEN_STATUSES))
            )
        ).scalars()
    }
    for source in SOURCES:
        run = waiting.get(source.bron)
        if run is not None and run.status == REQUESTED:
            return source, run
    # A source that left the registry would otherwise wait forever.
    for bron, run in waiting.items():
        if bron not in SOURCES_BY_BRON:
            run.status = ABORTED
            run.finished_at = now

    last = await last_finished_runs(session)
    for source in SOURCES:
        due = next_due(source, last.get(source.bron))
        if due is not None and due <= now and source.bron not in waiting:
            return source, await request_run(session, source.bron)
    return None


async def run_next(session: AsyncSession) -> SyncRun | None:
    """Do one run, if there is one to do."""
    picked = await pick_next(session)
    if picked is None:
        await session.commit()
        return None
    source, run = picked
    return await execute_run(session, source, run)
