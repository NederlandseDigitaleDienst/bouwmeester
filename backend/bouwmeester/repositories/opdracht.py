"""Repository for Opdracht CRUD and filtering."""

from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.orm import aliased, selectinload

from bouwmeester.core.org_context import OrgContext, apply_org_filter
from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.activity import Activity
from bouwmeester.models.fcc_sync_log import FccSyncLog
from bouwmeester.models.opdracht import Opdracht, OpdrachtNode
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.repositories.base import BaseRepository
from bouwmeester.schema.opdracht import (
    OpdrachtCreate,
    OpdrachtNodeCreate,
    OpdrachtUpdate,
    OpdrachtWijziging,
)
from bouwmeester.utils.financieel import telt_mee


def _runs_into(jaar: int) -> ColumnElement[bool]:
    """Opdrachten of an earlier year that are still running in ``jaar``.

    Their amounts belong to that earlier year. Of an FCC project with several
    years only the last one counts, and none once ``jaar`` has its own.
    """
    later = aliased(Opdracht)
    return and_(
        Opdracht.begrotingsjaar < jaar,
        Opdracht.einddatum >= date(jaar, 1, 1),
        Opdracht.status.in_(["concept", "actief"]),
        ~exists().where(
            later.fcc_id == Opdracht.fcc_id,
            later.begrotingsjaar > Opdracht.begrotingsjaar,
            later.begrotingsjaar <= jaar,
        ),
    )


class OpdrachtRepository(BaseRepository[Opdracht]):
    model = Opdracht

    async def create(
        self, data: OpdrachtCreate, created_by_id: UUID | None = None
    ) -> Opdracht:
        node_koppelingen_data = data.node_koppelingen or []
        dump = data.model_dump(exclude={"node_koppelingen"})
        opdracht = Opdracht(**dump, created_by_id=created_by_id)
        self.session.add(opdracht)
        await self.session.flush()

        for koppeling in node_koppelingen_data:
            link = OpdrachtNode(
                opdracht_id=opdracht.id,
                node_id=koppeling.node_id,
                relatie_type=koppeling.relatie_type,
            )
            self.session.add(link)

        await self.session.flush()

        # Re-fetch with eager loading to avoid MissingGreenlet on node_koppelingen
        stmt = (
            select(Opdracht)
            .where(Opdracht.id == opdracht.id)
            .options(selectinload(Opdracht.node_koppelingen))
        )
        result = await self.session.execute(stmt)
        return result.scalar_one()

    async def update(self, id: UUID, data: OpdrachtUpdate) -> Opdracht | None:
        stmt = (
            select(Opdracht)
            .where(Opdracht.id == id)
            .options(selectinload(Opdracht.node_koppelingen))
        )
        result = await self.session.execute(stmt)
        obj = result.scalar_one_or_none()
        if obj is None:
            return None
        for key, value in data.model_dump(exclude_unset=True).items():
            setattr(obj, key, value)
        await self.session.flush()

        # Re-fetch to pick up server-side defaults (updated_at) and relationships
        stmt2 = (
            select(Opdracht)
            .where(Opdracht.id == id)
            .options(selectinload(Opdracht.node_koppelingen))
        )
        result2 = await self.session.execute(stmt2)
        return result2.scalar_one()

    async def get(self, id: UUID) -> Opdracht | None:
        stmt = (
            select(Opdracht)
            .where(Opdracht.id == id)
            .options(selectinload(Opdracht.node_koppelingen))
        )
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_all(
        self,
        skip: int = 0,
        limit: int = 100,
        *,
        begrotingsjaar: int | None = None,
        doorlopend: bool = False,
        type: str | None = None,
        status: str | None = None,
        instrument_id: UUID | None = None,
        opdrachtnemer_eenheid_id: UUID | None = None,
        opdrachtgever_id: UUID | None = None,
        verantwoordelijke_id: UUID | None = None,
        org_ctx: OrgContext | None = None,
    ) -> list[Opdracht]:
        stmt = select(Opdracht).options(selectinload(Opdracht.node_koppelingen))
        stmt = apply_org_filter(stmt, Opdracht.opdrachtgever_id, org_ctx)
        if begrotingsjaar is not None:
            in_jaar = Opdracht.begrotingsjaar == begrotingsjaar
            if doorlopend:
                in_jaar = or_(in_jaar, _runs_into(begrotingsjaar))
            stmt = stmt.where(in_jaar)
        if type is not None:
            stmt = stmt.where(Opdracht.type == type)
        if status is not None:
            stmt = stmt.where(Opdracht.status == status)
        if instrument_id is not None:
            stmt = stmt.where(Opdracht.instrument_id == instrument_id)
        if opdrachtnemer_eenheid_id is not None:
            stmt = stmt.where(
                Opdracht.opdrachtnemer_eenheid_id == opdrachtnemer_eenheid_id
            )
        if opdrachtgever_id is not None:
            stmt = stmt.where(Opdracht.opdrachtgever_id == opdrachtgever_id)
        if verantwoordelijke_id is not None:
            stmt = stmt.where(Opdracht.verantwoordelijke_id == verantwoordelijke_id)
        stmt = (
            stmt.order_by(Opdracht.begrotingsjaar.desc(), Opdracht.titel)
            .offset(skip)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def has_fcc_opdracht(self, fcc_id: str, begrotingsjaar: int) -> bool:
        stmt = select(Opdracht.id).where(
            Opdracht.fcc_id == fcc_id, Opdracht.begrotingsjaar == begrotingsjaar
        )
        with unrestricted(self.session, "uniek over alle opdrachten"):
            return (await self.session.execute(stmt)).first() is not None

    async def get_by_instrument(
        self,
        instrument_id: UUID,
        begrotingsjaar: int | None = None,
        *,
        org_ctx: OrgContext | None = None,
    ) -> list[Opdracht]:
        stmt = (
            select(Opdracht)
            .where(Opdracht.instrument_id == instrument_id)
            .options(selectinload(Opdracht.node_koppelingen))
        )
        stmt = apply_org_filter(stmt, Opdracht.opdrachtgever_id, org_ctx)
        if begrotingsjaar is not None:
            stmt = stmt.where(Opdracht.begrotingsjaar == begrotingsjaar)
        stmt = stmt.order_by(Opdracht.begrotingsjaar.desc(), Opdracht.titel)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def get_by_node(
        self,
        node_id: UUID,
        *,
        org_ctx: OrgContext | None = None,
    ) -> list[Opdracht]:
        """Get opdrachten linked to a node via instrument_id or OpdrachtNode."""
        direct = select(Opdracht.id).where(Opdracht.instrument_id == node_id)
        via_junction = select(OpdrachtNode.opdracht_id).where(
            OpdrachtNode.node_id == node_id
        )
        combined = direct.union(via_junction).subquery()
        stmt = (
            select(Opdracht)
            .where(Opdracht.id.in_(select(combined.c.id)))
            .options(selectinload(Opdracht.node_koppelingen))
            .order_by(Opdracht.begrotingsjaar.desc(), Opdracht.titel)
        )
        stmt = apply_org_filter(stmt, Opdracht.opdrachtgever_id, org_ctx)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def add_node_koppeling(
        self,
        opdracht_id: UUID,
        data: OpdrachtNodeCreate,
    ) -> OpdrachtNode:
        link = OpdrachtNode(
            opdracht_id=opdracht_id,
            node_id=data.node_id,
            relatie_type=data.relatie_type,
        )
        self.session.add(link)
        await self.session.flush()
        await self.session.refresh(link)
        return link

    async def remove_node_koppeling(
        self, opdracht_id: UUID, koppeling_id: UUID
    ) -> bool:
        obj = await self.session.get(OpdrachtNode, koppeling_id)
        if obj is None or obj.opdracht_id != opdracht_id:
            return False
        await self.session.delete(obj)
        await self.session.flush()
        return True

    async def get_summary(
        self,
        *,
        begrotingsjaar: int | None = None,
        type: str | None = None,
        status: str | None = None,
        instrument_id: UUID | None = None,
        opdrachtnemer_eenheid_id: UUID | None = None,
        opdrachtgever_id: UUID | None = None,
        verantwoordelijke_id: UUID | None = None,
        org_ctx: OrgContext | None = None,
    ) -> dict:
        """Aggregate count, total budget, total gerealiseerd."""
        stmt = select(
            func.count(Opdracht.id).label("count"),
            func.coalesce(
                func.sum(telt_mee(Opdracht.budget, Opdracht.status)), 0
            ).label("totaal_budget"),
            func.coalesce(func.sum(Opdracht.gerealiseerd), 0).label(
                "totaal_gerealiseerd"
            ),
        )
        stmt = apply_org_filter(stmt, Opdracht.opdrachtgever_id, org_ctx)
        if begrotingsjaar is not None:
            stmt = stmt.where(Opdracht.begrotingsjaar == begrotingsjaar)
        if type is not None:
            stmt = stmt.where(Opdracht.type == type)
        if status is not None:
            stmt = stmt.where(Opdracht.status == status)
        if instrument_id is not None:
            stmt = stmt.where(Opdracht.instrument_id == instrument_id)
        if opdrachtnemer_eenheid_id is not None:
            stmt = stmt.where(
                Opdracht.opdrachtnemer_eenheid_id == opdrachtnemer_eenheid_id
            )
        if opdrachtgever_id is not None:
            stmt = stmt.where(Opdracht.opdrachtgever_id == opdrachtgever_id)
        if verantwoordelijke_id is not None:
            stmt = stmt.where(Opdracht.verantwoordelijke_id == verantwoordelijke_id)
        result = await self.session.execute(stmt)
        row = result.one()
        return dict(row._mapping)

    async def has_for_instrument(self, instrument_id: UUID) -> bool:
        stmt = select(Opdracht.id).where(Opdracht.instrument_id == instrument_id)
        with unrestricted(self.session, "ook een onzichtbare opdracht telt"):
            return await self.session.scalar(stmt.limit(1)) is not None

    async def list_wijzigingen(self, opdracht_id: UUID) -> list[OpdrachtWijziging]:
        """What people and the FCC import changed in the figures, newest first."""
        activiteiten = await self.session.execute(
            select(Activity).where(
                Activity.event_type.in_(["opdracht.created", "opdracht.updated"]),
                Activity.details["opdracht_id"].as_string() == str(opdracht_id),
            )
        )
        imports = await self.session.execute(
            select(FccSyncLog).where(FccSyncLog.opdracht_id == opdracht_id)
        )
        regels = [
            OpdrachtWijziging(
                created_at=a.created_at,
                door=a.details.get("actor_naam"),
                bron="bouwmeester",
                wijzigingen=a.details["wijzigingen"],
            )
            for a in activiteiten.scalars()
            if a.details.get("wijzigingen")
        ] + [
            OpdrachtWijziging(
                created_at=log.created_at,
                bron="fcc",
                wijzigingen=log.details["wijzigingen"],
            )
            for log in imports.scalars()
            if (log.details or {}).get("wijzigingen")
        ]
        return sorted(regels, key=lambda r: r.created_at, reverse=True)

    async def get_budget_summaries(
        self,
        instrument_ids: list[UUID],
        begrotingsjaar: int,
        *,
        org_ctx: OrgContext | None = None,
    ) -> dict[UUID, tuple[Decimal, Decimal]]:
        """{instrument_id: (budget, gerealiseerd)} in one begrotingsjaar."""
        if not instrument_ids:
            return {}
        stmt = (
            select(
                Opdracht.instrument_id,
                func.coalesce(
                    func.sum(telt_mee(Opdracht.budget, Opdracht.status)), 0
                ).label("budget"),
                func.coalesce(func.sum(Opdracht.gerealiseerd), 0).label("gerealiseerd"),
            )
            .where(
                Opdracht.instrument_id.in_(instrument_ids),
                Opdracht.begrotingsjaar == begrotingsjaar,
            )
            .group_by(Opdracht.instrument_id)
        )
        stmt = apply_org_filter(stmt, Opdracht.opdrachtgever_id, org_ctx)
        result = await self.session.execute(stmt)
        return {
            row.instrument_id: (row.budget, row.gerealiseerd) for row in result.all()
        }

    # -----------------------------------------------------------------------
    # Member (person-scoped) management via ResourcePermission
    # -----------------------------------------------------------------------

    async def _grants_of(
        self,
        opdracht_id: UUID,
        *,
        person_id: UUID | None = None,
        eenheid_id: UUID | None = None,
        current_rol: str | None = None,
    ) -> list[ResourcePermission]:
        """Rows of one holder, oldest first, limited to *current_rol* if given."""
        stmt = (
            select(ResourcePermission)
            .where(
                ResourcePermission.resource_type == "opdracht",
                ResourcePermission.resource_id == opdracht_id,
                ResourcePermission.person_id == person_id,
                ResourcePermission.organisatie_eenheid_id == eenheid_id,
            )
            .order_by(ResourcePermission.created_at, ResourcePermission.id)
        )
        if current_rol is not None:
            stmt = stmt.where(ResourcePermission.rol == current_rol)
        return list((await self.session.execute(stmt)).scalars().all())

    async def _set_rol(
        self, rows: list[ResourcePermission], rol: str
    ) -> ResourcePermission | None:
        """Change a grant; older data can hold the very same grant twice.

        ``require_can_change_grants`` has made sure that the rows differ in
        nothing but their origin, so the oldest one stands for all of them.
        """
        if not rows:
            return None
        for duplicate in rows[1:]:
            await self.session.delete(duplicate)
        rows[0].rol = rol
        await self.session.flush()
        await self.session.refresh(rows[0], attribute_names=["person", "eenheid"])
        return rows[0]

    async def _remove(self, rows: list[ResourcePermission]) -> bool:
        for rp in rows:
            await self.session.delete(rp)
        await self.session.flush()
        return bool(rows)

    async def add_member(
        self,
        opdracht_id: UUID,
        person_id: UUID,
        rol: str = "betrokken",
        source: str = "manual",
        ai_confidence: float | None = None,
        ai_reason: str | None = None,
    ) -> ResourcePermission:
        rp = ResourcePermission(
            person_id=person_id,
            resource_type="opdracht",
            resource_id=opdracht_id,
            rol=rol,
            source=source,
            ai_confidence=ai_confidence,
            ai_reason=ai_reason,
        )
        self.session.add(rp)
        await self.session.flush()
        await self.session.refresh(rp, attribute_names=["person"])
        return rp

    async def update_member_role(
        self,
        opdracht_id: UUID,
        person_id: UUID,
        rol: str,
        current_rol: str | None = None,
    ) -> ResourcePermission | None:
        rows = await self._grants_of(
            opdracht_id, person_id=person_id, current_rol=current_rol
        )
        return await self._set_rol(rows, rol)

    async def remove_member(
        self, opdracht_id: UUID, person_id: UUID, current_rol: str | None = None
    ) -> bool:
        return await self._remove(
            await self._grants_of(
                opdracht_id, person_id=person_id, current_rol=current_rol
            )
        )

    # -----------------------------------------------------------------------
    # Eenheid (org-unit-scoped) management via ResourcePermission
    # -----------------------------------------------------------------------

    async def add_eenheid(
        self,
        opdracht_id: UUID,
        eenheid_id: UUID,
        rol: str = "betrokken",
        source: str = "manual",
        ai_confidence: float | None = None,
        ai_reason: str | None = None,
    ) -> ResourcePermission:
        rp = ResourcePermission(
            organisatie_eenheid_id=eenheid_id,
            resource_type="opdracht",
            resource_id=opdracht_id,
            rol=rol,
            source=source,
            ai_confidence=ai_confidence,
            ai_reason=ai_reason,
        )
        self.session.add(rp)
        await self.session.flush()
        await self.session.refresh(rp, attribute_names=["eenheid"])
        return rp

    async def update_eenheid_rol(
        self,
        opdracht_id: UUID,
        eenheid_id: UUID,
        rol: str,
        current_rol: str | None = None,
    ) -> ResourcePermission | None:
        rows = await self._grants_of(
            opdracht_id, eenheid_id=eenheid_id, current_rol=current_rol
        )
        return await self._set_rol(rows, rol)

    async def remove_eenheid(
        self, opdracht_id: UUID, eenheid_id: UUID, current_rol: str | None = None
    ) -> bool:
        return await self._remove(
            await self._grants_of(
                opdracht_id, eenheid_id=eenheid_id, current_rol=current_rol
            )
        )
