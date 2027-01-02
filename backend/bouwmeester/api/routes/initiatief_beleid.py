"""What an initiatief works on in Beleid, and the Kamerstukken for it.

Who sees the initiatief reads; a contributor changes. Outside it everything is
404, the same as an initiatief that does not exist.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.deps import require_found
from bouwmeester.api.routes.initiatief_rollen import _bijdrager, _zichtbaar
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.initiatief_context import (
    InitiatiefContext,
    get_initiatief_context,
)
from bouwmeester.core.permissions import (
    PermissionContext,
    get_permission_context,
    require_permission,
)
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief_node import InitiatiefNode, InitiatiefStukWeg
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.schema.initiatief_beleid import (
    InitiatiefOnderwerp,
    InitiatiefOnderwerpCreate,
    InitiatiefStukken,
)
from bouwmeester.services import initiatief_beleid
from bouwmeester.services.activity_service import log_activity

router = APIRouter(prefix="/initiatieven/{initiatief_id}", tags=["initiatief-beleid"])

NIET_OM_AAN_TE_WERKEN = (
    "Een initiatief werkt aan een probleem, beleidsoptie, maatregel of instrument."
    " Een doel volgt vanzelf uit de verbindingen daarvan."
)


@router.get("/onderwerpen", response_model=list[InitiatiefOnderwerp])
async def list_initiatief_onderwerpen(
    initiatief_id: UUID,
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    _perm=Depends(require_permission("node:read")),
) -> list[InitiatiefOnderwerp]:
    """Waar dit initiatief in Beleid aan werkt, met het doel erachter."""
    await _zichtbaar(db, initiatief_id, init_ctx)
    return await initiatief_beleid.onderwerpen_van(db, initiatief_id)


@router.post(
    "/onderwerpen",
    response_model=list[InitiatiefOnderwerp],
    status_code=status.HTTP_201_CREATED,
)
async def link_initiatief_onderwerp(
    initiatief_id: UUID,
    data: InitiatiefOnderwerpCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    perm_ctx: PermissionContext = Depends(get_permission_context),
    _perm=Depends(require_permission("node:read")),
) -> list[InitiatiefOnderwerp]:
    """Zet een onderwerp bij waar dit initiatief aan werkt."""
    initiatief = await _bijdrager(
        db, initiatief_id, init_ctx, current_user, perm_ctx, rollen=False
    )
    node = require_found(
        await db.scalar(select(CorpusNode).where(CorpusNode.id == data.node_id)),
        "Onderwerp",
    )
    if node.node_type not in initiatief_beleid.WERKT_AAN:
        raise HTTPException(status_code=400, detail=NIET_OM_AAN_TE_WERKEN)
    if await _link(db, initiatief_id, node.id) is None:
        db.add(InitiatiefNode(initiatief_id=initiatief_id, node_id=node.id))
        await db.flush()
        await log_activity(
            db,
            current_user,
            None,
            "initiatief_node.added",
            node_id=node.id,
            details={
                "initiatief_id": str(initiatief_id),
                "initiatief": initiatief.naam,
                "title": node.title,
            },
        )
    return await initiatief_beleid.onderwerpen_van(db, initiatief_id)


async def _link(
    db: AsyncSession, initiatief_id: UUID, node_id: UUID
) -> InitiatiefNode | None:
    return await db.scalar(
        select(InitiatiefNode).where(
            InitiatiefNode.initiatief_id == initiatief_id,
            InitiatiefNode.node_id == node_id,
        )
    )


@router.delete("/onderwerpen/{node_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unlink_initiatief_onderwerp(
    initiatief_id: UUID,
    node_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    """Haal een onderwerp weg; het onderwerp zelf blijft in Beleid staan."""
    initiatief = await _bijdrager(
        db, initiatief_id, init_ctx, current_user, perm_ctx, rollen=False
    )
    link = require_found(await _link(db, initiatief_id, node_id), "Koppeling")
    await db.delete(link)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "initiatief_node.removed",
        node_id=node_id,
        details={"initiatief_id": str(initiatief_id), "initiatief": initiatief.naam},
    )


@router.get("/stukken", response_model=InitiatiefStukken)
async def list_initiatief_stukken(
    initiatief_id: UUID,
    limit: int = Query(default=50, ge=1, le=500),
    terloops: bool = Query(
        default=False,
        description="Ook stukken die een zoekterm alleen in het voorbijgaan noemen",
    ),
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    _perm=Depends(require_permission("parlementair:read")),
) -> InitiatiefStukken:
    """Kamerstukken van de laatste drie maanden voor dit initiatief, met waarom."""
    await _zichtbaar(db, initiatief_id, init_ctx)
    return await initiatief_beleid.stukken_van(
        db, initiatief_id, limit=limit, terloops=terloops
    )


async def _weg(
    db: AsyncSession, initiatief_id: UUID, item_id: UUID
) -> InitiatiefStukWeg | None:
    return await db.scalar(
        select(InitiatiefStukWeg).where(
            InitiatiefStukWeg.initiatief_id == initiatief_id,
            InitiatiefStukWeg.parlementair_item_id == item_id,
        )
    )


@router.put("/stukken/{item_id}/weg", status_code=status.HTTP_204_NO_CONTENT)
async def haal_stuk_weg(
    initiatief_id: UUID,
    item_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    """Dit Kamerstuk hoort niet bij dit initiatief. Elders blijft het staan."""
    await _bijdrager(db, initiatief_id, init_ctx, current_user, perm_ctx, rollen=False)
    require_found(
        await db.scalar(
            select(ParlementairItem.id).where(ParlementairItem.id == item_id)
        ),
        "Kamerstuk",
    )
    if await _weg(db, initiatief_id, item_id) is None:
        db.add(
            InitiatiefStukWeg(
                initiatief_id=initiatief_id,
                parlementair_item_id=item_id,
                person_id=current_user.id if current_user else None,
            )
        )
        await db.flush()


@router.delete("/stukken/{item_id}/weg", status_code=status.HTTP_204_NO_CONTENT)
async def zet_stuk_terug(
    initiatief_id: UUID,
    item_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    """Hoort er toch bij."""
    await _bijdrager(db, initiatief_id, init_ctx, current_user, perm_ctx, rollen=False)
    if weg := await _weg(db, initiatief_id, item_id):
        await db.delete(weg)
        await db.flush()
