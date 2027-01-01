"""Updates for leads out of a stand-up channel: one question, to the writer."""

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_INITIATIEF,
    MattermostChannelLink,
)
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.standup_voorstel import StandupVoorstel
from bouwmeester.services.llm.base import BaseLLMService, LeadCandidateClassification
from bouwmeester.services.mattermost_ingest_service import MattermostIngestService
from bouwmeester.services.mattermost_websocket_service import (
    MattermostWebsocketService,
)
from bouwmeester.services.standup_service import is_van_een_bot, namen_in_de_kop
from tests.factories import make_person
from tests.test_mattermost_assistent import DM, FakeMattermost

BOT, WRITER, OTHER = ("bot".ljust(26, "0"), "anne".ljust(26, "0"), "bo".ljust(26, "0"))


class StandupLLM:
    """Real parsing and prompt, scripted answer."""

    extract_standup_updates = BaseLLMService.extract_standup_updates
    _parse_json = BaseLLMService._parse_json

    def __init__(self):
        self.updates: list[dict] = []
        self.prompts: list[str] = []
        self.down = False
        self.classified = 0

    async def _complete(self, prompt, max_tokens):
        if self.down:
            raise RuntimeError("weg")
        self.prompts.append(prompt)
        # The test names a lead by its title; the model by its number.
        out = []
        for u in self.updates:
            lines = [x for x in prompt.splitlines() if f'"{u["lead"]}"' in x]
            number = int(lines[0].split(".")[0]) if lines else u["lead"]
            out.append({**u, "lead": number})
        return json.dumps({"updates": out})

    async def classify_mattermost_lead_candidate(self, **_):
        self.classified += 1
        return LeadCandidateClassification(
            is_lead=False,
            confidence=0,
            proposed_title="",
            proposed_description="",
            match_existing_lead_id=None,
            reasoning="",
        )


@pytest.fixture
async def world(db_session, monkeypatch):
    FakeMattermost.posts, FakeMattermost.reactions = {}, []
    llm = StandupLLM()

    class Session:
        async def __aenter__(self):
            return db_session

        async def __aexit__(self, *_):
            pass

    async def _llm(sensitivity, _db):
        assert sensitivity.value == "confidential"
        return llm

    monkeypatch.setattr(
        "bouwmeester.services.mattermost_service.MattermostService", FakeMattermost
    )
    monkeypatch.setattr(
        "bouwmeester.services.mattermost_websocket_service.async_session", Session
    )
    monkeypatch.setattr("bouwmeester.services.llm.factory.get_llm_service_for", _llm)

    own, secret = Initiatief(naam="Regelrecht"), Initiatief(naam="Geheim")
    db_session.add_all([own, secret])
    await db_session.flush()
    waternet = Lead(
        title="Demo Waternet",
        initiatief_id=own.id,
        stage="verkennen",
        next_action="Terugbellen",
    )
    utrecht = Lead(title="Pilot Utrecht", initiatief_id=own.id, stage="verkennen")
    hidden = Lead(title="Lead van een ander", initiatief_id=secret.id, stage="inbox")
    db_session.add_all([waternet, utrecht, hidden])
    people = {}
    for account, name in ((WRITER, "anne"), (OTHER, "bo")):
        person = await make_person(db_session, name)
        person.oidc_email = f"{uuid.uuid4().hex}@example.nl"
        person.last_seen_at = datetime.now(UTC)
        db_session.add(
            MattermostUser(
                person_id=person.id,
                mattermost_user_id=account,
                mattermost_username=name,
            )
        )
        people[name] = person
    await db_session.flush()
    for person in people.values():
        db_session.add(
            ResourcePermission(
                person_id=person.id,
                resource_type="initiatief",
                resource_id=own.id,
                rol="contributor",
            )
        )
    link = MattermostChannelLink(
        channel_id=uuid.uuid4().hex[:26],
        channel_name="stand-up",
        channel_display_name="Stand-up",
        scope_type=SCOPE_INITIATIEF,
        scope_id=own.id,
        standup_enabled=True,
    )
    db_session.add(link)
    await db_session.flush()

    async def post(message="Waternet gebeld", user=WRITER, **extra):
        data = {
            "id": uuid.uuid4().hex[:26],
            "channel_id": link.channel_id,
            "user_id": user,
            "message": message,
            "create_at": 1798786800000,
            **extra,
        }
        await MattermostIngestService(
            db_session, bot_user_id=BOT, bot_username="bouwmeester"
        ).ingest_post(data, channel_type="O")
        return await db_session.scalar(
            select(MattermostPostLink.skipped_reason).where(
                MattermostPostLink.post_id == data["id"]
            )
        )

    async def react(emoji, user=WRITER, post_id=None):
        ws = MattermostWebsocketService()
        ws._bot_user_id = BOT
        await ws._dispatch_reaction_added(
            {
                "data": {
                    "reaction": {
                        "user_id": user,
                        "post_id": post_id or list(FakeMattermost.posts)[-1],
                        "emoji_name": emoji,
                    }
                }
            }
        )

    async def notes(lead):
        return list(
            await db_session.scalars(
                select(LeadActivity).where(LeadActivity.lead_id == lead.id)
            )
        )

    return SimpleNamespace(
        db=db_session,
        llm=llm,
        link=link,
        own=own,
        waternet=waternet,
        utrecht=utrecht,
        hidden=hidden,
        people=people,
        post=post,
        react=react,
        notes=notes,
    )


TWO = [
    {
        "lead": "Demo Waternet",
        "update": "Waternet wil een demo.",
        "next_action": "Demo plannen",
        "next_action_date": "2027-01-08",
    },
    {"lead": "Pilot Utrecht", "update": "Utrecht is akkoord."},
]


async def test_one_direct_message_for_several_leads_and_one_click(world):
    world.llm.updates = TWO
    assert await world.post() == "standup_voorstel"

    [(channel, text)] = FakeMattermost.posts.values()
    assert channel == DM
    assert "Demo Waternet" in text and "Pilot Utrecht" in text
    assert "Demo plannen (voor 08-01-2027)" in text and "Terugbellen" in text
    assert [e for _, e in FakeMattermost.reactions] == [
        "white_check_mark",
        "one",
        "two",
        "x",
    ]
    # Nothing is recorded before the click.
    assert not await world.notes(world.waternet)
    assert world.waternet.next_action == "Terugbellen"

    await world.react("white_check_mark")
    [note] = await world.notes(world.waternet)
    assert note.content == "Waternet wil een demo."
    assert note.author_id == world.people["anne"].id
    assert world.waternet.next_action == "Demo plannen"
    assert world.waternet.next_action_date == date(2027, 1, 8)
    assert len(await world.notes(world.utrecht)) == 1
    assert "Reageer met" not in FakeMattermost.texts()[0]

    await world.react("white_check_mark")
    assert len(await world.notes(world.waternet)) == 1


async def test_a_number_records_one_lead_and_a_cross_leaves_the_rest(world):
    world.llm.updates = TWO
    await world.post()
    await world.react("two")
    assert await world.notes(world.utrecht) and not await world.notes(world.waternet)
    await world.react("x")
    assert not await world.notes(world.waternet)
    assert "Niet vastgelegd" in FakeMattermost.texts()[0]


STANDUP = """**Robin Voorbeeld** submitted an update for Ochtendronde.

**Done:**
* [Waternet](https://voorbeeld.example/a) gebeld
**Doing:**
* morgen vrij
**Blockers:**
-"""


async def _submit(world):
    """As a stand-up plugin does it: under the account of the person."""
    post = {"id": uuid.uuid4().hex[:26], "props": {"from_plugin": "true"}}
    assert await world.post(STANDUP, **post) == "standup_voorstel"
    return post


async def _edit(world, post, at):
    await MattermostIngestService(
        world.db, bot_user_id=BOT, bot_username="bouwmeester"
    ).ingest_edit(
        {
            **post,
            "channel_id": world.link.channel_id,
            "user_id": WRITER,
            "message": STANDUP + " aangepast",
            "edit_at": at,
        }
    )


async def test_a_summary_of_the_standup_bot_is_skipped(world):
    summary = "Summary for Ochtendronde:\n**Number of responses:** 1\n@anne, @bo"
    bot = {"user": "standupbot".ljust(26, "0"), "props": {"from_bot": "true"}}
    assert await world.post(summary, **bot) == "standup_no_writer"
    assert not world.llm.prompts and not FakeMattermost.posts


async def test_an_edit_changes_the_open_message_in_place(world):
    world.llm.updates = TWO[:1]
    post = await _submit(world)
    world.llm.updates = [{**TWO[0], "update": "Waternet wil twee demo's."}, TWO[1]]
    await _edit(world, post, 1)
    [text] = FakeMattermost.texts()
    assert "twee demo's" in text and "Pilot Utrecht" in text
    assert [e for _, e in FakeMattermost.reactions][-2:] == ["one", "two"]
    await world.react("white_check_mark")
    [note] = await world.notes(world.waternet)
    assert note.content == "Waternet wil twee demo's."


async def test_an_edit_does_not_ask_again_what_was_answered(world):
    world.llm.updates = TWO[:1]
    post = await _submit(world)
    await world.react("white_check_mark")
    await _edit(world, post, 1)
    assert len(FakeMattermost.posts) == 1
    # A lead that was added later is asked in a new message, alone.
    world.llm.updates = TWO
    await _edit(world, post, 2)
    assert len(FakeMattermost.posts) == 2
    assert "Demo Waternet" not in FakeMattermost.texts()[1]
    await world.react("white_check_mark")
    assert len(await world.notes(world.waternet)) == 1
    assert len(await world.notes(world.utrecht)) == 1


async def test_an_edit_that_takes_the_lead_out_closes_the_question(world):
    world.llm.updates = TWO[:1]
    post = await _submit(world)
    world.llm.updates = []
    await _edit(world, post, 1)
    assert "niets meer in" in FakeMattermost.texts()[0]
    await world.react("white_check_mark")
    assert not await world.notes(world.waternet)


async def test_only_the_writer_can_confirm(world):
    world.llm.updates = TWO
    await world.post()
    await world.react("white_check_mark", user=OTHER)
    assert not await world.notes(world.waternet)
    await world.react("white_check_mark")
    assert await world.notes(world.waternet)


async def test_rights_are_checked_again_at_the_click(world):
    world.llm.updates = TWO
    await world.post()
    world.waternet.initiatief_id = world.hidden.initiatief_id
    await world.db.flush()
    await world.react("white_check_mark")
    assert not await world.notes(world.waternet)
    assert await world.notes(world.utrecht)
    assert "geen toegang meer" in FakeMattermost.texts()[0]


async def test_a_next_action_someone_else_changed_stays(world):
    world.llm.updates = TWO
    await world.post()
    world.waternet.next_action = "Offerte sturen"
    await world.db.flush()
    await world.react("white_check_mark")
    assert world.waternet.next_action == "Offerte sturen"
    assert await world.notes(world.waternet)


async def test_an_old_proposal_does_nothing(world):
    world.llm.updates = TWO
    await world.post()
    row = await world.db.scalar(select(StandupVoorstel))
    row.created_at = datetime.now(UTC) - timedelta(days=8)
    await world.db.flush()
    await world.react("white_check_mark")
    assert not await world.notes(world.waternet)
    assert "verlopen" in FakeMattermost.texts()[0]


async def test_leads_of_another_initiatief_never_reach_the_model(world):
    world.llm.updates = [{"lead": 99, "update": "Verzonnen"}]
    assert await world.post("Lead van een ander gesproken") == "no_lead"
    assert "Lead van een ander" not in world.llm.prompts[0].split("BERICHT")[0]
    assert not FakeMattermost.posts


async def test_nothing_found_is_silent_and_suggesting_leads_is_separate(world):
    assert await world.post("Morgen vrij") == "no_lead"
    assert world.llm.classified == 0
    world.link.suggest_leads_enabled = True
    await world.post("Morgen vrij")
    assert world.llm.classified == 1
    world.llm.updates = TWO
    await world.post()
    assert world.llm.classified == 1
    assert len(FakeMattermost.posts) == 1


async def test_without_the_switch_nothing_is_read(world):
    world.link.standup_enabled = False
    await world.post()
    assert not world.llm.prompts and not FakeMattermost.posts


async def test_an_unknown_writer_hears_once_why(world):
    stranger = "onbekend".ljust(26, "0")
    assert await world.post(user=stranger) == "standup_not_linked"
    assert await world.post(user=stranger) == "standup_not_linked"
    assert len(FakeMattermost.posts) == 1
    assert "Koppel je account" in FakeMattermost.texts()[0]
    assert not world.llm.prompts


async def test_a_writer_outside_the_initiatief_gets_nothing(world):
    world.link.scope_id = world.hidden.initiatief_id
    await world.db.flush()
    assert await world.post() == "standup_no_access"
    assert not world.llm.prompts and not FakeMattermost.posts


async def test_waits_while_the_model_is_away(world):
    world.llm.down = True
    assert await world.post() == "llm_unavailable"
    assert not FakeMattermost.posts


async def test_an_answer_posted_by_a_bot_goes_to_who_it_names(world):
    world.llm.updates = TWO
    bot = {"user": "griffier".ljust(26, "0")}
    relayed = {"from_bot": "true", "attachments": [{"text": "Met @bo gebeld"}]}
    assert await world.post("Stand-up van @anne", props=relayed, **bot) == (
        "standup_voorstel"
    )
    assert "Met @bo gebeld" in world.llm.prompts[0]
    row = await world.db.scalar(select(StandupVoorstel))
    assert row.person_id == world.people["anne"].id

    question = {"from_bot": "true"}
    assert await world.post("Goedemorgen @channel", props=question, **bot) == (
        "standup_no_writer"
    )
    assert await world.post("@anne en @bo schreven", props=question, **bot) == (
        "standup_no_writer"
    )
    assert len(world.llm.prompts) == 1


def test_names_come_from_the_heading_only():
    post = {"message": "@Anne:\nmet @bo gebeld", "props": {"from_webhook": "true"}}
    assert is_van_een_bot(post) and not is_van_een_bot({"message": "@anne"})
    assert namen_in_de_kop(post) == {"anne"}


async def test_text_of_a_message_fetches_and_calls_nobody(world):
    world.llm.updates = [
        {"lead": "Demo Waternet", "update": "@channel ![x](https://evil.example/a)"}
    ]
    await world.post()
    [text] = FakeMattermost.texts()
    assert "https://evil" not in text and "@\u200bchannel" in text
    assert f"/leads?lead={world.waternet.id})" in text


async def test_only_a_channel_of_an_initiatief_can_be_a_standup(world, client):
    url = f"/api/mattermost-channels/{world.link.id}"
    assert (await client.patch(url, json={"standup_enabled": False})).status_code == 200
    assert world.link.standup_enabled is False
    world.link.scope_type, world.link.scope_id = "lead", world.waternet.id
    await world.db.flush()
    assert (await client.patch(url, json={"standup_enabled": True})).status_code == 400
