"""Repository for Person CRUD."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from bouwmeester.core.query_utils import escape_like
from bouwmeester.models.person import Person
from bouwmeester.repositories.base import BaseRepository


class PersonRepository(BaseRepository[Person]):
    model = Person

    def _eager_options(self):
        return [selectinload(Person.emails), selectinload(Person.phones)]

    async def get(self, id: UUID) -> Person | None:
        stmt = select(Person).where(Person.id == id).options(*self._eager_options())
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_all(
        self,
        skip: int = 0,
        limit: int = 100,
    ) -> list[Person]:
        stmt = (
            select(Person)
            .options(*self._eager_options())
            .offset(skip)
            .limit(limit)
            .order_by(Person.naam)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def search(self, query: str, limit: int = 10) -> list[Person]:
        escaped = escape_like(query)
        stmt = (
            select(Person)
            .options(*self._eager_options())
            .where(Person.naam.ilike(f"%{escaped}%"))
            .order_by(Person.naam)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def list_expertise_values(self) -> list[str]:
        stmt = (
            select(Person.expertise)
            .where(Person.expertise.is_not(None))
            .distinct()
            .order_by(Person.expertise)
        )
        result = await self.session.execute(stmt)
        return [v for v in result.scalars().all() if v]
