"""Org plates: access, names from live data, freezing, import, zonder plek.

Plates carry frank texts, so the access tests come first: without
orgplaat:read there is nothing, not even a list.
"""

import time
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.models.activity import Activity
from bouwmeester.models.kring import Kring, KringEenheid
from bouwmeester.models.org_plaat import OrgPlaat
from bouwmeester.schema.org_plaat import check_path_template
from tests.factories import client_as, grant_role, make_org, make_person, place

YESTERDAY = date.today() - timedelta(days=1)


def _plaat(slug="2026-01", peildatum="2026-01-01", soort="gedateerd", nodes=None):
    return {
        "slug": slug,
        "soort": soort,
        "peildatum": peildatum if soort == "gedateerd" else None,
        "nav": slug,
        "titel": f"Plaat {slug}",
        "bijschrift": "Een bijschrift.",
        "bijschrift_abd": None,
        "viewbox_hoogte": 800,
        "layout": {
            "nodes": nodes
            if nodes is not None
            else [
                {
                    "id": "org-a",
                    "kind": "org",
                    "layer": "org",
                    "tone": "bzk",
                    "label": "Org A",
                    "st": [10, 10, 400, 300, 1, "Ondertitel"],
                },
                {
                    "id": "p1",
                    "kind": "chip",
                    "layer": "top",
                    "label": "Iemand",
                    "emp": "bzk",
                    "st": [20, 40, 200, 40, 1, "", "rol een"],
                },
            ],
            "edges": [
                {
                    "from": "org-a",
                    "to": "p1",
                    "kind": "geld",
                    "path": "M{A.x+A.w},{A.y+98} H{B.x+60} V{B.y-2}",
                }
            ],
        },
    }


@pytest.fixture
async def mensen(db_session):
    org = await make_org(db_session, "Directie P", "directie")
    lezer = await make_person(db_session, "Lezer Een")
    bewerker = await make_person(db_session, "Bewerker Twee")
    gewoon = await make_person(db_session, "Gewoon Drie")
    beheerder = await make_person(db_session, "Beheer Vier")
    for p in (lezer, bewerker, gewoon):
        await grant_role(db_session, p, "viewer", org)
    await grant_role(db_session, lezer, "orgplaat_lezer")
    await grant_role(db_session, bewerker, "orgplaat_bewerker")
    await grant_role(db_session, beheerder, "super_admin")
    return {
        "org": org,
        "lezer": lezer,
        "bewerker": bewerker,
        "gewoon": gewoon,
        "beheerder": beheerder,
    }


async def _maak(db_session, persoon, body):
    async with client_as(db_session, persoon) as c:
        return await c.post("/api/orgplaten", json=body)


def test_path_template_allows_box_arithmetic_only():
    assert check_path_template("M{A.x+A.w},{A.y+98} H336 V{B.y-20} H{B.x+120}")
    for slecht in (
        "M{alert(1)},0",
        "M{A.x;B.y},0",
        "M0,0 <script>",
        "M{A.constructor},0",
        "M{A.x+A.w",
    ):
        with pytest.raises(ValueError):
            check_path_template(slecht)


async def test_without_permission_there_is_nothing(db_session, mensen):
    assert (await _maak(db_session, mensen["bewerker"], _plaat())).status_code == 201
    async with client_as(db_session, mensen["gewoon"]) as c:
        assert (await c.get("/api/orgplaten")).status_code == 403
        assert (await c.get("/api/orgplaten/2026-01/bron")).status_code == 403
        assert (await c.post("/api/orgplaten", json=_plaat("x"))).status_code == 403


async def test_reader_reads_but_cannot_edit(db_session, mensen):
    await _maak(db_session, mensen["bewerker"], _plaat())
    async with client_as(db_session, mensen["lezer"]) as c:
        resp = await c.get("/api/orgplaten")
        assert resp.status_code == 200
        data = resp.json()
        assert data["kan_bewerken"] is False
        assert [p["slug"] for p in data["platen"]] == ["2026-01"]
        edge = data["platen"][0]["edges"][0]
        assert edge["from"] == "org-a" and edge["path"].startswith("M{A.x")
        assert (
            await c.put("/api/orgplaten/2026-01", json={"titel": "x"})
        ).status_code == 403


async def test_names_come_from_people_and_respect_the_objection(db_session, mensen):
    a = await make_person(db_session, "Sam Jansen")
    b = await make_person(db_session, "Sam Pieters")
    c_ = await make_person(db_session, "Kim de Vries")
    nodes = [
        {
            "id": "a",
            "kind": "chip",
            "layer": "top",
            "label": "x",
            "emp": "bzk",
            "st": [0, 0, 10, 10, 1, "", "rol a"],
            "ref": f"person:{a.id}",
        },
        {
            "id": "b",
            "kind": "mini",
            "layer": "top",
            "label": "x",
            "emp": "odi",
            "st": [0, 0, 10, 10, 1],
            "ref": f"person:{b.id}",
        },
        {
            "id": "c",
            "kind": "chip",
            "layer": "top",
            "label": "x",
            "emp": "bzk",
            "st": [0, 0, 10, 10, 1, "", "directeur"],
            "ref": f"person:{c_.id}",
            "abd": True,
        },
    ]
    await _maak(db_session, mensen["bewerker"], _plaat(nodes=nodes))
    async with client_as(db_session, mensen["lezer"]) as c:
        plaat = (await c.get("/api/orgplaten")).json()["platen"][0]
    namen = {n["id"]: n["label"] for n in plaat["nodes"]}
    assert namen == {"a": "Sam J.", "b": "Sam P.", "c": "Kim de Vries"}

    a.alleen_rol_tonen = True
    await db_session.flush()
    async with client_as(db_session, mensen["lezer"]) as c:
        plaat = (await c.get("/api/orgplaten")).json()["platen"][0]
    chip = next(n for n in plaat["nodes"] if n["id"] == "a")
    assert chip["label"] == "-"
    assert chip["st"][6] == "rol a"
    assert chip["abd"] is False


async def test_new_plate_freezes_the_previous_one(db_session, mensen):
    await _maak(db_session, mensen["bewerker"], _plaat())
    async with client_as(db_session, mensen["bewerker"]) as c:
        resp = await c.post(
            "/api/orgplaten/nieuw",
            json={
                "slug": "2026-02",
                "peildatum": "2026-02-01",
                "nav": "feb",
                "titel": "Februari",
            },
        )
        assert resp.status_code == 201
        # A change to the frozen plate is refused for an editor...
        resp = await c.put("/api/orgplaten/2026-01", json={"titel": "Anders"})
        assert resp.status_code == 409
        # ...and the newest stays editable.
        assert (
            await c.put("/api/orgplaten/2026-02", json={"titel": "Feb"})
        ).status_code == 200
    async with client_as(db_session, mensen["beheerder"]) as c:
        zonder = await c.put("/api/orgplaten/2026-01", json={"titel": "Anders"})
        assert zonder.status_code == 422
        met = await c.put(
            "/api/orgplaten/2026-01",
            json={"titel": "Anders", "correctie_notitie": "Titel klopte niet"},
        )
        assert met.status_code == 200
    soorten = set((await db_session.execute(select(Activity.event_type))).scalars())
    assert {"orgplaat.nieuw", "orgplaat.gecorrigeerd"} <= soorten


async def test_import_is_idempotent_and_never_overwrites_frozen(db_session, mensen):
    persoon = await make_person(db_session, "Rik Bos")
    body = {
        "platen": [
            {**_plaat("2026-01"), "bevroren": True},
            _plaat("2026-02", "2026-02-01"),
            _plaat("straks", soort="scenario"),
        ],
        "koppelingen": {"p1": str(persoon.id)},
    }
    async with client_as(db_session, mensen["bewerker"]) as c:
        assert (await c.post("/api/orgplaten/import", json=body)).status_code == 403
    async with client_as(db_session, mensen["beheerder"]) as c:
        eerste = (await c.post("/api/orgplaten/import", json=body)).json()
        assert sorted(eerste["aangemaakt"]) == ["2026-01", "2026-02", "straks"]
        assert eerste["gekoppelde_nodes"] == 3
        tweede = (await c.post("/api/orgplaten/import", json=body)).json()
        assert sorted(tweede["ongewijzigd"]) == ["2026-01", "2026-02", "straks"]
        body["platen"][0]["titel"] = "Veranderd"
        derde = (await c.post("/api/orgplaten/import", json=body)).json()
        assert derde["bevroren_overgeslagen"] == ["2026-01"]
        lijst = (await c.get("/api/orgplaten")).json()["platen"]
    assert [p["slug"] for p in lijst] == ["2026-01", "2026-02", "straks"]
    assert lijst[0]["titel"] == "Plaat 2026-01"
    chip = next(n for n in lijst[1]["nodes"] if n["id"] == "p1")
    assert chip["person_id"] == str(persoon.id) and chip["label"] == "Rik"


async def test_zonder_plek_lists_circle_members_missing_from_the_plate(
    db_session, mensen
):
    kring = Kring(naam="Kring P", slug="kring-p")
    db_session.add(kring)
    await db_session.flush()
    db_session.add(
        KringEenheid(kring_id=kring.id, organisatie_eenheid_id=mensen["org"].id)
    )
    op_plaat = await make_person(db_session, "Op Plaat")
    ernaast = await make_person(db_session, "Er Naast")
    await place(db_session, op_plaat, mensen["org"])
    await place(db_session, ernaast, mensen["org"])
    nodes = [
        {
            "id": "x",
            "kind": "chip",
            "layer": "top",
            "label": "x",
            "emp": "bzk",
            "st": [0, 0, 10, 10, 1],
            "ref": f"person:{op_plaat.id}",
        },
    ]
    body = _plaat(peildatum=date.today().isoformat(), nodes=nodes)
    body["kring_id"] = str(kring.id)
    assert (await _maak(db_session, mensen["bewerker"], body)).status_code == 201
    async with client_as(db_session, mensen["bewerker"]) as c:
        plaat = (await c.get("/api/orgplaten")).json()["platen"][0]
    namen = {z["naam"] for z in plaat["zonder_plek"]}
    assert "Er Naast" in namen and "Op Plaat" not in namen
    # Readers do not get the list.
    async with client_as(db_session, mensen["lezer"]) as c:
        assert (await c.get("/api/orgplaten")).json()["platen"][0]["zonder_plek"] == []


async def test_activity_holds_no_plate_text(db_session, mensen):
    body = _plaat()
    body["bijschrift"] = "Geheime opmerking"
    await _maak(db_session, mensen["bewerker"], body)
    rows = (await db_session.execute(select(Activity.details))).scalars().all()
    assert all("Geheime" not in str(d) for d in rows)
    assert (await db_session.execute(select(OrgPlaat))).scalar_one().slug == "2026-01"


async def test_link_names_in_bouwmeester_and_keep_them_on_reimport(db_session, mensen):
    rik = await make_person(db_session, "Rik Bos")
    await make_person(db_session, "Rik Smit")
    body = {
        "platen": [
            {**_plaat("2026-01"), "bevroren": True},
            _plaat("2026-02", "2026-02-01"),
        ]
    }
    async with client_as(db_session, mensen["bewerker"]) as c:
        assert (await c.get("/api/orgplaten/namen/koppelingen")).status_code == 403
        assert (
            await c.put(
                "/api/orgplaten/namen/koppelingen",
                json={"koppelingen": {"p1": str(rik.id)}},
            )
        ).status_code == 403
    async with client_as(db_session, mensen["beheerder"]) as c:
        await c.post("/api/orgplaten/import", json=body)
        body["platen"][0]["layout"]["nodes"][1]["label"] = "Rik"
        body["platen"][1]["layout"]["nodes"][1]["label"] = "Rik"
        await c.post("/api/orgplaten/import", json={"platen": [body["platen"][1]]})
        namen = (await c.get("/api/orgplaten/namen/koppelingen")).json()
        assert [n["node_id"] for n in namen] == ["p1"]
        assert namen[0]["person_id"] is None
        assert namen[0]["platen"] == ["2026-01", "2026-02"]
        assert {s["naam"] for s in namen[0]["suggesties"]} == {"Rik Bos", "Rik Smit"}

        r = await c.put(
            "/api/orgplaten/namen/koppelingen",
            json={"koppelingen": {"p1": str(rik.id)}},
        )
        assert r.json() == {"gekoppelde_nodes": 2, "platen": 2}
        namen = (await c.get("/api/orgplaten/namen/koppelingen")).json()
        assert namen[0]["person_naam"] == "Rik Bos"

        # A re-import of the same export, without links, keeps them, and the
        # frozen plate stays as it was.
        opnieuw = (await c.post("/api/orgplaten/import", json=body)).json()
        assert opnieuw["bevroren_overgeslagen"] == ["2026-01"]
        lijst = (await c.get("/api/orgplaten")).json()["platen"]
        for plaat in lijst:
            chip = next(n for n in plaat["nodes"] if n["id"] == "p1")
            assert chip["person_id"] == str(rik.id)

        r = await c.put(
            "/api/orgplaten/namen/koppelingen", json={"koppelingen": {"p1": None}}
        )
        assert r.json()["gekoppelde_nodes"] == 2
        r = await c.put(
            "/api/orgplaten/namen/koppelingen",
            json={"koppelingen": {"p1": "00000000-0000-0000-0000-000000000000"}},
        )
        assert r.status_code == 422


async def test_every_save_keeps_a_version_and_history_imports_once(db_session, mensen):
    eerder = _plaat("2026-02", "2026-02-01")
    eerder["layout"]["nodes"][1]["st"] = [20, 80, 200, 40, 1, "", "oude rol"]
    item = {
        **_plaat("2026-02", "2026-02-01"),
        "geschiedenis": [
            {**eerder, "datum": "2026-02-01T10:00:00+01:00", "notitie": "Eerste opzet"},
            # the same state again: counts once
            {**eerder, "datum": "2026-02-02T10:00:00+01:00", "notitie": "Niets"},
        ],
    }
    async with client_as(db_session, mensen["beheerder"]) as c:
        eerste = (await c.post("/api/orgplaten/import", json={"platen": [item]})).json()
        assert eerste["versies"] == 2
        tweede = (await c.post("/api/orgplaten/import", json={"platen": [item]})).json()
        assert tweede["versies"] == 0

    async with client_as(db_session, mensen["bewerker"]) as c:
        r = await c.put(
            "/api/orgplaten/2026-02",
            json={"titel": "Nieuwe titel", "notitie": "Titel korter"},
        )
        assert r.status_code == 200
        # saving the same again adds nothing
        await c.put("/api/orgplaten/2026-02", json={"titel": "Nieuwe titel"})
        versies = (await c.get("/api/orgplaten/2026-02/versies")).json()
        assert [v["notitie"] for v in versies] == [
            "Titel korter",
            "Geïmporteerd uit nldd-org",
            "Eerste opzet",
        ]
        assert versies[0]["door"] == "Bewerker Twee"
        assert versies[2]["bron"] == "nldd-org"
        oud = (await c.get(f"/api/orgplaten/2026-02/versies/{versies[2]['id']}")).json()
        assert oud["layout"]["nodes"][1]["st"][6] == "oude rol"
        assert oud["titel"] == "Plaat 2026-02"

    async with client_as(db_session, mensen["lezer"]) as c:
        assert (await c.get("/api/orgplaten/2026-02/versies")).status_code == 403


def test_path_check_does_not_backtrack():
    """A long number before a wrong character once took days to refuse."""
    begin = time.monotonic()
    with pytest.raises(ValueError):
        check_path_template("M{" + "1" * 400 + "x}")
    assert time.monotonic() - begin < 1


async def test_null_is_refused_not_stored(db_session, mensen):
    await _maak(db_session, mensen["bewerker"], _plaat())
    async with client_as(db_session, mensen["bewerker"]) as c:
        for veld in ("titel", "nav", "bijschrift", "viewbox_hoogte", "layout"):
            resp = await c.put("/api/orgplaten/2026-01", json={veld: None})
            assert resp.status_code == 422, veld


async def test_a_change_on_an_old_state_is_refused(db_session, mensen):
    await _maak(db_session, mensen["bewerker"], _plaat())
    async with client_as(db_session, mensen["bewerker"]) as c:
        basis = (await c.get("/api/orgplaten/2026-01/bron")).json()["layout_sha256"]
        body = {"titel": "Eerste", "basis_sha256": basis}
        eerste = await c.put("/api/orgplaten/2026-01", json=body)
        assert eerste.status_code == 200
        body = {"titel": "Tweede", "basis_sha256": basis}
        assert (await c.put("/api/orgplaten/2026-01", json=body)).status_code == 409
        body["basis_sha256"] = eerste.json()["layout_sha256"]
        assert (await c.put("/api/orgplaten/2026-01", json=body)).status_code == 200


async def test_role_only_does_not_point_a_reader_at_the_person(db_session, mensen):
    a = await make_person(db_session, "Bezwaar Maker")
    a.alleen_rol_tonen = True
    chip = _plaat()["layout"]["nodes"][1] | {"ref": f"person:{a.id}"}
    await _maak(db_session, mensen["bewerker"], _plaat(nodes=[chip]))
    for wie, verwacht in (("lezer", None), ("bewerker", str(a.id))):
        async with client_as(db_session, mensen[wie]) as c:
            plaat = (await c.get("/api/orgplaten")).json()["platen"][0]
        assert plaat["nodes"][0]["person_id"] == verwacht
