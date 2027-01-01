"""API routes for initiatieven."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.deps import require_deleted, require_found
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import (
    require_can_change_grants,
    require_can_grant_resource_role,
)
from bouwmeester.core.database import get_db
from bouwmeester.core.initiatief_context import (
    InitiatiefContext,
    get_initiatief_context,
    initiatief_niveau,
)
from bouwmeester.core.permissions import (
    PermissionContext,
    get_permission_context,
)
from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.person import Person
from bouwmeester.repositories.initiatief import InitiatiefRepository
from bouwmeester.repositories.lead_column import LeadColumnRepository
from bouwmeester.schema.initiatief import (
    EENHEID_ROL_RANK,
    InitiatiefCreate,
    InitiatiefDetailResponse,
    InitiatiefEenheidCreate,
    InitiatiefEenheidResponse,
    InitiatiefEenheidUpdate,
    InitiatiefEenheidWithNameResponse,
    InitiatiefListItemResponse,
    InitiatiefMemberCreate,
    InitiatiefMemberResponse,
    InitiatiefPersoonResponse,
    InitiatiefResponse,
    InitiatiefSettingsUpdate,
    InitiatiefUpdate,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.casus_team_service import (
    casusrollen_bijwerken,
    personen_met_casusrol,
    rangen,
)

router = APIRouter(prefix="/initiatieven", tags=["initiatieven"])


async def _resolve_access_level(
    repo: InitiatiefRepository,
    initiatief_id: UUID,
    user: OptionalUser,
    perm_ctx: PermissionContext | None = None,
) -> str | None:
    """Return the highest access level the user has on this initiatief.

    Collects levels from all sources and returns the maximum:
    - Super admin / system RBAC permissions
    - Direct membership via ResourcePermission
    - Eenheid membership via resource_permission (eenheid-scoped)

    The rule itself lives in ``core.initiatief_context.initiatief_niveau``,
    so the casus guards in ``core.authority`` use the same one.
    """
    return await initiatief_niveau(repo.session, initiatief_id, user, perm_ctx)


async def _require_access(
    repo: InitiatiefRepository,
    initiatief_id: UUID,
    user: OptionalUser,
    perm_ctx: PermissionContext | None,
    required_level: str,
) -> None:
    """Raise 403 unless user has at least the required access level."""
    level = await _resolve_access_level(repo, initiatief_id, user, perm_ctx)
    if level is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Geen toegang tot dit initiatief",
        )
    if EENHEID_ROL_RANK.get(level, 0) < EENHEID_ROL_RANK.get(required_level, 0):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Onvoldoende rechten voor deze actie",
        )


@router.get("", response_model=list[InitiatiefListItemResponse])
async def list_initiatieven(
    current_user: OptionalUser,
    search: str | None = Query(None, max_length=200),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
) -> list[InitiatiefListItemResponse]:
    repo = InitiatiefRepository(db)
    items = await repo.get_all(skip=skip, limit=limit, search=search, init_ctx=init_ctx)
    stats = await repo.get_list_stats([i.id for i in items])
    return [
        InitiatiefListItemResponse.model_validate(i).model_copy(update=stats[i.id])
        for i in items
    ]


@router.post(
    "",
    response_model=InitiatiefResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_initiatief(
    data: InitiatiefCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> InitiatiefResponse:
    repo = InitiatiefRepository(db)
    created_by_id = current_user.id if current_user else None
    initiatief = await repo.create(data, created_by_id=created_by_id)

    await log_activity(
        db,
        current_user,
        None,
        "initiatief.created",
        details={"initiatief_id": str(initiatief.id), "naam": initiatief.naam},
    )

    return InitiatiefResponse.model_validate(initiatief)


@router.get("/{id}", response_model=InitiatiefDetailResponse)
async def get_initiatief(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefDetailResponse:
    repo = InitiatiefRepository(db)
    initiatief = require_found(await repo.get_detail(id), "Initiatief")
    # Resolve access level (also serves as the membership check)
    access_level = await _resolve_access_level(repo, id, current_user, perm_ctx)
    if access_level is None and current_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Initiatief niet gevonden",
        )
    from bouwmeester.repositories.resource_permission import (
        ResourcePermissionRepository,
    )

    # Fetch all resource permissions for this initiatief

    rp_repo = ResourcePermissionRepository(db)
    all_perms = await rp_repo.list_for_resource("initiatief", id, include_eenheid=True)

    # Split into person-scoped (members) and eenheid-scoped
    members = [
        InitiatiefMemberResponse(
            initiatief_id=rp.resource_id,
            person_id=rp.person_id,
            person_naam=rp.person.naam if rp.person else "",
            rol=rp.rol,
            created_at=rp.created_at,
        )
        for rp in all_perms
        if rp.person_id is not None
    ]
    eenheden = [
        InitiatiefEenheidResponse(
            initiatief_id=rp.resource_id,
            eenheid_id=rp.organisatie_eenheid_id,
            eenheid_naam=rp.eenheid.naam if rp.eenheid else "",
            rol=rp.rol,
            created_at=rp.created_at,
        )
        for rp in all_perms
        if rp.organisatie_eenheid_id is not None
    ]
    resp = InitiatiefDetailResponse.model_validate(initiatief)
    resp.members = members
    resp.eenheden = eenheden
    resp.access_level = access_level
    resp.casus_fases_is_voorstel = not initiatief.casus_fases
    return resp


@router.get("/{id}/personen", response_model=list[InitiatiefPersoonResponse])
async def list_initiatief_personen(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> list[InitiatiefPersoonResponse]:
    """Personen die dit initiatief kunnen zien, direct of via een eenheid.

    Dit is de kandidatenlijst voor een casusteam: alleen wie het initiatief
    ziet, kan trekker of teamlid van een casus eronder worden.
    """
    repo = InitiatiefRepository(db)
    require_found(await repo.get_by_id(id), "Initiatief")
    access_level = await _resolve_access_level(repo, id, current_user, perm_ctx)
    if access_level is None and current_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Initiatief niet gevonden",
        )
    personen = await repo.list_persons_with_access(id)
    direct, via = await repo.access_sources(id)
    out = []
    for p in personen:
        resp = InitiatiefPersoonResponse.model_validate(p)
        resp.rol = direct.get(p.id)
        resp.via_eenheden = via.get(p.id, [])
        out.append(resp)
    return out


@router.put("/{id}", response_model=InitiatiefResponse)
async def update_initiatief(
    id: UUID,
    data: InitiatiefUpdate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefResponse:
    repo = InitiatiefRepository(db)
    await _require_access(repo, id, current_user, perm_ctx, "contributor")
    initiatief = require_found(await repo.update(id, data), "Initiatief")

    await log_activity(
        db,
        current_user,
        None,
        "initiatief.updated",
        details={"initiatief_id": str(initiatief.id), "naam": initiatief.naam},
    )

    return InitiatiefResponse.model_validate(initiatief)


async def _geen_casussen_in_weggehaalde_fase(
    db: AsyncSession, initiatief_id: UUID, nieuw: list
) -> None:
    """Een fase weghalen waar nog casussen in staan kan niet (409).

    Anders staat er een casus in een fase die niet meer bestaat. Lege lijst
    betekent het voorstel; dan gelden die fases.

    Een casus in de koelkast houdt zijn fase, maar staat op het bord in de
    koelkast en niet in de kolom van die fase. De melding zegt dat erbij,
    anders lijkt de kolom leeg en de melding onwaar.
    """
    from sqlalchemy import func

    from bouwmeester.models.casus import Casus
    from bouwmeester.schema.casus_fases import geldende_casus_fases

    blijft = {f.id for f in geldende_casus_fases(nieuw)}
    stmt = (
        select(
            Casus.fase,
            func.count(),
            func.count(Casus.koelkast_sinds),
            func.count(Casus.afgewezen_sinds),
        )
        .where(Casus.initiatief_id == initiatief_id)
        .group_by(Casus.fase)
    )
    vast = {
        fase: (n, koelkast, afgewezen)
        for fase, n, koelkast, afgewezen in (await db.execute(stmt)).all()
        if fase not in blijft
    }
    if vast:

        def telling(n: int, koelkast: int) -> str:
            if not koelkast:
                return str(n)
            if koelkast == n:
                return f"{n} in de koelkast"
            return f"{n}, waarvan {koelkast} in de koelkast"

        lijst = ", ".join(
            f"{fase} ({telling(n, k)})" for fase, (n, k, _) in sorted(vast.items())
        )
        detail = (
            f"Er staan nog casussen in fases die je weghaalt: {lijst}. "
            "Verplaats die casussen eerst naar een andere fase."
        )
        if any(a for _, _, a in vast.values()):
            detail += (
                " Ook een afgewezen casus houdt zijn fase. Sleep hem vanuit"
                " Afgewezen naar een fase die blijft."
            )
        if any(k for _, k, _ in vast.values()):
            detail += (
                " Een casus in de koelkast staat op het bord in de koelkast,"
                " niet in de kolom van zijn fase. Sleep hem vanuit de koelkast"
                " naar een fase die blijft."
            )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


@router.put("/{id}/settings", response_model=InitiatiefResponse)
async def update_initiatief_settings(
    id: UUID,
    data: InitiatiefSettingsUpdate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefResponse:
    """Update settings (slug, toggles, score-labels). Eigenaar only."""
    repo = InitiatiefRepository(db)
    await _require_access(repo, id, current_user, perm_ctx, "eigenaar")
    if "casus_fases" in data.model_fields_set:
        await _geen_casussen_in_weggehaalde_fase(db, id, data.casus_fases or [])
    vooraf = require_found(await repo.get_by_id(id), "Initiatief")
    if data.public_page_enabled and not vooraf.public_page_enabled:
        # Buiten staat het op een adres van de overheid; iedereen kan een
        # initiatief maken, dus eigenaar zijn is daarvoor niet genoeg.
        if current_user is not None and not perm_ctx.is_super_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Een systeembeheerder zet de publieke pagina aan",
            )
    casussen_gaan_aan = bool(data.casussen_enabled) and not vooraf.casussen_enabled
    initiatief = require_found(await repo.update_settings(id, data), "Initiatief")
    if casussen_gaan_aan:
        # Het leadbord krijgt de kolommen die een lead met casus volgt.
        await LeadColumnRepository(db).voeg_casuskolommen_toe(id)
    details = {
        "initiatief_id": str(initiatief.id),
        "fields": list(data.model_dump(exclude_unset=True).keys()),
    }
    if "casus_fases" in data.model_fields_set:
        # Een andere laatste fase: wat daar niet meer staat, is niet meer
        # afgerond en gaat terug naar binnen.
        from bouwmeester.services.publieke_casussen import (
            trek_casussen_in_buiten_laatste_fase,
        )

        ingetrokken = await trek_casussen_in_buiten_laatste_fase(db, initiatief)
        if ingetrokken:
            details["casussen_niet_meer_vrijgegeven"] = ingetrokken
    if casussen_gaan_aan or "casus_fases" in data.model_fields_set:
        from bouwmeester.services.lead_volgt_casus import laat_leads_volgen

        await laat_leads_volgen(
            db, initiatief, current_user.id if current_user else None
        )

    await log_activity(
        db, current_user, None, "initiatief.settings_updated", details=details
    )

    return InitiatiefResponse.model_validate(initiatief)


@router.delete("/{id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_initiatief(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    repo = InitiatiefRepository(db)
    await _require_access(repo, id, current_user, perm_ctx, "eigenaar")
    initiatief = require_found(await repo.get_by_id(id), "Initiatief")
    initiatief_naam = initiatief.naam

    # Clean up resource_permission rows
    from sqlalchemy import delete as sa_delete

    from bouwmeester.models.resource_permission import ResourcePermission

    await db.execute(
        sa_delete(ResourcePermission).where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.resource_id == id,
        )
    )
    # Taken onder een vraag zonder casus hangen alleen aan die vraag. De vraag
    # gaat via de cascade mee, en dan zou de taak zonder anker blijven
    # (fk_task_issue zet issue_id leeg): die ruimen we eerst op, en hun
    # bijlagebestanden na de commit.
    from bouwmeester.models.issue import Issue
    from bouwmeester.models.task import Task
    from bouwmeester.models.task_attachment import TaskAttachment

    losse_vraag_taken = select(Task.id).where(
        Task.casus_id.is_(None),
        Task.issue_id.in_(
            select(Issue.id).where(Issue.casus_id.is_(None), Issue.initiatief_id == id)
        ),
    )
    with unrestricted(db, "elk bestand moet weg, van elke taak"):
        losse_bijlagen = list(
            await db.scalars(
                select(TaskAttachment.pad).where(
                    TaskAttachment.task_id.in_(losse_vraag_taken)
                )
            )
        )
    await db.execute(sa_delete(Task).where(Task.id.in_(losse_vraag_taken)))
    # De casussen gaan via de cascade mee; hun teams (resource_permission
    # zonder FK) ruimen we hier op, anders blijven er rollen op een casus
    # staan die niet meer bestaat.
    from sqlalchemy import select as sa_select

    from bouwmeester.models.casus import Casus

    await db.execute(
        sa_delete(ResourcePermission).where(
            ResourcePermission.resource_type == "casus",
            ResourcePermission.resource_id.in_(
                sa_select(Casus.id).where(Casus.initiatief_id == id)
            ),
        )
    )
    # Zo ook hun Mattermost-kanalen (scope_id zonder FK). Anders wijst de
    # koppeling naar een casus die er niet meer is: het kanaal is dan nergens
    # meer te koppelen, en alleen een systeembeheerder haalt hem nog weg.
    from bouwmeester.models.mattermost_channel_link import (
        SCOPE_CASUS,
        MattermostChannelLink,
    )

    await db.execute(
        sa_delete(MattermostChannelLink).where(
            MattermostChannelLink.scope_type == SCOPE_CASUS,
            MattermostChannelLink.scope_id.in_(
                sa_select(Casus.id).where(Casus.initiatief_id == id)
            ),
        )
    )

    # Bijlagen van casustaken: de rijen gaan via de cascade mee, de
    # bestanden ruimen we na de commit op.
    from bouwmeester.core.storage import delete_blob
    from bouwmeester.repositories.casus import (
        bijlage_paden_van_casussen,
        verslag_paden,
    )

    casus_ids = list(
        (await db.execute(sa_select(Casus.id).where(Casus.initiatief_id == id)))
        .scalars()
        .all()
    )
    bijlage_paden = await bijlage_paden_van_casussen(db, casus_ids) + losse_bijlagen
    # De onderzoeksverslagen van alle vragen, in een casus of los.
    bijlage_paden += await verslag_paden(db, casus_ids=casus_ids, initiatief_id=id)

    require_deleted(await repo.delete(id), "Initiatief")

    await log_activity(
        db,
        current_user,
        None,
        "initiatief.deleted",
        details={"initiatief_id": str(id), "naam": initiatief_naam},
    )
    await db.commit()
    for pad in bijlage_paden:
        await delete_blob(pad)


# ---------------------------------------------------------------------------
# Member management
# ---------------------------------------------------------------------------


@router.post(
    "/{id}/members",
    response_model=InitiatiefMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_member(
    id: UUID,
    data: InitiatiefMemberCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefMemberResponse:
    repo = InitiatiefRepository(db)
    require_found(await repo.get_by_id(id), "Initiatief")
    await require_can_grant_resource_role(
        db,
        perm_ctx,
        resource_type="initiatief",
        resource_id=id,
        rol=data.rol,
        target_person_id=data.person_id,
    )
    # Eerst de persoon: anders meldt de unieke index een onbekende persoon
    # ook als "al lid".
    require_found(await db.get(Person, data.person_id), "Persoon")
    try:
        member = await repo.add_member(id, data.person_id, data.rol)
    except IntegrityError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Deze persoon is al lid van dit initiatief",
        ) from None

    await log_activity(
        db,
        current_user,
        None,
        "initiatief_member.added",
        details={
            "initiatief_id": str(id),
            "person_id": str(data.person_id),
            "rol": data.rol,
        },
    )

    return InitiatiefMemberResponse(
        initiatief_id=member.resource_id,
        person_id=member.person_id,
        person_naam=member.person.naam if member.person else "",
        rol=member.rol,
        created_at=member.created_at,
    )


@router.delete(
    "/{id}/members/{person_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_member(
    id: UUID,
    person_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    repo = InitiatiefRepository(db)
    await require_can_change_grants(
        db,
        perm_ctx,
        resource_type="initiatief",
        resource_id=id,
        person_id=person_id,
        new_rol=None,
    )
    voor = await rangen(db, id, [person_id])
    if not await repo.remove_member(id, person_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lid niet gevonden",
        )

    await log_activity(
        db,
        current_user,
        None,
        "initiatief_member.removed",
        details={"initiatief_id": str(id), "person_id": str(person_id)},
    )
    await casusrollen_bijwerken(db, id, voor, current_user=current_user)


@router.put(
    "/{id}/members/{person_id}",
    response_model=InitiatiefMemberResponse,
)
async def update_member_role(
    id: UUID,
    person_id: UUID,
    data: InitiatiefMemberCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefMemberResponse:
    """Update a member's role (e.g. promote to eigenaar)."""
    repo = InitiatiefRepository(db)
    await require_can_change_grants(
        db,
        perm_ctx,
        resource_type="initiatief",
        resource_id=id,
        person_id=person_id,
        new_rol=data.rol,
    )
    voor = await rangen(db, id, [person_id])
    member = await repo.update_member_role(id, person_id, data.rol)
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lid niet gevonden",
        )

    await log_activity(
        db,
        current_user,
        None,
        "initiatief_member.updated",
        details={
            "initiatief_id": str(id),
            "person_id": str(person_id),
            "rol": data.rol,
        },
    )
    await casusrollen_bijwerken(db, id, voor, current_user=current_user)

    return InitiatiefMemberResponse(
        initiatief_id=member.resource_id,
        person_id=member.person_id,
        person_naam=member.person.naam if member.person else "",
        rol=member.rol,
        created_at=member.created_at,
    )


# ---------------------------------------------------------------------------
# Eenheid management
# ---------------------------------------------------------------------------


@router.post(
    "/{id}/eenheden",
    response_model=InitiatiefEenheidResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_eenheid(
    id: UUID,
    data: InitiatiefEenheidCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefEenheidResponse:
    from sqlalchemy.exc import IntegrityError

    repo = InitiatiefRepository(db)
    require_found(await repo.get_by_id(id), "Initiatief")
    await require_can_grant_resource_role(
        db,
        perm_ctx,
        resource_type="initiatief",
        resource_id=id,
        rol=data.rol,
        target_eenheid_id=data.eenheid_id,
    )
    try:
        rp = await repo.add_eenheid(id, data.eenheid_id, data.rol)
    except IntegrityError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Eenheid is al gekoppeld aan dit initiatief",
        )

    await log_activity(
        db,
        current_user,
        None,
        "initiatief_eenheid.added",
        details={
            "initiatief_id": str(id),
            "eenheid_id": str(data.eenheid_id),
            "rol": data.rol,
        },
    )

    return InitiatiefEenheidResponse(
        initiatief_id=rp.resource_id,
        eenheid_id=rp.organisatie_eenheid_id,
        eenheid_naam=rp.eenheid.naam if rp.eenheid else "",
        rol=rp.rol,
        created_at=rp.created_at,
    )


@router.delete(
    "/{id}/eenheden/{eenheid_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_eenheid(
    id: UUID,
    eenheid_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    repo = InitiatiefRepository(db)
    await require_can_change_grants(
        db,
        perm_ctx,
        resource_type="initiatief",
        resource_id=id,
        eenheid_id=eenheid_id,
        new_rol=None,
    )
    voor = await rangen(db, id, await personen_met_casusrol(db, id))
    if not await repo.remove_eenheid(id, eenheid_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Eenheid niet gevonden",
        )

    await log_activity(
        db,
        current_user,
        None,
        "initiatief_eenheid.removed",
        details={"initiatief_id": str(id), "eenheid_id": str(eenheid_id)},
    )
    await casusrollen_bijwerken(db, id, voor, current_user=current_user)


@router.put(
    "/{id}/eenheden/{eenheid_id}",
    response_model=InitiatiefEenheidResponse,
)
async def update_eenheid_rol(
    id: UUID,
    eenheid_id: UUID,
    data: InitiatiefEenheidUpdate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefEenheidResponse:
    """Update an eenheid's role on this initiatief."""
    repo = InitiatiefRepository(db)
    await require_can_change_grants(
        db,
        perm_ctx,
        resource_type="initiatief",
        resource_id=id,
        eenheid_id=eenheid_id,
        new_rol=data.rol,
    )
    voor = await rangen(db, id, await personen_met_casusrol(db, id))
    rp = await repo.update_eenheid_rol(id, eenheid_id, data.rol)
    if rp is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Eenheid niet gevonden",
        )

    await log_activity(
        db,
        current_user,
        None,
        "initiatief_eenheid.updated",
        details={
            "initiatief_id": str(id),
            "eenheid_id": str(eenheid_id),
            "rol": data.rol,
        },
    )
    await casusrollen_bijwerken(db, id, voor, current_user=current_user)

    return InitiatiefEenheidResponse(
        initiatief_id=rp.resource_id,
        eenheid_id=rp.organisatie_eenheid_id,
        eenheid_naam=rp.eenheid.naam if rp.eenheid else "",
        rol=rp.rol,
        created_at=rp.created_at,
    )


# ---------------------------------------------------------------------------
# Eenheid → initiatieven (reverse lookup)
# ---------------------------------------------------------------------------


@router.get(
    "/by-eenheid/{eenheid_id}",
    response_model=list[InitiatiefEenheidWithNameResponse],
)
async def list_initiatieven_for_eenheid(
    eenheid_id: UUID,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(get_permission_context),
) -> list[InitiatiefEenheidWithNameResponse]:
    """List all initiatieven linked to an eenheid via resource_permission."""
    from bouwmeester.models.initiatief import Initiatief

    repo = InitiatiefRepository(db)
    perms = await repo.list_for_eenheid(eenheid_id)

    if not perms:
        return []

    # Batch load initiatief names (avoid N+1)
    initiatief_ids = [rp.resource_id for rp in perms]
    name_stmt = select(Initiatief.id, Initiatief.naam).where(
        Initiatief.id.in_(initiatief_ids)
    )
    name_result = await db.execute(name_stmt)
    names = dict(name_result.all())

    return [
        InitiatiefEenheidWithNameResponse(
            initiatief_id=rp.resource_id,
            initiatief_naam=names.get(rp.resource_id, ""),
            eenheid_id=rp.organisatie_eenheid_id,
            rol=rp.rol,
            created_at=rp.created_at,
        )
        for rp in perms
    ]
