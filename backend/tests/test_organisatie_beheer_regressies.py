"""Regressions found while going through organisatie, opdrachten and Beheer."""

from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from bouwmeester.api.routes.auth import complete_onboarding
from bouwmeester.core import whitelist
from bouwmeester.models.access_request import AccessRequest
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.opdracht import Opdracht, OpdrachtNode
from bouwmeester.models.org_placement_request import OrgPlacementRequest
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.task import Task
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.schema.person import OnboardingRequest
from bouwmeester.services.opdracht_task_service import OpdrachtTaskService
from tests.factories import client_as, grant_role, make_org, make_person, place

VANDAAG = date.today()


async def _placements(db, person_id):
    stmt = select(PersonOrganisatieEenheid).where(
        PersonOrganisatieEenheid.person_id == person_id
    )
    return list((await db.execute(stmt)).scalars().all())


async def test_merge_persons_placed_in_the_same_eenheid(db_session):
    """Two people active in one eenheid: the merged person is in it once."""
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    doel = await make_person(db_session, "Doel")
    bron = await make_person(db_session, "Bron")
    team = await make_org(db_session, "Team", "team")
    ander = await make_org(db_session, "Ander team", "team")
    await place(db_session, doel, team)
    await place(db_session, bron, team)
    await place(db_session, bron, ander)

    async with client_as(db_session, admin) as c:
        resp = await c.post(
            "/api/people/merge",
            json={"target_id": str(doel.id), "source_ids": [str(bron.id)]},
        )
    assert resp.status_code == 200, resp.text
    plaatsingen = await _placements(db_session, doel.id)
    assert {p.organisatie_eenheid_id for p in plaatsingen} == {team.id, ander.id}
    assert len(plaatsingen) == 2

    stmt = select(func.count()).where(
        PersonEmail.person_id == doel.id, PersonEmail.is_default.is_(True)
    )
    assert (await db_session.execute(stmt)).scalar_one() == 1


async def test_merge_keeps_an_ended_placement(db_session):
    """Only active placements exclude each other; history moves along."""
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    doel = await make_person(db_session, "Doel")
    bron = await make_person(db_session, "Bron")
    team = await make_org(db_session, "Team", "team")
    await place(db_session, doel, team)
    await place(db_session, bron, team)
    (oud,) = await _placements(db_session, bron.id)
    oud.eind_datum = VANDAAG
    await db_session.flush()

    async with client_as(db_session, admin) as c:
        resp = await c.post(
            "/api/people/merge",
            json={"target_id": str(doel.id), "source_ids": [str(bron.id)]},
        )
    assert resp.status_code == 200, resp.text
    assert len(await _placements(db_session, doel.id)) == 2


async def test_person_with_two_bronnen_counts_once(client, db_session):
    """A placement by hand next to an imported one is still one person."""
    team = await make_org(db_session, "Team", "team")
    lid = await make_person(db_session, "Lid")
    await place(db_session, lid, team)
    db_session.add(
        PersonOrganisatieEenheid(
            person_id=lid.id,
            organisatie_eenheid_id=team.id,
            bron="tk_odata",
            start_datum=VANDAAG,
        )
    )
    await db_session.flush()

    lijst = (await client.get(f"/api/organisatie/{team.id}/personen")).json()
    assert [p["id"] for p in lijst] == [str(lid.id)]
    groep = (
        await client.get(f"/api/organisatie/{team.id}/personen?recursive=true")
    ).json()
    assert [p["id"] for p in groep["personen"]] == [str(lid.id)]

    boom = (await client.get("/api/organisatie?format=tree")).json()
    knoop = next(n for n in boom if n["id"] == str(team.id))
    assert knoop["personen_count"] == 1

    overzicht = (
        await client.get(
            f"/api/tasks/eenheid-overview?organisatie_eenheid_id={team.id}"
        )
    ).json()
    assert [p["person_id"] for p in overzicht["by_person"]] == [str(lid.id)]


async def test_person_in_two_teams_counts_once_in_the_tree(client, db_session):
    """Someone in two teams is one person in every eenheid above them."""
    dg = await make_org(db_session, "DG", "directoraat_generaal")
    directie = await make_org(db_session, "Directie", "directie", dg)
    teams = [
        await make_org(db_session, naam, "team", directie) for naam in ("Een", "Twee")
    ]
    dubbel = await make_person(db_session, "Dubbel")
    for eenheid in (*teams, directie):
        await place(db_session, dubbel, eenheid)
    await place(db_session, await make_person(db_session, "Enkel"), teams[0])

    boom = (await client.get("/api/organisatie?format=tree")).json()
    knoop = next(n for n in boom if n["id"] == str(dg.id))
    assert (knoop["personen_count"], knoop["personen_totaal"]) == (0, 2)
    (knoop,) = knoop["children"]
    assert (knoop["personen_count"], knoop["personen_totaal"]) == (1, 2)
    assert [n["personen_totaal"] for n in knoop["children"]] == [2, 1]


async def test_subeenheid_counts_overdue_tasks(client, db_session, sample_node):
    directie = await make_org(db_session, "Directie")
    team = await make_org(db_session, "Team", "team", directie)
    gisteren = VANDAAG - timedelta(days=1)
    for status, deadline in [
        ("open", gisteren),
        ("in_progress", gisteren),
        ("done", gisteren),
        ("open", VANDAAG),
        ("open", None),
    ]:
        db_session.add(
            Task(
                title="Taak",
                node_id=sample_node.id,
                organisatie_eenheid_id=team.id,
                status=status,
                deadline=deadline,
            )
        )
    await db_session.flush()

    resp = await client.get(
        f"/api/tasks/eenheid-overview?organisatie_eenheid_id={directie.id}"
    )
    (sub,) = resp.json()["by_subeenheid"]
    assert (sub["open_count"], sub["in_progress_count"]) == (3, 1)
    assert sub["overdue_count"] == 2


async def test_eenheid_keeps_afkorting_and_website(client):
    gegevens = {"afkorting": "TST", "website": "https://t.nl", "kvk_nummer": "1"}
    resp = await client.post(
        "/api/organisatie", json={"naam": "Test BV", "type": "overig", **gegevens}
    )
    assert resp.status_code == 201, resp.text
    eenheid = resp.json()
    assert {k: eenheid[k] for k in gegevens} == gegevens
    resp = await client.put(
        f"/api/organisatie/{eenheid['id']}", json={"afkorting": "NW", "website": None}
    )
    assert resp.json()["afkorting"] == "NW"
    assert resp.json()["website"] is None
    assert resp.json()["kvk_nummer"] == "1"


@pytest.fixture
async def opdracht(db_session, sample_person):
    instrument = CorpusNode(title="Instrument", node_type="instrument", status="actief")
    db_session.add(instrument)
    await db_session.flush()
    opdracht = Opdracht(
        titel="Opdracht",
        type="opdracht",
        status="actief",
        begrotingsjaar=VANDAAG.year,
        budget=100,
        instrument_id=instrument.id,
        verantwoordelijke_id=sample_person.id,
        einddatum=VANDAAG + timedelta(days=15),
    )
    db_session.add(opdracht)
    await db_session.flush()
    return opdracht


@pytest.mark.parametrize("status", ["done", "cancelled"])
async def test_closed_deadline_task_does_not_come_back(db_session, opdracht, status):
    service = OpdrachtTaskService(db_session)
    assert await service.check_deadlines() == 1
    taak = (
        await db_session.execute(select(Task).where(Task.opdracht_id == opdracht.id))
    ).scalar_one()
    taak.status = status
    await db_session.flush()
    assert await service.check_deadlines() == 0

    # A new date is a new reminder.
    opdracht.einddatum += timedelta(days=5)
    await db_session.flush()
    assert await service.check_deadlines() == 1


async def test_budget_task_comes_once_a_year(db_session, opdracht, monkeypatch):
    class Augustus(date):
        @classmethod
        def today(cls):
            return cls(VANDAAG.year, 8, 15)

    monkeypatch.setattr("bouwmeester.services.opdracht_task_service.date", Augustus)
    service = OpdrachtTaskService(db_session)
    assert await service.check_budget_preparation() == 1
    taak = (
        await db_session.execute(select(Task).where(Task.opdracht_id == opdracht.id))
    ).scalar_one()
    taak.status = "done"
    await db_session.flush()
    assert await service.check_budget_preparation() == 0


async def test_financieel_counts_koppelingen_without_instrument(
    client, db_session, opdracht, sample_node
):
    """The overview of a node adds up the same opdrachten as its list shows."""
    db_session.add(
        OpdrachtNode(
            opdracht_id=opdracht.id,
            node_id=sample_node.id,
            relatie_type="draagt_bij_aan",
        )
    )
    await db_session.flush()
    lijst = (await client.get(f"/api/nodes/{sample_node.id}/opdrachten")).json()
    overzicht = (await client.get(f"/api/nodes/{sample_node.id}/financieel")).json()
    assert len(lijst) == 1
    assert sum(j["opdracht_count"] for j in overzicht["per_jaar"]) == 1
    assert float(overzicht["totaal_budget"]) == 100


async def test_onboarding_with_two_placements(db_session):
    """Someone already in two teams only fills in their profile."""
    persoon = await make_person(db_session, "Dubbel")
    for naam in ("Team A", "Team B"):
        await place(db_session, persoon, await make_org(db_session, naam, "team"))
    team = await make_org(db_session, "Team C", "team")
    await complete_onboarding(
        request=SimpleNamespace(session={}),
        body=OnboardingRequest(
            naam="Dubbel", functie="adviseur", organisatie_eenheid_id=team.id
        ),
        current_user=persoon,
        db=db_session,
    )
    stmt = select(func.count()).where(OrgPlacementRequest.person_id == persoon.id)
    assert (await db_session.execute(stmt)).scalar_one() == 0


async def test_approved_request_of_a_removed_address(client, db_session, monkeypatch):
    """Approved once and taken off the list since: not "approved", or the page
    that says so keeps reloading."""
    monkeypatch.setattr(whitelist, "_whitelist_active", True)
    monkeypatch.setattr(whitelist, "_allowed_emails", {"iemand@example.com"})
    db_session.add(AccessRequest(email="oud@example.com", naam="O", status="approved"))
    await db_session.flush()
    url = "/api/auth/access-request-status?email=oud@example.com"
    assert (await client.get(url)).json()["status"] is None

    # On the list, but not in this process' cache yet.
    db_session.add(WhitelistEmail(email="oud@example.com"))
    await db_session.flush()
    assert (await client.get(url)).json()["status"] == "approved"
