"""Repository for Task CRUD and queries."""

from datetime import date
from uuid import UUID

from sqlalchemy import Select, and_, distinct, func, or_, select
from sqlalchemy.orm import selectinload

from bouwmeester.core.initiatief_context import InitiatiefContext
from bouwmeester.core.org_context import OrgContext, apply_org_filter
from bouwmeester.models.casus import Casus
from bouwmeester.models.issue import Issue
from bouwmeester.models.task import CLOSED_TASK_STATUSES, Task
from bouwmeester.models.task_comment import TaskComment
from bouwmeester.repositories.base import BaseRepository
from bouwmeester.repositories.org_tree import get_descendant_ids
from bouwmeester.schema.task import TaskCreate, TaskUpdate

_NEWEST_FIRST = (Task.created_at.desc(), Task.id)
# By hand first, then as the list was built up.
_BY_HAND = (Task.order.asc().nulls_last(), Task.created_at.asc(), Task.id)

# The relations of `task_options`, to read again after a change.
_RELATIONS = [
    "assignee",
    "organisatie_eenheid",
    "node",
    "casus",
    "issue",
    "opdracht",
    "subtasks",
]


def task_options():
    """What a TaskResponse reads from a task, loaded along with it."""
    return [
        selectinload(Task.assignee),
        selectinload(Task.organisatie_eenheid),
        selectinload(Task.node),
        selectinload(Task.casus),
        selectinload(Task.issue),
        selectinload(Task.opdracht),
        selectinload(Task.subtasks).selectinload(Task.assignee),
    ]


def _unless_own(org_ctx: OrgContext | None, assignee_id: UUID | None):
    """The org scope for the tasks of *assignee_id*: none for your own."""
    if org_ctx is not None and org_ctx.person_id == assignee_id:
        return None
    return org_ctx


def apply_casus_filter(stmt, init_ctx: InitiatiefContext | None):
    """Taken van een casus alleen binnen de zichtbare initiatieven.

    Een casustaak is zo vertrouwelijk als de casus. Elke lijst die taken
    teruggeeft, ook "mijn taken" en de inbox, laat casustaken buiten de
    zichtbare initiatieven weg. Wie uit een initiatief is gehaald, ziet dus
    ook de taken die nog op zijn naam staan niet meer. Een taak onder een
    vraag zonder casus (casus_id leeg, issue_id gevuld) volgt het initiatief
    van die vraag. Taken aan een node (geen casus, geen vraag) blijven zoals
    ze waren: daar geldt de org-scope.
    Zonder context (interne aanroep) wordt niets gefilterd.
    """
    if init_ctx is None or init_ctx.is_admin:
        return stmt
    if not init_ctx.is_authenticated:
        return stmt.where(Task.casus_id.is_(None), Task.issue_id.is_(None))
    zichtbaar = init_ctx.visible_initiatief_ids
    zichtbare_casussen = select(Casus.id).where(
        or_(
            Casus.initiatief_id.is_(None),
            Casus.initiatief_id.in_(zichtbaar),
        )
    )
    zichtbare_losse_vragen = select(Issue.id).where(
        Issue.casus_id.is_(None), Issue.initiatief_id.in_(zichtbaar)
    )
    return stmt.where(
        or_(
            and_(Task.casus_id.is_(None), Task.issue_id.is_(None)),
            Task.casus_id.in_(zichtbare_casussen),
            and_(Task.casus_id.is_(None), Task.issue_id.in_(zichtbare_losse_vragen)),
        )
    )


class TaskRepository(BaseRepository[Task]):
    model = Task

    async def get(self, id: UUID) -> Task | None:
        stmt = select(Task).where(Task.id == id).options(*task_options())
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def _list(
        self,
        stmt: Select[tuple[Task]],
        *,
        org_ctx: OrgContext | None,
        init_ctx: InitiatiefContext | None,
        skip: int = 0,
        limit: int | None = None,
    ) -> list[Task]:
        """The tasks of a query, as far as the one who asks may see them.

        Every list of tasks goes through here, so none can forget a filter.
        """
        stmt = apply_org_filter(stmt, Task.organisatie_eenheid_id, org_ctx)
        stmt = apply_casus_filter(stmt, init_ctx)
        stmt = stmt.options(*task_options()).offset(skip).limit(limit)
        return list((await self.session.execute(stmt)).scalars().all())

    async def get_all(
        self,
        skip: int = 0,
        limit: int = 100,
        status: str | None = None,
        organisatie_eenheid_id: UUID | None = None,
        include_children: bool = False,
        opdracht_id: UUID | None = None,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        stmt = select(Task).order_by(*_NEWEST_FIRST)
        if status is not None:
            stmt = stmt.where(Task.status == status)
        if organisatie_eenheid_id is not None:
            if include_children:
                unit_ids = await get_descendant_ids(
                    self.session, organisatie_eenheid_id
                )
                stmt = stmt.where(Task.organisatie_eenheid_id.in_(unit_ids))
            else:
                stmt = stmt.where(Task.organisatie_eenheid_id == organisatie_eenheid_id)
        if opdracht_id is not None:
            stmt = stmt.where(Task.opdracht_id == opdracht_id)
        return await self._list(
            stmt, org_ctx=org_ctx, init_ctx=init_ctx, skip=skip, limit=limit
        )

    async def create(self, data: TaskCreate) -> Task:
        task = Task(**data.model_dump())
        self.session.add(task)
        await self.session.flush()
        await self.session.refresh(
            task,
            attribute_names=_RELATIONS,
        )
        return task

    async def update(self, id: UUID, data: TaskUpdate) -> Task | None:
        task = await self.session.get(Task, id)
        if task is None:
            return None
        update_data = data.model_dump(exclude_unset=True)
        for key, value in update_data.items():
            setattr(task, key, value)
        await self.session.flush()
        await self.session.refresh(
            task,
            attribute_names=["updated_at", *_RELATIONS],
        )
        return task

    async def get_by_opdracht(
        self,
        opdracht_id: UUID,
        skip: int = 0,
        limit: int = 100,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        return await self._list(
            select(Task)
            .where(Task.opdracht_id == opdracht_id)
            .order_by(*_NEWEST_FIRST),
            org_ctx=org_ctx,
            init_ctx=init_ctx,
            skip=skip,
            limit=limit,
        )

    async def get_by_assignee(
        self,
        assignee_id: UUID,
        skip: int = 0,
        limit: int = 100,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        # Eigen taken zie je altijd, ook buiten je eenheden. Casustaken niet:
        # die volgen het initiatief, ook als ze op je naam staan.
        return await self._list(
            select(Task)
            .where(Task.assignee_id == assignee_id)
            .order_by(*_NEWEST_FIRST),
            org_ctx=_unless_own(org_ctx, assignee_id),
            init_ctx=init_ctx,
            skip=skip,
            limit=limit,
        )

    async def get_by_node(
        self,
        node_id: UUID,
        skip: int = 0,
        limit: int = 100,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        return await self._list(
            select(Task).where(Task.node_id == node_id).order_by(*_NEWEST_FIRST),
            org_ctx=org_ctx,
            init_ctx=init_ctx,
            skip=skip,
            limit=limit,
        )

    async def get_by_casus(
        self,
        casus_id: UUID,
        skip: int = 0,
        limit: int = 100,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        """Taken van een casus, met subtaken (de UI hangt die onder hun hoofdtaak).

        Volgorde: eerst op `order` (handmatig), dan op aanmaakdatum oplopend,
        zodat een casusteam de lijst leest zoals hij is opgebouwd.
        """
        return await self._list(
            select(Task).where(Task.casus_id == casus_id).order_by(*_BY_HAND),
            org_ctx=org_ctx,
            init_ctx=init_ctx,
            skip=skip,
            limit=limit,
        )

    async def comment_counts(self, task_ids: list[UUID]) -> dict[UUID, int]:
        """Per taak het aantal opmerkingen; taken zonder opmerking ontbreken.

        Alleen voor taken die de aanroeper al mag zien: dit filtert niet zelf.
        """
        if not task_ids:
            return {}
        stmt = (
            select(TaskComment.task_id, func.count(TaskComment.id))
            .where(TaskComment.task_id.in_(task_ids))
            .group_by(TaskComment.task_id)
        )
        return {tid: int(n) for tid, n in (await self.session.execute(stmt)).all()}

    async def get_overdue(
        self,
        assignee_id: UUID | None = None,
        *,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        stmt = (
            select(Task)
            .where(
                Task.deadline < date.today(),
                Task.status.notin_(CLOSED_TASK_STATUSES),
            )
            .order_by(Task.deadline.asc())
        )
        if assignee_id is not None:
            stmt = stmt.where(Task.assignee_id == assignee_id)
        return await self._list(
            stmt, org_ctx=_unless_own(org_ctx, assignee_id), init_ctx=init_ctx
        )

    async def get_by_organisatie_eenheid(
        self,
        eenheid_id: UUID,
        include_children: bool = False,
        skip: int = 0,
        limit: int = 100,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        return await self.get_all(
            skip=skip,
            limit=limit,
            organisatie_eenheid_id=eenheid_id,
            include_children=include_children,
            org_ctx=org_ctx,
            init_ctx=init_ctx,
        )

    async def get_unassigned(
        self,
        organisatie_eenheid_id: UUID | None = None,
        *,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        stmt = (
            select(Task)
            .where(
                Task.assignee_id.is_(None),
                Task.status.notin_(CLOSED_TASK_STATUSES),
            )
            .order_by(*_NEWEST_FIRST)
        )
        if organisatie_eenheid_id is not None:
            stmt = stmt.where(Task.organisatie_eenheid_id == organisatie_eenheid_id)
        return await self._list(stmt, org_ctx=org_ctx, init_ctx=init_ctx)

    async def get_subtasks(
        self,
        parent_id: UUID,
        *,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[Task]:
        return await self._list(
            select(Task).where(Task.parent_id == parent_id).order_by(*_BY_HAND),
            org_ctx=org_ctx,
            init_ctx=init_ctx,
        )

    async def reorder_subtasks(
        self, parent_id: UUID, task_ids: list[UUID]
    ) -> list[Task]:
        """Set order field on subtasks according to the given ID list.

        Returns the reordered subtask list.
        Raises ValueError if any task_id does not belong to the parent.
        """
        # Batch-fetch all referenced tasks in one query
        stmt = select(Task).where(Task.id.in_(task_ids))
        result = await self.session.execute(stmt)
        tasks_by_id = {t.id: t for t in result.scalars().all()}

        # Validate: every provided ID must be an actual subtask of this parent
        for tid in task_ids:
            task = tasks_by_id.get(tid)
            if task is None or task.parent_id != parent_id:
                raise ValueError(f"Task {tid} is not a subtask of {parent_id}")

        # Validate completeness: all subtasks of the parent must be included
        count_stmt = (
            select(func.count()).select_from(Task).where(Task.parent_id == parent_id)
        )
        actual_count = (await self.session.execute(count_stmt)).scalar_one()
        if len(task_ids) != actual_count:
            raise ValueError(
                f"Expected {actual_count} subtask(s) but received {len(task_ids)}"
            )

        # Build order lookup from the requested sequence
        for idx, tid in enumerate(task_ids):
            tasks_by_id[tid].order = idx

        await self.session.flush()
        return await self.get_subtasks(parent_id)

    async def get_distinct_work_types(
        self,
        *,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[str]:
        """Return all distinct non-null work_type values, sorted alphabetically."""
        stmt = (
            select(distinct(Task.work_type))
            .where(Task.work_type.isnot(None))
            .where(Task.work_type != "")
            .order_by(Task.work_type)
        )
        stmt = apply_org_filter(stmt, Task.organisatie_eenheid_id, org_ctx)
        stmt = apply_casus_filter(stmt, init_ctx)
        result = await self.session.execute(stmt)
        return [row[0] for row in result.all()]
