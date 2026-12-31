"""Repository for omni full-text search across all entity types."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Select,
    String,
    Text,
    case,
    cast,
    func,
    literal,
    literal_column,
    null,
    or_,
    select,
    text,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.initiatief_context import (
    InitiatiefContext,
    apply_initiatief_filter,
)
from bouwmeester.core.org_context import OrgContext, apply_org_filter
from bouwmeester.core.query_utils import escape_like
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.lead import Lead
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.person import Person
from bouwmeester.models.tag import Tag
from bouwmeester.models.task import Task
from bouwmeester.repositories.task import apply_casus_filter
from bouwmeester.utils.tiptap import tiptap_to_plain


class SearchRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def full_text_search(
        self,
        query: str,
        result_types: list[str] | None = None,
        limit: int = 50,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> list[dict]:
        """Search across all entity types using stored tsvector + GIN indexes.

        Returns unified results from corpus_node, task, person,
        organisatie_eenheid, parlementair_item, and tag tables.
        Taken van een casus alleen binnen de zichtbare initiatieven
        (``init_ctx``), zoals in elke takenlijst.  Geschreven met de modellen,
        niet als ruwe SQL: zo gelden ook hier de regels uit core/visibility.py.
        """
        ts_query = func.plainto_tsquery("dutch", query)
        pattern = f"%{escape_like(query.strip())}%"

        def _hits(model: Any, title, subtitle, description) -> Select:
            """The matches in one table, in the shape they all share."""
            vector = literal_column(f"{model.__tablename__}.search_vector")
            # FTS for stemmed word matching, ILIKE for substring-in-title
            # fallback (handles abbreviations like "JenV" inside "MinJenV").
            # FTS rank dominates; ILIKE-only matches get a low base score so
            # they appear below proper FTS hits.
            in_title = title.ilike(pattern)
            return select(
                model.id.label("id"),
                literal(model.__tablename__, String).label("result_type"),
                cast(title, Text).label("title"),
                cast(subtitle, Text).label("subtitle"),
                cast(description, Text).label("description"),
                func.greatest(
                    func.ts_rank(vector, ts_query), case((in_title, 0.05), else_=0)
                ).label("score"),
            ).where(or_(vector.op("@@")(ts_query), in_title))

        def _nodes() -> Select:
            stmt = _hits(
                CorpusNode,
                CorpusNode.title,
                CorpusNode.node_type,
                CorpusNode.description,
            )
            return apply_org_filter(stmt, CorpusNode.organisatie_eenheid_id, org_ctx)

        def _tasks() -> Select:
            stmt = _hits(Task, Task.title, Task.status, Task.description)
            stmt = apply_org_filter(stmt, Task.organisatie_eenheid_id, org_ctx)
            return apply_casus_filter(stmt, init_ctx)

        def _leads() -> Select:
            stmt = _hits(Lead, Lead.title, Lead.stage, Lead.description)
            stmt = apply_org_filter(stmt, Lead.organisatie_eenheid_id, org_ctx)
            return apply_initiatief_filter(stmt, Lead.initiatief_id, init_ctx)

        searches: dict[str, Callable[[], Select]] = {
            "corpus_node": _nodes,
            "task": _tasks,
            "person": lambda: _hits(Person, Person.naam, Person.functie, Person.email),
            "organisatie_eenheid": lambda: _hits(
                OrganisatieEenheid,
                OrganisatieEenheid.naam,
                OrganisatieEenheid.type,
                OrganisatieEenheid.beschrijving,
            ),
            "parlementair_item": lambda: _hits(
                ParlementairItem,
                ParlementairItem.titel,
                ParlementairItem.type,
                ParlementairItem.onderwerp,
            ),
            "tag": lambda: _hits(Tag, Tag.name, null(), Tag.description),
            "lead": _leads,
        }
        active = [
            search()
            for name, search in searches.items()
            if not result_types or name in result_types
        ]
        if not active:
            return []

        hits = union_all(*active).subquery("combined")
        result = await self.session.execute(
            select(hits).order_by(hits.c.score.desc()).limit(limit)
        )
        rows = result.all()

        url_map = {
            "corpus_node": "/nodes/{id}",
            "task": "/tasks?task={id}",
            "person": "/people?person={id}",
            "organisatie_eenheid": "/organisatie?eenheid={id}",
            "parlementair_item": "/parlementair?item={id}",
            "tag": "/corpus?tag={id}",
            "lead": "/leads?lead={id}",
        }

        # Build results, converting TipTap JSON descriptions to plain text
        results = []
        for row in rows:
            url = url_map[row.result_type].format(id=row.id)
            description = tiptap_to_plain(row.description)
            results.append(
                {
                    "id": row.id,
                    "result_type": row.result_type,
                    "title": row.title,
                    "subtitle": row.subtitle,
                    "description": description,
                    "score": float(row.score),
                    "highlights": None,
                    "url": url,
                }
            )

        # Generate highlights for rows that have descriptions
        if results:
            ids_with_desc = [(i, r) for i, r in enumerate(results) if r["description"]]
            if ids_with_desc:
                await self._add_highlights(ids_with_desc, query)

        return results

    async def find_similar_nodes(
        self,
        title: str,
        description: str | None = None,
        exclude_node_id: UUID | None = None,
        limit: int = 5,
        org_ctx: OrgContext | None = None,
    ) -> list[dict]:
        """Find nodes with similar titles using trigram similarity + FTS.

        Returns a list of dicts with id, title, node_type, similarity score.
        Requires the pg_trgm extension.
        """
        vector = literal_column(f"{CorpusNode.__tablename__}.search_vector")
        ts_query = func.plainto_tsquery("dutch", title)
        similarity = func.similarity(CorpusNode.title, title)
        # Composite score: trigram similarity on title + optional FTS on description
        combined_score = (
            similarity * 0.7
            + case(
                (vector.op("@@")(ts_query), func.ts_rank(vector, ts_query) * 0.3),
                else_=0.0,
            )
        ).label("combined_score")

        stmt = select(
            CorpusNode.id, CorpusNode.title, CorpusNode.node_type, combined_score
        ).where(similarity > 0.15)
        if exclude_node_id:
            stmt = stmt.where(CorpusNode.id != exclude_node_id)
        stmt = apply_org_filter(stmt, CorpusNode.organisatie_eenheid_id, org_ctx)
        stmt = stmt.order_by(combined_score.desc()).limit(limit)

        rows = (await self.session.execute(stmt)).all()

        return [
            {
                "id": row.id,
                "title": row.title,
                "node_type": row.node_type,
                "similarity": round(float(row.combined_score), 3),
            }
            for row in rows
            if row.combined_score > 0.15
        ]

    async def _add_highlights(
        self, indexed_results: list[tuple[int, dict]], query: str
    ) -> None:
        """Add ts_headline highlights to results that have descriptions."""
        # One query for all of them, not one per result.
        rows = await self.session.execute(
            text("""
                SELECT d.nr, ts_headline(
                    'dutch',
                    d.description,
                    plainto_tsquery('dutch', :query),
                    'StartSel=<mark>,StopSel=</mark>,MaxWords=35,MinWords=15,MaxFragments=2'
                ) AS headline
                FROM unnest(CAST(:descriptions AS text[]))
                    WITH ORDINALITY AS d(description, nr)
            """),
            {
                "descriptions": [r["description"] for _idx, r in indexed_results],
                "query": query,
            },
        )
        for nr, headline in rows:
            if "<mark>" in headline:
                indexed_results[nr - 1][1]["highlights"] = [headline]
