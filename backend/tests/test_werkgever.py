"""In dienst at one organisation, working in an eenheid of another.

The employer is a fact about a placement. It gives no rights: only the eenheid
someone is placed in does.
"""

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.models.activity import Activity
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.repositories.org_tree import get_membership_ids
from bouwmeester.services.werkgever import in_dienst_bij, onderdeel_van
from tests.factories import client_as, grant_role, make_org, make_person

TODAY = date.today()


def dag(verschil: int) -> str:
    return (TODAY + timedelta(days=verschil)).isoformat()


@pytest.fixture
async def wereld(db_session):
    ministerie = await make_org(db_session, "Ministerie W", "ministerie")
    team = await make_org(db_session, "Team W", "team", ministerie)
    uitlener = await make_org(db_session, "Uitlener Voluit", "zbo")
    uitlener.afkorting = "UTL"
    bureau = await make_org(db_session, "Bureau U", "bureau", uitlener)
    dochter = await make_org(db_session, "Dochter U", "zbo", uitlener)
    persoon = await make_person(db_session, "Persoon Een")
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    await db_session.flush()
    return {
        "ministerie": ministerie,
        "team": team,
        "uitlener": uitlener,
        "bureau": bureau,
        "dochter": dochter,
        "persoon": persoon,
        "admin": admin,
    }


async def plaats(c, w, **extra):
    return await c.post(
        f"/api/people/{w['persoon'].id}/organisaties",
        json={
            "organisatie_eenheid_id": str(w["team"].id),
            "dienstverband": "op_opdracht",
            "werkgever_eenheid_id": str(w["uitlener"].id),
            "start_datum": dag(-10),
            **extra,
        },
    )


async def test_placement_names_the_employer_everywhere(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        resp = await plaats(c, w)
        assert resp.status_code == 201, resp.text
        assert resp.json()["in_dienst_bij"]["naam"] == "Uitlener Voluit"
        [p] = (await c.get(f"/api/people/{w['persoon'].id}/organisaties")).json()
        assert (p["dienstverband"], p["werkgever_naam"]) == ("op_opdracht", "UTL")
        [lid] = (await c.get(f"/api/organisatie/{w['team'].id}/personen")).json()
        assert (lid["dienstverband"], lid["in_dienst_bij"]["kort"]) == (
            "op_opdracht",
            "UTL",
        )
        [ginds] = (await c.get(f"/api/organisatie/{w['uitlener'].id}/elders")).json()
        assert ginds["person_naam"] == "Persoon Een"
        assert ginds["organisatie_eenheid_naam"] == "Team W"
        # Who works elsewhere is no member of the employer.
        leden = await c.get(f"/api/organisatie/{w['uitlener'].id}/personen")
        assert leden.json() == []


async def test_every_answer_names_the_same_employer(db_session, wereld):
    """Also for who is simply in dienst: that follows from the tree."""
    w = wereld
    w["ministerie"].afkorting = "BZK"
    agentschap = await make_org(
        db_session, "Agentschap W", "agentschap", w["ministerie"]
    )
    groep = await make_org(db_session, "Groep W", "team", agentschap)
    async with client_as(db_session, w["admin"]) as c:
        await plaats(c, w)
        for eenheid in (w["team"], groep):
            ander = await make_person(db_session, f"In dienst {eenheid.naam}")
            resp = await c.post(
                f"/api/people/{ander.id}/organisaties",
                json={
                    "organisatie_eenheid_id": str(eenheid.id),
                    "start_datum": dag(-1),
                },
            )
            assert resp.status_code == 201, resp.text
        leden = (await c.get(f"/api/organisatie/{w['team'].id}/personen")).json()
        alle = (await c.get("/api/people/plaatsingen")).json()
        eenheid = (await c.get(f"/api/organisatie/{w['team'].id}")).json()
    assert {p["naam"]: p["in_dienst_bij"]["kort"] for p in leden} == {
        "Persoon Een": "UTL",
        "In dienst Team W": "BZK",
    }
    assert eenheid["werkgever"]["kort"] == "BZK"
    # A part without a color of its own has that of what it belongs to.
    assert {
        (p["eenheid_naam"], p["in_dienst_bij"]["kort"], p["in_dienst_bij"]["kleur"])
        for p in alle
    } == {
        ("Team W", "UTL", None),
        ("Team W", "BZK", "bzk"),
        ("Groep W", "Agentschap W", "bzk"),
    }


async def test_who_decides_corrects_the_employer_of_a_request(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["persoon"]) as c:
        resp = await c.post(
            "/api/org-placements/request",
            json={"organisatie_eenheid_id": str(w["team"].id)},
        )
        assert resp.json()["in_dienst_bij"]["naam"] == "Ministerie W"
    url = f"/api/org-placements/{resp.json()['id']}"
    team = {"organisatie_eenheid_id": str(w["team"].id)}
    uitlener = {"werkgever_eenheid_id": str(w["uitlener"].id)}
    async with client_as(db_session, w["admin"]) as c:
        goed = await c.patch(
            url, json={**team, **uitlener, "dienstverband": "op_opdracht"}
        )
        assert goed.json()["in_dienst_bij"]["kort"] == "UTL"
        fout = await c.patch(
            url, json={**team, **uitlener, "dienstverband": "in_dienst"}
        )
        assert fout.status_code == 400
        # Only another team: what was asked about the employer stays.
        elders = await c.patch(
            url, json={"organisatie_eenheid_id": str(w["bureau"].id)}
        )
        assert elders.json()["in_dienst_bij"]["kort"] == "UTL"


async def test_employer_gives_no_rights(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        assert (await plaats(c, w)).status_code == 201
    assert await get_membership_ids(db_session, w["persoon"].id) == [w["team"].id]


@pytest.mark.parametrize(
    "extra, deel",
    [
        ({"dienstverband": "in_dienst"}, "geen andere werkgever"),
        ({"werkgever_eenheid_id": "team"}, "de eenheid zelf"),
        (
            {"werkgever_eenheid_id": "00000000-0000-0000-0000-000000000001"},
            "niet gevonden",
        ),
        ({"werkgever_eenheid_id": "bureau"}, "geen werkgever"),
        ({"eind_datum": dag(-11)}, "voor de begindatum"),
    ],
)
async def test_what_does_not_fit_is_refused(db_session, wereld, extra, deel):
    if (wie := extra.get("werkgever_eenheid_id")) in wereld:
        extra = {"werkgever_eenheid_id": str(wereld[wie].id)}
    async with client_as(db_session, wereld["admin"]) as c:
        resp = await plaats(c, wereld, **extra)
    assert resp.status_code == 400
    assert deel in resp.json()["detail"]


async def test_change_employer_and_period(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        pid = (await plaats(c, w)).json()["id"]
        url = f"/api/people/{w['persoon'].id}/organisaties/{pid}"
        resp = await c.put(
            url,
            json={
                "dienstverband": "gedetacheerd",
                "werkgever_eenheid_id": str(w["dochter"].id),
                "start_datum": dag(-5),
                "eind_datum": dag(30),
            },
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["werkgever_naam"] == "Dochter U"
        assert resp.json()["eind_datum"] == dag(30)
        # Hanging below the employer counts as that employer too.
        ginds = await c.get(f"/api/organisatie/{w['uitlener'].id}/elders")
        assert len(ginds.json()) == 1
        # In dienst at the team itself: the other employer goes.
        resp = await c.put(url, json={"dienstverband": "in_dienst"})
        assert resp.json()["werkgever_eenheid_id"] is None
        assert (await c.put(url, json={"start_datum": None})).status_code == 422
        bad = await c.put(url, json={"werkgever_eenheid_id": str(w["dochter"].id)})
        assert bad.status_code == 400
    details = (
        await db_session.scalars(
            select(Activity.details)
            .where(Activity.event_type == "person.organisatie_updated")
            .order_by(Activity.created_at)
        )
    ).all()
    wijziging = next(
        d["plaatsing_wijzigingen"]
        for d in details
        if "werkgever" in d["plaatsing_wijzigingen"]
        and d["plaatsing_wijzigingen"]["werkgever"][1] == "Dochter U"
    )
    assert wijziging["werkgever"][0] == "Uitlener Voluit"
    assert wijziging["dienstverband"] == ["op_opdracht", "gedetacheerd"]


async def test_a_planned_end_still_counts_until_then(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        pid = (await plaats(c, w, eind_datum=dag(30))).json()["id"]
        people = f"/api/people/{w['persoon'].id}/organisaties"
        team = f"/api/organisatie/{w['team'].id}/personen"
        assert len((await c.get(people)).json()) == 1
        assert len((await c.get(team)).json()) == 1
        # Twice in one eenheid at the same time is refused.
        assert (await plaats(c, w)).status_code == 409
        # Ended today: gone from the list at once, and free to place again.
        assert (
            await c.put(f"{people}/{pid}", json={"eind_datum": dag(0)})
        ).status_code == 200
        assert (await c.get(team)).json() == []
        assert (await plaats(c, w, start_datum=dag(0))).status_code == 201


async def test_a_planned_start_does_not_count_yet(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        assert (await plaats(c, w, start_datum=dag(20))).status_code == 201
        # To be seen and changed at the person, not a member yet.
        people = await c.get(f"/api/people/{w['persoon'].id}/organisaties")
        assert len(people.json()) == 1
        team = await c.get(f"/api/organisatie/{w['team'].id}/personen")
        assert team.json() == []
        # It is not empty either: deleting would take the plan away.
        weg = await c.delete(f"/api/organisatie/{w['team'].id}")
        assert weg.status_code == 409
    assert await get_membership_ids(db_session, w["persoon"].id) == []


async def test_reopening_next_to_a_running_one_is_refused(db_session, wereld):
    w = wereld
    oud = PersonOrganisatieEenheid(
        person_id=w["persoon"].id,
        organisatie_eenheid_id=w["team"].id,
        start_datum=TODAY - timedelta(days=100),
        eind_datum=TODAY - timedelta(days=50),
    )
    db_session.add(oud)
    await db_session.flush()
    async with client_as(db_session, w["admin"]) as c:
        assert (await plaats(c, w)).status_code == 201
        resp = await c.put(
            f"/api/people/{w['persoon'].id}/organisaties/{oud.id}",
            json={"eind_datum": None},
        )
    assert resp.status_code == 409


async def test_an_employer_cannot_be_deleted(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        await plaats(c, w, werkgever_eenheid_id=str(w["dochter"].id))
        resp = await c.delete(f"/api/organisatie/{w['dochter'].id}")
    assert resp.status_code == 409
    assert "in dienst" in resp.json()["detail"]


async def test_request_takes_the_employer_along(db_session, wereld):
    w = wereld
    async with client_as(db_session, w["persoon"]) as c:
        resp = await c.post(
            "/api/org-placements/request",
            json={
                "organisatie_eenheid_id": str(w["team"].id),
                "dienstverband": "op_opdracht",
                "werkgever_eenheid_id": str(w["uitlener"].id),
            },
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["in_dienst_bij"]["kort"] == "UTL"
    async with client_as(db_session, w["admin"]) as c:
        ok = await c.post(f"/api/org-placements/{resp.json()['id']}/approve")
        assert ok.status_code == 200, ok.text
        [p] = (await c.get(f"/api/people/{w['persoon'].id}/organisaties")).json()
    assert (p["dienstverband"], p["werkgever_naam"]) == ("op_opdracht", "UTL")


async def test_merging_eenheden_takes_the_employer_along(db_session, wereld):
    from bouwmeester.services.merge_organisatie_eenheden import (
        merge_organisatie_eenheden,
    )

    w = wereld
    async with client_as(db_session, w["admin"]) as c:
        pid = (await plaats(c, w, werkgever_eenheid_id=str(w["dochter"].id))).json()[
            "id"
        ]
    await merge_organisatie_eenheden(db_session, w["dochter"].id, w["uitlener"].id)
    assert (
        await db_session.scalar(
            select(PersonOrganisatieEenheid.werkgever_eenheid_id).where(
                PersonOrganisatieEenheid.id == pid
            )
        )
        == w["uitlener"].id
    )


async def test_who_employs_someone_in_each_placement(db_session, wereld):
    w = wereld
    zbo = await make_org(db_session, "Zelfstandig Z", "zbo", w["ministerie"])
    afdeling = await make_org(db_session, "Afdeling Z", "afdeling", zbo)
    groep = await make_org(db_session, "Groep G", "synthetische_groep")
    dienst = await make_org(db_session, "Dienst D", "dienst", w["ministerie"])
    onder_dienst = await make_org(db_session, "Team D", "team", dienst)
    los = await make_org(db_session, "Directie Los", "directie", groep)

    async def werkgever(eenheid, dienstverband="in_dienst", van=None):
        plaatsing = PersonOrganisatieEenheid(
            person_id=w["persoon"].id,
            organisatie_eenheid_id=eenheid.id,
            dienstverband=dienstverband,
            werkgever_eenheid_id=van.id if van else None,
            start_datum=TODAY,
        )
        db_session.add(plaatsing)
        await db_session.flush()
        gevonden = (await in_dienst_bij(db_session, [plaatsing]))[plaatsing.id]
        return gevonden.naam if gevonden else None

    assert await werkgever(w["team"]) == "Ministerie W"
    assert await werkgever(afdeling) == "Zelfstandig Z"
    assert await werkgever(dienst) == "Ministerie W"
    assert await werkgever(onder_dienst) == "Ministerie W"
    assert await werkgever(los) is None
    assert (
        await werkgever(w["bureau"], "op_opdracht", w["uitlener"]) == "Uitlener Voluit"
    )
    assert await werkgever(w["ministerie"], "ingehuurd") is None


async def test_only_employers_can_be_found_as_one(db_session, wereld):
    async with client_as(db_session, wereld["admin"]) as c:

        async def namen(**extra):
            params = {"q": "Team W", **extra}
            resp = await c.get("/api/organisatie/search", params=params)
            return {e["naam"] for e in resp.json()}

        assert "Team W" in await namen()
        assert "Team W" not in await namen(werkgevers=True)
        assert "Uitlener Voluit" in await namen(q="UTL", werkgevers=True)


async def test_boom_telt_wie_elders_werkt_een_keer(db_session, wereld):
    """Employed here and working elsewhere is a number of its own, per person."""
    w = wereld
    tweede = await make_org(db_session, "Team W2", "team", w["ministerie"])
    for eenheid, werkgever in (
        (w["team"], w["dochter"]),
        (tweede, w["uitlener"]),
        # In the branch of the employer itself: not elsewhere for the top of it.
        (w["bureau"], w["dochter"]),
    ):
        db_session.add(
            PersonOrganisatieEenheid(
                person_id=w["persoon"].id,
                organisatie_eenheid_id=eenheid.id,
                werkgever_eenheid_id=werkgever.id,
                dienstverband="op_opdracht",
                start_datum=TODAY,
            )
        )
    await db_session.flush()
    async with client_as(db_session, w["admin"]) as c:
        boom = (await c.get("/api/organisatie?format=tree")).json()
        ginds = (await c.get(f"/api/organisatie/{w['uitlener'].id}/elders")).json()

    def alle(nodes):
        for n in nodes:
            yield n
            yield from alle(n["children"])

    telling = {
        n["naam"]: (n["personen_totaal"], n["personen_elders"]) for n in alle(boom)
    }
    # In the bureau and elsewhere: one person, so only in the first number.
    assert telling["Uitlener Voluit"] == (1, 0)
    assert telling["Dochter U"] == (0, 1)
    assert telling["Bureau U"] == (1, 0)
    assert telling["Ministerie W"] == (1, 0)
    assert len({p["person_id"] for p in ginds}) == 1


async def test_mijn_organisaties_zijn_waar_ik_werk_en_wie_mij_betaalt(
    db_session, wereld
):
    """Each as a whole, but never all of a ministry."""
    w = wereld
    buiten = await make_org(db_session, "Ander team", "team", w["ministerie"])
    for eenheid, werkgever in ((w["bureau"], w["ministerie"]), (w["team"], None)):
        db_session.add(
            PersonOrganisatieEenheid(
                person_id=w["persoon"].id,
                organisatie_eenheid_id=eenheid.id,
                werkgever_eenheid_id=werkgever.id if werkgever else None,
                dienstverband="op_opdracht" if werkgever else "in_dienst",
                start_datum=TODAY,
            )
        )
    await db_session.flush()
    async with client_as(db_session, w["persoon"]) as c:
        mijn = {o["naam"]: o for o in (await c.get("/api/organisatie/mijn")).json()}
    assert {naam: o["geheel"] for naam, o in mijn.items()} == {
        "Uitlener Voluit": True,
        "Ministerie W": False,
        "Team W": True,
    }
    assert set(mijn["Uitlener Voluit"]["eenheid_ids"]) == {
        str(w[wat].id) for wat in ("uitlener", "bureau", "dochter")
    }
    zichtbaar = {id_ for o in mijn.values() for id_ in o["eenheid_ids"]}
    assert str(buiten.id) not in zichtbaar


async def test_what_an_eenheid_is_part_of(db_session, wereld):
    """Behind the name of a team stands the nearest name people know above it."""
    w = wereld
    w["ministerie"].afkorting = "MW"
    dienst = await make_org(db_session, "Dienst Voluit", "dienst", w["ministerie"])
    dienst.afkorting = "DV"
    afdeling = await make_org(db_session, "Afdeling A", "afdeling", dienst)
    team = await make_org(db_session, "Team A", "team", afdeling)
    groep = await make_org(db_session, "Groep G", "synthetische_groep")
    gemeente = await make_org(db_session, "Gemeente G", "gemeente", groep)
    loket = await make_org(db_session, "Loket", "team", gemeente)
    los = await make_org(db_session, "Directie Los", "directie", groep)
    balie = await make_org(db_session, "Balie", "team", los)
    verwacht = {
        team.id: "DV",
        afdeling.id: "DV",
        dienst.id: "MW",
        # No afkorting above it: the name of the organisation, else of what is above.
        loket.id: "Gemeente G",
        balie.id: "Directie Los",
        # These stand on their own.
        los.id: None,
        gemeente.id: None,
        w["ministerie"].id: None,
        w["uitlener"].id: None,
    }
    assert await onderdeel_van(db_session, [*verwacht, None]) == verwacht | {None: None}

    w["team"] = team
    async with client_as(db_session, w["admin"]) as c:
        assert (await plaats(c, w)).json()["onderdeel_van"] == "DV"
        wie = w["persoon"].id
        antwoorden = {
            "kaart": (await c.get(f"/api/people/{wie}/organisaties")).json(),
            "iedereen": (await c.get("/api/people/plaatsingen")).json(),
            "elders": (
                await c.get(f"/api/organisatie/{w['uitlener'].id}/elders")
            ).json(),
        }
        for waar, rijen in antwoorden.items():
            assert [r["onderdeel_van"] for r in rijen] == ["DV"], waar
        lijst = (await c.get("/api/organisatie")).json()
        per_id = {e["id"]: e["onderdeel_van"] for e in lijst}
        assert {i: per_id[str(i)] for i in verwacht} == verwacht
        groep_ = (
            await c.get(f"/api/organisatie/{afdeling.id}/personen?recursive=true")
        ).json()
        assert groep_["children"][0]["eenheid"]["onderdeel_van"] == "DV"
        gevonden = (await c.get("/api/search?q=Balie")).json()["results"]
        assert [r["onderdeel_van"] for r in gevonden if r["title"] == "Balie"] == [
            "Directie Los"
        ]
