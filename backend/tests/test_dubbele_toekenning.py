"""One person or eenheid holds a rol on a resource once.

``uq_resource_permission`` never refuses a second row, because one of its two
holder columns is always NULL. ``core.authority.require_new_grant`` does.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.services.merge_organisatie_eenheden import (
    merge_organisatie_eenheden,
)


@pytest.fixture
async def opdracht(db_session: AsyncSession) -> Opdracht:
    instrument = CorpusNode(
        id=uuid.uuid4(), title="Instrument", node_type="instrument", status="actief"
    )
    db_session.add(instrument)
    await db_session.flush()
    obj = Opdracht(
        id=uuid.uuid4(),
        titel="Opdracht",
        type="opdracht",
        status="actief",
        begrotingsjaar=2026,
        instrument_id=instrument.id,
        budget=Decimal("1000"),
    )
    db_session.add(obj)
    await db_session.flush()
    return obj


async def _count(db: AsyncSession, resource_id: uuid.UUID) -> int:
    return (
        await db.scalar(
            select(func.count())
            .select_from(ResourcePermission)
            .where(ResourcePermission.resource_id == resource_id)
        )
        or 0
    )


async def test_stakeholder_same_rol_twice(
    client, db_session, sample_node, sample_person
):
    url = f"/api/nodes/{sample_node.id}/stakeholders"
    body = {"person_id": str(sample_person.id), "rol": "adviseur"}
    assert (await client.post(url, json=body)).status_code == 201
    assert (await client.post(url, json=body)).status_code == 409
    # A different rol is a different grant.
    other = await client.post(url, json={**body, "rol": "betrokken"})
    assert other.status_code == 201
    # Changing it into the rol they already have is refused as well.
    changed = await client.put(f"{url}/{other.json()['id']}", json={"rol": "adviseur"})
    assert changed.status_code == 409
    # Saving without a change is not a duplicate of itself.
    same = await client.put(f"{url}/{other.json()['id']}", json={"rol": "betrokken"})
    assert same.status_code == 200
    assert await _count(db_session, sample_node.id) == 2


async def test_opdracht_person_once(client, db_session, opdracht, sample_person):
    url = f"/api/opdrachten/{opdracht.id}/members"
    body = {"person_id": str(sample_person.id), "rol": "betrokken"}
    assert (await client.post(url, json=body)).status_code == 201
    # The routes address a member by person, so a second rol is refused too.
    assert (await client.post(url, json={**body, "rol": "eigenaar"})).status_code == 409
    assert await _count(db_session, opdracht.id) == 1


async def test_opdracht_eenheid_once(client, db_session, opdracht, sample_organisatie):
    url = f"/api/opdrachten/{opdracht.id}/eenheden"
    body = {"eenheid_id": str(sample_organisatie.id), "rol": "betrokken"}
    assert (await client.post(url, json=body)).status_code == 201
    assert (await client.post(url, json=body)).status_code == 409
    assert await _count(db_session, opdracht.id) == 1


@pytest.mark.parametrize("action", ["update", "remove"])
async def test_opdracht_existing_duplicates_can_be_cleaned(
    client, db_session, opdracht, sample_person, action
):
    """Rows from before the check: changing and removing used to be a 500."""
    for rol in ("betrokken", "betrokken"):
        db_session.add(
            ResourcePermission(
                person_id=sample_person.id,
                resource_type="opdracht",
                resource_id=opdracht.id,
                rol=rol,
            )
        )
    await db_session.flush()
    url = f"/api/opdrachten/{opdracht.id}/members/{sample_person.id}"
    if action == "update":
        resp = await client.put(url, json={"rol": "eigenaar"})
        assert resp.status_code == 200
        assert resp.json()["rol"] == "eigenaar"
        assert await _count(db_session, opdracht.id) == 1
    else:
        assert (await client.delete(url)).status_code == 204
        assert await _count(db_session, opdracht.id) == 0


def _grant(resource_type: str, resource_id: uuid.UUID, rol: str, **holder):
    return ResourcePermission(
        resource_type=resource_type, resource_id=resource_id, rol=rol, **holder
    )


async def _person(db: AsyncSession, naam: str) -> Person:
    person = Person(naam=naam)
    db.add(person)
    await db.flush()
    return person


async def _rollen(db: AsyncSession, resource_id: uuid.UUID) -> list[str]:
    rows = await db.scalars(
        select(ResourcePermission.rol).where(
            ResourcePermission.resource_id == resource_id
        )
    )
    return sorted(rows)


@pytest.mark.parametrize("holder", ["members", "eenheden"])
@pytest.mark.parametrize("action", ["update", "remove"])
async def test_opdracht_keeps_owner_with_duplicate_rows(
    client, db_session, opdracht, sample_person, sample_organisatie, holder, action
):
    """Two eigenaar rows of the same holder are one eigenaar."""
    if holder == "members":
        who = {"person_id": sample_person.id}
    else:
        who = {"organisatie_eenheid_id": sample_organisatie.id}
    for _ in range(2):
        db_session.add(_grant("opdracht", opdracht.id, "eigenaar", **who))
    await db_session.flush()
    url = f"/api/opdrachten/{opdracht.id}/{holder}/{next(iter(who.values()))}"

    async def act():
        if action == "update":
            return await client.put(url, json={"rol": "betrokken"})
        return await client.delete(url)

    assert (await act()).status_code == 409
    assert await _rollen(db_session, opdracht.id) == ["eigenaar", "eigenaar"]

    # With someone else as eigenaar the same change is fine.
    other = await _person(db_session, "Andere eigenaar")
    db_session.add(_grant("opdracht", opdracht.id, "eigenaar", person_id=other.id))
    await db_session.flush()
    assert (await act()).status_code in (200, 204)
    assert (await _rollen(db_session, opdracht.id)).count("eigenaar") == 1


async def test_node_duplicate_owner_row_can_be_removed(
    client, db_session, sample_node, sample_person
):
    """A route that addresses one row may drop the double one, not the last."""
    rows = [
        _grant("corpus_node", sample_node.id, "eigenaar", person_id=sample_person.id)
        for _ in range(2)
    ]
    db_session.add_all(rows)
    await db_session.flush()
    first, second = (
        f"/api/nodes/{sample_node.id}/stakeholders/{row.id}" for row in rows
    )
    assert (await client.delete(first)).status_code == 204
    assert (await client.delete(second)).status_code == 409


@pytest.mark.parametrize("source_rol", ["eigenaar", "betrokken"])
async def test_merge_eenheden_loses_no_rol(db_session, opdracht, source_rol):
    target_rol = "betrokken" if source_rol == "eigenaar" else "eigenaar"
    source, target = (
        OrganisatieEenheid(naam=naam, type="Directie") for naam in ("Bron", "Doel")
    )
    db_session.add_all([source, target])
    await db_session.flush()
    initiatief = Initiatief(naam="Initiatief")
    db_session.add(initiatief)
    await db_session.flush()
    for eenheid, rol in ((source, source_rol), (target, target_rol)):
        db_session.add(
            _grant("opdracht", opdracht.id, rol, organisatie_eenheid_id=eenheid.id)
        )
        # The unique index per eenheid made this merge fail altogether.
        initiatief_rol = "viewer" if rol == "betrokken" else rol
        db_session.add(
            _grant(
                "initiatief",
                initiatief.id,
                initiatief_rol,
                organisatie_eenheid_id=eenheid.id,
            )
        )
    await db_session.flush()

    await merge_organisatie_eenheden(db_session, source.id, target.id)

    assert await _rollen(db_session, opdracht.id) == ["betrokken", "eigenaar"]
    assert await _rollen(db_session, initiatief.id) == ["eigenaar"]


async def test_merge_people_loses_no_rol(client, db_session, opdracht, sample_node):
    source = await _person(db_session, "Dubbel")
    target = await _person(db_session, "Blijft")
    initiatief = Initiatief(naam="Initiatief")
    db_session.add(initiatief)
    await db_session.flush()
    db_session.add_all(
        [
            _grant("opdracht", opdracht.id, "eigenaar", person_id=source.id),
            _grant("opdracht", opdracht.id, "contactpersoon", person_id=target.id),
            _grant("initiatief", initiatief.id, "eigenaar", person_id=source.id),
            _grant("initiatief", initiatief.id, "viewer", person_id=target.id),
            # On a node someone may hold several roles, each of them once.
            _grant("corpus_node", sample_node.id, "adviseur", person_id=source.id),
            _grant("corpus_node", sample_node.id, "betrokken", person_id=source.id),
            _grant("corpus_node", sample_node.id, "betrokken", person_id=target.id),
        ]
    )
    await db_session.flush()

    resp = await client.post(
        "/api/people/merge",
        json={"source_ids": [str(source.id)], "target_id": str(target.id)},
    )
    assert resp.status_code == 200, resp.text
    assert await _rollen(db_session, opdracht.id) == ["contactpersoon", "eigenaar"]
    assert await _rollen(db_session, initiatief.id) == ["eigenaar"]
    assert await _rollen(db_session, sample_node.id) == ["adviseur", "betrokken"]


@pytest.mark.parametrize("holder", ["members", "eenheden"])
async def test_opdracht_second_rol_never_disappears_unnoticed(
    client, db_session, opdracht, sample_person, sample_organisatie, holder
):
    """Someone with two roles, from older data or a merge, keeps the other one."""
    if holder == "members":
        who = {"person_id": sample_person.id}
    else:
        who = {"organisatie_eenheid_id": sample_organisatie.id}
    for rol in ("betrokken", "eigenaar"):
        db_session.add(_grant("opdracht", opdracht.id, rol, **who))
    await db_session.flush()
    url = f"/api/opdrachten/{opdracht.id}/{holder}/{next(iter(who.values()))}"
    betrokken = {"current_rol": "betrokken"}

    # Without saying which rol is meant, nothing changes.
    assert (await client.put(url, json={"rol": "contactpersoon"})).status_code == 409
    assert (await client.delete(url)).status_code == 409
    # Neither do two roles collapse into one.
    twice = await client.put(url, json={"rol": "eigenaar"}, params=betrokken)
    assert twice.status_code == 409
    assert await _rollen(db_session, opdracht.id) == ["betrokken", "eigenaar"]

    changed = await client.put(url, json={"rol": "contactpersoon"}, params=betrokken)
    assert changed.status_code == 200
    assert changed.json()["rol"] == "contactpersoon"
    assert await _rollen(db_session, opdracht.id) == ["contactpersoon", "eigenaar"]

    # The last eigenaar stays, the other rol can go.
    assert (
        await client.delete(url, params={"current_rol": "eigenaar"})
    ).status_code == 409
    assert (await client.delete(url, params=betrokken)).status_code == 404
    assert (
        await client.delete(url, params={"current_rol": "contactpersoon"})
    ).status_code == 204
    assert await _rollen(db_session, opdracht.id) == ["eigenaar"]


async def test_generic_route_can_change_one_of_two_roles(
    client, db_session, opdracht, sample_person
):
    """`/resource-permissions` follows the same rule as the opdracht routes."""
    rows = [
        _grant("opdracht", opdracht.id, rol, person_id=sample_person.id)
        for rol in ("eigenaar", "betrokken")
    ]
    db_session.add_all(rows)
    await db_session.flush()
    url = f"/api/resource-permissions/{rows[1].id}"
    assert (await client.put(url, json={"rol": "eigenaar"})).status_code == 409
    assert (await client.put(url, json={"rol": "contactpersoon"})).status_code == 200
    assert await _rollen(db_session, opdracht.id) == ["contactpersoon", "eigenaar"]
