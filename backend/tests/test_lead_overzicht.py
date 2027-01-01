"""Closing a lead with an outcome, what looks like it, and the stukken about it."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.repositories.lead_column import LeadColumnRepository
from tests.factories import client_as, grant_role, make_org, make_person, place


@pytest.fixture
async def world(db_session):
    db = db_session

    class World:
        async def add(self, row):
            db.add(row)
            await db.flush()
            return row

        async def initiatief(self, naam):
            row = await self.add(Initiatief(naam=naam))
            await LeadColumnRepository(db).seed_defaults(row.id)
            return row

    w = World()
    w.person = await make_person(db, "Lid")
    org = await make_org(db, "Directie")
    await place(db, w.person, org)
    await grant_role(db, w.person, "viewer", org)
    w.mine = await w.initiatief("Zwaluwregister")
    w.hidden = await w.initiatief("Kievitregister")
    await w.add(
        ResourcePermission(
            person_id=w.person.id,
            resource_type="initiatief",
            resource_id=w.mine.id,
            rol="contributor",
        )
    )
    w.lead = await w.add(
        Lead(
            title="Koppeling met Zwaluwregister",
            initiatief_id=w.mine.id,
            stage="verkennen",
            organization="Dienst Vogelvlucht",
        )
    )
    async with client_as(db, w.person) as client:
        w.client = client
        yield w


async def _close(world, lead, **stilstand):
    body = {"stage": "afgewezen"}
    if stilstand:
        body["stilstand"] = stilstand
    return await world.client.post(f"/api/leads/{lead.id}/move", json=body)


async def test_closing_adds_the_column_once_and_keeps_the_outcome(world, db_session):
    r = await _close(world, world.lead, uitkomst="doorverwezen", reden=" Naar RVO ")
    assert r.status_code == 200, r.text
    assert r.json()["uitkomst"] == "doorverwezen"
    assert r.json()["stilstand_reden"] == "Naar RVO"
    second = await world.add(Lead(title="Tweede", initiatief_id=world.mine.id))
    # Skipping is fine.
    r = await _close(world, second)
    assert r.status_code == 200 and r.json()["uitkomst"] is None
    columns = await LeadColumnRepository(db_session).list_for_initiatief(world.mine.id)
    [closed] = [c for c in columns if c.slug == "afgewezen"]
    assert closed.name == "Gesloten"
    assert not closed.is_public_visible and not closed.is_active_stage

    r = await world.client.post(
        f"/api/leads/{world.lead.id}/move", json={"stage": "verkennen"}
    )
    assert r.json()["uitkomst"] is None and r.json()["stilstand_reden"] is None


async def test_closing_a_lead_without_initiatief(world):
    lead = await world.add(Lead(title="Los", assignee_id=world.person.id))
    r = await _close(world, lead, uitkomst="doodgelopen")
    assert r.status_code == 200, r.text
    assert r.json()["uitkomst"] == "doodgelopen"


async def test_the_koelkast_still_asks_why(world):
    url = f"/api/leads/{world.lead.id}/move"
    back = (date.today() + timedelta(days=30)).isoformat()
    for stilstand in ({"verwacht_terug": back}, {"reden": "x", "door": "ons"}):
        r = await world.client.post(
            url, json={"stage": "koelkast", "stilstand": stilstand}
        )
        assert r.status_code == 422


async def test_reordering_is_not_work_on_a_lead(world, db_session):
    moved = datetime(2026, 1, 1, tzinfo=UTC)
    world.lead.updated_at = moved
    await db_session.flush()
    r = await world.client.post(
        "/api/leads/reorder",
        json={"lead_ids": [str(world.lead.id)], "stage": "verkennen"},
    )
    assert r.status_code == 200, r.text
    await db_session.refresh(world.lead)
    assert world.lead.updated_at == moved


async def test_what_looks_like_a_new_lead(world):
    await world.add(
        Lead(title="Koppeling met Zwaluwregister 2", initiatief_id=world.hidden.id)
    )
    url = "/api/leads/check-duplicates"
    r = await world.client.get(url, params={"title": "Koppeling Zwaluwregister"})
    assert r.status_code == 200, r.text
    assert [lead["id"] for lead in r.json()["leads"]] == [str(world.lead.id)]
    assert [i["id"] for i in r.json()["initiatieven"]] == [str(world.mine.id)]
    # Not the one it is being made in, and never one that is hidden.
    r = await world.client.get(
        url, params={"title": "Zwaluwregister", "initiatief_id": str(world.mine.id)}
    )
    assert r.json()["initiatieven"] == []
    r = await world.client.get(url, params={"title": "Kievitregister"})
    assert r.json() == {"leads": [], "initiatieven": []}


async def _item(world, titel, tekst=None):
    return await world.add(
        ParlementairItem(
            type="motie",
            zaak_id=uuid.uuid4().hex,
            zaak_nummer=titel,
            titel=titel,
            onderwerp=titel,
            bron="tweede_kamer",
            document_tekst=tekst,
        )
    )


async def test_stukken_about_a_lead(world):
    url = f"/api/leads/{world.lead.id}"
    r = await world.client.post(f"{url}/abonnementen", json={"term": "trekvogels"})
    assert r.status_code == 201, r.text
    term = r.json()["id"]
    r = await world.client.post(
        f"/api/initiatieven/{world.mine.id}/abonnementen", json={"term": "register"}
    )
    initiatief_term = r.json()["id"]

    async def hit(item, abonnement_id):
        await world.add(
            ParlementairTreffer(
                parlementair_item_id=item.id, abonnement_id=uuid.UUID(abonnement_id)
            )
        )

    own = await _item(world, "Over trekvogels")
    named = await _item(world, "Brief", "De  Dienst Vogelvlucht meldt")
    other = await _item(world, "Ander", "De Dienst Vogelvluchtig meldt")
    await _item(world, "Zonder treffer", "Dienst Vogelvlucht")
    await hit(own, term)
    await hit(named, initiatief_term)
    await hit(other, initiatief_term)

    answer = (await world.client.get(f"{url}/stukken")).json()
    assert answer["totaal"] == 2
    assert {s["titel"]: s["termen"] for s in answer["stukken"]} == {
        "Over trekvogels": ["trekvogels"],
        "Brief": ["Dienst Vogelvlucht"],
    }
    assert [t["term"] for t in answer["volgt"]] == ["trekvogels"]

    # A term of the initiatief is not to be removed by way of a lead.
    r = await world.client.delete(f"{url}/abonnementen/{initiatief_term}")
    assert r.status_code == 404
    r = await world.client.delete(f"{url}/abonnementen/{term}")
    assert r.status_code == 204
    answer = (await world.client.get(f"{url}/stukken")).json()
    assert answer["totaal"] == 1 and answer["volgt"] == []


async def test_stukken_of_a_hidden_lead(world):
    lead = await world.add(Lead(title="Geheim", initiatief_id=world.hidden.id))
    url = f"/api/leads/{lead.id}"
    assert (await world.client.get(f"{url}/stukken")).status_code == 404
    r = await world.client.post(f"{url}/abonnementen", json={"term": "trekvogels"})
    assert r.status_code == 404
