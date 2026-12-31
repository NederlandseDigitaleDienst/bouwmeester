"""Someone who loses a role loses the rights with it, the same day."""

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.core.permissions import build_permission_context
from bouwmeester.models.role import PersonRole
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.repositories.role import PersonRoleRepository
from bouwmeester.schema.organisatie_eenheid import OrganisatieEenheidUpdate
from tests.factories import client_as, grant_role, make_org, make_person

TODAY = date.today()


async def _roles(db, person):
    ctx = await build_permission_context(db, person)
    return ctx.system_roles, ctx.scoped_roles


async def _rows(db, person):
    result = await db.execute(
        select(PersonRole).where(PersonRole.person_id == person.id)
    )
    return result.scalars().all()


@pytest.fixture
async def eenheid(db_session):
    return await make_org(db_session, "Directie R", "directie")


async def _set_manager(db, eenheid, person, **extra):
    repo = OrganisatieEenheidRepository(db)
    await repo.update(
        eenheid.id,
        OrganisatieEenheidUpdate(manager_id=person.id if person else None, **extra),
    )
    await db.flush()
    return repo


async def test_a_withdrawn_super_admin_is_out_at_once(db_session):
    beheerder = await make_person(db_session, "Beheer Een")
    ander = await make_person(db_session, "Beheer Twee")
    await grant_role(db_session, beheerder, "super_admin")
    # With an end date in the future they count as super admin just the same.
    rol = await grant_role(db_session, ander, "super_admin")
    row = (await _rows(db_session, ander))[0]
    row.eind_datum = TODAY + timedelta(days=30)
    await db_session.flush()
    assert rol is None or rol.id == row.id

    async with client_as(db_session, beheerder) as c:
        r = await c.patch(f"/api/admin/users/{ander.id}", json={"is_admin": False})
        assert r.status_code == 200, r.text
        assert (await _roles(db_session, ander))[0] == []
        # And back again, on the same row: startup expects at most one.
        r = await c.patch(f"/api/admin/users/{ander.id}", json={"is_admin": True})
        assert r.status_code == 200, r.text
    assert (await _roles(db_session, ander))[0] == ["super_admin"]
    assert len(await _rows(db_session, ander)) == 1


@pytest.mark.parametrize("eind", [None, TODAY, TODAY + timedelta(days=90)])
async def test_a_replaced_manager_is_out_at_once(db_session, eenheid, eind):
    oud = await make_person(db_session, "Manager Oud")
    nieuw = await make_person(db_session, "Manager Nieuw")
    await grant_role(db_session, oud, "unit_manager", eenheid)
    rol = (await _rows(db_session, oud))[0]
    rol.start_datum, rol.eind_datum = TODAY - timedelta(days=100), eind
    await db_session.flush()

    repo = OrganisatieEenheidRepository(db_session)
    # A manager with an end date is the manager until then.
    assert await repo.get_current_manager_id(eenheid.id) == oud.id

    await _set_manager(db_session, eenheid, nieuw)
    assert eenheid.id not in (await _roles(db_session, oud))[1]
    assert (await _roles(db_session, nieuw))[1] == {eenheid.id: ["unit_manager"]}
    assert await repo.get_current_manager_id(eenheid.id) == nieuw.id
    assert [r.eind_datum for r in await repo.get_manager_history(eenheid.id)] == [
        None,
        TODAY - timedelta(days=1),
    ]


async def test_a_manager_can_come_back(db_session, eenheid):
    een = await make_person(db_session, "Manager Een")
    twee = await make_person(db_session, "Manager Twee")
    for person in (een, twee, een):
        repo = await _set_manager(db_session, eenheid, person)
        assert await repo.get_current_manager_id(eenheid.id) == person.id
    assert (await _roles(db_session, twee))[1] == {}
    # Whoever was replaced on the same day stays in the history.
    assert [r.person_id for r in await repo.get_manager_history(eenheid.id)] == [
        een.id,
        twee.id,
    ]


async def test_a_manager_for_one_day_has_a_sane_period(client, db_session, eenheid):
    een = await make_person(db_session, "Manager Kort")
    twee = await make_person(db_session, "Manager Lang")
    for person in (een, twee):
        await _set_manager(db_session, eenheid, person)

    resp = await client.get(f"/api/organisatie/{eenheid.id}/history/managers")

    assert resp.status_code == 200
    kort = next(r for r in resp.json() if r["manager_id"] == str(een.id))
    assert kort["geldig_van"] == kort["geldig_tot"] == TODAY.isoformat()


async def test_a_change_planned_for_later_takes_effect_later(db_session, eenheid):
    oud = await make_person(db_session, "Manager Nu")
    nieuw = await make_person(db_session, "Manager Straks")
    await _set_manager(db_session, eenheid, oud)
    straks = TODAY + timedelta(days=10)
    repo = await _set_manager(db_session, eenheid, nieuw, wijzig_datum=straks)
    assert await repo.get_current_manager_id(eenheid.id) == oud.id
    assert (await _roles(db_session, nieuw))[1] == {}
    assert (await _rows(db_session, oud))[0].eind_datum == straks - timedelta(days=1)


async def test_an_ended_role_can_be_given_again(db_session, eenheid):
    person = await make_person(db_session, "Redacteur Terug")
    await grant_role(db_session, person, "editor", eenheid)
    (await _rows(db_session, person))[0].eind_datum = TODAY - timedelta(days=1)
    await db_session.flush()
    await PersonRoleRepository(db_session).assign(person.id, "editor", eenheid.id, None)
    assert (await _roles(db_session, person))[1] == {eenheid.id: ["editor"]}
