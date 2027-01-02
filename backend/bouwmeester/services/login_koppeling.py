"""Giving someone with a new login their existing profile back.

A profile hangs on the identity of the login (``Person.oidc_subject``), not on
an address. Who gets a new login, for instance at another ministry, would start
with an empty profile. They say so in their access request; a super admin sees
which profile it may be and decides. An address is only a hint here: it never
gives access to a profile by itself, and the person who asks never hears
whether there is a profile with that address.
"""

from __future__ import annotations

from datetime import date

from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.query_utils import find_person_by_email, normalize_email
from bouwmeester.models.access_request import AccessRequest
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.repositories.person import mirror_default_email


async def person_of_login(db: AsyncSession, req: AccessRequest) -> Person | None:
    """Who already has this login: only the address is new then."""
    if not req.oidc_subject:
        return None
    return await db.scalar(
        select(Person).where(Person.oidc_subject == req.oidc_subject)
    )


async def possible_profiles(db: AsyncSession, req: AccessRequest) -> list[Person]:
    """Profiles this request may be about; nothing when the login has one."""
    if await person_of_login(db, req) is not None:
        return []
    new = normalize_email(req.email)

    def holds(email: str):
        return or_(
            func.lower(Person.oidc_email) == email,
            Person.id.in_(
                select(PersonEmail.person_id).where(
                    func.lower(PersonEmail.email) == email
                )
            ),
        )

    # A profile with the new address and no login is linked by the login itself.
    about = holds(new) & Person.oidc_subject.is_not(None)
    if req.oude_email:
        about = or_(about, holds(normalize_email(req.oude_email)))
    return list(
        await db.scalars(
            select(Person)
            .where(about, Person.is_active, Person.is_agent.is_(False))
            .order_by(Person.naam, Person.id)
        )
    )


async def eenheid_namen(db: AsyncSession, person: Person) -> list[str]:
    """Where someone works now, so that the admin recognises them."""
    poe = PersonOrganisatieEenheid
    return list(
        await db.scalars(
            select(OrganisatieEenheid.naam)
            .join(poe, poe.organisatie_eenheid_id == OrganisatieEenheid.id)
            .where(
                poe.person_id == person.id,
                or_(poe.eind_datum.is_(None), poe.eind_datum >= date.today()),
            )
            .order_by(OrganisatieEenheid.naam)
        )
    )


async def link_login(
    db: AsyncSession, req: AccessRequest, person_id, admin: Person | None
) -> Person:
    """Hang the login of this request on an existing profile.

    The old login stops: its identity is replaced, and the address it used goes
    off the whitelist. The caller checks that *admin* is a super admin.
    """
    if not req.oidc_subject:
        raise HTTPException(
            409,
            "Bij dit verzoek is de login niet vastgelegd. Wijs het af en laat de "
            "aanvrager opnieuw inloggen en toegang vragen.",
        )
    if admin is not None and admin.id == person_id:
        raise HTTPException(
            403, "Je kunt je eigen profiel niet aan een andere login koppelen"
        )
    if await person_of_login(db, req) is not None:
        raise HTTPException(
            409,
            "Deze login heeft al een profiel. Voeg het oude profiel daarin samen.",
        )
    if person_id not in {p.id for p in await possible_profiles(db, req)}:
        raise HTTPException(
            409, "Dit profiel hoort niet bij de adressen in het verzoek"
        )

    new = normalize_email(req.email)
    owner = await find_person_by_email(db, new)
    if owner is not None and owner.id != person_id:
        raise HTTPException(
            409,
            f"{new} staat al bij {owner.naam}. Voeg die profielen eerst samen.",
        )
    person = await db.scalar(
        select(Person)
        .where(Person.id == person_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    old = normalize_email(person.oidc_email or "")
    person.oidc_subject = req.oidc_subject
    person.oidc_email = new
    if old and old != new:
        await db.execute(
            delete(WhitelistEmail).where(func.lower(WhitelistEmail.email) == old)
        )

    await db.execute(
        update(PersonEmail)
        .where(PersonEmail.person_id == person_id)
        .values(is_default=False)
    )
    if owner is None:
        db.add(PersonEmail(person_id=person_id, email=new, is_default=True))
    else:
        await db.execute(
            update(PersonEmail)
            .where(func.lower(PersonEmail.email) == new)
            .values(is_default=True)
        )
    req.gekoppeld_person_id = person_id
    await db.flush()
    await mirror_default_email(db, person_id)
    return person
