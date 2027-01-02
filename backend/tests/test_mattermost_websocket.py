"""Tests voor de WS-dispatcher: user_removed / channel_deleted → disabled_at."""

import uuid
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from sqlalchemy import select

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_INITIATIEF,
    MattermostChannelLink,
)
from bouwmeester.services.mattermost_service import (
    MattermostService,
    MattermostUnavailableError,
)
from bouwmeester.services.mattermost_websocket_service import (
    MattermostWebsocketService,
    _ws_url_from_http,
    disable_channel_link,
)


class TestWsUrlFromHttp:
    """The ws-URL builder must preserve any sub-path on the Mattermost host."""

    def test_root_install(self):
        assert (
            _ws_url_from_http("https://mm.example.com")
            == "wss://mm.example.com/api/v4/websocket"
        )

    def test_root_install_with_trailing_slash(self):
        assert (
            _ws_url_from_http("https://mm.example.com/")
            == "wss://mm.example.com/api/v4/websocket"
        )

    def test_subpath_install(self):
        # Mattermost achter reverse-proxy op /chat — het pad moet meegaan,
        # anders krijgen we HTTP 404 van de proxy.
        assert (
            _ws_url_from_http("https://digilab.overheid.nl/chat")
            == "wss://digilab.overheid.nl/chat/api/v4/websocket"
        )

    def test_subpath_install_with_trailing_slash(self):
        assert (
            _ws_url_from_http("https://digilab.overheid.nl/chat/")
            == "wss://digilab.overheid.nl/chat/api/v4/websocket"
        )

    def test_http_becomes_ws(self):
        assert (
            _ws_url_from_http("http://localhost:8065")
            == "ws://localhost:8065/api/v4/websocket"
        )


def _id() -> str:
    return uuid.uuid4().hex[:26]


@pytest.fixture
async def linked_channel(db_session):
    init = Initiatief(id=uuid.uuid4(), naam="Test")
    db_session.add(init)
    await db_session.flush()
    cid = _id()
    link = MattermostChannelLink(
        channel_id=cid,
        channel_name="x",
        channel_display_name="X",
        scope_type=SCOPE_INITIATIEF,
        scope_id=init.id,
    )
    db_session.add(link)
    await db_session.flush()
    return link


# ---------------------------------------------------------------------------
# disable_channel_link helper
# ---------------------------------------------------------------------------


async def test_disable_channel_link_sets_disabled_at(db_session, linked_channel):
    ok = await disable_channel_link(db_session, linked_channel.channel_id)
    assert ok is True
    await db_session.refresh(linked_channel)
    assert linked_channel.disabled_at is not None


async def test_disable_channel_link_idempotent(db_session, linked_channel):
    await disable_channel_link(db_session, linked_channel.channel_id)
    first = linked_channel.disabled_at
    ok = await disable_channel_link(db_session, linked_channel.channel_id)
    assert ok is False
    await db_session.refresh(linked_channel)
    assert linked_channel.disabled_at == first


async def test_disable_channel_link_unknown_channel(db_session):
    ok = await disable_channel_link(db_session, _id())
    assert ok is False


# ---------------------------------------------------------------------------
# _channel_lost_channel_id parsing
# ---------------------------------------------------------------------------


def test_channel_lost_user_removed_other_user_ignored():
    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot1234567890123456789012a"
    msg = {
        "event": "user_removed",
        "data": {"user_id": "someone_else_____________a", "channel_id": _id()},
    }
    assert svc._channel_lost_channel_id("user_removed", msg) is None


def test_channel_lost_user_removed_bot_data_payload():
    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot1234567890123456789012a"
    cid = _id()
    msg = {
        "event": "user_removed",
        "data": {"user_id": svc._bot_user_id, "channel_id": cid},
    }
    assert svc._channel_lost_channel_id("user_removed", msg) == cid


def test_channel_lost_user_removed_bot_broadcast_payload():
    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot1234567890123456789012a"
    cid = _id()
    msg = {
        "event": "user_removed",
        "data": {"user_id": svc._bot_user_id},
        "broadcast": {"channel_id": cid},
    }
    assert svc._channel_lost_channel_id("user_removed", msg) == cid


def test_channel_lost_channel_deleted_data_payload():
    svc = MattermostWebsocketService()
    cid = _id()
    msg = {"event": "channel_deleted", "data": {"channel_id": cid}}
    assert svc._channel_lost_channel_id("channel_deleted", msg) == cid


def test_channel_lost_channel_deleted_nested_channel_object():
    svc = MattermostWebsocketService()
    cid = _id()
    msg = {"event": "channel_deleted", "data": {"channel": {"id": cid}}}
    assert svc._channel_lost_channel_id("channel_deleted", msg) == cid


def test_channel_lost_unknown_event():
    svc = MattermostWebsocketService()
    assert svc._channel_lost_channel_id("user_typing", {"data": {}}) is None


# ---------------------------------------------------------------------------
# End-to-end: parse + disable
# ---------------------------------------------------------------------------


async def test_user_removed_for_bot_disables_link(db_session, linked_channel):
    """Combinatie van parsing + DB-write: bot wordt uit kanaal verwijderd
    → ``disabled_at`` wordt gezet."""
    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot1234567890123456789012a"
    msg = {
        "event": "user_removed",
        "data": {
            "user_id": svc._bot_user_id,
            "channel_id": linked_channel.channel_id,
        },
    }
    cid = svc._channel_lost_channel_id("user_removed", msg)
    assert cid == linked_channel.channel_id
    await disable_channel_link(db_session, cid, event="user_removed")
    await db_session.refresh(linked_channel)
    assert linked_channel.disabled_at is not None


async def test_user_removed_for_other_user_keeps_link_active(
    db_session, linked_channel
):
    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot1234567890123456789012a"
    msg = {
        "event": "user_removed",
        "data": {
            "user_id": "anotherperson12345678901a",
            "channel_id": linked_channel.channel_id,
        },
    }
    assert svc._channel_lost_channel_id("user_removed", msg) is None
    await db_session.refresh(linked_channel)
    assert linked_channel.disabled_at is None


# ---------------------------------------------------------------------------
# Race-test: twee parallel approval-clicks zien het lock
# ---------------------------------------------------------------------------


async def test_double_approval_with_real_lock(_test_engine, create_person):
    """Echte race-test: twee parallelle sessions klikken op dezelfde knop.

    Eén krijgt de lock en maakt de Lead, de ander wacht en ziet
    ``status != "pending"``. Resultaat: precies één Lead, één lopende
    SuggestedLead met ``status="approved_new"``.

    We omzeilen de standaard ``db_session``-fixture (die rolt aan het
    eind alles terug en deelt één connectie) en gebruiken daadwerkelijk
    twee concurrent ``AsyncSession``-instanties op dezelfde engine.
    """
    import asyncio

    from sqlalchemy.ext.asyncio import AsyncSession

    from bouwmeester.models.lead import Lead
    from bouwmeester.models.mattermost_user import MattermostUser
    from bouwmeester.models.resource_permission import ResourcePermission
    from bouwmeester.models.suggested_lead import SuggestedLead
    from bouwmeester.services.mattermost_slash_service import MattermostSlashService

    init_id = uuid.uuid4()
    sug_id = uuid.uuid4()
    person_id = uuid.uuid4()
    mm_uid = _id()
    cid = _id()

    # Setup: één persoon met permission, één SuggestedLead in pending.
    async with AsyncSession(_test_engine, expire_on_commit=False) as setup:
        from bouwmeester.models.person import Person
        from bouwmeester.models.person_email import PersonEmail

        setup.add(Initiatief(id=init_id, naam="Race"))
        await setup.flush()
        setup.add(
            Person(
                id=person_id,
                naam="A Race",
                email="race@example.com",
                oidc_email="race@example.com",
                last_seen_at=datetime.now(UTC),
                is_active=True,
            )
        )
        await setup.flush()
        setup.add(
            PersonEmail(person_id=person_id, email="race@example.com", is_default=True)
        )
        setup.add(
            MattermostUser(
                person_id=person_id,
                mattermost_user_id=mm_uid,
                mattermost_username="a",
            )
        )
        setup.add(
            ResourcePermission(
                person_id=person_id,
                resource_type="initiatief",
                resource_id=init_id,
                rol="eigenaar",
            )
        )
        setup.add(
            SuggestedLead(
                id=sug_id,
                source_post_id=_id(),
                source_channel_id=cid,
                initiatief_id=init_id,
                proposed_title="Race lead",
                raw_text="iets",
                status="pending",
            )
        )
        await setup.commit()

    async def _click() -> dict:
        async with AsyncSession(_test_engine, expire_on_commit=False) as s:
            result = await MattermostSlashService(s).handle_action(
                mattermost_user_id=mm_uid,
                action="create_lead_from_suggestion",
                context={"suggested_lead_id": str(sug_id)},
            )
            await s.commit()
            return result

    try:
        # Around both: two patches that overlap put back each other's mock, and
        # then it stays for every later test.
        with patch.object(
            MattermostSlashService, "_update_thread_post", AsyncMock(return_value=None)
        ):
            results = await asyncio.gather(_click(), _click())

        async with AsyncSession(_test_engine, expire_on_commit=False) as verify:
            leads = (
                (
                    await verify.execute(
                        select(Lead).where(Lead.initiatief_id == init_id)
                    )
                )
                .scalars()
                .all()
            )
            sug = (
                await verify.execute(
                    select(SuggestedLead).where(SuggestedLead.id == sug_id)
                )
            ).scalar_one()

        # Exact één Lead, ondanks twee parallel clicks.
        assert len(leads) == 1
        assert sug.status == "approved_new"
        assert sug.approved_lead_id == leads[0].id
        # Eén response is een succesmelding, de ander zegt "al verwerkt".
        msgs = sorted(r.get("ephemeral_text", "") for r in results)
        assert "Lead aangemaakt" in msgs[0] or "al verwerkt" in msgs[0]
        assert "Lead aangemaakt" in msgs[1] or "al verwerkt" in msgs[1]
        assert any("Lead aangemaakt" in m for m in msgs)
        assert any("al verwerkt" in m for m in msgs)
    finally:
        # Cleanup: verwijder de race-fixture-data zodat andere tests een
        # schone DB hebben (we hebben buiten de standaard testtransactie
        # geschreven).
        async with AsyncSession(_test_engine, expire_on_commit=False) as cleanup:
            from sqlalchemy import delete

            from bouwmeester.models.lead_activity import LeadActivity

            await cleanup.execute(
                delete(LeadActivity).where(
                    LeadActivity.lead_id.in_(
                        select(Lead.id).where(Lead.initiatief_id == init_id)
                    )
                )
            )
            await cleanup.execute(delete(Lead).where(Lead.initiatief_id == init_id))
            await cleanup.execute(
                delete(SuggestedLead).where(SuggestedLead.id == sug_id)
            )
            await cleanup.execute(
                delete(ResourcePermission).where(
                    ResourcePermission.person_id == person_id
                )
            )
            await cleanup.execute(
                delete(MattermostUser).where(MattermostUser.person_id == person_id)
            )
            from bouwmeester.models.person import Person
            from bouwmeester.models.person_email import PersonEmail

            await cleanup.execute(
                delete(PersonEmail).where(PersonEmail.person_id == person_id)
            )
            await cleanup.execute(delete(Person).where(Person.id == person_id))
            await cleanup.execute(delete(Initiatief).where(Initiatief.id == init_id))
            await cleanup.commit()


# ---------------------------------------------------------------------------
# is_bot_member_of_channel: 200 / 404 / error-onderscheid
# ---------------------------------------------------------------------------


def _mock_transport(status_code: int):
    """Bouw een httpx.AsyncClient die elke request een vaste status returnt."""

    def _handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, json={})

    return httpx.AsyncClient(
        transport=httpx.MockTransport(_handler),
        base_url="http://mock-mattermost",
        headers={"Authorization": "Bearer test"},
    )


async def test_is_bot_member_of_channel_returns_true_on_200(db_session):
    service = MattermostService(db_session)
    with (
        patch.object(
            service,
            "get_bot_user_id",
            new=AsyncMock(return_value="bot-id-26-chars-1234567890"),
        ),
        patch.object(
            service, "_get_client", new=AsyncMock(return_value=_mock_transport(200))
        ),
    ):
        assert await service.is_bot_member_of_channel(_id()) is True


async def test_is_bot_member_of_channel_returns_false_on_404(db_session):
    service = MattermostService(db_session)
    with (
        patch.object(
            service,
            "get_bot_user_id",
            new=AsyncMock(return_value="bot-id-26-chars-1234567890"),
        ),
        patch.object(
            service, "_get_client", new=AsyncMock(return_value=_mock_transport(404))
        ),
    ):
        assert await service.is_bot_member_of_channel(_id()) is False


async def test_is_bot_member_of_channel_raises_on_500(db_session):
    """500 = MM-server-fout. Caller mag dit niet als 'geen lid' interpreteren."""
    service = MattermostService(db_session)
    with (
        patch.object(
            service,
            "get_bot_user_id",
            new=AsyncMock(return_value="bot-id-26-chars-1234567890"),
        ),
        patch.object(
            service, "_get_client", new=AsyncMock(return_value=_mock_transport(500))
        ),
    ):
        with pytest.raises(MattermostUnavailableError):
            await service.is_bot_member_of_channel(_id())


async def test_is_bot_member_of_channel_raises_on_network_error(db_session):
    """Netwerk-glitch = onbekend, niet 'geen lid'."""
    service = MattermostService(db_session)

    def _handler(request):
        raise httpx.ConnectError("connection refused")

    flaky = httpx.AsyncClient(
        transport=httpx.MockTransport(_handler),
        base_url="http://mock-mattermost",
    )
    with (
        patch.object(
            service,
            "get_bot_user_id",
            new=AsyncMock(return_value="bot-id-26-chars-1234567890"),
        ),
        patch.object(service, "_get_client", new=AsyncMock(return_value=flaky)),
    ):
        with pytest.raises(MattermostUnavailableError):
            await service.is_bot_member_of_channel(_id())


async def test_is_bot_member_of_channel_raises_when_no_bot_user_id(db_session):
    """Geen bot-user-id beschikbaar = MM niet geconfigureerd / bereikbaar."""
    service = MattermostService(db_session)
    with patch.object(service, "get_bot_user_id", new=AsyncMock(return_value=None)):
        with pytest.raises(MattermostUnavailableError):
            await service.is_bot_member_of_channel(_id())


# ---------------------------------------------------------------------------
# PATCH /api/mattermost-channels/{id} met reenable=true
# ---------------------------------------------------------------------------


async def test_patch_reenable_succeeds_when_bot_is_member(client, linked_channel):
    """Bot is lid (mock 200) → disabled_at wordt None."""
    from datetime import UTC, datetime

    # Eerst link uitschakelen.
    linked_channel.disabled_at = datetime.now(UTC)
    # Mock zowel is_enabled als is_bot_member_of_channel.
    with (
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_enabled",
            new=AsyncMock(return_value=True),
        ),
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_bot_member_of_channel",
            new=AsyncMock(return_value=True),
        ),
    ):
        resp = await client.patch(
            f"/api/mattermost-channels/{linked_channel.id}",
            json={"reenable": True},
        )
    assert resp.status_code == 200, resp.text
    assert resp.json()["disabled_at"] is None


async def test_patch_reenable_409_when_bot_not_member(client, linked_channel):
    """Bot is geen lid (mock 404 → False) → 409 met duidelijke melding."""
    with (
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_enabled",
            new=AsyncMock(return_value=True),
        ),
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_bot_member_of_channel",
            new=AsyncMock(return_value=False),
        ),
    ):
        resp = await client.patch(
            f"/api/mattermost-channels/{linked_channel.id}",
            json={"reenable": True},
        )
    assert resp.status_code == 409
    assert "Voeg de bot eerst toe" in resp.json()["detail"]


async def test_patch_reenable_503_on_mm_unavailable(client, linked_channel):
    """Membership-check werpt MattermostUnavailableError → 503."""
    with (
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_enabled",
            new=AsyncMock(return_value=True),
        ),
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_bot_member_of_channel",
            new=AsyncMock(side_effect=MattermostUnavailableError("netwerk")),
        ),
    ):
        resp = await client.patch(
            f"/api/mattermost-channels/{linked_channel.id}",
            json={"reenable": True},
        )
    assert resp.status_code == 503
    assert "tijdelijk niet bereikbaar" in resp.json()["detail"]


async def test_patch_reenable_503_when_mm_disabled(client, linked_channel):
    """is_enabled=False → 503 'niet geconfigureerd'."""
    with patch(
        "bouwmeester.services.mattermost_service.MattermostService.is_enabled",
        new=AsyncMock(return_value=False),
    ):
        resp = await client.patch(
            f"/api/mattermost-channels/{linked_channel.id}",
            json={"reenable": True},
        )
    assert resp.status_code == 503
    assert "nog niet ingesteld" in resp.json()["detail"]


async def test_patch_without_reenable_does_not_check_bot(client, linked_channel):
    """Settings-PATCH zonder reenable mag MM niet aanroepen."""
    membership = AsyncMock(return_value=False)
    with (
        patch(
            "bouwmeester.services.mattermost_service.MattermostService.is_bot_member_of_channel",
            new=membership,
        ),
    ):
        resp = await client.patch(
            f"/api/mattermost-channels/{linked_channel.id}",
            json={"standup_enabled": True},
        )
    assert resp.status_code == 200
    membership.assert_not_called()


async def test_patch_reenable_false_rejected_by_pydantic(client, linked_channel):
    """Literal[True]: alleen ``true`` of weglaten — false geeft 422."""
    resp = await client.patch(
        f"/api/mattermost-channels/{linked_channel.id}",
        json={"reenable": False},
    )
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# DM-pad: channel_type uit posted-event + recovery + dedup-cache
# ---------------------------------------------------------------------------


async def test_dispatch_posted_does_not_mark_failed_dm_as_processed():
    """Als ``handle_dm_post`` False returnt (interne fout), mag de post
    NIET in de dedup-cache komen — anders kan de recovery-loop hem niet
    later opnieuw oppakken."""
    import json
    from unittest.mock import AsyncMock, patch

    svc = MattermostWebsocketService()
    msg = {
        "event": "posted",
        "data": {
            "channel_type": "D",
            "post": json.dumps(
                {"id": "fail1", "channel_id": "c1", "user_id": "u1", "message": "BM-x"}
            ),
        },
    }
    with patch(
        "bouwmeester.services.mattermost_ingest_service.handle_dm_post",
        new=AsyncMock(return_value=False),
    ):
        await svc._dispatch_posted(msg)

    assert "fail1" not in svc._recent_dm_post_ids


async def test_dispatch_posted_dms_routed_to_handle_dm_post():
    """``data.channel_type=='D'`` triggert de module-level
    ``handle_dm_post`` zonder een outer session te openen — kortste pad
    voor link-codes."""
    import json
    from unittest.mock import AsyncMock, patch

    svc = MattermostWebsocketService()
    captured: dict = {}

    async def fake_handle_dm_post(post, *, bot_user_id=None):
        captured["post_id"] = post.get("id")
        captured["bot_user_id"] = bot_user_id
        return True

    msg = {
        "event": "posted",
        "data": {
            "channel_type": "D",
            "post": json.dumps(
                {"id": "p1", "channel_id": "c1", "user_id": "u1", "message": "hoi"}
            ),
        },
    }
    svc._bot_user_id = "bot-id"
    record_post = AsyncMock(return_value=None)
    with (
        patch(
            "bouwmeester.services.mattermost_ingest_service.handle_dm_post",
            new=AsyncMock(side_effect=fake_handle_dm_post),
        ),
        patch.object(svc, "_record_post", new=record_post),
    ):
        await svc._dispatch_posted(msg)

    assert captured == {"post_id": "p1", "bot_user_id": "bot-id"}
    # DM-pad gaat NIET via _record_post — outer session wordt niet geopend.
    record_post.assert_not_called()
    # Post is gemarkeerd als verwerkt zodat een recovery-loop 'm skipt.
    assert "p1" in svc._recent_dm_post_ids


async def test_dispatch_posted_with_channel_type_o_falls_through():
    """Open channel (``channel_type='O'``) hoort de oude channel-link-flow
    in te gaan, niet de DM-flow. We verifiëren door te kijken dat
    ``channel_type`` ongewijzigd wordt doorgegeven."""
    import json
    from unittest.mock import AsyncMock, patch

    svc = MattermostWebsocketService()
    captured: dict = {}

    async def fake_record_post(session, post, *, channel_type=None):
        captured["channel_type"] = channel_type

    msg = {
        "event": "posted",
        "data": {
            "channel_type": "O",
            "post": json.dumps(
                {"id": "p2", "channel_id": "c2", "user_id": "u1", "message": "x"}
            ),
        },
    }
    with patch.object(svc, "_record_post", new=AsyncMock(side_effect=fake_record_post)):
        await svc._dispatch_posted(msg)

    assert captured["channel_type"] == "O"


async def test_dispatch_posted_skips_recently_processed_dm():
    """Een DM-post-id die al in de in-memory cache zit, wordt niet opnieuw
    aan ``_record_post`` doorgegeven (race-mitigatie tussen WS-event en
    DM-recovery)."""
    import json
    from unittest.mock import AsyncMock, patch

    svc = MattermostWebsocketService()
    svc._mark_dm_processed("p3")

    record_post = AsyncMock(return_value=None)
    msg = {
        "event": "posted",
        "data": {
            "channel_type": "D",
            "post": json.dumps(
                {"id": "p3", "channel_id": "c1", "user_id": "u1", "message": "BM-x"}
            ),
        },
    }
    with patch.object(svc, "_record_post", new=record_post):
        await svc._dispatch_posted(msg)

    record_post.assert_not_called()


def test_recent_dm_cache_evicts_oldest_over_cap():
    """OrderedDict-cache: bij overflow valt de oudste post-id eruit."""
    from bouwmeester.services.mattermost_websocket_service import (
        _RECENT_DM_CACHE_CAP,
    )

    svc = MattermostWebsocketService()
    for i in range(_RECENT_DM_CACHE_CAP + 5):
        svc._mark_dm_processed(f"post-{i}")

    assert len(svc._recent_dm_post_ids) == _RECENT_DM_CACHE_CAP
    # Oudste 5 zijn weg, jongste 5 zijn er nog.
    assert "post-0" not in svc._recent_dm_post_ids
    assert "post-4" not in svc._recent_dm_post_ids
    assert f"post-{_RECENT_DM_CACHE_CAP + 4}" in svc._recent_dm_post_ids


async def test_recover_dm_posts_uses_cold_start_window_on_first_run():
    """Eerste recovery (``_last_dm_recovery_ms`` is ``None``) moet 2 minuten
    terug kijken via ``get_bot_dm_posts``."""
    from unittest.mock import AsyncMock, MagicMock

    from bouwmeester.services.mattermost_websocket_service import (
        _DM_COLD_START_WINDOW_MS,
    )

    svc = MattermostWebsocketService()
    service = MagicMock()
    service.get_bot_dm_posts = AsyncMock(return_value=[])
    session = MagicMock()

    import time as time_mod

    before = int(time_mod.time() * 1000)
    await svc._recover_dm_posts(session, service)
    after = int(time_mod.time() * 1000)

    service.get_bot_dm_posts.assert_called_once()
    since = service.get_bot_dm_posts.call_args.kwargs["since"]
    # since moet ~2 min vóór nu liggen.
    assert before - _DM_COLD_START_WINDOW_MS - 100 <= since
    assert since <= after - _DM_COLD_START_WINDOW_MS + 100
    # Na recovery is _last_dm_recovery_ms gezet.
    assert svc._last_dm_recovery_ms is not None
    assert before <= svc._last_dm_recovery_ms <= after


async def test_recover_dm_posts_processes_each_post_and_marks_seen():
    """Recovered posts worden doorgegeven aan ``_record_post`` met
    ``channel_type='D'`` en in de dedup-cache gezet."""
    from unittest.mock import AsyncMock, MagicMock, patch

    svc = MattermostWebsocketService()
    service = MagicMock()
    service.get_bot_dm_posts = AsyncMock(
        return_value=[
            {"id": "dm1", "user_id": "u1"},
            {"id": "dm2", "user_id": "u2"},
        ]
    )
    session = MagicMock()

    record_post = AsyncMock(return_value=None)
    with patch.object(svc, "_record_post", new=record_post):
        await svc._recover_dm_posts(session, service)

    assert record_post.await_count == 2
    for call in record_post.call_args_list:
        assert call.kwargs["channel_type"] == "D"
    assert "dm1" in svc._recent_dm_post_ids
    assert "dm2" in svc._recent_dm_post_ids


async def test_recover_dm_posts_skips_already_processed_post():
    """Als een post al in de dedup-cache zit (vroeg WS-event), wordt 'ie
    niet opnieuw verwerkt door de recovery-loop."""
    from unittest.mock import AsyncMock, MagicMock, patch

    svc = MattermostWebsocketService()
    svc._mark_dm_processed("dm-already-seen")

    service = MagicMock()
    service.get_bot_dm_posts = AsyncMock(
        return_value=[
            {"id": "dm-already-seen", "user_id": "u1"},
            {"id": "dm-new", "user_id": "u2"},
        ]
    )
    session = MagicMock()

    record_post = AsyncMock(return_value=None)
    with patch.object(svc, "_record_post", new=record_post):
        await svc._recover_dm_posts(session, service)

    assert record_post.await_count == 1
    posted_ids = [call.args[1]["id"] for call in record_post.call_args_list]
    assert posted_ids == ["dm-new"]


async def test_recover_dm_posts_does_not_advance_cursor_on_failure():
    """Bij een mislukte ``_record_post`` moet de cursor blijven staan
    zodat de mislukte post bij de volgende recovery opnieuw verschijnt."""
    from unittest.mock import AsyncMock, MagicMock, patch

    svc = MattermostWebsocketService()
    svc._last_dm_recovery_ms = 1_700_000_000_000

    service = MagicMock()
    service.get_bot_dm_posts = AsyncMock(
        return_value=[
            {"id": "good", "user_id": "u1"},
            {"id": "bad", "user_id": "u2"},
        ]
    )
    session = MagicMock()

    async def flaky_record(_session, post, *, channel_type=None):
        if post["id"] == "bad":
            raise RuntimeError("DB-glitch")

    with patch.object(svc, "_record_post", new=AsyncMock(side_effect=flaky_record)):
        await svc._recover_dm_posts(session, service)

    # Cursor staat nog op het oude punt — anders mist "bad" bij volgende run.
    assert svc._last_dm_recovery_ms == 1_700_000_000_000
    # De geslaagde post zit wel in de cache zodat hij niet dubbel komt.
    assert "good" in svc._recent_dm_post_ids
    assert "bad" not in svc._recent_dm_post_ids


async def test_recover_dm_posts_uses_last_recovery_ms_on_subsequent_runs():
    """Tweede recovery kijkt vanaf ``_last_dm_recovery_ms``, niet vanaf
    de cold-start-window."""
    from unittest.mock import AsyncMock, MagicMock

    svc = MattermostWebsocketService()
    svc._last_dm_recovery_ms = 1_700_000_000_000

    service = MagicMock()
    service.get_bot_dm_posts = AsyncMock(return_value=[])
    session = MagicMock()

    await svc._recover_dm_posts(session, service)

    service.get_bot_dm_posts.assert_called_once()
    assert service.get_bot_dm_posts.call_args.kwargs["since"] == 1_700_000_000_000


# _read_loop idle-gedrag — lange stilte mag niet leiden tot reconnect-storm
# ---------------------------------------------------------------------------


async def test_read_loop_idle_does_not_raise_on_long_silence(monkeypatch):
    """Bij een rustig kanaal (geen events binnen ``_HEARTBEAT_INTERVAL``)
    mag ``_read_loop`` géén ``RuntimeError`` gooien. De ``websockets``-
    library doet zelf ping/pong; een artificiële idle-counter veroorzaakt
    alleen reconnect-stormen op stille verbindingen."""
    import asyncio
    from unittest.mock import AsyncMock

    from bouwmeester.services import mattermost_websocket_service as ws_mod

    svc = MattermostWebsocketService()

    # Nooit een echte recv() — trigger altijd TimeoutError. Dit zou
    # vóór de fix na 60s een RuntimeError("idle timeout") opgooien.
    async def never_resolves():
        await asyncio.sleep(3600)

    fake_ws = AsyncMock()
    fake_ws.recv = AsyncMock(side_effect=never_resolves)

    # Maak het heartbeat-interval kort zodat de test niet 30s wacht.
    monkeypatch.setattr(ws_mod, "_HEARTBEAT_INTERVAL", 0.05)

    # Health-tick mocken zodat we niet daadwerkelijk de DB raken.
    monkeypatch.setattr(ws_mod, "health_tick", AsyncMock(return_value=None))

    # Stop het loopje na een tijdje van buitenaf.
    async def stopper():
        await asyncio.sleep(0.25)
        svc._stop = True

    stopper_task = asyncio.create_task(stopper())
    try:
        # Mag terugkeren zonder RuntimeError, ondanks dat er nooit een
        # frame is binnengekomen.
        await svc._read_loop(fake_ws)
    finally:
        await stopper_task


async def test_read_loop_propagates_connection_closed(monkeypatch):
    """Bij een echte connection-close (door library zelf opgemerkt via
    ping-timeout) mag ``_read_loop`` de exception laten bubblen zodat
    ``run()`` reconnect."""
    from unittest.mock import AsyncMock

    import websockets

    from bouwmeester.services import mattermost_websocket_service as ws_mod

    svc = MattermostWebsocketService()
    fake_ws = AsyncMock()
    fake_ws.recv = AsyncMock(side_effect=websockets.ConnectionClosedError(None, None))

    monkeypatch.setattr(ws_mod, "_HEARTBEAT_INTERVAL", 0.05)
    monkeypatch.setattr(ws_mod, "health_tick", AsyncMock(return_value=None))

    with pytest.raises(websockets.ConnectionClosedError):
        await svc._read_loop(fake_ws)


async def test_read_loop_dispatches_a_real_frame(monkeypatch):
    """De bovenste schakel: een binnengekomen frame moet `_dispatch` halen.

    De twee tests hierboven duwen nooit een bericht door `recv()` — de een
    stuurt alleen `TimeoutError`, de ander alleen `ConnectionClosedError`.
    Daardoor kon de `_dispatch`-aanroep uit deze lus gesloopt worden zonder
    dat één van 1707 tests omviel, terwijl er dan geen enkel event meer
    ergens aankomt. Hetzelfde faalmodel als de reactieketen eronder had:
    elke functie werkt, en niets roept ze aan.
    """
    import asyncio
    import json
    from unittest.mock import AsyncMock

    from bouwmeester.services import mattermost_websocket_service as ws_mod

    svc = MattermostWebsocketService()
    frame = {"event": "reaction_added", "data": {}}

    gezien: list = []

    async def _dispatch(msg):
        gezien.append(msg)

    svc._dispatch = _dispatch

    async def _recv():
        svc._stop = True
        return json.dumps(frame)

    fake_ws = AsyncMock()
    fake_ws.recv = _recv

    monkeypatch.setattr(ws_mod, "_HEARTBEAT_INTERVAL", 0.05)
    monkeypatch.setattr(ws_mod, "health_tick", AsyncMock(return_value=None))

    await asyncio.wait_for(svc._read_loop(fake_ws), timeout=5)
    await asyncio.wait_for(asyncio.gather(*svc._banen.values()), timeout=5)

    assert gezien == [frame]


def _posted(channel: str, post_id: str, text: str = "iets", root: str = "") -> dict:
    import json

    post = {"id": post_id, "channel_id": channel, "root_id": root, "message": text}
    return {"event": "posted", "data": {"post": json.dumps(post)}}


def _reaction(post_id: str, emoji: str) -> dict:
    import json

    reaction = {"post_id": post_id, "emoji_name": emoji, "user_id": "u"}
    return {"event": "reaction_added", "data": {"reaction": json.dumps(reaction)}}


class _Langzaam:
    """A service whose judgement of a message waits until the test lets it go."""

    def __init__(self, *vast: str) -> None:
        import asyncio
        import json

        self.svc = MattermostWebsocketService()
        self.svc._bot_username = "bouwmeester"
        self.los = asyncio.Event()
        self.klaar: list[str] = []
        self.bezig = self.meest = 0

        async def _dispatch(msg):
            data = msg["data"]
            thing = json.loads(data.get("post") or data["reaction"])
            name = thing.get("id") or thing["emoji_name"]
            self.bezig += 1
            self.meest = max(self.meest, self.bezig)
            if name in vast:
                await self.los.wait()
            self.bezig -= 1
            self.klaar.append(name)

        self.svc._dispatch = _dispatch

    async def even(self) -> None:
        import asyncio

        for _ in range(20):
            await asyncio.sleep(0)


async def test_a_slow_message_holds_up_nothing_but_its_own_channel():
    """A question and a reaction used to wait until the model was done."""
    t = _Langzaam("traag")
    t.svc._in_de_baan(_posted("kanaal-a", "traag"))
    t.svc._in_de_baan(_posted("kanaal-a", "daarna"))
    t.svc._in_de_baan(_posted("kanaal-b", "elders"))
    t.svc._in_de_baan(_posted("kanaal-a", "antwoord", root="ander-draadje"))
    t.svc._in_de_baan(_posted("kanaal-a", "vraag", "@bouwmeester wat weet je?"))
    t.svc._in_de_baan(_reaction("een-kaartje", "pencil2"))
    await t.even()
    assert sorted(t.klaar) == ["antwoord", "elders", "pencil2", "vraag"]

    t.los.set()
    await t.even()
    assert t.klaar[-2:] == ["traag", "daarna"]
    assert not t.svc._banen


async def test_a_question_waits_for_what_is_under_way_in_its_thread():
    t = _Langzaam("traag")
    t.svc._in_de_baan(_posted("kanaal-a", "traag"))
    t.svc._in_de_baan(_posted("kanaal-a", "vraag", "@bouwmeester?", root="traag"))
    await t.even()
    assert t.klaar == []
    t.los.set()
    await t.even()
    assert t.klaar == ["traag", "vraag"]


async def test_reactions_under_one_post_stay_in_order():
    t = _Langzaam("een")
    t.svc._in_de_baan(_reaction("post", "een"))
    t.svc._in_de_baan(_reaction("post", "twee"))
    await t.even()
    assert t.klaar == []
    t.los.set()
    await t.even()
    assert t.klaar == ["een", "twee"]


async def test_no_more_than_a_few_messages_are_judged_at_once():
    from bouwmeester.services.mattermost_websocket_service import _MAX_BEOORDELEN

    names = [f"post-{n}" for n in range(_MAX_BEOORDELEN + 3)]
    t = _Langzaam(*names)
    for name in names:
        t.svc._in_de_baan(_posted(f"kanaal-{name}", name))
    await t.even()
    assert t.meest == _MAX_BEOORDELEN
    t.los.set()
    await t.even()
    assert sorted(t.klaar) == names


async def test_a_failing_event_does_not_block_what_comes_after_it():
    svc = MattermostWebsocketService()
    svc._dispatch = AsyncMock(side_effect=[RuntimeError("stuk"), None])
    svc._in_de_baan(_posted("kanaal-a", "een"))
    last = svc._in_de_baan(_posted("kanaal-a", "twee"))
    await last
    assert svc._dispatch.await_count == 2


async def test_recovery_looks_back_but_never_from_before_the_link(
    db_session, monkeypatch
):
    """Lanes finish out of order, so the newest message does not say that the
    older ones were done. What was said before the link is nobody's to read."""
    from datetime import UTC, datetime, timedelta

    from bouwmeester.services import mattermost_websocket_service as ws_mod

    now = datetime.now(UTC)
    last = int(now.timestamp() * 1000)
    asked: dict[str, int] = {}
    for channel, age in (("o" * 26, timedelta(days=9)), ("n" * 26, timedelta(0))):
        db_session.add(
            MattermostChannelLink(
                channel_id=channel,
                channel_name="k",
                channel_display_name="K",
                scope_type=SCOPE_INITIATIEF,
                scope_id=uuid.uuid4(),
                last_seen_post_at=last,
                created_at=now - age,
            )
        )
    await db_session.flush()

    class Mm:
        def __init__(self, _session):
            pass

        async def is_enabled(self):
            return True

        async def get_channel_posts_since(self, channel, since):
            asked[channel] = since
            return [
                {"id": f"oud-{channel}", "channel_id": channel, "create_at": since - 1},
                {"id": f"nieuw-{channel}", "channel_id": channel, "create_at": since},
            ]

        async def close(self):
            pass

    class Session:
        async def __aenter__(self):
            return db_session

        async def __aexit__(self, *_):
            pass

    monkeypatch.setattr(ws_mod, "async_session", Session)
    monkeypatch.setattr(ws_mod, "MattermostService", Mm)
    svc = MattermostWebsocketService()
    svc._recover_dm_posts = AsyncMock()
    svc._in_de_baan = lambda msg: seen.append(msg["data"]["post"]["id"])
    seen: list[str] = []
    await svc._recover_missed_posts()

    assert asked["o" * 26] == last - ws_mod._RECOVERY_MARGE_MS
    assert asked["n" * 26] == last
    assert sorted(seen) == [f"nieuw-{'n' * 26}", f"nieuw-{'o' * 26}"]


# ---------------------------------------------------------------------------
# reaction_added: emoji-trigger voor suggested-lead approvals
# ---------------------------------------------------------------------------


def test_parse_reaction_dict_form():
    msg = {"data": {"reaction": {"user_id": "u", "post_id": "p", "emoji_name": "x"}}}
    out = MattermostWebsocketService._parse_reaction(msg)
    assert out == {"user_id": "u", "post_id": "p", "emoji_name": "x"}


def test_parse_reaction_json_string_form():
    import json

    msg = {
        "data": {
            "reaction": json.dumps(
                {"user_id": "u", "post_id": "p", "emoji_name": "white_check_mark"}
            )
        }
    }
    out = MattermostWebsocketService._parse_reaction(msg)
    assert out["emoji_name"] == "white_check_mark"


def test_parse_reaction_missing_returns_none():
    assert MattermostWebsocketService._parse_reaction({}) is None
    assert MattermostWebsocketService._parse_reaction({"data": {}}) is None
    assert (
        MattermostWebsocketService._parse_reaction({"data": {"reaction": "not-json"}})
        is None
    )


async def test_dispatch_reaction_added_skips_own_reaction():
    """Reactions van de bot zelf (we plaatsen ze als affordance) mogen
    geen actie triggeren, anders zouden we direct na het posten alles
    aanmaken/afwijzen."""
    from unittest.mock import patch

    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot-id"

    msg = {
        "event": "reaction_added",
        "data": {
            "reaction": {
                "user_id": "bot-id",
                "post_id": "p1",
                "emoji_name": "white_check_mark",
            }
        },
    }
    with patch(
        "bouwmeester.services.mattermost_websocket_service.async_session"
    ) as session_factory:
        await svc._dispatch_reaction_added(msg)
    session_factory.assert_not_called()


async def test_dispatch_reaction_added_skips_unknown_emoji():
    """Onbekende emoji's (niet in de mapping) doen niets, anders zou
    elke reactie van een gebruiker een DB-call triggeren."""
    from unittest.mock import patch

    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot-id"

    msg = {
        "event": "reaction_added",
        "data": {
            "reaction": {
                "user_id": "u1",
                "post_id": "p1",
                "emoji_name": "thumbsup",
            }
        },
    }
    with patch(
        "bouwmeester.services.mattermost_websocket_service.async_session"
    ) as session_factory:
        await svc._dispatch_reaction_added(msg)
    session_factory.assert_not_called()


async def test_dispatch_reaction_added_unknown_post_does_nothing(_test_engine):
    """Reactions op posts die geen bekende SuggestedLead.mm_thread_post_id
    zijn, mogen geen handler triggeren."""
    from unittest.mock import AsyncMock, patch

    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot-id"

    handle_action_mock = AsyncMock(return_value={})
    msg = {
        "event": "reaction_added",
        "data": {
            "reaction": {
                "user_id": "u1",
                "post_id": "p_unknown",
                "emoji_name": "white_check_mark",
            }
        },
    }
    with patch(
        "bouwmeester.services.mattermost_slash_service."
        "MattermostSlashService.handle_action",
        new=handle_action_mock,
    ):
        await svc._dispatch_reaction_added(msg)

    handle_action_mock.assert_not_called()


async def test_dispatch_reaction_added_known_post_calls_handler(
    _test_engine, create_person
):
    """End-to-end: een gekoppelde gebruiker reageert met :white_check_mark:
    op de bot-suggestion-post, en dat triggert
    ``MattermostSlashService.handle_action``."""
    from unittest.mock import AsyncMock, patch

    from sqlalchemy.ext.asyncio import AsyncSession

    from bouwmeester.models.mattermost_user import MattermostUser
    from bouwmeester.models.suggested_lead import SuggestedLead

    init_id = uuid.uuid4()
    sug_id = uuid.uuid4()
    person_id = uuid.uuid4()
    mm_uid = _id()
    cid = _id()
    bot_post_id = _id()

    async with AsyncSession(_test_engine, expire_on_commit=False) as setup:
        from bouwmeester.models.person import Person

        setup.add(Initiatief(id=init_id, naam="Reaction"))
        await setup.flush()
        setup.add(
            Person(
                id=person_id,
                naam="A Reaction",
                email="reaction@example.com",
                is_active=True,
            )
        )
        await setup.flush()
        setup.add(
            MattermostUser(
                person_id=person_id,
                mattermost_user_id=mm_uid,
                mattermost_username="a",
            )
        )
        setup.add(
            SuggestedLead(
                id=sug_id,
                source_post_id=_id(),
                source_channel_id=cid,
                initiatief_id=init_id,
                proposed_title="Reaction lead",
                raw_text="iets",
                status="pending",
                mm_thread_post_id=bot_post_id,
            )
        )
        await setup.commit()

    handle_action_mock = AsyncMock(return_value={"ephemeral_text": "ok"})
    svc = MattermostWebsocketService()
    svc._bot_user_id = "bot-id"

    msg = {
        "event": "reaction_added",
        "data": {
            "reaction": {
                "user_id": mm_uid,
                "post_id": bot_post_id,
                "emoji_name": "white_check_mark",
            }
        },
    }
    try:
        with patch(
            "bouwmeester.services.mattermost_slash_service."
            "MattermostSlashService.handle_action",
            new=handle_action_mock,
        ):
            await svc._dispatch_reaction_added(msg)

        handle_action_mock.assert_awaited_once()
        kwargs = handle_action_mock.await_args.kwargs
        assert kwargs["mattermost_user_id"] == mm_uid
        assert kwargs["action"] == "create_lead_from_suggestion"
        assert kwargs["context"] == {"suggested_lead_id": str(sug_id)}
    finally:
        # Cleanup voor andere tests die op dezelfde engine draaien.
        async with AsyncSession(_test_engine, expire_on_commit=False) as cleanup:
            from sqlalchemy import delete

            await cleanup.execute(
                delete(SuggestedLead).where(SuggestedLead.id == sug_id)
            )
            await cleanup.execute(
                delete(MattermostUser).where(MattermostUser.person_id == person_id)
            )
            from bouwmeester.models.person import Person

            await cleanup.execute(delete(Person).where(Person.id == person_id))
            await cleanup.execute(delete(Initiatief).where(Initiatief.id == init_id))
            await cleanup.commit()
