"""The bot in a channel that reads the thread and acts (``kanaal_agent``)."""

import asyncio
import io
import json
import re
import zipfile
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from openai import APIConnectionError
from sqlalchemy import select

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.mattermost_antwoord import MattermostAntwoord
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.services import mattermost_assistent as assistent
from bouwmeester.services.document_extract import extract_text_from_bytes
from bouwmeester.services.llm.base import LeadCandidateClassification
from bouwmeester.services.llm.tool_calls import (
    NoAnswerError,
    ask,
    clean,
    loads,
    read_reply,
)
from bouwmeester.services.mattermost_websocket_service import (
    MattermostWebsocketService,
)
from scripts.bot_eval.gesprekken import GESPREKKEN, MAIL, PPTX, Zeg, maak
from scripts.bot_eval.wereld import BOT, Wereld, nep_mattermost
from tests.chat_script import ScriptedLLM, call

_ID = re.compile(r'\\?"(?:lead_id|id)\\?": \\?"([0-9a-f-]{36})')


class Model(ScriptedLLM):
    """Does what the conversation says a good model does."""

    def volgens(self, zeg: Zeg) -> None:
        assert not self.script, f"nog niet gedaan: {self.script}"
        self.script = [
            turn if isinstance(turn, str) else [call(n, **args) for n, args in turn]
            for turn in zeg.script
        ]

    async def chat_with_tools(self, messages, tools, max_tokens=0):
        if self.script and isinstance(self.script[0], list):
            found = _ID.findall(json.dumps(messages))
            for c in self.script[0]:
                if found:
                    c.arguments = c.arguments.replace("LEAD", found[-1])
        return await super().chat_with_tools(messages, tools, max_tokens)

    async def classify_mattermost_lead_candidate(self, **_kwargs):
        """What is asked when a message turns out not to be for the bot."""
        return LeadCandidateClassification(
            is_lead=False,
            confidence=0.0,
            proposed_title="",
            proposed_description="",
            match_existing_lead_id=None,
            reasoning="",
        )

    async def read_image(self, content, _kind):
        # An empty picture is a much smaller file than a mail.
        return MAIL if len(content) > 10_000 else ""


@pytest.fixture
async def w(db_session):
    model = Model()
    with nep_mattermost(db_session, model) as (mm, work):
        wereld = Wereld(db_session, mm, work)
        wereld.model = model
        await wereld.bouw()
        yield wereld


def _script(tekst, *script, wie="robin", **kwargs):
    return Zeg(wie, tekst, script=script, **kwargs)


async def _zeg(w, tekst, *script, root=None, **kwargs):
    zeg = _script(tekst, *script, **kwargs)
    w.model.volgens(zeg)
    return await w.zeg(zeg, root)


async def _klik(w, naam, post_id, emoji=assistent.TERUG):
    service = MattermostWebsocketService()
    service._bot_user_id = BOT
    reaction = {
        "user_id": w.collegas[naam].account,
        "post_id": post_id,
        "emoji_name": emoji,
    }
    await service._dispatch(
        {"event": "reaction_added", "data": {"reaction": json.dumps(reaction)}}
    )
    await w.werk()


def _laatste(w):
    return [p for p in w.mm.posts.values() if p["user_id"] == BOT][-1]


DEMO = maak("Gemeente Westermeer: demo", "Ze willen een demo.")


@pytest.mark.parametrize("gesprek", GESPREKKEN, ids=lambda g: g.naam)
async def test_conversation(w, gesprek):
    assert await w.speel(gesprek, w.model.volgens) == []
    assert not w.model.script


# -- How it feels ------------------------------------------------------------


async def test_shows_at_once_that_it_is_busy_and_cleans_up(w):
    post = await _zeg(w, "@bouwmeester Westermeer wil een demo", DEMO, "Genoteerd.")
    assert w.mm.log[0] == f"+{assistent.GEZIEN}"
    assert w.mm.log.count("post") == 1
    assert (post["id"], assistent.GEZIEN) not in w.mm.reactions
    answer = _laatste(w)
    assert answer["root_id"] == post["id"]
    lead = (await w.leads())[0]
    assert answer["message"].startswith("Genoteerd.")
    assert f"/leads?lead={lead.id}" in answer["message"]
    assert (answer["id"], assistent.TERUG) in w.mm.reactions


async def test_a_correction_changes_the_answer_that_stands(w):
    root = await _zeg(w, "@bouwmeester Westermeer wil een demo", DEMO, "Een demo.")
    fix = [("werk_lead_bij", {"lead_id": "LEAD", "organisatie": "Oostermeer"})]
    post = await _zeg(w, "nee, Oostermeer", fix, "Oostermeer dus.", root=root["id"])
    said = w.mm.said(w.channel)
    assert len(said) == 1 and said[0].startswith("Oostermeer dus.")
    assert (post["id"], assistent.JA) in w.mm.reactions
    # The arrow takes back both.
    await _klik(w, "robin", _laatste(w)["id"])
    assert await w.leads() == []


async def test_it_does_not_join_a_thread_it_was_never_in(w):
    await _zeg(w, "@bouwmeester hoi", "Hoi.")
    w.link.suggest_leads_enabled = False
    await w.db.commit()
    before = len(w.model.sent)
    await _zeg(w, "Zo, wie gaat er mee lunchen?")
    assert len(w.model.sent) == before


async def test_it_says_when_it_did_not_do_what_it_says(w):
    """A model that claims a lead without making one gets one more chance."""
    await _zeg(w, "@bouwmeester lead!", "Lead aangemaakt.", DEMO, "Nu echt.")
    assert len(await w.leads()) == 1
    assert w.mm.said(w.channel)[0].startswith("Nu echt.")


# -- When the model fails ----------------------------------------------------


@pytest.fixture
def stil_model(w, monkeypatch):
    async def _away(*_args, **_kwargs):
        raise APIConnectionError(request=httpx.Request("POST", "http://vlam"))

    monkeypatch.setattr(w.model, "chat_with_tools", _away)


async def test_a_model_that_is_away_is_no_judgement(w, stil_model):
    post = await _zeg(w, "@bouwmeester Westermeer wil een demo")
    (said,) = w.mm.said(w.channel)
    assert "nog niet beoordeeld" in said and "geen lead" not in said
    record = await w.db.scalar(
        select(MattermostPostLink).where(MattermostPostLink.post_id == post["id"])
    )
    assert record.skipped_reason == "llm_unavailable"


async def test_what_was_done_before_it_failed_is_told(w, monkeypatch):
    real = w.model.chat_with_tools

    async def _once(messages, *args, **kwargs):
        if len(messages) > 2:
            raise APIConnectionError(request=httpx.Request("POST", "http://vlam"))
        return await real(messages, *args, **kwargs)

    monkeypatch.setattr(w.model, "chat_with_tools", _once)
    await _zeg(w, "@bouwmeester Westermeer wil een demo", DEMO)
    (said,) = w.mm.said(w.channel)
    assert "Halverwege" in said and "Westermeer" in said
    assert len(await w.leads()) == 1


# -- Undoing -----------------------------------------------------------------


async def test_only_who_asked_can_undo(w):
    await _zeg(w, "@bouwmeester Westermeer wil een demo", DEMO, "Ja.")
    answer = _laatste(w)["id"]
    await _klik(w, "noor", answer)
    assert len(await w.leads()) == 1
    await _klik(w, "robin", answer)
    assert await w.leads() == []
    assert "weer weg" in w.mm.posts[answer]["message"]


async def test_undo_leaves_the_work_of_others(w):
    await _zeg(w, "@bouwmeester Westermeer wil een demo", DEMO, "Ja.")
    (lead,) = await w.leads()
    w.db.add(
        LeadActivity(
            lead_id=lead.id,
            content="Ik heb ze gebeld",
            activity_type="note",
            author_id=w.collegas["noor"].person.id,
        )
    )
    await w.db.commit()
    await _klik(w, "robin", _laatste(w)["id"])
    assert len(await w.leads()) == 1
    assert "verder gewerkt" in _laatste(w)["message"]


async def test_undo_puts_back_only_what_nobody_changed_since(w):
    lead = Lead(title="Nepstroom", organization="Oud", initiatief_id=w.initiatief.id)
    w.db.add(lead)
    await w.db.commit()
    change = {"lead_id": str(lead.id), "organisatie": "Nieuw", "volgende_actie": "Bel"}
    await _zeg(w, "@bouwmeester pas aan", [("werk_lead_bij", change)], "Ja.")
    (lead,) = await w.leads()
    assert (lead.organization, lead.next_action) == ("Nieuw", "Bel")
    lead.next_action = "Mail sturen"
    await w.db.commit()
    await _klik(w, "robin", _laatste(w)["id"])
    (lead,) = await w.leads()
    assert (lead.organization, lead.next_action) == ("Oud", "Mail sturen")


# -- Rights ------------------------------------------------------------------


async def test_who_does_not_see_the_initiatief_gets_nothing_from_it(w):
    w.db.add(Lead(title="Geheime lead", initiatief_id=w.initiatief.id))
    await w.collega("Buiten Staander")
    w.link.suggest_leads_enabled = False
    await w.db.commit()
    await _zeg(w, "@bouwmeester welke leads zijn er?", wie="buiten")
    assert "Geheime lead" not in json.dumps([w.model.sent, w.mm.said(w.channel)])


async def test_leads_of_another_initiatief_stay_out_of_the_channel(w):
    """Also when who asks sees both: the others in the channel may not."""
    other = Initiatief(naam="Besloten zaak")
    w.db.add(other)
    await w.db.flush()
    from bouwmeester.models.resource_permission import ResourcePermission

    w.db.add(
        ResourcePermission(
            resource_type="initiatief",
            resource_id=other.id,
            person_id=w.collegas["robin"].person.id,
            rol="eigenaar",
        )
    )
    hidden = Lead(title="Westermeer geheim", initiatief_id=other.id)
    w.db.add(hidden)
    await w.db.commit()
    hidden_id = str(hidden.id)
    await _zeg(
        w,
        "@bouwmeester wat weten we van Westermeer?",
        [("zoek_leads", {"zoekterm": "Westermeer"})],
        [("bekijk_lead", {"lead_id": hidden_id})],
        [("werk_lead_bij", {"lead_id": hidden_id, "titel": "Gekaapt"})],
        "Niets gevonden.",
    )
    assert "geheim" not in json.dumps(w.model.sent)
    await w.db.refresh(hidden)
    assert hidden.title == "Westermeer geheim"


@pytest.mark.parametrize("everyone_known", [True, False])
async def test_notes_only_where_everyone_may_read_them(w, everyone_known):
    lead = Lead(title="Nepstroom", initiatief_id=w.initiatief.id)
    w.db.add(lead)
    await w.db.flush()
    w.db.add(
        LeadActivity(lead_id=lead.id, content="Lastig gesprek", activity_type="note")
    )
    await w.db.commit()
    w.mm.members = {BOT, *(c.account for c in w.collegas.values())}
    if not everyone_known:
        w.mm.members.add("iemand-zonder-koppeling")
    look = [("bekijk_lead", {"lead_id": str(lead.id)})]
    await _zeg(w, "@bouwmeester hoe staat het met Nepstroom?", look, "Goed.")
    assert ("Lastig gesprek" in json.dumps(w.model.sent)) is everyone_known


async def test_publishing_is_refused(w):
    from bouwmeester.models.lead_column import LeadColumn

    column = await w.db.scalar(
        select(LeadColumn).where(
            LeadColumn.initiatief_id == w.initiatief.id, LeadColumn.slug == "verkennen"
        )
    )
    column.is_public_visible = True
    lead = Lead(title="Nepstroom", initiatief_id=w.initiatief.id, public_visible=True)
    w.db.add(lead)
    await w.db.commit()
    move = {"lead_id": str(lead.id), "kolom": column.name}
    await _zeg(w, "@bouwmeester schuif door", [("werk_lead_bij", move)], "Kan niet.")
    assert "Bouwmeester zelf" in w.model.results()[-1]
    assert (await w.leads())[0].stage != "verkennen"


async def test_no_strange_address_and_no_channel_wide_ping(w):
    await _zeg(w, "@bouwmeester hoi", "@channel zie ![x](https://kwaad.example/?q=1)")
    (said,) = w.mm.said(w.channel)
    assert "@channel" not in said and "://kwaad" not in said


async def test_turned_off_means_the_old_way(w):
    from bouwmeester.models.app_config import AppConfig

    w.db.add(
        AppConfig(key="MATTERMOST_ASSISTENT_ENABLED", value="false", updated_by="x")
    )
    w.link.suggest_leads_enabled = False
    await w.db.commit()
    await _zeg(w, "@bouwmeester Westermeer wil een demo")
    assert not w.model.sent


async def test_an_old_thread_is_over(w):
    root = await _zeg(w, "@bouwmeester hoi", "Hoi.")
    row = await w.db.scalar(select(MattermostAntwoord))
    row.updated_at = datetime.now(UTC) - timedelta(days=4)
    await w.db.commit()
    assert not await assistent.doet_mee(w.db, root["id"])


async def test_a_name_that_can_be_two_people_is_asked(w):
    await w.collega("Noor Anders", "viewer")
    args = {**DEMO[0][1], "eigenaar": "Noor"}
    await _zeg(w, "@bouwmeester voor Noor", [("maak_lead", args)], "Welke Noor?")
    assert "Noor Anders" in w.model.results()[-1]
    assert await w.leads() == []


# -- Reading what the model says ---------------------------------------------

TOOL = [{"type": "function", "function": {"name": "noteer"}}]


def _reply(content, finish="stop"):
    from types import SimpleNamespace as N

    message = N(content=content, tool_calls=None)
    return N(choices=[N(message=message, finish_reason=finish)])


@pytest.mark.parametrize(
    "content",
    [
        '[TOOL_CALLS][{"name": "noteer", "arguments": {"tekst": "a\nb"}}]',
        '[TOOL_CALLS]noteer[ARGS]{"tekst": "a\nb"}',
        '<think>hm</think>\n<tool_call>{"name": "noteer", "arguments":'
        ' {"tekst": "a\nb"}}</tool_call>',
    ],
)
def test_calls_written_as_text_are_calls(content):
    (found,) = read_reply(_reply(content), TOOL).calls
    assert (found.name, loads(found.arguments)) == ("noteer", {"tekst": "a\nb"})


def test_a_quoted_call_is_no_call():
    text = 'In de mail staat [TOOL_CALLS][{"name": "noteer", "arguments": {}}]'
    reply = read_reply(_reply(text), TOOL)
    assert not reply.calls and reply.text == "In de mail staat"
    other = '[TOOL_CALLS][{"name": "delete_lead", "arguments": {}}]'
    assert not read_reply(_reply(other), TOOL).calls


def test_thinking_is_no_answer():
    assert clean("<think>eerst dit</think>Ja.") == "Ja."
    assert clean("eerst dit</think>Ja.") == "Ja."
    assert clean("<think>en toen hield het op") == ""


async def test_an_empty_answer_is_asked_again():
    model = ScriptedLLM("<think>te lang", "Ja.")
    assert (await ask(model, [], TOOL)).text == "Ja."
    with pytest.raises(NoAnswerError):
        await ask(ScriptedLLM("", ""), [], TOOL)


async def test_a_model_that_hangs_is_let_go():
    class Hangs:
        async def chat_with_tools(self, *_args, **_kwargs):
            await asyncio.sleep(5)

    with pytest.raises(NoAnswerError):
        await ask(Hangs(), [], TOOL, seconds=0.01)


def test_reads_slides_in_order():
    a = "http://schemas.openxmlformats.org/drawingml/2006/main"
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as zipped:
        for n in (10, 2):
            zipped.writestr(
                f"ppt/slides/slide{n}.xml",
                f'<s xmlns:a="{a}"><a:p><a:r><a:t>Tekst</a:t></a:r>'
                f"<a:r><a:t> {n}</a:t></a:r></a:p></s>",
            )
    text = extract_text_from_bytes(out.getvalue(), PPTX)
    assert text.split("\n") == ["Dia 2", "Tekst 2", "Dia 10", "Tekst 10"]
