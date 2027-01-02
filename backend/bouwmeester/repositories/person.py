"""Repository for Person CRUD."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.query_utils import escape_like
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.repositories.base import BaseRepository


async def mirror_default_email(session: AsyncSession, person_id: UUID) -> None:
    """Make ``Person.email`` follow the default address in ``person_email``.

    That table decides; the column is older and still read in lists and by
    ``has_address``. Call this after every change of someone's addresses, or an
    address that was taken away stays on their card.
    """
    default = await session.scalar(
        select(PersonEmail.email)
        .where(PersonEmail.person_id == person_id, PersonEmail.is_default.is_(True))
        .limit(1)
    )
    person = await session.get(Person, person_id)
    if person is not None and person.email != default:
        person.email = default
        await session.flush()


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
