"""Tests voor de suggested-lead flow + approval-actions."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_INITIATIEF,
    MattermostChannelLink,
)
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.suggested_lead import SuggestedLead
from bouwmeester.services.llm.base import LeadCandidateClassification
from bouwmeester.services.mattermost_ingest_service import MattermostIngestService
from bouwmeester.services.mattermost_slash_service import MattermostSlashService


def _id() -> str:
    return uuid.uuid4().hex[:26]


def _logt_in() -> dict:
    """Someone who could log in now; nobody else may answer a suggestion."""
    return {"oidc_email": "iemand@example.com", "last_seen_at": datetime.now(UTC)}


@pytest.fixture
async def sample_initiatief(db_session):
    from bouwmeester.repositories.lead_column import LeadColumnRepository

    init = Initiatief(id=uuid.uuid4(), naam="Regelrecht")
    db_session.add(init)
    await db_session.flush()
    # Seed de 7 default-kolommen zodat stage-labels (bv. "Verkennen") door
    # _resolve_stage_label gevonden worden in plaats van terug te vallen
    # op de raw slug.
    await LeadColumnRepository(db_session).seed_defaults(init.id)
    return init


@pytest.fixture
async def sample_channel(db_session, sample_initiatief):
    cid = _id()
    link = MattermostChannelLink(
        channel_id=cid,
        channel_name="alg",
        channel_display_name="Algemeen",
        scope_type=SCOPE_INITIATIEF,
        scope_id=sample_initiatief.id,
        auto_note_enabled=False,
        suggest_leads_enabled=True,
    )
    db_session.add(link)
    await db_session.flush()
    return link


def _llm_yes(title="Gemeente X", description="Wil iets met regelhulp"):
    return AsyncMock(
        return_value=LeadCandidateClassification(
            is_lead=True,
            confidence=0.82,
            proposed_title=title,
            proposed_description=description,
            match_existing_lead_id=None,
            reasoning="lijkt een nieuwe lead",
        )
    )


def _llm_no():
    return AsyncMock(
        return_value=LeadCandidateClassification(
            is_lead=False,
            confidence=0.1,
            proposed_title="",
            proposed_description="",
            match_existing_lead_id=None,
            reasoning="ack-bericht",
        )
    )


def _patch_llm(mock):
    """Patch zowel get_llm_service_for als de bot-reply-call."""
    fake_llm = AsyncMock()
    fake_llm.classify_mattermost_lead_candidate = mock
    return [
        patch(
            "bouwmeester.services.llm.factory.get_llm_service_for",
            new=AsyncMock(return_value=fake_llm),
        ),
        patch.object(
            MattermostIngestService,
            "_post_suggestion_reply",
            new=AsyncMock(return_value=None),
        ),
    ]


# ---------------------------------------------------------------------------
# Ingest pad
# ---------------------------------------------------------------------------


async def test_initiatief_channel_creates_suggested_lead(db_session, sample_channel):
    patches = _patch_llm(_llm_yes())
    for p in patches:
        p.start()
    try:
        ingest = MattermostIngestService(db_session)
        post = {
            "id": _id(),
            "channel_id": sample_channel.channel_id,
            "user_id": _id(),
            "create_at": 1_700_000_000_000,
            "message": "Gemeente X wil graag bij ons aanhaken op de regelhulp.",
        }
        await ingest.ingest_post(post)
    finally:
        for p in patches:
            p.stop()

    rows = (await db_session.execute(select(SuggestedLead))).scalars().all()
    assert len(rows) == 1
    sug = rows[0]
    assert sug.status == "pending"
    assert sug.proposed_title == "Gemeente X"
    assert sug.confidence == pytest.approx(0.82)
    assert sug.source_post_id == post["id"]


async def test_initiatief_channel_no_lead_when_llm_says_no(db_session, sample_channel):
    patches = _patch_llm(_llm_no())
    for p in patches:
        p.start()
    try:
        ingest = MattermostIngestService(db_session)
        post = {
            "id": _id(),
            "channel_id": sample_channel.channel_id,
            "user_id": _id(),
            "create_at": 1_700_000_000_000,
            "message": "ok 👍",
        }
        await ingest.ingest_post(post)
    finally:
        for p in patches:
            p.stop()

    sugs = (await db_session.execute(select(SuggestedLead))).scalars().all()
    assert sugs == []


# ---------------------------------------------------------------------------
# Approval-actions
# ---------------------------------------------------------------------------


async def test_create_lead_from_suggestion(
    db_session, sample_initiatief, sample_channel, create_person
):
    from bouwmeester.models.resource_permission import ResourcePermission

    person = await create_person(naam="Anne Reviewer", prefix="anne", **_logt_in())
    mm_uid = _id()
    db_session.add(
        MattermostUser(
            person_id=person.id,
            mattermost_user_id=mm_uid,
            mattermost_username="anne",
        )
    )
    db_session.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=sample_initiatief.id,
            rol="eigenaar",
        )
    )
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="Gemeente Y",
        proposed_description="Vraag over regelhulp",
        raw_text="Gemeente Y vraagt om een gesprek.",
        confidence=0.8,
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    with patch(
        "bouwmeester.services.mattermost_slash_service."
        "MattermostSlashService._update_thread_post",
        new=AsyncMock(return_value=None),
    ):
        service = MattermostSlashService(db_session)
        result = await service.handle_action(
            mattermost_user_id=mm_uid,
            action="create_lead_from_suggestion",
            context={"suggested_lead_id": str(suggested.id)},
        )

    assert "ephemeral_text" in result

    leads = (
        (
            await db_session.execute(
                select(Lead).where(Lead.initiatief_id == sample_initiatief.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(leads) == 1
    assert leads[0].title == "Gemeente Y"
    assert leads[0].brought_by_id == person.id

    activities = (await db_session.execute(select(LeadActivity))).scalars().all()
    assert len(activities) == 1
    assert "Gemeente Y" in (activities[0].content or "")

    await db_session.refresh(suggested)
    assert suggested.status == "approved_new"
    assert suggested.approved_lead_id == leads[0].id
    assert suggested.reviewed_by_id == person.id


async def test_reject_suggestion(
    db_session, sample_initiatief, sample_channel, create_person
):
    from bouwmeester.models.resource_permission import ResourcePermission

    person = await create_person(naam="Anne", prefix="anne", **_logt_in())
    mm_uid = _id()
    db_session.add(
        MattermostUser(
            person_id=person.id,
            mattermost_user_id=mm_uid,
            mattermost_username="anne",
        )
    )
    db_session.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=sample_initiatief.id,
            rol="eigenaar",
        )
    )
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="Lijkt geen lead",
        raw_text="ok",
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    with patch(
        "bouwmeester.services.mattermost_slash_service."
        "MattermostSlashService._update_thread_post",
        new=AsyncMock(return_value=None),
    ):
        service = MattermostSlashService(db_session)
        await service.handle_action(
            mattermost_user_id=mm_uid,
            action="reject_suggestion",
            context={"suggested_lead_id": str(suggested.id)},
        )

    await db_session.refresh(suggested)
    assert suggested.status == "rejected"
    assert suggested.reviewed_by_id == person.id


@pytest.mark.parametrize(
    "login",
    [
        {},
        {
            "oidc_email": "iemand@example.com",
            "last_seen_at": datetime.now(UTC) - timedelta(days=60),
        },
    ],
)
async def test_who_cannot_log_in_any_more_decides_nothing(
    db_session, sample_initiatief, sample_channel, create_person, login
):
    """Out of Bouwmeester, but still in the channel and with the old role."""
    from bouwmeester.models.resource_permission import ResourcePermission

    person = await create_person(naam="Vertrokken", prefix="weg", **login)
    mm_uid = _id()
    db_session.add(
        MattermostUser(
            person_id=person.id, mattermost_user_id=mm_uid, mattermost_username="weg"
        )
    )
    db_session.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=sample_initiatief.id,
            rol="eigenaar",
        )
    )
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="X",
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()

    await MattermostSlashService(db_session).handle_action(
        mattermost_user_id=mm_uid,
        action="create_lead_from_suggestion",
        context={"suggested_lead_id": str(suggested.id)},
    )

    await db_session.refresh(suggested)
    assert suggested.status == "pending"


async def test_approval_requires_linked_mattermost_user(
    db_session, sample_initiatief, sample_channel
):
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="X",
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()

    service = MattermostSlashService(db_session)
    res = await service.handle_action(
        mattermost_user_id=_id(),
        action="create_lead_from_suggestion",
        context={"suggested_lead_id": str(suggested.id)},
    )
    # Approval-actions gebruiken de MM interactive-shape ``ephemeral_text``
    # (niet de slash-command-shape ``response_type``/``text``).
    assert "nog niet gekoppeld" in res["ephemeral_text"]
    leads = (await db_session.execute(select(Lead))).scalars().all()
    assert leads == []


async def test_link_lead_to_suggestion(
    db_session, sample_initiatief, sample_channel, create_person
):
    """Knop 'Koppel aan bestaande lead' hangt het MM-bericht als notitie
    aan de bestaande lead en zet de suggestie op approved_linked."""
    from bouwmeester.models.resource_permission import ResourcePermission

    person = await create_person(naam="Anne", prefix="anne", **_logt_in())
    mm_uid = _id()
    db_session.add(
        MattermostUser(
            person_id=person.id,
            mattermost_user_id=mm_uid,
            mattermost_username="anne",
        )
    )
    db_session.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=sample_initiatief.id,
            rol="eigenaar",
        )
    )
    bestaande_lead = Lead(
        id=uuid.uuid4(),
        title="Gemeente Z",
        stage="verkennen",
        initiatief_id=sample_initiatief.id,
    )
    db_session.add(bestaande_lead)
    await db_session.flush()

    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="Lijkt op Gemeente Z",
        raw_text="Update vanuit Gemeente Z over de regelhulp.",
        match_existing_lead_id=bestaande_lead.id,
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    with patch(
        "bouwmeester.services.mattermost_slash_service."
        "MattermostSlashService._update_thread_post",
        new=AsyncMock(return_value=None),
    ):
        service = MattermostSlashService(db_session)
        result = await service.handle_action(
            mattermost_user_id=mm_uid,
            action="link_lead_to_suggestion",
            context={"suggested_lead_id": str(suggested.id)},
        )

    assert result == {"ephemeral_text": "Bericht gekoppeld als notitie aan de lead."}

    activities = (await db_session.execute(select(LeadActivity))).scalars().all()
    assert len(activities) == 1
    assert activities[0].lead_id == bestaande_lead.id
    assert "Gemeente Z" in (activities[0].content or "")

    await db_session.refresh(suggested)
    assert suggested.status == "approved_linked"
    assert suggested.approved_lead_id == bestaande_lead.id


async def test_link_lead_rejects_cross_initiatief_lead(
    db_session, sample_initiatief, sample_channel, create_person
):
    """Een 'match_existing_lead_id' uit een ander initiatief mag niet
    leiden tot cross-initiatief-leak."""
    from bouwmeester.models.initiatief import Initiatief
    from bouwmeester.models.resource_permission import ResourcePermission

    other_init = Initiatief(id=uuid.uuid4(), naam="Ander")
    db_session.add(other_init)
    await db_session.flush()
    other_lead = Lead(
        id=uuid.uuid4(),
        title="Andere lead",
        stage="inbox",
        initiatief_id=other_init.id,
    )
    db_session.add(other_lead)
    await db_session.flush()

    person = await create_person(naam="A", prefix="a", **_logt_in())
    mm_uid = _id()
    db_session.add(
        MattermostUser(
            person_id=person.id,
            mattermost_user_id=mm_uid,
            mattermost_username="a",
        )
    )
    db_session.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=sample_initiatief.id,
            rol="eigenaar",
        )
    )
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="X",
        raw_text="Y",
        match_existing_lead_id=other_lead.id,
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    with patch(
        "bouwmeester.services.mattermost_slash_service."
        "MattermostSlashService._update_thread_post",
        new=AsyncMock(return_value=None),
    ):
        service = MattermostSlashService(db_session)
        result = await service.handle_action(
            mattermost_user_id=mm_uid,
            action="link_lead_to_suggestion",
            context={"suggested_lead_id": str(suggested.id)},
        )

    assert result == {"ephemeral_text": "Lead hoort niet bij dit initiatief."}
    await db_session.refresh(suggested)
    assert suggested.status == "pending"


async def test_double_approval_is_idempotent(
    db_session, sample_initiatief, sample_channel, create_person
):
    """Twee opeenvolgende approval-clicks leveren één Lead op (race-fix)."""
    from bouwmeester.models.resource_permission import ResourcePermission

    person = await create_person(naam="A", prefix="a", **_logt_in())
    mm_uid = _id()
    db_session.add(
        MattermostUser(
            person_id=person.id,
            mattermost_user_id=mm_uid,
            mattermost_username="a",
        )
    )
    db_session.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=sample_initiatief.id,
            rol="eigenaar",
        )
    )
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="Eén lead",
        raw_text="Y",
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    with patch(
        "bouwmeester.services.mattermost_slash_service."
        "MattermostSlashService._update_thread_post",
        new=AsyncMock(return_value=None),
    ):
        service = MattermostSlashService(db_session)
        await service.handle_action(
            mattermost_user_id=mm_uid,
            action="create_lead_from_suggestion",
            context={"suggested_lead_id": str(suggested.id)},
        )
        # Tweede klik op dezelfde knop — verwacht een 'al verwerkt'-melding
        # en geen tweede Lead.
        result = await service.handle_action(
            mattermost_user_id=mm_uid,
            action="create_lead_from_suggestion",
            context={"suggested_lead_id": str(suggested.id)},
        )

    assert result == {"ephemeral_text": "Deze suggestie is al verwerkt."}
    leads = (
        (
            await db_session.execute(
                select(Lead).where(Lead.initiatief_id == sample_initiatief.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(leads) == 1


async def test_geen_llm_geconfigureerd_markeert_not_configured(
    db_session, sample_channel
):
    """Geen provider opgebouwd → ``skipped_reason='llm_not_configured'``.

    Bewust onderscheiden van een storing: hier gaat er geen enkele
    netwerkcall uit, en opnieuw proberen helpt pas als een beheerder de
    configuratie rechtzet. Beide blijven wel in de herverwerkings-wachtrij.
    """
    from bouwmeester.models.mattermost_post_link import MattermostPostLink

    with patch(
        "bouwmeester.services.llm.factory.get_llm_service_for",
        new=AsyncMock(return_value=None),
    ):
        ingest = MattermostIngestService(db_session)
        post = {
            "id": _id(),
            "channel_id": sample_channel.channel_id,
            "user_id": _id(),
            "create_at": 1_700_000_000_000,
            "message": "Mogelijk een lead.",
        }
        await ingest.ingest_post(post)

    pl = (
        await db_session.execute(
            select(MattermostPostLink).where(MattermostPostLink.post_id == post["id"])
        )
    ).scalar_one()
    assert pl.skipped_reason == "llm_not_configured"
    assert pl.suggested_lead_id is None


async def test_llm_storing_markeert_unavailable(db_session, sample_channel):
    """LLM is er wél maar de call mislukt → ``llm_unavailable``.

    Dit is het geval dat vanzelf overgaat, dus de herverwerking pakt 'm op
    zodra de dienst terug is.
    """
    from bouwmeester.models.mattermost_post_link import MattermostPostLink
    from bouwmeester.services.llm.base import LeadCandidateClassification

    mock_llm = AsyncMock()
    mock_llm.classify_mattermost_lead_candidate = AsyncMock(
        return_value=LeadCandidateClassification(
            is_lead=False,
            confidence=0.0,
            proposed_title="",
            proposed_description="",
            match_existing_lead_id=None,
            reasoning="LLM-call mislukt",
            failed=True,
        )
    )
    with patch(
        "bouwmeester.services.llm.factory.get_llm_service_for",
        new=AsyncMock(return_value=mock_llm),
    ):
        ingest = MattermostIngestService(db_session)
        post = {
            "id": _id(),
            "channel_id": sample_channel.channel_id,
            "user_id": _id(),
            "create_at": 1_700_000_000_000,
            "message": "Mogelijk een lead.",
        }
        await ingest.ingest_post(post)

    pl = (
        await db_session.execute(
            select(MattermostPostLink).where(MattermostPostLink.post_id == post["id"])
        )
    ).scalar_one()
    assert pl.skipped_reason == "llm_unavailable"
    assert pl.suggested_lead_id is None


async def test_llm_says_no_marks_no_lead(db_session, sample_channel):
    """LLM zegt expliciet niet-lead → skipped_reason='no_lead'."""
    from bouwmeester.models.mattermost_post_link import MattermostPostLink

    patches = _patch_llm(_llm_no())
    for p in patches:
        p.start()
    try:
        ingest = MattermostIngestService(db_session)
        post = {
            "id": _id(),
            "channel_id": sample_channel.channel_id,
            "user_id": _id(),
            "create_at": 1_700_000_000_000,
            "message": "ok prima",
        }
        await ingest.ingest_post(post)
    finally:
        for p in patches:
            p.stop()

    pl = (
        await db_session.execute(
            select(MattermostPostLink).where(MattermostPostLink.post_id == post["id"])
        )
    ).scalar_one()
    assert pl.skipped_reason == "no_lead"


# ---------------------------------------------------------------------------
# Lead-kandidaten-selectie voor LLM (recency + trigram-similarity)
# ---------------------------------------------------------------------------


async def test_collect_candidates_includes_old_lead_via_similarity(
    db_session, sample_initiatief
):
    """Een oude lead (buiten de top-25 recency) moet via trigram-similarity
    op organisatie/titel toch in de kandidaten-lijst belanden zodra de
    naam in het bericht voorkomt. Reproductie van het HHNK-scenario."""
    from datetime import UTC, datetime, timedelta

    # 1 oude HHNK-lead, lang geleden aangemaakt.
    old = Lead(
        id=uuid.uuid4(),
        title="HHNK",
        organization="Hoogheemraadschap Hollands Noorderkwartier",
        initiatief_id=sample_initiatief.id,
        stage="in_the_pocket",
    )
    db_session.add(old)
    await db_session.flush()
    old.created_at = datetime.now(UTC) - timedelta(days=120)

    # Ruim genoeg jongere leads om de oude HHNK uit de top-25 te duwen.
    for i in range(40):
        recent = Lead(
            id=uuid.uuid4(),
            title=f"Andere lead {i}",
            organization=f"Organisatie {i}",
            initiatief_id=sample_initiatief.id,
            stage="lead",
        )
        db_session.add(recent)
    await db_session.flush()

    ingest = MattermostIngestService(db_session)
    rows = await ingest._collect_lead_candidates_for_llm(
        sample_initiatief.id,
        "Ik denk dat ik een nieuwe lead heb! HHNK lijkt een goeie partner",
    )

    ids = [r.id for r in rows]
    assert old.id in ids, (
        "Oude HHNK-lead moet via trigram-similarity gevonden worden, "
        "ook al staat hij niet in de top-25 nieuwste."
    )


async def test_collect_candidates_dedups_overlap(db_session, sample_initiatief):
    """Een lead die zowel in de recency-top als in de similarity-top zit,
    mag maar één keer voorkomen in de output."""
    overlap = Lead(
        id=uuid.uuid4(),
        title="Gemeente Utrecht",
        organization="Gemeente Utrecht",
        initiatief_id=sample_initiatief.id,
        stage="lead",
    )
    db_session.add(overlap)
    await db_session.flush()

    ingest = MattermostIngestService(db_session)
    rows = await ingest._collect_lead_candidates_for_llm(
        sample_initiatief.id,
        "Gemeente Utrecht heeft interesse",
    )

    assert [r.id for r in rows].count(overlap.id) == 1


# ---------------------------------------------------------------------------
# Bot-reply copy
# ---------------------------------------------------------------------------


def _stub_mm_service():
    """Maak een stub die zich gedraagt als MattermostService voor de
    suggestion-reply: enabled, reply_to_post returnt een post-id, reactions
    no-op, close no-op. We capturen de calls voor assertions."""
    stub = AsyncMock()
    stub.is_enabled = AsyncMock(return_value=True)
    stub.reply_to_post = AsyncMock(return_value={"id": "thread-post-id"})
    stub.add_reaction = AsyncMock(return_value=True)
    stub.close = AsyncMock(return_value=None)
    return stub


async def test_post_suggestion_reply_new_lead_copy(
    db_session, sample_initiatief, sample_channel
):
    """Zonder match: copy zegt 'Nieuwe lead', geen :link:-emoji en geen
    referentie naar 'bestaande lead'."""
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="Gemeente X",
        proposed_description="Wil iets met regelhulp",
        raw_text="origineel bericht",
        confidence=0.82,
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    stub = _stub_mm_service()
    with patch(
        "bouwmeester.services.mattermost_service.MattermostService",
        return_value=stub,
    ):
        ingest = MattermostIngestService(db_session)
        await ingest._post_suggestion_reply(
            channel_id=sample_channel.channel_id,
            root_post_id="root-post-id",
            suggested=suggested,
            initiatief=sample_initiatief,
            matched_lead=None,
        )

    stub.reply_to_post.assert_awaited_once()
    call = stub.reply_to_post.await_args
    posted_text = call.args[2]
    attachment = call.kwargs["props"]["attachments"][0]

    assert "Nieuwe lead voor" in posted_text
    assert "Regelrecht" in posted_text
    assert "Gemeente X" in posted_text
    assert "82%" in posted_text
    assert ":link:" not in posted_text
    assert "bestaande lead" not in posted_text.lower()
    assert attachment["title"] == "Gemeente X"
    assert attachment["footer"] == "Bouwmeester · suggestie vanuit Mattermost"

    emojis = [c.args[1] for c in stub.add_reaction.await_args_list]
    assert emojis == ["white_check_mark", "x"]


async def test_post_suggestion_reply_existing_lead_copy(
    db_session, sample_initiatief, sample_channel
):
    """Met match: copy noemt bestaande lead + stage-label, :link: staat
    boven :white_check_mark: en is aanbevolen."""
    suggested = SuggestedLead(
        source_post_id=_id(),
        source_channel_id=sample_channel.channel_id,
        initiatief_id=sample_initiatief.id,
        proposed_title="HHNK",
        proposed_description=None,
        raw_text="origineel bericht",
        confidence=0.95,
        status="pending",
    )
    db_session.add(suggested)
    await db_session.flush()
    await db_session.refresh(suggested)

    stub = _stub_mm_service()
    with patch(
        "bouwmeester.services.mattermost_service.MattermostService",
        return_value=stub,
    ):
        ingest = MattermostIngestService(db_session)
        await ingest._post_suggestion_reply(
            channel_id=sample_channel.channel_id,
            root_post_id="root-post-id",
            suggested=suggested,
            initiatief=sample_initiatief,
            matched_lead={
                "title": "HHNK (Hoogheemraadschap Hollands Noorderkwartier)",
                "stage": "verkennen",
                "stage_label": "Verkennen",
            },
        )

    stub.reply_to_post.assert_awaited_once()
    call = stub.reply_to_post.await_args
    posted_text = call.args[2]
    attachment = call.kwargs["props"]["attachments"][0]

    assert "bestaande lead" in posted_text.lower()
    assert "HHNK (Hoogheemraadschap Hollands Noorderkwartier)" in posted_text
    assert "Verkennen" in posted_text  # stage-label, niet de raw key
    assert "verkennen" not in posted_text.replace("Verkennen", "")  # geen raw key
    assert "95%" in posted_text
    assert "_(aanbevolen)_" in posted_text
    # :link: moet vóór :white_check_mark: staan in de instructie
    assert posted_text.index(":link:") < posted_text.index(":white_check_mark:")
    assert attachment["title"] == "HHNK (Hoogheemraadschap Hollands Noorderkwartier)"
    assert attachment["footer"] == "Bouwmeester · bestaande lead herkend"
    assert "gemeld als nieuwe lead" not in attachment["text"].lower()

    emojis = [c.args[1] for c in stub.add_reaction.await_args_list]
    assert emojis == ["link", "white_check_mark", "x"]


async def test_ingest_propagates_matched_lead_to_reply(
    db_session, sample_initiatief, sample_channel
):
    """End-to-end: als de LLM een bestaande lead-id teruggeeft die in de
    candidate-rows staat, ontvangt _post_suggestion_reply een matched_lead
    dict met titel + stage. Vangt regressies in de extractie-loop in
    _create_suggested_lead."""
    existing = Lead(
        id=uuid.uuid4(),
        title="HHNK (Hoogheemraadschap Hollands Noorderkwartier)",
        organization="HHNK",
        initiatief_id=sample_initiatief.id,
        stage="verkennen",
    )
    db_session.add(existing)
    await db_session.flush()

    llm_match = AsyncMock(
        return_value=LeadCandidateClassification(
            is_lead=True,
            confidence=0.95,
            proposed_title="HHNK",
            proposed_description="Vraag van HHNK",
            match_existing_lead_id=str(existing.id),
            reasoning="naam matcht expliciet",
        )
    )
    fake_llm = AsyncMock()
    fake_llm.classify_mattermost_lead_candidate = llm_match

    reply_mock = AsyncMock(return_value=None)
    with (
        patch(
            "bouwmeester.services.llm.factory.get_llm_service_for",
            new=AsyncMock(return_value=fake_llm),
        ),
        patch.object(MattermostIngestService, "_post_suggestion_reply", new=reply_mock),
    ):
        ingest = MattermostIngestService(db_session)
        await ingest.ingest_post(
            {
                "id": _id(),
                "channel_id": sample_channel.channel_id,
                "user_id": _id(),
                "create_at": 1_700_000_000_000,
                "message": "HHNK heeft een vervolgvraag.",
            }
        )

    reply_mock.assert_awaited_once()
    matched = reply_mock.await_args.kwargs["matched_lead"]
    assert matched is not None
    assert matched["title"] == "HHNK (Hoogheemraadschap Hollands Noorderkwartier)"
    assert matched["stage"] == "verkennen"
    # Label komt uit lead_column.name (per-initiatief), niet uit een
    # hardcoded backend-map.
    assert matched["stage_label"] == "Verkennen"


async def test_reaction_without_linked_account_gets_a_direct_message(
    db_session, sample_initiatief
):
    """A reaction has no answer of its own: silence looked like it had worked."""
    service = "bouwmeester.services.mattermost_service.MattermostService"
    with (
        patch(f"{service}.is_enabled", new=AsyncMock(return_value=True)),
        patch(f"{service}.dm_channel", new=AsyncMock(return_value="dm")),
        patch(f"{service}.send_channel_message", new=AsyncMock()) as send,
    ):
        await MattermostSlashService(db_session).handle_action(
            _id(), "create_lead_from_suggestion", {}
        )
    channel, text = send.await_args.args
    assert channel == "dm"
    assert "nog niet gekoppeld" in text
