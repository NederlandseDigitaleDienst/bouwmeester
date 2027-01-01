"""API routes for FCC (Fortes Change Cloud) sync management."""

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.api.deps import require_found
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import require_permission, require_system_permission
from bouwmeester.core.visibility import unrestricted, unrestricted_db
from bouwmeester.models.fcc_sync_log import FccSyncLog
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.repositories.opdracht import OpdrachtRepository
from bouwmeester.schema.fcc import (
    FccAansluiting,
    FccBegrotingsjaarBevestigen,
    FccBegrotingsjaarResponse,
    FccConflictResolution,
    FccConflictResolveRequest,
    FccLastSyncResponse,
    FccSchemaResponse,
    FccSyncLogResponse,
    FccSyncTriggerResponse,
    SyncDirection,
    SyncStatus,
)
from bouwmeester.schema.opdracht import OpdrachtResponse
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.fcc_export_service import FccExportService
from bouwmeester.services.fcc_fout import FccUnreadableError
from bouwmeester.services.fcc_import_service import FccImportService
from bouwmeester.services.fcc_jaren import (
    current_begrotingsjaar,
    fcc_stand,
    is_superseded,
)
from bouwmeester.services.fcc_status import fcc_status

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/fcc", tags=["fcc"])

# FCC knows no eenheden: a project we skip because this person does not see its
# opdracht would look new, and be added a second time.
SYNC = "FCC loopt over alle opdrachten"
sync_db = unrestricted_db(SYNC)


async def _connected(db: AsyncSession) -> FccImportService:
    service = FccImportService(db)
    if await service.get_client() is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="FCC is nog niet ingesteld"
        )
    return service


def _fcc_unreachable(
    reden: str = "FCC gaf geen bruikbaar antwoord.",
) -> HTTPException:
    return HTTPException(
        status.HTTP_502_BAD_GATEWAY, detail=f"{reden} Er is niets gewijzigd."
    )


@router.get(
    "/sync/last",
    response_model=FccLastSyncResponse,
)
async def get_last_sync(
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> FccLastSyncResponse:
    """When FCC was last read, and since when it cannot be."""
    with unrestricted(db, SYNC):
        stand = await fcc_status(db)
    return FccLastSyncResponse(
        last_synced_at=stand.last_import,
        failing_since=stand.failing_since,
        reden=stand.reden,
    )


@router.get("/begrotingsjaar", response_model=FccBegrotingsjaarResponse)
async def get_fcc_begrotingsjaar(
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("opdracht:read")),
) -> FccBegrotingsjaarResponse:
    """Which year the FCC amounts are about, for the note above the opdrachten."""
    if await FccImportService(db).get_client() is None:
        jaar = current_begrotingsjaar()
        return FccBegrotingsjaarResponse(
            fcc_jaar=jaar, huidig_jaar=jaar, wacht=False, gekoppeld=False
        )
    stand = await fcc_stand(db)
    return FccBegrotingsjaarResponse(
        fcc_jaar=stand.jaar, huidig_jaar=stand.huidig_jaar, wacht=stand.wacht
    )


@router.put("/begrotingsjaar", response_model=FccSyncTriggerResponse)
async def confirm_fcc_begrotingsjaar(
    data: FccBegrotingsjaarBevestigen,
    current_user: OptionalUser,
    db: AsyncSession = Depends(sync_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> FccSyncTriggerResponse:
    """Confirm which year FCC is in, and take over its amounts for that year."""
    service = await _connected(db)
    vorig_jaar = (await fcc_stand(db)).jaar
    try:
        pulled = await service.bevestig_jaar(
            data.begrotingsjaar, current_user.naam if current_user else None
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FccUnreadableError as exc:
        raise _fcc_unreachable(exc.reden) from exc
    await log_activity(
        db,
        current_user,
        None,
        "opdracht.begrotingsjaar_bevestigd",
        details={
            "wijzigingen": {
                "begrotingsjaar": [str(vorig_jaar), str(data.begrotingsjaar)]
            },
            "opdrachten": pulled,
        },
    )
    return FccSyncTriggerResponse(pulled=pulled, pushed=0)


@router.get("/aansluiting", response_model=FccAansluiting)
async def get_aansluiting(
    current_user: OptionalUser,
    db: AsyncSession = Depends(sync_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> FccAansluiting:
    """Compare the amounts in FCC with ours, project by project."""
    service = await _connected(db)
    try:
        return await service.aansluiting()
    except FccUnreadableError as exc:
        raise _fcc_unreachable(exc.reden) from exc


@router.post(
    "/sync/trigger",
    response_model=FccSyncTriggerResponse,
)
async def trigger_sync(
    current_user: OptionalUser,
    db: AsyncSession = Depends(sync_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> FccSyncTriggerResponse:
    """Trigger a manual FCC sync cycle (pull, push if enabled, then match contacts)."""

    import_service = FccImportService(db)
    pull_count = await import_service.poll_and_import()
    if import_service.read_error is not None:
        raise _fcc_unreachable(import_service.read_error.reden)

    push_count = 0
    if await import_service.is_push_enabled():
        export_service = FccExportService(db)
        push_count = await export_service.push_pending()

    contacts_matched = 0
    if pull_count > 0:
        from bouwmeester.services.opdracht_matching_service import (
            OpdrachtMatchingService,
        )

        svc = OpdrachtMatchingService(db)
        match_result = await svc.match_all_unlinked()
        contacts_matched = match_result["matched"]

    return FccSyncTriggerResponse(
        pulled=pull_count, pushed=push_count, contacts_matched=contacts_matched
    )


@router.get(
    "/sync/logs",
    response_model=list[FccSyncLogResponse],
)
async def list_sync_logs(
    current_user: OptionalUser,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    opdracht_id: UUID | None = None,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> list[FccSyncLogResponse]:
    """List FCC sync audit log entries."""
    stmt = select(FccSyncLog).order_by(FccSyncLog.created_at.desc())
    if opdracht_id is not None:
        stmt = stmt.where(FccSyncLog.opdracht_id == opdracht_id)
    stmt = stmt.offset(skip).limit(limit)
    result = await db.execute(stmt)
    return [FccSyncLogResponse.model_validate(row) for row in result.scalars().all()]


@router.get(
    "/schema",
    response_model=FccSchemaResponse,
)
async def get_fcc_schema(
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> FccSchemaResponse:
    """Discover available FCC OData entity sets via $metadata."""

    service = FccImportService(db)
    client = await service.get_client()
    if client is None:
        return FccSchemaResponse(entity_sets={})
    async with client:
        metadata = await client.discover_metadata()
    return FccSchemaResponse(entity_sets=metadata.get("entity_sets", {}))


@router.get(
    "/conflicts",
    response_model=list[OpdrachtResponse],
)
async def list_conflicts(
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> list[OpdrachtResponse]:
    """List opdrachten with FCC sync conflicts."""
    stmt = (
        select(Opdracht)
        .where(Opdracht.sync_status == SyncStatus.conflict)
        .options(selectinload(Opdracht.node_koppelingen))
        .order_by(Opdracht.updated_at.desc())
    )
    result = await db.execute(stmt)
    return [OpdrachtResponse.model_validate(row) for row in result.scalars().all()]


@router.post(
    "/conflicts/{opdracht_id}/resolve",
    response_model=OpdrachtResponse,
)
async def resolve_conflict(
    opdracht_id: UUID,
    data: FccConflictResolveRequest,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> OpdrachtResponse:
    """Resolve an FCC sync conflict for an opdracht."""

    repo = OpdrachtRepository(db)
    opdracht = require_found(await repo.get(opdracht_id), "Opdracht")

    if opdracht.sync_status != SyncStatus.conflict:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Deze opdracht heeft geen verschil met FCC dat op een keuze wacht",
        )

    import_service = FccImportService(db)
    if data.resolution == FccConflictResolution.use_theirs:
        with unrestricted(db, SYNC):
            opgelost = await import_service.pull_single(opdracht_id)
    elif (
        opdracht.sync_direction != SyncDirection.inbound
        and await import_service.is_push_enabled()
        and not await is_superseded(db, opdracht)
        and not (await fcc_stand(db)).wacht
    ):
        with unrestricted(db, SYNC):
            opgelost = await FccExportService(db).push_single(opdracht_id, force=True)
    else:
        # We may not write this one to FCC: keep our amounts here only.
        await import_service.keep_ours(opdracht)
        opgelost = True
    if not opgelost:
        raise _fcc_unreachable()

    # Re-fetch to pick up sync state changes
    opdracht = require_found(await repo.get(opdracht_id), "Opdracht")
    return OpdrachtResponse.model_validate(opdracht)


@router.post(
    "/opdrachten/{opdracht_id}/push",
    response_model=OpdrachtResponse,
)
async def push_opdracht(
    opdracht_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("fcc:sync")),
) -> OpdrachtResponse:
    """Push a single opdracht to FCC (requires FCC_PUSH_ENABLED)."""

    import_service = FccImportService(db)
    if not await import_service.is_push_enabled():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Terugschrijven naar FCC staat uit",
        )

    repo = OpdrachtRepository(db)
    opdracht = require_found(await repo.get(opdracht_id), "Opdracht")

    export_service = FccExportService(db)
    with unrestricted(db, SYNC):
        await export_service.push_single(opdracht_id)

    # Re-fetch to pick up sync state changes
    opdracht = require_found(await repo.get(opdracht_id), "Opdracht")
    return OpdrachtResponse.model_validate(opdracht)
