"""A screenshot or a mail in a Mattermost channel, from the post to the lead."""

import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from openai import APIConnectionError, BadRequestError
from sqlalchemy import select

from bouwmeester.models.activity import Activity
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_attachment import LeadAttachment
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
    MattermostChannelLink,
)
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.models.suggested_lead import SuggestedLead
from bouwmeester.services.document_extract import extract_text_from_bytes
from bouwmeester.services.llm.base import LeadCandidateClassification
from bouwmeester.services.mattermost_ingest_service import MattermostIngestService
from bouwmeester.services.mattermost_slash_service import MattermostSlashService

PNG = b"\x89PNG\r\n\x1a\n rest"
MAIL = "Van: Kim Proef\nPast Regelrecht bij de bijstand?"
REQUEST = httpx.Request("POST", "http://vlam")
BOT_ID = "botuserid0000000000000000a"


def _id() -> str:
    return uuid.uuid4().hex[:26]


class FakeMattermost:
    """One service for reading, answering and approving."""

    posts: dict[str, dict] = {}
    files: dict[str, tuple[dict, bytes]] = {}
    replies: list[str] = []
    updates: list[str] = []
    deleted: list[str] = []

    def __init__(self, session):
        pass

    async def is_enabled(self):
        return True

    async def get_file_info(self, file_id):
        return self.files[file_id][0]

    async def download_file(self, file_id, *, max_bytes):
        return self.files[file_id][1]

    async def get_post(self, post_id):
        return self.posts.get(post_id)

    async def get_post_thread(self, post_id):
        return list(self.posts.values())

    async def get_username(self, user_id):
        return "collega"

    async def reply_to_post(self, channel_id, root_id, message, *, props=None):
        self.replies.append(message)
        return {"id": _id()}

    async def add_reaction(self, post_id, emoji):
        return True

    async def update_post(self, post_id, text, *, props=None):
        self.updates.append(text)
        return True

    async def delete_post(self, post_id):
        self.deleted.append(post_id)
        return True

    async def get_bot_identity(self):
        return BOT_ID, "bouwmeester"

    async def close(self):
        pass


@pytest.fixture
def mm(monkeypatch, tmp_path):
    for name in ("posts", "files"):
        monkeypatch.setattr(FakeMattermost, name, {})
    for name, empty in (("replies", []), ("updates", []), ("deleted", [])):
        monkeypatch.setattr(FakeMattermost, name, empty)
    monkeypatch.setattr(
        "bouwmeester.services.mattermost_service.MattermostService", FakeMattermost
    )
    return FakeMattermost


@pytest.fixture
async def channel(db_session):
    initiatief = Initiatief(id=uuid.uuid4(), naam="Regelrecht")
    db_session.add(initiatief)
    await db_session.flush()
    link = MattermostChannelLink(
        channel_id=_id(),
        channel_name="leads",
        channel_display_name="Leads",
        scope_type=SCOPE_INITIATIEF,
        scope_id=initiatief.id,
        auto_note_enabled=False,
        suggest_leads_enabled=True,
    )
    db_session.add(link)
    await db_session.flush()
    return link


@pytest.fixture
def llm():
    fake = AsyncMock()
    fake.read_image.return_value = MAIL
    fake.classify_mattermost_lead_candidate.return_value = LeadCandidateClassification(
        is_lead=True,
        confidence=0.9,
        proposed_title="Gemeente Testdam",
        proposed_description="Vraag over de bijstand",
        match_existing_lead_id=None,
        reasoning="",
        contact_name="Kim Proef",
        contact_email="kim.proef@testdam.example",
    )
    with (
        patch(
            "bouwmeester.services.llm.factory.get_llm_service_for",
            new=AsyncMock(return_value=fake),
        ),
        patch(
            "bouwmeester.services.mattermost_ingest_service.LeadOnderzoek.run",
            new=AsyncMock(return_value=None),
        ),
    ):
        yield fake


def _post(mm, channel, message="", *, files=(), root_id="") -> dict:
    ids = []
    for name, mime, content in files:
        ids.append(_id())
        mm.files[ids[-1]] = ({"name": name, "mime_type": mime}, content)
    post = {
        "id": _id(),
        "channel_id": channel.channel_id,
        "user_id": _id(),
        "create_at": 1_790_000_000_000 + len(mm.posts),
        "message": message,
        "file_ids": ids,
        "root_id": root_id,
    }
    mm.posts[post["id"]] = post
    return post


SCREENSHOT = ("mail.png", "image/png", PNG)


async def _ingest(db_session, post):
    await MattermostIngestService(
        db_session, bot_user_id=BOT_ID, bot_username="bouwmeester"
    ).ingest_post(post)
    return await db_session.scalar(
        select(MattermostPostLink).where(MattermostPostLink.post_id == post["id"])
    )


async def test_screenshot_becomes_a_lead_with_the_file_on_it(
    db_session, mm, llm, channel, sample_person
):
    post = _post(mm, channel, files=[SCREENSHOT])
    record = await _ingest(db_session, post)
    asked = llm.classify_mattermost_lead_candidate.await_args.kwargs["message"]
    assert "[Bestand mail.png]" in asked and MAIL in asked
    assert "Kim Proef" in mm.replies[0]

    slash = MattermostSlashService(db_session)
    with (
        patch.object(
            slash.repo,
            "get_by_mattermost_user_id",
            AsyncMock(return_value=SimpleNamespace(person_id=sample_person.id)),
        ),
        patch.object(slash, "_has_initiatief_access", AsyncMock(return_value=True)),
        patch(
            "bouwmeester.services.mattermost_ingest_service.store_upload",
            new=AsyncMock(return_value=("mail.png", "x/mail.png")),
        ),
    ):
        await slash.handle_action(
            _id(),
            "create_lead_from_suggestion",
            {"suggested_lead_id": str(record.suggested_lead_id)},
        )
    suggested = await db_session.get(SuggestedLead, record.suggested_lead_id)
    lead = await db_session.get(Lead, suggested.approved_lead_id)
    assert "Kim Proef, kim.proef@testdam.example" in lead.description
    attachment = await db_session.scalar(
        select(LeadAttachment).where(LeadAttachment.lead_id == lead.id)
    )
    assert attachment.bestandsnaam == "mail.png"
    assert f"/leads?lead={lead.id}" in mm.updates[0]
    assert "Niet elk bestand" not in mm.updates[0]


async def test_question_under_a_screenshot_reads_the_screenshot(
    db_session, mm, llm, channel
):
    root = _post(mm, channel, files=[SCREENSHOT])
    question = _post(mm, channel, "@bouwmeester zie je deze?", root_id=root["id"])
    record = await _ingest(db_session, question)
    assert record.suggested_lead_id is not None
    assert MAIL in llm.classify_mattermost_lead_candidate.await_args.kwargs["message"]


async def test_vlam_away_keeps_the_screenshot_for_later(db_session, mm, llm, channel):
    llm.read_image.side_effect = APIConnectionError(request=REQUEST)
    record = await _ingest(db_session, _post(mm, channel, files=[SCREENSHOT]))
    assert record.skipped_reason == "llm_unavailable"


async def test_model_without_images_says_so_when_asked(db_session, mm, llm, channel):
    llm.read_image.side_effect = BadRequestError(
        "no images", response=httpx.Response(400, request=REQUEST), body=None
    )
    silent = await _ingest(db_session, _post(mm, channel, files=[SCREENSHOT]))
    assert silent.skipped_reason == "no_readable_file"
    assert mm.replies == []
    root = _post(mm, channel, files=[SCREENSHOT])
    await _ingest(db_session, _post(mm, channel, "@bouwmeester", root_id=root["id"]))
    llm.classify_mattermost_lead_candidate.assert_awaited_once()


async def test_lead_channel_keeps_a_file_without_text(db_session, mm, llm):
    lead = Lead(id=uuid.uuid4(), title="Testdam", stage="inbox")
    db_session.add(lead)
    await db_session.flush()
    link = MattermostChannelLink(
        channel_id=_id(),
        channel_name="testdam",
        channel_display_name="Testdam",
        scope_type=SCOPE_LEAD,
        scope_id=lead.id,
        auto_note_enabled=True,
        suggest_leads_enabled=False,
    )
    db_session.add(link)
    await db_session.flush()
    with patch(
        "bouwmeester.services.mattermost_ingest_service.store_upload",
        new=AsyncMock(return_value=("mail.png", "x/mail.png")),
    ):
        await _ingest(db_session, _post(mm, link, files=[SCREENSHOT]))
    assert await db_session.scalar(
        select(LeadAttachment.bestandsnaam).where(LeadAttachment.lead_id == lead.id)
    )
    note = await db_session.scalar(
        select(LeadActivity).where(LeadActivity.lead_id == lead.id)
    )
    assert "Bestand gedeeld" in note.content


def test_reads_the_mail_formats():
    msg = (Path(__file__).parent / "fixtures" / "vraag.msg").read_bytes()
    text = extract_text_from_bytes(msg, "application/vnd.ms-outlook")
    assert "Van: Kim Proef <kim.proef@testdam.example>" in text
    assert "Past Regelrecht bij de bijstand?" in text

    eml = (
        b"From: Kim Proef <kim@testdam.example>\r\nSubject: Vraag\r\n"
        b"MIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n"
        b"<style>p{color:red}</style><p>Past het bij\nde <b>bijstand</b>?</p>"
    )
    text = extract_text_from_bytes(eml, "message/rfc822")
    assert "Onderwerp: Vraag" in text
    assert "Past het bij de bijstand?" in text
    assert "color" not in text


NO_LEAD = LeadCandidateClassification(
    is_lead=False,
    confidence=0.1,
    proposed_title="",
    proposed_description="",
    match_existing_lead_id=None,
    reasoning="geen externe partij",
)


async def _open(db_session) -> list[SuggestedLead]:
    return list(await db_session.scalars(select(SuggestedLead)))


async def test_tag_under_a_screenshot_says_the_image_is_unread(
    db_session, mm, llm, channel
):
    """Screenshot in the first message, the tag in a reply, and a model that
    does not read images: that is not "no lead"."""
    llm.read_image.return_value = ""
    yes = llm.classify_mattermost_lead_candidate.return_value
    llm.classify_mattermost_lead_candidate.return_value = NO_LEAD
    root = _post(mm, channel, "Willen we hier iets mee?", files=[SCREENSHOT])
    await _ingest(db_session, root)
    assert mm.replies == []

    record = await _ingest(
        db_session, _post(mm, channel, "@bouwmeester", root_id=root["id"])
    )
    assert record.skipped_reason == "no_readable_file"
    assert "bestand in deze draad niet lezen" in mm.replies[0]
    assert "geen lead in" not in mm.replies[0]
    [unsure] = await _open(db_session)
    assert unsure.proposed_fields["file_posts"] == [root["id"]]

    # The text pasted under it, and the tag again: the whole thread is judged
    # anew and the old card makes way.
    llm.classify_mattermost_lead_candidate.return_value = yes
    _post(mm, channel, "Dag team, past dit bij de bijstand?", root_id=root["id"])
    await _ingest(
        db_session, _post(mm, channel, "@bouwmeester en nu?", root_id=root["id"])
    )
    asked = llm.classify_mattermost_lead_candidate.await_args.kwargs["message"]
    assert "past dit bij de bijstand" in asked
    assert [s.proposed_title for s in await _open(db_session)] == ["Gemeente Testdam"]
    assert len(mm.deleted) == 1


async def test_image_in_a_later_reply_is_read_too(db_session, mm, llm, channel):
    root = _post(mm, channel, "Kijk eens")
    reply = _post(mm, channel, files=[SCREENSHOT], root_id=root["id"])
    await _ingest(db_session, _post(mm, channel, "@bouwmeester", root_id=root["id"]))
    asked = llm.classify_mattermost_lead_candidate.await_args.kwargs["message"]
    assert MAIL in asked
    assert (await _open(db_session))[0].proposed_fields["file_posts"] == [reply["id"]]


OFFER = (
    "@bouwmeester @sam Kim Proef, jurist bij Testdam, heeft een dag per week"
    " om ons te helpen."
)


@pytest.mark.parametrize("judged", [True, False])
async def test_tagged_message_becomes_a_lead_with_one_check(
    db_session, mm, llm, channel, sample_person, judged
):
    llm.classify_mattermost_lead_candidate.return_value = NO_LEAD.model_copy(
        update={"judged": judged, "unreadable": None if judged else "afgekapt"}
    )
    post = _post(mm, channel, OFFER)
    record = await _ingest(db_session, post)
    said = mm.replies[0]
    assert ("geen externe partij" in said) is judged
    assert ("geen bruikbaar antwoord" in said) is not judged
    logged = await db_session.scalar(
        select(Activity).where(Activity.event_type == "llm.antwoord_onleesbaar")
    )
    if judged:
        assert logged is None
    else:
        assert logged.details["reden"] == "afgekapt"
        assert "Kim" not in str(logged.details)

    _post(mm, channel, "Graag in januari inplannen", root_id=post["id"])
    slash = MattermostSlashService(db_session)
    with (
        patch.object(
            slash.repo,
            "get_by_mattermost_user_id",
            AsyncMock(return_value=SimpleNamespace(person_id=sample_person.id)),
        ),
        patch.object(slash, "_has_initiatief_access", AsyncMock(return_value=True)),
    ):
        await slash.handle_action(
            _id(),
            "create_lead_from_suggestion",
            {"suggested_lead_id": str(record.suggested_lead_id)},
        )
    lead = await db_session.scalar(select(Lead))
    assert lead.title.startswith("Kim Proef, jurist bij Testdam")
    assert "een dag per week" in lead.description
    assert "Graag in januari inplannen" in lead.raw_intake_text


async def test_thanks_gets_no_card(db_session, mm, llm, channel):
    llm.classify_mattermost_lead_candidate.return_value = NO_LEAD
    record = await _ingest(db_session, _post(mm, channel, "@bouwmeester bedankt!"))
    assert record.suggested_lead_id is None
    assert await _open(db_session) == []


async def test_untagged_message_stays_silent(db_session, mm, llm, channel):
    llm.classify_mattermost_lead_candidate.return_value = NO_LEAD.model_copy(
        update={"judged": False, "unreadable": "leeg"}
    )
    record = await _ingest(db_session, _post(mm, channel, OFFER.replace("@", "")))
    assert record.skipped_reason == "llm_unreadable"
    assert mm.replies == []
