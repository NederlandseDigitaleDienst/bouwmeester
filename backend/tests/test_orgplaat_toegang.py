"""Who reads the org plates through the eenheid they are placed in."""

from datetime import date, timedelta

from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from tests.factories import client_as, grant_role, make_org, make_person, place

URL = "/api/orgplaten/toegang/eenheden"


async def test_an_eenheid_reads_with_everything_below_it(db_session):
    dg = await make_org(db_session, "DG Fruit", "directoraat_generaal")
    open_ = await make_org(db_session, "Directie Appel", "directie", dg)
    team = await make_org(db_session, "Team Pit", "team", open_)
    naast = await make_org(db_session, "Directie Peer", "directie", dg)
    beheerder = await make_person(db_session, "Beheer Vier")
    await grant_role(db_session, beheerder, "super_admin")
    mensen = {}
    for naam, eenheid in (
        ("direct", open_),
        ("team", team),
        ("boven", dg),
        ("naast", naast),
    ):
        mensen[naam] = await make_person(db_session, f"Mens {naam}")
        await place(db_session, mensen[naam], eenheid)
    weg = mensen["weg"] = await make_person(db_session, "Mens weg")
    db_session.add(
        PersonOrganisatieEenheid(
            person_id=weg.id,
            organisatie_eenheid_id=team.id,
            dienstverband="in_dienst",
            start_datum=date.today() - timedelta(days=30),
            eind_datum=date.today() - timedelta(days=1),
        )
    )
    await db_session.flush()

    async def wie_leest() -> set[str]:
        uit = set()
        for naam, mens in mensen.items():
            async with client_as(db_session, mens) as c:
                r = await c.get("/api/orgplaten")
                assert r.status_code in (200, 403)
                if r.status_code == 200:
                    assert r.json()["kan_bewerken"] is False
                    uit.add(naam)
                    # Looking only: no editing, no giving it on.
                    assert (await c.get(URL)).status_code == 403
                    r = await c.put(URL, json={"eenheid_ids": [str(dg.id)]})
                    assert r.status_code == 403
                    assert (await c.get("/api/orgplaten/x/bron")).status_code == 403
        return uit

    assert await wie_leest() == set()
    async with client_as(db_session, beheerder) as c:
        r = await c.put(URL, json={"eenheid_ids": [str(open_.id)]})
        assert r.status_code == 200
        assert r.json() == [
            {"id": str(open_.id), "naam": "Directie Appel", "personen": 2}
        ]
    assert await wie_leest() == {"direct", "team"}

    # Someone who joins later reads too, and a team that moves away does not.
    await place(db_session, mensen["naast"], team)
    assert await wie_leest() == {"direct", "team", "naast"}
    team.parent_id = naast.id
    await db_session.flush()
    assert await wie_leest() == {"direct"}

    async with client_as(db_session, beheerder) as c:
        assert (await c.put(URL, json={"eenheid_ids": []})).json() == []
        r = await c.put(URL, json={"eenheid_ids": [str(beheerder.id)]})
        assert r.status_code == 404
    assert await wie_leest() == set()


async def test_an_editor_of_plates_does_not_decide_who_reads(db_session):
    bewerker = await make_person(db_session, "Bewerker Twee")
    await grant_role(db_session, bewerker, "orgplaat_bewerker")
    async with client_as(db_session, bewerker) as c:
        assert (await c.get(URL)).status_code == 403
        assert (await c.put(URL, json={"eenheid_ids": []})).status_code == 403
