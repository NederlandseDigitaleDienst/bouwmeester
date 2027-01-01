"""The organisation agent changes the tree with its key, and nothing else."""

import uuid
from datetime import date, timedelta

import pytest
from fastapi.routing import APIRoute
from sqlalchemy import select

from bouwmeester.core import database
from bouwmeester.core.api_key import generate_api_key, hash_api_key
from bouwmeester.core.database import get_db, request_session
from bouwmeester.core.organisation_agent import ALLOWED, may_use
from bouwmeester.models.activity import Activity
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.role import ORGANISATION_AGENT_ROLE
from tests.factories import client_as, grant_role, make_org, make_person, place
from tests.test_personal_api_key import with_key  # noqa: F401 (fixture)
from tests.test_visibility import _url, fresh_app  # noqa: F401 (fixture)


async def _make_agent(db, naam: str) -> tuple[Person, str]:
    key = generate_api_key()
    agent = Person(naam=naam, is_agent=True, api_key_hash=hash_api_key(key))
    db.add(agent)
    await db.flush()
    return agent, key


@pytest.fixture
async def agent(db_session):
    """The agent and its key; placed nowhere, so nothing is its own eenheid."""
    agent, key = await _make_agent(db_session, "Organisatieagent")
    agent.role = await grant_role(db_session, agent, ORGANISATION_AGENT_ROLE)
    await db_session.commit()
    return agent, key


@pytest.fixture
async def api(agent, with_key, fresh_app):  # noqa: F811
    async def _db():
        # The sessions of with_key, which work inside the transaction of the
        # test.  This one keeps what a request changed, like the app does.
        async with database.async_session() as session:
            yield request_session(session)
            await session.commit()

    fresh_app.dependency_overrides[get_db] = _db
    async with with_key(agent[1]) as client:
        yield client


@pytest.fixture
async def tree(db_session):
    """Two ministries, a directie with a team in the first."""
    bzk = await make_org(db_session, "Ministerie A", "ministerie")
    ezk = await make_org(db_session, "Ministerie B", "ministerie")
    directie = await make_org(db_session, "Directie", "directie", bzk)
    team = await make_org(db_session, "Team", "team", directie)
    await db_session.commit()
    return bzk, ezk, directie, team


@pytest.fixture
async def contact(db_session):
    """Somebody known by name only."""
    person = Person(naam="Alleen Bekend")
    db_session.add(person)
    await db_session.commit()
    return person


# ---------------------------------------------------------------------------
# What the key opens
# ---------------------------------------------------------------------------


def test_the_key_opens_the_listed_routes_and_no_other(_test_app):
    opened = {
        (method, route.path)
        for route in _test_app.routes
        if isinstance(route, APIRoute)
        for method in route.methods
        if may_use(method, _url(route, {}))
    }
    assert opened == {
        (method, f"/api/{path}") for method, paths in ALLOWED.items() for path in paths
    }


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("DELETE", f"/api/organisatie/{uuid.UUID(int=1)}"),
        ("DELETE", f"/api/people/{uuid.UUID(int=1)}"),
        ("POST", "/api/people/merge"),
        ("POST", "/api/reconciliation/manual-merge"),
        ("POST", "/api/roles/assign"),
        ("POST", f"/api/people/{uuid.UUID(int=1)}/emails"),
        ("GET", "/api/leads"),
        ("GET", "/api/nodes"),
        ("GET", "/api/people/export"),
        ("POST", "/api/chat"),
    ],
)
async def test_the_rest_is_refused(api, method, path):
    response = await api.request(method, path)
    assert response.status_code == 403
    assert "alleen de organisatie" in response.json()["detail"]


async def test_an_ended_role_closes_writing_and_opens_nothing(
    db_session, agent, api, tree
):
    agent[0].role.end_now()
    await db_session.commit()
    assert (await api.get("/api/organisatie")).status_code == 200
    renamed = await api.put(f"/api/organisatie/{tree[3].id}", json={"naam": "Nieuw"})
    assert renamed.status_code == 403
    assert (await api.get("/api/tags")).status_code == 403


async def test_another_agent_keeps_what_it_had(db_session, with_key):  # noqa: F811
    _, key = await _make_agent(db_session, "Gewone agent")
    await db_session.commit()
    async with with_key(key) as client:
        assert (await client.get("/api/tags")).status_code == 200


# ---------------------------------------------------------------------------
# The tree
# ---------------------------------------------------------------------------


async def test_it_makes_renames_and_moves_under_its_own_name(
    db_session, agent, api, tree
):
    _, ezk, directie, _ = tree
    made = await api.post(
        "/api/organisatie",
        json={"naam": "DG Nieuw", "type": "directoraat_generaal"}
        | {"parent_id": str(ezk.id)},
    )
    assert made.status_code == 201, made.text
    dg = made.json()["id"]
    moved = await api.put(
        f"/api/organisatie/{directie.id}", json={"parent_id": dg, "naam": "Directie N"}
    )
    assert moved.status_code == 200, moved.text
    assert (moved.json()["parent_id"], moved.json()["naam"]) == (dg, "Directie N")

    actors = await db_session.scalars(
        select(Activity.actor_id).where(Activity.event_type.like("organisatie.%"))
    )
    assert set(actors) == {agent[0].id}
    # No lasting right of its own on what it made.
    grants = select(ResourcePermission).where(
        ResourcePermission.person_id == agent[0].id
    )
    assert (await db_session.scalars(grants)).all() == []


@pytest.mark.parametrize(
    ("bron", "status"), [("organogram_scrape", 200), ("tooi", 403), ("fcc_import", 403)]
)
async def test_what_a_register_decides_stays(db_session, api, tree, bron, status):
    tree[3].bron = bron
    await db_session.commit()
    response = await api.put(f"/api/organisatie/{tree[3].id}", json={"naam": "Anders"})
    assert response.status_code == status


async def test_it_names_no_manager_and_makes_no_loose_eenheid(api, tree, contact):
    bzk, _, directie, _ = tree
    url = f"/api/organisatie/{directie.id}"
    for response in (
        await api.put(url, json={"add_manager_ids": [str(contact.id)]}),
        await api.put(url, json={"parent_id": None}),
        await api.post(
            "/api/organisatie",
            json={"naam": "X", "type": "team", "parent_id": str(bzk.id)}
            | {"manager_id": str(contact.id)},
        ),
    ):
        assert response.status_code == 403, response.text


async def test_it_dissolves_only_what_is_empty(db_session, api, tree, contact):
    _, _, directie, team = tree
    await place(db_session, contact, team)
    await db_session.commit()
    end = {"geldig_tot": date.today().isoformat()}

    async def dissolve(org):
        return (await api.put(f"/api/organisatie/{org.id}", json=end)).status_code

    assert await dissolve(directie) == 403  # has a team
    assert await dissolve(team) == 403  # has someone in it
    [placement] = (await api.get(f"/api/people/{contact.id}/organisaties")).json()
    ended = await api.put(
        f"/api/people/{contact.id}/organisaties/{placement['id']}",
        json={"eind_datum": (date.today() - timedelta(days=1)).isoformat()},
    )
    assert ended.status_code == 200, ended.text
    assert await dissolve(team) == 200


async def test_it_does_not_dissolve_what_has_a_manager(db_session, api, tree):
    manager = await make_person(db_session, "Leidinggevende")
    await grant_role(db_session, manager, "unit_manager", tree[3])
    await db_session.commit()
    response = await api.put(
        f"/api/organisatie/{tree[3].id}",
        json={"geldig_tot": date.today().isoformat()},
    )
    assert response.status_code == 403


# ---------------------------------------------------------------------------
# People
# ---------------------------------------------------------------------------


def _in(org) -> dict:
    return {
        "organisatie_eenheid_id": str(org.id),
        "start_datum": date.today().isoformat(),
    }


async def test_it_adds_and_places_someone_by_name(api, tree):
    made = await api.post("/api/people", json={"naam": "Nieuwe Directeur"})
    assert made.status_code == 201, made.text
    url = f"/api/people/{made.json()['id']}"
    placed = await api.post(f"{url}/organisaties", json=_in(tree[2]))
    assert placed.status_code == 201, placed.text
    edited = await api.put(url, json={"functie": "directeur"})
    assert edited.status_code == 200, edited.text


@pytest.mark.parametrize("account", [True, False], ids=["account", "only an address"])
async def test_who_can_log_in_is_left_alone(db_session, api, tree, account):
    person = await make_person(db_session, "Collega", account=account)
    await place(db_session, person, tree[3])
    await db_session.commit()
    url = f"/api/people/{person.id}"
    [placement] = (await api.get(f"{url}/organisaties")).json()
    for response in (
        await api.post(f"{url}/organisaties", json=_in(tree[2])),
        await api.put(
            f"{url}/organisaties/{placement['id']}",
            json={"eind_datum": date.today().isoformat()},
        ),
        await api.put(url, json={"functie": "directeur"}),
    ):
        assert response.status_code == 403, response.text


async def test_it_gives_nobody_an_address_or_a_key(api, contact):
    address = {"naam": "Iemand", "email": "iemand@example.com"}
    for response in (
        await api.post("/api/people", json=address),
        await api.put(f"/api/people/{contact.id}", json=address),
        await api.post("/api/people", json={"naam": "Agent 2", "is_agent": True}),
    ):
        assert response.status_code == 403, response.text


async def test_it_does_not_place_itself(agent, api, tree):
    response = await api.post(
        f"/api/people/{agent[0].id}/organisaties", json=_in(tree[2])
    )
    assert response.status_code == 403


# ---------------------------------------------------------------------------
# Who gets the role
# ---------------------------------------------------------------------------


async def test_only_an_agent_gets_the_role_and_only_from_a_super_admin(db_session):
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    operator = await make_person(db_session, "Platformbeheerder")
    await grant_role(db_session, operator, "platform_admin")
    agent, _ = await _make_agent(db_session, "Nieuwe agent")

    async def assign(by, to) -> int:
        async with client_as(db_session, by) as client:
            response = await client.post(
                "/api/roles/assign",
                json={"person_id": str(to.id), "role_id": ORGANISATION_AGENT_ROLE},
            )
        return response.status_code

    assert await assign(admin, operator) == 400
    assert await assign(operator, agent) == 403
    assert await assign(admin, agent) == 200


async def test_the_role_gives_a_person_nothing(db_session, tree):
    """Without the key of an agent nothing would limit it to these routes."""
    person = await make_person(db_session, "Geen agent")
    await grant_role(db_session, person, ORGANISATION_AGENT_ROLE)
    async with client_as(db_session, person) as client:
        response = await client.put(
            f"/api/organisatie/{tree[3].id}", json={"naam": "Anders"}
        )
    assert response.status_code == 403
