"""An FCC project has one opdracht per begrotingsjaar."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.opdracht import Opdracht, OpdrachtNode
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.task import Task
from bouwmeester.services.fcc_export_service import FccExportService
from bouwmeester.services.fcc_import_service import FccImportService
from bouwmeester.services.opdracht_task_service import OpdrachtTaskService


@pytest.fixture
def in_year(monkeypatch):
    def _set(year: int) -> None:
        for module in ("fcc_import_service", "fcc_export_service"):
            monkeypatch.setattr(
                f"bouwmeester.services.{module}.current_begrotingsjaar", lambda: year
            )

    _set(2027)
    return _set


@pytest.fixture
async def opdracht_2026(db_session):
    opdracht = Opdracht(
        type="opdracht",
        titel="Stelsel",
        begrotingsjaar=2026,
        budget=Decimal("100"),
        gerealiseerd=Decimal("90"),
        fcc_id="42",
        fcc_entity_type="Portfolio_item",
        sync_status="synced",
        sync_direction="inbound",
        fcc_modified_at=datetime(2026, 11, 1, tzinfo=UTC),
        status="actief",
    )
    db_session.add(opdracht)
    await db_session.flush()
    return opdracht


def fcc(gewijzigd: str, **extra) -> dict:
    return {
        "Portfolio_itemKey": "42",
        "Naam": "Stelsel",
        "Budget_huidig_jaar_": 250,
        "Gerealiseerde_kosten_huidig_jaar_": 5,
        "Einddatum_gepland_": "2028-12-31",
        "Laatst_gewijzigd_op": gewijzigd,
        **extra,
    }


async def process(db, data: dict) -> bool:
    return await FccImportService(db)._process_project(data, "Portfolio_item")


async def per_jaar(db) -> dict[int, tuple]:
    db.expire_all()
    rows = await db.execute(select(Opdracht).where(Opdracht.fcc_id == "42"))
    return {o.begrotingsjaar: (o.budget, o.gerealiseerd) for o in rows.scalars()}


async def test_change_in_new_year_starts_a_new_opdracht(
    db_session, opdracht_2026, in_year
):
    assert await process(db_session, fcc("2027-01-05"))
    assert await per_jaar(db_session) == {2026: (100, 90), 2027: (250, 5)}

    # Again without a change, and then with one: always the opdracht of 2027.
    assert not await process(db_session, fcc("2027-01-05"))
    assert await process(db_session, fcc("2027-02-01", Budget_huidig_jaar_=300))
    assert await per_jaar(db_session) == {2026: (100, 90), 2027: (300, 5)}


async def test_new_year_waits_for_a_change(db_session, opdracht_2026, in_year):
    assert not await process(db_session, fcc("2026-11-01"))
    assert list(await per_jaar(db_session)) == [2026]


async def test_december_change_seen_in_january_belongs_to_december(
    db_session, opdracht_2026, in_year
):
    assert await process(db_session, fcc("2026-12-31"))
    assert await per_jaar(db_session) == {2026: (250, 5)}


async def test_ended_project_gets_no_new_year_and_keeps_its_amounts(
    db_session, opdracht_2026, in_year
):
    data = fcc(
        "2027-01-05",
        Naam="Stelsel (afgerond)",
        Einddatum_gepland_="2026-12-31",
        Budget_huidig_jaar_=0,
        Gerealiseerde_kosten_huidig_jaar_=0,
    )
    assert await process(db_session, data)
    assert await per_jaar(db_session) == {2026: (100, 90)}
    await db_session.refresh(opdracht_2026)
    assert opdracht_2026.titel == "Stelsel (afgerond)"


async def test_new_year_takes_over_links_and_roles(db_session, opdracht_2026, in_year):
    node = CorpusNode(title="Doel", node_type="doel")
    person = Person(naam="Test Persoon")
    db_session.add_all([node, person])
    await db_session.flush()
    opdracht_2026.instrument_id = node.id
    opdracht_2026.verantwoordelijke_id = person.id
    db_session.add_all(
        [
            OpdrachtNode(
                opdracht_id=opdracht_2026.id,
                node_id=node.id,
                relatie_type="draagt_bij_aan",
            ),
            ResourcePermission(
                resource_type="opdracht",
                resource_id=opdracht_2026.id,
                person_id=person.id,
                rol="contactpersoon",
            ),
        ]
    )
    await db_session.flush()

    await process(db_session, fcc("2027-01-05"))

    nieuw = (
        await db_session.execute(
            select(Opdracht).where(Opdracht.begrotingsjaar == 2027)
        )
    ).scalar_one()
    assert nieuw.instrument_id == node.id
    assert nieuw.verantwoordelijke_id == person.id
    link = (
        await db_session.execute(
            select(OpdrachtNode).where(OpdrachtNode.opdracht_id == nieuw.id)
        )
    ).scalar_one()
    assert (link.node_id, link.relatie_type) == (node.id, "draagt_bij_aan")
    rol = (
        await db_session.execute(
            select(ResourcePermission).where(ResourcePermission.resource_id == nieuw.id)
        )
    ).scalar_one()
    assert (rol.person_id, rol.rol) == (person.id, "contactpersoon")


async def test_taking_fcc_version_leaves_the_old_year_alone(
    db_session, opdracht_2026, in_year, monkeypatch
):
    class Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get_entity(self, *args):
            return fcc("2027-01-05")

    async def get_client(self):
        return Client()

    monkeypatch.setattr(FccImportService, "get_client", get_client)
    opdracht_2026.sync_status = "conflict"
    await db_session.flush()

    assert await FccImportService(db_session).pull_single(opdracht_2026.id)

    assert await per_jaar(db_session) == {2026: (100, 90), 2027: (250, 5)}
    await db_session.refresh(opdracht_2026)
    assert opdracht_2026.sync_status == "synced"


async def test_old_year_is_never_pushed(
    db_session, opdracht_2026, in_year, monkeypatch
):
    await process(db_session, fcc("2027-01-05"))
    opdracht_2026.sync_status = "pending_push"
    await db_session.flush()

    async def get_client(self):
        raise AssertionError("must not reach FCC")

    monkeypatch.setattr(FccImportService, "get_client", get_client)
    assert not await FccExportService(db_session).push_single(
        opdracht_2026.id, force=True
    )
    assert opdracht_2026.sync_status == "synced"


async def test_push_leaves_out_amounts_of_another_year(
    db_session, opdracht_2026, in_year
):
    service = FccExportService(db_session)
    assert "Budget_huidig_jaar_" not in service._map_opdracht_to_fcc(opdracht_2026)
    in_year(2026)
    assert service._map_opdracht_to_fcc(opdracht_2026)["Budget_huidig_jaar_"] == 100


async def test_deadline_task_only_for_the_last_year(db_session, opdracht_2026, in_year):
    einde = date.today() + timedelta(days=10)
    node = CorpusNode(title="Doel", node_type="doel")
    person = Person(naam="Test Persoon")
    db_session.add_all([node, person])
    await db_session.flush()
    opdracht_2026.instrument_id = node.id
    opdracht_2026.verantwoordelijke_id = person.id
    await process(db_session, fcc("2027-01-05"))
    rows = (await db_session.execute(select(Opdracht))).scalars().all()
    for o in rows:
        o.einddatum = einde
    await db_session.flush()

    await OpdrachtTaskService(db_session).check_deadlines()

    tasks = (
        await db_session.execute(select(Task).where(Task.work_type == "Deadline"))
    ).scalars()
    nieuw = next(o for o in rows if o.begrotingsjaar == 2027)
    assert [t.opdracht_id for t in tasks] == [nieuw.id]


async def test_moving_to_a_taken_year_is_refused(
    client, db_session, opdracht_2026, in_year
):
    await process(db_session, fcc("2027-01-05"))
    url = f"/api/opdrachten/{opdracht_2026.id}"
    assert (await client.put(url, json={"begrotingsjaar": 2027})).status_code == 409
    assert (await client.put(url, json={"begrotingsjaar": 2025})).status_code == 200


async def test_year_filter_can_include_what_still_runs(client, db_session):
    def opdracht(titel, jaar, einde, **extra):
        return Opdracht(
            type="opdracht",
            titel=titel,
            begrotingsjaar=jaar,
            einddatum=einde,
            **{"status": "actief", **extra},
        )

    db_session.add_all(
        [
            opdracht("eigen jaar", 2027, None),
            opdracht("loopt door", 2026, date(2027, 1, 1)),
            opdracht("gestopt", 2026, date(2026, 12, 31)),
            opdracht("zonder einddatum", 2026, None),
            opdracht("afgerond", 2026, date(2028, 1, 1), status="afgerond"),
            opdracht("later", 2028, date(2028, 12, 31)),
            # Two years of one project: only the last one before 2027.
            opdracht("A 2025", 2025, date(2028, 1, 1), fcc_id="a"),
            opdracht("A 2026", 2026, date(2028, 1, 1), fcc_id="a"),
            # This one already has its own opdracht for 2027.
            opdracht("B 2026", 2026, date(2028, 1, 1), fcc_id="b"),
            opdracht("B 2027", 2027, date(2028, 1, 1), fcc_id="b"),
        ]
    )
    await db_session.flush()

    async def titels(**params) -> set[str]:
        resp = await client.get("/api/opdrachten", params=params)
        assert resp.status_code == 200
        return {o["titel"] for o in resp.json()}

    assert await titels(begrotingsjaar=2027) == {"eigen jaar", "B 2027"}
    assert await titels(begrotingsjaar=2027, doorlopend=True) == {
        "eigen jaar",
        "B 2027",
        "loopt door",
        "A 2026",
    }
