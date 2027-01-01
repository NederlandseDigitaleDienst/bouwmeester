"""A personal key reads what its person sees, and does nothing else."""

import re
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from fastapi.routing import APIRoute
from sqlalchemy import select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from bouwmeester.core.api_key import hash_api_key
from bouwmeester.core.auth import _person_from_personal_key
from bouwmeester.core.database import get_db, request_session
from bouwmeester.core.personal_api_key import (
    MAX_KEYS,
    PERSON_KEY,
    READABLE,
    may_read,
)
from bouwmeester.models.activity import Activity
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.person import Person
from bouwmeester.models.personal_api_key import PersonalApiKey
from bouwmeester.models.tag import Tag
from bouwmeester.repositories.personal_api_key import PersonalApiKeyRepository
from tests.factories import client_as, grant_role, make_person
from tests.secret_world import MARKER
from tests.test_visibility import (  # noqa: F401 (fixtures)
    _queries,
    _url,
    fresh_app,
    outsider,
    secrets,
)

INVALID = {"detail": "Invalid API key"}


@pytest.fixture
async def with_key(fresh_app, db_session, monkeypatch):  # noqa: F811
    """A client per key. Nothing about logging in is replaced, unlike elsewhere.

    The middleware opens a session of its own, so it has to look inside the
    transaction of the test too.
    """
    sessions = async_sessionmaker(
        bind=await db_session.connection(),
        expire_on_commit=False,
        join_transaction_mode="create_savepoint",
    )
    monkeypatch.setattr("bouwmeester.core.database.async_session", sessions)

    async def _db():
        async with sessions() as session:
            yield request_session(session)

    fresh_app.dependency_overrides[get_db] = _db

    def client(key: str, **kwargs) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=fresh_app, raise_app_exceptions=False),
            base_url="http://test",
            headers={"Authorization": f"Bearer {key}"},
            **kwargs,
        )

    return client


async def _key_for(db: AsyncSession, person: Person) -> str:
    person.last_seen_at = datetime.now(UTC)
    _, key = await PersonalApiKeyRepository(db).create(person.id, "mailworks")
    await db.commit()
    return key


@pytest.fixture
async def anne(db_session):
    return await make_person(db_session, "Sleutelhouder")


@pytest.fixture
async def key(db_session, anne):
    return await _key_for(db_session, anne)


# ---------------------------------------------------------------------------
# What a key opens
# ---------------------------------------------------------------------------


def _routes(app) -> list[tuple[str, APIRoute]]:
    return [
        (method, route)
        for route in app.routes
        if isinstance(route, APIRoute)
        for method in route.methods
    ]


def test_a_key_opens_the_listed_routes_and_no_other(_test_app):
    """Also not a new route that looks like a listed one with an id."""
    opened = {
        f"{method} {route.path}"
        for method, route in _routes(_test_app)
        if may_read(method, _url(route, {}))
    }
    assert opened == {f"GET /api/{path}" for path in READABLE}


@pytest.mark.parametrize(
    "path",
    [
        "/api/people/export",
        "/api/leads/",
        "/api/leads\n",
        "/api/leads/../admin/users",
        "/api//leads",
        "/leads",
    ],
)
def test_a_path_that_looks_like_a_listed_one_stays_closed(path):
    assert not may_read("GET", path)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/leads"),
        ("DELETE", f"/api/leads/{uuid.UUID(int=1)}"),
        ("HEAD", "/api/leads"),
        ("GET", "/api/api-keys"),
        ("POST", "/api/api-keys"),
        ("GET", "/api/admin/users"),
        ("GET", "/api/export/corpus"),
        ("GET", "/api/smoelenboek/fotos"),
        ("GET", "/api/notifications"),
        ("GET", "/api/opdrachten"),
        ("POST", "/api/chat"),
    ],
)
async def test_the_rest_is_refused_also_for_an_admin(
    db_session, with_key, anne, method, path
):
    await grant_role(db_session, anne, "super_admin")
    async with with_key(await _key_for(db_session, anne)) as client:
        response = await client.request(method, path)
    assert response.status_code == 403


def _without_clock(text: str) -> str:
    """Where to go on next time depends on when you ask."""
    return re.sub(r'"volgende_sinds":"[^"]+"', "", text)


async def test_every_listed_route_answers_like_the_app_does(
    fresh_app,  # noqa: F811
    db_session,
    with_key,
    outsider,  # noqa: F811
    secrets,  # noqa: F811
):
    """Same answer as for the person logged in, without what is hidden."""
    _, hidden, pointing = secrets
    key = await _key_for(db_session, outsider)
    wrong, answered = [], 0
    only_for_keys = "/api/api-keys/current"
    async with (
        with_key(key) as client,
        client_as(db_session, outsider) as app_client,
    ):
        for method, route in _routes(fresh_app):
            if route.path.removeprefix("/api/") not in READABLE or method != "GET":
                continue
            if route.path == only_for_keys:
                continue
            for ids in (hidden, pointing):
                url = _url(route, ids)
                query = _queries(route, ids)[0]
                by_key = await client.get(url, params=query)
                in_app = await app_client.get(url, params=query)
                line = f"{url} {by_key.status_code} {in_app.status_code}"
                if by_key.status_code >= 500 or by_key.status_code in (401, 403):
                    # Refused in the app as well is fine, broken is not.
                    if by_key.status_code != in_app.status_code:
                        wrong.append(line)
                elif _without_clock(by_key.text) != _without_clock(in_app.text):
                    wrong.append(line)
                elif (
                    re.search(rf"{MARKER} \w", by_key.text)
                    and by_key.status_code != 422
                ):
                    wrong.append(f"{line} verborgen tekst")
                answered += by_key.status_code == 200
    assert not wrong, "\n".join(wrong)
    assert answered > len(READABLE)


async def test_searching_with_a_key_finds_no_opdracht(db_session, with_key, anne):
    """A key does not open the opdrachten, so not by way of the search either."""
    await grant_role(db_session, anne, "super_admin")
    db_session.add(
        Opdracht(titel="Sleutelzoekwoord", type="opdracht", begrotingsjaar=2026)
    )
    await db_session.flush()
    for params in ({}, {"result_types": "opdracht"}):
        query = {"q": "Sleutelzoekwoord", **params}
        async with client_as(db_session, anne) as app_client:
            in_app = await app_client.get("/api/search", params=query)
        assert in_app.json()["total"] == 1
        async with with_key(await _key_for(db_session, anne)) as client:
            by_key = await client.get("/api/search", params=query)
        assert by_key.status_code == 200
        assert by_key.json()["total"] == 0


async def test_an_admin_key_reads_every_listed_route(
    fresh_app,  # noqa: F811
    db_session,
    with_key,
    anne,
    secrets,  # noqa: F811
):
    """With rows in every table: no route writes while it reads."""
    _, hidden, _ = secrets
    await grant_role(db_session, anne, "super_admin")
    broken, seen = [], 0
    async with with_key(await _key_for(db_session, anne)) as client:
        for method, route in _routes(fresh_app):
            if route.path.removeprefix("/api/") not in READABLE or method != "GET":
                continue
            response = await client.get(
                _url(route, hidden), params=_queries(route, hidden)[0]
            )
            seen += MARKER in response.text
            # A 503 is the Kamer, which a test cannot reach.
            if response.status_code in (401, 403, 500):
                broken.append(f"{response.status_code} {route.path}")
    assert not broken
    assert seen > 30


async def test_the_transaction_of_a_key_cannot_write(with_key, anne, key):
    from bouwmeester.core import database

    async with database.async_session() as session:
        request = SimpleNamespace(scope={PERSON_KEY: anne.id})
        assert (await _person_from_personal_key(request, session)).id == anne.id
        session.add(Tag(name="mag niet"))
        with pytest.raises(DBAPIError, match="read-only transaction"):
            await session.flush()


# ---------------------------------------------------------------------------
# Whose key, and how long
# ---------------------------------------------------------------------------


async def test_a_key_is_its_person_whoever_else_is_logged_in(
    db_session, with_key, anne, key
):
    other = await make_person(db_session, "Ander")
    await db_session.commit()
    async with with_key(key, cookies={"bm_dev_person": str(other.id)}) as client:
        response = await client.get("/api/auth/me")
    assert response.json()["id"] == str(anne.id)


async def test_use_is_noted_and_does_not_count_as_being_seen(
    db_session, with_key, anne, key
):
    before = datetime.now(UTC) - timedelta(days=3)
    anne.last_seen_at = before
    await db_session.commit()
    async with with_key(key) as client:
        assert (await client.get("/api/leads")).status_code == 200
    await db_session.refresh(anne)
    assert anne.last_seen_at == before
    used = await db_session.scalar(select(PersonalApiKey.last_used_at))
    assert used is not None


@pytest.mark.parametrize(
    "change",
    [
        "none",
        "expired",
        "revoked",
        "inactive",
        "agent",
        "no_login",
        "long_ago",
        "whitelist",
        "unknown",
    ],
)
async def test_a_key_stops_when_its_person_cannot_log_in(
    db_session, with_key, anne, key, change, monkeypatch
):
    monkeypatch.setattr("bouwmeester.core.personal_api_key.is_dev_mode", lambda: False)
    now = datetime.now(UTC)
    if change == "expired":
        await db_session.execute(
            update(PersonalApiKey).values(expires_at=now - timedelta(seconds=1))
        )
    elif change == "revoked":
        await db_session.delete(await db_session.scalar(select(PersonalApiKey)))
    elif change == "inactive":
        anne.is_active = False
    elif change == "agent":
        anne.is_agent = True
    elif change == "no_login":
        anne.oidc_email = None
    elif change == "long_ago":
        anne.last_seen_at = now - timedelta(days=31)
    elif change == "whitelist":
        monkeypatch.setattr("bouwmeester.core.whitelist._whitelist_active", True)
        monkeypatch.setattr(
            "bouwmeester.core.whitelist._allowed_emails", {"iemand@example.nl"}
        )
    elif change == "unknown":
        key = key[:-1] + ("0" if key[-1] != "0" else "1")
    await db_session.commit()
    async with with_key(key) as client:
        response = await client.get("/api/leads")
    if change == "none":
        assert response.status_code == 200
    else:
        assert (response.status_code, response.json()) == (401, INVALID)


async def test_a_key_can_ask_until_when_it_works(db_session, with_key, anne, key):
    other = await PersonalApiKeyRepository(db_session).create(anne.id, "ander")
    other[0].expires_at = datetime.now(UTC) + timedelta(days=5)
    await db_session.commit()
    async with with_key(key) as client:
        answer = (await client.get("/api/api-keys/current")).json()
    mine = await db_session.scalar(
        select(PersonalApiKey).where(PersonalApiKey.naam == "mailworks")
    )
    assert set(answer) == {"naam", "expires_at", "login_needed_before"}
    assert answer["naam"] == "mailworks"
    assert datetime.fromisoformat(answer["expires_at"]) == mine.expires_at
    assert datetime.fromisoformat(
        answer["login_needed_before"]
    ) == anne.last_seen_at + timedelta(days=30)


async def test_without_a_key_there_is_no_current_one(db_session, anne, key):
    async with client_as(db_session, anne) as client:
        assert (await client.get("/api/api-keys/current")).status_code == 404


# ---------------------------------------------------------------------------
# Making, seeing and revoking
# ---------------------------------------------------------------------------


async def test_make_see_and_revoke_your_own(db_session, anne):
    async with client_as(db_session, anne) as client:
        made = await client.post("/api/api-keys", json={"naam": "  mailworks  "})
        assert made.status_code == 201, made.text
        assert made.headers["cache-control"] == "no-store"
        key = made.json()["api_key"]
        assert key.startswith("bmp_") and made.json()["naam"] == "mailworks"

        listed = await client.get("/api/api-keys")
        assert [k["hint"] for k in listed.json()] == [key[-4:]]
        assert key not in listed.text and hash_api_key(key) not in listed.text
        valid = datetime.fromisoformat(listed.json()[0]["expires_at"])
        assert timedelta(days=89) < valid - datetime.now(UTC) < timedelta(days=91)

        gone = await client.delete(f"/api/api-keys/{made.json()['id']}")
        assert gone.status_code == 204
        assert (await client.get("/api/api-keys")).json() == []
    events = (
        await db_session.scalars(
            select(Activity).where(Activity.event_type.like("personal_api_key.%"))
        )
    ).all()
    assert len(events) == 2
    assert not any(key in str(e.details) for e in events)


async def test_a_key_needs_a_name(db_session, anne):
    async with client_as(db_session, anne) as client:
        assert (
            await client.post("/api/api-keys", json={"naam": "  "})
        ).status_code == 422


async def test_there_is_a_maximum_of_working_keys(db_session, anne):
    async with client_as(db_session, anne) as client:
        for _ in range(MAX_KEYS):
            made = await client.post("/api/api-keys", json={"naam": "x"})
            assert made.status_code == 201
        full = await client.post("/api/api-keys", json={"naam": "x"})
    assert full.status_code == 409


async def test_an_agent_makes_no_personal_key(db_session):
    agent = await make_person(db_session, "Agent", account=False)
    agent.is_agent = True
    await db_session.flush()
    async with client_as(db_session, agent) as client:
        made = await client.post("/api/api-keys", json={"naam": "x"})
    assert made.status_code == 403


async def test_nobody_reaches_the_key_of_another(db_session, anne, key):
    other = await make_person(db_session, "Ander")
    key_id = await db_session.scalar(select(PersonalApiKey.id))
    async with client_as(db_session, other) as client:
        assert (await client.get("/api/api-keys")).json() == []
        assert (await client.delete(f"/api/api-keys/{key_id}")).status_code == 404
        assert (await client.get("/api/admin/api-keys")).status_code == 403
        assert (await client.delete(f"/api/admin/api-keys/{key_id}")).status_code == 403
    assert await db_session.scalar(select(PersonalApiKey.id)) == key_id


async def test_an_admin_sees_and_revokes_any_key(db_session, anne, key):
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    async with client_as(db_session, admin) as client:
        listed = (await client.get("/api/admin/api-keys")).json()
        assert [(k["person_naam"], k["naam"]) for k in listed] == [
            ("Sleutelhouder", "mailworks")
        ]
        assert "api_key" not in listed[0] and "key_hash" not in listed[0]
        gone = await client.delete(f"/api/admin/api-keys/{listed[0]['id']}")
        assert gone.status_code == 204
        assert (await client.get("/api/admin/api-keys")).json() == []


async def test_a_key_does_not_move_along_in_a_merge(db_session, anne, key):
    """It would suddenly read as someone with other rights."""
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    target = await make_person(db_session, "Doel")
    async with client_as(db_session, admin) as client:
        merged = await client.post(
            "/api/people/merge",
            json={"source_ids": [str(anne.id)], "target_id": str(target.id)},
        )
    assert merged.status_code == 200, merged.text
    assert await db_session.scalar(select(PersonalApiKey.id)) is None
