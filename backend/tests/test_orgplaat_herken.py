"""What the boxes of a plate stand for, and who a drawn name can be.

Invented names only.
"""

from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.services.merge_organisatie_eenheden import (
    merge_organisatie_eenheden,
)
from bouwmeester.services.orgplaat_herken import (
    herken,
    laad_organisatie,
    omhullende,
    vak_label,
)
from bouwmeester.services.orgplaat_service import passend
from tests.factories import client_as, grant_role, make_org, make_person
from tests.test_orgplaat_volgt import chip, plaat, vak


def test_labels():
    assert vak_label({"kind": "card", "lines": ["Digitaliserings-", "beleid"]}) == (
        "Digitaliseringsbeleid"
    )
    assert vak_label({"kind": "card", "lines": ["code.", "voorbeeld.nl"]}) == (
        "code.voorbeeld.nl"
    )
    assert vak_label({"kind": "card", "lines": ["Bureau", "Bomen"]}) == "Bureau Bomen"


def test_name_suggestions_use_the_surname():
    per = {"sam": [{"naam": "Sam Jansen"}, {"naam": "Sam Pieters"}]}
    assert [p["naam"] for p in passend("Sam P.", per)] == ["Sam Pieters"]
    assert [p["naam"] for p in passend("Sam Jansen", per)] == ["Sam Jansen"]
    assert len(passend("Sam", per)) == 2
    # Another surname is another person, also when it is the only one.
    assert passend("Sam M.", per) == []
    assert passend("Sam Jacobs", per) == []
    per = {"sam": [{"naam": "Sam van der Meer"}, {"naam": "Sam"}]}
    for label in ("Sam M.", "Sam v.", "Sam van der Meer"):
        assert [p["naam"] for p in passend(label, per)] == ["Sam van der Meer"]


async def test_boxes_are_recognised_by_name_and_place(db_session):
    a = await make_org(db_session, "Ministerie van Appels", "ministerie")
    b = await make_org(db_session, "Ministerie van Bessen", "ministerie")
    b.afkorting = "BBB"
    onder_a = await make_org(db_session, "Directie Water", "directie", a)
    onder_b = await make_org(db_session, "Directie Water", "directie", b)
    svb = Samenwerkingsverband(naam="Kring Kers", type="werkgroep")
    db_session.add(svb)
    await db_session.flush()
    nodes = [
        vak("a", "Ministerie van Appels", 0, 0, 400, 800, "org"),
        vak("b", "BBB", 500, 0, 400, 800, "org"),
        # the same name twice: the box around it decides
        vak("wa", "Water", 10, 50, 200, 100),
        vak("wb", "Directie Water", 510, 50, 200, 100),
        vak("los", "Water", 1000, 50, 100, 100),
        vak("kers", "Kring Kers", 1000, 200, 100, 100),
        vak("idee", "Product Pruim", 510, 200, 100, 100, "card"),
        {**vak("nee", "BBB", 1000, 400, 100, 100), "los": True},
    ]
    h = herken(nodes, omhullende(nodes), await laad_organisatie(db_session))
    assert h.eenheid == {"a": a.id, "b": b.id, "wa": onder_a.id, "wb": onder_b.id}
    assert h.svb == {"kers": svb.id}
    assert "los" in h.onbekend
    assert h.los == {"idee", "nee"}


async def test_a_merge_takes_the_links_on_the_plates_along(db_session):
    m = await make_org(db_session, "Ministerie van Appels", "ministerie")
    w = {"dg": m, "water": await make_org(db_session, "Directie Nat", "directie", m)}
    for rol, naam in (("bewerker", "Be Twee"), ("beheerder", "Beheer Vier")):
        w[rol] = await make_person(db_session, naam)
    await grant_role(db_session, w["beheerder"], "super_admin")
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
