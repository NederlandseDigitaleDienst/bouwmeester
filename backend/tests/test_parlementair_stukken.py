"""What is new since a moment, and to which initiatief or lead it belongs."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_node import LeadNode
from bouwmeester.models.parlementair_abonnement import ParlementairAbonnement
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.models.resource_permission import ResourcePermission
from tests.factories import client_as, grant_role, make_org, make_person, place

URL = "/api/parlementair/stukken"
# Far ahead: the database of a developer may hold real items.
T0 = datetime(2090, 1, 1, tzinfo=UTC)


def _at(hours: float) -> datetime:
    return T0 + timedelta(hours=hours)


@pytest.fixture
async def world(db_session):
    """Two initiatieven; the reader is in one of them."""
    db = db_session

    class World:
        async def add(self, row):
            db.add(row)
            await db.flush()
            return row

        async def item(self, naam: str, hours: float, **kwargs) -> ParlementairItem:
            return await self.add(
                ParlementairItem(
                    type=kwargs.pop("type", "motie"),
                    zaak_id=f"{naam}-{uuid.uuid4().hex[:8]}",
                    zaak_nummer=naam,
                    titel=naam,
                    onderwerp=naam,
                    bron="tweede_kamer",
                    created_at=_at(hours),
                    **kwargs,
                )
            )

        async def term(self, scope: Initiatief | Lead, term: str):
            return await self.add(
                ParlementairAbonnement(
                    scope_type="lead" if isinstance(scope, Lead) else "initiatief",
                    scope_id=scope.id,
                    term=term,
                    term_genormaliseerd=term.lower(),
                )
            )

        async def hit(self, item, abonnement, hours: float):
            return await self.add(
                ParlementairTreffer(
                    parlementair_item_id=item.id,
                    abonnement_id=abonnement.id,
                    created_at=_at(hours),
                )
            )

    w = World()
    w.reader = await make_person(db, "Lezer")
    org = await make_org(db, "Directie")
    await place(db, w.reader, org)
    await grant_role(db, w.reader, "viewer", org)
    w.mine = await w.add(Initiatief(naam="Mijn initiatief"))
    w.hidden = await w.add(Initiatief(naam="Geheim initiatief"))
    await w.add(
        ResourcePermission(
            person_id=w.reader.id,
            resource_type="initiatief",
            resource_id=w.mine.id,
            rol="viewer",
        )
    )
    w.lead = await w.add(Lead(title="Mijn lead", initiatief_id=w.mine.id))
    w.hidden_lead = await w.add(Lead(title="Geheime lead", initiatief_id=w.hidden.id))
    return w


async def _get(db, person, **params) -> dict:
    params.setdefault("sinds", T0.isoformat())
    async with client_as(db, person) as client:
        response = await client.get(URL, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _names(answer: dict) -> list[str]:
    return [stuk["zaak_nummer"] for stuk in answer["stukken"]]


async def test_a_stuk_names_its_initiatief_and_lead(db_session, world):
    node = await world.add(CorpusNode(title="Motie", node_type="politieke_input"))
    item = await world.item(
        "A",
        1,
        corpus_node_id=node.id,
        document_tekst="De hele tekst",
        extra_data={"soort": "Motie", "relevantie_score": 80, "relevantie_reden": "x"},
    )
    await world.hit(item, await world.term(world.mine, "regelrecht"), 1)
    await world.hit(item, await world.term(world.mine, "NLDD"), 2)
    await world.hit(item, await world.term(world.lead, "wallet"), 3)
    await world.add(LeadNode(lead_id=world.lead.id, node_id=node.id, created_at=_at(4)))
    answer = await _get(db_session, world.reader)
    (stuk,) = answer["stukken"]
    mine = {"id": str(world.mine.id), "naam": "Mijn initiatief"}
    assert stuk["koppelingen"] == [
        {
            "initiatief": mine,
            "lead": {"id": str(world.lead.id), "title": "Mijn lead"},
            "termen": ["wallet"],
            "gekoppeld_op": "2090-01-01T03:00:00Z",
        },
        {
            "initiatief": mine,
            "lead": None,
            "termen": ["NLDD", "regelrecht"],
            "gekoppeld_op": "2090-01-01T01:00:00Z",
        },
    ]
    assert stuk["nieuw_op"] == "2090-01-01T04:00:00Z"
    assert (stuk["soort"], stuk["relevantie_score"]) == ("Motie", 80)
    assert "De hele tekst" not in str(answer)
    assert "relevantie_reden" not in str(answer)


async def test_a_hidden_link_leaves_no_trace(db_session, world):
    """Not the name, not the term, and not that something happened."""
    node = await world.add(CorpusNode(title="Motie", node_type="politieke_input"))
    old = await world.item("oud", -5, corpus_node_id=node.id)
    new = await world.item("nieuw", 1)
    for item in (old, new):
        term = await world.term(world.hidden, f"geheim {item.titel}")
        await world.hit(item, term, 2)
    await world.hit(new, await world.term(world.hidden_lead, "geheime lead"), 2)
    await world.add(
        LeadNode(lead_id=world.hidden_lead.id, node_id=node.id, created_at=_at(3))
    )

    answer = await _get(db_session, world.reader)
    assert _names(answer) == ["nieuw"]
    assert answer["stukken"][0]["koppelingen"] == []
    assert answer["stukken"][0]["nieuw_op"] == "2090-01-01T01:00:00Z"
    for params in (
        {"alleen_gekoppeld": True},
        {"initiatief_id": str(world.hidden.id)},
        {"lead_id": str(world.hidden_lead.id)},
    ):
        assert _names(await _get(db_session, world.reader, **params)) == []

    # Someone who sees everything does get them: the links are there.
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    answer = await _get(db_session, admin)
    assert _names(answer) == ["nieuw", "oud"]
    assert "Geheim initiatief" in str(answer)


async def test_an_old_stuk_is_new_again_when_linked_or_imported(db_session, world):
    linked = await world.item("gekoppeld", -50)
    await world.item("gewacht", -50, imported_at=_at(2))
    await world.item("oud", -50, imported_at=_at(-49))
    await world.hit(linked, await world.term(world.mine, "term"), 1)
    assert _names(await _get(db_session, world.reader)) == ["gekoppeld", "gewacht"]


async def test_filters(db_session, world):
    other = await world.add(Initiatief(naam="Ook van mij"))
    await world.add(
        ResourcePermission(
            person_id=world.reader.id,
            resource_type="initiatief",
            resource_id=other.id,
            rol="viewer",
        )
    )
    direct = await world.item("direct", 1)
    by_lead = await world.item("via lead", 2, type="kamervraag")
    await world.item("los", 3)
    long_ago = await world.item("lang geleden", -50)
    mine, theirs = (
        await world.term(world.mine, "term"),
        await world.term(other, "term"),
    )
    await world.hit(direct, mine, 1)
    await world.hit(by_lead, await world.term(world.lead, "term"), 2)
    await world.hit(long_ago, mine, -50)
    await world.hit(long_ago, theirs, 4)

    async def names(**params):
        return _names(await _get(db_session, world.reader, **params))

    assert await names(alleen_gekoppeld=True) == ["direct", "via lead", "lang geleden"]
    # A lead of the initiatief counts.  What is new for another one does not.
    assert await names(initiatief_id=str(world.mine.id)) == ["direct", "via lead"]
    assert await names(lead_id=str(world.lead.id)) == ["via lead"]
    assert await names(type="kamervraag") == ["via lead"]


async def test_paging_gives_everything_once(db_session, world):
    """Also when many have the same moment."""
    for i in range(5):
        await world.item(f"s{i}", 1)
    await world.item("later", 2)
    seen, params = [], {}
    for _ in range(3):
        answer = await _get(db_session, world.reader, limit=2, **params)
        seen += _names(answer)
        params = {"sinds": answer["volgende_sinds"], "na_id": answer["volgende_na_id"]}
        if not answer["meer"]:
            break
    assert sorted(seen) == ["later", "s0", "s1", "s2", "s3", "s4"]
    assert seen[-1] == "later"
    assert (answer["meer"], answer["volgende_na_id"]) == (False, None)
    # The next round overlaps this one a little.
    ago = datetime.now(UTC) - datetime.fromisoformat(answer["volgende_sinds"])
    assert timedelta(minutes=15) <= ago < timedelta(minutes=16)


async def test_without_a_moment_it_is_the_last_week(db_session, world):
    now = datetime.now(UTC)
    for naam, days in (("deze week", 6), ("vorige", 8)):
        item = await world.item(naam, 0)
        item.created_at = now - timedelta(days=days)
    await db_session.flush()
    async with client_as(db_session, world.reader) as client:
        names = _names((await client.get(URL, params={"limit": 500})).json())
        assert "deze week" in names
        assert "vorige" not in names
        # Without a timezone it is anyone's guess which moment is meant.
        for sinds in ("2090-01-01T00:00:00", "gisteren"):
            response = await client.get(URL, params={"sinds": sinds})
            assert response.status_code == 422


async def test_it_needs_the_right_to_read_kamerstukken(db_session):
    nobody = await make_person(db_session, "Zonder rol")
    async with client_as(db_session, nobody) as client:
        assert (await client.get(URL)).status_code == 403
