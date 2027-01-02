"""Mattermost-kanaalkoppelingen aan initiatieven, leads en casussen.

Routes:
  GET  /api/initiatieven/{id}/mattermost-channels
  POST /api/initiatieven/{id}/mattermost-channels
  GET  /api/leads/{id}/mattermost-channels
  POST /api/leads/{id}/mattermost-channels
  GET  /api/casussen/{id}/mattermost-channels
  POST /api/casussen/{id}/mattermost-channels
  GET  /api/casussen/{id}/kanaalberichten
  GET  /api/mattermost-channels/search?q=...
  PATCH /api/mattermost-channels/{link_id}
  DELETE /api/mattermost-channels/{link_id}
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.routes.leads import _require_lead_open
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import require_can_change_channel
from bouwmeester.core.database import get_db
from bouwmeester.core.initiatief_context import (
    InitiatiefContext,
    get_initiatief_context,
)
from bouwmeester.core.permissions import PermissionContext, get_permission_context
from bouwmeester.models.casus_kanaalbericht import CasusKanaalbericht
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_CASUS,
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
)
from bouwmeester.repositories.mattermost_channel_link import (
    ALL_SWITCHES,
    SWITCHES,
    MattermostChannelLinkRepository,
    scope_of,
)
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.schema.mattermost_channel_link import (
    CasusKanaalberichtResponse,
    MattermostChannelLinkCreate,
    MattermostChannelLinkResponse,
    MattermostChannelLinkUpdate,
    MattermostChannelSearchResult,
)
from bouwmeester.services import mattermost_service
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.casus_kanaal_service import (
    berichten_van_casus,
    is_gearchiveerd,
    kanaal_kort,
    kanalen_voor_opnieuw,
    log_casuskanaal,
    mag_opnieuw,
    opnieuw,
)
from bouwmeester.services.mattermost_service import (
    MattermostService,
    MattermostUnavailableError,
    vul_teamnaam_aan,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["mattermost-channels"])


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Niet gevonden")


async def _require_visible(db: AsyncSession, scope_type: str, scope_id: UUID):
    """Waar het kanaal aan hangt; 404 als dit er voor deze persoon niet is."""
    thing = await scope_of(db, scope_type, scope_id)
    if thing is None:
        raise _not_found()
    return thing


@asynccontextmanager
async def _mattermost(db: AsyncSession) -> AsyncIterator[MattermostService]:
    """De verbinding met Mattermost; 503 als die er niet is."""
    service = mattermost_service.MattermostService(db)
    try:
        if not await service.is_enabled():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Mattermost is nog niet ingesteld",
            )
        yield service
    except MattermostUnavailableError:
        # Een storing zegt niets over of de bot in het kanaal zit.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Mattermost is tijdelijk niet bereikbaar. Probeer het zo opnieuw.",
        )
    finally:
        await service.close()


async def _require_privekanaal(service: MattermostService, channel_id: str) -> None:
    """Alleen een privékanaal krijgt de voortgang van een casus: daar kom je
    alleen in als iemand je uitnodigt, dus de inhoud komt niet bij wie
    toevallig in een open kanaal zit. De bot moet erin zitten.
    """
    kanaal = await service.get_channel(channel_id)
    if not kanaal or is_gearchiveerd(kanaal):
        reden = "Dit kanaal is niet te vinden in Mattermost"
    elif kanaal.get("type") != "P":
        reden = "Alleen een privékanaal kan de voortgang van een casus krijgen"
    elif not await service.is_bot_member_of_channel(channel_id):
        reden = "De bot zit niet in dit kanaal. Voeg hem eerst toe in Mattermost."
    else:
        return
    # Met wat Mattermost zei: een nieuwere versie dan de 9.5 van lokaal kan
    # een ander antwoord geven, en dan staat het hier.
    logger.warning(
        "Casuskanaal %s geweigerd: %s. Mattermost zegt %s",
        channel_id,
        reden,
        kanaal_kort(kanaal),
    )
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=reden)


async def _is_channel_open_to(
    db: AsyncSession,
    service: MattermostService,
    perm_ctx: PermissionContext,
    channel_id: str,
) -> bool:
    """Whether the caller is in this private channel in Mattermost.

    A link copies messages into Bouwmeester, so it hands out what is said
    there. Only a member can do that; no answer from Mattermost counts as no.
    """
    if perm_ctx.is_super_admin:
        return True
    if perm_ctx.person_id is None:
        return False
    account = await MattermostUserRepository(db).get_by_person_id(perm_ctx.person_id)
    if account is None:
        return False
    try:
        return await service.is_channel_member(channel_id, account.mattermost_user_id)
    except MattermostUnavailableError:
        return False


async def _linkable_channel(
    db: AsyncSession,
    service: MattermostService,
    perm_ctx: PermissionContext,
    channel_id: str,
) -> dict:
    """The channel as Mattermost knows it, if the caller may link it."""
    channel = await service.get_channel(channel_id)
    # One answer for "does not exist" and "not yours": the difference
    # would tell that a private channel exists.
    if (
        not channel
        or is_gearchiveerd(channel)
        or channel.get("type") not in ("O", "P")
        or (
            channel["type"] == "P"
            and not await _is_channel_open_to(db, service, perm_ctx, channel_id)
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Je kunt alleen een open kanaal koppelen, of een privékanaal "
                "waar je zelf in zit"
            ),
        )
    return channel


def _switches(
    data: MattermostChannelLinkCreate | MattermostChannelLinkUpdate,
) -> dict[str, bool]:
    return data.model_dump(include=set(ALL_SWITCHES), exclude_none=True)


async def _list(
    db: AsyncSession, scope_type: str, scope_id: UUID
) -> list[MattermostChannelLinkResponse]:
    await _require_visible(db, scope_type, scope_id)
    links = await MattermostChannelLinkRepository(db).list_for_scope(
        scope_type, scope_id
    )
    return await _met_teamnaam(db, links)


async def _create(
    db: AsyncSession,
    scope_type: str,
    scope_id: UUID,
    data: MattermostChannelLinkCreate,
    current_user: OptionalUser,
    perm_ctx: PermissionContext,
) -> MattermostChannelLinkResponse:
    """Hang een kanaal aan een initiatief, lead of casus."""
    await require_can_change_channel(db, perm_ctx, current_user, scope_type, scope_id)
    if scope_type == SCOPE_LEAD:
        # Een lead met een casus blijft bewerkbaar, maar zijn kanaal is
        # meegegaan naar de casus. Een nieuw kanaal hoort daar dan ook bij.
        await _require_lead_open(db, await _require_visible(db, scope_type, scope_id))
    repo = MattermostChannelLinkRepository(db)
    taken = HTTPException(
        status_code=status.HTTP_409_CONFLICT, detail="Dit kanaal is al gekoppeld"
    )
    if await repo.get_by_channel_id(data.channel_id) is not None:
        raise taken
    async with _mattermost(db) as service:
        if scope_type == SCOPE_CASUS:
            await _require_privekanaal(service, data.channel_id)
        channel = await _linkable_channel(db, service, perm_ctx, data.channel_id)
    # De naam komt uit Mattermost, niet uit het verzoek.
    name = channel.get("name") or data.channel_name
    try:
        link = await repo.create(
            channel_id=data.channel_id,
            channel_name=name,
            channel_display_name=channel.get("display_name") or name,
            team_id=channel.get("team_id") or None,
            scope_type=scope_type,
            scope_id=scope_id,
            created_by_id=current_user.id if current_user else None,
            **_switches(data),
        )
    except IntegrityError:
        await db.rollback()
        raise taken
    if scope_type == SCOPE_CASUS:
        await log_casuskanaal(db, current_user, "casus.kanaal_gekoppeld", link)
    return MattermostChannelLinkResponse.model_validate(link)


# ---------------------------------------------------------------------------
# Initiatief-scope endpoints
# ---------------------------------------------------------------------------


async def _met_teamnaam(db, links: list) -> list[MattermostChannelLinkResponse]:
    """Vul de teamnaam aan, zodat twee gelijknamige kanalen te scheiden zijn.

    De invulling zelf staat in `vul_teamnaam_aan`, want het beheeroverzicht
    toont dezelfde kanalen met een eigen antwoordmodel en hoort niet een
    tweede keer op te halen waarom de naam niet opgeslagen wordt.
    """
    antwoorden = [MattermostChannelLinkResponse.model_validate(x) for x in links]
    return await vul_teamnaam_aan(db, antwoorden)


@router.get(
    "/initiatieven/{initiatief_id}/mattermost-channels",
    response_model=list[MattermostChannelLinkResponse],
)
async def list_initiatief_channels(
    initiatief_id: UUID, db: AsyncSession = Depends(get_db)
) -> list[MattermostChannelLinkResponse]:
    return await _list(db, SCOPE_INITIATIEF, initiatief_id)


@router.post(
    "/initiatieven/{initiatief_id}/mattermost-channels",
    response_model=MattermostChannelLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_initiatief_channel(
    initiatief_id: UUID,
    data: MattermostChannelLinkCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> MattermostChannelLinkResponse:
    return await _create(
        db, SCOPE_INITIATIEF, initiatief_id, data, current_user, perm_ctx
    )


# ---------------------------------------------------------------------------
# Lead-scope endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/leads/{lead_id}/mattermost-channels",
    response_model=list[MattermostChannelLinkResponse],
)
async def list_lead_channels(
    lead_id: UUID, db: AsyncSession = Depends(get_db)
) -> list[MattermostChannelLinkResponse]:
    return await _list(db, SCOPE_LEAD, lead_id)


@router.post(
    "/leads/{lead_id}/mattermost-channels",
    response_model=MattermostChannelLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_lead_channel(
    lead_id: UUID,
    data: MattermostChannelLinkCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> MattermostChannelLinkResponse:
    return await _create(db, SCOPE_LEAD, lead_id, data, current_user, perm_ctx)


# ---------------------------------------------------------------------------
# Casus-scope endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/casussen/{casus_id}/mattermost-channels",
    response_model=list[MattermostChannelLinkResponse],
)
async def list_casus_channels(
    casus_id: UUID, db: AsyncSession = Depends(get_db)
) -> list[MattermostChannelLinkResponse]:
    return await _list(db, SCOPE_CASUS, casus_id)


@router.post(
    "/casussen/{casus_id}/mattermost-channels",
    response_model=MattermostChannelLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_casus_channel(
    casus_id: UUID,
    data: MattermostChannelLinkCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> MattermostChannelLinkResponse:
    """Koppel een privékanaal aan een casus; daar komt de voortgang in.

    Een casus leest niet mee: geen notities, geen lead-suggesties en geen
    alerts, die horen bij een lead of initiatief.
    """
    return await _create(db, SCOPE_CASUS, casus_id, data, current_user, perm_ctx)


@router.get(
    "/casussen/{casus_id}/kanaalberichten",
    response_model=list[CasusKanaalberichtResponse],
)
async def list_casus_kanaalberichten(
    casus_id: UUID, db: AsyncSession = Depends(get_db)
) -> list[CasusKanaalberichtResponse]:
    """Wat Bouwmeester over deze casus in het kanaal zette, nieuwste eerst.

    Ook de berichten die alleen hier staan, omdat er geen kanaal was of
    Mattermost uit stond.
    """
    await _require_visible(db, SCOPE_CASUS, casus_id)
    berichten = await berichten_van_casus(db, casus_id)
    return [CasusKanaalberichtResponse.model_validate(b) for b in berichten]


@router.post(
    "/casussen/{casus_id}/kanaalberichten/{bericht_id}/opnieuw",
    response_model=CasusKanaalberichtResponse,
)
async def casus_kanaalbericht_opnieuw(
    casus_id: UUID,
    bericht_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> CasusKanaalberichtResponse:
    """Verstuur een bericht dat niet (zeker) aankwam nog een keer.

    Alleen voor wie de casus mag wijzigen, want het stuurt casusinhoud
    naar Mattermost. Naar de kanalen van toen, met dezelfde controles als
    de eerste keer; het antwoord zegt hoe het nu afliep. Een bericht dat al
    verstuurd is of nooit een kanaal had, gaat niet nog een keer (400).
    """
    await require_can_change_channel(db, perm_ctx, current_user, SCOPE_CASUS, casus_id)
    # Vergrendeld tot de commit, zodat de worker het niet tegelijk oppakt.
    bericht = (
        await db.execute(
            select(CasusKanaalbericht)
            .where(CasusKanaalbericht.id == bericht_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if bericht is None or bericht.casus_id != casus_id:
        raise _not_found()
    if not mag_opnieuw(bericht):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dit bericht is al verstuurd, nog onderweg, of had geen kanaal",
        )
    if not await kanalen_voor_opnieuw(db, bericht):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=("Geen van die kanalen hangt nog aan de casus met de voortgang aan"),
        )
    service = mattermost_service.MattermostService(db)
    try:
        nieuw = await opnieuw(db, service, bericht)
    finally:
        await service.close()
    # De kanalen waar het nu echt heen ging, niet die van toen.
    await log_activity(
        db,
        current_user,
        None,
        "casus.kanaalbericht_opnieuw",
        details={
            "casus_id": str(casus_id),
            "bericht_id": str(bericht.id),
            "kanalen": [k.get("naam") for k in bericht.kanalen],
            "status": nieuw,
        },
    )
    return CasusKanaalberichtResponse.model_validate(bericht)


# ---------------------------------------------------------------------------
# Cross-cutting endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/mattermost-channels/search",
    response_model=list[MattermostChannelSearchResult],
)
async def search_channels(
    current_user: OptionalUser,
    q: str = Query(..., min_length=2, max_length=64),
    db: AsyncSession = Depends(get_db),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> list[MattermostChannelSearchResult]:
    """Zoek MM-kanalen via de bot. Vereist authenticated user."""
    if not init_ctx.is_authenticated and not init_ctx.is_admin:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)

    async with _mattermost(db) as service:
        results = [
            r
            for r in await service.search_channels(q)
            if not r["is_private"]
            or await _is_channel_open_to(db, service, perm_ctx, r["channel_id"])
        ]
    return [MattermostChannelSearchResult.model_validate(r) for r in results]


@router.patch(
    "/mattermost-channels/{link_id}",
    response_model=MattermostChannelLinkResponse,
)
async def update_channel_link(
    link_id: UUID,
    data: MattermostChannelLinkUpdate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> MattermostChannelLinkResponse:
    repo = MattermostChannelLinkRepository(db)
    link = await repo.get(link_id)
    if link is None:
        raise _not_found()
    await require_can_change_channel(
        db, perm_ctx, current_user, link.scope_type, link.scope_id
    )

    # Alleen de schakelaars die bij deze soort kanaal horen: een andere deed
    # hier niets, en zou later meegaan als het kanaal verhuist.
    switches = _switches(data)
    if not switches.keys() <= set(SWITCHES[link.scope_type]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Dit hoort niet bij een kanaal aan een {link.scope_type}",
        )
    if data.casus_updates_enabled or data.reenable:
        async with _mattermost(db) as service:
            # Een kanaal dat van de lead is meegekomen, kan open zijn.
            if data.casus_updates_enabled:
                await _require_privekanaal(service, link.channel_id)
            # Weer aan kan pas als de bot terug is, anders staat hier een
            # koppeling die niets doet.
            if data.reenable and not await service.is_bot_member_of_channel(
                link.channel_id
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "De bot zit niet in dit kanaal. Voeg de bot eerst toe "
                        "in Mattermost en probeer het opnieuw."
                    ),
                )

    updated = await repo.update_settings(link, reenable=data.reenable, **switches)
    if link.scope_type == SCOPE_CASUS and data.casus_updates_enabled is not None:
        await log_casuskanaal(db, current_user, "casus.kanaal_voortgang", updated)
    if link.scope_type == SCOPE_CASUS and data.reenable:
        await log_casuskanaal(db, current_user, "casus.kanaal_weer_aan", updated)
    return MattermostChannelLinkResponse.model_validate(updated)


@router.delete(
    "/mattermost-channels/{link_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_channel_link(
    link_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    repo = MattermostChannelLinkRepository(db)
    link = await repo.get(link_id)
    if link is None:
        raise _not_found()
    await require_can_change_channel(
        db, perm_ctx, current_user, link.scope_type, link.scope_id
    )
    if link.scope_type == SCOPE_CASUS:
        await log_casuskanaal(db, current_user, "casus.kanaal_ontkoppeld", link)
    await repo.delete(link)
