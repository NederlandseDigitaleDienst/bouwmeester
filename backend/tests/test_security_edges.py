"""Small borders that no other file covers."""

from uuid import uuid4

import pytest
from pydantic import ValidationError
from starlette.requests import Request

from bouwmeester.core import auth
from bouwmeester.core.config import Settings
from bouwmeester.middleware import auth_required
from bouwmeester.models.lead import Lead
from bouwmeester.models.person import Person
from bouwmeester.schema.organisatie_eenheid import OrganisatieEenheidUpdate


@pytest.mark.parametrize(
    "given, kept",
    [
        ("https://www.example.nl", "https://www.example.nl"),
        ("www.example.nl", "https://www.example.nl"),
        ("  ", None),
        (None, None),
    ],
)
def test_a_website_is_a_web_address(given, kept):
    assert OrganisatieEenheidUpdate(website=given).website == kept


@pytest.mark.parametrize("given", ["javascript:alert(1)", "data:text/html,x", "//x.nl"])
def test_a_website_is_never_something_else(given):
    with pytest.raises(ValidationError):
        OrganisatieEenheidUpdate(website=given)


async def test_who_keeps_trying_keys_is_slowed_down():
    auth_required._wrong_keys.clear()
    answers = []

    async def send(message):
        if message["type"] == "http.response.start":
            answers.append(message["status"])

    def scope(address):
        return {
            "type": "http",
            "path": "/api/tasks",
            "headers": [(b"x-forwarded-for", address)],
            "client": ("10.0.0.1", 1),
        }

    for _ in range(21):
        await auth_required._reject_key(scope(b"192.0.2.1"), send)
    await auth_required._reject_key(scope(b"192.0.2.2"), send)
    auth_required._wrong_keys.clear()
    # The visitor behind another address notices nothing.
    assert answers == [401] * 20 + [429, 401]


async def test_a_lead_is_not_linked_to_what_is_not_there(client, db_session):
    lead = Lead(title="Vraag")
    db_session.add(lead)
    await db_session.flush()
    r = await client.post(f"/api/leads/{lead.id}/nodes", json={"node_id": str(uuid4())})
    assert r.status_code == 404


@pytest.mark.parametrize("active", [True, False])
async def test_a_profile_that_is_off_lets_nobody_in(db_session, monkeypatch, active):
    db_session.add(
        Person(
            naam="Test",
            oidc_subject="sub-off",
            oidc_email="off@example.nl",
            is_active=active,
        )
    )
    await db_session.flush()

    async def claims(_request, _settings):
        return {"sub": "sub-off", "email": "off@example.nl", "email_verified": True}

    monkeypatch.setattr(auth, "_validate_token", claims)
    request = Request(
        {"type": "http", "path": "/api/tasks", "headers": [], "session": {}}
    )
    settings = Settings(
        OIDC_ISSUER="https://login.example.nl", SESSION_SECRET_KEY="x" * 40
    )
    person = await auth._resolve_user(request, db_session, settings)
    assert (person is not None) is active
