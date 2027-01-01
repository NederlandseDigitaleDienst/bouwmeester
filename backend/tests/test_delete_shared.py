"""A node or opdracht of no eenheid is deleted only by who has the whole house."""

import pytest

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.opdracht import Opdracht
from tests.factories import client_as, grant_role, make_org, make_person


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
    url = await _make(db_session, "opdrachten", team=team)
    for org, answer in ((elders, {403, 404}), (team, {204})):
        manager = await make_person(db_session, org.naam)
        await grant_role(db_session, manager, "unit_manager", org)
        async with client_as(db_session, manager) as client:
            assert (await client.delete(url)).status_code in answer
