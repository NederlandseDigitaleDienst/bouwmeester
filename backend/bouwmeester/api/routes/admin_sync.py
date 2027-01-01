"""Beheer > Sync-status: how the syncs with outside sources are doing.

Nothing runs in a request.  A POST puts a run in the queue and the worker picks
it up within seconds, so there is one executor and a slow source cannot run into
the time limit of a request.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.permissions import require_system_permission
from bouwmeester.core.visibility import unrestricted_db
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.pending_reconciliation import PendingReconciliation
from bouwmeester.models.person import Person
from bouwmeester.models.sync_run import (
    FAILED,
    HELD,
    OPEN_STATUSES,
    RUNNING,
    SyncRun,
)
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.schema.sync import (
    SyncChangeResponse,
    SyncRequestedResponse,
    SyncRunResponse,
    SyncSourceResponse,
    SyncState,
    SyncStatusResponse,
)
from bouwmeester.services.detect_orphan_handmatig import (
    detect_orphan_handmatig_matches,
)
from bouwmeester.services.syncs.base import SyncSource
from bouwmeester.services.syncs.registry import SOURCES, SOURCES_BY_BRON
from bouwmeester.services.syncs.runner import (
    last_finished_runs,
    last_good_runs,
    request_run,
)
from bouwmeester.services.syncs.schedule import is_overdue, next_due
from bouwmeester.services.vertrek import open_signalen

router = APIRouter(prefix="/admin/sync", tags=["admin-sync"])
system_db = unrestricted_db("de syncs gaan over alle organisaties en personen")
_may_manage = require_system_permission("org:manage")


def _source_or_404(bron: str) -> SyncSource:
    source = SOURCES_BY_BRON.get(bron)
    if source is None:
        raise HTTPException(status_code=404, detail="Deze bron bestaat niet")
    return source


def _state(
    source: SyncSource,
    open_run: SyncRun | None,
    last: SyncRun | None,
    last_good: SyncRun | None,
    now: datetime,
) -> SyncState:
    if open_run is not None:
        return "running" if open_run.status == RUNNING else "queued"
    if last is None:
        return "never"
    if last.status == HELD:
        return "held"
    if last.status == FAILED:
        return "failed"
    if last_good is None:
        return "never"
    return "overdue" if is_overdue(source, last_good, now) else "ok"


@router.get("/status", response_model=SyncStatusResponse)
async def sync_status(
    db: AsyncSession = Depends(system_db),
    _perm=Depends(_may_manage),
) -> SyncStatusResponse:
    """Every source: what it is for, whether it works and when it last ran."""
    now = datetime.now(UTC)
    open_runs = {
        run.bron: run
        for run in (
            await db.execute(select(SyncRun).where(SyncRun.status.in_(OPEN_STATUSES)))
        ).scalars()
    }
    last = await last_finished_runs(db)
    good = await last_good_runs(db)
    changed_at = dict(
        (
            await db.execute(
                select(TooiSyncLog.bron, func.max(TooiSyncLog.created_at)).group_by(
                    TooiSyncLog.bron
                )
            )
        )
        .tuples()
        .all()
    )

    sources = []
    for source in SOURCES:
        last_run = last.get(source.bron)
        last_good = good.get(source.bron)
        due = next_due(source, last_run)
        sources.append(
            SyncSourceResponse(
                bron=source.bron,
                naam=source.naam,
                gebruik=source.gebruik,
                every_hours=(
                    source.every // timedelta(hours=1) if source.every else None
                ),
                state=_state(
                    source, open_runs.get(source.bron), last_run, last_good, now
                ),
                in_use=(await db.execute(source.in_use)).scalar_one(),
                in_use_label=source.in_use_label,
                last_run=(
                    SyncRunResponse.model_validate(last_run) if last_run else None
                ),
                last_good_at=last_good.finished_at if last_good else None,
                last_change_at=changed_at.get(source.bron),
                next_run_at=max(due, now) if due else None,
            )
        )
    return SyncStatusResponse(
        sources=sources,
        open_reconciliations=(
            await db.execute(
                select(func.count(PendingReconciliation.id)).where(
                    PendingReconciliation.status == "open",
                    PendingReconciliation.resource_type == "organisatie_eenheid",
                )
            )
        ).scalar_one(),
        open_vertrek=len(await open_signalen(db)),
    )


@router.get("/{bron}/runs", response_model=list[SyncRunResponse])
async def list_sync_runs(
    bron: str,
    limit: int = Query(10, ge=1, le=100),
    db: AsyncSession = Depends(system_db),
    _perm=Depends(_may_manage),
) -> list[SyncRun]:
    """The latest runs of a source, newest first."""
    _source_or_404(bron)
    return list(
        (
            await db.execute(
                select(SyncRun)
                .where(SyncRun.bron == bron)
                .order_by(SyncRun.created_at.desc())
                .limit(limit)
            )
        ).scalars()
    )


@router.get("/{bron}/changes", response_model=list[SyncChangeResponse])
async def list_sync_changes(
    bron: str,
    limit: int = Query(30, ge=1, le=200),
    db: AsyncSession = Depends(system_db),
    _perm=Depends(_may_manage),
) -> list[SyncChangeResponse]:
    """What a source changed, newest first, with the names as they are now."""
    _source_or_404(bron)
    rows = (
        await db.execute(
            select(TooiSyncLog, Person.naam, OrganisatieEenheid.naam)
            .outerjoin(Person, Person.id == TooiSyncLog.person_id)
            .outerjoin(
                OrganisatieEenheid,
                OrganisatieEenheid.id == TooiSyncLog.organisatie_eenheid_id,
            )
            .where(TooiSyncLog.bron == bron)
            .order_by(TooiSyncLog.created_at.desc(), TooiSyncLog.id)
            .limit(limit)
        )
    ).all()
    return [
        SyncChangeResponse(
            id=log.id,
            run_id=log.sync_run_id,
            action=log.action,
            onderwerp=persoon or organisatie,
            organisatie=organisatie if persoon else None,
            before=log.before,
            after=log.after,
            note=log.note,
            created_at=log.created_at,
        )
        for log, persoon, organisatie in rows
    ]


@router.post(
    "/orphan-handmatig",
    summary="Detecteer handmatige rijen die alsnog matchen op een TOOI-rij",
)
async def trigger_orphan_handmatig_scan(
    db: AsyncSession = Depends(system_db),
    _perm=Depends(_may_manage),
) -> dict:
    """Vind handmatige rijen (FCC-import zonder YAML-entry) die op afkorting
    of genormaliseerde naam matchen met een TOOI-rij. Genereert
    PendingReconciliation-rijen voor elke kandidaat zodat de admin ze
    via Beheer > Reconciliatie kan mergen.
    """
    stats = await detect_orphan_handmatig_matches(db)
    return {
        "scanned": stats.scanned,
        "found_match": stats.found_match,
        "new_reconciliations": stats.new_reconciliations,
        "already_pending": stats.already_pending,
    }


@router.post("/all", response_model=SyncRequestedResponse, status_code=202)
async def request_all_syncs(
    current_user: OptionalUser,
    db: AsyncSession = Depends(system_db),
    _perm=Depends(_may_manage),
) -> SyncRequestedResponse:
    """Fetch every source that has a rhythm, in order."""
    bronnen = [source.bron for source in SOURCES if source.every is not None]
    for bron in bronnen:
        await request_run(
            db, bron, requested_by_id=current_user.id if current_user else None
        )
    return SyncRequestedResponse(bronnen=bronnen)


@router.post("/{bron}", response_model=SyncRequestedResponse, status_code=202)
async def request_sync(
    bron: str,
    current_user: OptionalUser,
    forced: bool = Query(
        False, description="Verwerk ook wat de vorige keer is tegengehouden"
    ),
    db: AsyncSession = Depends(system_db),
    _perm=Depends(_may_manage),
) -> SyncRequestedResponse:
    """Fetch one source now."""
    source = _source_or_404(bron)
    await request_run(
        db,
        source.bron,
        forced=forced,
        requested_by_id=current_user.id if current_user else None,
    )
    return SyncRequestedResponse(bronnen=[source.bron])
