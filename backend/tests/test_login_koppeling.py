"""A new login gets an existing profile back, only by hand of a super admin."""

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from bouwmeester.api.routes import auth
from bouwmeester.core import whitelist
from bouwmeester.core.auth import get_or_create_person
from bouwmeester.core.config import get_settings
from bouwmeester.models.access_request import AccessRequest
from bouwmeester.models.activity import Activity
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.schema.access_request import AccessRequestCreate
from tests.factories import client_as, grant_role, make_org, make_person, place

NEW = "anna.nieuw@example.com"
SUB = "sub-nieuw"


@pytest.fixture(autouse=True)
def _whitelist():
    old = whitelist._whitelist_active, whitelist._allowed_emails
    whitelist._whitelist_active, whitelist._allowed_emails = True, {"x@example.com"}
    auth._access_request_rate_limiter.clear()
    yield
    whitelist._whitelist_active, whitelist._allowed_emails = old


@pytest.fixture
async def old(db_session):
    person = await make_person(db_session, "Anna Test")
    await place(db_session, person, await make_org(db_session, "Team A"))
    db_session.add(WhitelistEmail(email=person.oidc_email))
    await db_session.flush()
    return person


@pytest.fixture
async def admin(db_session):
    person = await make_person(db_session, "Systeembeheer")
    await grant_role(db_session, person, "super_admin")
    return person


async def _request(db, oude_email=None, sub=SUB, email=NEW) -> AccessRequest:
    req = AccessRequest(
        email=email, naam="Anna van der Test", oude_email=oude_email, oidc_subject=sub
    )
    db.add(req)
    await db.flush()
    return req


async def _review(db, who, req, **data):
    async with client_as(db, who) as c:
        return await c.patch(
            f"/api/admin/access-requests/{req.id}", json={"action": "approve", **data}
        )


async def _listed(db, who, req) -> dict:
    async with client_as(db, who) as c:
        rows = (await c.get("/api/admin/access-requests")).json()
    return next(r for r in rows if r["id"] == str(req.id))


async def _login(db, email=NEW, sub=SUB):
    return await get_or_create_person(db, sub, email, "Anna Test", email_verified=True)


async def test_super_admin_links_the_new_login(db_session, old, admin):
    old_email, old_sub = old.oidc_email, old.oidc_subject
    req = await _request(db_session, old_email)
    [profile] = (await _listed(db_session, admin, req))["mogelijke_profielen"]
    assert profile["id"] == str(old.id) and profile["eenheden"] == ["Team A"]

    r = await _review(db_session, admin, req, koppel_person_id=str(old.id))
    assert r.status_code == 200, r.text
    assert (await _login(db_session)).id == old.id
    default = await db_session.scalar(
        select(PersonEmail.email).where(
            PersonEmail.person_id == old.id, PersonEmail.is_default
        )
    )
    assert default == NEW
    # The old login gets nothing any more: not in, and not this profile.
    assert whitelist.is_email_allowed(NEW)
    assert not whitelist.is_email_allowed(old_email)
    assert (await _login(db_session, old_email, old_sub)).id != old.id
    assert await db_session.scalar(
        select(Activity.id).where(Activity.event_type == "person.login_linked")
    )


async def test_an_address_alone_gives_nothing(db_session, old, admin):
    req = await _request(db_session, old.oidc_email)
    r = await _review(db_session, admin, req)
    assert r.status_code == 200
    assert (await _login(db_session)).id != old.id


async def test_platform_admin_sees_no_profiles_and_cannot_approve(db_session, old):
    infra = await make_person(db_session, "Platform")
    await grant_role(db_session, infra, "platform_admin")
    for address in (old.oidc_email, "onbekend@example.com"):
        req = await _request(
            db_session, address, sub=f"sub-{address}", email=f"n-{address}"
        )
        row = await _listed(db_session, infra, req)
        assert row["mogelijke_profielen"] == [] and row["alleen_systeembeheerder"]
        for extra in ({}, {"koppel_person_id": str(old.id)}):
            r = await _review(db_session, infra, req, **extra)
            assert r.status_code == 403
    plain = await _request(db_session)
    assert (await _review(db_session, infra, plain)).status_code == 200


async def test_only_a_profile_of_these_addresses(db_session, old, admin):
    other = await make_person(db_session, "Iemand Anders")
    req = await _request(db_session, old.oidc_email)
    r = await _review(db_session, admin, req, koppel_person_id=str(other.id))
    assert r.status_code == 409
    own = await _request(db_session, admin.oidc_email, sub="s2", email="b@example.com")
    r = await _review(db_session, admin, own, koppel_person_id=str(admin.id))
    assert r.status_code == 403
    assert not whitelist.is_email_allowed(NEW)


async def test_a_login_that_was_not_recorded_cannot_be_linked(db_session, old, admin):
    req = await _request(db_session, old.oidc_email, sub=None)
    r = await _review(db_session, admin, req, koppel_person_id=str(old.id))
    assert r.status_code == 409


async def test_new_address_already_on_the_old_profile(db_session, old, admin):
    """An admin added the new address before; nobody had to name the old one."""
    db_session.add(PersonEmail(person_id=old.id, email=NEW, is_default=False))
    req = await _request(db_session)
    [profile] = (await _listed(db_session, admin, req))["mogelijke_profielen"]
    r = await _review(db_session, admin, req, koppel_person_id=profile["id"])
    assert r.status_code == 200, r.text
    assert (await _login(db_session)).id == old.id


async def test_new_address_of_someone_else_is_refused(db_session, old, admin):
    other = await make_person(db_session, "Iemand Anders", account=False)
    db_session.add(PersonEmail(person_id=other.id, email=NEW, is_default=False))
    req = await _request(db_session, old.oidc_email)
    r = await _review(db_session, admin, req, koppel_person_id=str(old.id))
    assert r.status_code == 409


async def test_same_login_with_a_new_address_keeps_the_profile(db_session, old, admin):
    req = await _request(db_session, old.oidc_email, sub=old.oidc_subject)
    row = await _listed(db_session, admin, req)
    assert row["houdt_profiel"] and row["mogelijke_profielen"] == []
    assert (await _review(db_session, admin, req)).status_code == 200
    assert (await _login(db_session, sub=old.oidc_subject)).id == old.id


@pytest.mark.parametrize("verified", [True, False])
async def test_request_records_the_login_and_tells_nothing(
    db_session, old, monkeypatch, verified
):
    settings = get_settings().model_copy(update={"OIDC_ISSUER": "https://idp"})

    async def valid(*_):
        return True

    monkeypatch.setattr(auth, "validate_session_token", valid)
    answers = []
    for i, address in enumerate((old.oidc_email, "onbekend@example.com")):
        email = f"nieuw{i}@example.com"
        request = SimpleNamespace(
            session={
                "access_token": "t",
                "person_sub": f"sub-{i}",
                "person_email": email,
                "person_email_verified": verified,
            },
            client=SimpleNamespace(host="test"),
            headers={},
        )
        denied = await auth.auth_status(request, db=db_session, settings=settings)
        assert denied["access_denied"]
        answers.append(
            await auth.request_access(
                request,
                AccessRequestCreate(email=email, naam="A", oude_email=address),
                db=db_session,
                settings=settings,
            )
        )
        req = await db_session.scalar(
            select(AccessRequest).where(AccessRequest.email == email)
        )
        assert req.oude_email == address
        assert req.oidc_subject == (f"sub-{i}" if verified else None)
    assert answers[0] == answers[1]


async def test_session_of_the_old_login_ends(db_session, old, monkeypatch):
    settings = get_settings().model_copy(update={"OIDC_ISSUER": "https://idp"})

    async def valid(*_):
        return True

    monkeypatch.setattr(auth, "validate_session_token", valid)
    whitelist._allowed_emails = {old.oidc_email}
    session = {
        "access_token": "t",
        "person_sub": old.oidc_subject,
        "person_email": old.oidc_email,
        "person_db_id": str(old.id),
    }
    request = SimpleNamespace(session=session)
    status = await auth.auth_status(request, db=db_session, settings=settings)
    assert status["person"]["id"] == str(old.id)
    old.oidc_subject = SUB
    await db_session.flush()
    status = await auth.auth_status(request, db=db_session, settings=settings)
    assert not status["authenticated"] and session == {}
