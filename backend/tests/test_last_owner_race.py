"""Two eigenaren who leave at the same moment do not leave a resource alone."""

import asyncio
import uuid

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from bouwmeester.core.authority import _require_keeps_an_owner
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission


async def test_one_owner_stays(_test_engine):
    # Two real transactions, so not the session that is rolled back after a test.
    sessions = async_sessionmaker(_test_engine, expire_on_commit=False)
    people = [Person(naam="Eigenaar A"), Person(naam="Eigenaar B")]
    initiatief = Initiatief(naam=f"Race {uuid.uuid4().hex}")
    async with sessions() as db:
        db.add_all([*people, initiatief])
        await db.flush()
        grants = [
            ResourcePermission(
                person_id=person.id,
                resource_type="initiatief",
                resource_id=initiatief.id,
                rol="eigenaar",
            )
            for person in people
        ]
        db.add_all(grants)
        await db.commit()

    async def leave(grant_id):
        async with sessions() as db:
            grant = await db.get(ResourcePermission, grant_id)
            await _require_keeps_an_owner(db, grant, None)
            await asyncio.sleep(0.2)
            await db.delete(grant)
            await db.commit()

    mine = ResourcePermission.resource_id == initiatief.id
    try:
        outcomes = await asyncio.gather(
            *(leave(g.id) for g in grants), return_exceptions=True
        )
        assert sorted(type(o) for o in outcomes if o is not None) == [HTTPException]
        async with sessions() as db:
            left = await db.scalar(
                select(func.count()).select_from(ResourcePermission).where(mine)
            )
        assert left == 1
    finally:
        async with sessions() as db:
            await db.execute(delete(ResourcePermission).where(mine))
            await db.execute(delete(Initiatief).where(Initiatief.id == initiatief.id))
            await db.execute(
                delete(Person).where(Person.id.in_([p.id for p in people]))
            )
            await db.commit()
