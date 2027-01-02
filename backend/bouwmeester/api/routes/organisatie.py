"""API routes for organisatie-eenheden (organizational hierarchy)."""

from collections import defaultdict
from collections.abc import Sequence
from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.deps import require_found
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import (
    require_can_create_eenheid,
    require_can_dissolve_eenheid,
    require_can_move_eenheid,
    require_can_set_manager,
    updates_organisation,
)
from bouwmeester.core.database import get_db
from bouwmeester.core.org_context import OrgContext, get_org_context
from bouwmeester.core.permissions import (
    PermissionContext,
    check_resource_permission,
    require_permission,
)
from bouwmeester.core.signed_in import SignedInUser
from bouwmeester.models.organisatie_eenheid import (
    MANUAL_EENHEID_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person import Person
from bouwmeester.repositories.eenheid_changes import periods
from bouwmeester.repositories.org_tree import get_subtree_ids
from bouwmeester.repositories.organisatie_eenheid import (
    OrganisatieEenheidRepository,
    PlaatsingInfo,
)
from bouwmeester.repositories.resource_permission import ResourcePermissionRepository
from bouwmeester.schema.koppeling import Koppeling
from bouwmeester.schema.organisatie_eenheid import (
    MijnOrganisatie,
    OrganisatieEenheidCreate,
    OrganisatieEenheidDetail,
    OrganisatieEenheidPersonenGroup,
    OrganisatieEenheidResponse,
    OrganisatieEenheidTreeNode,
    OrganisatieEenheidUpdate,
    OrgManagerRecord,
    OrgNaamRecord,
    OrgParentRecord,
)
from bouwmeester.schema.person import (
    PersonElders,
    PersonInEenheidResponse,
    PersonResponse,
)
from bouwmeester.services import koppelingen
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.loose_ends import clear_loose_ends
from bouwmeester.services.mention_helper import sync_and_notify_mentions
from bouwmeester.services.werkgever import (
    mijn_organisaties,
    onderdeel_van,
    werkgever_van_eenheid,
)

router = APIRouter(prefix="/organisatie", tags=["organisatie"])


async def _check_eenheid_write_access(
    db: AsyncSession,
    eenheid_id: UUID,
    perm_ctx: PermissionContext,
    org_ctx: OrgContext,
) -> None:
    """Allow editing an eenheid that is either in scope or owned.

    Covers the ordinary fields (naam, beschrijving) and is the first gate
    for delete.  Anything that shifts rights (parent, type, manager,
    dissolving) is checked on top of this by ``core.authority`` via
    ``_check_structural_changes``.  Editors who created a stakeholder
    eenheid outside their scope hold an "eigenaar" resource-permission on
    it and may edit it through that.  Raises 403 otherwise.

    TOOI/synthetische rijen zijn read-only behalve voor super_admin —
    die kennen we als bron != 'handmatig'. Mutaties op die rijen worden
    geblokkeerd zodat een TOOI-sync ze niet vermalen worden door
    handmatige bewerkingen.

    The organisation agent may edit anywhere, and also what came from an
    organogram: that sync leaves alone what was changed in the app.
    """
    if perm_ctx.is_super_admin:
        return

    # Read-only check op niet-handmatige bron
    eenheid = (
        await db.execute(
            select(OrganisatieEenheid.bron).where(OrganisatieEenheid.id == eenheid_id)
        )
    ).scalar_one_or_none()
    agent = updates_organisation(perm_ctx)
    editable = {"handmatig", "organogram_scrape"} if agent else {"handmatig"}
    if eenheid is not None and eenheid not in editable:
        raise HTTPException(
            status_code=403,
            detail=(
                f"Deze organisatie-eenheid is read-only (bron='{eenheid}'). "
                "TOOI/scrape/synthetische rijen worden door de sync beheerd; "
                "alleen super_admin kan ze handmatig wijzigen."
            ),
        )

    if agent:
        return
    all_visible = set(org_ctx.visible_eenheid_ids) | set(org_ctx.shared_eenheid_ids)
    if eenheid_id in all_visible:
        return
    if perm_ctx.person_id is not None and await check_resource_permission(
        db,
        perm_ctx.person_id,
        "organisatie_eenheid",
        eenheid_id,
        "org:manage",
    ):
        return
    raise HTTPException(
        status_code=403, detail="Geen toegang tot deze organisatie-eenheid"
    )


async def _check_structural_changes(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    repo: OrganisatieEenheidRepository,
    current: OrganisatieEenheid,
    data: OrganisatieEenheidUpdate,
) -> None:
    """Guard the parts of an update that change who controls the eenheid.

    Name and description are ordinary edits.  Moving the eenheid, changing
    it between internal and external, naming a manager and dissolving it
    (which ends the manager's role) all shift rights, so each goes through
    the same checks as the equivalent direct action.
    """
    fields = data.model_fields_set
    await require_can_move_eenheid(
        db,
        perm_ctx,
        current,
        new_parent_id=data.parent_id if "parent_id" in fields else current.parent_id,
        new_type=data.type if "type" in fields and data.type else current.type,
    )
    managers = await repo.get_current_manager_ids(current.id)
    # Also for who manages it already: naming them again can lengthen their role.
    for person_id in data.add_manager_ids:
        await require_can_set_manager(
            db, perm_ctx, eenheid_id=current.id, new_manager_id=person_id
        )
    if data.remove_manager_ids:
        await require_can_set_manager(
            db, perm_ctx, eenheid_id=current.id, new_manager_id=None
        )
    if "geldig_tot" in fields and data.geldig_tot != current.geldig_tot:
        await require_can_dissolve_eenheid(
            db,
            perm_ctx,
            current,
            has_manager=bool(managers),
            in_use=await repo.has_personen(current.id)
            or bool(await repo.get_by_parent(current.id)),
        )


async def _enrich_with_managers(
    repo: OrganisatieEenheidRepository,
    responses: Sequence[OrganisatieEenheidResponse],
    bekend: Sequence[OrganisatieEenheid] = (),
) -> None:
    """Add who leads each eenheid and what it is a part of."""
    ids = [r.id for r in responses]
    managers = await repo.get_unit_managers_batch(ids)
    onder = await onderdeel_van(repo.session, ids, bekend)
    for resp in responses:
        resp.onderdeel_van = onder[resp.id]
        resp.managers = [
            PersonResponse.model_validate(p) for p in managers.get(resp.id, [])
        ]


def _build_tree(
    all_items: list[OrganisatieEenheidResponse],
    parent_id: UUID | None = None,
    _named_with_parent: set[str] | None = None,
) -> list[OrganisatieEenheidTreeNode]:
    """Build a tree from a flat list.

    Sortering op top-level: ministeries eerst (alfabet op afkorting), dan
    synthetische categorieën (HCvS, Gemeenten, ...), dan de rest alfabetisch.
    Lager dieper: gewoon alfabetisch op naam.

    Top-level orphan-filter: scrape-rijen zonder parent die ook elders met
    parent voorkomen (zelfde naam) skippen we — dat zijn duplicates uit
    een vroege organogram-sync. Echte top-level dingen (ministeries, synth-
    groepen) worden niet door dit filter geraakt.
    """
    # Pre-bereken: namen die ergens met parent voorkomen. Voor top-level filter.
    if _named_with_parent is None:
        _named_with_parent = {i.naam for i in all_items if i.parent_id is not None}

    children = [item for item in all_items if item.parent_id == parent_id]

    if parent_id is None:
        # Filter orphan-duplicates: scrape-rijen zonder parent die ook met
        # parent in de boom hangen.
        children = [
            c
            for c in children
            if not (c.bron == "organogram_scrape" and c.naam in _named_with_parent)
        ]

        def _top_rang(item: OrganisatieEenheidResponse) -> tuple[int, str]:
            if item.type == "ministerie":
                return (0, (item.afkorting or item.naam).lower())
            if item.bron == "synthetisch":
                return (1, item.naam.lower())
            return (2, item.naam.lower())

        children_sorted = sorted(children, key=_top_rang)
    else:
        children_sorted = sorted(children, key=lambda x: x.naam.lower())

    nodes: list[OrganisatieEenheidTreeNode] = []
    for item in children_sorted:
        sub = _build_tree(all_items, item.id, _named_with_parent)
        nodes.append(
            OrganisatieEenheidTreeNode(
                **item.model_dump(),
                children=sub,
                children_count=len(sub),
                has_children=bool(sub),
            )
        )
    return nodes


def _count_people(
    nodes: list[OrganisatieEenheidTreeNode], people: dict[UUID, set[UUID]]
) -> set[UUID]:
    """Fill in the counts of a tree and return everyone in it.

    Someone in two teams is one person in the eenheid above them, so the
    counts of the teams cannot simply be added up.
    """
    everyone: set[UUID] = set()
    for node in nodes:
        own = people.get(node.id, set())
        in_branch = own | _count_people(node.children, people)
        node.personen_count = len(own)
        node.personen_totaal = len(in_branch)
        everyone |= in_branch
    return everyone


def _count_elders(
    nodes: list[OrganisatieEenheidTreeNode],
    members: dict[UUID, set[UUID]],
    employed: list[tuple[UUID, UUID, UUID]],
) -> None:
    """Fill in how many people a branch employs who only work outside it."""
    path: dict[UUID, set[UUID]] = {}

    def walk(level: list[OrganisatieEenheidTreeNode], above: set[UUID]) -> None:
        for node in level:
            path[node.id] = above | {node.id}
            walk(node.children, path[node.id])

    walk(nodes, set())
    elders: dict[UUID, set[UUID]] = defaultdict(set)
    for person_id, employer_id, unit_id in employed:
        for eenheid_id in path.get(employer_id, set()) - path.get(unit_id, set()):
            elders[eenheid_id].add(person_id)

    def fill(level: list[OrganisatieEenheidTreeNode]) -> set[UUID]:
        everyone: set[UUID] = set()
        for node in level:
            in_branch = members.get(node.id, set()) | fill(node.children)
            node.personen_elders = len(elders.get(node.id, set()) - in_branch)
            everyone |= in_branch
        return everyone

    fill(nodes)


@router.get(
    "",
    response_model=list[OrganisatieEenheidResponse] | list[OrganisatieEenheidTreeNode],
)
async def list_organisatie(
    current_user: OptionalUser,
    format: str = Query("flat", pattern="^(flat|tree)$"),
    include_historisch: bool = Query(False),
    db: AsyncSession = Depends(get_db),
) -> list[OrganisatieEenheidResponse] | list[OrganisatieEenheidTreeNode]:
    """List org units as flat list or hierarchical tree (format=flat|tree).

    Met `include_historisch=true` worden ook rijen met `geldig_tot != NULL`
    meegenomen — bv. opgeheven gemeenten, oude ministeries, of TOOI-rijen
    die uit de feed verdwenen zijn. UI gebruikt dit voor de
    'Toon historisch'-toggle.
    """
    repo = OrganisatieEenheidRepository(db)
    # Hoge limit om alle TOOI-rijen mee te krijgen (~1500). Performance is OK
    # tot ~5k; bij meer schalen we naar paginated of lazy.
    items = await repo.get_all(limit=10000, active_only=not include_historisch)
    flat = [OrganisatieEenheidResponse.model_validate(item) for item in items]
    await _enrich_with_managers(repo, flat, items)

    if format == "tree":
        tree = _build_tree(flat)
        people = await repo.person_ids_batch([item.id for item in items])
        _count_people(tree, people)
        _count_elders(tree, people, await repo.employed_batch())
        return tree

    return flat


@router.get("/mijn", response_model=list[MijnOrganisatie])
async def get_mijn_organisaties(
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> list[MijnOrganisatie]:
    """Where the caller works and who employs them, to begin the views with."""
    return await mijn_organisaties(db, current_user.id)


@router.get(
    "/tree-children",
    response_model=list[OrganisatieEenheidTreeNode],
)
async def get_tree_children(
    current_user: OptionalUser,
    parent_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> list[OrganisatieEenheidTreeNode]:
    """Geef directe children van een eenheid (of root als parent_id ontbreekt).

    Wordt gebruikt voor lazy-load van de boom: bij uitvouwen van een node
    haalt de UI alleen de directe children op (met counts), niet de hele
    sub-boom. Levert per child `personen_count`, `children_count` en
    `has_children` zodat de UI direct kan tonen welke nodes nog
    uitklapbaar zijn.
    """
    repo = OrganisatieEenheidRepository(db)
    units = await repo.get_by_parent(parent_id)
    responses = [OrganisatieEenheidResponse.model_validate(u) for u in units]
    await _enrich_with_managers(repo, responses)

    ids = [r.id for r in responses]
    personen_counts = await repo.count_personen_batch(ids)
    children_counts = await repo.count_children_batch(ids)

    return [
        OrganisatieEenheidTreeNode(
            **r.model_dump(),
            children=[],  # lazy: niet meegestuurd
            personen_count=personen_counts.get(r.id, 0),
            children_count=children_counts.get(r.id, 0),
            has_children=children_counts.get(r.id, 0) > 0,
        )
        for r in sorted(responses, key=lambda x: x.naam)
    ]


@router.get("/search", response_model=list[OrganisatieEenheidResponse])
async def search_organisatie(
    current_user: OptionalUser,
    q: str = Query("", min_length=0, max_length=500),
    limit: int = Query(10, ge=1, le=50),
    werkgevers: bool = Query(False, description="Only what can employ people"),
    db: AsyncSession = Depends(get_db),
) -> list[OrganisatieEenheidResponse]:
    """Search org units by name."""
    if not q.strip():
        return []
    repo = OrganisatieEenheidRepository(db)
    units = await repo.search(q.strip(), limit=limit, alleen_werkgevers=werkgevers)
    results = [OrganisatieEenheidResponse.model_validate(u) for u in units]
    await _enrich_with_managers(repo, results)
    return results


@router.get("/managed-by/{person_id}", response_model=list[OrganisatieEenheidResponse])
async def get_managed_eenheden(
    person_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> list[OrganisatieEenheidResponse]:
    """Get all eenheden where person_id is the manager."""
    repo = OrganisatieEenheidRepository(db)
    eenheden = await repo.get_by_manager(person_id)
    results = [OrganisatieEenheidResponse.model_validate(e) for e in eenheden]
    await _enrich_with_managers(repo, results)
    return results


def _check_type(type_: str | None) -> None:
    """Rights, colors and filters go by type, so nobody makes up a new one."""
    if type_ not in MANUAL_EENHEID_TYPES:
        raise HTTPException(
            400,
            f"Het type '{type_}' bestaat niet of komt alleen uit een openbare bron. "
            f"Kies uit: {', '.join(sorted(MANUAL_EENHEID_TYPES))}.",
        )


@router.post(
    "", response_model=OrganisatieEenheidResponse, status_code=status.HTTP_201_CREATED
)
async def create_organisatie(
    data: OrganisatieEenheidCreate,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(
        require_permission("org:create", "org:manage")
    ),
) -> OrganisatieEenheidResponse:
    """Create a new org unit, optionally under a parent.

    Anyone with org:manage may pick any parent (or none) — stakeholder
    eenheden often live outside the caller's own ministry. The aanmaker
    is granted an eigenaar resource-permission so they can edit/delete
    their creation later, even if it falls outside their org scope.
    """
    _check_type(data.type)
    repo = OrganisatieEenheidRepository(db)
    if data.parent_id is not None:
        require_found(await repo.get(data.parent_id), "Bovenliggende eenheid")
    await require_can_create_eenheid(
        db, perm_ctx, parent_id=data.parent_id, manager_id=data.manager_id
    )
    eenheid = await repo.create(data)

    if (
        perm_ctx.person_id is not None
        and not perm_ctx.is_super_admin
        and not updates_organisation(perm_ctx)
    ):
        await ResourcePermissionRepository(db).create_permission(
            person_id=perm_ctx.person_id,
            resource_type="organisatie_eenheid",
            resource_id=eenheid.id,
            rol="eigenaar",
        )

    await sync_and_notify_mentions(
        db,
        "organisatie",
        eenheid.id,
        data.beschrijving,
        eenheid.naam,
    )

    await log_activity(
        db,
        current_user,
        actor_id,
        "organisatie.created",
        details={"organisatie_id": str(eenheid.id), "naam": eenheid.naam},
    )

    resp = OrganisatieEenheidResponse.model_validate(eenheid)
    await _enrich_with_managers(repo, [resp])
    return resp


@router.get("/{id}", response_model=OrganisatieEenheidDetail)
async def get_organisatie(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> OrganisatieEenheidDetail:
    """Get a single org unit by ID."""
    repo = OrganisatieEenheidRepository(db)
    eenheid = require_found(await repo.get(id), "Eenheid")
    resp = OrganisatieEenheidDetail.model_validate(eenheid)
    await _enrich_with_managers(repo, [resp])
    resp.werkgever = await werkgever_van_eenheid(db, id)
    return resp


@router.put("/{id}", response_model=OrganisatieEenheidResponse)
async def update_organisatie(
    id: UUID,
    data: OrganisatieEenheidUpdate,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(
        require_permission("org:create", "org:manage")
    ),
    org_ctx: OrgContext = Depends(get_org_context),
) -> OrganisatieEenheidResponse:
    """Update an org unit. Detects circular parent references."""
    await _check_eenheid_write_access(db, id, perm_ctx, org_ctx)
    repo = OrganisatieEenheidRepository(db)
    current = require_found(await repo.get(id), "Eenheid")
    await _check_structural_changes(db, perm_ctx, repo, current, data)
    if data.type != current.type and "type" in data.model_fields_set:
        _check_type(data.type)
    # A new name or place shows at once, and rights follow it. Only a manager can
    # be planned ahead.
    fields = data.model_fields_set
    moves = "parent_id" in fields and data.parent_id != current.parent_id
    renames = "naam" in fields and data.naam != current.naam
    if data.wijzig_datum and data.wijzig_datum > date.today() and (moves or renames):
        raise HTTPException(
            400,
            "Een nieuwe naam of plek gaat meteen in. Kies vandaag of een eerdere "
            "datum.",
        )

    # Cycle detection for parent_id changes
    if data.parent_id is not None:
        if data.parent_id == id:
            raise HTTPException(400, "Een eenheid kan niet onder zichzelf hangen")
        # Same parent source (parent_id) as the rights and visibility walks.
        if data.parent_id in await get_subtree_ids(db, [id]):
            raise HTTPException(
                400, "Die plek valt onder deze eenheid zelf. Kies een andere plek."
            )

    eenheid = require_found(await repo.update(id, data), "Eenheid")

    await sync_and_notify_mentions(
        db,
        "organisatie",
        eenheid.id,
        eenheid.beschrijving,
        eenheid.naam,
    )

    await log_activity(
        db,
        current_user,
        actor_id,
        "organisatie.updated",
        details={"organisatie_id": str(eenheid.id), "naam": eenheid.naam},
    )

    resp = OrganisatieEenheidResponse.model_validate(eenheid)
    await _enrich_with_managers(repo, [resp])
    return resp


@router.delete("/{id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_organisatie(
    id: UUID,
    current_user: OptionalUser,
    actor_id: UUID | None = Query(None),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(
        require_permission("org:create", "org:manage")
    ),
    org_ctx: OrgContext = Depends(get_org_context),
) -> None:
    """Delete an org unit. Fails if it has children or members."""
    await _check_eenheid_write_access(db, id, perm_ctx, org_ctx)
    repo = OrganisatieEenheidRepository(db)
    eenheid = require_found(await repo.get(id), "Eenheid")
    # Deleting needs no members and no sub-eenheden (checked below), so the
    # only right it can take away is the manager's role.
    if await repo.get_current_manager_ids(id):
        await require_can_set_manager(db, perm_ctx, eenheid_id=id, new_manager_id=None)
    if await repo.has_children(id):
        raise HTTPException(
            status_code=409,
            detail="Verwijderen kan nog niet: er hangen eenheden onder",
        )
    if await repo.has_personen(id):
        raise HTTPException(
            status_code=409,
            detail="Verwijderen kan nog niet: er zitten nog mensen in",
        )
    if await repo.is_werkgever(id):
        raise HTTPException(
            status_code=409,
            detail="Kan niet verwijderen: er zijn mensen in dienst bij deze eenheid "
            "die ergens anders werken",
        )
    eenheid_naam = eenheid.naam
    await clear_loose_ends(db, "eenheid", [id])
    await repo.delete(id)

    await log_activity(
        db,
        current_user,
        actor_id,
        "organisatie.deleted",
        details={"organisatie_id": str(id), "naam": eenheid_naam},
    )


@router.get("/{id}/history/namen", response_model=list[OrgNaamRecord])
async def get_naam_history(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> list[OrgNaamRecord]:
    """Get temporal history of name changes for an org unit."""
    eenheid = require_found(await OrganisatieEenheidRepository(db).get(id), "Eenheid")
    return [
        OrgNaamRecord(
            id=p.id, naam=p.value, geldig_van=p.geldig_van, geldig_tot=p.geldig_tot
        )
        for p in await periods(db, eenheid, "naam")
    ]


@router.get("/{id}/history/parents", response_model=list[OrgParentRecord])
async def get_parent_history(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> list[OrgParentRecord]:
    """Get temporal history of parent changes for an org unit."""
    eenheid = require_found(await OrganisatieEenheidRepository(db).get(id), "Eenheid")
    # A time under nothing is left out: there is no parent to name.
    return [
        OrgParentRecord(
            id=p.id, parent_id=p.value, geldig_van=p.geldig_van, geldig_tot=p.geldig_tot
        )
        for p in await periods(db, eenheid, "parent_id")
        if p.value is not None
    ]


@router.get("/{id}/history/managers", response_model=list[OrgManagerRecord])
async def get_manager_history(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
) -> list[OrgManagerRecord]:
    """Get temporal history of manager changes from person_role."""
    repo = OrganisatieEenheidRepository(db)
    require_found(await repo.get(id), "Eenheid")
    records = await repo.get_manager_history(id)
    return [
        OrgManagerRecord(
            id=r.id,
            manager_id=r.person_id,
            manager=PersonResponse.model_validate(r.person) if r.person else None,
            geldig_van=r.start_datum,
            # Named and replaced on one day: the role ended the day before it
            # began, so that it gives no rights. Show it as that one day.
            geldig_tot=max(r.eind_datum, r.start_datum) if r.eind_datum else None,
        )
        for r in records
    ]


@router.get("/{id}/koppelingen", response_model=list[Koppeling])
async def get_organisatie_koppelingen(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perms: PermissionContext = Depends(require_permission("org:read")),
) -> list[Koppeling]:
    """The initiatieven, leads, opdrachten and nodes of an eenheid."""
    require_found(await OrganisatieEenheidRepository(db).get(id), "Eenheid")
    return await koppelingen.van_eenheid(db, id, perms)


@router.get("/{id}/elders", response_model=list[PersonElders])
async def get_organisatie_elders(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("people:read")),
) -> list[PersonElders]:
    """Who is employed here, or in an eenheid below, and works somewhere else."""
    repo = OrganisatieEenheidRepository(db)
    require_found(await repo.get(id), "Eenheid")
    plekken = await repo.get_elders(id)
    onder = await onderdeel_van(db, (p.organisatie_eenheid_id for p in plekken))
    return [
        PersonElders(
            person_id=p.person_id,
            person_naam=p.person.naam,
            functie=p.functietitel or p.person.functie,
            organisatie_eenheid_id=p.organisatie_eenheid_id,
            organisatie_eenheid_naam=p.organisatie_eenheid.naam,
            onderdeel_van=onder[p.organisatie_eenheid_id],
            dienstverband=p.dienstverband,
            start_datum=p.start_datum,
            eind_datum=p.eind_datum,
        )
        for p in plekken
    ]


@router.get(
    "/{id}/personen",
    response_model=list[PersonInEenheidResponse] | OrganisatieEenheidPersonenGroup,
)
async def get_organisatie_personen(
    id: UUID,
    current_user: OptionalUser,
    recursive: bool = Query(False),
    db: AsyncSession = Depends(get_db),
) -> list[PersonInEenheidResponse] | OrganisatieEenheidPersonenGroup:
    """Get people in an org unit.

    Use recursive=true for grouped tree of all descendants.
    """
    repo = OrganisatieEenheidRepository(db)
    require_found(await repo.get(id), "Eenheid")

    plaatsingen: dict[tuple[UUID, UUID], PlaatsingInfo] = {}

    def in_eenheid(person: Person, unit_id: UUID) -> PersonInEenheidResponse:
        response = PersonInEenheidResponse.model_validate(person)
        if plaatsing := plaatsingen.get((person.id, unit_id)):
            response.functietitel = plaatsing.functietitel
            response.dienstverband = plaatsing.dienstverband
            if not person.is_agent:
                response.in_dienst_bij = plaatsing.in_dienst_bij
        return response

    if not recursive:
        personen = await repo.get_personen(id)
        plaatsingen = await repo.get_plaatsingen([id])
        return [in_eenheid(p, id) for p in personen]

    # Recursive mode: get all descendants and build grouped tree
    descendant_ids = await repo.get_descendant_ids(id)
    all_units = await repo.get_units_by_ids(descendant_ids)
    personen_with_units = await repo.get_personen_for_units(descendant_ids)
    plaatsingen = await repo.get_plaatsingen(descendant_ids)

    # Pre-fetch all managers for the descendant tree
    managers_map = await repo.get_unit_managers_batch(descendant_ids)
    onder = await onderdeel_van(db, descendant_ids, all_units)

    # Index people by unit ID
    personen_by_unit: dict[UUID, list[PersonInEenheidResponse]] = defaultdict(list)
    for person, unit_id in personen_with_units:
        personen_by_unit[unit_id].append(in_eenheid(person, unit_id))

    # Index units by ID
    units_by_id = {u.id: u for u in all_units}

    def build_group(unit_id: UUID) -> OrganisatieEenheidPersonenGroup:
        """This eenheid with its people, and the same for what hangs below it."""
        unit = units_by_id[unit_id]
        resp = OrganisatieEenheidResponse.model_validate(unit)
        resp.onderdeel_van = onder[unit_id]
        resp.managers = [
            PersonResponse.model_validate(p) for p in managers_map.get(unit_id, [])
        ]
        direct_children = sorted(
            [u for u in all_units if u.parent_id == unit_id],
            key=lambda u: u.naam,
        )
        return OrganisatieEenheidPersonenGroup(
            eenheid=resp,
            personen=personen_by_unit.get(unit_id, []),
            children=[build_group(c.id) for c in direct_children],
        )

    return build_group(id)
