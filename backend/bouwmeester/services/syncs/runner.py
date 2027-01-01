"""Run one source: fetch, check, apply, check, commit, record."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.sync_run import (
    BAD_STATUSES,
    FAILED,
    HELD,
    OK,
    OPEN_STATUSES,
    REQUESTED,
    RUNNING,
    SyncRun,
)
from bouwmeester.services.sync_notifications import (
    notify_super_admins,
    resolve_sync_alerts,
)
from bouwmeester.services.syncs.base import (
    SuspiciousResultError,
    SyncSource,
    check_outcome,
    check_size,
)

log = logging.getLogger(__name__)

# So long a source may fail before an admin hears about it.
TELL_AFTER = timedelta(days=1)


async def open_run(session: AsyncSession, bron: str) -> SyncRun | None:
    """The run of *bron* that waits or runs, if any."""
    return (
        await session.execute(
            select(SyncRun).where(
                SyncRun.bron == bron, SyncRun.status.in_(OPEN_STATUSES)
            )
        )
    ).scalar_one_or_none()


async def request_run(
    session: AsyncSession,
    bron: str,
    *,
    forced: bool = False,
    requested_by_id: uuid.UUID | None = None,
) -> SyncRun:
    """Put a run of *bron* in the queue of the worker.

    One that is waiting or running already is given back: asking twice does
    not run twice.
    """
    run = SyncRun(
        bron=bron,
        status=REQUESTED,
        forced=forced,
        requested_by_id=requested_by_id,
        # Not the database's now(), which is the start of the transaction: the
        # order of two runs is what the checks compare by.
        created_at=datetime.now(UTC),
    )
    try:
        async with session.begin_nested():
            session.add(run)
    except IntegrityError:
        existing = await open_run(session, bron)
        if existing is None:  # it finished in between
            return await request_run(
                session, bron, forced=forced, requested_by_id=requested_by_id
            )
        if forced and existing.status == REQUESTED:
            existing.forced = True
            existing.requested_by_id = requested_by_id
            await session.flush()
        return existing
    return run


async def last_good_size(session: AsyncSession, bron: str) -> int | None:
    return (
        await session.execute(
            select(SyncRun.size)
            .where(
                SyncRun.bron == bron, SyncRun.status == OK, SyncRun.size.is_not(None)
            )
            .order_by(SyncRun.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def _is_news(session: AsyncSession, run: SyncRun) -> bool:
    """Is this the moment to tell someone that a source does not work?

    A held result waits for a person, so that is said at once.  A failed run is
    tried again by itself and nothing is lost meanwhile, so that is only said
    when it still fails after ``TELL_AFTER``.  Both once, until a good run.
    """
    last_ok = (
        select(func.max(SyncRun.created_at))
        .where(SyncRun.bron == run.bron, SyncRun.status == OK)
        .scalar_subquery()
    )
    earlier = list(
        (
            await session.execute(
                select(SyncRun.finished_at)
                .where(
                    SyncRun.bron == run.bron,
                    SyncRun.id != run.id,
                    SyncRun.status == run.status,
                    SyncRun.finished_at.is_not(None),
                    SyncRun.created_at
                    > func.coalesce(last_ok, datetime.min.replace(tzinfo=UTC)),
                )
                .order_by(SyncRun.created_at)
            )
        ).scalars()
    )
    if run.status == HELD:
        return not earlier
    if not earlier:
        return False
    tell_from = earlier[0] + TELL_AFTER
    return earlier[-1] < tell_from <= run.finished_at


def _describe(exc: BaseException) -> str:
    """What went wrong, for Beheer > Bronnen."""
    if isinstance(exc, TimeoutError):
        return "Het ophalen duurde te lang."
    if isinstance(exc, httpx.HTTPStatusError):
        code, host = exc.response.status_code, exc.request.url.host
        if code == 429 or code >= 500:
            return f"Storing bij {host} (foutcode {code})."
        return f"De bron weigerde {exc.request.url} (foutcode {code})."[:500]
    if isinstance(exc, httpx.TransportError):
        return f"De bron was niet bereikbaar ({type(exc).__name__})."
    return f"{type(exc).__name__}: {exc}".strip()[:500]


async def execute_run(
    session: AsyncSession, source: SyncSource, run: SyncRun
) -> SyncRun:
    """Carry out *run*.  Never raises for a fault of the source.

    Everything ``apply`` writes sits in one savepoint: it all stays or it all
    goes.  The record of the run stays either way.
    """
    run.status = RUNNING
    run.started_at = datetime.now(UTC)
    await session.commit()

    try:
        # Only the fetch: cutting off a query leaves a connection nobody can use.
        async with asyncio.timeout(source.timeout.total_seconds()):
            data = await source.fetch(session)
        run.size = source.size(data)
        check_size(
            source,
            run.size,
            await last_good_size(session, source.bron),
            forced=run.forced,
        )
        async with session.begin_nested():
            outcome = await source.apply(session, data, run.id)
            await session.flush()
            check_outcome(source, run.size, outcome, forced=run.forced)
        run.status = OK
        run.added = outcome.added
        run.changed = outcome.changed
        run.ended = outcome.ended
        run.warnings = outcome.warnings
        run.notes = outcome.notes
    except SuspiciousResultError as exc:
        run.status = HELD
        run.message = str(exc)
        log.warning("Sync %s tegengehouden: %s", source.bron, exc)
    except Exception as exc:
        run.status = FAILED
        run.message = _describe(exc)
        log.exception("Sync %s mislukt", source.bron)

    run.finished_at = datetime.now(UTC)
    await session.commit()
    log.info(
        "Sync %s: %s, %s regels, +%d ~%d -%d",
        source.bron,
        run.status,
        run.size,
        run.added,
        run.changed,
        run.ended,
    )
    await tell_admins(session, run, naam=source.naam, waar="Beheer > Bronnen")
    return run


async def tell_admins(
    session: AsyncSession, run: SyncRun, *, naam: str, waar: str
) -> None:
    """Tell the super admins about a run that went wrong, if it is news.

    After a good run what was told before is settled.
    """
    try:
        if run.status == OK:
            async with session.begin_nested():
                await resolve_sync_alerts(session, naam)
            await session.commit()
        if run.status not in BAD_STATUSES:
            return
        if not await _is_news(session, run):
            return
        if run.status == HELD:
            title = f"Ophalen tegengehouden: {naam}"
            what = f"{run.message} Er is niets gewijzigd."
        else:
            title = f"Ophalen lukt al een dag niet: {naam}"
            what = (
                "De gegevens die er waren zijn blijven staan en het wordt "
                "vanzelf opnieuw geprobeerd."
            )
        async with session.begin_nested():
            await notify_super_admins(
                session, title=title, message=f"{what} Kijk bij {waar}."
            )
        await session.commit()
    except Exception:
        log.exception("Melding over sync %s niet verstuurd", run.bron)


async def last_finished_runs(session: AsyncSession) -> dict[str, SyncRun]:
    """The latest run per source that is not waiting or running."""
    return await _latest_per_bron(session, SyncRun.status.not_in(OPEN_STATUSES))


async def last_good_runs(session: AsyncSession) -> dict[str, SyncRun]:
    return await _latest_per_bron(session, SyncRun.status == OK)


async def _latest_per_bron(session: AsyncSession, condition) -> dict[str, SyncRun]:
    newest = (
        select(
            SyncRun.id,
            func.row_number()
            .over(partition_by=SyncRun.bron, order_by=SyncRun.created_at.desc())
            .label("nr"),
        )
        .where(condition)
        .subquery()
    )
    rows = (
        await session.execute(
            select(SyncRun)
            .join(newest, newest.c.id == SyncRun.id)
            .where(newest.c.nr == 1)
        )
    ).scalars()
    return {run.bron: run for run in rows}
