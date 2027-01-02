"""The organisation agent proposes, a super admin decides."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select

from bouwmeester.models.activity import Activity
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.notification import Notification
from bouwmeester.models.organisatie_voorstel import OrganisatieVoorstel
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import ORGANISATION_AGENT_ROLE, PersonRole
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.services.mattermost_service import MattermostService
from tests.factories import client_as, grant_role, make_org, make_person, place
from tests.test_organisation_agent import (  # noqa: F401 (fixtures)
    agent,
    api,
    tree,
)
from tests.test_personal_api_key import with_key  # noqa: F401 (fixture)
from tests.test_visibility import fresh_app  # noqa: F401 (fixture)

URL = "/api/organisatie-voorstellen"
TODAY = date.today()


@pytest.fixture
async def admin(db_session):
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    return admin


@pytest.fixture
async def collega(db_session, tree):  # noqa: F811
    """Someone with an account, placed in the team."""
    collega = await make_person(db_session, "Collega")
    await place(db_session, collega, tree[3])
    return collega


@pytest.fixture
def indienen(db_session, agent):  # noqa: F811
    async def _indienen(*voorstellen, status=201):
        async with client_as(db_session, agent[0]) as client:
            response = await client.post(
                URL,
                json={
                    "voorstellen": [{"toelichting": "Besluit"} | v for v in voorstellen]
                },
            )
        assert response.status_code == status, response.text
        return response.json()

    return _indienen


@pytest.fixture
def beslissen(db_session, admin):
    async def _beslissen(rijen, wat="goedkeuren"):
        async with client_as(db_session, admin) as client:
            response = await client.post(
                f"{URL}/{wat}", json={"ids": [rij["id"] for rij in rijen]}
            )
        assert response.status_code == 200, response.text
        return response.json()

    return _beslissen


def _plaatsing(person, eenheid, **over):
    return {
        "soort": "plaatsing",
        "person_id": str(person.id),
        "eenheid_id": str(eenheid.id),
        "datum": TODAY.isoformat(),
    } | over


def _leiding(person, eenheid, **over):
    return _plaatsing(person, eenheid, soort="leidinggevende") | over


def _functie(person, functie):
    return {"soort": "functie", "person_id": str(person.id), "functie": functie}


async def _plaatsingen(db, person) -> dict:
    rows = await db.execute(
        select(
            PersonOrganisatieEenheid.organisatie_eenheid_id,
            PersonOrganisatieEenheid.eind_datum,
        ).where(PersonOrganisatieEenheid.person_id == person.id)
    )
    return dict(rows.tuples().all())


async def _managers(db, eenheid) -> list[uuid.UUID]:
    return list(
        await db.scalars(
            select(PersonRole.person_id).where(
                PersonRole.organisatie_eenheid_id == eenheid.id,
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(TODAY),
            )
        )
    )


async def test_a_series_changes_nothing_until_it_is_approved(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
    admin,
    agent,  # noqa: F811
):
    _, _, directie, team = tree
    oud = await db_session.scalar(
        select(PersonOrganisatieEenheid.id).where(
            PersonOrganisatieEenheid.person_id == collega.id
        )
    )
    rijen = await indienen(
        _plaatsing(collega, directie),
        {
            "soort": "einde_plaatsing",
            "person_id": str(collega.id),
            "plaatsing_id": str(oud),
            "datum": TODAY.isoformat(),
        },
        _functie(collega, "Directeur"),
        _leiding(collega, directie),
    )
    assert [r["soort"] for r in rijen] == [
        "plaatsing",
        "einde_plaatsing",
        "functie",
        "leidinggevende",
    ]
    assert [r["geeft_rechten"] for r in rijen] == [True, False, False, True]
    assert rijen[0]["eenheid_onder"] == "Ministerie A"
    assert rijen[1]["eenheid_naam"] == "Team"
    assert await _plaatsingen(db_session, collega) == {team.id: None}
    assert await _managers(db_session, directie) == []

    assert all(u["gelukt"] for u in await beslissen(rijen))

    assert await _plaatsingen(db_session, collega) == {
        team.id: TODAY,
        directie.id: None,
    }
    assert await _managers(db_session, directie) == [collega.id]
    await db_session.refresh(collega)
    assert collega.functie == "Directeur"
    # The audit log names who approved, and who proposed it.
    regels = (
        await db_session.scalars(
            select(Activity).where(
                Activity.event_type == "organisatie_voorstel.goedgekeurd"
            )
        )
    ).all()
    assert {r.actor_id for r in regels} == {admin.id}
    assert {r.details["ingediend_door_id"] for r in regels} == {str(agent[0].id)}
    assert await db_session.scalar(
        select(Activity.actor_id).where(
            Activity.event_type == "person.organisatie_added"
        )
    ) == (admin.id)


async def test_rejecting_changes_nothing_and_closes_it(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
):
    rijen = await indienen(_plaatsing(collega, tree[2]))
    assert (await beslissen(rijen, "afwijzen"))[0]["gelukt"]
    assert tree[2].id not in await _plaatsingen(db_session, collega)
    # Decided is decided: approving it afterwards does nothing.
    [uitkomst] = await beslissen(rijen)
    assert not uitkomst["gelukt"]
    assert tree[2].id not in await _plaatsingen(db_session, collega)


async def test_what_is_out_of_date_stays_open_and_the_rest_goes_on(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
    admin,
):
    ander = await make_person(db_session, "Ander")
    rijen = await indienen(
        _leiding(collega, tree[2]),
        _functie(collega, "Directeur"),
        _plaatsing(collega, tree[1]),
        _plaatsing(ander, tree[3]),
    )
    # Meanwhile someone names this manager, changes the functie and places Ander.
    await grant_role(db_session, collega, "unit_manager", tree[2])
    (await db_session.get(Person, collega.id)).functie = "Adviseur"
    await place(db_session, ander, tree[3])

    uitkomst = await beslissen(rijen)
    assert [u["gelukt"] for u in uitkomst] == [False, False, True, False]
    assert all(u["reden"] for u in uitkomst if not u["gelukt"])
    assert await _managers(db_session, tree[2]) == [collega.id]
    assert tree[1].id in await _plaatsingen(db_session, collega)

    async with client_as(db_session, admin) as client:
        over = (await client.get(URL)).json()
    assert {r["id"] for r in over} == {rijen[i]["id"] for i in (0, 1, 3)}


async def test_the_list_says_where_someone_stays(
    db_session,
    tree,  # noqa: F811
    indienen,
    admin,
):
    """Who leaves a directie for which they still work in a team, does not leave."""
    _, _, directie, team = tree
    wie = await make_person(db_session, "Dubbel Geplaatst")
    ids = {}
    for eenheid in (directie, team):
        await place(db_session, wie, eenheid)
        ids[eenheid.id] = await db_session.scalar(
            select(PersonOrganisatieEenheid.id).where(
                PersonOrganisatieEenheid.person_id == wie.id,
                PersonOrganisatieEenheid.organisatie_eenheid_id == eenheid.id,
            )
        )

    def einde(eenheid):
        return {
            "soort": "einde_plaatsing",
            "person_id": str(wie.id),
            "plaatsing_id": str(ids[eenheid.id]),
            "datum": TODAY.isoformat(),
        }

    async def plekken():
        async with client_as(db_session, admin) as client:
            return [r["andere_plekken"] for r in (await client.get(URL)).json()]

    await indienen(einde(directie))
    assert await plekken() == [[{"eenheid_naam": team.naam, "ligging": "eronder"}]]
    # Both at once: then nothing is left.
    await indienen(einde(team))
    assert await plekken() == [[], []]


async def test_a_new_proposal_replaces_the_open_one(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
):
    eerst = await indienen(_leiding(collega, tree[2]), _functie(collega, "Directeur"))
    await indienen(_leiding(collega, tree[2]))
    uitkomst = await beslissen(eerst)
    assert [u["gelukt"] for u in uitkomst] == [False, True]
    assert await _managers(db_session, tree[2]) == []


async def test_more_people_can_lead_one_eenheid(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
    admin,
):
    """Each is a proposal of its own, and nobody makes way for another."""
    al, derde = [await make_person(db_session, n) for n in ("Al Daar", "Derde")]
    await grant_role(db_session, al, "unit_manager", tree[2])
    rijen = await indienen(_leiding(collega, tree[2]), _leiding(derde, tree[2]))
    async with client_as(db_session, admin) as client:
        open_ = (await client.get(URL)).json()
    assert [r["andere_leidinggevenden"] for r in open_] == [["Al Daar"], ["Al Daar"]]

    assert all(u["gelukt"] for u in await beslissen(rijen))
    assert set(await _managers(db_session, tree[2])) == {al.id, collega.id, derde.id}

    weg = await indienen({**_leiding(al, tree[2]), "soort": "leidinggevende_weg"})
    assert all(u["gelukt"] for u in await beslissen(weg))
    assert set(await _managers(db_session, tree[2])) == {collega.id, derde.id}


async def test_a_wrong_one_refuses_the_whole_series(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    agent,  # noqa: F811
):
    goed = _functie(collega, "Directeur")
    weg = await make_org(db_session, "Opgeheven", "directie", tree[0])
    weg.geldig_tot = TODAY - timedelta(days=1)
    await db_session.flush()
    for fout, status in (
        (_plaatsing(collega, tree[3]), 409),
        (_plaatsing(collega, weg), 409),
        (_plaatsing(agent[0], tree[3]), 400),  # never about itself
        (_functie(collega, "X") | {"person_id": str(uuid.uuid4())}, 404),
        (_leiding(collega, tree[2], datum=None), 422),
        (_functie(collega, "X") | {"eenheid_id": str(tree[2].id)}, 422),
        (_functie(collega, "X") | {"bron_url": "javascript:alert(1)"}, 422),
        (_functie(collega, "X") | {"status": "goedgekeurd"}, 422),
    ):
        antwoord = await indienen(goed, fout, status=status)
        if status != 422:
            assert antwoord["detail"].startswith("Voorstel 2:")
    other = await make_person(db_session, "Iemand anders")
    await place(db_session, other, tree[2])
    plaatsing = await db_session.scalar(
        select(PersonOrganisatieEenheid.id).where(
            PersonOrganisatieEenheid.person_id == other.id
        )
    )
    await indienen(
        {
            "soort": "einde_plaatsing",
            "person_id": str(collega.id),
            "plaatsing_id": str(plaatsing),
            "datum": TODAY.isoformat(),
        },
        status=404,
    )


async def test_super_admins_hear_it_once(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    admin,
):
    await indienen(_functie(collega, "Directeur"))
    await indienen(_plaatsing(collega, tree[2]))
    [melding] = (
        await db_session.scalars(
            select(Notification).where(Notification.type == "organisatie_voorstellen")
        )
    ).all()
    assert melding.person_id == admin.id
    assert melding.title == "2 voorstellen voor de organisatie"


async def test_who_may_propose_see_and_decide(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    admin,
):
    [rij] = await indienen(_functie(collega, "Directeur"))
    nieuw = {"voorstellen": [_functie(collega, "Baas") | {"toelichting": "x"}]}
    operator = await make_person(db_session, "Platformbeheerder")
    await grant_role(db_session, operator, "platform_admin")
    manager = await make_person(db_session, "Leidinggevende")
    await grant_role(db_session, manager, "unit_manager", tree[0])
    # An agent that is a super admin still is not a person who decides.
    robot = Person(naam="Andere agent", is_agent=True)
    db_session.add(robot)
    await db_session.flush()
    await grant_role(db_session, robot, "super_admin")

    ids = {"ids": [rij["id"]]}
    for wie in (operator, manager, collega, robot):
        async with client_as(db_session, wie) as client:
            assert len((await client.get(URL)).json()) == (wie is robot)
            assert (await client.post(URL, json=nieuw)).status_code == 403
            door = await client.post(
                f"{URL}/doorgeven", json=ids | {"person_id": str(manager.id)}
            )
            assert door.status_code == 403
            for wat in ("goedkeuren", "afwijzen"):
                response = await client.post(f"{URL}/{wat}", json=ids)
                if wie is robot:
                    assert response.status_code == 403
                else:
                    # The same answer as for one that does not exist.
                    [uitkomst] = response.json()
                    assert not uitkomst["gelukt"]
                    assert "niet meer open" in uitkomst["reden"]
    async with client_as(db_session, admin) as client:
        assert (await client.post(URL, json=nieuw)).status_code == 403


async def test_an_agent_sees_its_own_proposals_only(
    db_session, collega, indienen, admin
):
    await indienen(_functie(collega, "Directeur"))
    tweede = Person(naam="Tweede agent", is_agent=True)
    db_session.add(tweede)
    await db_session.flush()
    await grant_role(db_session, tweede, ORGANISATION_AGENT_ROLE)
    async with client_as(db_session, tweede) as client:
        assert (await client.get(URL)).json() == []


async def test_the_key_files_but_does_not_decide(
    db_session,
    api,  # noqa: F811
    tree,  # noqa: F811
):
    persoon = await make_person(db_session, "Met account")
    await db_session.commit()
    response = await api.post(
        URL,
        json={"voorstellen": [_plaatsing(persoon, tree[3], toelichting="Besluit")]},
    )
    assert response.status_code == 201, response.text
    ids = {"ids": [response.json()[0]["id"]]}
    assert len((await api.get(URL)).json()) == 1
    for wat in ("goedkeuren", "afwijzen"):
        assert (await api.post(f"{URL}/{wat}", json=ids)).status_code == 403
    assert (
        await db_session.scalar(
            select(func.count())
            .select_from(OrganisatieVoorstel)
            .where(OrganisatieVoorstel.status == "open")
        )
        == 1
    )


async def _plaatsing_van(db, person) -> PersonOrganisatieEenheid:
    return await db.scalar(
        select(PersonOrganisatieEenheid)
        .where(PersonOrganisatieEenheid.person_id == person.id)
        .execution_options(populate_existing=True)
    )


def _over(soort, person, **velden):
    return {"soort": soort, "person_id": str(person.id)} | velden


async def test_a_placement_with_an_employer(
    db_session,
    tree,  # noqa: F811
    indienen,
    beslissen,
):
    odi = await make_org(db_session, "Agentschap Proef", "agentschap")
    nieuw = await make_person(db_session, "Nieuw")
    velden = {
        "dienstverband": "op_opdracht",
        "werkgever_eenheid_id": str(odi.id),
        "functietitel": "Ontwerper",
        "eind_datum": (TODAY + timedelta(days=90)).isoformat(),
    }
    rijen = await indienen(_plaatsing(nieuw, tree[3], **velden))
    assert rijen[0]["in_dienst_bij"]["naam"] == "Agentschap Proef"
    assert (await beslissen(rijen))[0]["gelukt"]
    plaatsing = await _plaatsing_van(db_session, nieuw)
    assert plaatsing.werkgever_eenheid_id == odi.id
    assert plaatsing.dienstverband == "op_opdracht"
    assert plaatsing.functietitel == "Ontwerper"
    assert plaatsing.eind_datum == TODAY + timedelta(days=90)

    # A part of an organisation employs nobody, and in dienst has no other employer.
    ander = await make_person(db_session, "Ander")
    for fout in (
        {"dienstverband": "op_opdracht", "werkgever_eenheid_id": str(tree[2].id)},
        {"werkgever_eenheid_id": str(odi.id)},
    ):
        await indienen(_plaatsing(ander, tree[3], **fout), status=400)


async def test_changing_a_placement_keeps_it(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
):
    odi = await make_org(db_session, "Agentschap Proef", "agentschap")
    oud = await _plaatsing_van(db_session, collega)
    id_, begin = oud.id, oud.start_datum
    basis = _over("plaatsing_wijzigen", collega, plaatsing_id=str(id_))
    naar_odi = {"dienstverband": "op_opdracht", "werkgever_eenheid_id": str(odi.id)}
    rijen = await indienen(basis | naar_odi)
    assert rijen[0]["wijzigingen"] == {
        "dienstverband": ["in_dienst", "op_opdracht"],
        "werkgever": [None, "Agentschap Proef"],
    }
    assert rijen[0]["eenheid_naam"] == "Team"
    assert not rijen[0]["geeft_rechten"]
    assert (await beslissen(rijen))[0]["gelukt"]
    nu = await _plaatsing_van(db_session, collega)
    assert (nu.id, nu.start_datum) == (id_, begin)
    assert nu.werkgever_eenheid_id == odi.id

    await indienen(basis | naar_odi, status=409)  # already so
    await indienen(basis, status=422)
    await indienen(basis | {"dienstverband": None}, status=422)
    await indienen(basis | {"eind_datum": "2000-01-01"}, status=400)

    # Back in dienst: that the employer goes is part of what is approved.
    rijen = await indienen(basis | {"dienstverband": "in_dienst"})
    assert rijen[0]["wijzigingen"]["werkgever"] == ["Agentschap Proef", None]
    nu.functietitel = "Ontwerper"  # something else, so no conflict
    await db_session.flush()
    assert (await beslissen(rijen))[0]["gelukt"]
    nu = await _plaatsing_van(db_session, collega)
    assert nu.werkgever_eenheid_id is None

    # An earlier start gives rights, and a change in between stops it.
    eerder = {"datum": (begin - timedelta(days=5)).isoformat()}
    rijen = await indienen(basis | eerder)
    assert rijen[0]["geeft_rechten"]
    nu.start_datum = begin - timedelta(days=1)
    await db_session.flush()
    assert not (await beslissen(rijen))[0]["gelukt"]


async def test_removing_a_placement_keeps_what_was_decided(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
    admin,
):
    id_ = str((await _plaatsing_van(db_session, collega)).id)
    eerst = await indienen(
        _over("plaatsing_wijzigen", collega, plaatsing_id=id_, functietitel="Fout")
    )
    await beslissen(eerst)
    rijen = await indienen(
        _over("plaatsing_verwijderen", collega, plaatsing_id=id_),
        _over("einde_plaatsing", collega, plaatsing_id=id_, datum=TODAY.isoformat()),
    )
    # The second one has nothing left to end; that stops nothing else.
    assert [u["gelukt"] for u in await beslissen(rijen)] == [True, False]
    assert await _plaatsingen(db_session, collega) == {}
    async with client_as(db_session, admin) as client:
        klaar = (await client.get(URL, params={"status": "goedgekeurd"})).json()
    assert [(r["soort"], r["eenheid_naam"]) for r in klaar] == [
        ("plaatsing_wijzigen", "Team"),
        ("plaatsing_verwijderen", "Team"),
    ]


async def test_name_empty_functie_and_no_manager(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
):
    collega.functie = "Verkeerd"
    await grant_role(db_session, collega, "unit_manager", tree[2])
    weg = _leiding(collega, tree[2], soort="leidinggevende_weg")
    rijen = await indienen(
        _over("naam", collega, naam=" Collega den Echte "),
        _functie(collega, None),
        weg,
    )
    assert all(u["gelukt"] for u in await beslissen(rijen))
    await db_session.refresh(collega)
    assert (collega.naam, collega.functie) == ("Collega den Echte", None)
    assert await _managers(db_session, tree[2]) == []
    await indienen(weg, status=409)
    await indienen(_over("functie", collega), status=422)
    await indienen(_over("naam", collega), status=422)


async def test_an_address_never_opens_the_door_by_itself(
    db_session,
    collega,
    indienen,
    beslissen,
    admin,
    agent,  # noqa: F811
):
    ander = await make_person(db_session, "Ander")
    db_session.add_all(
        [
            WhitelistEmail(email="Bekend@voorbeeld.nl"),
            PersonEmail(person_id=ander.id, email="bezet@voorbeeld.nl"),
        ]
    )
    await db_session.flush()
    nieuw = _over("email_toevoegen", collega, email="Nieuw@Voorbeeld.nl")
    rijen = await indienen(
        nieuw, _over("email_toevoegen", collega, email="bekend@voorbeeld.nl")
    )
    assert all(r["geeft_rechten"] for r in rijen)
    # Who is on the whitelist is not for the agent to know.
    assert [r["op_toegangslijst"] for r in rijen] == [None, None]
    async with client_as(db_session, admin) as client:
        open_ = (await client.get(URL)).json()
    assert [r["op_toegangslijst"] for r in open_] == [False, True]

    assert all(u["gelukt"] for u in await beslissen(rijen))

    async def adressen():
        return set(
            await db_session.scalars(
                select(PersonEmail.email).where(PersonEmail.person_id == collega.id)
            )
        )

    assert {"nieuw@voorbeeld.nl", "bekend@voorbeeld.nl"} <= await adressen()
    assert list(await db_session.scalars(select(WhitelistEmail.email))) == [
        "Bekend@voorbeeld.nl"
    ]
    await indienen(nieuw, status=409)
    bezet = {"email": "bezet@voorbeeld.nl"}
    await indienen(_over("email_toevoegen", collega, **bezet), status=409)
    await indienen(_over("email_verwijderen", collega, **bezet), status=404)
    await indienen(_over("email_toevoegen", agent[0], email="a@b.nl"), status=400)

    weg = nieuw | {"soort": "email_verwijderen"}
    assert (await beslissen(await indienen(weg)))[0]["gelukt"]
    assert "nieuw@voorbeeld.nl" not in await adressen()
    regels = await db_session.execute(
        select(Activity.event_type, Activity.actor_id, Activity.details).where(
            Activity.event_type.like("person.email_%")
        )
    )
    assert sorted((e, a, d["email"]) for e, a, d in regels) == [
        ("person.email_added", admin.id, "bekend@voorbeeld.nl"),
        ("person.email_added", admin.id, "nieuw@voorbeeld.nl"),
        ("person.email_removed", admin.id, "nieuw@voorbeeld.nl"),
    ]


async def test_the_login_address_stays(db_session, collega, indienen):
    db_session.add(PersonEmail(person_id=collega.id, email="login@voorbeeld.nl"))
    collega.oidc_subject, collega.oidc_email = "sub-1", "login@voorbeeld.nl"
    await db_session.flush()
    await indienen(
        _over("email_verwijderen", collega, email="login@voorbeeld.nl"), status=409
    )


async def test_another_agent_can_move(
    db_session,
    tree,  # noqa: F811
    indienen,
    beslissen,
):
    ander = Person(naam="Andere agent", is_agent=True)
    db_session.add(ander)
    await db_session.flush()
    rijen = await indienen(_plaatsing(ander, tree[3]))
    assert rijen[0]["geeft_rechten"]
    assert (await beslissen(rijen))[0]["gelukt"]
    assert await _plaatsingen(db_session, ander) == {tree[3].id: None}
    await indienen(_functie(ander, "Baas"), status=400)
    await indienen(_leiding(ander, tree[3]), status=400)


async def test_the_key_reads_kringen_and_orgplaten(api):  # noqa: F811
    for pad in ("kringen", "orgplaten"):
        assert (await api.get(f"/api/{pad}")).status_code == 200, pad
    assert (await api.post("/api/kringen", json={})).status_code == 403
    assert (await api.get("/api/orgplaten/x/bron")).status_code == 403


async def test_the_agent_takes_its_own_open_proposals_back(
    db_session,
    collega,
    indienen,
    beslissen,
    admin,
    agent,  # noqa: F811
    api,  # noqa: F811
):
    """Only what it filed itself and nobody decided on, with a trace."""
    [afgewezen] = await indienen(_functie(collega, "Adviseur"))
    await beslissen([afgewezen], "afwijzen")
    [open_] = await indienen(_functie(collega, "Jurist"))
    ander = await make_person(db_session, "Andere agent", account=False)
    van_ander = OrganisatieVoorstel(
        soort="functie",
        person_id=collega.id,
        functie="Baas",
        toelichting="Van een ander",
        ingediend_door_id=ander.id,
    )
    db_session.add(van_ander)
    await db_session.flush()

    ids = [open_["id"], afgewezen["id"], str(van_ander.id)]
    async with client_as(db_session, admin) as client:
        antwoord = await client.post(f"{URL}/intrekken", json={"ids": ids})
        assert antwoord.status_code == 403
    # Through its key, which opens this route.
    antwoord = await api.post(f"{URL}/intrekken", json={"ids": ids})
    assert antwoord.status_code == 200, antwoord.text
    assert [u["gelukt"] for u in antwoord.json()] == [True, False, False]

    over = dict(
        (
            await db_session.execute(
                select(OrganisatieVoorstel.functie, OrganisatieVoorstel.status)
            )
        )
        .tuples()
        .all()
    )
    assert over == {"Adviseur": "afgewezen", "Baas": "open"}
    spoor = await db_session.scalar(
        select(Activity).where(
            Activity.event_type == "organisatie_voorstel.ingetrokken"
        )
    )
    assert spoor.actor_id == agent[0].id
    assert spoor.details["voorstel_id"] == open_["id"]


@pytest.fixture
async def leider(db_session, tree):  # noqa: F811
    """Leads the directie, and so the team below it."""
    leider = await make_person(db_session, "Leider")
    await grant_role(db_session, leider, "unit_manager", tree[2])
    return leider


@pytest.fixture
def doorgeven(db_session, admin):
    async def _doorgeven(rijen, person):
        async with client_as(db_session, admin) as client:
            response = await client.post(
                f"{URL}/doorgeven",
                json={
                    "ids": [rij["id"] for rij in rijen],
                    "person_id": str(person.id) if person else None,
                },
            )
        assert response.status_code == 200, response.text
        return [u["gelukt"] for u in response.json()]

    return _doorgeven


@pytest.mark.parametrize("gekoppeld", [True, False])
async def test_who_leads_the_eenheid_decides_on_what_was_handed_over(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    doorgeven,
    leider,
    admin,
    gekoppeld,
):
    if gekoppeld:
        db_session.add(
            MattermostUser(
                person_id=leider.id,
                mattermost_user_id="u1",
                mattermost_username="leider",
            )
        )
        await db_session.flush()
    _, _, directie, team = tree
    ander = await make_person(db_session, "Ander")
    derde = await make_person(db_session, "Derde")
    een, twee, drie = await indienen(
        _plaatsing(ander, team), _plaatsing(derde, team), _plaatsing(collega, directie)
    )
    assert await doorgeven([een, twee], leider) == [True, True]
    # Once more changes nothing, and tells nobody again.
    assert await doorgeven([een], leider) == [True]
    [melding] = await db_session.scalars(
        select(Notification).where(Notification.person_id == leider.id)
    )
    assert melding.title == "2 voorstellen om te beoordelen"
    assert "Beheerder" in melding.message

    async with client_as(db_session, admin) as client:
        rijen = {r["id"]: r for r in (await client.get(URL)).json()}
    assert rijen[een["id"]]["ligt_bij"] == {"id": str(leider.id), "naam": "Leider"}
    assert rijen[drie["id"]]["ligt_bij"] is None
    assert rijen[drie["id"]]["kan_naar"] == [
        {"id": str(leider.id), "naam": "Leider", "mattermost": gekoppeld}
    ]
    # One direct message, and its title opens the proposals.
    _, props = MattermostService(db_session).format_notification(melding)
    assert props["attachments"][0]["title_link"].endswith("/admin?tab=voorstellen")

    async with client_as(db_session, leider) as client:
        eigen = (await client.get(URL)).json()
        assert {r["id"] for r in eigen} == {een["id"], twee["id"]}
        assert not any(r["kan_naar"] or r["ligt_bij"] for r in eigen)
        goed = await client.post(
            f"{URL}/goedkeuren", json={"ids": [een["id"], drie["id"]]}
        )
        assert [u["gelukt"] for u in goed.json()] == [True, False]
        af = await client.post(f"{URL}/afwijzen", json={"ids": [twee["id"]]})
        assert [u["gelukt"] for u in af.json()] == [True]
        assert (await client.get(URL)).json() == []
    assert await _plaatsingen(db_session, ander) == {team.id: None}
    assert await _plaatsingen(db_session, derde) == {}
    assert await db_session.scalar(
        select(Activity.actor_id).where(
            Activity.event_type == "organisatie_voorstel.goedgekeurd"
        )
    ) == (leider.id)


async def test_only_to_who_could_do_it_by_hand(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    doorgeven,
    leider,
):
    _, _, directie, team = tree
    buiten = await make_person(db_session, "Buiten")
    zonder_login = await make_person(db_session, "Zonder login", account=False)
    await grant_role(db_session, zonder_login, "unit_manager", team)
    rijen = await indienen(
        _plaatsing(buiten, team),
        _functie(collega, "Directeur"),
        _leiding(collega, team),
        {"soort": "email_toevoegen", "person_id": str(collega.id), "email": "a@b.nl"},
        _plaatsing(leider, team),
    )
    # No functie, leadership or address, and nothing about yourself.
    assert await doorgeven(rijen, leider) == [True, False, False, False, False]
    assert await doorgeven(rijen[:1], buiten) == [False]
    assert await doorgeven(rijen[:1], zonder_login) == [False]


async def test_it_ends_when_taken_back_or_when_someone_no_longer_leads(
    db_session,
    tree,  # noqa: F811
    indienen,
    doorgeven,
    leider,
):
    ander = await make_person(db_session, "Ander")
    rijen = await indienen(_plaatsing(ander, tree[3]))
    ids = {"ids": [rijen[0]["id"]]}

    async def ziet_en_beslist() -> tuple[int, bool]:
        async with client_as(db_session, leider) as client:
            gezien = len((await client.get(URL)).json())
            [uitkomst] = (await client.post(f"{URL}/afwijzen", json=ids)).json()
        return gezien, uitkomst["gelukt"]

    await doorgeven(rijen, leider)
    assert await doorgeven(rijen, None) == [True]
    assert await ziet_en_beslist() == (0, False)

    await doorgeven(rijen, leider)
    rol = await db_session.scalar(
        select(PersonRole).where(PersonRole.person_id == leider.id)
    )
    await db_session.delete(rol)
    await db_session.flush()
    assert await ziet_en_beslist() == (0, False)
