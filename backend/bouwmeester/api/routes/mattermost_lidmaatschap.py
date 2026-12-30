"""Which Mattermost team and channels go with an eenheid or samenwerkingsverband,
and the onboarding sync that applies them."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import (
    require_can_onboard_in_eenheid,
    require_can_sync_person,
)
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.core.signed_in import SignedInUser
from bouwmeester.models.mattermost_lidmaatschap import (
    LIDMAATSCHAP_SCOPES,
    MattermostLidmaatschap,
)
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.schema.mattermost_lidmaatschap import (
    LidmaatschapCreate,
    LidmaatschapOptieKanaal,
    LidmaatschapOpties,
    LidmaatschapOptieTeam,
    LidmaatschapResponse,
    SyncResultaatResponse,
)
from bouwmeester.services import mattermost_service
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.mattermost_service import MattermostUnavailableError
from bouwmeester.services.onboarding_service import sync_mattermost

router = APIRouter(prefix="/mattermost/lidmaatschappen", tags=["mattermost"])

# Without these the bot cannot add people; the admin UI warns per team.
_NODIG_TEAM = "add_user_to_team"


async def _check_beheer(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    scope_type: str,
    scope_id: UUID,
) -> None:
    if scope_type not in LIDMAATSCHAP_SCOPES:
        raise HTTPException(422, "Onbekend soort koppeling")
    if scope_type == "eenheid":
        if await db.get(OrganisatieEenheid, scope_id) is None:
            raise HTTPException(404, "Organisatie-eenheid niet gevonden")
        await require_can_onboard_in_eenheid(db, perm_ctx, scope_id)
    else:
        if await db.get(Samenwerkingsverband, scope_id) is None:
            raise HTTPException(404, "Samenwerkingsverband niet gevonden")
        # The same right that adds people to the samenwerkingsverband.
        if not perm_ctx.has_permission("samenwerkingsverband:update"):
            raise HTTPException(403, "Onvoldoende rechten")


class _Uitdeler:
    """What the caller may hand out: only what they are in themselves.

    The bot sits in private channels of casussen and leads. Linking one to an
    eenheid or samenwerkingsverband puts people in it, the caller included, so
    without this check the bot would open every private channel it is in.
    Mattermost has the same rule: only a member can invite someone.
    """

    def __init__(self, svc, perm_ctx: PermissionContext, mm_user_id: str | None):
        self._svc = svc
        self._alles = perm_ctx.is_super_admin
        self._mm_user_id = mm_user_id

    @classmethod
    async def voor(cls, db: AsyncSession, svc, perm_ctx: PermissionContext):
        mm_user = (
            await MattermostUserRepository(db).get_by_person_id(perm_ctx.person_id)
            if perm_ctx.person_id
            else None
        )
        return cls(svc, perm_ctx, mm_user.mattermost_user_id if mm_user else None)

    async def team(self, team_id: str) -> bool:
        if self._alles:
            return True
        if self._mm_user_id is None:
            return False
        try:
            return await self._svc.is_team_member(team_id, self._mm_user_id)
        except MattermostUnavailableError:
            return False

    async def kanaal(self, kanaal: dict) -> bool:
        if self._alles or not kanaal["is_private"]:
            return True
        if self._mm_user_id is None:
            return False
        try:
            return await self._svc.is_channel_member(
                kanaal["channel_id"], self._mm_user_id
            )
        except MattermostUnavailableError:
            return False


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


async def _namen(
    db: AsyncSession, perm_ctx: PermissionContext, channel_ids: set[str]
) -> tuple[dict, dict]:
    """Team and channel names for display. A private channel the caller is
    not in keeps its name to itself: it often names a casus."""
    svc = mattermost_service.MattermostService(db)
    try:
        if not await svc.is_enabled():
            return {}, {}
        teams = await svc.teams_info()
        uitdeler = await _Uitdeler.voor(db, svc, perm_ctx)
        kanalen = {
            c["channel_id"]: (
                c["display_name"] if await uitdeler.kanaal(c) else "Privékanaal"
            )
            for c in await svc.bot_channels()
            if c["channel_id"] in channel_ids
        }
        return teams, kanalen
    finally:
        await svc.close()


async def _uit_te_delen_kanalen(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    body: LidmaatschapCreate,
    al_gekoppeld: list[str],
) -> list[str]:
    """The channels the link should hold after this request.

    422 for what the bot cannot reach, 403 for what the caller is not in. A
    channel that is linked already and that the caller cannot pick stays: the
    form does not show it, so its absence is not a choice.
    """
    svc = mattermost_service.MattermostService(db)
    try:
        if not await svc.is_enabled():
            raise HTTPException(503, "Mattermost staat uit")
        if body.team_id not in await svc.teams_info():
            raise HTTPException(422, "De bot zit niet in dit team")
        bekend = {c["channel_id"]: c for c in await svc.bot_channels()}
        uitdeler = await _Uitdeler.voor(db, svc, perm_ctx)
        if not await uitdeler.team(body.team_id):
            raise HTTPException(
                403, "Je kunt alleen een team koppelen waar je zelf in zit"
            )
        gevraagd = list(dict.fromkeys(body.channel_ids))
        for channel_id in gevraagd:
            if channel_id in al_gekoppeld:
                continue
            kanaal = bekend.get(channel_id)
            if kanaal is None or kanaal["team_id"] != body.team_id:
                raise HTTPException(422, "De bot zit niet in dit kanaal van het team")
            if not await uitdeler.kanaal(kanaal):
                raise HTTPException(
                    403, "Je kunt alleen een privékanaal koppelen waar je zelf in zit"
                )
        blijft = [
            c
            for c in al_gekoppeld
            if c not in gevraagd
            and c in bekend
            and not await uitdeler.kanaal(bekend[c])
        ]
        return gevraagd + blijft
    finally:
        await svc.close()


@router.get("", response_model=list[LidmaatschapResponse])
async def list_lidmaatschappen(
    scope_type: str = Query(...),
    scope_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("people:read")),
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
    teams, kanalen = await _namen(
        db, perm_ctx, {c for r in rows for c in r.channel_ids or []}
    )
    return [_out(r, teams, kanalen) for r in rows]


@router.get("/opties", response_model=LidmaatschapOpties)
async def lidmaatschap_opties(
    scope_type: str = Query(...),
    scope_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("people:read")),
) -> LidmaatschapOpties:
    """Teams and channels the caller can link here: the bot is in them, and so
    is the caller. With a warning per team where the bot may not add people."""
    await _check_beheer(db, perm_ctx, scope_type, scope_id)
    svc = mattermost_service.MattermostService(db)
    try:
        if not await svc.is_enabled():
            return LidmaatschapOpties(ingeschakeld=False, teams=[], kanalen=[])
        uitdeler = await _Uitdeler.voor(db, svc, perm_ctx)
        teams = {
            tid: info
            for tid, info in (await svc.teams_info()).items()
            if await uitdeler.team(tid)
        }
        try:
            rechten = await svc.team_permissions()
        except MattermostUnavailableError:
            rechten = None
        kanalen = [
            c
            for c in await svc.bot_channels()
            if c["team_id"] in teams and await uitdeler.kanaal(c)
        ]
    finally:
        await svc.close()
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
            for c in sorted(kanalen, key=lambda c: c["display_name"])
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
) -> LidmaatschapResponse:
    await _check_beheer(db, perm_ctx, body.scope_type, body.scope_id)
    row = (
        await db.execute(
            select(MattermostLidmaatschap).where(
                MattermostLidmaatschap.scope_type == body.scope_type,
                MattermostLidmaatschap.scope_id == body.scope_id,
                MattermostLidmaatschap.team_id == body.team_id,
            )
        )
    ).scalar_one_or_none()
    kanalen_ids = await _uit_te_delen_kanalen(
        db, perm_ctx, body, list(row.channel_ids or []) if row else []
    )
    if row is None:
        row = MattermostLidmaatschap(
            scope_type=body.scope_type,
            scope_id=body.scope_id,
            team_id=body.team_id,
            created_by_id=current_user.id if current_user else None,
        )
        db.add(row)
    row.channel_ids = kanalen_ids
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
    teams, kanalen = await _namen(db, perm_ctx, set(row.channel_ids))
    return _out(row, teams, kanalen)


@router.delete("/{id}", status_code=204)
async def delete_lidmaatschap(
    id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("people:read")),
) -> Response:
    row = await db.get(MattermostLidmaatschap, id)
    if row is None:
        raise HTTPException(404, "Koppeling niet gevonden")
    await _check_beheer(db, perm_ctx, row.scope_type, row.scope_id)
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
    """Run the sync for someone you manage. Adds only, never removes."""
    person = await db.get(Person, person_id)
    if person is None:
        raise HTTPException(404, "Persoon niet gevonden")
    await require_can_sync_person(db, perm_ctx, person)
    eigen = current_user is not None and current_user.id == person.id
    return _resultaat(
        await sync_mattermost(
            db,
            person,
            actor_id=current_user.id if current_user else None,
            toon_privekanalen=eigen or perm_ctx.is_super_admin,
        )
    )
