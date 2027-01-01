"""Repository for ParlementairItem and SuggestedEdge CRUD."""

import re
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Row,
    Subquery,
    Text,
    and_,
    case,
    func,
    literal,
    null,
    or_,
    select,
    tuple_,
    union_all,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only, selectinload

from bouwmeester.core.query_utils import escape_like
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_node import LeadNode
from bouwmeester.models.parlementair_abonnement import (
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
    ParlementairAbonnement,
)
from bouwmeester.models.parlementair_item import ParlementairItem, SuggestedEdge
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.models.person import Person
from bouwmeester.models.task import OPEN_TASK_STATUSES, Task

# An imported stuk is new for this long. What nobody picks up in that time
# leaves the list people start with by itself, and can be picked up later too.
NEW_FOR = timedelta(days=30)

# Where an imported stuk stands. Nobody sets these: they follow from its age and
# from the task of who picked it up, so nothing has to keep them up to date.
NIEUW = "nieuw"
OPGEPAKT = "opgepakt"
NIET_OPGEPAKT = "niet_opgepakt"


def _since() -> ColumnElement[datetime]:
    """When it came in, or was opened again."""
    return func.coalesce(ParlementairItem.imported_at, ParlementairItem.created_at)


def _picked_up() -> ColumnElement[bool]:
    """Tasks that say someone is on a stuk, or was since it came in."""
    return and_(
        Task.parlementair_item_id == ParlementairItem.id,
        Task.assignee_id.is_not(None),
        or_(
            Task.status.in_(OPEN_TASK_STATUSES),
            and_(Task.status == "done", Task.updated_at >= _since()),
        ),
    )


def _stand() -> ColumnElement[str]:
    return case(
        (ParlementairItem.status != "imported", ParlementairItem.status),
        (select(Task.id).where(_picked_up()).exists(), OPGEPAKT),
        (_since() >= func.now() - NEW_FOR, NIEUW),
        else_=NIET_OPGEPAKT,
    )


def _links() -> Subquery:
    """What a stuk belongs to: a row per initiatief or lead, and per term.

    Through a search term that found it, or because someone put its node on a
    lead.  Every table in here is read through the rules of
    ``core/visibility.py``, so a link the reader may not see is not a row: it
    does not count for "new since" either.
    """
    by_term = (
        select(
            ParlementairTreffer.parlementair_item_id.label("item_id"),
            Initiatief.id.label("initiatief_id"),
            null().cast(PGUUID(as_uuid=True)).label("lead_id"),
            ParlementairAbonnement.term.label("term"),
            ParlementairTreffer.created_at.label("created_at"),
        )
        .join(
            ParlementairAbonnement,
            ParlementairAbonnement.id == ParlementairTreffer.abonnement_id,
        )
        .join(
            Initiatief,
            and_(
                ParlementairAbonnement.scope_type == SCOPE_INITIATIEF,
                ParlementairAbonnement.scope_id == Initiatief.id,
            ),
        )
    )
    by_term_of_lead = (
        select(
            ParlementairTreffer.parlementair_item_id,
            Lead.initiatief_id,
            Lead.id,
            ParlementairAbonnement.term,
            ParlementairTreffer.created_at,
        )
        .join(
            ParlementairAbonnement,
            ParlementairAbonnement.id == ParlementairTreffer.abonnement_id,
        )
        .join(
            Lead,
            and_(
                ParlementairAbonnement.scope_type == SCOPE_LEAD,
                ParlementairAbonnement.scope_id == Lead.id,
            ),
        )
    )
    by_hand = (
        select(
            ParlementairItem.id,
            Lead.initiatief_id,
            Lead.id,
            null().cast(Text),
            LeadNode.created_at,
        )
        .join(LeadNode, LeadNode.node_id == ParlementairItem.corpus_node_id)
        .join(Lead, Lead.id == LeadNode.lead_id)
    )
    return union_all(by_term, by_term_of_lead, by_hand).subquery("links")


class ParlementairItemRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_all(
        self,
        status: str | None = None,
        bron: str | None = None,
        item_types: list[str] | None = None,
        search: str | None = None,
        skip: int = 0,
        limit: int = 100,
        newest_first: bool = False,
    ) -> list[ParlementairItem]:
        """Items in the order they came in, or by their own date."""
        order = ParlementairItem.datum.desc().nulls_last() if newest_first else None
        stmt = (
            select(ParlementairItem)
            .options(
                selectinload(ParlementairItem.suggested_edges).selectinload(
                    SuggestedEdge.target_node
                )
            )
            # The id breaks ties: one import run gives many items the same
            # created_at, and paging needs a fixed order.
            .order_by(
                *([order] if order is not None else []),
                ParlementairItem.created_at.desc(),
                ParlementairItem.id,
            )
            .where(*self._filters(status, bron, item_types, search))
            .offset(skip)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def count(
        self,
        status: str | None = None,
        bron: str | None = None,
        item_types: list[str] | None = None,
        search: str | None = None,
    ) -> int:
        stmt = select(func.count(ParlementairItem.id)).where(
            *self._filters(status, bron, item_types, search)
        )
        return (await self.session.execute(stmt)).scalar_one()

    @staticmethod
    def _filters(
        status: str | None,
        bron: str | None,
        item_types: list[str] | None,
        search: str | None,
    ) -> list[ColumnElement[bool]]:
        filters: list[ColumnElement[bool]] = []
        if status in (NIEUW, OPGEPAKT, NIET_OPGEPAKT):
            # The status itself is there for the index: most are not for us.
            filters += [ParlementairItem.status == "imported", _stand() == status]
        elif status:
            filters.append(ParlementairItem.status == status)
        if bron:
            filters.append(ParlementairItem.bron == bron)
        if item_types:
            filters.append(ParlementairItem.type.in_(item_types))
        if search:
            pattern = f"%{escape_like(search)}%"
            filters.append(
                or_(
                    ParlementairItem.titel.ilike(pattern, escape="\\"),
                    ParlementairItem.onderwerp.ilike(pattern, escape="\\"),
                    ParlementairItem.zaak_nummer.ilike(pattern, escape="\\"),
                    ParlementairItem.document_tekst.ilike(pattern, escape="\\"),
                )
            )
        return filters

    async def get_new_since(
        self,
        since: datetime,
        *,
        after_id: UUID | None = None,
        item_types: list[str] | None = None,
        initiatief_id: UUID | None = None,
        lead_id: UUID | None = None,
        only_linked: bool = False,
        limit: int = 100,
    ) -> list[tuple[ParlementairItem, datetime]]:
        """Items that are new since a moment, oldest first, with when that was.

        New is: found, imported after waiting for the language model, or linked
        to an initiatief or lead (the one asked for, when one is).
        """
        links = _links()
        newest = select(
            links.c.item_id, func.max(links.c.created_at).label("linked_at")
        ).group_by(links.c.item_id)
        if initiatief_id:
            newest = newest.where(links.c.initiatief_id == initiatief_id)
        if lead_id:
            newest = newest.where(links.c.lead_id == lead_id)
        newest = newest.subquery("newest")
        # greatest() skips what is empty.
        new_at = func.greatest(
            ParlementairItem.created_at,
            ParlementairItem.imported_at,
            newest.c.linked_at,
        )
        stmt = (
            select(ParlementairItem, new_at)
            .join(
                newest,
                newest.c.item_id == ParlementairItem.id,
                isouter=not (only_linked or initiatief_id or lead_id),
            )
            # Not the text of the document: that is megabytes on a page.
            .options(
                load_only(
                    ParlementairItem.zaak_id,
                    ParlementairItem.zaak_nummer,
                    ParlementairItem.type,
                    ParlementairItem.titel,
                    ParlementairItem.onderwerp,
                    ParlementairItem.bron,
                    ParlementairItem.datum,
                    ParlementairItem.deadline,
                    ParlementairItem.ministerie,
                    ParlementairItem.indieners,
                    ParlementairItem.status,
                    ParlementairItem.llm_samenvatting,
                    ParlementairItem.document_url,
                    ParlementairItem.extra_data,
                )
            )
            .order_by(new_at, ParlementairItem.id)
            .limit(limit)
        )
        if after_id:
            stmt = stmt.where(
                tuple_(new_at, ParlementairItem.id)
                > tuple_(literal(since), literal(after_id))
            )
        else:
            stmt = stmt.where(new_at >= since)
        if item_types:
            stmt = stmt.where(ParlementairItem.type.in_(item_types))
        return [(item, at) for item, at in await self.session.execute(stmt)]

    async def get_links(self, item_ids: list[UUID]) -> list[Row]:
        """The initiatieven and leads of these items, by name."""
        if not item_ids:
            return []
        links = _links()
        stmt = (
            select(links, Initiatief.naam, Lead.title)
            .outerjoin(Initiatief, Initiatief.id == links.c.initiatief_id)
            .outerjoin(Lead, Lead.id == links.c.lead_id)
            .where(links.c.item_id.in_(item_ids))
            .order_by(Initiatief.naam, Lead.title, links.c.term)
        )
        return list(await self.session.execute(stmt))

    async def get_for_lead(
        self, lead: Lead, *, since: datetime | None = None, limit: int = 50
    ) -> tuple[list[tuple[ParlementairItem, list[str]]], int]:
        """Stukken about this lead, newest first, with why, and how many in all.

        Found by a term of the lead, put on it by hand, or found for its
        initiatief while the text names the organisation of the lead.  With
        *since* only what was found or linked from then on.
        """
        links = _links()
        ours = select(
            links.c.item_id, links.c.term, links.c.created_at.label("at")
        ).where(links.c.lead_id == lead.id)
        name = " ".join((lead.organization or "").split())
        if lead.initiatief_id and len(name) > 3:
            word = rf"\m{re.escape(name)}\M"
            ours = ours.union_all(
                select(links.c.item_id, literal(name), links.c.created_at)
                .join(ParlementairItem, ParlementairItem.id == links.c.item_id)
                .where(
                    links.c.initiatief_id == lead.initiatief_id,
                    links.c.lead_id.is_(None),
                    or_(
                        ParlementairItem.titel.op("~*")(word),
                        ParlementairItem.onderwerp.op("~*")(word),
                        ParlementairItem.document_tekst.op("~*")(word),
                    ),
                )
            )
        ours = ours.subquery("ours")
        reasons = select(
            ours.c.item_id,
            func.array_agg(ours.c.term.distinct()).label("terms"),
            func.min(ours.c.at).label("at"),
        ).group_by(ours.c.item_id)
        found = reasons.subquery("found")
        shown = ParlementairItem.status != "rejected"
        if since is not None:
            shown = and_(shown, found.c.at >= since)
        stmt = select(ParlementairItem, found.c.terms).join(
            found, found.c.item_id == ParlementairItem.id
        )
        total = await self.session.scalar(
            select(func.count())
            .select_from(ParlementairItem)
            .join(found, found.c.item_id == ParlementairItem.id)
            .where(shown)
        )
        rows = await self.session.execute(
            stmt.where(shown)
            .options(
                load_only(
                    ParlementairItem.type,
                    ParlementairItem.titel,
                    ParlementairItem.datum,
                    ParlementairItem.document_url,
                )
            )
            .order_by(
                func.coalesce(
                    ParlementairItem.datum, func.date(ParlementairItem.created_at)
                ).desc(),
                ParlementairItem.id,
            )
            .limit(limit)
        )
        return [(item, [t for t in terms if t]) for item, terms in rows], total or 0

    async def get_by_id(self, import_id: UUID) -> ParlementairItem | None:
        stmt = (
            select(ParlementairItem)
            .where(ParlementairItem.id == import_id)
            .options(
                selectinload(ParlementairItem.suggested_edges).selectinload(
                    SuggestedEdge.target_node
                )
            )
        )
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_standen(
        self, item_ids: list[UUID]
    ) -> dict[UUID, tuple[str, Person | None]]:
        """Where these items stand, and who picked them up."""
        if not item_ids:
            return {}
        stands = await self.session.execute(
            select(ParlementairItem.id, _stand()).where(
                ParlementairItem.id.in_(item_ids)
            )
        )
        people = await self.session.execute(
            select(ParlementairItem.id, Person)
            .join(Task, _picked_up())
            .join(Person, Person.id == Task.assignee_id)
            .where(
                ParlementairItem.id.in_(item_ids), ParlementairItem.status == "imported"
            )
            # The last one stays: an open task before one that is done.
            .order_by(Task.status.in_(OPEN_TASK_STATUSES), Task.created_at)
        )
        who = {item_id: person for item_id, person in people}
        return {item_id: (stand, who.get(item_id)) for item_id, stand in stands}

    async def get_by_zaak_id(self, zaak_id: str) -> ParlementairItem | None:
        stmt = select(ParlementairItem).where(ParlementairItem.zaak_id == zaak_id)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def create(self, **kwargs) -> ParlementairItem:
        item = ParlementairItem(**kwargs)
        self.session.add(item)
        await self.session.flush()
        await self.session.refresh(item)
        return item

    async def update_status(
        self, import_id: UUID, status: str, **kwargs
    ) -> ParlementairItem | None:
        item = await self.session.get(ParlementairItem, import_id)
        if item is None:
            return None
        item.status = status
        for key, value in kwargs.items():
            setattr(item, key, value)
        await self.session.flush()
        return await self.get_by_id(import_id)

    async def get_review_queue(
        self,
        item_type: str | None = None,
    ) -> list[ParlementairItem]:
        """New items nobody picked up yet."""
        stmt = (
            select(ParlementairItem)
            .where(*self._filters(NIEUW, None, None, None))
            .options(
                selectinload(ParlementairItem.suggested_edges).selectinload(
                    SuggestedEdge.target_node
                )
            )
            .order_by(ParlementairItem.created_at.desc())
        )
        if item_type:
            stmt = stmt.where(ParlementairItem.type == item_type)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())


class SuggestedEdgeRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_by_id(self, edge_id: UUID) -> SuggestedEdge | None:
        stmt = (
            select(SuggestedEdge)
            .where(SuggestedEdge.id == edge_id)
            .options(selectinload(SuggestedEdge.target_node))
        )
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def create(self, **kwargs) -> SuggestedEdge:
        suggested_edge = SuggestedEdge(**kwargs)
        self.session.add(suggested_edge)
        await self.session.flush()
        await self.session.refresh(suggested_edge)
        return suggested_edge

    async def update_status(
        self, edge_id: UUID, status: str, **kwargs
    ) -> SuggestedEdge | None:
        suggested_edge = await self.session.get(SuggestedEdge, edge_id)
        if suggested_edge is None:
            return None
        suggested_edge.status = status
        for key, value in kwargs.items():
            setattr(suggested_edge, key, value)
        await self.session.flush()
        return await self.get_by_id(edge_id)
