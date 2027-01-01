"""Finding the person a public source means.

A source only gives a name.  A placement decides what someone may see, so a
name in the news must never land on somebody who can log in: a colleague who
happens to have the same name would get the rights of another.
"""

from __future__ import annotations

from sqlalchemy import case, exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import ColumnElement

from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail


def reachable() -> ColumnElement[bool]:
    """Someone with an address or an account: a user of the app, or nearly."""
    return or_(
        Person.email.is_not(None),
        Person.oidc_subject.is_not(None),
        exists().where(PersonEmail.person_id == Person.id),
    )


async def find_public_person(session: AsyncSession, naam: str) -> Person | None:
    """The person with this name who is only known from public sources.

    A Member of Parliament comes first: most ministers were one.
    """
    return (
        (
            await session.execute(
                select(Person)
                .where(Person.naam == naam, ~Person.is_agent, ~reachable())
                .order_by(
                    case(
                        (Person.tk_persoon_id.is_not(None), 0),
                        (Person.bron != "handmatig", 1),
                        else_=2,
                    ),
                    Person.created_at,
                    Person.id,
                )
                .limit(1)
            )
        )
        .scalars()
        .first()
    )


async def is_known_user(session: AsyncSession, naam: str) -> bool:
    """Is there somebody with this name who can use the app?"""
    return bool(
        await session.scalar(
            select(exists().where(Person.naam == naam, ~Person.is_agent, reachable()))
        )
    )
