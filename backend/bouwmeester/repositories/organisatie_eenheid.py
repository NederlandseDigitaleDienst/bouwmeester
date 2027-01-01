"""Repository for OrganisatieEenheid CRUD and tree queries.

Name, place, type and end change through ``eenheid_changes``, which keeps the
history. Manager is resolved from person_role (role_id='unit_manager').
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import joinedload, selectinload

from bouwmeester.core.query_utils import escape_like
from bouwmeester.models.org_naam import OrganisatieEenheidNaam
from bouwmeester.models.organisatie_eenheid import (
    GEEN_WERKGEVER_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.repositories.base import BaseRepository
from bouwmeester.repositories.eenheid_changes import CHANGEABLE, change_eenheid
from bouwmeester.schema.organisatie_eenheid import (
    OrganisatieEenheidCreate,
    OrganisatieEenheidUpdate,
)
from bouwmeester.schema.person import Werkgever
from bouwmeester.services.werkgever import in_dienst_bij


@dataclass(frozen=True)
class PlaatsingInfo:
    """What a list of people says about someone in this eenheid."""

    functietitel: str | None
    dienstverband: str
    in_dienst_bij: Werkgever | None


class OrganisatieEenheidRepository(BaseRepository[OrganisatieEenheid]):
    model = OrganisatieEenheid

    # ------------------------------------------------------------------
    # Create / Update
    # ------------------------------------------------------------------

    async def create(self, data: OrganisatieEenheidCreate) -> OrganisatieEenheid:
        effective = data.geldig_van or date.today()
        eenheid = OrganisatieEenheid(
            naam=data.naam,
            type=data.type,
            parent_id=data.parent_id,
            beschrijving=data.beschrijving,
            afkorting=data.afkorting,
            website=data.website,
            kvk_nummer=data.kvk_nummer,
            geldig_van=effective,
        )
        self.session.add(eenheid)
        await self.session.flush()

        if data.manager_id is not None:
            self.session.add(
                PersonRole(
                    person_id=data.manager_id,
                    role_id="unit_manager",
                    organisatie_eenheid_id=eenheid.id,
                    start_datum=effective,
                )
            )

        await self.session.flush()
        await self.session.refresh(eenheid)
        return eenheid

    async def update(
        self,
        id: UUID,
        data: OrganisatieEenheidUpdate,
    ) -> OrganisatieEenheid | None:
        eenheid = await self.session.get(OrganisatieEenheid, id)
        if eenheid is None:
            return None

        changes = data.model_dump(exclude_unset=True)
        effective = changes.pop("wijzig_datum", None) or date.today()

        await change_eenheid(
            self.session,
            eenheid,
            {key: changes[key] for key in CHANGEABLE if key in changes},
            on=effective,
        )
        if changes.get("geldig_tot") is not None:
            await self._end_unit_manager_roles(eenheid.id, changes["geldig_tot"])

        for person_id in changes.get("remove_manager_ids") or []:
            await self._end_unit_manager_roles(
                eenheid.id, effective - timedelta(days=1), person_id
            )
        for person_id in changes.get("add_manager_ids") or []:
            await self._add_unit_manager_role(eenheid.id, person_id, effective)

        # Simple field updates
        for key in ("beschrijving", "website", "kvk_nummer"):
            if key in changes:
                setattr(eenheid, key, changes[key])

        await self.session.flush()
        await self.session.refresh(eenheid)
        return eenheid

    # ------------------------------------------------------------------
    # Manager queries (from person_role)
    # ------------------------------------------------------------------

    async def _manager_ids(self, eenheid_ids: list[UUID]) -> dict[UUID, list[UUID]]:
        """Who manage each eenheid today, as {eenheid: persons}, longest first."""
        if not eenheid_ids:
            return {}
        rows = await self.session.execute(
            select(PersonRole.organisatie_eenheid_id, PersonRole.person_id)
            .where(
                PersonRole.organisatie_eenheid_id.in_(eenheid_ids),
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(date.today()),
            )
            .order_by(PersonRole.start_datum, PersonRole.created_at, PersonRole.id)
        )
        managers: dict[UUID, list[UUID]] = {}
        for eenheid_id, person_id in rows:
            # The same role given twice is one manager.
            if person_id not in managers.setdefault(eenheid_id, []):
                managers[eenheid_id].append(person_id)
        return managers

    async def get_unit_managers_batch(
        self, eenheid_ids: list[UUID]
    ) -> dict[UUID, list[Person]]:
        """The managers of each of these eenheden."""
        managers = await self._manager_ids(eenheid_ids)
        if not managers:
            return {}
        wanted = {person_id for ids in managers.values() for person_id in ids}
        persons = {
            p.id: p
            for p in await self.session.scalars(
                select(Person).where(Person.id.in_(wanted))
            )
        }
        return {
            eenheid_id: [persons[pid] for pid in ids if pid in persons]
            for eenheid_id, ids in managers.items()
        }

    async def get_unit_managers(self, eenheid_id: UUID) -> list[Person]:
        return (await self.get_unit_managers_batch([eenheid_id])).get(eenheid_id, [])

    async def get_current_manager_ids(self, eenheid_id: UUID) -> list[UUID]:
        return (await self._manager_ids([eenheid_id])).get(eenheid_id, [])

    # ------------------------------------------------------------------
    # Queries
    # ------------------------------------------------------------------

    async def get(self, id: UUID) -> OrganisatieEenheid | None:
        return await self.get_by_id(id)

    async def get_all(
        self,
        skip: int = 0,
        limit: int = 500,
        *,
        active_only: bool = True,
    ) -> list[OrganisatieEenheid]:
        stmt = select(OrganisatieEenheid).offset(skip).limit(limit)
        if active_only:
            stmt = stmt.where(OrganisatieEenheid.geldig_tot.is_(None))
        stmt = stmt.order_by(OrganisatieEenheid.naam)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_by_parent(
        self,
        parent_id: UUID | None,
    ) -> list[OrganisatieEenheid]:
        """Direct sub-eenheden that still exist, or the roots for ``None``."""
        stmt = (
            select(OrganisatieEenheid)
            .where(
                OrganisatieEenheid.parent_id == parent_id,
                OrganisatieEenheid.geldig_tot.is_(None),
            )
            .order_by(OrganisatieEenheid.naam)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def has_children(self, id: UUID) -> bool:
        """Also counts a dissolved one: it still points here, so this stays."""
        stmt = (
            select(func.count())
            .select_from(OrganisatieEenheid)
            .where(OrganisatieEenheid.parent_id == id)
        )
        result = await self.session.execute(stmt)
        return result.scalar_one() > 0

    async def has_personen(self, id: UUID) -> bool:
        stmt = (
            select(func.count())
            .select_from(PersonOrganisatieEenheid)
            .where(
                PersonOrganisatieEenheid.organisatie_eenheid_id == id,
                PersonOrganisatieEenheid.not_ended_on(date.today()),
            )
        )
        result = await self.session.execute(stmt)
        return result.scalar_one() > 0

    async def get_personen(self, id: UUID) -> list[Person]:
        # Someone can have several active placements in one eenheid, one per
        # bron: a semi-join returns that person once.
        geplaatst = select(PersonOrganisatieEenheid.person_id).where(
            PersonOrganisatieEenheid.organisatie_eenheid_id == id,
            PersonOrganisatieEenheid.listed_on(date.today()),
        )
        stmt = select(Person).where(Person.id.in_(geplaatst)).order_by(Person.naam)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_plaatsingen(
        self, unit_ids: list[UUID]
    ) -> dict[tuple[UUID, UUID], PlaatsingInfo]:
        """What people do in an eenheid and who employs them, per (person, eenheid).

        Only a public source fills in the functietitel; with two, the latest one
        counts. For the dienstverband the placement made by hand goes first: a
        source does not know it and always says "extern".
        """
        placement = PersonOrganisatieEenheid
        rows = (
            await self.session.scalars(
                select(placement)
                .where(
                    placement.organisatie_eenheid_id.in_(unit_ids),
                    placement.listed_on(date.today()),
                )
                .order_by(placement.bron == "handmatig", placement.start_datum)
            )
        ).all()
        werkgevers = await in_dienst_bij(self.session, rows)
        found: dict[tuple[UUID, UUID], PlaatsingInfo] = {}
        for p in rows:
            key = (p.person_id, p.organisatie_eenheid_id)
            vorige = found.get(key)
            found[key] = PlaatsingInfo(
                functietitel=p.functietitel
                or (vorige.functietitel if vorige else None),
                dienstverband=p.dienstverband,
                in_dienst_bij=werkgevers[p.id],
            )
        return found

    async def get_elders(self, id: UUID) -> list[PersonOrganisatieEenheid]:
        """Placements elsewhere of people this eenheid, or one below it, employs."""
        placement = PersonOrganisatieEenheid
        eigen = await self.get_descendant_ids(id)
        rows = await self.session.scalars(
            select(placement)
            .join(Person, placement.person_id == Person.id)
            .options(
                selectinload(placement.person),
                selectinload(placement.organisatie_eenheid),
            )
            .where(
                placement.werkgever_eenheid_id.in_(eigen),
                placement.organisatie_eenheid_id.not_in(eigen),
                placement.listed_on(date.today()),
                Person.is_agent.is_(False),
            )
            .order_by(Person.naam)
        )
        return list(rows.all())

    async def is_werkgever(self, id: UUID) -> bool:
        """Whether a placement still says someone is employed here."""
        return (
            await self.session.scalar(
                select(PersonOrganisatieEenheid.id)
                .where(
                    PersonOrganisatieEenheid.werkgever_eenheid_id == id,
                    PersonOrganisatieEenheid.not_ended_on(date.today()),
                )
                .limit(1)
            )
            is not None
        )

    async def person_ids_batch(self, ids: list[UUID]) -> dict[UUID, set[UUID]]:
        """The people, not the agents, in each of these org units."""
        if not ids:
            return {}
        stmt = (
            select(
                PersonOrganisatieEenheid.organisatie_eenheid_id,
                PersonOrganisatieEenheid.person_id,
            )
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(
                PersonOrganisatieEenheid.organisatie_eenheid_id.in_(ids),
                PersonOrganisatieEenheid.listed_on(date.today()),
                Person.is_agent.is_(False),
            )
        )
        people: dict[UUID, set[UUID]] = defaultdict(set)
        for eenheid_id, person_id in (await self.session.execute(stmt)).all():
            people[eenheid_id].add(person_id)
        return dict(people)

    async def employed_batch(self) -> list[tuple[UUID, UUID, UUID]]:
        """Person, employer and eenheid of every placement that names an employer."""
        placement = PersonOrganisatieEenheid
        rows = await self.session.execute(
            select(
                placement.person_id,
                placement.werkgever_eenheid_id,
                placement.organisatie_eenheid_id,
            )
            .join(Person, Person.id == placement.person_id)
            .where(
                placement.werkgever_eenheid_id.is_not(None),
                placement.listed_on(date.today()),
                Person.is_agent.is_(False),
            )
        )
        return [(person, employer, unit) for person, employer, unit in rows]

    async def count_personen_batch(self, ids: list[UUID]) -> dict[UUID, int]:
        """Count the people, not the agents, in each of these org units."""
        people = await self.person_ids_batch(ids)
        return {eenheid_id: len(persons) for eenheid_id, persons in people.items()}

    async def get_descendant_ids(self, root_id: UUID) -> list[UUID]:
        from bouwmeester.repositories.org_tree import get_descendant_ids

        return await get_descendant_ids(self.session, root_id)

    async def count_children_batch(
        self,
        ids: list[UUID],
    ) -> dict[UUID, int]:
        """Tel directe children per eenheid in één query."""
        if not ids:
            return {}
        stmt = (
            select(
                OrganisatieEenheid.parent_id,
                func.count().label("cnt"),
            )
            .where(
                OrganisatieEenheid.parent_id.in_(ids),
                OrganisatieEenheid.geldig_tot.is_(None),
            )
            .group_by(OrganisatieEenheid.parent_id)
        )
        result = await self.session.execute(stmt)
        return {row[0]: row[1] for row in result.all()}

    async def get_units_by_ids(
        self,
        unit_ids: list[UUID],
    ) -> list[OrganisatieEenheid]:
        if not unit_ids:
            return []
        stmt = (
            select(OrganisatieEenheid)
            .where(OrganisatieEenheid.id.in_(unit_ids))
            .order_by(OrganisatieEenheid.naam)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def search(
        self,
        query: str,
        limit: int = 10,
        *,
        alleen_werkgevers: bool = False,
    ) -> list[OrganisatieEenheid]:
        """Search active units on afkorting OR naam (current + historical).

        Ranking: exacte afkorting-match eerst (CJIB -> CJIB voor 'cjib'),
        dan startswith op afkorting/naam, dan substring-match. Zo komt
        TOOI-data met 374 afkortingen daadwerkelijk omhoog bij een typist
        die 'CJIB' of 'RDW' intikt.
        """
        q = query.strip()
        if not q:
            return []
        q_lower = q.lower()
        escaped = escape_like(q)
        like_pat = f"%{escaped}%"
        starts_pat = f"{escaped}%"

        rang = case(
            (func.lower(OrganisatieEenheid.afkorting) == q_lower, 0),
            (func.lower(OrganisatieEenheid.afkorting).like(starts_pat.lower()), 1),
            (func.lower(OrganisatieEenheid.naam).like(starts_pat.lower()), 2),
            else_=3,
        )
        # Match-IDs uit drie bronnen: huidige naam, naam-historie, afkorting.
        match_via_historie = select(OrganisatieEenheidNaam.eenheid_id).where(
            OrganisatieEenheidNaam.naam.ilike(like_pat)
        )
        stmt = (
            select(OrganisatieEenheid)
            .where(
                or_(
                    OrganisatieEenheid.naam.ilike(like_pat),
                    OrganisatieEenheid.afkorting.ilike(like_pat),
                    OrganisatieEenheid.id.in_(match_via_historie.scalar_subquery()),
                ),
                OrganisatieEenheid.geldig_tot.is_(None),
            )
            .order_by(rang, OrganisatieEenheid.naam)
            .limit(limit)
        )
        if alleen_werkgevers:
            stmt = stmt.where(OrganisatieEenheid.type.not_in(GEEN_WERKGEVER_TYPES))
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_by_manager(
        self,
        person_id: UUID,
    ) -> list[OrganisatieEenheid]:
        """Get all active eenheden where this person has a unit_manager role."""
        today = date.today()
        stmt = (
            select(OrganisatieEenheid)
            .join(
                PersonRole,
                PersonRole.organisatie_eenheid_id == OrganisatieEenheid.id,
            )
            .where(
                PersonRole.person_id == person_id,
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(today),
            )
            .order_by(OrganisatieEenheid.naam)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_personen_for_units(
        self,
        unit_ids: list[UUID],
    ) -> list[tuple[Person, UUID]]:
        if not unit_ids:
            return []
        # One pair per person and eenheid, also with a placement per bron.
        geplaatst = (
            select(
                PersonOrganisatieEenheid.person_id,
                PersonOrganisatieEenheid.organisatie_eenheid_id,
            )
            .where(
                PersonOrganisatieEenheid.organisatie_eenheid_id.in_(unit_ids),
                PersonOrganisatieEenheid.listed_on(date.today()),
            )
            .distinct()
            .subquery()
        )
        stmt = (
            select(Person, geplaatst.c.organisatie_eenheid_id)
            .join(geplaatst, geplaatst.c.person_id == Person.id)
            .order_by(Person.naam)
        )
        result = await self.session.execute(stmt)
        return [(row[0], row[1]) for row in result.all()]

    # ------------------------------------------------------------------
    # History queries
    # ------------------------------------------------------------------

    async def get_manager_history(
        self,
        eenheid_id: UUID,
    ) -> list[PersonRole]:
        """Get temporal history of manager changes from person_role."""
        stmt = (
            select(PersonRole)
            .options(joinedload(PersonRole.person))
            .where(
                PersonRole.organisatie_eenheid_id == eenheid_id,
                PersonRole.role_id == "unit_manager",
            )
            .order_by(
                PersonRole.start_datum.desc(),
                PersonRole.eind_datum.asc().nulls_first(),
            )
        )
        result = await self.session.execute(stmt)
        return list(result.unique().scalars().all())

    # ------------------------------------------------------------------
    # Private temporal helpers
    # ------------------------------------------------------------------

    async def _add_unit_manager_role(
        self, eenheid_id: UUID, person_id: UUID, effective: date
    ) -> None:
        """Make someone a manager from *effective* on, beside who already is."""
        running = await self.session.scalar(
            select(PersonRole.id)
            .where(
                PersonRole.organisatie_eenheid_id == eenheid_id,
                PersonRole.person_id == person_id,
                PersonRole.role_id == "unit_manager",
                PersonRole.start_datum <= effective,
                PersonRole.eind_datum.is_(None),
            )
            .limit(1)
        )
        if running is not None:
            return
        # One that ends later, or was planned for later, goes over in this one.
        await self._end_unit_manager_roles(
            eenheid_id, effective - timedelta(days=1), person_id
        )
        await self.session.flush()
        self.session.add(
            PersonRole(
                person_id=person_id,
                role_id="unit_manager",
                organisatie_eenheid_id=eenheid_id,
                start_datum=effective,
            )
        )

    async def _end_unit_manager_roles(
        self, eenheid_id: UUID, last_day: date, person_id: UUID | None = None
    ) -> None:
        """End every unit_manager role that would count after *last_day*.

        The end date is the last day that counts, so who stops today gets
        yesterday: otherwise they would keep their rights until midnight.
        """
        stmt = select(PersonRole).where(
            PersonRole.organisatie_eenheid_id == eenheid_id,
            PersonRole.role_id == "unit_manager",
            or_(PersonRole.eind_datum.is_(None), PersonRole.eind_datum > last_day),
        )
        if person_id is not None:
            stmt = stmt.where(PersonRole.person_id == person_id)
        for role in (await self.session.scalars(stmt)).all():
            if role.start_datum > max(last_day, date.today()):
                # Planned and called off: they never managed this eenheid.
                await self.session.delete(role)
            else:
                role.eind_datum = last_day
