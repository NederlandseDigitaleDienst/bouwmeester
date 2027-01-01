"""Repository for OrganisatieEenheid CRUD and tree queries.

Overrides BaseRepository.create() and update() to manage temporal records
(naam, parent) alongside dual-written legacy columns. Manager is resolved
from person_role (role_id='unit_manager').
"""

from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import joinedload, selectinload

from bouwmeester.core.query_utils import escape_like
from bouwmeester.models.org_naam import OrganisatieEenheidNaam
from bouwmeester.models.org_parent import OrganisatieEenheidParent
from bouwmeester.models.organisatie_eenheid import (
    GEEN_WERKGEVER_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.repositories.base import BaseRepository
from bouwmeester.repositories.temporal import (
    close_active_records,
    rotate_temporal_record,
)
from bouwmeester.schema.organisatie_eenheid import (
    OrganisatieEenheidCreate,
    OrganisatieEenheidUpdate,
)
from bouwmeester.services.werkgever import korte_naam


@dataclass(frozen=True)
class PlaatsingInfo:
    """What a list of people says about someone in this eenheid."""

    functietitel: str | None
    dienstverband: str
    werkgever_naam: str | None


class OrganisatieEenheidRepository(BaseRepository[OrganisatieEenheid]):
    model = OrganisatieEenheid

    # ------------------------------------------------------------------
    # Create / Update (temporal-aware overrides)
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

        # Temporal name record (always)
        self.session.add(
            OrganisatieEenheidNaam(
                eenheid_id=eenheid.id,
                naam=data.naam,
                geldig_van=effective,
            )
        )
        if data.parent_id is not None:
            self.session.add(
                OrganisatieEenheidParent(
                    eenheid_id=eenheid.id,
                    parent_id=data.parent_id,
                    geldig_van=effective,
                )
            )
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

        # Dissolution: close all active temporal records
        if "geldig_tot" in changes:
            end = changes["geldig_tot"]
            eenheid.geldig_tot = end
            await self._close_all_active(eenheid.id, end)

        # Name change
        if "naam" in changes and changes["naam"] != eenheid.naam:
            await self._rotate_naam(eenheid, changes["naam"], effective)
            eenheid.naam = changes["naam"]

        # Parent change
        if "parent_id" in changes and changes["parent_id"] != eenheid.parent_id:
            await self._rotate_parent(
                eenheid,
                changes["parent_id"],
                effective,
            )
            eenheid.parent_id = changes["parent_id"]

        # Manager change
        if "manager_id" in changes:
            current_manager_id = await self.get_current_manager_id(eenheid.id)
            if changes["manager_id"] != current_manager_id:
                await self._rotate_unit_manager_role(
                    eenheid.id,
                    changes["manager_id"],
                    effective,
                )

        # Simple field updates
        for key in ("type", "beschrijving", "afkorting", "website", "kvk_nummer"):
            if key in changes:
                setattr(eenheid, key, changes[key])

        await self.session.flush()
        await self.session.refresh(eenheid)
        return eenheid

    # ------------------------------------------------------------------
    # Manager queries (from person_role)
    # ------------------------------------------------------------------

    async def get_unit_manager(self, eenheid_id: UUID) -> Person | None:
        """Get the active unit_manager for an eenheid from person_role."""
        today = date.today()
        stmt = (
            select(Person)
            .join(PersonRole, PersonRole.person_id == Person.id)
            .where(
                PersonRole.organisatie_eenheid_id == eenheid_id,
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(today),
            )
            .order_by(PersonRole.start_datum.desc())
            .limit(1)
        )
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_unit_managers_batch(
        self, eenheid_ids: list[UUID]
    ) -> dict[UUID, Person]:
        """Get active unit_managers for multiple eenheden from person_role."""
        if not eenheid_ids:
            return {}
        today = date.today()
        stmt = (
            select(PersonRole.organisatie_eenheid_id, Person)
            .join(Person, PersonRole.person_id == Person.id)
            .where(
                PersonRole.organisatie_eenheid_id.in_(eenheid_ids),
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(today),
            )
            # Oldest first, so with two active managers the most recent one
            # ends up in the dict: the same one get_current_manager_id returns.
            .order_by(PersonRole.start_datum.asc())
        )
        result = await self.session.execute(stmt)
        return {row[0]: row[1] for row in result.all()}

    async def get_current_manager_id(self, eenheid_id: UUID) -> UUID | None:
        """Get current manager's person_id from person_role."""
        today = date.today()
        stmt = select(PersonRole.person_id).where(
            PersonRole.organisatie_eenheid_id == eenheid_id,
            PersonRole.role_id == "unit_manager",
            PersonRole.active_on(today),
        )
        # Two active managers can exist (a role assigned next to one set via
        # the eenheid); report the most recent instead of failing.
        stmt = stmt.order_by(PersonRole.start_datum.desc()).limit(1)
        result = await self.session.execute(stmt)
        return result.scalars().first()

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
        rows = await self.session.scalars(
            select(placement)
            .options(selectinload(placement.werkgever))
            .where(
                placement.organisatie_eenheid_id.in_(unit_ids),
                placement.listed_on(date.today()),
            )
            .order_by(placement.bron == "handmatig", placement.start_datum)
        )
        found: dict[tuple[UUID, UUID], PlaatsingInfo] = {}
        for p in rows:
            key = (p.person_id, p.organisatie_eenheid_id)
            vorige = found.get(key)
            found[key] = PlaatsingInfo(
                functietitel=p.functietitel
                or (vorige.functietitel if vorige else None),
                dienstverband=p.dienstverband,
                werkgever_naam=korte_naam(p.werkgever),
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

    async def count_personen(self, id: UUID) -> int:
        stmt = (
            select(func.count(PersonOrganisatieEenheid.person_id.distinct()))
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(
                PersonOrganisatieEenheid.organisatie_eenheid_id == id,
                PersonOrganisatieEenheid.listed_on(date.today()),
                Person.is_agent.is_(False),
            )
        )
        result = await self.session.execute(stmt)
        return result.scalar_one()

    async def count_personen_batch(
        self,
        ids: list[UUID],
    ) -> dict[UUID, int]:
        """Count the people, not the agents, in multiple org units in a single query."""
        if not ids:
            return {}
        stmt = (
            select(
                PersonOrganisatieEenheid.organisatie_eenheid_id,
                func.count(PersonOrganisatieEenheid.person_id.distinct()).label("cnt"),
            )
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(
                PersonOrganisatieEenheid.organisatie_eenheid_id.in_(ids),
                PersonOrganisatieEenheid.listed_on(date.today()),
                Person.is_agent.is_(False),
            )
            .group_by(PersonOrganisatieEenheid.organisatie_eenheid_id)
        )
        result = await self.session.execute(stmt)
        return {row[0]: row[1] for row in result.all()}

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
        # Naam-historie is alleen gevuld bij handmatige rotaties; TOOI-rijen
        # hebben hun naam alleen op de hoofdtabel.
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

    async def get_naam_history(
        self,
        eenheid_id: UUID,
    ) -> list[OrganisatieEenheidNaam]:
        stmt = (
            select(OrganisatieEenheidNaam)
            .where(OrganisatieEenheidNaam.eenheid_id == eenheid_id)
            .order_by(
                OrganisatieEenheidNaam.geldig_van.desc(),
                OrganisatieEenheidNaam.geldig_tot.asc().nulls_first(),
            )
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_parent_history(
        self,
        eenheid_id: UUID,
    ) -> list[OrganisatieEenheidParent]:
        stmt = (
            select(OrganisatieEenheidParent)
            .where(OrganisatieEenheidParent.eenheid_id == eenheid_id)
            .order_by(
                OrganisatieEenheidParent.geldig_van.desc(),
                OrganisatieEenheidParent.geldig_tot.asc().nulls_first(),
            )
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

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

    async def _record_first(
        self,
        model: type[OrganisatieEenheidNaam] | type[OrganisatieEenheidParent],
        eenheid: OrganisatieEenheid,
        effective: date,
        **value: str | UUID,
    ) -> None:
        """Write down the current value of an eenheid that has no history yet.

        The syncs fill only the eenheid itself, so without this the old name or
        place would be gone after the first change.
        """
        known = await self.session.scalar(
            select(model.id).where(model.eenheid_id == eenheid.id).limit(1)
        )
        if known is None:
            self.session.add(
                model(
                    eenheid_id=eenheid.id,
                    geldig_van=min(eenheid.geldig_van, effective),
                    **value,
                )
            )
            await self.session.flush()

    async def _rotate_naam(
        self,
        eenheid: OrganisatieEenheid,
        new_naam: str,
        effective: date,
    ) -> None:
        eenheid_id = eenheid.id
        await self._record_first(
            OrganisatieEenheidNaam, eenheid, effective, naam=eenheid.naam
        )
        await rotate_temporal_record(
            self.session,
            OrganisatieEenheidNaam,
            OrganisatieEenheidNaam.eenheid_id,
            eenheid_id,
            effective,
            OrganisatieEenheidNaam(
                eenheid_id=eenheid_id, naam=new_naam, geldig_van=effective
            ),
        )

    async def _rotate_parent(
        self,
        eenheid: OrganisatieEenheid,
        new_parent_id: UUID | None,
        effective: date,
    ) -> None:
        eenheid_id = eenheid.id
        if eenheid.parent_id is not None:
            await self._record_first(
                OrganisatieEenheidParent,
                eenheid,
                effective,
                parent_id=eenheid.parent_id,
            )
        new_record = (
            OrganisatieEenheidParent(
                eenheid_id=eenheid_id, parent_id=new_parent_id, geldig_van=effective
            )
            if new_parent_id is not None
            else None
        )
        await rotate_temporal_record(
            self.session,
            OrganisatieEenheidParent,
            OrganisatieEenheidParent.eenheid_id,
            eenheid_id,
            effective,
            new_record,
        )

    async def _rotate_unit_manager_role(
        self,
        eenheid_id: UUID,
        new_manager_id: UUID | None,
        effective: date,
    ) -> None:
        """End the current unit_manager roles of this eenheid, create a new one."""
        # Until the day before: the end date is the last day that counts, so
        # someone replaced today would keep their rights until midnight.
        await self._end_unit_manager_roles(eenheid_id, effective - timedelta(days=1))
        if new_manager_id is None:
            return

        await self.session.flush()
        self.session.add(
            PersonRole(
                person_id=new_manager_id,
                role_id="unit_manager",
                organisatie_eenheid_id=eenheid_id,
                start_datum=effective,
            )
        )

    async def _end_unit_manager_roles(self, eenheid_id: UUID, last_day: date) -> None:
        """End every unit_manager role that would count after *last_day*."""
        result = await self.session.execute(
            select(PersonRole).where(
                PersonRole.organisatie_eenheid_id == eenheid_id,
                PersonRole.role_id == "unit_manager",
                or_(PersonRole.eind_datum.is_(None), PersonRole.eind_datum > last_day),
            )
        )
        for role in result.scalars().all():
            if role.start_datum > max(last_day, date.today()):
                # Planned and called off: they never managed this eenheid.
                await self.session.delete(role)
            else:
                role.eind_datum = last_day

    async def _close_all_active(
        self,
        eenheid_id: UUID,
        end_date: date,
    ) -> None:
        """Close all active temporal records for a dissolved unit."""
        await close_active_records(
            self.session,
            [
                (OrganisatieEenheidNaam, OrganisatieEenheidNaam.eenheid_id),
                (OrganisatieEenheidParent, OrganisatieEenheidParent.eenheid_id),
            ],
            eenheid_id,
            end_date,
        )
        await self._end_unit_manager_roles(eenheid_id, end_date)
