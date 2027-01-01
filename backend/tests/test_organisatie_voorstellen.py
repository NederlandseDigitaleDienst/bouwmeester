"""The organisation agent proposes, a super admin decides."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select

from bouwmeester.models.activity import Activity
from bouwmeester.models.notification import Notification
from bouwmeester.models.organisatie_voorstel import OrganisatieVoorstel
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import ORGANISATION_AGENT_ROLE, PersonRole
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
    # Meanwhile someone names a manager, changes the functie and places Ander.
    await grant_role(db_session, ander, "unit_manager", tree[2])
    (await db_session.get(Person, collega.id)).functie = "Adviseur"
    await place(db_session, ander, tree[3])

    uitkomst = await beslissen(rijen)
    assert [u["gelukt"] for u in uitkomst] == [False, False, True, False]
    assert all(u["reden"] for u in uitkomst if not u["gelukt"])
    assert await _managers(db_session, tree[2]) == [ander.id]
    assert tree[1].id in await _plaatsingen(db_session, collega)

    async with client_as(db_session, admin) as client:
        over = (await client.get(URL)).json()
    assert {r["id"] for r in over} == {rijen[i]["id"] for i in (0, 1, 3)}
    assert over[0]["huidige_leidinggevende"] == "Ander"


async def test_a_new_proposal_replaces_the_open_one(
    db_session,
    tree,  # noqa: F811
    collega,
    indienen,
    beslissen,
):
    ander = await make_person(db_session, "Ander")
    eerst = await indienen(_leiding(collega, tree[2]), _functie(collega, "Directeur"))
    await indienen(_leiding(ander, tree[2]))
    uitkomst = await beslissen(eerst)
    assert [u["gelukt"] for u in uitkomst] == [False, True]
    assert await _managers(db_session, tree[2]) == []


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
        (_plaatsing(agent[0], tree[3]), 400),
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

    for wie, lezen in ((operator, 403), (manager, 403), (collega, 403), (robot, 200)):
        async with client_as(db_session, wie) as client:
            assert (await client.get(URL)).status_code == lezen
            assert (await client.post(URL, json=nieuw)).status_code == 403
            for wat in ("goedkeuren", "afwijzen"):
                response = await client.post(f"{URL}/{wat}", json={"ids": [rij["id"]]})
                assert response.status_code == 403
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
