"""The rules that keep the amounts of opdrachten right.

1. An amount belongs to one begrotingsjaar.
2. No amount is overwritten, dropped or counted twice without anyone seeing it.
3. A total is the sum of the opdrachten under it; the budget of a cancelled one
   does not count, what was spent on it does.
4. Every change of an amount, year or status keeps the old and the new value.
"""

from copy import deepcopy
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest
from sqlalchemy import select

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.fcc_sync_log import FccSyncLog
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.person import Person
from bouwmeester.services.fcc_bedragen import parse_bedrag, voeg_samen
from bouwmeester.services.fcc_export_service import FccExportService
from bouwmeester.services.fcc_fout import FccUnreadableError
from bouwmeester.services.fcc_import_service import FccImportService
from bouwmeester.services.fcc_jaren import fcc_stand, zet_fcc_jaar
from bouwmeester.services.notification_service import NotificationService

BUDGET = "Budget_huidig_jaar_"
KOSTEN = "Gerealiseerde_kosten_huidig_jaar_"


class Fcc:
    """FCC with the projects of a test."""

    def __init__(self):
        self.projecten: list[dict] = []
        self.geschreven: list[dict] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def fetch_entities(self, *args, **kwargs):
        return deepcopy(self.projecten)

    async def get_entity(self, _entity, key):
        return deepcopy(
            next((p for p in self.projecten if p["Portfolio_itemKey"] == key), None)
        )

    async def update_entity(self, _entity, key, data):
        self.geschreven.append(data)
        project = next(p for p in self.projecten if p["Portfolio_itemKey"] == key)
        project.update(data)
        return {}

    def zet(self, key="1", gewijzigd="2026-11-01", **velden):
        self.projecten = [p for p in self.projecten if p["Portfolio_itemKey"] != key]
        self.projecten.append(
            {
                "Portfolio_itemKey": key,
                "Naam": f"Project {key}",
                "Einddatum_gepland_": "2028-12-31",
                "Laatst_gewijzigd_op": gewijzigd,
                **velden,
            }
        )


@pytest.fixture
def fcc(monkeypatch):
    fake = Fcc()

    async def get_client(self):
        return fake

    monkeypatch.setattr(FccImportService, "get_client", get_client)
    return fake


@pytest.fixture
async def in_year(monkeypatch, db_session):
    def _set(year: int) -> None:
        for module in (
            "services.fcc_jaren",
            "services.notification_service",
            "api.routes.nodes",
        ):
            monkeypatch.setattr(
                f"bouwmeester.{module}.current_begrotingsjaar", lambda: year
            )

    _set(2026)
    await zet_fcc_jaar(db_session, 2026)
    return _set


async def importeer(db) -> int:
    return await FccImportService(db).poll_and_import()


async def rijen(db, key="1") -> dict[int, Opdracht]:
    await db.flush()
    db.expire_all()
    rows = await db.execute(select(Opdracht).where(Opdracht.fcc_id == key))
    return {o.begrotingsjaar: o for o in rows.scalars()}


async def bedragen(db, key="1") -> dict[int, tuple]:
    return {j: (o.budget, o.gerealiseerd) for j, o in (await rijen(db, key)).items()}


# --- Reading and joining amounts ---


def test_amount_is_rounded_to_cents_and_empty_is_not_zero():
    assert parse_bedrag(0.1 + 0.2) == Decimal("0.30")
    assert parse_bedrag("2.005") == Decimal("2.01")
    assert parse_bedrag(0) == 0
    assert parse_bedrag(None) is None
    assert parse_bedrag("") is None
    for onzin in ("n.v.t.", "NaN", "Infinity"):
        with pytest.raises(ValueError):
            parse_bedrag(onzin)


@pytest.mark.parametrize(
    ("ons", "basis", "van_fcc", "verwacht"),
    [
        (100, 100, 250, (250, False)),  # only FCC changed
        (120, 100, 100, (120, False)),  # only we changed
        (250, 100, 250, (250, False)),  # both to the same
        (120, 100, 250, (120, True)),  # both, differently
        (100, 100, None, (None, False)),  # emptied in FCC
        (120, 100, None, (120, True)),
    ],
)
def test_three_way_join(ons, basis, van_fcc, verwacht):
    assert voeg_samen(ons, basis, van_fcc) == verwacht


# --- Import within a year ---


async def test_manual_amount_survives_the_import(db_session, fcc, in_year):
    fcc.zet(**{BUDGET: 100, KOSTEN: 10})
    await importeer(db_session)
    (await rijen(db_session))[2026].budget = Decimal("120")

    # FCC changes only the costs: those are taken over, our budget stays.
    fcc.zet(gewijzigd="2026-11-02", **{BUDGET: 100, KOSTEN: 20})
    await importeer(db_session)
    assert await bedragen(db_session) == {2026: (120, 20)}
    assert (await rijen(db_session))[2026].sync_status == "synced"

    # Now FCC changes the budget as well.
    fcc.zet(gewijzigd="2026-11-03", **{BUDGET: 300, KOSTEN: 20})
    await importeer(db_session)
    assert await bedragen(db_session) == {2026: (120, 20)}
    assert (await rijen(db_session))[2026].sync_status == "conflict"

    # And the next round does not settle it by itself.
    fcc.zet(gewijzigd="2026-11-04", **{BUDGET: 310, KOSTEN: 20})
    await importeer(db_session)
    assert await bedragen(db_session) == {2026: (120, 20)}
    assert (await rijen(db_session))[2026].sync_status == "conflict"


@pytest.mark.parametrize(
    ("keuze", "budget"), [("use_ours", "120.00"), ("use_theirs", "300.00")]
)
async def test_conflict_is_settled_by_a_choice(
    client, db_session, fcc, in_year, keuze, budget
):
    fcc.zet(**{BUDGET: 100})
    await importeer(db_session)
    opdracht = (await rijen(db_session))[2026]
    opdracht.budget = Decimal("120")
    fcc.zet(gewijzigd="2026-11-03", **{BUDGET: 300})
    await importeer(db_session)

    url = f"/api/fcc/conflicts/{opdracht.id}/resolve"
    resp = await client.post(url, json={"resolution": keuze})
    assert resp.status_code == 200, resp.text
    assert Decimal(resp.json()["budget"]) == Decimal(budget)
    assert resp.json()["sync_status"] == "synced"
    # The choice holds as long as FCC does not change it again.
    await importeer(db_session)
    assert (await rijen(db_session))[2026].budget == Decimal(budget)
    assert not fcc.geschreven


async def test_second_change_on_the_same_day_is_seen(db_session, fcc, in_year):
    fcc.zet(**{BUDGET: 100})
    await importeer(db_session)
    assert await importeer(db_session) == 0
    fcc.zet(**{BUDGET: 200})
    assert await importeer(db_session) == 1
    assert await bedragen(db_session) == {2026: (200, None)}


async def test_emptied_amount_becomes_empty_but_a_missing_field_does_not(
    db_session, fcc, in_year
):
    fcc.zet("1", **{BUDGET: 100})
    fcc.zet("2", **{BUDGET: 50})
    await importeer(db_session)
    fcc.zet("1", gewijzigd="2026-11-02")
    await importeer(db_session)
    assert await bedragen(db_session, "1") == {2026: (None, None)}

    # No project has the field any more: that is a change of FCC itself.
    fcc.zet("2", gewijzigd="2026-11-02")
    await importeer(db_session)
    assert await bedragen(db_session, "2") == {2026: (50, None)}
    fouten = await db_session.execute(
        select(FccSyncLog).where(FccSyncLog.action == "error")
    )
    assert any(
        "budget" in (f.details or {}).get("velden", []) for f in fouten.scalars()
    )


async def test_one_bad_project_does_not_stop_the_others(db_session, fcc, in_year):
    for key in ("1", "2", "3"):
        fcc.zet(key, **{BUDGET: 100, KOSTEN: 10})
    await importeer(db_session)
    fcc.zet("1", gewijzigd="2026-11-02", **{BUDGET: 200, KOSTEN: 10})
    fcc.zet("2", gewijzigd="2026-11-02", **{BUDGET: 200, KOSTEN: -5})
    fcc.zet("3", gewijzigd="2026-11-02", **{BUDGET: 200, KOSTEN: 10})
    assert await importeer(db_session) == 2
    assert await bedragen(db_session, "1") == {2026: (200, 10)}
    assert await bedragen(db_session, "2") == {2026: (100, 10)}
    assert await bedragen(db_session, "3") == {2026: (200, 10)}
    assert (await rijen(db_session, "2"))[2026].sync_status == "error"


async def test_unreadable_fcc_changes_nothing(db_session, fcc, in_year, monkeypatch):
    fcc.zet(**{BUDGET: 100})
    await importeer(db_session)

    async def stuk(*args, **kwargs):
        raise RuntimeError("more pages")

    monkeypatch.setattr(fcc, "fetch_entities", stuk)
    in_year(2027)
    assert await importeer(db_session) == 0
    with pytest.raises(FccUnreadableError):
        await FccImportService(db_session).bevestig_jaar(2027)
    assert (await fcc_stand(db_session)).jaar == 2026


# --- Turn of the year ---


async def test_amounts_wait_until_the_year_is_confirmed(
    client, db_session, fcc, in_year
):
    fcc.zet("1", **{BUDGET: 100, KOSTEN: 90})
    fcc.zet("stil", **{BUDGET: 50, KOSTEN: 40})
    await importeer(db_session)
    in_year(2027)

    # A January change, and a project that is new: FCC may still be in 2026.
    fcc.zet("1", "2027-01-04", **{BUDGET: 100, KOSTEN: 95, "Naam": "Nieuwe naam"})
    fcc.zet("nieuw", "2027-01-04", **{BUDGET: 7, KOSTEN: 1})
    await importeer(db_session)
    assert await bedragen(db_session, "1") == {2026: (100, 90)}
    assert (await rijen(db_session, "1"))[2026].titel == "Nieuwe naam"
    assert await bedragen(db_session, "nieuw") == {2027: (None, None)}
    assert await importeer(db_session) == 0

    resp = await client.get("/api/fcc/begrotingsjaar")
    assert resp.json() == {
        "fcc_jaar": 2026,
        "huidig_jaar": 2027,
        "wacht": True,
        "gekoppeld": True,
    }

    # FCC is still in 2026: the late costs go there, and we keep waiting.
    resp = await client.put("/api/fcc/begrotingsjaar", json={"begrotingsjaar": 2026})
    assert resp.status_code == 200, resp.text
    assert await bedragen(db_session, "1") == {2026: (100, 95)}
    assert await bedragen(db_session, "nieuw") == {2026: (7, 1), 2027: (None, None)}
    assert (await fcc_stand(db_session)).wacht

    # FCC moves on, also for the project nobody touched.
    fcc.zet("1", "2027-01-20", **{BUDGET: 200, KOSTEN: 0})
    fcc.zet("stil", **{BUDGET: 60, KOSTEN: 0})
    fcc.zet("nieuw", "2027-01-04", **{BUDGET: 8, KOSTEN: 0})
    aansluiting = (await client.get("/api/fcc/aansluiting")).json()
    assert aansluiting["lijkt_omgezet"] is True
    resp = await client.put("/api/fcc/begrotingsjaar", json={"begrotingsjaar": 2027})
    assert resp.status_code == 200, resp.text
    assert await bedragen(db_session, "1") == {2026: (100, 95), 2027: (200, 0)}
    assert await bedragen(db_session, "stil") == {2026: (50, 40), 2027: (60, 0)}
    assert await bedragen(db_session, "nieuw") == {2026: (7, 1), 2027: (8, 0)}
    assert not (await fcc_stand(db_session)).wacht

    # Nothing left to confirm.
    resp = await client.put("/api/fcc/begrotingsjaar", json={"begrotingsjaar": 2027})
    assert resp.status_code == 409


async def test_unreachable_fcc_still_asks_for_the_year(
    client, fcc, in_year, monkeypatch
):
    """The page offers the button on this answer, so it must not need FCC."""
    assert (await client.get("/api/fcc/begrotingsjaar")).json()["fcc_jaar"] == 2026

    async def stuk(*args, **kwargs):
        raise httpx.ConnectError("unreachable")

    monkeypatch.setattr(fcc, "fetch_entities", stuk)
    monkeypatch.setattr(fcc, "discover_metadata", stuk, raising=False)
    in_year(2027)
    stand = (await client.get("/api/fcc/begrotingsjaar")).json()
    assert stand["wacht"] is True
    assert stand["gekoppeld"] is True
    resp = await client.get("/api/fcc/aansluiting")
    assert resp.status_code == 502
    assert resp.json()["detail"].startswith("Bouwmeester krijgt geen verbinding")
    resp = await client.put("/api/fcc/begrotingsjaar", json={"begrotingsjaar": 2027})
    assert resp.status_code == 502
    assert (await client.get("/api/fcc/begrotingsjaar")).json()["wacht"] is True


async def test_a_sync_that_cannot_read_fcc_says_so(
    client, db_session, fcc, in_year, monkeypatch
):
    async def stuk(*args, **kwargs):
        raise httpx.ConnectError("unreachable")

    monkeypatch.setattr(fcc, "fetch_entities", stuk)
    service = FccImportService(db_session)
    assert await service.poll_and_import() == 0
    # The worker reports this one, so Sync-status shows the failure.
    assert service.read_error is not None
    assert service.read_error.reden == "Bouwmeester krijgt geen verbinding met FCC."
    await db_session.flush()
    # A failed attempt is no import.
    last = (await client.get("/api/fcc/sync/last")).json()
    assert last["last_synced_at"] is None
    assert (await client.post("/api/fcc/sync/trigger")).status_code == 502


async def test_one_unreadable_amount_does_not_block_the_comparison(
    client, db_session, fcc, in_year
):
    for key in ("1", "2"):
        fcc.zet(key, **{BUDGET: 100, KOSTEN: 10})
    await importeer(db_session)
    fcc.zet("1", **{BUDGET: "n.v.t.", KOSTEN: 0})
    in_year(2027)
    resp = await client.get("/api/fcc/aansluiting")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert [(v["fcc_id"], v["reden"]) for v in data["verschillen"]] == [
        ("1", "onleesbaar")
    ]
    assert Decimal(data["fcc"]["budget"]) == 100
    assert data["lijkt_omgezet"] is False


async def test_no_costs_in_fcc_yet_is_no_failure(client, db_session, fcc, in_year):
    """FCC leaves an empty field out, so on 1 January no project has costs."""
    fcc.zet(**{BUDGET: 100, KOSTEN: 90})
    await importeer(db_session)
    fcc.zet(gewijzigd="2027-01-01")
    in_year(2027)
    resp = await client.get("/api/fcc/aansluiting")
    assert resp.status_code == 200, resp.text
    assert resp.json()["lijkt_omgezet"] is True


async def test_without_fcc_there_is_nothing_to_confirm(client):
    stand = (await client.get("/api/fcc/begrotingsjaar")).json()
    assert stand["wacht"] is False
    assert stand["gekoppeld"] is False


async def test_only_a_year_from_the_last_one_until_now(client, fcc, in_year):
    in_year(2027)
    for jaar in (2025, 2028):
        resp = await client.put(
            "/api/fcc/begrotingsjaar", json={"begrotingsjaar": jaar}
        )
        assert resp.status_code == 409


async def test_nothing_is_pushed_while_the_year_is_open(db_session, fcc, in_year):
    fcc.zet(**{BUDGET: 100})
    await importeer(db_session)
    opdracht = (await rijen(db_session))[2026]
    opdracht.sync_direction = "bidirectional"
    opdracht.sync_status = "pending_push"
    opdracht.budget = None
    await db_session.flush()
    in_year(2027)
    assert await FccExportService(db_session).push_pending() == 0
    assert opdracht.sync_status == "pending_push"

    # In its own year it goes through, and empty here is empty there.
    in_year(2026)
    assert await FccExportService(db_session).push_pending() == 1
    assert fcc.geschreven[-1][BUDGET] is None
    assert await importeer(db_session) == 0


async def test_conflict_of_a_closed_year_uses_the_amounts_of_that_year(
    db_session, fcc, in_year
):
    fcc.zet(**{BUDGET: 100, KOSTEN: 1})
    await importeer(db_session)
    (await rijen(db_session))[2026].budget = Decimal("120")
    fcc.zet(gewijzigd="2026-12-30", **{BUDGET: 110, KOSTEN: 1})
    await importeer(db_session)
    in_year(2027)
    fcc.zet(gewijzigd="2027-01-10", **{BUDGET: 900, KOSTEN: 0})
    service = FccImportService(db_session)
    await service.bevestig_jaar(2027)

    oud = (await rijen(db_session))[2026]
    assert (oud.budget, oud.sync_status) == (120, "conflict")
    await service.pull_single(oud.id)
    assert await bedragen(db_session) == {2026: (110, 1), 2027: (900, 0)}


# --- Comparing with FCC ---


async def test_reconciliation_names_every_difference(client, db_session, fcc, in_year):
    for key in ("gelijk", "eigen", "weg"):
        fcc.zet(key, **{BUDGET: 100, KOSTEN: 10})
    await importeer(db_session)
    (await rijen(db_session, "eigen"))[2026].budget = Decimal("120")
    await db_session.flush()
    fcc.projecten = [p for p in fcc.projecten if p["Portfolio_itemKey"] != "weg"]
    fcc.zet("nieuw", **{BUDGET: 5})

    data = (await client.get("/api/fcc/aansluiting")).json()
    assert {v["fcc_id"]: v["reden"] for v in data["verschillen"]} == {
        "eigen": "eigen_bedrag",
        "weg": "niet_in_fcc",
        "nieuw": "niet_hier",
    }
    verschil = sum(
        Decimal(v["ons"]["budget"]) - Decimal(v["fcc"]["budget"])
        for v in data["verschillen"]
    )
    totaal = Decimal(data["ons"]["budget"]) - Decimal(data["fcc"]["budget"])
    assert verschil == totaal == 115
    assert data["lijkt_omgezet"] is False


# --- Totals ---


@pytest.fixture
async def instrument(db_session, in_year):
    node = CorpusNode(title="Instrument", node_type="instrument")
    persoon = Person(naam="Test Persoon")
    db_session.add_all([node, persoon])
    await db_session.flush()

    def opdracht(jaar, budget, kosten, status="actief"):
        return Opdracht(
            type="opdracht",
            titel=f"{jaar} {status}",
            begrotingsjaar=jaar,
            budget=budget and Decimal(budget),
            gerealiseerd=kosten and Decimal(kosten),
            status=status,
            instrument_id=node.id,
            verantwoordelijke_id=persoon.id,
        )

    db_session.add_all(
        [
            opdracht(2026, "0.10", "0.05"),
            opdracht(2026, "0.20", None),
            opdracht(2026, "500", "30", "geannuleerd"),
            opdracht(2025, "1000", "900"),
        ]
    )
    await db_session.flush()
    return node, persoon


async def test_totals_agree_everywhere(client, db_session, instrument):
    node, persoon = instrument
    params = {"instrument_id": str(node.id), "begrotingsjaar": 2026}
    summary = (await client.get("/api/opdrachten/summary", params=params)).json()
    assert Decimal(summary["totaal_budget"]) == Decimal("0.30")
    assert Decimal(summary["totaal_gerealiseerd"]) == Decimal("30.05")
    assert summary["count"] == 3

    fin = (await client.get(f"/api/nodes/{node.id}/financieel")).json()
    jaren = {j["begrotingsjaar"]: j for j in fin["per_jaar"]}
    assert jaren[2026]["budget"] == "0.30"
    assert jaren[2026]["gerealiseerd"] == "30.05"
    assert Decimal(fin["totaal_budget"]) == Decimal("1000.30")

    nodes = (await client.get("/api/nodes", params={"node_type": "instrument"})).json()
    kaart = next(n for n in nodes if n["id"] == str(node.id))["financieel_summary"]
    assert (kaart["begrotingsjaar"], kaart["totaal_budget"]) == (2026, "0.30")

    stats = await NotificationService(db_session).get_dashboard_stats(persoon.id)
    assert stats["active_opdracht_budget"] == Decimal("0.30")
    assert stats["begrotingsjaar"] == 2026


async def test_instrument_with_opdrachten_cannot_be_deleted(client, instrument):
    assert (await client.delete(f"/api/nodes/{instrument[0].id}")).status_code == 409


# --- Input and trail ---


@pytest.mark.parametrize("bedrag", ["1.005", "-1", "1000000000000"])
async def test_amount_that_does_not_fit_is_refused(client, instrument, bedrag):
    body = {
        "type": "opdracht",
        "titel": "X",
        "begrotingsjaar": 2026,
        "instrument_id": str(instrument[0].id),
        "budget": bedrag,
    }
    assert (await client.post("/api/opdrachten", json=body)).status_code == 422


async def test_every_change_keeps_old_and_new(client, db_session, fcc, in_year):
    fcc.zet(**{BUDGET: 100})
    await importeer(db_session)
    opdracht_id = (await rijen(db_session))[2026].id
    url = f"/api/opdrachten/{opdracht_id}"
    resp = await client.put(url, json={"budget": "120.50", "titel": "Andere titel"})
    assert resp.status_code == 200, resp.text
    await client.put(url, json={"titel": "Alleen de titel"})

    regels = (await client.get(f"{url}/wijzigingen")).json()
    gezien = [(r["bron"], r["wijzigingen"].get("budget")) for r in regels]
    assert sorted(gezien) == [
        ("bouwmeester", ["100.00", "120.50"]),
        ("fcc", [None, "100.00"]),
    ]


def test_sync_dates_are_days():
    assert FccImportService.parse_fcc_date(
        {"Laatst_gewijzigd_op": "2026-12-31"}
    ) == datetime(2026, 12, 31, tzinfo=UTC)
