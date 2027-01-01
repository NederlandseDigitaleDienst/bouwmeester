"""The weekly message about leads: seldom, small, and only what someone may see."""

from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select

from bouwmeester.core.visibility import VIEWER_KEY
from bouwmeester.models.absence import Absence
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.weekbericht import MISLUKT, OVERZICHT, UITLEG, Weekbericht
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.repositories.lead_column import LeadColumnRepository
from bouwmeester.services import weekbericht
from tests.factories import client_as, grant_role, make_person

# A Monday, half past nine in Amsterdam.  Logins in a test are of today, so the
# clock of "could log in now" is not moved along.
MAANDAG = datetime(2027, 3, 1, 8, 30, tzinfo=UTC)


class FakeMattermost:
    sent: list[tuple] = []
    works = True
    there = True

    def __init__(self, _db=None):
        pass

    async def is_enabled(self):
        return True

    async def get_bot_user_id(self):
        return "bot" if self.there else None

    async def send_dm(self, person_id, text, props=None):
        if self.works:
            self.sent.append((person_id, text))
        return self.works

    async def close(self):
        pass


@pytest.fixture
async def world(db_session, monkeypatch):
    db = db_session
    FakeMattermost.sent, FakeMattermost.works = [], True
    FakeMattermost.there = True
    config = {"LEADS_WEEKBERICHT_ENABLED": "true"}

    class Session:
        async def __aenter__(self):
            return db

        async def __aexit__(self, *_):
            db.info.pop(VIEWER_KEY, None)

    async def _config(_db):
        return config

    monkeypatch.setattr(weekbericht, "async_session", Session)
    monkeypatch.setattr(weekbericht, "MattermostService", FakeMattermost)
    monkeypatch.setattr(weekbericht, "_load_mattermost_config", _config)

    class World:
        async def add(self, row):
            db.add(row)
            await db.flush()
            return row

        async def person(self, naam):
            person = await make_person(db, naam)
            person.oidc_email = person.email
            person.last_seen_at = datetime.now(UTC)
            await self.add(WhitelistEmail(email=person.email))
            await self.add(
                MattermostUser(
                    person_id=person.id,
                    mattermost_user_id=person.id.hex[:26],
                    mattermost_username=f"u{person.id.hex[:8]}",
                )
            )
            return person

        async def role(self, person, initiatief, rol="eigenaar"):
            await self.add(
                ResourcePermission(
                    person_id=person.id,
                    resource_type="initiatief",
                    resource_id=initiatief.id,
                    rol=rol,
                )
            )

        async def lead(self, title, weeks, **kwargs):
            kwargs.setdefault("assignee_id", self.owner.id)
            kwargs.setdefault("initiatief_id", self.initiatief.id)
            kwargs.setdefault("stage", "verkennen")
            return await self.add(
                Lead(
                    title=title,
                    created_at=MAANDAG - timedelta(weeks=weeks, hours=1),
                    **kwargs,
                )
            )

        async def round(self, week=0, **shift):
            FakeMattermost.sent.clear()
            result = await weekbericht.verstuur_ronde(
                MAANDAG + timedelta(weeks=week, **shift)
            )
            self.sent = [t for p, t in FakeMattermost.sent if p == self.owner.id]
            return result

        async def text(self, week=0, **shift):
            await self.round(week, **shift)
            assert len(self.sent) <= 1
            return self.sent[0] if self.sent else ""

    w = World()
    w.config, w.db = config, db
    w.owner = await w.person("Eigenaar")
    w.initiatief = await w.add(Initiatief(naam="Mijn initiatief"))
    await LeadColumnRepository(db).seed_defaults(w.initiatief.id)
    await w.role(w.owner, w.initiatief)
    return w


async def test_starts_with_an_explanation_then_recent_then_older(world):
    for weeks in (3, 4, 5, 30, 40):
        await world.lead(f"Lead van {weeks}", weeks)

    first = await world.text()
    assert first == weekbericht.uitleg_tekst()
    assert "Lead van" not in first

    second = await world.text(week=1)
    assert second.startswith("Twee leads wachten op jou.")
    # Six weeks back from here the lead of five weeks just counts.
    assert "Lead van 3" in second and "Lead van 4" in second
    assert "Lead van 5" not in second

    # What was asked last week stays away, and older ones have to wait.
    assert await world.text(week=2) == ""

    fourth = await world.text(week=3)
    assert fourth.startswith("Drie leads wachten op jou.")
    assert all(f"Lead van {n}" in fourth for n in (5, 30, 40))

    # Nothing new to ask for, so nothing is sent.
    assert await world.text(week=4) == ""
    # Four weeks after the first question it may come back.
    assert "Lead van 3" in await world.text(week=5)


async def test_one_message_a_week_and_only_on_monday_morning(world):
    await world.lead("Stil", 4)
    assert await world.round(hours=-2) == 0
    assert await world.round(hours=5) == 0
    assert await world.round(days=2) == 0
    await world.round()
    assert len(world.sent) == 1
    for shift in ({"minutes": 15}, {"days": 1}):
        await world.round(**shift)
        assert world.sent == []


async def test_nothing_waits_then_not_even_the_explanation(world):
    await world.lead("Vers", 1)
    await world.lead("Gepland", 9, next_action_date=date(2027, 6, 1))
    await world.lead("Geparkeerd", 9, stage="koelkast")
    await world.lead("Van een ander", 9, assignee_id=(await world.person("Ander")).id)
    bewogen = await world.lead("Gisteren gebeld", 9)
    await world.add(
        LeadActivity(
            lead_id=bewogen.id, content="x", created_at=MAANDAG - timedelta(days=1)
        )
    )
    assert await world.text() == ""


async def test_off_sends_nothing(world):
    await world.lead("Stil", 4)
    world.config["LEADS_WEEKBERICHT_ENABLED"] = "false"
    assert await world.round() is None
    assert world.sent == []


async def test_who_is_away_or_did_not_log_in_gets_nothing(world, db_session):
    await world.lead("Stil", 4)
    away = await world.add(
        Absence(
            person_id=world.owner.id,
            start_date=date(2027, 2, 26),
            end_date=date(2027, 3, 5),
        )
    )
    assert await world.text() == ""
    await db_session.delete(away)
    world.owner.last_seen_at = datetime.now(UTC) - timedelta(days=60)
    await db_session.flush()
    assert await world.text() == ""
    world.owner.last_seen_at = datetime.now(UTC)
    await db_session.flush()
    assert await world.text()


async def _in(world, weeks_ago=10):
    """Past the building up."""
    await world.add(
        Weekbericht(
            person_id=world.owner.id,
            soort=UITLEG,
            leads=[],
            verstuurd_op=MAANDAG - timedelta(weeks=weeks_ago),
        )
    )


async def test_only_leads_someone_may_see(world):
    await _in(world)
    hidden = await world.add(Initiatief(naam="Geheim"))
    await LeadColumnRepository(world.db).seed_defaults(hidden.id)
    await world.lead("Geheime lead", 4, initiatief_id=hidden.id)
    assert await world.text() == ""


async def test_parts_can_be_turned_off(world):
    await _in(world)
    await world.lead("Stille lead", 4)
    await world.lead("Actielead", 4, next_action_date=date(2027, 2, 3))
    await world.lead("Weeslead", 4, assignee_id=None)
    async with client_as(world.db, world.owner) as client:
        url = "/api/mattermost/weekbericht"
        assert (await client.get(url)).json()["stilstand"] is True
        seen = {}
        for off in ("stilstand", "acties", "zonder_eigenaar"):
            r = await client.put(url, json={off: False})
            assert r.status_code == 200 and r.json()[off] is False
            bericht = await weekbericht.stel_samen(world.db, world.owner, now=MAANDAG)
            leads = [v.lead for v in bericht.vragen] + bericht.zonder_eigenaar
            seen[off] = {lead.title for lead in leads}
        assert seen == {
            "stilstand": {"Actielead", "Weeslead"},
            "acties": {"Stille lead", "Weeslead"},
            "zonder_eigenaar": {"Stille lead", "Actielead"},
        }
        await client.put(
            url, json={"stilstand": False, "acties": False, "zonder_eigenaar": False}
        )
    assert await world.text() == ""


async def test_the_text_of_the_message(world):
    await _in(world)
    lead = await world.lead(
        "Kans [klik](https://evil.example) @channel",
        4,
        next_action="Bellen met *Jansen*",
        next_action_date=date(2027, 2, 3),
    )
    for n in range(4):
        await world.lead(f"Wees {n}", 5 + n, assignee_id=None)
    text = await world.text()
    assert text.startswith("Eén lead wacht op jou.")
    assert "De actie van 3 februari staat nog open: Bellen met \\*Jansen\\*" in text
    assert "https://evil.example" not in text and "@\u200bchannel" in text
    for antwoord in ("actueel", "parkeren", "sluiten"):
        assert f"/leads?lead={lead.id}&antwoord={antwoord})" in text
    assert "Nog geen verantwoordelijke in jouw initiatief hebben: " in text
    assert "Wees 0" in text and "Wees 1" in text and "en nog 2." in text
    assert "/instellingen#weekbericht" in text


async def test_not_sent_again_when_mattermost_did_not_answer(world, db_session):
    await world.lead("Stil", 3)
    FakeMattermost.there = False
    await world.round()
    kinds = select(func.array_agg(Weekbericht.soort)).where(
        Weekbericht.person_id == world.owner.id
    )
    assert await db_session.scalar(kinds) is None

    FakeMattermost.there, FakeMattermost.works = True, False
    await world.round(minutes=15)
    assert await db_session.scalar(kinds) == [MISLUKT]
    FakeMattermost.works = True
    assert await world.text(minutes=30) == ""
    # Next week it begins with the explanation after all.
    assert await world.text(week=1) == weekbericht.uitleg_tekst()
    assert "Stil" in await world.text(week=2)
    assert sorted(await db_session.scalar(kinds)) == [MISLUKT, OVERZICHT, UITLEG]


async def test_an_example_goes_to_yourself_also_when_off(world):
    world.config["LEADS_WEEKBERICHT_ENABLED"] = "false"
    await world.lead("Stil", 60)
    async with client_as(world.db, world.owner) as client:
        r = await client.post("/api/mattermost/weekbericht/voorbeeld")
    assert r.status_code == 200, r.text
    [(to, text)] = FakeMattermost.sent
    assert to == world.owner.id and "Voorbeeld" in text and "Stil" in text


async def test_merging_keeps_what_was_turned_off(world, db_session):
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    double = await make_person(db_session, "Dubbel")
    double.weekbericht_uit = ["acties"]
    world.owner.weekbericht_uit = ["stilstand"]
    await db_session.flush()
    async with client_as(db_session, admin) as client:
        r = await client.post(
            "/api/people/merge",
            json={"target_id": str(world.owner.id), "source_ids": [str(double.id)]},
        )
    assert r.status_code == 200, r.text
    await db_session.refresh(world.owner)
    assert world.owner.weekbericht_uit == ["acties", "stilstand"]
