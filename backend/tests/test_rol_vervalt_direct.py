"""Someone who loses a role loses the rights with it, the same day."""

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.core.permissions import build_permission_context
from bouwmeester.models.role import PersonRole
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.repositories.role import PersonRoleRepository, RoleAlreadyAssignedError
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


async def _set_manager(db, eenheid, person, weg=(), **extra):
    """Name *person*, and take off who is in *weg*."""
    repo = OrganisatieEenheidRepository(db)
    await repo.update(
        eenheid.id,
        OrganisatieEenheidUpdate(
            add_manager_ids=[person.id] if person else [],
            remove_manager_ids=[p.id for p in weg],
            **extra,
        ),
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
        # And back again, next to the period that was.
        r = await c.patch(f"/api/admin/users/{ander.id}", json={"is_admin": True})
        assert r.status_code == 200, r.text
    assert (await _roles(db_session, ander))[0] == ["super_admin"]
    assert len(await _rows(db_session, ander)) == 2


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
    assert await repo.get_current_manager_ids(eenheid.id) == [oud.id]

    await _set_manager(db_session, eenheid, nieuw, weg=[oud])
    assert eenheid.id not in (await _roles(db_session, oud))[1]
    assert (await _roles(db_session, nieuw))[1] == {eenheid.id: ["unit_manager"]}
    assert await repo.get_current_manager_ids(eenheid.id) == [nieuw.id]
    assert [r.eind_datum for r in await repo.get_manager_history(eenheid.id)] == [
        None,
        TODAY - timedelta(days=1),
    ]


async def test_a_manager_can_come_back(db_session, eenheid):
    een = await make_person(db_session, "Manager Een")
    twee = await make_person(db_session, "Manager Twee")
    for person, weg in ((een, []), (twee, [een]), (een, [twee])):
        repo = await _set_manager(db_session, eenheid, person, weg=weg)
        assert await repo.get_current_manager_ids(eenheid.id) == [person.id]
    assert (await _roles(db_session, twee))[1] == {}
    # Every turn stays in the history, the current one on top.
    history = await repo.get_manager_history(eenheid.id)
    assert history[0].person_id == een.id
    assert sorted(r.person_id for r in history) == sorted([een.id, een.id, twee.id])


async def test_a_manager_for_one_day_has_a_sane_period(client, db_session, eenheid):
    een = await make_person(db_session, "Manager Kort")
    twee = await make_person(db_session, "Manager Lang")
    await _set_manager(db_session, eenheid, een)
    await _set_manager(db_session, eenheid, twee, weg=[een])

    resp = await client.get(f"/api/organisatie/{eenheid.id}/history/managers")

    assert resp.status_code == 200
    kort = next(r for r in resp.json() if r["manager_id"] == str(een.id))
    assert kort["geldig_van"] == kort["geldig_tot"] == TODAY.isoformat()


async def test_a_change_planned_for_later_takes_effect_later(db_session, eenheid):
    oud = await make_person(db_session, "Manager Nu")
    nieuw = await make_person(db_session, "Manager Straks")
    await _set_manager(db_session, eenheid, oud)
    straks = TODAY + timedelta(days=10)
    repo = await _set_manager(
        db_session, eenheid, nieuw, weg=[oud], wijzig_datum=straks
    )
    assert await repo.get_current_manager_ids(eenheid.id) == [oud.id]
    assert (await _roles(db_session, nieuw))[1] == {}
    assert (await _rows(db_session, oud))[0].eind_datum == straks - timedelta(days=1)


async def test_a_planned_manager_who_is_called_off_leaves_no_trace(db_session, eenheid):
    nu = await make_person(db_session, "Manager Nu")
    straks = await make_person(db_session, "Manager Straks")
    await _set_manager(db_session, eenheid, nu)
    await _set_manager(
        db_session, eenheid, straks, wijzig_datum=TODAY + timedelta(days=10)
    )
    await _set_manager(db_session, eenheid, None, weg=[nu, straks])
    assert await _rows(db_session, straks) == []
    assert len(await _rows(db_session, nu)) == 1


async def test_more_managers_come_and_go_one_by_one(db_session, eenheid):
    een, twee, drie = [
        await make_person(db_session, f"Manager {n}") for n in ("Een", "Twee", "Drie")
    ]
    for person in (een, twee, drie):
        repo = await _set_manager(db_session, eenheid, person)
    # Named again: still one period.
    await _set_manager(db_session, eenheid, twee)
    assert set(await repo.get_current_manager_ids(eenheid.id)) == {
        een.id,
        twee.id,
        drie.id,
    }
    assert len(await _rows(db_session, twee)) == 1

    await _set_manager(db_session, eenheid, None, weg=[twee])
    assert (await _roles(db_session, twee))[1] == {}
    for person in (een, drie):
        assert (await _roles(db_session, person))[1] == {eenheid.id: ["unit_manager"]}


async def test_a_role_given_again_keeps_the_earlier_period(db_session, eenheid):
    admin = await make_person(db_session, "Beheer Rollen")
    person = await make_person(db_session, "Redacteur Terug")
    await grant_role(db_session, admin, "super_admin")
    eerste = await grant_role(db_session, person, "editor", eenheid)
    eerste.start_datum = TODAY - timedelta(days=30)
    await db_session.flush()
    rol = {
        "person_id": str(person.id),
        "role_id": "editor",
        "organisatie_eenheid_id": str(eenheid.id),
    }

    async with client_as(db_session, admin) as c:
        dubbel = await c.post("/api/roles/assign", json=rol)
        weg = await c.delete(f"/api/roles/assignments/{eerste.id}")
        assert (await _roles(db_session, person))[1] == {}
        terug = await c.post("/api/roles/assign", json=rol)

    assert (dubbel.status_code, weg.status_code, terug.status_code) == (409, 200, 200)
    assert (await _roles(db_session, person))[1] == {eenheid.id: ["editor"]}
    periodes = {(r.start_datum, r.eind_datum) for r in await _rows(db_session, person)}
    assert periodes == {
        (TODAY - timedelta(days=30), TODAY - timedelta(days=1)),
        (TODAY, None),
    }


async def test_revoking_twice_does_not_move_the_end(db_session, eenheid):
    person = await make_person(db_session, "Redacteur Weg")
    rol = await grant_role(db_session, person, "editor", eenheid)
    rol.start_datum = TODAY - timedelta(days=30)
    rol.eind_datum = TODAY - timedelta(days=9)
    await db_session.flush()
    await PersonRoleRepository(db_session).revoke(rol.id)
    assert rol.eind_datum == TODAY - timedelta(days=9)


async def test_a_role_that_never_began_is_removed(db_session, eenheid):
    person = await make_person(db_session, "Redacteur Later")
    rol = await grant_role(db_session, person, "editor", eenheid)
    rol.start_datum = TODAY + timedelta(days=9)
    await db_session.flush()
    await PersonRoleRepository(db_session).revoke(rol.id)
    assert await _rows(db_session, person) == []


async def test_a_role_does_not_overlap_itself(db_session, eenheid):
    person = await make_person(db_session, "Redacteur Dubbel")
    repo = PersonRoleRepository(db_session)
    later = TODAY + timedelta(days=20)
    await repo.assign(person.id, "editor", eenheid.id, None, start_datum=later)
    with pytest.raises(RoleAlreadyAssignedError):
        await repo.assign(person.id, "editor", eenheid.id, None)
    await repo.assign(
        person.id, "editor", eenheid.id, None, eind_datum=later - timedelta(days=1)
    )
    assert (await _roles(db_session, person))[1] == {eenheid.id: ["editor"]}
