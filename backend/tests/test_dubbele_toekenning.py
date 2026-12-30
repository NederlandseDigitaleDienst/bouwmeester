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
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.resource_permission import ResourcePermission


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
