"""What the organisation agent proposes, and the decision of a person.

A super admin decides, or hands proposals about a placement to who leads the
eenheid.  ``can_decide_on_proposal`` in ``core/authority.py`` says who may.

POST /api/organisatie-voorstellen              - the agent files a series
GET  /api/organisatie-voorstellen?status=open  - what you decide on, or your own (agent)
POST /api/organisatie-voorstellen/goedkeuren   - carry out, one result each
POST /api/organisatie-voorstellen/afwijzen     - nothing changes
POST /api/organisatie-voorstellen/doorgeven    - let someone else decide
POST /api/organisatie-voorstellen/intrekken    - the agent takes its own back
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import updates_organisation
from bouwmeester.core.database import get_db
from bouwmeester.core.org_context import OrgContext, get_org_context
from bouwmeester.core.permissions import (
    PermissionContext,
    SuperAdminUser,
    get_permission_context,
)
from bouwmeester.models.person import Person
from bouwmeester.schema.organisatie_voorstel import (
    OrganisatieVoorstellenCreate,
    OrganisatieVoorstelResponse,
    VoorstellenBeslissen,
    VoorstellenDoorgeven,
    VoorstelStatus,
    VoorstelUitkomst,
)
from bouwmeester.services import organisatie_voorstellen as service

router = APIRouter(prefix="/organisatie-voorstellen", tags=["organisatie-voorstellen"])


async def _a_person_decides(current_user: OptionalUser) -> Person | None:
    """Never an agent, whatever its role. About which ones, the service checks."""
    if current_user is not None and current_user.is_agent:
        raise HTTPException(403, "Over een voorstel beslist een mens")
    return current_user


@router.post(
    "",
    response_model=list[OrganisatieVoorstelResponse],
    status_code=status.HTTP_201_CREATED,
)
async def propose_organisation_changes(
    data: OrganisatieVoorstellenCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> list[OrganisatieVoorstelResponse]:
    """File proposals, all or none. Nothing changes until someone approves."""
    if current_user is None or not updates_organisation(perm_ctx):
        raise HTTPException(403, "Alleen de agent die de organisatie bijwerkt")
    nieuw = {
        rij.id for rij in await service.dien_in(db, current_user, data.voorstellen)
    }
    eigen = await service.lijst(db, status="open", perm_ctx=perm_ctx, eigen=True)
    return [voorstel for voorstel in eigen if voorstel.id in nieuw]


@router.get("", response_model=list[OrganisatieVoorstelResponse])
async def list_organisation_proposals(
    status: VoorstelStatus = Query("open"),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> list[OrganisatieVoorstelResponse]:
    """The last 500 with this status.

    For a super admin all, for the agent its own, for anyone else what was
    handed to them.
    """
    eigen = not perm_ctx.is_super_admin and updates_organisation(perm_ctx)
    return await service.lijst(db, status=status, perm_ctx=perm_ctx, eigen=eigen)


@router.post("/goedkeuren", response_model=list[VoorstelUitkomst])
async def approve_organisation_proposals(
    data: VoorstellenBeslissen,
    beheerder: Person | None = Depends(_a_person_decides),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
    org_ctx: OrgContext = Depends(get_org_context),
) -> list[VoorstelUitkomst]:
    """Carry these out as whoever approves. What fails stays open, with the reason."""
    return await service.beslis(
        db,
        data.ids,
        goed=True,
        beheerder=beheerder,
        perm_ctx=perm_ctx,
        org_ctx=org_ctx,
    )


@router.post("/afwijzen", response_model=list[VoorstelUitkomst])
async def reject_organisation_proposals(
    data: VoorstellenBeslissen,
    beheerder: Person | None = Depends(_a_person_decides),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
    org_ctx: OrgContext = Depends(get_org_context),
) -> list[VoorstelUitkomst]:
    """Turn these down; nothing else changes."""
    return await service.beslis(
        db,
        data.ids,
        goed=False,
        beheerder=beheerder,
        perm_ctx=perm_ctx,
        org_ctx=org_ctx,
    )


@router.post("/doorgeven", response_model=list[VoorstelUitkomst])
async def hand_over_organisation_proposals(
    data: VoorstellenDoorgeven,
    beheerder: SuperAdminUser,
    _mens: Person | None = Depends(_a_person_decides),
    db: AsyncSession = Depends(get_db),
) -> list[VoorstelUitkomst]:
    """Let who leads the eenheid decide on these, or take them back."""
    return await service.geef_door(
        db, data.ids, person_id=data.person_id, beheerder=beheerder
    )


@router.post("/intrekken", response_model=list[VoorstelUitkomst])
async def withdraw_organisation_proposals(
    data: VoorstellenBeslissen,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> list[VoorstelUitkomst]:
    """Take back what you filed yourself, as long as nobody decided on it."""
    if current_user is None or not updates_organisation(perm_ctx):
        raise HTTPException(403, "Alleen de agent die de organisatie bijwerkt")
    return await service.trek_in(db, current_user, data.ids)
