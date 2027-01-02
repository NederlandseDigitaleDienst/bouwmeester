"""The trial in which the model chooses subjects of Beleid for a Kamerstuk."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.models.app_config import AppConfig
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.parlementair_item import ParlementairItem, SuggestedEdge
from bouwmeester.models.stuk_onderwerp import StukOnderwerp
from bouwmeester.services import onderwerp_proef as proef
from bouwmeester.services.llm.prompts import build_choose_subjects_prompt
from tests.factories import client_as, grant_role, make_person

ZIN = "verzoekt de regering om bedrijven één digitale ingang bij de overheid te geven"
TEKST = f"De Kamer, gehoord de beraadslaging, {ZIN}, en gaat over tot de orde."


class Model:
    """Answers what a test tells it to, and keeps what it was asked."""

    def __init__(self, *antwoorden):
        self.antwoorden = list(antwoorden)
        self.gevraagd = []

    async def choose_subjects(self, **vraag):
        self.gevraagd.append(vraag)
        antwoord = self.antwoorden.pop(0)
        if isinstance(antwoord, Exception):
            raise antwoord
        return antwoord


@pytest.fixture
async def wereld(db_session, monkeypatch):
    proef._mislukt.clear()
    db = db_session
    ingang = CorpusNode(title="Eén ingang", node_type="maatregel", description="Zaken")
    db.add_all(
        [
            ingang,
            CorpusNode(title="Klaar", node_type="maatregel", status="afgerond"),
            CorpusNode(title="Een effect", node_type="effect"),
        ]
    )
    await db.flush()

    async def onderwerpen(_db):
        # Only ours: the migrations may bring subjects of their own.
        return [o for o in await echt(_db) if o.titel in ("Eén ingang", "Klaar")]

    echt = proef.onderwerpen_van_beleid
    monkeypatch.setattr(proef, "onderwerpen_van_beleid", onderwerpen)
    monkeypatch.setattr(db, "commit", db.flush)

    def model(*antwoorden):
        m = Model(*antwoorden)

        async def geef(_soort, _db):
            return m

        monkeypatch.setattr(proef, "get_llm_service_for", geef)
        return m

    return db, ingang, model


async def _stuk(db, **velden) -> ParlementairItem:
    nummer = uuid.uuid4().hex
    stuk = ParlementairItem(
        **{
            "type": "motie",
            "zaak_id": nummer,
            "zaak_nummer": nummer[:8],
            "titel": "Motie",
            "onderwerp": "Eén digitale ingang",
            "bron": "tweede_kamer",
            "datum": date.today(),
            "status": "out_of_scope",
            "document_tekst": TEKST,
            **velden,
        }
    )
    db.add(stuk)
    await db.flush()
    return stuk


async def _keuzes(db, stuk):
    rijen = await db.execute(
        select(StukOnderwerp.node_id, StukOnderwerp.zin).where(
            StukOnderwerp.parlementair_item_id == stuk.id
        )
    )
    return [tuple(r) for r in rijen]


async def test_keeps_the_choice_and_changes_nothing_else(wereld):
    db, ingang, model = wereld
    stuk = await _stuk(db)
    m = model({"onderwerpen": [{"nummer": 1, "zin": ZIN}]})

    assert await proef.draai(db) == 1

    assert await _keuzes(db, stuk) == [(ingang.id, ZIN)]
    assert m.gevraagd[0]["onderwerpen"] == [("Eén ingang", "maatregel", "Zaken")]
    assert stuk.status == "out_of_scope" and stuk.corpus_node_id is None
    edges = select(SuggestedEdge).where(SuggestedEdge.parlementair_item_id == stuk.id)
    assert (await db.scalars(edges)).all() == []
    # Once is enough.
    assert await proef.draai(db) == 0


@pytest.mark.parametrize(
    "keuze",
    [
        {"nummer": 1, "zin": "De regering moet meer doen voor alle ondernemers."},
        {"nummer": 1, "zin": "de overheid"},
        {"nummer": 1},
        {"nummer": 7, "zin": ZIN},
        {"nummer": "1", "zin": ZIN},
        "iets",
    ],
)
async def test_what_does_not_hold_is_no_subject(wereld, keuze):
    db, _, model = wereld
    stuk = await _stuk(db)
    model({"onderwerpen": [keuze]})
    assert await proef.draai(db) == 1
    assert await _keuzes(db, stuk) == [(None, None)]


def test_a_sentence_may_be_broken_up_by_the_document():
    o = proef.Onderwerp(uuid.uuid4(), "Eén ingang", "maatregel", "")
    gebroken = TEKST.replace("digitale ingang", "digi-\ntale  ingang")
    assert proef.gekozen({"onderwerpen": [{"nummer": 1, "zin": ZIN}]}, [o], gebroken)


async def test_a_failure_is_tried_again_but_not_for_good(wereld):
    db, _, model = wereld
    stuk = await _stuk(db)
    stuk_id = stuk.id
    monkey = {"onderwerpen": "geen lijst"}
    model(*[RuntimeError("weg"), monkey, RuntimeError("weg")])
    # A rollback would take the whole test transaction along.
    db.rollback = db.flush
    for _ in range(3):
        assert await proef.draai(db) == 0
    assert await proef.draai(db) == 0
    assert proef._mislukt[stuk_id] == 3


async def test_only_stukken_of_the_last_month(wereld):
    db, _, model = wereld
    await _stuk(db, created_at=datetime.now(UTC) - proef.PERIODE - timedelta(days=1))
    await _stuk(db, type="nieuwsartikel")
    m = model()
    assert await proef.draai(db) == 0
    assert m.gevraagd == []


async def test_off_until_an_admin_turns_it_on(db_session):
    assert not await proef.staat_aan(db_session)
    db_session.add(AppConfig(key=proef.SETTING, value="true"))
    await db_session.flush()
    assert await proef.staat_aan(db_session)


async def test_only_a_system_administrator_reads_the_outcome(wereld):
    db, ingang, _ = wereld
    stuk = await _stuk(db)
    db.add(StukOnderwerp(parlementair_item_id=stuk.id, node_id=ingang.id, zin=ZIN))
    beheerder = await make_person(db, "Beheerder proef")
    await grant_role(db, beheerder, "super_admin", None)
    async with client_as(db, beheerder) as client:
        uit = (await client.get("/api/parlementair/onderwerp-proef")).json()
    assert uit["bekeken"] == uit["met_onderwerp"] == 1
    assert uit["stukken"][0]["onderwerpen"][0]["zin"] == ZIN
    assert uit["stukken"][0]["op_zoekterm"] is False
    async with client_as(db, await make_person(db, "Ander proef")) as client:
        r = await client.get("/api/parlementair/onderwerp-proef")
    assert r.status_code == 403


def test_the_prompt_numbers_the_subjects_and_fences_the_stuk():
    prompt = build_choose_subjects_prompt(
        "Motie", "Ingang", TEKST, [("A", "doel", ""), ("B", "maatregel", "uitleg")], "x"
    )
    assert "1. A (beleidsdoel)\n2. B (beleidsmaatregel): uitleg" in prompt
    assert prompt.index("<stuk>\nTITEL") < prompt.index(ZIN) < prompt.index("\n</stuk>")
