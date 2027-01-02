"""Repository for omni full-text search across all entity types."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import (
    UUID as SA_UUID,
)
from sqlalchemy import (
    ColumnElement,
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
from bouwmeester.models.casus import Casus
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.initiatief_update import InitiatiefUpdatePost
from bouwmeester.models.issue import Issue
from bouwmeester.models.lead import Lead
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.person import Person
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.models.tag import Tag
from bouwmeester.models.task import Task
from bouwmeester.repositories.task import apply_casus_filter
from bouwmeester.services.werkgever import onderdeel_van
from bouwmeester.utils.tiptap import tiptap_to_plain

# Every kind of thing keeps this many places among the results, so that fifty
# matching Kamerstukken do not push out the one initiatief.
_PLACES_PER_TYPE = 5

_URLS = {
    "corpus_node": "/nodes/{id}",
    "task": "/tasks?task={id}",
    "person": "/people?person={id}",
    "organisatie_eenheid": "/organisatie?eenheid={id}",
    "parlementair_item": "/parlementair?item={id}",
    "tag": "/corpus?tag={id}",
    "lead": "/leads?lead={id}",
    "initiatief": "/initiatieven/{id}",
    "casus": "/initiatieven/{initiatief_id}/casussen?casus={id}",
    "issue": "/initiatieven/{initiatief_id}/casussen?weergave=backlog&vraag={id}",
    "initiatief_update": "/initiatieven/{initiatief_id}/updates",
    "opdracht": "/opdrachten?opdracht={id}",
    "samenwerkingsverband": "/samenwerkingsverbanden/{id}",
}


@dataclass
class SearchHits:
    """The best results, and how many there are in all."""

    results: list[dict]
    total: int
    # How many there are of each type in `results`.
    counts: dict[str, int]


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
        """The best results of ``search``, without the numbers."""
        hits = await self.search(query, result_types, limit, org_ctx, init_ctx)
        return hits.results

    async def search(
        self,
        query: str,
        result_types: list[str] | None = None,
        limit: int = 50,
        org_ctx: OrgContext | None = None,
        init_ctx: InitiatiefContext | None = None,
    ) -> SearchHits:
        """Search across all entity types using stored tsvector + GIN indexes.

        Taken van een casus alleen binnen de zichtbare initiatieven
        (``init_ctx``), zoals in elke takenlijst.  Geschreven met de modellen,
        niet als ruwe SQL: zo gelden ook hier de regels uit core/visibility.py.
        """
        ts_query = func.plainto_tsquery("dutch", query)
        pattern = f"%{escape_like(query.strip())}%"

        def _hits(
            model: Any,
            title: Any,
            subtitle: Any,
            description: Any,
            initiatief_id: ColumnElement | None = None,
            alias: Any = None,
        ) -> Select:
            """The matches in one table, in the shape they all share."""
            vector = literal_column(f"{model.__tablename__}.search_vector")
            # FTS for stemmed word matching, ILIKE for substring-in-title
            # fallback (handles abbreviations like "JenV" inside "MinJenV").
            # FTS rank dominates; ILIKE-only matches get a low base score so
            # they appear below proper FTS hits.
            in_title = title.ilike(pattern)
            matches = [vector.op("@@")(ts_query), in_title]
            scores = [
                func.ts_rank(vector, ts_query),
                case((in_title, 0.05), else_=0),
            ]
            if alias is not None:
                # Another name for the same thing, such as an afkorting. Typed in
                # full it is what someone means, so it goes above everything.
                in_alias = alias.ilike(pattern)
                matches.append(in_alias)
                scores.append(
                    case(
                        (func.lower(alias) == query.strip().lower(), 1),
                        (in_alias, 0.05),
                        else_=0,
                    )
                )
            return select(
                model.id.label("id"),
                literal(model.__tablename__, String).label("result_type"),
                cast(title, Text).label("title"),
                cast(subtitle, Text).label("subtitle"),
                cast(description, Text).label("description"),
                # Only for the address of what has its place in an initiatief.
                cast(null() if initiatief_id is None else initiatief_id, SA_UUID).label(
                    "initiatief_id"
                ),
                func.greatest(*scores).label("score"),
            ).where(or_(*matches))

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

        def _casussen() -> Select:
            # Without the switch the initiatief does not show its casussen.
            return (
                _hits(
                    Casus,
                    Casus.title,
                    Initiatief.naam,
                    Casus.description,
                    Casus.initiatief_id,
                )
                .join(Initiatief, Initiatief.id == Casus.initiatief_id)
                .where(Initiatief.casussen_enabled.is_(True))
            )

        def _issues() -> Select:
            initiatief_id = func.coalesce(Casus.initiatief_id, Issue.initiatief_id)
            return (
                _hits(
                    Issue,
                    Issue.title,
                    Initiatief.naam,
                    func.coalesce(func.nullif(Issue.toelichting, ""), Issue.antwoord),
                    initiatief_id,
                )
                .outerjoin(Casus, Casus.id == Issue.casus_id)
                .join(Initiatief, Initiatief.id == initiatief_id)
                .where(Initiatief.casussen_enabled.is_(True))
            )

        def _updates() -> Select:
            return _hits(
                InitiatiefUpdatePost,
                InitiatiefUpdatePost.titel,
                Initiatief.naam,
                InitiatiefUpdatePost.body,
                InitiatiefUpdatePost.initiatief_id,
            ).join(Initiatief, Initiatief.id == InitiatiefUpdatePost.initiatief_id)

        def _opdrachten() -> Select:
            # The year: an FCC project has an opdracht of the same name in each.
            stmt = _hits(
                Opdracht,
                Opdracht.titel,
                Opdracht.begrotingsjaar,
                Opdracht.beschrijving,
            )
            return apply_org_filter(stmt, Opdracht.opdrachtgever_id, org_ctx)

        searches: dict[str, Callable[[], Select]] = {
            "corpus_node": _nodes,
            "task": _tasks,
            "person": lambda: _hits(Person, Person.naam, Person.functie, Person.email),
            "organisatie_eenheid": lambda: _hits(
                OrganisatieEenheid,
                OrganisatieEenheid.naam,
                OrganisatieEenheid.type,
                OrganisatieEenheid.beschrijving,
                alias=OrganisatieEenheid.afkorting,
            ),
            "parlementair_item": lambda: _hits(
                ParlementairItem,
                ParlementairItem.titel,
                ParlementairItem.type,
                ParlementairItem.onderwerp,
            ),
            "tag": lambda: _hits(Tag, Tag.name, null(), Tag.description),
            "lead": _leads,
            "initiatief": lambda: _hits(
                Initiatief, Initiatief.naam, null(), Initiatief.beschrijving
            ),
            "casus": _casussen,
            "issue": _issues,
            "initiatief_update": _updates,
            "opdracht": _opdrachten,
            "samenwerkingsverband": lambda: _hits(
                Samenwerkingsverband,
                Samenwerkingsverband.naam,
                Samenwerkingsverband.type,
                Samenwerkingsverband.beschrijving,
            ),
        }
        active = [
            search()
            for name, search in searches.items()
            if not result_types or name in result_types
        ]
        if not active:
            return SearchHits([], 0, {})

        hits = union_all(*active).subquery("combined")
        ranked = select(
            hits,
            func.row_number()
            .over(partition_by=hits.c.result_type, order_by=hits.c.score.desc())
            .label("place"),
            func.count().over(partition_by=hits.c.result_type).label("of_type"),
            func.count().over().label("total"),
        ).subquery("ranked")
        result = await self.session.execute(
            select(ranked)
            .order_by(ranked.c.place > _PLACES_PER_TYPE, ranked.c.score.desc())
            .limit(limit)
        )
        rows = sorted(result.all(), key=lambda row: row.score, reverse=True)

        onder = await onderdeel_van(
            self.session,
            (row.id for row in rows if row.result_type == "organisatie_eenheid"),
        )

        # Build results, converting TipTap JSON descriptions to plain text
        results = []
        for row in rows:
            url = _URLS[row.result_type].format(
                id=row.id, initiatief_id=row.initiatief_id
            )
            description = tiptap_to_plain(row.description)
            results.append(
                {
                    "id": row.id,
                    "result_type": row.result_type,
                    "title": row.title,
                    "subtitle": row.subtitle,
                    "onderdeel_van": onder.get(row.id),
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

        return SearchHits(
            results=results,
            total=rows[0].total if rows else 0,
            counts={row.result_type: row.of_type for row in rows},
        )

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
