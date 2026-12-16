"""Which Mattermost team and channels go with an eenheid or samenwerkingsverband,
and the onboarding sync that applies them."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.org_context import OrgContext, check_org_scope, get_org_context
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.core.signed_in import SignedInUser
from bouwmeester.models.mattermost_lidmaatschap import (
    LIDMAATSCHAP_SCOPES,
    MattermostLidmaatschap,
)
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.schema.mattermost_lidmaatschap import (
    LidmaatschapCreate,
    LidmaatschapOptieKanaal,
    LidmaatschapOpties,
    LidmaatschapOptieTeam,
    LidmaatschapResponse,
    SyncResultaatResponse,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.onboarding_service import sync_mattermost

router = APIRouter(prefix="/mattermost/lidmaatschappen", tags=["mattermost"])

# Without these the bot cannot add people; the admin UI warns per team.
_NODIG_TEAM = "add_user_to_team"


async def _check_beheer(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    org_ctx: OrgContext,
    scope_type: str,
    scope_id: UUID,
) -> None:
    if scope_type not in LIDMAATSCHAP_SCOPES:
        raise HTTPException(422, "Onbekend soort koppeling")
    if scope_type == "eenheid":
        if await db.get(OrganisatieEenheid, scope_id) is None:
            raise HTTPException(404, "Organisatie-eenheid niet gevonden")
        if not perm_ctx.is_super_admin and not perm_ctx.has_permission("org:manage"):
            raise HTTPException(403, "Onvoldoende rechten")
        check_org_scope(scope_id, org_ctx)
    else:
        if await db.get(Samenwerkingsverband, scope_id) is None:
            raise HTTPException(404, "Samenwerkingsverband niet gevonden")
        if not perm_ctx.is_super_admin and not perm_ctx.has_permission(
            "samenwerkingsverband:update"
        ):
            raise HTTPException(403, "Onvoldoende rechten")


def _out(
    row: MattermostLidmaatschap, teams: dict, kanalen: dict
) -> LidmaatschapResponse:
    return LidmaatschapResponse(
        id=row.id,
        scope_type=row.scope_type,
        scope_id=row.scope_id,
        team_id=row.team_id,
        team_naam=(teams.get(row.team_id) or {}).get("display_name"),
        channel_ids=list(row.channel_ids or []),
        kanaal_namen=[kanalen.get(c, c) for c in row.channel_ids or []],
        met_subeenheden=row.met_subeenheden,
    )


async def _namen(db: AsyncSession) -> tuple[dict, dict]:
    from bouwmeester.services.mattermost_service import MattermostService

    svc = MattermostService(db)
    if not await svc.is_enabled():
        return {}, {}
    teams = await svc.teams_info()
    kanalen = {c["channel_id"]: c["display_name"] for c in await svc.bot_channels()}
    return teams, kanalen


@router.get("", response_model=list[LidmaatschapResponse])
async def list_lidmaatschappen(
    scope_type: str = Query(...),
    scope_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("people:read")),
) -> list[LidmaatschapResponse]:
    rows = (
        (
            await db.execute(
                select(MattermostLidmaatschap).where(
                    MattermostLidmaatschap.scope_type == scope_type,
                    MattermostLidmaatschap.scope_id == scope_id,
                )
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        return []
    teams, kanalen = await _namen(db)
    return [_out(r, teams, kanalen) for r in rows]


@router.get("/opties", response_model=LidmaatschapOpties)
async def lidmaatschap_opties(
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("people:read")),
) -> LidmaatschapOpties:
    """Teams and channels the bot can hand out, with a warning per team
    where the bot lacks the right to add people."""
    from bouwmeester.services.mattermost_service import (
        MattermostService,
        MattermostUnavailableError,
    )

    svc = MattermostService(db)
    if not await svc.is_enabled():
        return LidmaatschapOpties(ingeschakeld=False, teams=[], kanalen=[])
    teams = await svc.teams_info()
    try:
        rechten = await svc.team_permissions()
    except MattermostUnavailableError:
        rechten = None
    return LidmaatschapOpties(
        ingeschakeld=True,
        teams=[
            LidmaatschapOptieTeam(
                team_id=tid,
                naam=info.get("display_name") or tid,
                bot_mag_toevoegen=(
                    None if rechten is None else _NODIG_TEAM in rechten.get(tid, set())
                ),
            )
            for tid, info in sorted(teams.items(), key=lambda kv: kv[1]["display_name"])
        ],
        kanalen=[
            LidmaatschapOptieKanaal(
                channel_id=c["channel_id"],
                naam=c["display_name"],
                team_id=c["team_id"],
                is_private=c["is_private"],
            )
            for c in sorted(await svc.bot_channels(), key=lambda c: c["display_name"])
        ],
    )


@router.post(
    "", response_model=LidmaatschapResponse, status_code=status.HTTP_201_CREATED
)
async def create_lidmaatschap(
    body: LidmaatschapCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("people:read")),
    org_ctx: OrgContext = Depends(get_org_context),
) -> LidmaatschapResponse:
    await _check_beheer(db, perm_ctx, org_ctx, body.scope_type, body.scope_id)
    row = (
        await db.execute(
            select(MattermostLidmaatschap).where(
                MattermostLidmaatschap.scope_type == body.scope_type,
                MattermostLidmaatschap.scope_id == body.scope_id,
                MattermostLidmaatschap.team_id == body.team_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        row = MattermostLidmaatschap(
            scope_type=body.scope_type,
            scope_id=body.scope_id,
            team_id=body.team_id,
            created_by_id=current_user.id if current_user else None,
        )
        db.add(row)
    row.channel_ids = list(dict.fromkeys(body.channel_ids))
    row.met_subeenheden = body.met_subeenheden
    try:
        async with db.begin_nested():
            await db.flush()
    except IntegrityError:
        raise HTTPException(409, "Deze koppeling bestaat al") from None
    await log_activity(
        db,
        current_user,
        None,
        "mattermost.lidmaatschap_ingesteld",
        details={
            "scope_type": body.scope_type,
            "scope_id": str(body.scope_id),
            "team_id": body.team_id,
            "kanalen": len(row.channel_ids),
        },
    )
    teams, kanalen = await _namen(db)
    return _out(row, teams, kanalen)


@router.delete("/{id}", status_code=204)
async def delete_lidmaatschap(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("people:read")),
    org_ctx: OrgContext = Depends(get_org_context),
) -> Response:
    row = await db.get(MattermostLidmaatschap, id)
    if row is None:
        raise HTTPException(404, "Koppeling niet gevonden")
    await _check_beheer(db, perm_ctx, org_ctx, row.scope_type, row.scope_id)
    await db.delete(row)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "mattermost.lidmaatschap_verwijderd",
        details={"scope_type": row.scope_type, "scope_id": str(row.scope_id)},
    )
    return Response(status_code=204)


def _resultaat(r) -> SyncResultaatResponse:
    return SyncResultaatResponse(
        toegevoegd=r.toegevoegd, al_lid=r.al_lid, mislukt=r.mislukt, reden=r.reden
    )


@router.post("/sync/mij", response_model=SyncResultaatResponse)
async def sync_mij(
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> SyncResultaatResponse:
    """Put the caller in the teams and channels of their own units."""
    return _resultaat(await sync_mattermost(db, current_user, actor_id=current_user.id))


@router.post("/sync/{person_id}", response_model=SyncResultaatResponse)
async def sync_persoon(
    person_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("people:read")),
) -> SyncResultaatResponse:
    """Admin button: run the sync for someone else. Adds only, never removes."""
    if not perm_ctx.is_super_admin and not perm_ctx.has_permission("org:manage"):
        raise HTTPException(403, "Onvoldoende rechten")
    person = await db.get(Person, person_id)
    if person is None:
        raise HTTPException(404, "Persoon niet gevonden")
    return _resultaat(
        await sync_mattermost(
            db, person, actor_id=current_user.id if current_user else None
        )
    )
