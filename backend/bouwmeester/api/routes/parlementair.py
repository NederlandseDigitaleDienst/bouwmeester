"""API routes for parliamentary item imports and review."""

import logging
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import Row, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.deps import require_found
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import require_can_change_resource_role
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import (
    PermissionContext,
    require_permission,
    require_system_permission,
)
from bouwmeester.core.visibility import unrestricted, unrestricted_db
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.edge import Edge
from bouwmeester.models.parlementair_item import ParlementairItem, SuggestedEdge
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.task import CLOSED_TASK_STATUSES, OPEN_TASK_STATUSES, Task
from bouwmeester.repositories.parlementair_item import (
    ParlementairItemRepository,
    SuggestedEdgeRepository,
)
from bouwmeester.schema.initiatief_beleid import OnderwerpProef, StukVoorInitiatief
from bouwmeester.schema.parlementair_item import (
    Oppakker,
    ParlementairItemResponse,
    StukInitiatief,
    StukkenResponse,
    StukKoppeling,
    StukLead,
    StukResponse,
    SuggestedEdgeResponse,
)
from bouwmeester.services import onderwerp_proef
from bouwmeester.services.activity_service import log_activity, resolve_actor
from bouwmeester.services.edge_schema_service import EdgeSchemaService
from bouwmeester.services.initiatief_beleid import initiatieven_van_stuk
from bouwmeester.services.notification_service import NotificationService

logger = logging.getLogger(__name__)

SUGGESTED_EDGE_DESCRIPTION = "Automatisch voorgesteld vanuit parlementaire import"


# How far back "since" starts when nobody says, and how far every next question
# overlaps the one before.  A stuk gets the time its import started, and shows
# only when that is done, after the language model.  Its summary can come later
# still.  Without the overlap a reader would miss both.
STUKKEN_DEFAULT = timedelta(days=7)
STUKKEN_OVERLAP = timedelta(minutes=15)


class FollowUpTask(BaseModel):
    title: str
    description: str | None = None
    assignee_id: UUID | None = None
    deadline: date | None = None


class PickUpRequest(BaseModel):
    person_id: UUID


class CompleteReviewRequest(BaseModel):
    eigenaar_id: UUID
    tasks: list[FollowUpTask] = []


router = APIRouter(prefix="/parlementair", tags=["parlementair"])

# The import matches new items with the whole corpus, like the worker does, no
# matter who presses the button.  Only counts go back.
import_db = unrestricted_db("de import werkt voor heel Bouwmeester")


async def _met_standen(
    repo: ParlementairItemRepository, items: list[ParlementairItem]
) -> list[ParlementairItemResponse]:
    standen = await repo.get_standen([item.id for item in items])
    found = []
    for item in items:
        response = ParlementairItemResponse.model_validate(item)
        response.stand, person = standen.get(item.id, (item.status, None))
        response.opgepakt_door = Oppakker.model_validate(person) if person else None
        found.append(response)
    return found


async def _met_stand(
    repo: ParlementairItemRepository, item: ParlementairItem
) -> ParlementairItemResponse:
    return (await _met_standen(repo, [item]))[0]


@router.get("/imports", response_model=list[ParlementairItemResponse])
async def list_imports(
    current_user: OptionalUser,
    status_filter: str | None = Query(
        None,
        alias="status",
        description=(
            "pending, imported, reviewed, rejected of out_of_scope. Een deel van "
            "imported: nieuw (laatste 30 dagen), opgepakt of niet_opgepakt."
        ),
    ),
    bron: str | None = None,
    type_filter: list[str] | None = Query(None, alias="type"),
    search: str | None = Query(None, max_length=500),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:read")),
) -> list[ParlementairItemResponse]:
    """List imported parliamentary items. Filter by status, bron, type, or search."""
    repo = ParlementairItemRepository(db)
    imports = await repo.get_all(
        status=status_filter,
        bron=bron,
        item_types=type_filter,
        search=search,
        skip=skip,
        limit=limit,
    )
    return await _met_standen(repo, imports)


def _koppelingen(links: list[Row]) -> list[StukKoppeling]:
    """A row per term becomes one link per initiatief or lead."""
    found: dict[tuple[UUID | None, UUID | None], StukKoppeling] = {}
    for link in links:
        koppeling = found.setdefault(
            (link.initiatief_id, link.lead_id),
            StukKoppeling(
                initiatief=StukInitiatief(id=link.initiatief_id, naam=link.naam)
                if link.initiatief_id
                else None,
                lead=StukLead(id=link.lead_id, title=link.title)
                if link.lead_id
                else None,
                gekoppeld_op=link.created_at,
            ),
        )
        if link.term:
            koppeling.termen.append(link.term)
        koppeling.gekoppeld_op = min(koppeling.gekoppeld_op, link.created_at)
    return list(found.values())


@router.get("/stukken", response_model=StukkenResponse)
async def list_stukken(
    current_user: OptionalUser,
    sinds: AwareDatetime | None = Query(
        None,
        description="Met tijdzone. Leeg is de laatste zeven dagen.",
    ),
    na_id: UUID | None = Query(
        None, description="volgende_na_id van het vorige antwoord, samen met sinds"
    ),
    type_filter: list[str] | None = Query(None, alias="type"),
    initiatief_id: UUID | None = None,
    lead_id: UUID | None = None,
    alleen_gekoppeld: bool = False,
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:read")),
) -> StukkenResponse:
    """Kamerstukken, news and announcements new since a moment, oldest first.

    Each with the initiatieven and leads it belongs to.  To keep up, pass
    ``volgende_sinds`` and ``volgende_na_id`` of one answer to the next
    question.  A stuk can come back (overlap, a new link): ``zaak_id`` tells.
    """
    now = datetime.now(UTC)
    repo = ParlementairItemRepository(db)
    # One more than asked tells whether there is more.
    found = await repo.get_new_since(
        sinds or now - STUKKEN_DEFAULT,
        after_id=na_id if sinds else None,
        item_types=type_filter,
        initiatief_id=initiatief_id,
        lead_id=lead_id,
        only_linked=alleen_gekoppeld,
        limit=limit + 1,
    )
    page, more = found[:limit], len(found) > limit

    links: dict[UUID, list[Row]] = defaultdict(list)
    for link in await repo.get_links([item.id for item, _ in page]):
        links[link.item_id].append(link)

    stukken = []
    for item, new_at in page:
        extra = item.extra_data or {}
        stukken.append(
            StukResponse(
                id=item.id,
                zaak_id=item.zaak_id,
                zaak_nummer=item.zaak_nummer,
                type=item.type,
                soort=extra.get("soort"),
                categorie=extra.get("categorie"),
                titel=item.titel,
                onderwerp=item.onderwerp,
                bron=item.bron,
                datum=item.datum,
                deadline=item.deadline,
                ministerie=item.ministerie,
                indieners=item.indieners or [],
                status=item.status,
                llm_samenvatting=item.llm_samenvatting,
                relevantie_score=extra.get("relevantie_score"),
                document_url=item.document_url,
                nieuw_op=new_at,
                koppelingen=_koppelingen(links[item.id]),
            )
        )
    return StukkenResponse(
        stukken=stukken,
        meer=more,
        volgende_sinds=page[-1][1] if more else now - STUKKEN_OVERLAP,
        volgende_na_id=page[-1][0].id if more else None,
    )


@router.get("/onderwerp-proef", response_model=OnderwerpProef)
async def get_onderwerp_proef(
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_system_permission("config:manage")),
) -> OnderwerpProef:
    """Welke onderwerpen het taalmodel bij Kamerstukken koos, en met welke zin."""
    return await onderwerp_proef.uitkomst(db)


@router.get("/imports/{import_id}", response_model=ParlementairItemResponse)
async def get_import(
    import_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:read")),
) -> ParlementairItemResponse:
    """Get a single parliamentary import item by ID."""
    repo = ParlementairItemRepository(db)
    item = await repo.get_by_id(import_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Kamerstuk niet gevonden")
    return await _met_stand(repo, item)


@router.get(
    "/imports/{import_id}/initiatieven", response_model=list[StukVoorInitiatief]
)
async def list_import_initiatieven(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:read")),
) -> list[StukVoorInitiatief]:
    """Voor welke initiatieven dit Kamerstuk is, en waarom."""
    return await initiatieven_van_stuk(db, import_id)


@router.post("/imports/trigger")
async def trigger_import(
    current_user: OptionalUser,
    item_types: list[str] | None = Query(None, alias="types"),
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(import_db),
    _perm=Depends(require_permission("parlementair:import")),
) -> dict:
    """Trigger a manual parliamentary item import poll."""
    from bouwmeester.services.parlementair_import_service import (
        ParlementairImportService,
    )

    service = ParlementairImportService(db)
    count = await service.poll_and_import(item_types=item_types)

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.import_triggered",
        details={"count": count},
    )

    return {"message": f"{count} items geïmporteerd", "imported": count}


@router.post("/imports/reprocess")
async def reprocess_imports(
    current_user: OptionalUser,
    item_type: Literal["motie", "kamervraag", "toezegging"] = Query("toezegging"),
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(import_db),
    _perm=Depends(require_permission("parlementair:import")),
) -> dict:
    """Re-process imported items that have no suggested edges.

    Runs LLM tag extraction and matching on items that were imported
    without it (e.g. toezeggingen before LLM was enabled).
    """
    from bouwmeester.services.parlementair_import_service import (
        ParlementairImportService,
    )

    service = ParlementairImportService(db)
    result = await service.reprocess_imported_items(item_type=item_type)

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.reprocess_triggered",
        details=result,
    )

    return result


@router.get("/review-queue", response_model=list[ParlementairItemResponse])
async def get_review_queue(
    current_user: OptionalUser,
    type_filter: str | None = Query(None, alias="type"),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:read")),
) -> list[ParlementairItemResponse]:
    """Get parliamentary items pending review, optionally filtered by type."""
    repo = ParlementairItemRepository(db)
    imports = await repo.get_review_queue(item_type=type_filter)
    return await _met_standen(repo, imports)


async def _finish_open_tasks(db: AsyncSession, import_id: UUID) -> None:
    """Mark the open tasks of an import item as done, whoever has them."""
    with unrestricted(db, "een oordeel sluit de taak ook bij een ander af"):
        result = await db.execute(
            select(Task).where(
                Task.parlementair_item_id == import_id,
                Task.status.notin_(CLOSED_TASK_STATUSES),
            )
        )
    for task in result.scalars().all():
        task.status = "done"
    await db.flush()


@router.put("/imports/{import_id}/reject", response_model=ParlementairItemResponse)
async def reject_import(
    import_id: UUID,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> ParlementairItemResponse:
    """Reject a parliamentary import item (sets status to rejected)."""
    repo = ParlementairItemRepository(db)
    item = await repo.get_by_id(import_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Kamerstuk niet gevonden")
    if item.status == "imported":
        # Rejecting is a verdict too: the task to review it is done. Left
        # open it stays in someone's list, and reopening adds a second one.
        await _finish_open_tasks(db, import_id)
    item = await repo.update_status(
        import_id, "rejected", reviewed_at=datetime.now(UTC)
    )

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.rejected",
        details={"item_id": str(import_id)},
    )

    return await _met_stand(repo, item)


@router.put("/imports/{import_id}/reopen", response_model=ParlementairItemResponse)
async def reopen_import(
    import_id: UUID,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> ParlementairItemResponse:
    """Reopen a rejected or out-of-scope item for review."""
    from bouwmeester.services.parlementair_import_service import (
        ParlementairImportService,
    )

    repo = ParlementairItemRepository(db)
    item = await repo.get_by_id(import_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Kamerstuk niet gevonden")
    if item.status not in ("rejected", "out_of_scope"):
        raise HTTPException(
            status_code=400,
            detail="Alleen afgewezen of buiten-scope items kunnen heropend worden",
        )

    # It counts as new again: someone asks to look at it.
    item = await repo.update_status(
        import_id, "imported", reviewed_at=None, imported_at=datetime.now(UTC)
    )
    if item is None:
        raise HTTPException(status_code=404, detail="Kamerstuk niet gevonden")

    # Ensure corpus node exists (out-of-scope items skip node creation)
    service = ParlementairImportService(db)
    item = await service.ensure_corpus_node(item)

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.reopened",
        details={"item_id": str(import_id)},
    )

    # Re-fetch to ensure all relationships are loaded for serialization
    item = await repo.get_by_id(import_id)
    return await _met_stand(repo, item)


@router.put("/imports/{import_id}/oppakken", response_model=ParlementairItemResponse)
async def pick_up_import(
    import_id: UUID,
    body: PickUpRequest,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> ParlementairItemResponse:
    """Put a stuk on someone's name: that is when it becomes a task."""
    repo = ParlementairItemRepository(db)
    # Two people at once: the second sees the task of the first.
    await db.execute(
        select(ParlementairItem.id)
        .where(ParlementairItem.id == import_id)
        .with_for_update()
    )
    item = require_found(await repo.get_by_id(import_id), "Kamerstuk")
    if item.status != "imported":
        raise HTTPException(
            status_code=409,
            detail="Dit Kamerstuk is al beoordeeld. Heropen het eerst.",
        )
    person = require_found(await db.get(Person, body.person_id), "Persoon")

    task = await db.scalar(
        select(Task)
        .where(
            Task.parlementair_item_id == import_id,
            Task.status.in_(OPEN_TASK_STATUSES),
        )
        .order_by(Task.assignee_id.is_(None), Task.created_at)
        .limit(1)
    )
    if task is None:
        from bouwmeester.services.parlementair_import_service import (
            ParlementairImportService,
        )

        task = await ParlementairImportService(db).create_review_task(item, person.id)
    elif task.assignee_id == person.id:
        return await _met_stand(repo, item)
    else:
        task.assignee_id = person.id
        await db.flush()

    resolved_id, _ = await resolve_actor(current_user, actor_id, db)
    await NotificationService(db).notify_task_assigned(
        task, person, actor_id=resolved_id
    )
    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.picked_up",
        task_id=task.id,
        details={"item_id": str(import_id), "person_id": str(person.id)},
    )
    item = require_found(await repo.get_by_id(import_id), "Kamerstuk")
    return await _met_stand(repo, item)


@router.post("/imports/{import_id}/complete", response_model=ParlementairItemResponse)
async def complete_review(
    import_id: UUID,
    body: CompleteReviewRequest,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("parlementair:review")),
) -> ParlementairItemResponse:
    """Complete review: assign eigenaar, create follow-up tasks, mark as reviewed."""
    repo = ParlementairItemRepository(db)
    item = await repo.get_by_id(import_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Kamerstuk niet gevonden")
    if item.corpus_node_id is None:
        raise HTTPException(
            status_code=400, detail="Dit Kamerstuk staat nog niet bij Beleid"
        )
    require_found(await db.get(CorpusNode, item.corpus_node_id), "Onderwerp")

    # Validate eigenaar person exists
    person = await db.get(Person, body.eigenaar_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Eigenaar niet gevonden")

    # Upsert eigenaar stakeholder on the corpus node
    stmt = select(ResourcePermission).where(
        ResourcePermission.resource_type == "corpus_node",
        ResourcePermission.resource_id == item.corpus_node_id,
        ResourcePermission.rol == "eigenaar",
    )
    owners = (
        (await db.execute(stmt.order_by(ResourcePermission.created_at))).scalars().all()
    )
    # A node can have several eigenaren; when the chosen one is among them
    # there is nothing to change.
    existing = next(
        (rp for rp in owners if rp.person_id == body.eigenaar_id),
        owners[0] if owners else None,
    )
    # Naming the first eigenaar of a freshly imported item is the point of
    # the review.  Replacing someone who already owns it is a change of
    # rights like any other.
    if existing is not None and existing.person_id != body.eigenaar_id:
        await require_can_change_resource_role(db, perm_ctx, existing, new_rol=None)
    if existing is None:
        db.add(
            ResourcePermission(
                person_id=body.eigenaar_id,
                resource_type="corpus_node",
                resource_id=item.corpus_node_id,
                rol="eigenaar",
            )
        )
    elif existing.person_id != body.eigenaar_id:
        existing.person_id = body.eigenaar_id
    await db.flush()

    # Auto-complete existing review tasks before creating new ones
    await _finish_open_tasks(db, import_id)

    # Create optional follow-up tasks
    for t in body.tasks:
        db.add(
            Task(
                node_id=item.corpus_node_id,
                parlementair_item_id=import_id,
                title=t.title,
                description=t.description,
                assignee_id=t.assignee_id,
                deadline=t.deadline,
                priority="normaal",
            )
        )
    await db.flush()

    # Update item status to reviewed
    item = await repo.update_status(
        import_id, "reviewed", reviewed_at=datetime.now(UTC)
    )

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.reviewed",
        details={"item_id": str(import_id), "eigenaar_id": str(body.eigenaar_id)},
    )

    return await _met_stand(repo, item)


class UpdateSuggestedEdgeRequest(BaseModel):
    edge_type_id: str


@router.patch("/edges/{edge_id}", response_model=SuggestedEdgeResponse)
async def update_suggested_edge(
    edge_id: UUID,
    body: UpdateSuggestedEdgeRequest,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> SuggestedEdgeResponse:
    """Update a suggested edge (e.g. change its edge type) before approval."""
    repo = SuggestedEdgeRepository(db)
    suggested_edge = await repo.get_by_id(edge_id)
    if suggested_edge is None:
        raise HTTPException(
            status_code=404, detail="Voorstel voor een verbinding niet gevonden"
        )
    if suggested_edge.status != "pending":
        raise HTTPException(status_code=400, detail="Dit voorstel is al beoordeeld")
    suggested_edge.edge_type_id = body.edge_type_id
    await db.flush()
    updated = await repo.get_by_id(edge_id)
    return SuggestedEdgeResponse.model_validate(updated)


def _require_pending(suggested_edge: SuggestedEdge) -> None:
    """Refuse a second verdict: approving twice would add the edge twice, and
    rejecting an approved one would leave its edge in the graph."""
    if suggested_edge.status != "pending":
        raise HTTPException(
            status_code=409,
            detail="Dit voorstel is al beoordeeld. Maak dat eerst ongedaan.",
        )


@router.put("/edges/{edge_id}/approve", response_model=SuggestedEdgeResponse)
async def approve_edge(
    edge_id: UUID,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> SuggestedEdgeResponse:
    """Approve a suggested edge, creating the actual edge in the graph."""
    suggested_edge_repo = SuggestedEdgeRepository(db)
    suggested_edge = await suggested_edge_repo.get_by_id(edge_id)
    if suggested_edge is None:
        raise HTTPException(
            status_code=404, detail="Voorstel voor een verbinding niet gevonden"
        )
    _require_pending(suggested_edge)

    # Fetch the parent item to get corpus_node_id
    item_repo = ParlementairItemRepository(db)
    item = await item_repo.get_by_id(suggested_edge.parlementair_item_id)
    if item is None or item.corpus_node_id is None:
        raise HTTPException(
            status_code=400,
            detail="Dit Kamerstuk staat nog niet bij Beleid",
        )

    # Validate against edge schema rules
    from_node = require_found(
        await db.get(CorpusNode, item.corpus_node_id), "Onderwerp"
    )
    to_node = require_found(
        await db.get(CorpusNode, suggested_edge.target_node_id), "Onderwerp"
    )
    error = await EdgeSchemaService(db).validate_edge(
        from_node.node_type, to_node.node_type, suggested_edge.edge_type_id
    )
    if error:
        raise HTTPException(status_code=422, detail=error)

    # Create actual Edge
    edge = Edge(
        from_node_id=item.corpus_node_id,
        to_node_id=suggested_edge.target_node_id,
        edge_type_id=suggested_edge.edge_type_id,
        description=SUGGESTED_EDGE_DESCRIPTION,
    )
    db.add(edge)
    await db.flush()

    # Update suggested edge status
    suggested_edge.status = "approved"
    suggested_edge.edge_id = edge.id
    suggested_edge.reviewed_at = datetime.now(UTC)
    await db.flush()

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.edge_approved",
        details={"suggested_edge_id": str(edge_id)},
    )

    updated = await suggested_edge_repo.get_by_id(edge_id)
    return SuggestedEdgeResponse.model_validate(updated)


@router.put("/edges/{edge_id}/reject", response_model=SuggestedEdgeResponse)
async def reject_edge(
    edge_id: UUID,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> SuggestedEdgeResponse:
    """Reject a suggested edge (sets status to rejected)."""
    repo = SuggestedEdgeRepository(db)
    suggested_edge = await repo.get_by_id(edge_id)
    if suggested_edge is None:
        raise HTTPException(
            status_code=404, detail="Voorstel voor een verbinding niet gevonden"
        )
    _require_pending(suggested_edge)
    updated = await repo.update_status(
        edge_id,
        "rejected",
        reviewed_at=datetime.now(UTC),
    )

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.edge_rejected",
        details={"suggested_edge_id": str(edge_id)},
    )

    return SuggestedEdgeResponse.model_validate(updated)


@router.put("/edges/{edge_id}/reset", response_model=SuggestedEdgeResponse)
async def reset_suggested_edge(
    edge_id: UUID,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("parlementair:review")),
) -> SuggestedEdgeResponse:
    """Reset a suggested edge back to pending, undoing approve/reject."""
    repo = SuggestedEdgeRepository(db)
    suggested_edge = await repo.get_by_id(edge_id)
    if suggested_edge is None:
        raise HTTPException(
            status_code=404, detail="Voorstel voor een verbinding niet gevonden"
        )

    # If it was approved, delete the actual edge that was created
    if suggested_edge.status == "approved" and suggested_edge.edge_id is not None:
        actual_edge = await db.get(Edge, suggested_edge.edge_id)
        if actual_edge is not None:
            await db.delete(actual_edge)

    suggested_edge.edge_id = None
    updated = await repo.update_status(
        edge_id,
        "pending",
        reviewed_at=None,
    )

    await log_activity(
        db,
        current_user,
        actor_id,
        "parlementair.edge_reset",
        details={"suggested_edge_id": str(edge_id)},
    )

    return SuggestedEdgeResponse.model_validate(updated)
