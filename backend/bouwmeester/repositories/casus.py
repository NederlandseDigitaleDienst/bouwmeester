"""Repository voor Casus: starten vanuit een lead, lijst, detail, team."""

from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import selectinload

from bouwmeester.core.initiatief_context import (
    InitiatiefContext,
    apply_initiatief_filter,
)
from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.casus import Casus
from bouwmeester.models.issue import Issue
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_column import LeadColumn
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.repositories.base import BaseRepository
from bouwmeester.schema.casus import CASUSTEAM_ROLLEN, START_VANUIT_STAGE, CasusUpdate
from bouwmeester.schema.lead_column import AFGEWEZEN_SLUG, DONE_SLUG, KOELKAST_SLUG


def _casus_options():
    return [
        selectinload(Casus.initiatief),
        selectinload(Casus.lead),
        selectinload(Casus.soorten),
    ]


class CasusRepository(BaseRepository[Casus]):
    model = Casus

    async def get(self, id: UUID) -> Casus | None:
        stmt = select(Casus).where(Casus.id == id).options(*_casus_options())
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def lock(self, id: UUID) -> None:
        """Houd deze casus vast tot het einde van de transactie.

        Vóór het lezen aanroepen: wie tegelijk dezelfde casus wijzigt, wacht
        en leest daarna de nieuwe stand. Anders kunnen de casus en zijn lead
        uit elkaar lopen.
        """
        await self.session.execute(
            select(Casus.id).where(Casus.id == id).with_for_update()
        )

    async def get_by_lead(self, lead_id: UUID) -> Casus | None:
        stmt = select(Casus).where(Casus.lead_id == lead_id).options(*_casus_options())
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def list_all(
        self,
        initiatief_id: UUID | None = None,
        *,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Casus]:
        stmt = (
            select(Casus).options(*_casus_options()).order_by(Casus.created_at.desc())
        )
        if initiatief_id is not None:
            stmt = stmt.where(Casus.initiatief_id == initiatief_id)
        stmt = apply_initiatief_filter(stmt, Casus.initiatief_id, init_ctx)
        return list((await self.session.execute(stmt)).scalars().all())

    async def start_stage_for_lead(self, lead: Lead) -> str:
        """De kolom van waaruit deze lead een casus mag worden (dummy-regel).

        De standaardkolom `in_the_pocket` als het initiatief die heeft, anders
        de laatste kolom in de volgorde. Done, Afgewezen en Koelkast tellen
        daarbij niet mee: daar begint geen casus. Leads zonder initiatief: de
        standaard.
        """
        if lead.initiatief_id is None:
            return START_VANUIT_STAGE
        stmt = (
            select(LeadColumn.slug)
            .where(LeadColumn.initiatief_id == lead.initiatief_id)
            .order_by(LeadColumn.sort_order.asc())
        )
        slugs = list((await self.session.execute(stmt)).scalars().all())
        if not slugs or START_VANUIT_STAGE in slugs:
            return START_VANUIT_STAGE
        stil = (DONE_SLUG, AFGEWEZEN_SLUG, KOELKAST_SLUG)
        begin = [s for s in slugs if s not in stil]
        return (begin or slugs)[-1]

    async def start_from_lead(
        self,
        lead: Lead,
        *,
        startvoorwaarden: dict,
        started_by_id: UUID | None,
        fase: str = "start",
    ) -> Casus:
        casus = Casus(
            fase=fase,
            lead_id=lead.id,
            initiatief_id=lead.initiatief_id,
            title=lead.title,
            description=lead.description,
            organization=lead.organization,
            startvoorwaarden=startvoorwaarden,
            started_by_id=started_by_id,
        )
        self.session.add(casus)
        await self.session.flush()
        await self.session.refresh(
            casus, attribute_names=["initiatief", "lead", "soorten"]
        )
        return casus

    async def update(self, id: UUID, data: CasusUpdate) -> Casus | None:
        casus = await self.get(id)
        if casus is None:
            return None
        values = data.model_dump(exclude_unset=True, by_alias=True)
        for key, value in values.items():
            setattr(casus, key, value)
        await self.session.flush()
        await self.session.refresh(
            casus, attribute_names=["updated_at", "initiatief", "lead"]
        )
        return casus

    async def list_team(self, casus_id: UUID) -> list[ResourcePermission]:
        stmt = (
            select(ResourcePermission)
            .where(
                ResourcePermission.resource_type == "casus",
                ResourcePermission.resource_id == casus_id,
                ResourcePermission.rol.in_(CASUSTEAM_ROLLEN),
            )
            .options(selectinload(ResourcePermission.person))
            .order_by(
                ResourcePermission.rol.desc(), ResourcePermission.created_at.asc()
            )
        )
        return list((await self.session.execute(stmt)).scalars().all())

    async def team_summary(
        self, casus_ids: list[UUID]
    ) -> dict[UUID, tuple[str | None, int]]:
        """Per casus: (naam van de trekker, aantal teamleden incl. trekker)."""
        if not casus_ids:
            return {}
        stmt = (
            select(ResourcePermission)
            .where(
                ResourcePermission.resource_type == "casus",
                ResourcePermission.resource_id.in_(casus_ids),
                ResourcePermission.rol.in_(CASUSTEAM_ROLLEN),
            )
            .options(selectinload(ResourcePermission.person))
        )
        out: dict[UUID, tuple[str | None, int]] = {}
        for rp in (await self.session.execute(stmt)).scalars().all():
            trekker, n = out.get(rp.resource_id, (None, 0))
            if rp.rol == "trekker" and rp.person is not None:
                trekker = rp.person.naam
            out[rp.resource_id] = (trekker, n + 1)
        return out

    async def issue_counts(self, casus_ids: list[UUID]) -> dict[UUID, tuple[int, int]]:
        """Per casus: (issues, issues afgerond)."""
        if not casus_ids:
            return {}
        stmt = (
            select(
                Issue.casus_id,
                func.count(Issue.id),
                func.coalesce(func.sum(case((Issue.status == "done", 1), else_=0)), 0),
            )
            .where(Issue.casus_id.in_(casus_ids))
            .group_by(Issue.casus_id)
        )
        return {
            r[0]: (int(r[1]), int(r[2]))
            for r in (await self.session.execute(stmt)).all()
        }


async def bijlage_paden_van_casussen(session, casus_ids: list[UUID]) -> list[str]:
    """Paden van de bijlagebestanden van alle taken in deze casussen.

    Voor het verwijderen van een casus of initiatief: de rijen gaan via de
    cascade mee, de bestanden in de opslag niet.
    """
    from bouwmeester.models.task import Task
    from bouwmeester.models.task_attachment import TaskAttachment

    if not casus_ids:
        return []
    stmt = (
        select(TaskAttachment.pad)
        .join(Task, Task.id == TaskAttachment.task_id)
        .where(Task.casus_id.in_(casus_ids))
    )
    with unrestricted(session, "elk bestand moet weg, van elke taak"):
        return list((await session.execute(stmt)).scalars().all())


async def verslag_paden(
    session,
    *,
    casus_ids: list[UUID] | None = None,
    initiatief_id: UUID | None = None,
    issue_id: UUID | None = None,
) -> list[str]:
    """Paden van de onderzoeksverslagen onder deze casussen, dit initiatief
    of deze vraag.

    Net als bij bijlagen: de rij gaat via de cascade mee met de vraag, het
    bestand in de opslag niet. Haal de paden op vóór het verwijderen en ruim
    ze op na de commit.
    """
    from sqlalchemy import or_

    from bouwmeester.models.issue import Issue
    from bouwmeester.models.onderzoeksverslag import Onderzoeksverslag

    voorwaarden = []
    if casus_ids:
        voorwaarden.append(Issue.casus_id.in_(casus_ids))
    if initiatief_id is not None:
        voorwaarden.append(Issue.initiatief_id == initiatief_id)
    if issue_id is not None:
        voorwaarden.append(Issue.id == issue_id)
    if not voorwaarden:
        return []
    stmt = (
        select(Onderzoeksverslag.pad)
        .join(Issue, Issue.id == Onderzoeksverslag.issue_id)
        .where(or_(*voorwaarden))
    )
    return list((await session.execute(stmt)).scalars().all())
