"""Onboarding around a placement: no useless team question, the photo question
as soon as the team is there, and one reminder in the smoelenboek.
"""

import time
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from bouwmeester.api.routes.auth import auth_status
from bouwmeester.core.auth import get_or_create_person
from bouwmeester.core.config import get_settings
from bouwmeester.models.access_request import AccessRequest
from bouwmeester.models.kring import Kring, KringEenheid
from bouwmeester.models.notification import Notification
from bouwmeester.models.onboarding_dismissal import OnboardingDismissal
from bouwmeester.models.org_placement_request import OrgPlacementRequest
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid as Org
from bouwmeester.models.person_foto import PersonFoto
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.services.app_gebruik import today_nl, used_recently, wipe_old
from tests.factories import client_as, grant_role, make_org, make_person, place

ONBOARDING = "/api/auth/onboarding"
MIJN = "/api/smoelenboek/mijn"


@pytest.fixture
async def team(db_session):
    """A team in a circle."""
    ministerie = await make_org(db_session, "Ministerie A", "ministerie")
    team = await make_org(db_session, "Team K1", "team", ministerie)
    kring = Kring(naam="Kring K", slug="kring-k")
    db_session.add(kring)
    await db_session.flush()
    db_session.add(
        KringEenheid(
            kring_id=kring.id, organisatie_eenheid_id=team.id, met_subeenheden=True
        )
    )
    await db_session.flush()
    return team


def _session(person) -> dict:
    """A session that was opened before anything happened to the person."""
    return {
        "webauthn_session": True,
        "webauthn_created_at": time.time(),
        "person_db_id": str(person.id),
        "person_email": "",
        "person_name": "Naam, van buiten",
        "onboarding_features": [],
        "is_admin_checked_at": time.time(),
    }


async def _status(db, session) -> dict:
    result = await auth_status(
        SimpleNamespace(session=session), db=db, settings=get_settings()
    )
    assert result["authenticated"], result
    return result["person"]


def _keys(person: dict) -> list[str]:
    return [f["key"] for f in person["onboarding_features"]]


async def _requests(db, person) -> int:
    return await db.scalar(
        select(func.count())
        .select_from(OrgPlacementRequest)
        .where(OrgPlacementRequest.person_id == person.id)
    )


async def test_placed_person_needs_no_eenheid(db_session, team):
    person = await make_person(db_session, "Al Geplaatst")
    await place(db_session, person, team)
    async with client_as(db_session, person) as c:
        r = await c.post(ONBOARDING, json={"naam": "Al G.", "functie": "adviseur"})
    assert r.status_code == 200, r.text
    assert (person.naam, person.functie) == ("Al G.", "adviseur")
    assert await _requests(db_session, person) == 0


async def test_person_without_team_must_choose_one(db_session, team):
    person = await make_person(db_session, "Nog Nergens")
    person.functie = None
    await db_session.flush()
    async with client_as(db_session, person) as c:
        r = await c.post(ONBOARDING, json={"naam": "N", "functie": "adviseur"})
        assert r.status_code == 422
        assert person.functie is None
        r = await c.post(
            ONBOARDING,
            json={
                "naam": "N",
                "functie": "adviseur",
                "organisatie_eenheid_id": str(team.id),
            },
        )
        assert r.status_code == 200, r.text
    assert await _requests(db_session, person) == 1


async def test_photo_question_comes_up_in_an_open_session(db_session, team):
    person = await make_person(db_session, "Net Goedgekeurd")
    session = _session(person)
    status = await _status(db_session, session)
    assert status["needs_placement"] and "naam_en_foto" not in _keys(status)

    await place(db_session, person, team)
    session["is_admin_checked_at"] -= 61
    status = await _status(db_session, session)
    assert "naam_en_foto" in _keys(status)
    assert [e["naam"] for e in status["eenheden"]] == ["Team K1"]
    assert status["naam"] == "Net Goedgekeurd"

    # "Later" holds for the rest of the session.
    session["onboarding_dismissed"] = ["naam_en_foto"]
    session["is_admin_checked_at"] -= 61
    assert "naam_en_foto" not in _keys(await _status(db_session, session))


async def test_known_end_date_is_still_a_placement(db_session, team):
    person = await make_person(db_session, "Tijdelijk Hier")
    await place(db_session, person, team)
    placement = await db_session.scalar(
        select(PersonOrganisatieEenheid).where(
            PersonOrganisatieEenheid.person_id == person.id
        )
    )
    placement.eind_datum = date.today() + timedelta(days=30)
    await db_session.flush()
    assert not (await _status(db_session, _session(person)))["needs_placement"]
    placement.eind_datum = date.today() - timedelta(days=1)
    await db_session.flush()
    assert (await _status(db_session, _session(person)))["needs_placement"]


async def test_reminder_until_closed(db_session, team):
    person = await make_person(db_session, "Zonder Foto")
    await place(db_session, person, team)
    async with client_as(db_session, person) as c:
        # Going on without a photo is an answer for the step, not for good.
        r = await c.put(f"{MIJN}/keuze", json={"alleen_rol_tonen": False})
        assert r.json()["foto_herinnering"] is True
        r = await c.post(
            f"{ONBOARDING}/dismiss",
            json={"feature_key": "foto_herinnering", "permanent": True},
        )
        assert r.status_code == 200, r.text
        assert (await c.get(MIJN)).json()["foto_herinnering"] is False


@pytest.mark.parametrize("why", ["niet_meer_tonen", "foto", "geen_kring"])
async def test_no_reminder(db_session, team, why):
    person = await make_person(db_session, "Iemand")
    if why != "geen_kring":
        await place(db_session, person, team)
    if why == "niet_meer_tonen":
        db_session.add(
            OnboardingDismissal(person_id=person.id, feature_key="naam_en_foto")
        )
    if why == "foto":
        db_session.add(
            PersonFoto(
                person_id=person.id,
                blob_key="x",
                toestemming_tekst="t",
                toestemming_versie="v",
                bereik={},
            )
        )
    await db_session.flush()
    async with client_as(db_session, person) as c:
        assert (await c.get(MIJN)).json()["foto_herinnering"] is False


@pytest.mark.parametrize(
    ("status", "verified", "expected"),
    [
        ("approved", True, "Anna van der Test"),
        ("denied", True, "Anna Test"),
        ("approved", False, "Anna Test"),
    ],
)
async def test_new_profile_takes_the_name_from_the_access_request(
    db_session, status, verified, expected
):
    """The login leaves out "van der"; the person wrote it in their request."""
    db_session.add(
        AccessRequest(
            email="anna.test@example.com", naam=" Anna van der Test ", status=status
        )
    )
    await db_session.flush()
    login = ("sub-anna", "Anna.Test@example.com", "Anna Test")
    person = await get_or_create_person(db_session, *login, email_verified=verified)
    assert person.naam == expected

    # A name someone changed afterwards stays, whatever the login says.
    person.naam = "A. van der Test"
    await db_session.flush()
    again = await get_or_create_person(db_session, *login, email_verified=verified)
    assert again.id == person.id and again.naam == "A. van der Test"


async def test_merging_the_old_profile_into_the_new_login_keeps_the_login(
    db_session, team
):
    """Someone with a new login: everything of the old profile moves along, and
    the next login lands on it. The other way around would lose the login."""
    old = await make_person(db_session, "Oud Adres")
    await place(db_session, old, team)
    admin = await make_person(db_session, "Beheer")
    await grant_role(db_session, admin, "super_admin")
    login = ("sub-nieuw", "nieuw@example.com", "Oud Adres")
    new = await get_or_create_person(db_session, *login, email_verified=True)
    async with client_as(db_session, admin) as c:
        r = await c.post(
            "/api/people/merge",
            json={"target_id": str(new.id), "source_ids": [str(old.id)]},
        )
    assert r.status_code == 200, r.text
    again = await get_or_create_person(db_session, *login, email_verified=True)
    assert again.id == new.id
    assert not (await _status(db_session, _session(new)))["needs_placement"]


# --- The app on someone's phone ---


async def test_opening_the_app_settles_the_suggestion(db_session, team):
    person = await make_person(db_session, "App Gebruiker")
    await place(db_session, person, team)
    session = _session(person) | {"onboarding_features": None}
    assert "app" in _keys(await _status(db_session, session))

    async with client_as(db_session, person) as c:
        r = await c.post("/api/auth/app-geopend", json={})
    assert r.status_code == 200, r.text
    assert person.app_geopend_op == today_nl()

    session["onboarding_features"] = None
    status = await _status(db_session, session)
    assert "app" not in _keys(status)
    assert status["app_geopend_op"] == today_nl().isoformat()


async def test_day_of_the_app_is_wiped_after_90_days(db_session):
    old = await make_person(db_session, "Lang Geleden")
    recent = await make_person(db_session, "Net Nog")
    old.app_geopend_op = today_nl() - timedelta(days=91)
    recent.app_geopend_op = today_nl() - timedelta(days=90)
    await db_session.flush()
    assert not used_recently(old.app_geopend_op)
    assert used_recently(recent.app_geopend_op)

    assert await wipe_old(db_session) == 1
    await db_session.refresh(old)
    await db_session.refresh(recent)
    assert old.app_geopend_op is None
    assert recent.app_geopend_op is not None


async def test_only_a_super_admin_sees_who_uses_the_app(db_session, team):
    person = await make_person(db_session, "App Gebruiker")
    person.app_geopend_op = today_nl()
    await place(db_session, person, team)
    boss = await make_person(db_session, "Systeembeheerder")
    await grant_role(db_session, boss, "super_admin")
    local = await make_person(db_session, "Beheerder Ministerie")
    await place(db_session, local, team)
    await grant_role(db_session, local, "ministry_admin", team)

    async def seen_by(viewer):
        async with client_as(db_session, viewer) as c:
            r = await c.get("/api/admin/users?limit=1000")
            detail = await c.get(f"/api/people/{person.id}")
        assert "app_geopend_op" not in detail.json()
        if r.status_code == 403:
            return None
        return {p["id"]: p["app_geopend_op"] for p in r.json()}.get(str(person.id))

    assert await seen_by(boss) == today_nl().isoformat()
    assert await seen_by(local) is None
    assert await seen_by(person) is None


# --- Is this still right? ---

KLOPT = f"{ONBOARDING}/klopt-dit"


async def test_confirming_is_asked_once(db_session, team):
    boss = await make_person(db_session, "Lei Ding")
    await grant_role(db_session, boss, "unit_manager", team)
    person = await make_person(db_session, "Al Hier")
    person.functie = "adviseur"
    await place(db_session, person, team)
    session = _session(person) | {"onboarding_features": None}
    assert "klopt_dit" in _keys(await _status(db_session, session))

    async with client_as(db_session, person) as c:
        data = (await c.get(KLOPT)).json()
        assert data == {
            "functie": "adviseur",
            "teams": [{"naam": "Team K1", "leidinggevenden": ["Lei Ding"]}],
        }
        r = await c.post(KLOPT, json={"functie": "Uitvinder"})
    assert r.status_code == 200, r.text
    assert person.functie == "Uitvinder"
    assert await db_session.scalar(select(func.count(Notification.id))) == 0
    session["onboarding_features"] = None
    assert "klopt_dit" not in _keys(await _status(db_session, session))


async def test_who_leads_a_team_answers_to_who_leads_above_it(db_session, team):
    minister = await make_person(db_session, "Boven Aan")
    await grant_role(
        db_session, minister, "unit_manager", await db_session.get(Org, team.parent_id)
    )
    boss = await make_person(db_session, "Lei Ding")
    await grant_role(db_session, boss, "unit_manager", team)
    await place(db_session, boss, team)
    async with client_as(db_session, boss) as c:
        teams = (await c.get(KLOPT)).json()["teams"]
    assert teams == [{"naam": "Team K1", "leidinggevenden": ["Boven Aan"]}]


async def test_wrong_leader_goes_to_an_admin_and_changes_nothing(db_session, team):
    admin = await make_person(db_session, "Systeembeheerder")
    await grant_role(db_session, admin, "super_admin")
    boss = await make_person(db_session, "Lei Ding")
    await grant_role(db_session, boss, "unit_manager", team)
    person = await make_person(db_session, "Al Hier")
    await place(db_session, person, team)
    async with client_as(db_session, person) as c:
        await c.post(
            KLOPT,
            json={
                "functie": "adviseur",
                "leidinggevende_klopt_niet": True,
                "wie_wel": "Iemand Anders",
            },
        )
        teams = (await c.get(KLOPT)).json()["teams"]
    assert teams[0]["leidinggevenden"] == ["Lei Ding"]
    sent = (await db_session.scalars(select(Notification))).all()
    assert [n.person_id for n in sent] == [admin.id]
    assert "Iemand Anders" in sent[0].message and "Team K1" in sent[0].message
