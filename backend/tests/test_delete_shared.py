"""A node or opdracht of no eenheid is deleted by its maker or a system admin."""

import importlib

import pytest
from sqlalchemy import text

from bouwmeester.models.activity import Activity
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.opdracht import Opdracht
from tests.factories import (
    client_as,
    grant_role,
    make_org,
    make_person,
    place,
    turn_on_opdrachten,
)


async def _make(db, kind, org=None, team=None):
    if kind == "nodes":
        row = CorpusNode(
            title="Node",
            node_type="dossier",
            organisatie_eenheid_id=org.id if org else None,
        )
    else:
        row = Opdracht(
            titel="Opdracht",
            type="opdracht",
            begrotingsjaar=2027,
            opdrachtgever_id=org.id if org else None,
            opdrachtnemer_eenheid_id=team.id if team else None,
        )
    db.add(row)
    await db.flush()
    return f"/api/{kind}/{row.id}"


@pytest.mark.parametrize("kind", ["nodes", "opdrachten"])
async def test_only_a_system_admin_deletes_what_is_everyones(db_session, kind):
    org = await make_org(db_session, "Eenheid")
    await turn_on_opdrachten(db_session, org)
    manager = await make_person(db_session, "Manager")
    await grant_role(db_session, manager, "unit_manager", org)
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    shared = await _make(db_session, kind)
    own = await _make(db_session, kind, org)

    async with client_as(db_session, manager) as client:
        assert (await client.delete(shared)).status_code == 403
        edit = {"title" if kind == "nodes" else "titel": "Nieuw"}
        assert (await client.put(shared, json=edit)).status_code == 200
        assert (await client.delete(own)).status_code == 204
    async with client_as(db_session, admin) as client:
        assert (await client.delete(shared)).status_code == 204


async def test_an_opdracht_without_a_client_is_of_the_team(db_session):
    team = await make_org(db_session, "Team")
    elders = await make_org(db_session, "Elders")
    await turn_on_opdrachten(db_session, team, elders)
    url = await _make(db_session, "opdrachten", team=team)
    for org, answer in ((elders, {403, 404}), (team, {204})):
        manager = await make_person(db_session, org.naam)
        await grant_role(db_session, manager, "unit_manager", org)
        async with client_as(db_session, manager) as client:
            assert (await client.delete(url)).status_code in answer


async def _body(db, kind):
    """What to send to create a node or opdracht."""
    if kind == "nodes":
        return {"title": "Van mij", "node_type": "dossier"}
    instrument = CorpusNode(title="Instrument", node_type="instrument")
    db.add(instrument)
    await db.flush()
    return {
        "titel": "Van mij",
        "type": "opdracht",
        "begrotingsjaar": 2027,
        "instrument_id": str(instrument.id),
    }


@pytest.mark.parametrize("kind", ["nodes", "opdrachten"])
async def test_the_maker_deletes_their_own(db_session, kind):
    org = await make_org(db_session, "Eenheid")
    await turn_on_opdrachten(db_session, org)
    people = {}
    for naam, role in (
        ("maker", "editor"),
        ("ander", "editor"),
        ("mgr", "unit_manager"),
    ):
        people[naam] = await make_person(db_session, naam)
        await grant_role(db_session, people[naam], role, org)

    # Naming someone else as the actor does not make them the maker.
    ander_id = people["ander"].id
    body = await _body(db_session, kind)
    async with client_as(db_session, people["maker"]) as client:
        made = await client.post(
            f"/api/{kind}", params={"actor_id": str(ander_id)}, json=body
        )
        assert made.status_code == 201, made.text
        url = f"/api/{kind}/{made.json()['id']}"
        detail = (await client.get(url)).json()
        assert detail["created_by_id"] == str(people["maker"].id)
    for naam in ("ander", "mgr"):
        async with client_as(db_session, people[naam]) as client:
            assert (await client.delete(url)).status_code == 403
    async with client_as(db_session, people["maker"]) as client:
        assert (await client.delete(url)).status_code == 204


async def test_the_maker_needs_the_right_for_what_is_of_an_eenheid(db_session):
    org = await make_org(db_session, "Eenheid")
    await turn_on_opdrachten(db_session, org)
    maker = await make_person(db_session, "Maker")
    await place(db_session, maker, org)
    await grant_role(db_session, maker, "editor", org)
    body = await _body(db_session, "opdrachten")
    body["opdrachtgever_id"] = str(org.id)
    async with client_as(db_session, maker) as client:
        made = await client.post("/api/opdrachten", json=body)
        assert made.status_code == 201, made.text
        gone = await client.delete(f"/api/opdrachten/{made.json()['id']}")
        assert gone.status_code == 403


async def test_existing_rows_get_their_maker_from_the_log(db_session):
    migration = importlib.import_module(
        "bouwmeester.migrations.versions."
        "7a41c9e2b5d8_add_created_by_to_node_and_opdracht"
    )
    maker = await make_person(db_session, "Maker")
    node = CorpusNode(title="Node", node_type="dossier")
    unknown = CorpusNode(title="Import", node_type="dossier")
    opdracht = Opdracht(titel="Opdracht", type="opdracht", begrotingsjaar=2027)
    db_session.add_all([node, unknown, opdracht])
    await db_session.flush()
    db_session.add_all(
        [
            Activity(event_type="node.created", actor_id=maker.id, node_id=node.id),
            Activity(
                event_type="opdracht.created",
                actor_id=maker.id,
                details={"opdracht_id": str(opdracht.id)},
            ),
        ]
    )
    await db_session.flush()
    for statement in migration.BACKFILL:
        await db_session.execute(text(statement))
    for row in (node, unknown, opdracht):
        await db_session.refresh(row)
    assert node.created_by_id == opdracht.created_by_id == maker.id
    assert unknown.created_by_id is None
