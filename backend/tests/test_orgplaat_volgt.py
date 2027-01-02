"""The newest plate follows the organisation; older ones and scenarios do not.

Invented names only.
"""

import copy
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.models.kring import (
    Kring,
    KringEenheid,
    KringSamenwerkingsverband,
)
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.services.orgplaat_volgt import _groei
from tests.factories import client_as, grant_role, make_org, make_person, place

VANDAAG = date.today()


def vak(id_, label, x, y, w, h, kind="group"):
    n = {"id": id_, "kind": kind, "layer": "org", "st": [x, y, w, h, 1]}
    if kind == "group":
        n["st"].append(label)
    elif kind == "card":
        n["lines"] = label.split("\n")
    else:
        n["label"] = label
    return n


def chip(id_, label, x, y, persoon=None, emp="aaa", kind="chip"):
    n = {
        "id": id_,
        "kind": kind,
        "layer": "top",
        "label": label,
        "emp": emp,
        "st": [x, y, 50, 20, 1, "", "rol"],
    }
    if persoon is not None:
        n["ref"] = f"person:{persoon.id}"
    return n


def plaat(nodes, slug="nu", peildatum=VANDAAG.isoformat(), soort="gedateerd"):
    return {
        "slug": slug,
        "soort": soort,
        "peildatum": peildatum if soort == "gedateerd" else None,
        "nav": slug,
        "titel": slug,
        "viewbox_hoogte": 1000,
        "layout": {"nodes": nodes, "edges": []},
    }


@pytest.fixture
async def w(db_session):
    """Dienst Fruit with two teams is the circle; the ministry around it is not."""
    m = await make_org(db_session, "Ministerie van Appels", "ministerie")
    dienst = await make_org(db_session, "Dienst Fruit", "dienst", m)
    appel = await make_org(db_session, "Team Appel", "team", dienst)
    peer = await make_org(db_session, "Team Peer", "team", dienst)
    kring = Kring(naam="Fruit", slug="fruit")
    db_session.add(kring)
    await db_session.flush()
    db_session.add(
        KringEenheid(
            kring_id=kring.id, organisatie_eenheid_id=dienst.id, met_subeenheden=True
        )
    )
    bewerker = await make_person(db_session, "Bewerker Twee")
    await grant_role(db_session, bewerker, "orgplaat_bewerker")
    mens = {
        n.split()[0].lower(): await make_person(db_session, n)
        for n in ("Ada Bos", "Bo Dijk", "Cas Eik", "Dee Fris")
    }
    await place(db_session, mens["ada"], appel)
    await place(db_session, mens["bo"], appel)
    await db_session.flush()
    return {
        "m": m, "dienst": dienst, "appel": appel, "peer": peer, "kring": kring,
        "bewerker": bewerker, **mens,
    }  # fmt: skip


M = vak("m", "Ministerie van Appels", 0, 0, 900, 900, "org")
D = vak("d", "Dienst Fruit", 20, 100, 700, 600)
APPEL = vak("a", "Team Appel", 40, 150, 200, 100)
ONDER = vak("o", "Product Onder", 40, 300, 200, 100, "card")


async def _maak(c, w, nodes, **kw):
    body = {**plaat(copy.deepcopy(nodes), **kw), "kring_id": str(w["kring"].id)}
    r = await c.post("/api/orgplaten", json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def _op(c, slug="nu"):
    platen = (await c.get("/api/orgplaten")).json()["platen"]
    p = next(p for p in platen if p["slug"] == slug)
    return p, {n["id"]: n for n in p["nodes"]}


def _namen(nodes):
    return sorted(n["label"] for n in nodes.values() if n["kind"] in ("chip", "mini"))


def _binnen(a, b):
    ax, ay, aw, ah = a["st"][:4]
    bx, by, bw, bh = b["st"][:4]
    return ax >= bx and ay >= by and ax + aw <= bx + bw and ay + ah <= by + bh


async def test_people_of_a_team_stand_in_its_box(db_session, w):
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, APPEL, ONDER, chip("c", "Ada", 60, 190, w["ada"])])
        p, n = await _op(c)
        assert _namen(n) == ["Ada", "Bo"]
        assert n["c"]["st"][:2] == [60, 190]  # stays where it was drawn
        bo = next(x for x in n.values() if x["label"] == "Bo")
        assert _binnen(bo, n["a"]) and bo["st"][:2] != [60, 190]

        # Someone joins, someone leaves: nobody touches the plate.
        await place(db_session, w["cas"], w["appel"])
        (await _plaatsing(db_session, w["ada"])).eind_datum = VANDAAG - timedelta(1)
        await db_session.flush()
        _, n = await _op(c)
        assert _namen(n) == ["Bo", "Cas"]


async def _plaatsing(db, persoon):
    return await db.scalar(
        select(PersonOrganisatieEenheid).where(
            PersonOrganisatieEenheid.person_id == persoon.id
        )
    )


async def test_a_full_box_grows_and_moves_what_is_below(db_session, w):
    for i in range(12):
        await place(
            db_session, await make_person(db_session, f"Mens{i} Aa"), w["appel"]
        )
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, APPEL, ONDER])
        p, n = await _op(c)
        mensen = [x for x in n.values() if x["kind"] == "mini"]
        assert len(mensen) == 14
        assert all(_binnen(x, n["a"]) for x in mensen)
        for i, a in enumerate(mensen):
            for b in mensen[i + 1 :]:
                assert not (
                    a["st"][0] < b["st"][0] + b["st"][2]
                    and b["st"][0] < a["st"][0] + a["st"][2]
                    and a["st"][1] < b["st"][1] + b["st"][3]
                    and b["st"][1] < a["st"][1] + a["st"][3]
                )
        assert n["o"]["st"][1] >= n["a"]["st"][1] + n["a"]["st"][3]
        assert _binnen(n["a"], n["d"]) and _binnen(n["d"], n["m"])
        # Only as much taller as it takes, and the plate had room for that.
        assert n["d"]["st"][3] < D["st"][3] + 40 and p["viewbox_hoogte"] == 1000

        # Saving what the editor shows changes nothing.
        bron = (await c.get("/api/orgplaten/nu/bron")).json()
        r = await c.put(
            "/api/orgplaten/nu",
            json={"layout": bron["layout"], "viewbox_hoogte": bron["viewbox_hoogte"]},
        )
        assert r.status_code == 200, r.text
        assert r.json()["layout"] == bron["layout"]
        assert (await _op(c))[1] == n


def test_growing_moves_no_more_than_needed():
    nodes = [
        vak("links", "Links", 0, 0, 100, 300),
        vak("rechts", "Rechts", 110, 0, 300, 200),
        vak("a", "A", 120, 40, 100, 80, "card"),
        vak("b", "B", 230, 40, 100, 80, "card"),
        vak("onder", "Onder", 120, 130, 200, 60),
        chip("x", "Xan", 130, 150),
        vak("voet", "Voet", 0, 310, 410, 50),
    ]
    _groei(nodes, nodes[2], 30)
    st = {n["id"]: n["st"][:4] for n in nodes}
    assert st["links"] == [0, 0, 100, 300]  # another column
    assert st["a"][3] == st["b"][3] == 110  # one row stays one row
    assert st["onder"] == [120, 160, 200, 60] and st["x"][1] == 180
    assert st["rechts"] == [110, 0, 300, 230]
    assert st["voet"][1] == 310  # there was room
    _groei(nodes, nodes[2], 100)
    st = {n["id"]: n["st"][:4] for n in nodes}
    assert st["rechts"][3] == 330 and st["voet"][1] == 354
    assert st["links"][3] == 300


async def test_names_rename_role_and_loose_names(db_session, w):
    (await _plaatsing(db_session, w["ada"])).functietitel = "Teelt"
    nodes = [
        M, D, APPEL,
        chip("x", "Ada", 60, 190),  # nobody linked it
        chip("y", "Onbekend", 120, 190),  # not in Bouwmeester
        chip("z", "Dee", 760, 190, w["dee"]),  # in the ministry, outside the circle
    ]  # fmt: skip
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
        assert _namen(n) == ["Ada", "Bo", "Dee", "Onbekend"]
        assert n["x"]["person_id"] == str(w["ada"].id)
        assert n["x"]["st"][6] == "Teelt"

        bron = (await c.get("/api/orgplaten/nu/bron")).json()
        assert bron["vakken"]["a"] == {
            "soort": "eenheid", "id": str(w["appel"].id), "mensen": True,
        }  # fmt: skip
        assert bron["vakken"]["m"]["mensen"] is False

        # The box is known by its link, so a new name follows.
        for v in bron["layout"]["nodes"]:
            if v["id"] == "a":
                v["ref"] = f"eenheid:{w['appel'].id}"
        await c.put("/api/orgplaten/nu", json={"layout": bron["layout"]})
        w["appel"].naam = "Team Goudreinet"
        await db_session.flush()
        assert (await _op(c))[1]["a"]["st"][5] == "Team Goudreinet"


async def test_a_new_team_gets_a_box(db_session, w):
    await place(db_session, w["cas"], w["peer"])
    await grant_role(db_session, w["dee"], "unit_manager", w["peer"])
    nodes = [
        M, D, APPEL, ONDER,
        chip("p", "Bo", 60, 340, w["bo"]),  # in a product, may stay
        chip("q", "Dee", 120, 340, await make_person(db_session, "Weg Is")),
    ]  # fmt: skip
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
        assert _namen(n) == ["Ada", "Bo", "Bo", "Cas", "Dee"]
        peer = n[f"volgt-{w['peer'].id}"]
        assert peer["lines"] == ["Team Peer"] and _binnen(peer, n["d"])
        mens = {x["label"]: x for x in n.values() if x["kind"] in ("chip", "mini")}
        assert _binnen(mens["Cas"], peer) and mens["Cas"]["kind"] == "mini"
        # who leads it stands large, with a role
        assert _binnen(mens["Dee"], peer) and mens["Dee"]["kind"] == "chip"
        assert mens["Dee"]["st"][6] == "leidinggevende"

        # Dragged somewhere else it stays there.
        bron = (await c.get("/api/orgplaten/nu/bron")).json()
        for x in bron["layout"]["nodes"]:
            if x["id"] == peer["id"]:
                x["st"][:2] = [400, 400]
        await c.put("/api/orgplaten/nu", json={"layout": bron["layout"]})
        assert (await _op(c))[1][peer["id"]]["st"][:2] == [400, 400]


async def test_the_plate_does_not_get_emptier(db_session, w):
    """Who moves to a team takes the role along, also who leads the eenheid above
    it. In a team where the others stand small, a second place is small too."""
    for m in ("cas", "dee"):
        await place(db_session, w[m], w["peer"])
    await place(db_session, w["cas"], w["appel"])
    await place(db_session, w["dee"], w["dienst"])
    await grant_role(db_session, w["dee"], "unit_manager", w["dienst"])
    nodes = [
        M, D, APPEL,
        {"id": "ada", "kind": "mini", "layer": "top", "label": "Ada", "emp": "aaa",
         "st": [50, 190, 50, 20, 1], "ref": f"person:{w['ada'].id}"},
        chip("cas", "Cas", 400, 300, w["cas"]),
        chip("dee", "Dee", 500, 300, w["dee"]),
    ]  # fmt: skip
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
    peer = n[f"volgt-{w['peer'].id}"]
    for i in ("cas", "dee"):
        assert _binnen(n[i], peer) and n[i]["kind"] == "chip"
        assert n[i]["st"][6] == "rol" and n[i]["emp"] == "aaa"
    assert _namen(n).count("Dee") == 1
    tweede = [x for x in n.values() if x["label"] == "Cas" and x["id"] != "cas"]
    assert [(x["kind"], x["emp"]) for x in tweede] == [("mini", "aaa")]
    assert _binnen(tweede[0], n["a"])


async def test_in_a_team_members_are_drawn_alike(db_session, w):
    """Small, with their own employer, in the rhythm of the rows that are there."""
    for m in ("cas", "dee"):
        await place(db_session, w[m], w["peer"])
    kleur = await make_person(db_session, "Gijs Haak")
    agent = await make_person(db_session, "Robo Tik")
    agent.is_agent = True
    await place(db_session, kleur, w["appel"])
    await place(db_session, agent, w["appel"])
    await place(db_session, w["dee"], w["appel"])
    nodes = [
        M, D, APPEL,
        chip("cas", "Cas", 400, 300, w["cas"]),  # drawn in the dienst itself
        chip("a1", "Ada", 45, 185, w["ada"], kind="mini"),
        chip("b1", "Bo", 45, 208, w["bo"], kind="mini"),
        chip("x1", "Xan", 103, 185, kind="mini"),
        chip("x2", "Yam", 103, 208, kind="mini"),
        chip("x3", "Zed", 161, 185, kind="mini"),
        chip("x4", "Zus", 161, 208, kind="mini"),
        chip("dee", "Dee", 500, 400, w["dee"], emp="bbb"),
    ]  # fmt: skip
    for n in nodes[4:10]:
        n["st"] = n["st"][:5]
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
    assert "Robo" not in _namen(n)
    peer = n[f"volgt-{w['peer'].id}"]
    assert n["cas"]["kind"] == "chip" and _binnen(n["cas"], peer)
    dee = [x for x in n.values() if x["label"] == "Dee"]
    assert len(dee) == 2 and {x["emp"] for x in dee} == {"bbb"}
    gijs = next(x for x in n.values() if x["label"] == "Gijs")
    assert gijs["emp"] == "ext"  # not known, so not guessed
    in_appel = [x for x in [*dee, gijs] if _binnen(x, n["a"])]
    assert sorted(x["st"][:2] for x in in_appel) == [[45, 231], [103, 231]]


async def test_small_names_are_written_alike(db_session, w):
    w["ada"].naam = "Ada Bo van den Langeboom"
    await db_session.flush()
    klein = [
        chip("a1", "Ada", 45, 185, w["ada"], kind="mini") | {"abd": True},
        chip("x1", "Kim Lo van der Plas", 103, 185, kind="mini"),
        chip("x2", "Kim Lo", 161, 185, kind="mini"),
    ]
    groot = chip("baas", "Cas", 300, 300, w["cas"]) | {"abd": True}
    await place(db_session, w["cas"], w["dienst"])
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, APPEL, groot, *klein])
        _, n = await _op(c)
    assert [n[i]["label"] for i in ("a1", "x1", "x2")] == ["Ada Bo", "Kim Lo", "Kim Lo"]
    assert n["baas"]["label"] == "Cas Eik"  # large, and room for it


async def test_a_long_name_gives_way_to_the_abbreviation(db_session, w):
    w["appel"].naam = "Team Appels, Peren en ander Fruit uit eigen Tuin"
    w["appel"].afkorting = "TAP"
    await db_session.flush()
    a = {**APPEL, "ref": f"eenheid:{w['appel'].id}"}
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, a])
        assert (await _op(c))[1]["a"]["st"][5] == "TAP"


async def test_role_only_does_not_tell_a_reader_who(db_session, w):
    lezer = await make_person(db_session, "Lezer Drie")
    await grant_role(db_session, lezer, "orgplaat_lezer")
    w["bo"].alleen_rol_tonen = True
    await db_session.flush()
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, APPEL])
    async with client_as(db_session, lezer) as c:
        tekst = (await c.get("/api/orgplaten")).text
    assert str(w["ada"].id) in tekst
    assert str(w["bo"].id) not in tekst
    assert '"Bo"' not in tekst


async def test_who_is_in_a_team_and_above_it_is_drawn_once(db_session, w):
    await place(db_session, w["cas"], w["dienst"])
    await place(db_session, w["cas"], w["peer"])
    await place(db_session, w["dee"], w["dienst"])
    await place(db_session, w["dee"], w["peer"])
    await grant_role(db_session, w["dee"], "unit_manager", w["dienst"])
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, APPEL])
        _, n = await _op(c)
    namen = _namen(n)
    assert namen.count("Cas") == 1
    assert namen.count("Dee") == 1  # also who leads the dienst


async def test_a_linked_box_replaces_the_one_that_came_by_itself(db_session, w):
    await place(db_session, w["cas"], w["peer"])
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, [M, D, APPEL, ONDER])
        bron = (await c.get("/api/orgplaten/nu/bron")).json()
        assert f"volgt-{w['peer'].id}" in bron["vakken"]
        for n in bron["layout"]["nodes"]:
            if n["id"] == "o":
                n["ref"] = f"eenheid:{w['peer'].id}"
        r = await c.put("/api/orgplaten/nu", json={"layout": bron["layout"]})
        assert r.status_code == 200, r.text
        _, n = await _op(c)
    assert f"volgt-{w['peer'].id}" not in n
    assert _namen(n).count("Cas") == 1
    cas = next(x for x in n.values() if x["label"] == "Cas")
    assert _binnen(cas, n["o"])


async def test_an_older_plate_and_a_scenario_stand_still(db_session, w):
    async with client_as(db_session, w["bewerker"]) as c:
        gisteren = (VANDAAG - timedelta(1)).isoformat()
        await _maak(c, w, [M, D, APPEL], slug="oud", peildatum=gisteren)
        await _maak(c, w, [M, D, APPEL], slug="idee", soort="scenario")
        assert _namen((await _op(c, "oud"))[1]) == ["Ada", "Bo"]
        assert _namen((await _op(c, "idee"))[1]) == []

        # A new plate freezes the last one with the people of its last day.
        r = await c.post(
            "/api/orgplaten/nieuw",
            json={
                "slug": "nu",
                "nav": "nu",
                "titel": "nu",
                "peildatum": VANDAAG.isoformat(),
            },  # fmt: skip
        )
        assert r.status_code == 201, r.text
        await place(db_session, w["cas"], w["appel"])
        assert _namen((await _op(c, "nu"))[1]) == ["Ada", "Bo", "Cas"]
        assert "Cas" not in _namen((await _op(c, "oud"))[1])


async def test_who_leads_stands_first_and_beside_the_title(db_session, w):
    """Large names by who leads and last name; in a group of teams who leads it
    stands beside the title, clear of the lines drawn there."""
    noor = await make_person(db_session, "Noor van de Aak")
    groep = await make_org(db_session, "Cluster Oogst", "cluster", w["dienst"])
    for m in (w["cas"], w["dee"], noor):
        await place(db_session, m, w["dienst"])
        await place(db_session, m, w["peer"])
    await grant_role(db_session, w["dee"], "unit_manager", w["dienst"])
    await grant_role(db_session, w["cas"], "unit_manager", groep)
    nodes = [
        M, D, APPEL,
        vak("g", "Cluster Oogst", 40, 300, 640, 120),
        vak("t", "Product Kern", 50, 332, 200, 80, "card"),
        chip("cas", "Cas", 400, 200, w["cas"]),
        chip("dee", "Dee", 500, 200, w["dee"]),
        chip("noor", "Noor", 600, 200, noor),
    ]  # fmt: skip
    body = plaat(copy.deepcopy(nodes)) | {"kring_id": str(w["kring"].id)}
    body["layout"]["edges"] = [
        {"from": "a", "to": "t", "kind": "geld", "path": "M10,200 H660 V332"}
    ]
    async with client_as(db_session, w["bewerker"]) as c:
        r = await c.post("/api/orgplaten", json=body)
        assert r.status_code == 201, r.text
        p, n = await _op(c)
    peer = n[f"volgt-{w['peer'].id}"]
    namen = [x for x in n.values() if x["kind"] == "chip" and _binnen(x, peer)]
    namen.sort(key=lambda x: (x["st"][1], x["st"][0]))
    assert [x["label"] for x in namen] == ["Dee", "Noor", "Cas"]
    kop = next(x for x in n.values() if x["label"] == "Cas" and x not in namen)
    x, y, b, h = kop["st"][:4]
    assert _binnen(kop, n["g"]) and y + h <= n["t"]["st"][1]
    assert x > 200 and x + b <= 658
    assert p["edges"][0]["path"] == f"M10,200 H660 V{n['t']['st'][1]:g}"


async def test_the_dot_follows_the_employer(db_session, w):
    """Of the placement, or of what the eenheid is a part of. Unknown keeps the
    drawn one. Who is large in one team is small in another one."""
    w["m"].afkorting = "BZK"
    geo = await make_org(db_session, "Geonovum", "stichting")
    extra = await make_person(db_session, "Cas Appelaar")
    await place(db_session, extra, w["peer"])
    plek = await _plaatsing(db_session, extra)
    plek.dienstverband, plek.werkgever_eenheid_id = "op_opdracht", geo.id
    baas = await make_org(db_session, "Dienst Mest", "dienst")
    baas.afkorting = "ODI"
    bo = await _plaatsing(db_session, w["bo"])
    bo.dienstverband, bo.werkgever_eenheid_id = "op_opdracht", baas.id
    await place(db_session, w["cas"], w["appel"])
    (await _plaatsing(db_session, w["cas"])).dienstverband = "extern"
    await place(db_session, w["dee"], w["appel"])
    await place(db_session, w["dee"], w["peer"])
    nodes = [
        M, D, APPEL, vak("p", "Team Peer", 300, 150, 200, 100),
        chip("ada", "Ada", 50, 190, w["ada"]),
        chip("bo", "Bo", 110, 190, w["bo"]),
        chip("cas", "Cas", 170, 190, w["cas"]),
        chip("dee", "Dee", 310, 190, w["dee"]),
        chip("los", "Ada", 400, 190),  # someone else, not in Bouwmeester
    ]  # fmt: skip
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
    assert [n[i]["emp"] for i in ("ada", "bo", "cas")] == ["bzk", "odi", "aaa"]
    assert next(x for x in n.values() if x["label"] == "Cas A.")["emp"] == "geo"
    assert (n["ada"]["label"], n["los"]["label"]) == ("Ada B.", "Ada")
    dee = [x for x in n.values() if x["label"] == "Dee"]
    assert sorted(x["kind"] for x in dee) == ["chip", "mini"]


async def test_the_dot_of_who_stands_outside_the_circle_follows_too(db_session, w):
    """The director above the circle has the employer of every other screen. Who
    has two employers, or none that is known, keeps the drawn dot."""
    w["m"].afkorting = "BZK"
    odi = await make_org(db_session, "Dienst Mest", "agentschap")
    odi.afkorting = "ODI"
    for wie, *plekken in (("cas", w["m"]), ("dee", w["m"], odi)):
        for plek in plekken:
            await place(db_session, w[wie], plek)
    fee = await make_person(db_session, "Fee Gans")
    nodes = [
        M, D, APPEL,
        chip("cas", "Cas", 750, 20, w["cas"]),
        chip("dee", "Dee", 750, 60, w["dee"]),
        chip("fee", "Fee", 750, 90, fee),
    ]  # fmt: skip
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
    assert [n[i]["emp"] for i in ("cas", "dee", "fee")] == ["bzk", "aaa", "aaa"]


async def test_a_role_goes_above_the_small_names(db_session, w):
    """Who comes to a team with a role stands above the members, and all of them
    stay in the box. Accents do not make someone another person."""
    zoe = await make_person(db_session, "Zoë Xander")
    await place(db_session, zoe, w["appel"])
    await place(db_session, w["cas"], w["appel"])
    kaart = vak("a", "Team Appel", 40, 150, 200, 100, "card")
    nodes = [
        M, D, kaart, vak("o", "Product Onder", 40, 270, 200, 300, "card"),
        chip("ada", "Ada", 50, 190, w["ada"], kind="mini"),
        chip("bo", "Bo", 110, 190, w["bo"], kind="mini"),
        chip("zoe", "Zoe X.", 50, 220, kind="mini"),
        chip("cas", "Cas", 400, 200, w["cas"]),
    ]  # fmt: skip
    for n in nodes[4:7]:
        n["st"] = n["st"][:5]
    async with client_as(db_session, w["bewerker"]) as c:
        await _maak(c, w, nodes)
        _, n = await _op(c)
    assert [x for x in _namen(n) if x.startswith("Zo")] == ["Zoë"]
    mensen = [n[i] for i in ("cas", "ada", "bo", "zoe")]
    assert all(_binnen(x, n["a"]) for x in mensen)
    assert [x["st"][1] for x in mensen] == [190, 238, 238, 268]
    assert n["o"]["st"][1] >= n["a"]["st"][1] + n["a"]["st"][3]


async def test_who_leaves_the_circle_goes_to_the_box_of_the_new_employer(db_session, w):
    bureau = await make_org(db_session, "Bureau Bes", "stichting")
    buiten = vak("b", "Bureau Bes", 950, 0, 180, 100, "org")
    await place(db_session, w["cas"], bureau)  # was never in the circle
    async with client_as(db_session, w["bewerker"]) as c:
        gisteren = VANDAAG - timedelta(1)
        for mens in ("ada", "bo"):
            (await _plaatsing(db_session, w[mens])).start_datum = gisteren
        await _maak(
            c, w, [M, D, APPEL, buiten, chip("c", "Ada", 60, 190, w["ada"])],
            peildatum=gisteren.isoformat(),
        )  # fmt: skip
        # Both leave today: one for the bureau, one for a place without a box.
        for mens in ("ada", "bo"):
            (await _plaatsing(db_session, w[mens])).eind_datum = VANDAAG
        elders = await make_org(db_session, "Stichting Framboos", "stichting")
        await place(db_session, w["ada"], bureau)
        await place(db_session, w["bo"], elders)
        # In the circle, in a partnership the plate has no box for: still missing.
        svb = Samenwerkingsverband(naam="Werkgroep Kers", type="programma")
        db_session.add(svb)
        await db_session.flush()
        db_session.add_all(
            [
                KringSamenwerkingsverband(
                    kring_id=w["kring"].id, samenwerkingsverband_id=svb.id
                ),
                PersoonSamenwerkingsverband(
                    person_id=w["dee"].id,
                    samenwerkingsverband_id=svb.id,
                    start_datum=VANDAAG,
                ),
            ]
        )
        await db_session.flush()
        p, n = await _op(c)
        assert _namen(n) == ["Ada"]
        assert n["c"]["st"][6] == "rol" and _binnen(n["c"], n["b"])
        assert [z["naam"] for z in p["zonder_plek"]] == ["Dee Fris"]

        # Saved like that, it stays like that.
        bron = (await c.get("/api/orgplaten/nu/bron")).json()
        r = await c.put(
            "/api/orgplaten/nu",
            json={"layout": bron["layout"], "viewbox_hoogte": bron["viewbox_hoogte"]},
        )
        assert r.status_code == 200, r.text
        _, opnieuw = await _op(c)
        assert opnieuw == n
