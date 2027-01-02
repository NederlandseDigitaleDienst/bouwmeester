"""The quick lookups of the assistant say how much there is, not how much fits."""

import json
from datetime import date, timedelta

import pytest

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.task import Task
from bouwmeester.services import chat_service
from bouwmeester.services.chat_service import _execute_read_tool
from tests.factories import grant_role, make_person

TODAY = date(2027, 1, 1)


@pytest.fixture
async def admin(db_session):
    person = await make_person(db_session, "Beheerder")
    await grant_role(db_session, person, "super_admin")
    return person


@pytest.fixture
def ask(db_session, admin, monkeypatch):
    monkeypatch.setattr(chat_service, "_MAX_RIJEN", 3)
    monkeypatch.setattr(chat_service, "_PER_KEER", 2)

    async def _ask(tool, **args):
        await db_session.flush()
        answer = await _execute_read_tool(tool, args, db_session, person_id=admin.id)
        return json.loads(answer)

    return _ask


@pytest.fixture
def tasks(db_session, admin, sample_node):
    """Five open tasks, entered before a pile of finished ones."""
    for i in range(12):
        db_session.add(
            Task(
                title=f"Taak {i}",
                node_id=sample_node.id,
                assignee_id=admin.id,
                status="open" if i < 5 else "done",
                deadline=TODAY + timedelta(days=10 - i) if i else None,
            )
        )


@pytest.mark.parametrize("tool", ["get_tasks_for_person", "get_tasks_for_node"])
async def test_open_tasks_come_first_by_deadline(ask, tasks, admin, sample_node, tool):
    about = {"person_id": str(admin.id), "node_id": str(sample_node.id)}
    answer = await ask(tool, **about)
    assert [t["title"] for t in answer["tasks"]] == ["Taak 4", "Taak 3", "Taak 2"]
    assert (answer["totaal"], answer["getoond"], answer["aantal_open"]) == (5, 3, 5)
    assert answer["aantal_afgerond_of_geannuleerd"] == 7
    assert "3 van de 5" in answer["let_op"]
    answer = await ask(tool, **about, ook_afgerond=True)
    assert answer["totaal"] == 12 and answer["tasks"][0]["title"] == "Taak 4"


async def test_a_person_has_all_open_tasks_counted(ask, tasks, admin):
    answer = await ask("get_person_summary", person_id=str(admin.id))
    assert answer["aantal_open_taken"] == 5
    assert answer["open_taken"][0]["title"] == "Taak 4"


async def test_kamerstukken_newest_first_with_dates(ask, db_session):
    for i in range(5):
        db_session.add(
            ParlementairItem(
                type="kamervraag",
                zaak_id=f"z{i}",
                zaak_nummer=str(i),
                titel=f"Zeldzaamwoord {i}",
                onderwerp="Vragen",
                bron="tweede_kamer",
                datum=TODAY + timedelta(days=i) if i else None,
                deadline=TODAY + timedelta(days=21),
            )
        )
    answer = await ask(
        "list_parlementair", item_type="kamervraag", search="Zeldzaamwoord"
    )
    assert [i["datum"] for i in answer["items"]] == [
        "2027-01-05",
        "2027-01-04",
        "2027-01-03",
    ]
    assert answer["items"][0]["deadline"] == "2027-01-22"
    assert answer["totaal"] == 5 and "let_op" in answer
    answer = await ask("list_parlementair", search="Zeldzaamwoord 4")
    assert answer["totaal"] == 1 and "let_op" not in answer


async def test_leads_are_found_by_their_initiatief(ask, db_session):
    for naam in ("Zeldzaamwoord", "Iets anders"):
        initiatief = Initiatief(naam=naam)
        db_session.add(initiatief)
        await db_session.flush()
        for i in range(4):
            db_session.add(
                Lead(title=f"{naam[0]}-lead {i}", initiatief_id=initiatief.id)
            )
    answer = await ask("search_leads", query="zeldzaamwoord")
    assert answer["totaal"] == 4 and answer["getoond"] == 3
    assert {lead["initiatief"] for lead in answer["leads"]} == {"Zeldzaamwoord"}


async def test_opdrachten_say_how_many_there_are(ask, db_session):
    for i in range(5):
        db_session.add(
            Opdracht(titel=f"Opdracht {i}", type="opdracht", begrotingsjaar=2099)
        )
    answer = await ask("list_opdrachten", begrotingsjaar=2099)
    assert answer["totaal"] == 5 and answer["getoond"] == 3


async def test_leads_by_a_column_of_their_own(ask, db_session):
    initiatief = Initiatief(naam="Eigen kolommen")
    db_session.add(initiatief)
    await db_session.flush()
    for stage in ("afgewezen", "proefdraaien", "verkennen"):
        db_session.add(Lead(title=stage, stage=stage, initiatief_id=initiatief.id))
    for stage in ("afgewezen", "proefdraaien"):
        answer = await ask("search_leads", stage=stage)
        assert [lead["title"] for lead in answer["leads"]] == [stage]
    assert (await ask("search_leads", stage="bestaat-niet"))["totaal"] == 0
