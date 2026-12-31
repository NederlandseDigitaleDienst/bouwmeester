"""Repository for personal API keys."""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import Row, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.api_key import hash_api_key
from bouwmeester.core.personal_api_key import VALID_FOR, generate_key
from bouwmeester.models.person import Person
from bouwmeester.models.personal_api_key import PersonalApiKey


class PersonalApiKeyRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_for_person(self, person_id: UUID) -> Sequence[PersonalApiKey]:
        stmt = (
            select(PersonalApiKey)
            .where(PersonalApiKey.person_id == person_id)
            .order_by(PersonalApiKey.created_at.desc())
        )
        return (await self.session.scalars(stmt)).all()

    async def list_all(self) -> Sequence[Row[tuple[PersonalApiKey, str]]]:
        stmt = (
            select(PersonalApiKey, Person.naam)
            .join(Person, Person.id == PersonalApiKey.person_id)
            .order_by(Person.naam, PersonalApiKey.created_at.desc())
        )
        return (await self.session.execute(stmt)).all()

    async def count_working(self, person_id: UUID) -> int:
        stmt = select(func.count(PersonalApiKey.id)).where(
            PersonalApiKey.person_id == person_id,
            PersonalApiKey.expires_at > datetime.now(UTC),
        )
        return (await self.session.execute(stmt)).scalar_one()

    async def create(self, person_id: UUID, naam: str) -> tuple[PersonalApiKey, str]:
        """The row, and the key itself: nobody can get at that again."""
        plaintext = generate_key()
        key = PersonalApiKey(
            person_id=person_id,
            naam=naam,
            key_hash=hash_api_key(plaintext),
            hint=plaintext[-4:],
            expires_at=datetime.now(UTC) + VALID_FOR,
        )
        self.session.add(key)
        await self.session.flush()
        await self.session.refresh(key)
        return key, plaintext

    async def get(self, key_id: UUID) -> PersonalApiKey | None:
        return await self.session.get(PersonalApiKey, key_id)

    async def delete(self, key: PersonalApiKey) -> None:
        await self.session.delete(key)
        await self.session.flush()
