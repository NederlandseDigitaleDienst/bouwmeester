"""Org plates next to the organisation: recognising boxes, differences, taking over.

Invented names only. The rights tests matter most: the right to edit plates
gives no say over the organisation, and a plate never changes it by itself.
"""

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.models.org_plaat import OrgPlaat
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.services.merge_organisatie_eenheden import (
    merge_organisatie_eenheden,
)
from bouwmeester.services.orgplaat_service import _passend
from bouwmeester.services.orgplaat_vergelijking import soort_voor, vak_label
from tests.factories import client_as, grant_role, make_org, make_person, place

VANDAAG = date.today().isoformat()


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


def plaat(nodes, slug="nu", peildatum=VANDAAG, soort="gedateerd"):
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
    """Two ministries. On the plate Directie Water moved from A to B."""
    a = await make_org(db_session, "Ministerie van Appels", "ministerie")
    a.afkorting = "AAA"
    b = await make_org(db_session, "Ministerie van Bessen", "ministerie")
    b.afkorting = "BBB"
    dg = await make_org(db_session, "DG Fruit", "directoraat_generaal", a)
    water = await make_org(db_session, "Directie Zoetwater", "directie", dg)
    team = await make_org(db_session, "Team Peulvrucht", "team", water)
    bewerker = await make_person(db_session, "Bewerker Twee")
    await grant_role(db_session, bewerker, "orgplaat_bewerker")
    beheerder = await make_person(db_session, "Beheer Vier")
    await grant_role(db_session, beheerder, "super_admin")
    await db_session.flush()
    return {
        "a": a,
        "b": b,
        "dg": dg,
        "water": water,
        "team": team,
        "bewerker": bewerker,
        "beheerder": beheerder,
    }


A = vak("a", "AAA", 0, 0, 400, 800, "org")
B = vak("b", "BBB", 500, 0, 400, 800, "org")


async def _plaats(c, nodes, **kw):
    r = await c.post("/api/orgplaten", json=plaat(nodes, **kw))
    assert r.status_code == 201, r.text


async def _vergelijk(c, slug="nu"):
    r = await c.get(f"/api/orgplaten/{slug}/vergelijking")
    assert r.status_code == 200, r.text
    return r.json()


async def _neem(c, slug="nu", **body):
    r = await c.post(f"/api/orgplaten/{slug}/overnemen", json={"per": VANDAAG, **body})
    assert r.status_code == 200, r.text
    return r.json()


def test_labels_and_types():
    assert vak_label({"kind": "card", "lines": ["Digitaliserings-", "beleid"]}) == (
        "Digitaliseringsbeleid"
    )
    assert vak_label({"kind": "card", "lines": ["code.", "voorbeeld.nl"]}) == (
        "code.voorbeeld.nl"
    )
    assert vak_label({"kind": "card", "lines": ["Bureau", "Bomen"]}) == "Bureau Bomen"
    assert soort_voor("DG Fruit", "ministerie") == "directoraat_generaal"
    assert soort_voor("Peren", "directie") == "afdeling"


def test_name_suggestions_use_the_surname():
    per = {"sam": [{"naam": "Sam Jansen"}, {"naam": "Sam Pieters"}]}
    assert [p["naam"] for p in _passend("Sam P.", per)] == ["Sam Pieters"]
    assert [p["naam"] for p in _passend("Sam Jansen", per)] == ["Sam Jansen"]
    assert len(_passend("Sam", per)) == 2
    # Another surname is another person, also when it is the only one.
    assert _passend("Sam M.", per) == []
    assert _passend("Sam Jacobs", per) == []
    per = {"sam": [{"naam": "Sam van der Meer"}, {"naam": "Sam"}]}
    for label in ("Sam M.", "Sam v.", "Sam van der Meer"):
        assert [p["naam"] for p in _passend(label, per)] == ["Sam van der Meer"]


async def test_only_a_certain_name_is_marked_so(db_session, w):
    for naam in ("Sam Jansen", "Bo Visser"):
        await make_person(db_session, naam)
    async with client_as(db_session, w["beheerder"]) as c:
        labels = ("Sam", "Sam J.", "Sam M.", "Bo Visser")
        await _plaats(c, [chip(f"c{i}", x, 10, 10) for i, x in enumerate(labels)])
        namen = (await c.get("/api/orgplaten/namen/koppelingen")).json()
    assert {n["label"]: (len(n["suggesties"]), n["zeker"]) for n in namen} == {
        "Sam": (1, False),
        "Sam J.": (1, True),
        "Sam M.": (0, False),
        "Bo Visser": (1, True),
    }


async def test_boxes_are_recognised_by_name_and_place(db_session, w):
    # The same name twice: the one in the surrounding box is meant.
    onder_b = await make_org(db_session, "Bedrijfsvoering", "afdeling", w["b"])
    await make_org(db_session, "Bedrijfsvoering", "afdeling", w["a"])
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(
            c,
            [
                A,
                B,
                vak("fruit", "DGFRUIT", 10, 10, 300, 300),
                vak("bv", "BEDRIJFSVOERING", 510, 10, 200, 100),
                vak("onb", "Wortels", 510, 200, 200, 100),
                vak("project", "Groot Project", 510, 400, 200, 100, "card"),
            ],
        )
        d = await _vergelijk(c)
    vakken = {v["node_id"]: v for v in d["vakken"]}
    assert vakken["a"]["id"] == str(w["a"].id)
    assert vakken["fruit"]["id"] == str(w["dg"].id)
    assert vakken["bv"]["id"] == str(onder_b.id)
    assert vakken["project"]["soort"] == "los"
    assert [o["node_id"] for o in d["onbekend"]] == ["onb"]
    assert d["andere_plek"] == []


async def test_same_name_in_two_places_is_a_question(db_session, w):
    await make_org(db_session, "Bedrijfsvoering", "afdeling", w["dg"])
    await make_org(db_session, "Bedrijfsvoering", "afdeling", w["a"])
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(c, [B, vak("bv", "Bedrijfsvoering", 510, 10, 200, 100)])
        d = await _vergelijk(c)
    assert len(d["onbekend"][0]["suggesties"]) == 2


async def test_moving_follows_the_plate_with_history(db_session, w):
    async with client_as(db_session, w["beheerder"]) as c:
        await _plaats(c, [A, B, vak("water", "Zoetwater", 510, 10, 200, 200)])
        d = await _vergelijk(c)
        (plek,) = d["andere_plek"]
        assert plek["nu"].endswith("DG Fruit")
        assert plek["naar"]["id"] == str(w["b"].id)
        uit = await _neem(
            c,
            verplaats=[
                {"eenheid_id": plek["eenheid"]["id"], "naar_id": plek["naar"]["id"]}
            ],
        )
        assert uit["verplaatst"] == 1 and uit["niet_gelukt"] == []
        assert (await _vergelijk(c))["andere_plek"] == []
        ouders = await c.get(f"/api/organisatie/{w['water'].id}/history/parents")
        assert len(ouders.json()) == 2
        # Once taken over, the box stays linked when the name changes.
        bron = (await c.get("/api/orgplaten/nu/bron")).json()
        node = next(n for n in bron["layout"]["nodes"] if n["id"] == "water")
        assert node["ref"] == f"eenheid:{w['water'].id}"


async def test_a_coarser_plate_is_no_difference(db_session, w):
    # The plate skips the DG and the directie: that is not another place.
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(c, [A, vak("team", "Team Peulvrucht", 10, 10, 200, 200)])
        assert (await _vergelijk(c))["andere_plek"] == []


async def test_the_right_to_edit_plates_is_not_a_right_over_the_organisation(
    db_session, w
):
    iemand = await make_person(db_session, "Iem Ander")
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(
            c,
            [
                A,
                B,
                vak("water", "Zoetwater", 510, 10, 200, 200),
                vak("nieuw", "Team Nieuw", 510, 300, 200, 200),
                chip("p", "Iem", 520, 20, iemand),
            ],
        )
        uit = await _neem(
            c,
            verplaats=[{"eenheid_id": str(w["water"].id), "naar_id": str(w["b"].id)}],
            nieuw=[{"node_id": "nieuw", "naam": "Team Nieuw", "type": "team"}],
            plaats=[{"person_id": str(iemand.id), "naar_id": str(w["water"].id)}],
        )
    assert len(uit["niet_gelukt"]) == 3
    assert uit["verplaatst"] == uit["aangemaakt"] == uit["geplaatst"] == 0
    await db_session.refresh(w["water"])
    assert w["water"].parent_id == w["dg"].id


async def test_a_manager_of_one_side_cannot_move(db_session, w):
    await grant_role(db_session, w["bewerker"], "unit_manager", w["a"])
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(c, [A, B, vak("water", "Zoetwater", 510, 10, 200, 200)])
        uit = await _neem(
            c,
            verplaats=[{"eenheid_id": str(w["water"].id), "naar_id": str(w["b"].id)}],
        )
    assert uit["verplaatst"] == 0 and len(uit["niet_gelukt"]) == 1


async def test_readers_get_nothing(db_session, w):
    lezer = await make_person(db_session, "Lezer Een")
    await grant_role(db_session, lezer, "orgplaat_lezer")
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(c, [A])
    async with client_as(db_session, lezer) as c:
        assert (await c.get("/api/orgplaten/nu/vergelijking")).status_code == 403
        assert (
            await c.put("/api/orgplaten/nu/vakken", json={"vakken": []})
        ).status_code == 403
        assert (
            await c.post("/api/orgplaten/nu/overnemen", json={"per": VANDAAG})
        ).status_code == 403


async def test_only_what_is_shown_can_be_taken_over(db_session, w):
    async with client_as(db_session, w["beheerder"]) as c:
        await _plaats(c, [A, B])
        uit = await _neem(
            c,
            verplaats=[{"eenheid_id": str(w["team"].id), "naar_id": str(w["b"].id)}],
            hernoem=[{"eenheid_id": str(w["team"].id), "naam": "X"}],
            nieuw=[{"node_id": "a", "naam": "X", "type": "team"}],
            plaats=[{"person_id": str(w["bewerker"].id), "naar_id": str(w["team"].id)}],
        )
    assert len(uit["niet_gelukt"]) == 4


async def test_new_eenheden_from_the_outside_in(db_session, w):
    async with client_as(db_session, w["beheerder"]) as c:
        await _plaats(
            c,
            [
                B,
                vak("buiten", "Groente", 510, 10, 300, 400),
                vak("binnen", "Spruiten", 520, 50, 200, 200),
                vak("water", "Zoetwater", 525, 60, 100, 100),
                vak("los", "Losse kring", 0, 900, 100, 50),
            ],
        )
        d = await _vergelijk(c)
        assert d["wacht"] == 1 and d["andere_plek"] == []
        uit = await _neem(
            c,
            nieuw=[
                {"node_id": "binnen", "naam": "Spruiten", "type": "team"},
                {"node_id": "buiten", "naam": "Groente", "type": "directie"},
                {"node_id": "los", "naam": "Losse kring", "type": "team"},
            ],
        )
        assert uit["aangemaakt"] == 2
        assert [n["wat"] for n in uit["niet_gelukt"]] == ["Losse kring"]
        d = await _vergelijk(c)
        assert d["andere_plek"][0]["naar"]["naam"] == "Spruiten"
    spruiten = (
        await db_session.execute(
            select(OrganisatieEenheid).where(OrganisatieEenheid.naam == "Spruiten")
        )
    ).scalar_one()
    ouder = await db_session.get(OrganisatieEenheid, spruiten.parent_id)
    assert ouder.naam == "Groente" and ouder.parent_id == w["b"].id


async def test_linking_by_hand_and_renaming(db_session, w):
    svb = Samenwerkingsverband(naam="Stuurgroep Sap", type="stuurgroep")
    db_session.add(svb)
    await db_session.flush()
    nodes = [
        B,
        vak("x", "Directie Limonade", 510, 10, 200, 200),
        vak("s", "Sapgroep", 510, 300, 200, 100),
        vak("t", "Tekst", 510, 500, 200, 100),
    ]
    async with client_as(db_session, w["beheerder"]) as c:
        await _plaats(c, nodes)
        r = await c.put(
            "/api/orgplaten/nu/vakken",
            json={
                "vakken": [
                    {"node_id": "x", "soort": "eenheid", "id": str(w["water"].id)},
                    {"node_id": "s", "soort": "svb", "id": str(svb.id)},
                    {"node_id": "t", "soort": "los"},
                ]
            },
        )
        d = r.json()
        assert d["onbekend"] == []
        assert d["andere_naam"][0]["op_plaat"] == "Directie Limonade"
        uit = await _neem(
            c,
            hernoem=[{"eenheid_id": str(w["water"].id), "naam": "Directie Limonade"}],
        )
        assert uit["hernoemd"] == 1
        assert (await _vergelijk(c))["andere_naam"] == []
        # A new upload of the same plate knows nothing of the links; they stay.
        r = await c.post("/api/orgplaten/import", json={"platen": [plaat(nodes)]})
        assert r.json()["ongewijzigd"] == ["nu"]
        fout = await c.put(
            "/api/orgplaten/nu/vakken",
            json={
                "vakken": [
                    {"node_id": "x", "soort": "eenheid", "id": str(w["b"].id)[::-1]}
                ]
            },
        )
        assert fout.status_code == 422


async def test_people_move_only_when_it_is_clear(db_session, w):
    eigen = await make_person(db_session, "Ei Gen")
    inhuur = await make_person(db_session, "In Huur")
    goed = await make_person(db_session, "Go Ed")
    weg = await make_person(db_session, "Niet Getekend")
    await place(db_session, eigen, w["dg"])
    await place(db_session, inhuur, w["b"])
    await place(db_session, goed, w["team"])
    await place(db_session, weg, w["water"])
    nodes = [
        A,
        vak("water", "Zoetwater", 10, 10, 300, 300),
        vak("kaart", "Groot Project", 20, 50, 200, 200, "card"),
        chip("e", "Ei", 30, 60, eigen),
        # The full name is enough; the dot says another employer.
        chip("i", "In Huur", 30, 90, emp="bbb"),
        # Placed in a team below the directie: the plate is only coarser.
        chip("g", "Go", 30, 120, goed, kind="mini"),
        chip("o", "Voornaam", 30, 150),
    ]
    async with client_as(db_session, w["beheerder"]) as c:
        await _plaats(c, nodes)
        d = await _vergelijk(c)
        elders = {p["naam"]: p for p in d["persoon_elders"]}
        assert set(elders) == {"Ei Gen", "In Huur"}
        assert elders["Ei Gen"]["verhuist_van"] == elders["Ei Gen"]["nu"][0]["id"]
        assert elders["In Huur"]["verhuist_van"] is None
        assert elders["In Huur"]["ingehuurd"] is True
        assert [p["naam"] for p in d["persoon_niet_op_plaat"]] == ["Niet Getekend"]
        uit = await _neem(
            c,
            plaats=[
                {
                    "person_id": p["person_id"],
                    "naar_id": p["naar"]["id"],
                    "verhuist_van": p["verhuist_van"],
                    "ingehuurd": p["ingehuurd"],
                }
                for p in elders.values()
            ],
        )
        assert uit["geplaatst"] == 2
        assert (await _vergelijk(c))["persoon_elders"] == []
    rows = (
        await db_session.execute(
            select(PersonOrganisatieEenheid).where(
                PersonOrganisatieEenheid.person_id.in_([eigen.id, inhuur.id])
            )
        )
    ).scalars()
    stand = {(r.person_id, r.organisatie_eenheid_id): r for r in rows}
    gisteren = date.today() - timedelta(days=1)
    assert stand[(eigen.id, w["dg"].id)].eind_datum == gisteren
    assert stand[(eigen.id, w["water"].id)].eind_datum is None
    assert stand[(inhuur.id, w["b"].id)].eind_datum is None
    assert stand[(inhuur.id, w["water"].id)].dienstverband == "ingehuurd"


async def test_only_the_plate_of_now_changes_anything(db_session, w):
    morgen = (date.today() + timedelta(days=1)).isoformat()
    async with client_as(db_session, w["beheerder"]) as c:
        await _plaats(c, [A], slug="oud", peildatum="2026-01-01")
        await _plaats(c, [A], slug="nu")
        await _plaats(c, [A], slug="later", peildatum=morgen)
        await _plaats(c, [A], slug="idee", soort="scenario")
        for slug, mag in (("oud", 0), ("nu", 1), ("later", 0), ("idee", 0)):
            d = await _vergelijk(c, slug)
            assert d["kan_overnemen"] is bool(mag), slug
            r = await c.post(f"/api/orgplaten/{slug}/overnemen", json={"per": VANDAAG})
            assert r.status_code == (200 if mag else 409)
        r = await c.post("/api/orgplaten/nu/overnemen", json={"per": morgen})
        assert r.status_code == 422


async def test_a_frozen_plate_keeps_its_boxes(db_session, w):
    nodes = [A, vak("x", "Limonade", 10, 10, 200, 200)]
    oud = {**plaat(nodes, slug="oud", peildatum="2026-01-01"), "bevroren": True}
    async with client_as(db_session, w["beheerder"]) as c:
        body = {"platen": [oud, plaat(nodes)]}
        assert (await c.post("/api/orgplaten/import", json=body)).status_code == 200
        koppeling = {
            "vakken": [{"node_id": "x", "soort": "eenheid", "id": str(w["water"].id)}]
        }
        r = await c.put("/api/orgplaten/oud/vakken", json=koppeling)
        assert r.status_code == 409
        await c.put("/api/orgplaten/nu/vakken", json=koppeling)
        # Uploading again reports the frozen plate as unchanged, not as different.
        r = await c.post("/api/orgplaten/import", json=body)
        assert sorted(r.json()["ongewijzigd"]) == ["nu", "oud"]
    stmt = select(OrgPlaat).where(OrgPlaat.slug == "oud")
    bevroren = (await db_session.execute(stmt)).scalar_one()
    assert all("ref" not in n for n in bevroren.layout["nodes"])


async def test_an_ended_eenheid_is_reported(db_session, w):
    nodes = [A, {**vak("t", "Team", 10, 10, 99, 99), "ref": f"eenheid:{w['team'].id}"}]
    w["team"].geldig_tot = date.today()
    await db_session.flush()
    async with client_as(db_session, w["bewerker"]) as c:
        await _plaats(c, nodes)
        d = await _vergelijk(c)
    assert d["vervallen"][0]["naam"] == "Team Peulvrucht"


async def test_a_merge_takes_the_links_on_the_plates_along(db_session, w):
    dubbel, blijft = [await make_person(db_session, n) for n in ("Du Bel", "Bl Ijft")]
    water2 = await make_org(db_session, "Directie Water", "directie", w["dg"])
    nodes = [
        {**vak("w", "Water", 10, 10, 200, 200), "ref": f"eenheid:{w['water'].id}"},
        chip("d", "Du", 20, 20, dubbel),
        chip("o", "Be", 20, 50, w["bewerker"]),
    ]
    async with client_as(db_session, w["beheerder"]) as c:
        oud = {**plaat(nodes, slug="oud", peildatum="2026-01-01"), "bevroren": True}
        body = {"platen": [oud, plaat(nodes)]}
        assert (await c.post("/api/orgplaten/import", json=body)).status_code == 200
        r = await c.post(
            "/api/people/merge",
            json={"source_ids": [str(dubbel.id)], "target_id": str(blijft.id)},
        )
        assert r.status_code == 200, r.text
        await merge_organisatie_eenheden(db_session, w["water"].id, water2.id)
        for slug in ("oud", "nu"):
            bron = (await c.get(f"/api/orgplaten/{slug}/bron")).json()
            assert {n["id"]: n["ref"] for n in bron["layout"]["nodes"]} == {
                "w": f"eenheid:{water2.id}",
                "d": f"person:{blijft.id}",
                "o": f"person:{w['bewerker'].id}",
            }
