"""Comprehensive API tests for the search router."""

import json
from types import SimpleNamespace

import pytest

from bouwmeester.models.casus import Casus
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.initiatief_update import InitiatiefUpdatePost
from bouwmeester.models.issue import Issue
from bouwmeester.models.lead import Lead
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from tests.factories import (
    client_as,
    grant_role,
    make_org,
    make_person,
    place,
    turn_on_opdrachten,
)

# ---------------------------------------------------------------------------
# Full-text search
# ---------------------------------------------------------------------------


async def test_search_returns_200(client, sample_node):
    """GET /api/search?q=... returns 200 and a SearchResponse."""
    resp = await client.get("/api/search", params={"q": "Test"})
    assert resp.status_code == 200
    data = resp.json()
    assert "results" in data
    assert "total" in data
    assert "query" in data
    assert data["query"] == "Test"


async def test_search_finds_node(client, sample_node):
    """GET /api/search?q=dossier finds the test dossier node."""
    resp = await client.get("/api/search", params={"q": "dossier"})
    assert resp.status_code == 200
    data = resp.json()
    ids = {r["id"] for r in data["results"]}
    assert str(sample_node.id) in ids


async def test_search_no_match(client):
    """GET /api/search?q=... returns empty results when nothing matches."""
    resp = await client.get("/api/search", params={"q": "xyznonexistent999"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 0
    assert data["results"] == []


async def test_search_filter_by_result_type(client, sample_node):
    """GET /api/search?q=...&result_types=corpus_node filters by result type."""
    resp = await client.get(
        "/api/search", params={"q": "Test", "result_types": "corpus_node"}
    )
    assert resp.status_code == 200
    data = resp.json()
    for r in data["results"]:
        assert r["result_type"] == "corpus_node"


async def test_search_result_has_required_fields(client, sample_node):
    """Search results contain all required fields."""
    resp = await client.get("/api/search", params={"q": "dossier"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] > 0
    result = data["results"][0]
    assert "id" in result
    assert "result_type" in result
    assert "title" in result
    assert "score" in result
    assert "url" in result


async def test_search_finds_eenheid_by_afkorting(client, db_session):
    """The afkorting typed in full comes before names with those letters in them."""
    await make_org(db_session, "Regiodirectie Qzx")
    longer = await make_org(db_session, "Omgevingsdienst")
    longer.afkorting = "QZXJ"
    meant = await make_org(db_session, "Rijksorganisatie Innovatie")
    meant.afkorting = "QZX"
    await db_session.flush()
    resp = await client.get("/api/search", params={"q": "qzx"})
    results = resp.json()["results"]
    assert results[0]["id"] == str(meant.id)
    assert len(results) == 3


# ---------------------------------------------------------------------------
# Work of an initiatief, opdrachten and samenwerkingsverbanden
# ---------------------------------------------------------------------------

WORD = "Zoekzeldzaam"
OF_INITIATIEF = {"initiatief", "casus", "issue", "initiatief_update"}


@pytest.fixture
async def world(db_session):
    """One of each type with the word in its title, and who may see what."""
    ours = await make_org(db_session, "Eigen eenheid")
    other = await make_org(db_session, "Andere eenheid")
    await turn_on_opdrachten(db_session, ours, other)
    initiatief = Initiatief(
        naam=f"{WORD} initiatief", slug="zoekzeldzaam", casussen_enabled=True
    )
    db_session.add(initiatief)
    await db_session.flush()
    lead = Lead(title="Iets anders", stage="inbox", initiatief_id=initiatief.id)
    db_session.add(lead)
    await db_session.flush()
    casus = Casus(
        title=f"{WORD} casus",
        description=json.dumps(
            {
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [{"type": "text", "text": "Over waterpeilen"}],
                    }
                ],
            }
        ),
        lead_id=lead.id,
        initiatief_id=initiatief.id,
    )
    db_session.add(casus)
    await db_session.flush()
    rows = {
        "initiatief": initiatief,
        "casus": casus,
        "issue": Issue(
            title=f"{WORD} vraag", antwoord="Het antwoord is ja", casus_id=casus.id
        ),
        "initiatief_update": InitiatiefUpdatePost(
            titel=f"{WORD} update", initiatief_id=initiatief.id
        ),
        "opdracht": Opdracht(
            titel=f"{WORD} opdracht",
            type="opdracht",
            begrotingsjaar=2026,
            referentie="ZZ-4711",
            opdrachtgever_id=other.id,
        ),
        "samenwerkingsverband": Samenwerkingsverband(
            naam=f"{WORD} werkgroep", type="werkgroep"
        ),
    }
    db_session.add_all(rows.values())
    await db_session.flush()

    member = await make_person(db_session, "Lid")
    await place(db_session, member, other)
    await grant_role(db_session, member, "editor", other)
    db_session.add(
        ResourcePermission(
            person_id=member.id,
            resource_type="initiatief",
            resource_id=initiatief.id,
            rol="viewer",
        )
    )
    outsider = await make_person(db_session, "Buitenstaander")
    await place(db_session, outsider, ours)
    await grant_role(db_session, outsider, "editor", ours)
    nobody = await make_person(db_session, "Zonder rol")
    await db_session.flush()
    return SimpleNamespace(
        rows=rows,
        initiatief=initiatief,
        member=member,
        outsider=outsider,
        nobody=nobody,
    )


async def _search(db_session, person, q=WORD, **params) -> dict:
    async with client_as(db_session, person) as c:
        resp = await c.get("/api/search", params={"q": q, **params})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_who_may_see_it_finds_every_type(db_session, world):
    data = await _search(db_session, world.member)
    found = {r["result_type"]: r for r in data["results"]}
    assert {t: r["id"] for t, r in found.items()} == {
        t: str(row.id) for t, row in world.rows.items()
    }
    assert data["total"] == len(world.rows)
    assert data["counts"] == dict.fromkeys(world.rows, 1)

    iid, rows = world.initiatief.id, world.rows
    assert {t: r["url"] for t, r in found.items()} == {
        "initiatief": f"/initiatieven/{iid}",
        "casus": f"/initiatieven/{iid}/casussen?casus={rows['casus'].id}",
        "issue": (
            f"/initiatieven/{iid}/casussen?weergave=backlog&vraag={rows['issue'].id}"
        ),
        "initiatief_update": f"/initiatieven/{iid}/updates",
        "opdracht": f"/opdrachten?opdracht={rows['opdracht'].id}",
        "samenwerkingsverband": (
            f"/samenwerkingsverbanden/{rows['samenwerkingsverband'].id}"
        ),
    }
    assert found["casus"]["subtitle"] == world.initiatief.naam
    assert found["opdracht"]["subtitle"] == "2026"


async def test_an_outsider_finds_and_counts_only_what_is_open(db_session, world):
    """Not the work of the initiatief, nor an opdracht of another eenheid."""
    data = await _search(db_session, world.outsider)
    assert {r["result_type"] for r in data["results"]} == {"samenwerkingsverband"}
    assert data["total"] == 1
    assert data["counts"] == {"samenwerkingsverband": 1}
    for hidden in (*OF_INITIATIEF, "opdracht"):
        data = await _search(db_session, world.outsider, result_types=hidden)
        assert (data["results"], data["total"], data["counts"]) == ([], 0, {})
    # Neither by what is in the text.
    for q in ("waterpeilen", "antwoord is ja", "ZZ-4711"):
        assert (await _search(db_session, world.outsider, q))["total"] == 0


async def test_without_any_role_nothing_is_found(db_session, world):
    assert (await _search(db_session, world.nobody))["total"] == 0


async def test_text_reference_and_answer_are_searched(db_session, world):
    async def only(q):
        (hit,) = (await _search(db_session, world.member, q))["results"]
        return hit

    casus = await only("waterpeilen")
    assert casus["result_type"] == "casus"
    assert casus["highlights"] == ["Over <mark>waterpeilen</mark>"]
    assert (await only("ZZ-4711"))["result_type"] == "opdracht"
    issue = await only("antwoord ja")
    assert issue["result_type"] == "issue"
    assert issue["description"] == "Het antwoord is ja"


async def test_a_question_of_the_initiatief_itself_is_found(db_session, world):
    db_session.add(Issue(title="Losse klinkervraag", initiatief_id=world.initiatief.id))
    await db_session.flush()
    data = await _search(db_session, world.member, "klinkervraag")
    assert data["results"][0]["subtitle"] == world.initiatief.naam
    assert (await _search(db_session, world.outsider, "klinkervraag"))["total"] == 0


async def test_casussen_that_are_switched_off_are_not_found(db_session, world):
    """Their tab is gone then, so a result would lead nowhere."""
    world.initiatief.casussen_enabled = False
    await db_session.flush()
    data = await _search(db_session, world.member)
    assert not {"casus", "issue"} & set(data["counts"])


async def test_many_of_one_type_leave_room_for_the_others(db_session, world):
    db_session.add_all(
        Samenwerkingsverband(naam=f"{WORD} {WORD} {n}", type="werkgroep")
        for n in range(30)
    )
    await db_session.flush()
    data = await _search(db_session, world.member, limit=12)
    assert len(data["results"]) == 12
    assert {r["result_type"] for r in data["results"]} == set(world.rows)
    assert data["counts"]["samenwerkingsverband"] == 31
    assert data["total"] == 36
    scores = [r["score"] for r in data["results"]]
    assert scores == sorted(scores, reverse=True)
