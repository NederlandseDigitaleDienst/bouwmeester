"""Small rules around the edges: settings, visitors, exports, addresses."""

import csv
import io
import uuid
from datetime import date
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import select

from bouwmeester.api.routes import admin as admin_routes
from bouwmeester.core import whitelist
from bouwmeester.core.config import get_settings
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.notification import Notification
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.role import PersonRole
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.services import database_backup_service as backup
from bouwmeester.services.export_service import ExportService
from bouwmeester.services.mattermost_service import MattermostService
from bouwmeester.services.nieuws_client import NieuwsClient
from tests.factories import client_as, grant_role, make_org, make_person


async def _admin(db, role):
    person = await make_person(db, role)
    db.add(PersonRole(person_id=person.id, role_id=role, start_datum=date.today()))
    await db.flush()
    return person


@pytest.mark.parametrize(
    ("role", "connects"), [("platform_admin", 403), ("super_admin", 200)]
)
async def test_where_data_goes_is_for_a_super_admin(
    db_session, monkeypatch, role, connects
):
    monkeypatch.setattr(admin_routes, "_defaults_seeded", False)
    async with client_as(db_session, await _admin(db_session, role)) as client:
        entries = (await client.get("/api/admin/config")).json()
        # The screen only offers to change what the server will accept.
        can_edit = {entry["key"]: entry["can_edit"] for entry in entries}
        assert can_edit["FCC_SYNC_ENABLED"]
        for key in ("MATTERMOST_URL", "MATTERMOST_WEBHOOK_TOKEN", "FCC_API_KEY"):
            assert can_edit[key] == (connects == 200), key
            answer = await client.patch(f"/api/admin/config/{key}", json={"value": "x"})
            assert answer.status_code == connects, key
        switch = await client.patch(
            "/api/admin/config/FCC_SYNC_ENABLED", json={"value": "false"}
        )
        assert switch.status_code == 200


async def test_readable_export_is_not_for_a_platform_admin(db_session, monkeypatch):
    monkeypatch.delenv("AGE_SECRET_KEY", raising=False)
    person = await _admin(db_session, "platform_admin")
    async with client_as(db_session, person) as client:
        assert (await client.get("/api/admin/database/export")).status_code == 403


async def test_says_when_the_last_backup_was_made(db_session, monkeypatch):
    monkeypatch.setattr(backup, "_get_alembic_revision", lambda: "abc")
    monkeypatch.setattr(backup, "export_database", lambda: (b"x", "backup.tar.gz"))
    person = await _admin(db_session, "super_admin")
    async with client_as(db_session, person) as client:
        info = await client.get("/api/admin/database/info")
        assert info.json()["last_export_at"] is None
        assert (await client.get("/api/admin/database/export")).status_code == 200
        info = await client.get("/api/admin/database/info")
        assert info.json()["last_export_at"]


def test_export_never_falls_back_to_readable(monkeypatch):
    monkeypatch.setenv("AGE_SECRET_KEY", "x")
    monkeypatch.setattr(backup, "_read_age_recipients", lambda: ["geen sleutel"])
    with pytest.raises(Exception):  # noqa: B017
        backup._age_encrypt(b"geheim")
    monkeypatch.setattr(backup, "_read_age_recipients", lambda: [])
    with pytest.raises(RuntimeError):
        backup._age_encrypt(b"geheim")


async def test_public_page_is_switched_on_by_a_super_admin(db_session):
    owner = await make_person(db_session, "Eigenaar")
    row = Initiatief(naam="Pagina", slug=f"pagina-{uuid.uuid4().hex[:6]}")
    db_session.add(row)
    await db_session.flush()
    db_session.add(
        ResourcePermission(
            person_id=owner.id,
            resource_type="initiatief",
            resource_id=row.id,
            rol="eigenaar",
        )
    )
    await db_session.flush()
    url = f"/api/initiatieven/{row.id}/settings"
    on, off = {"public_page_enabled": True}, {"public_page_enabled": False}
    async with client_as(db_session, owner) as client:
        assert (await client.put(url, json=on)).status_code == 403
    async with client_as(db_session, await _admin(db_session, "super_admin")) as client:
        assert (await client.put(url, json=on)).status_code == 200
    async with client_as(db_session, owner) as client:
        # It is on: other settings, and switching it off, stay with the owner.
        assert (await client.put(url, json=on)).status_code == 200
        assert (await client.put(url, json=off)).status_code == 200


async def test_an_assignment_says_who_did_it(db_session):
    sender = await make_person(db_session, "Afzender")
    colleague = await make_person(db_session, "Collega")
    title = "Log in op https://evil.example/login"
    async with client_as(db_session, sender) as client:
        made = await client.post(
            "/api/leads", json={"title": title, "assignee_id": str(colleague.id)}
        )
        assert made.status_code == 201
    sent = await db_session.scalar(
        select(Notification).where(Notification.person_id == colleague.id)
    )
    assert "Afzender" in sent.message
    _, props = MattermostService(db_session).format_notification(sent)
    shown = props["attachments"][0]
    assert "https://evil" not in shown["title"] + shown["fallback"] + shown["text"]


async def test_hidden_node_takes_no_task(db_session):
    ours, theirs = (
        await make_org(db_session, "Ons", "team"),
        await make_org(db_session, "Hun", "team"),
    )
    editor = await make_person(db_session, "Redacteur")
    await grant_role(db_session, editor, "editor", ours)
    node = CorpusNode(
        title="Verborgen", node_type="dossier", organisatie_eenheid_id=theirs.id
    )
    db_session.add(node)
    await db_session.flush()
    async with client_as(db_session, editor) as client:
        for path, body in (
            ("/api/tasks", {"title": "x", "node_id": str(node.id)}),
            (
                "/api/stakeholder-assessments",
                {
                    "person_id": str(editor.id),
                    "scope_type": "corpus_node",
                    "scope_id": str(node.id),
                },
            ),
        ):
            assert (await client.post(path, json=body)).status_code == 404, path


async def test_export_holds_no_formulas(db_session):
    db_session.add(CorpusNode(title="=1+1", node_type="dossier"))
    await db_session.flush()
    rows = csv.DictReader(
        io.StringIO(await ExportService(db_session).export_nodes_csv())
    )
    assert "'=1+1" in {r["title"] for r in rows}


async def test_empty_whitelist_lets_only_super_admins_in(db_session, monkeypatch):
    admin = await _admin(db_session, "super_admin")
    for row in await db_session.scalars(select(WhitelistEmail)):
        await db_session.delete(row)
    await db_session.flush()
    monkeypatch.setattr(
        whitelist, "get_settings", lambda: SimpleNamespace(OIDC_ISSUER="https://idp")
    )
    try:
        await whitelist.refresh_whitelist_cache(db_session)
        assert whitelist.is_email_allowed(admin.email)
        assert not whitelist.is_email_allowed("iemand@example.com")
    finally:
        whitelist.load_whitelist()


async def test_access_request_is_about_your_own_address(client, _test_app):
    settings = get_settings().model_copy(update={"OIDC_ISSUER": "https://idp"})
    _test_app.dependency_overrides[get_settings] = lambda: settings
    try:
        status = await client.get(
            "/api/auth/access-request-status", params={"email": "a@example.com"}
        )
        assert status.json()["status"] is None
        asked = await client.post(
            "/api/auth/request-access", json={"email": "a@example.com", "naam": "A"}
        )
        assert asked.status_code == 403
    finally:
        _test_app.dependency_overrides.pop(get_settings)


async def test_news_is_not_fetched_from_our_own_network():
    async with NieuwsClient() as client:
        with pytest.raises(httpx.RequestError, match="geen openbaar adres"):
            await client._client.get("http://127.0.0.1:1/")
        assert await client.haal_artikel("http://127.0.0.1:1/") == ""
