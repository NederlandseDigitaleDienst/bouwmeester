"""Text from leads goes to VLAM only, also while Claude is the preferred model."""

from pathlib import Path
from types import SimpleNamespace

import pytest

import bouwmeester
from bouwmeester.core.visibility import view_as
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.tag import LeadTag, NodeTag, Tag
from bouwmeester.repositories.tag import TagRepository
from bouwmeester.services.llm import DataSensitivity, factory
from bouwmeester.services.llm.claude_service import ClaudeLLMService
from bouwmeester.services.llm.vlam_service import VlamLLMService
from bouwmeester.services.parlementair_import_service import ParlementairImportService
from tests.factories import make_person

CLAUDE = ClaudeLLMService(api_key="x", model="m")
VLAM = VlamLLMService(api_key="x", base_url="http://x/v1", model="m")


@pytest.fixture
def providers(monkeypatch):
    """Claude preferred, as in production; VLAM only when a test sets it."""

    async def _nothing(_db):
        return {"LLM_PROVIDER": "claude"}

    def _set(vlam):
        monkeypatch.setattr(factory, "_vlam_cache", vlam)

    monkeypatch.setattr(factory, "_ensure_services", _nothing)
    monkeypatch.setattr(factory, "_load_config", _nothing)
    monkeypatch.setattr(factory, "_claude_cache", CLAUDE)
    _set(None)
    return _set


@pytest.mark.parametrize("level", ["INTERNAL", "CONFIDENTIAL"])
async def test_claude_never_stands_in_for_vlam(providers, level):
    assert await factory.get_llm_service_for(DataSensitivity[level], None) is None
    providers(VLAM)
    assert await factory.get_llm_service_for(DataSensitivity[level], None) is VLAM


@pytest.fixture
def asked(monkeypatch):
    """Which model was asked about which terms."""
    found = []

    async def _alert(self, *, zoektermen, **_kwargs):
        found.append((self, zoektermen))
        raise RuntimeError("no model here")

    for model in (ClaudeLLMService, VlamLLMService):
        monkeypatch.setattr(model, "summarize_kamerstuk_alert", _alert)
    return found


def _volgt(scope_type, term):
    return SimpleNamespace(scope_type=scope_type, scope_id=None, term=term)


VAN_LEAD = _volgt("lead", "Stichting Ketenproef")
VAN_INITIATIEF = _volgt("initiatief", "proefregels")


@pytest.mark.parametrize(
    ("vlam", "volgt", "expected"),
    [
        (VLAM, [VAN_INITIATIEF], [(CLAUDE, ["proefregels"])]),
        (VLAM, [VAN_LEAD], [(VLAM, ["Stichting Ketenproef"])]),
        (
            VLAM,
            [VAN_LEAD, VAN_INITIATIEF],
            [(VLAM, ["Stichting Ketenproef", "proefregels"])],
        ),
        (None, [VAN_LEAD], []),
        (None, [VAN_LEAD, VAN_INITIATIEF], [(CLAUDE, ["proefregels"])]),
    ],
)
async def test_what_a_lead_follows_stays_with_vlam(
    db_session, providers, asked, vlam, volgt, expected
):
    providers(vlam)
    item = SimpleNamespace(
        titel="T", onderwerp="O", document_tekst="", extra_data={}, zaak_nummer="1"
    )
    await ParlementairImportService(db_session)._beoordeel(item, volgt)
    assert asked == expected


async def test_a_tag_of_a_lead_is_not_for_every_model(db_session):
    initiatief = Initiatief(naam="Besloten")
    node = CorpusNode(title="N", node_type="dossier")
    parent = Tag(name="ouder")
    shared, of_lead, loose = Tag(name="gedeeld"), Tag(name="van-lead"), Tag(name="los")
    db_session.add_all([initiatief, node, parent, shared, of_lead, loose])
    await db_session.flush()
    child = Tag(name="kind", parent_id=parent.id)
    lead_child = Tag(name="kind-van-lead", parent_id=parent.id)
    lead = Lead(title="L", initiatief_id=initiatief.id)
    db_session.add_all([child, lead_child, lead])
    await db_session.flush()
    db_session.add_all(
        [
            NodeTag(node_id=node.id, tag_id=shared.id),
            *(
                LeadTag(lead_id=lead.id, tag_id=t.id)
                for t in (shared, of_lead, lead_child)
            ),
        ]
    )
    await db_session.commit()
    # Also for someone who does not see the lead.
    await view_as(db_session, await make_person(db_session, "Buitenstaander"))
    names = await TagRepository(db_session).names_without_leads()
    assert {"ouder", "kind", "gedeeld"} <= set(names)
    assert not {"van-lead", "kind-van-lead", "los"} & set(names)


def test_who_asks_any_model_is_known():
    """A new place has to think first: with text from a lead it is not for here."""
    root = Path(bouwmeester.__file__).parent
    found = {
        path.name
        for path in root.rglob("*.py")
        if "get_llm_service(" in path.read_text() and "llm/" not in path.as_posix()
    }
    assert found == {
        "debat_vraag_service.py",
        "debat_vraag_worker.py",
        "parlementair_import_service.py",
        "parlementair_abonnement.py",
    }
