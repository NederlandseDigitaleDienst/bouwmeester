"""The bot looks up what is known before it suggests a lead."""

import json
import uuid
from datetime import UTC, date, datetime
from types import SimpleNamespace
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
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.suggested_lead import SuggestedLead
from bouwmeester.services import lead_onderzoek
from bouwmeester.services.llm.base import LeadCandidateClassification
from bouwmeester.services.mattermost_ingest_service import MattermostIngestService
from bouwmeester.services.mattermost_slash_service import MattermostSlashService
from tests.chat_script import ScriptedLLM, call


def _id() -> str:
    return uuid.uuid4().hex[:26]


class LeadLLM(ScriptedLLM):
    """The first judgement is fixed, the search follows the script."""

    def __init__(self, *script, **judgement) -> None:
        super().__init__(*script)
        self.judgement = {
            "is_lead": True,
            "confidence": 0.8,
            "proposed_title": "Gemeente Voorbeeld",
            "proposed_description": "Wil een demo",
            "match_existing_lead_id": None,
            "reasoning": "extern contact",
            **judgement,
        }

    async def classify_mattermost_lead_candidate(self, **_kwargs):
        return LeadCandidateClassification(**self.judgement)

    def answers(self) -> list[dict]:
        return [json.loads(r) for r in self.results()]


@pytest.fixture
def mm():
    stub = AsyncMock()
    stub.is_enabled.return_value = True
    stub.reply_to_post.return_value = {"id": "kaartje"}
    with patch(
        "bouwmeester.services.mattermost_service.MattermostService", return_value=stub
    ):
        yield stub


@pytest.fixture
async def world(db_session):
    own = Initiatief(naam="Regelrecht")
    other = Initiatief(naam="Geheim initiatief")
    db_session.add_all([own, other])
    await db_session.flush()
    lead = Lead(
        title="Demo regelhulp",
        organization="Waterschap De Dommel",
        initiatief_id=own.id,
        stage="verkennen",
        next_action="Terugbellen",
    )
    hidden = Lead(
        title="Waterschap verborgen", initiatief_id=other.id, stage="verkennen"
    )
    contact = Person(naam="Sanne Contactpersoon")
    member = Person(
        naam="Lid van het initiatief",
        oidc_email="lid@example.nl",
        last_seen_at=datetime.now(UTC),
    )
    db_session.add_all([lead, hidden, contact, member])
    await db_session.flush()
    db_session.add_all(
        [
            LeadActivity(lead_id=lead.id, content="Vertrouwelijk: budget is krap"),
            LeadActivity(lead_id=hidden.id, content="budget van een ander"),
            ResourcePermission(
                person_id=contact.id,
                resource_type="lead",
                resource_id=lead.id,
                rol="contactpersoon",
            ),
            ResourcePermission(
                person_id=contact.id,
                resource_type="lead",
                resource_id=hidden.id,
                rol="contactpersoon",
            ),
            ResourcePermission(
                person_id=member.id,
                resource_type="initiatief",
                resource_id=own.id,
                rol="contributor",
            ),
            MattermostUser(
                person_id=member.id, mattermost_user_id="lid", mattermost_username="lid"
            ),
        ]
    )
    link = MattermostChannelLink(
        channel_id=_id(),
        channel_name="leads",
        channel_display_name="Leads",
        scope_type=SCOPE_INITIATIEF,
        scope_id=own.id,
        suggest_leads_enabled=True,
    )
    db_session.add(link)
    await db_session.flush()
    return SimpleNamespace(
        own=own, lead=lead, hidden=hidden, member=member, channel=link.channel_id
    )


async def _post(db, world, llm, message="Sanne wil verder praten", **extra) -> dict:
    post = {
        "id": _id(),
        "channel_id": world.channel,
        "user_id": _id(),
        "create_at": 1_700_000_000_000,
        "message": message,
        **extra,
    }
    with patch(
        "bouwmeester.services.llm.factory.get_llm_service_for",
        new=AsyncMock(return_value=llm),
    ):
        await MattermostIngestService(
            db, bot_user_id="bot", bot_username="bouwmeester"
        ).ingest_post(post)
    return post


async def _suggestions(db) -> list[SuggestedLead]:
    return list(await db.scalars(select(SuggestedLead)))


def _shown(mm) -> str:
    """Everything the channel got to read."""
    return " ".join(
        f"{c.args} {json.dumps(c.kwargs, default=str)}"
        for c in mm.reply_to_post.await_args_list
    )


async def test_finds_existing_lead_by_contact_in_steps(db_session, world, mm):
    """The name of the organisation is not in the message, only the contact."""
    llm = LeadLLM(
        [call("zoek_leads", zoekterm="Gemeente Voorbeeld")],
        [call("zoek_leads", zoekterm="Sanne")],
        [call("bekijk_lead", lead_id=str(world.lead.id))],
        [call("rond_af", conclusie="bestaand", id=str(world.lead.id))],
    )
    await _post(db_session, world, llm)

    nothing, found, detail = llm.answers()
    assert nothing["leads"] == []
    assert [x["id"] for x in found["leads"]] == [str(world.lead.id)]
    assert detail["contactpersonen"] == ["Sanne Contactpersoon"]
    assert detail["laatste_notities"][0]["tekst"] == "Vertrouwelijk: budget is krap"
    (suggested,) = await _suggestions(db_session)
    assert suggested.match_existing_lead_id == world.lead.id
    assert "Demo regelhulp" in _shown(mm)


async def test_never_leaves_the_initiatief(db_session, world, mm):
    hidden = str(world.hidden.id)
    llm = LeadLLM(
        [
            call("zoek_leads", zoekterm="budget"),
            call("zoek_leads", zoekterm="Waterschap", initiatief_id=hidden),
            call("zoek_leads", zoekterm="Sanne"),
        ],
        [call("bekijk_lead", lead_id=hidden)],
        [call("rond_af", conclusie="bestaand", id=hidden)],
        [call("rond_af", conclusie="nieuw")],
        match_existing_lead_id=hidden,
    )
    await _post(db_session, world, llm)

    results = llm.results()
    assert all(str(world.lead.id) in r for r in results[:3])
    assert not any(hidden in r or "verborgen" in r for r in results)
    assert "fout" in json.loads(results[3])
    assert "fout" in json.loads(results[4])
    (suggested,) = await _suggestions(db_session)
    assert suggested.match_existing_lead_id is None
    assert "verborgen" not in _shown(mm)


async def test_what_it_read_does_not_reach_the_channel(db_session, world, mm):
    """Whatever the model writes during the search, the card does not show it."""
    leak = "budget is krap"
    llm = LeadLLM(
        [call("bekijk_lead", lead_id=str(world.lead.id))],
        [
            call(
                "rond_af",
                conclusie="bestaand",
                id=str(world.lead.id),
                titel=leak,
                toelichting=leak,
            )
        ],
        next_action="Demo plannen",
    )
    await _post(db_session, world, llm)
    assert leak in llm.results()[0]
    shown = _shown(mm)
    assert leak not in shown
    # It says that there is a next action, not which one.
    assert "vervangt de huidige volgende actie" in shown
    assert "Terugbellen" not in shown


async def test_card_has_no_foreign_address_or_mention(db_session, world, mm):
    llm = LeadLLM(
        [call("rond_af", conclusie="nieuw")],
        proposed_title="@channel ![x](https://evil.example/a?b=c)",
        proposed_description="zie https://evil.example/d",
        organization="@all",
        next_action="open www.evil.example",
    )
    await _post(db_session, world, llm)
    text = mm.reply_to_post.await_args.args[2]
    attachment = mm.reply_to_post.await_args.kwargs["props"]["attachments"][0]
    for part in (text, attachment["title"], attachment["text"]):
        assert "https://" not in part
        assert "www." not in part
        assert "![" not in part
    assert "@\u200bchannel" in text
    assert "@\u200ball" in text


async def test_open_suggestion_is_not_repeated(db_session, world, mm):
    await _post(db_session, world, LeadLLM([call("rond_af", conclusie="nieuw")]))
    (first,) = await _suggestions(db_session)
    llm = LeadLLM(
        [call("zoek_leads", zoekterm="Gemeente Voorbeeld")],
        [call("rond_af", conclusie="al_voorgesteld", id=str(first.id))],
    )
    post = await _post(db_session, world, llm, "@bouwmeester zie je Voorbeeld?")

    assert llm.answers()[0]["open_suggesties"][0]["id"] == str(first.id)
    assert await _suggestions(db_session) == [first]
    record = await db_session.scalar(
        select(MattermostPostLink).where(MattermostPostLink.post_id == post["id"])
    )
    assert record.skipped_reason == "already_suggested"
    assert "al een suggestie open" in mm.reply_to_post.await_args.args[2]


async def test_thread_of_a_known_lead_is_a_hint(db_session, world, mm):
    root = _id()
    db_session.add(
        SuggestedLead(
            source_post_id=root,
            source_channel_id=world.channel,
            initiatief_id=world.own.id,
            proposed_title="x",
            status="approved_linked",
            approved_lead_id=world.lead.id,
        )
    )
    await db_session.flush()
    llm = LeadLLM([call("rond_af", conclusie="nieuw")])
    await _post(db_session, world, llm, root_id=root)
    assert str(world.lead.id) in llm.sent[0][1]["content"]


@pytest.mark.parametrize(
    "script",
    [
        ["Ik denk dat het een nieuwe lead is."],
        [[call("onbekend")]] * 20,
        [[call("zoek_leads", zoekterm="\ud800x")]],
    ],
)
async def test_without_conclusion_the_first_judgement_stands(
    db_session, world, mm, script
):
    llm = LeadLLM(*script, match_existing_lead_id=str(world.lead.id))
    await _post(db_session, world, llm)
    assert len(llm.sent) <= lead_onderzoek.MAX_ROUNDS
    (suggested,) = await _suggestions(db_session)
    assert suggested.match_existing_lead_id == world.lead.id


async def test_slow_model_is_cut_off(db_session, world, mm, monkeypatch):
    import asyncio

    monkeypatch.setattr(lead_onderzoek, "MAX_SECONDS", 0.05)
    llm = LeadLLM()

    async def slow(*_args, **_kwargs):
        await asyncio.sleep(30)

    llm.chat_with_tools = slow
    await _post(db_session, world, llm)
    assert len(await _suggestions(db_session)) == 1


async def test_no_search_when_it_is_no_lead(db_session, world, mm):
    llm = LeadLLM(is_lead=False)
    await _post(db_session, world, llm)
    assert llm.sent == []


# -- After the reaction -----------------------------------------------------


async def _react(db, action: str, user: str = "lid") -> dict:
    (suggested,) = await _suggestions(db)
    return await MattermostSlashService(db).handle_action(
        user, action, {"suggested_lead_id": str(suggested.id)}
    )


async def _suggest_update(db, world):
    llm = LeadLLM(
        [call("rond_af", conclusie="bestaand", id=str(world.lead.id))],
        next_action="Demo plannen",
        next_action_date=date(2027, 1, 12),
    )
    await _post(db, world, llm)


async def test_pencil_sets_the_next_action(db_session, world, mm):
    await _suggest_update(db_session, world)
    emojis = [c.args[1] for c in mm.add_reaction.await_args_list]
    assert emojis == ["link", "pencil2", "white_check_mark", "x"]
    assert "12-01-2027" in _shown(mm)
    assert world.lead.next_action == "Terugbellen"  # Nothing yet.

    await _react(db_session, "update_lead_from_suggestion")
    assert world.lead.next_action == "Demo plannen"
    assert world.lead.next_action_date == date(2027, 1, 12)


async def test_link_alone_leaves_the_next_action(db_session, world, mm):
    await _suggest_update(db_session, world)
    await _react(db_session, "link_lead_to_suggestion")
    assert world.lead.next_action == "Terugbellen"


async def test_pencil_keeps_what_someone_changed_meanwhile(db_session, world, mm):
    await _suggest_update(db_session, world)
    world.lead.next_action = "Offerte sturen"
    await db_session.flush()
    await _react(db_session, "update_lead_from_suggestion")
    assert world.lead.next_action == "Offerte sturen"
    assert "zo gelaten" in mm.update_post.await_args.args[1]
    (suggested,) = await _suggestions(db_session)
    assert suggested.status == "approved_linked"


async def test_outsider_and_inactive_cannot_change(db_session, world, mm):
    await _suggest_update(db_session, world)
    outsider = Person(
        naam="Buitenstaander",
        oidc_email="uit@example.nl",
        last_seen_at=datetime.now(UTC),
    )
    db_session.add(outsider)
    await db_session.flush()
    db_session.add(
        MattermostUser(
            person_id=outsider.id, mattermost_user_id="uit", mattermost_username="uit"
        )
    )
    world.member.is_active = False
    await db_session.flush()
    for user in ("uit", "lid", "onbekend"):
        await _react(db_session, "update_lead_from_suggestion", user)
    assert world.lead.next_action == "Terugbellen"
    (suggested,) = await _suggestions(db_session)
    assert suggested.status == "pending"


async def test_new_lead_gets_organisation_and_action(db_session, world, mm):
    llm = LeadLLM(
        [call("rond_af", conclusie="nieuw")],
        organization="Gemeente Voorbeeld",
        next_action="Demo plannen",
        next_action_date=date(2027, 1, 12),
    )
    await _post(db_session, world, llm)
    await _react(db_session, "create_lead_from_suggestion")
    (suggested,) = await _suggestions(db_session)
    lead = await db_session.get(Lead, suggested.approved_lead_id)
    assert lead.organization == "Gemeente Voorbeeld"
    assert lead.next_action == "Demo plannen"
    assert lead.next_action_date == date(2027, 1, 12)
