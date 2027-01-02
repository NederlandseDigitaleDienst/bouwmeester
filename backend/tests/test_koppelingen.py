"""What hangs on a person, an eenheid or a node, and only what the viewer may see."""

import uuid

import pytest

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.issue import Issue
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_node import LeadNode
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.resource_permission import ResourcePermission
from tests.factories import (
    client_as,
    grant_role,
    make_org,
    make_person,
    place,
    turn_on_opdrachten,
)


@pytest.fixture
async def wereld(db_session, sample_node):
    db = db_session
    eenheid = await make_org(db, "Directie Koppeling", "directie")
    await turn_on_opdrachten(db, eenheid)
    lid = await make_person(db, "Lid Koppeling")
    buiten = await make_person(db, "Buiten Koppeling")
    for persoon in (lid, buiten):
        await place(db, persoon, eenheid)
        await grant_role(db, persoon, "editor", eenheid)
    initiatief = Initiatief(id=uuid.uuid4(), naam="Initiatief Koppeling", slug="kopp")
    db.add(initiatief)
    await db.flush()
    db.add(
        ResourcePermission(
            person_id=lid.id,
            resource_type="initiatief",
            resource_id=initiatief.id,
            rol="contributor",
        )
    )
    lead = Lead(
        title="Lead Koppeling",
        stage="in_gesprek",
        initiatief_id=initiatief.id,
        organisatie_eenheid_id=eenheid.id,
        assignee_id=lid.id,
        brought_by_id=lid.id,
    )
    dicht = Lead(
        title="Aaa gesloten",
        stage="afgewezen",
        initiatief_id=initiatief.id,
        assignee_id=lid.id,
    )
    vraag = Issue(
        title="Vraag Koppeling", initiatief_id=initiatief.id, assignee_id=lid.id
    )
    opdracht = Opdracht(
        titel="Opdracht Koppeling",
        type="opdracht",
        begrotingsjaar=2026,
        status="actief",
        instrument_id=sample_node.id,
        opdrachtgever_id=eenheid.id,
        opdrachtnemer_eenheid_id=eenheid.id,
        verantwoordelijke_id=lid.id,
    )
    db.add_all([lead, dicht, vraag, opdracht])
    await db.flush()
    db.add(LeadNode(lead_id=lead.id, node_id=sample_node.id))
    await db.flush()
    return {"eenheid": eenheid, "lid": lid, "buiten": buiten, "node": sample_node}


async def _vraag(db, wie, pad):
    async with client_as(db, wie) as c:
        resp = await c.get(f"/api/{pad}/koppelingen")
    assert resp.status_code == 200, resp.text
    return [(k["soort"], k["titel"], k["rollen"]) for k in resp.json()]


async def test_persoon_een_rij_per_ding_en_gesloten_achteraan(db_session, wereld):
    lid = wereld["lid"]
    assert await _vraag(db_session, lid, f"people/{lid.id}") == [
        ("initiatief", "Initiatief Koppeling", ["contributor"]),
        ("lead", "Lead Koppeling", ["verantwoordelijke", "aanbrenger"]),
        ("lead", "Aaa gesloten", ["verantwoordelijke"]),
        ("vraag", "Vraag Koppeling", ["verantwoordelijke"]),
        ("opdracht", "Opdracht Koppeling", ["verantwoordelijke"]),
    ]


async def test_eenheid_en_node(db_session, wereld):
    lid = wereld["lid"]
    assert await _vraag(db_session, lid, f"organisatie/{wereld['eenheid'].id}") == [
        ("lead", "Lead Koppeling", []),
        ("opdracht", "Opdracht Koppeling", ["opdrachtgever", "opdrachtnemer"]),
    ]
    assert await _vraag(db_session, lid, f"nodes/{wereld['node'].id}") == [
        ("lead", "Lead Koppeling", []),
        ("opdracht", "Opdracht Koppeling", []),
    ]


@pytest.mark.parametrize("soort", ["people", "organisatie", "nodes"])
async def test_buiten_het_initiatief_geen_spoor(db_session, wereld, soort):
    """A colleague in the same eenheid, but not in the initiatief."""
    id_ = {
        "people": wereld["lid"],
        "organisatie": wereld["eenheid"],
        "nodes": wereld["node"],
    }[soort].id
    gezien = await _vraag(db_session, wereld["buiten"], f"{soort}/{id_}")
    assert {soort_ for soort_, _, _ in gezien} <= {"opdracht"}


async def test_onbekend_is_404(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        for soort in ("people", "organisatie", "nodes"):
            resp = await c.get(f"/api/{soort}/{uuid.uuid4()}/koppelingen")
            assert resp.status_code == 404
