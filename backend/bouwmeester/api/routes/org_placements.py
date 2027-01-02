"""API routes for org placement requests (onboarding)."""

from collections.abc import Sequence
from datetime import UTC, date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import (
    can_manage_members,
    managed_subtree_ids,
    require_can_decide_placement_request,
)
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, get_permission_context
from bouwmeester.models.org_placement_request import OrgPlacementRequest
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.schema.notification import NotificationCreate
from bouwmeester.schema.org_placement import (
    OrgPlacementRequestCreate,
    OrgPlacementRequestResponse,
    OrgPlacementRequestUpdate,
)
from bouwmeester.schema.person import Werkgever
from bouwmeester.services.notification_service import NotificationService
from bouwmeester.services.onboarding_service import sync_mattermost_stil
from bouwmeester.services.werkgever import (
    checked_werkgever,
    in_dienst_bij,
    onderdeel_van,
)

router = APIRouter(prefix="/org-placements", tags=["org-placements"])


async def _to_responses(
    db: AsyncSession, requests: Sequence[OrgPlacementRequest]
) -> list[OrgPlacementRequestResponse]:
    werkgevers = await in_dienst_bij(db, requests)
    onder = await onderdeel_van(db, (req.organisatie_eenheid_id for req in requests))
    return [
        _to_response(req, werkgevers[req.id], onder[req.organisatie_eenheid_id])
        for req in requests
    ]


def _to_response(
    req: OrgPlacementRequest, werkgever: Werkgever | None, onder: str | None
) -> OrgPlacementRequestResponse:
    return OrgPlacementRequestResponse(
        id=req.id,
        person_id=req.person_id,
        person_naam=req.person.naam if req.person else "",
        organisatie_eenheid_id=req.organisatie_eenheid_id,
        eenheid_naam=req.organisatie_eenheid.naam if req.organisatie_eenheid else "",
        onderdeel_van=onder,
        dienstverband=req.dienstverband,
        werkgever_eenheid_id=req.werkgever_eenheid_id,
        in_dienst_bij=werkgever,
        status=req.status,
        requested_at=req.requested_at,
        decided_at=req.decided_at,
        decided_by=req.decided_by,
    )


def _load_options():
    return [
        selectinload(OrgPlacementRequest.person),
        selectinload(OrgPlacementRequest.organisatie_eenheid),
    ]


@router.post(
    "/request",
    response_model=OrgPlacementRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def request_placement(
    data: OrgPlacementRequestCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> OrgPlacementRequestResponse:
    """Submit a placement request for the current user."""
    if current_user is None:
        raise HTTPException(status_code=401, detail="Inloggen vereist")

    await checked_werkgever(
        db,
        eenheid_id=data.organisatie_eenheid_id,
        dienstverband=data.dienstverband,
        werkgever_id=data.werkgever_eenheid_id,
    )

    # A person can only request one team at a time. Reject if a pending
    # request for this same eenheid already exists; withdraw any pending
    # requests for other eenheden so the new one supersedes them.
    pending_stmt = select(OrgPlacementRequest).where(
        OrgPlacementRequest.person_id == current_user.id,
        OrgPlacementRequest.status == "pending",
    )
    for existing in (await db.execute(pending_stmt)).scalars().all():
        if existing.organisatie_eenheid_id == data.organisatie_eenheid_id:
            raise HTTPException(
                status_code=409,
                detail="Er staat al een verzoek open voor deze eenheid",
            )
        await db.delete(existing)
    await db.flush()

    req = OrgPlacementRequest(
        person_id=current_user.id,
        organisatie_eenheid_id=data.organisatie_eenheid_id,
        dienstverband=data.dienstverband,
        werkgever_eenheid_id=data.werkgever_eenheid_id,
    )
    db.add(req)
    await db.flush()
    await db.refresh(req, attribute_names=["person", "organisatie_eenheid"])

    # Notify the team manager and admins
    notif_svc = NotificationService(db)
    eenheid_naam = req.organisatie_eenheid.naam if req.organisatie_eenheid else ""
    person_naam = req.person.naam if req.person else ""
    await notif_svc.notify_placement_request(
        person_naam=person_naam,
        eenheid_id=req.organisatie_eenheid_id,
        eenheid_naam=eenheid_naam,
    )

    return (await _to_responses(db, [req]))[0]


@router.get("/my-requests", response_model=list[OrgPlacementRequestResponse])
async def my_requests(
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> list[OrgPlacementRequestResponse]:
    """List the current user's placement requests (all statuses)."""
    if current_user is None:
        raise HTTPException(status_code=401, detail="Inloggen vereist")
    stmt = (
        select(OrgPlacementRequest)
        .where(OrgPlacementRequest.person_id == current_user.id)
        .options(*_load_options())
        .order_by(OrgPlacementRequest.requested_at.desc())
    )
    result = await db.execute(stmt)
    return await _to_responses(db, result.scalars().all())


@router.get("/pending", response_model=list[OrgPlacementRequestResponse])
async def list_pending(
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> list[OrgPlacementRequestResponse]:
    """List pending placement requests (for managers of the requested eenheid)."""
    stmt = (
        select(OrgPlacementRequest)
        .where(OrgPlacementRequest.status == "pending")
        .options(*_load_options())
        .order_by(OrgPlacementRequest.requested_at.desc())
    )
    # Managers see requests for their eenheden and everything below them
    if not perm_ctx.is_authenticated:
        return []
    managed = await managed_subtree_ids(db, perm_ctx)
    if managed is not None:
        stmt = stmt.where(OrgPlacementRequest.organisatie_eenheid_id.in_(managed))
    if perm_ctx.person_id is not None and not perm_ctx.is_super_admin:
        # Nobody decides their own request, so it does not belong in the list.
        stmt = stmt.where(OrgPlacementRequest.person_id != perm_ctx.person_id)
    result = await db.execute(stmt)
    return await _to_responses(db, result.scalars().all())


@router.patch("/{id}", response_model=OrgPlacementRequestResponse)
async def update_placement_request(
    id: UUID,
    data: OrgPlacementRequestUpdate,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> OrgPlacementRequestResponse:
    """Correct a pending request: where someone works and who employs them."""
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid

    stmt = (
        select(OrgPlacementRequest)
        .where(OrgPlacementRequest.id == id)
        .options(*_load_options())
        # Two people who decide at once: the second sees what the first did.
        .with_for_update()
    )
    result = await db.execute(stmt)
    req = result.scalar_one_or_none()
    if req is None:
        raise HTTPException(status_code=404, detail="Verzoek niet gevonden")
    if req.status != "pending":
        raise HTTPException(status_code=400, detail="Verzoek is al afgehandeld")

    # Validate target eenheid exists
    target = await db.get(OrganisatieEenheid, data.organisatie_eenheid_id)
    if target is None:
        raise HTTPException(status_code=400, detail="Eenheid niet gevonden")

    # Only someone who may decide on the request may redirect it
    await require_can_decide_placement_request(
        db,
        perm_ctx,
        requester_id=req.person_id,
        eenheid_id=req.organisatie_eenheid_id,
    )

    if data.dienstverband is not None:
        # Who is new does not always know these words; who decides corrects it.
        await checked_werkgever(
            db,
            eenheid_id=data.organisatie_eenheid_id,
            dienstverband=data.dienstverband,
            werkgever_id=data.werkgever_eenheid_id,
        )
        req.dienstverband = data.dienstverband
        req.werkgever_eenheid_id = data.werkgever_eenheid_id
    elif req.werkgever_eenheid_id == data.organisatie_eenheid_id:
        # Redirected to the employer itself: then they simply work there.
        req.werkgever_eenheid_id = None
        req.dienstverband = "in_dienst"
    req.organisatie_eenheid_id = data.organisatie_eenheid_id
    await db.flush()
    await db.refresh(req, attribute_names=["organisatie_eenheid"])

    # If the changer doesn't manage the new eenheid, notify its manager
    should_notify = not await can_manage_members(
        db, perm_ctx, data.organisatie_eenheid_id
    )

    if should_notify:
        notif_svc = NotificationService(db)
        person_naam = req.person.naam if req.person else ""
        eenheid_naam = target.naam
        await notif_svc.notify_placement_request(
            person_naam=person_naam,
            eenheid_id=data.organisatie_eenheid_id,
            eenheid_naam=eenheid_naam,
        )

    return (await _to_responses(db, [req]))[0]


@router.post("/{id}/approve", response_model=OrgPlacementRequestResponse)
async def approve_placement(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> OrgPlacementRequestResponse:
    """Approve a placement request, creating a PersonOrganisatieEenheid record."""
    stmt = (
        select(OrgPlacementRequest)
        .where(OrgPlacementRequest.id == id)
        .options(*_load_options())
        # Two people who decide at once: the second sees what the first did.
        .with_for_update()
    )
    result = await db.execute(stmt)
    req = result.scalar_one_or_none()
    if req is None:
        raise HTTPException(status_code=404, detail="Verzoek niet gevonden")
    if req.status != "pending":
        raise HTTPException(status_code=400, detail="Verzoek is al afgehandeld")

    await require_can_decide_placement_request(
        db,
        perm_ctx,
        requester_id=req.person_id,
        eenheid_id=req.organisatie_eenheid_id,
    )

    already = await db.scalar(
        select(PersonOrganisatieEenheid.id).where(
            PersonOrganisatieEenheid.person_id == req.person_id,
            PersonOrganisatieEenheid.organisatie_eenheid_id
            == req.organisatie_eenheid_id,
            PersonOrganisatieEenheid.not_ended_on(date.today()),
        )
    )
    if already is not None:
        raise HTTPException(
            status_code=409, detail="Deze persoon is al ingedeeld bij deze eenheid"
        )

    req.status = "approved"
    req.decided_at = datetime.now(UTC)
    req.decided_by = current_user.id if current_user else None

    # Create the actual placement
    placement = PersonOrganisatieEenheid(
        person_id=req.person_id,
        organisatie_eenheid_id=req.organisatie_eenheid_id,
        dienstverband=req.dienstverband,
        werkgever_eenheid_id=req.werkgever_eenheid_id,
        start_datum=date.today(),
    )
    db.add(placement)
    await db.flush()

    # Onboarding: the Mattermost team and channels of the new eenheid.
    await sync_mattermost_stil(
        db, req.person_id, actor_id=current_user.id if current_user else None
    )

    # Notify the requester
    eenheid_naam = req.organisatie_eenheid.naam if req.organisatie_eenheid else ""
    notif_svc = NotificationService(db)
    await notif_svc.send(
        NotificationCreate(
            person_id=req.person_id,
            type="placement_approved",
            title=f"Toegevoegd aan: {eenheid_naam}",
            message=f"Je bent toegevoegd aan '{eenheid_naam}'.",
        )
    )

    return (await _to_responses(db, [req]))[0]


@router.post("/{id}/deny", response_model=OrgPlacementRequestResponse)
async def deny_placement(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> OrgPlacementRequestResponse:
    """Deny a placement request."""
    stmt = (
        select(OrgPlacementRequest)
        .where(OrgPlacementRequest.id == id)
        .options(*_load_options())
        # Two people who decide at once: the second sees what the first did.
        .with_for_update()
    )
    result = await db.execute(stmt)
    req = result.scalar_one_or_none()
    if req is None:
        raise HTTPException(status_code=404, detail="Verzoek niet gevonden")
    if req.status != "pending":
        raise HTTPException(status_code=400, detail="Verzoek is al afgehandeld")

    await require_can_decide_placement_request(
        db,
        perm_ctx,
        requester_id=req.person_id,
        eenheid_id=req.organisatie_eenheid_id,
    )

    req.status = "denied"
    req.decided_at = datetime.now(UTC)
    req.decided_by = current_user.id if current_user else None
    await db.flush()

    # Notify the requester
    eenheid_naam = req.organisatie_eenheid.naam if req.organisatie_eenheid else ""
    notif_svc = NotificationService(db)
    await notif_svc.send(
        NotificationCreate(
            person_id=req.person_id,
            type="placement_denied",
            title=f"Verzoek afgewezen: {eenheid_naam}",
            message=(
                f"Je verzoek om toegevoegd te worden aan '{eenheid_naam}' "
                f"is afgewezen. Je kunt een nieuw verzoek indienen."
            ),
        )
    )

    return (await _to_responses(db, [req]))[0]
