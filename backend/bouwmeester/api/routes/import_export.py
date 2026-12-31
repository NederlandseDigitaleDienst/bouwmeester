"""API routes for bulk import and export."""

import io

from fastapi import APIRouter, Depends, Query, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.deps import validate_csv_upload
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.permissions import require_system_permission
from bouwmeester.core.visibility import unrestricted_db
from bouwmeester.schema.import_export import ImportResult
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.archimate_export_service import (
    ArchiMateExportService,
)
from bouwmeester.services.export_service import ExportService
from bouwmeester.services.import_service import ImportService

router = APIRouter(tags=["import-export"])

# import_export:* only comes with a system-wide role that may also download the
# whole database.  An export that silently lacks rows would be worse.
whole_corpus_db = unrestricted_db("import en export gaan over het hele corpus")


# ── Import routes ──────────────────────────────────────────────────────


@router.post("/import/politieke-inputs", response_model=ImportResult)
async def import_politieke_inputs(
    file: UploadFile,
    current_user: OptionalUser,
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:import")),
) -> ImportResult:
    """Upload a CSV to bulk-import politieke inputs."""
    content = await validate_csv_upload(file)
    service = ImportService(db)
    result = await service.import_politieke_inputs_csv(content)

    await log_activity(
        db,
        current_user,
        None,
        "import.politieke_inputs",
        details={"created": result.created, "errors": len(result.errors)},
    )

    return result


@router.post("/import/nodes", response_model=ImportResult)
async def import_nodes(
    file: UploadFile,
    current_user: OptionalUser,
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:import")),
) -> ImportResult:
    """Upload a CSV to bulk-import generic nodes."""
    content = await validate_csv_upload(file)
    service = ImportService(db)
    result = await service.import_nodes_csv(content)

    await log_activity(
        db,
        current_user,
        None,
        "import.nodes",
        details={"created": result.created, "errors": len(result.errors)},
    )

    return result


@router.post("/import/edges", response_model=ImportResult)
async def import_edges(
    file: UploadFile,
    current_user: OptionalUser,
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:import")),
) -> ImportResult:
    """Upload a CSV to bulk-import edges."""
    content = await validate_csv_upload(file)
    service = ImportService(db)
    result = await service.import_edges_csv(content)

    await log_activity(
        db,
        current_user,
        None,
        "import.edges",
        details={"created": result.created, "errors": len(result.errors)},
    )

    return result


# ── Export routes ──────────────────────────────────────────────────────


@router.get("/export/nodes")
async def export_nodes(
    current_user: OptionalUser,
    node_type: str | None = Query(None),
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:export")),
) -> StreamingResponse:
    """Export all nodes as CSV (optionally filtered by node_type)."""
    service = ExportService(db)
    csv_content = await service.export_nodes_csv(node_type=node_type)
    return StreamingResponse(
        io.StringIO(csv_content),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=nodes.csv"},
    )


@router.get("/export/edges")
async def export_edges(
    current_user: OptionalUser,
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:export")),
) -> StreamingResponse:
    """Export all edges as CSV."""
    service = ExportService(db)
    csv_content = await service.export_edges_csv()
    return StreamingResponse(
        io.StringIO(csv_content),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=edges.csv"},
    )


@router.get("/export/corpus")
async def export_corpus(
    current_user: OptionalUser,
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:export")),
) -> JSONResponse:
    """Export full corpus as JSON (nodes + edges + types)."""
    service = ExportService(db)
    data = await service.export_corpus_json()
    return JSONResponse(
        content=data,
        headers={"Content-Disposition": ("attachment; filename=corpus.json")},
    )


@router.get("/export/archimate")
async def export_archimate(
    current_user: OptionalUser,
    db: AsyncSession = Depends(whole_corpus_db),
    _perm=Depends(require_system_permission("import_export:export")),
) -> StreamingResponse:
    """Export corpus as ArchiMate Exchange Format XML."""
    service = ArchiMateExportService(db)
    xml_content = await service.export_archimate_xml()
    return StreamingResponse(
        io.StringIO(xml_content),
        media_type="application/xml",
        headers={
            "Content-Disposition": ("attachment; filename=bouwmeester-archimate.xml")
        },
    )
