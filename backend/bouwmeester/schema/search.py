"""Pydantic schemas for omni-search."""

from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel


class SearchResultType(StrEnum):
    corpus_node = "corpus_node"
    task = "task"
    person = "person"
    organisatie_eenheid = "organisatie_eenheid"
    parlementair_item = "parlementair_item"
    tag = "tag"
    lead = "lead"
    initiatief = "initiatief"
    casus = "casus"
    issue = "issue"
    initiatief_update = "initiatief_update"
    opdracht = "opdracht"
    samenwerkingsverband = "samenwerkingsverband"


class SearchResult(BaseModel):
    id: UUID
    result_type: SearchResultType
    title: str
    subtitle: str | None = None
    # Only for an eenheid: what it is a part of, in short ("NLDD").
    onderdeel_van: str | None = None
    description: str | None = None
    score: float
    highlights: list[str] | None = None
    url: str


class SearchResponse(BaseModel):
    results: list[SearchResult]
    # Everything found, also what is left out of `results` by the limit.
    total: int
    # The same per type, for the types in `results`.
    counts: dict[SearchResultType, int] = {}
    query: str


# --- Similar Nodes (A3: Duplicate Detection) ---


class SimilarNodeItem(BaseModel):
    id: UUID
    title: str
    node_type: str
    similarity: float


class SimilarNodesResponse(BaseModel):
    items: list[SimilarNodeItem]
