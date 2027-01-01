"""Pydantic schemas for ParlementairItem and SuggestedEdge."""

from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict

from bouwmeester.schema.corpus_node import CorpusNodeResponse


def _nullify_sentinel_date(v: date | None) -> date | None:
    """TK API uses 0001-01-01 as sentinel for missing dates."""
    if v is not None and hasattr(v, "year") and v.year <= 1:
        return None
    return v


NoSentinelDate = Annotated[date | None, BeforeValidator(_nullify_sentinel_date)]


class SuggestedEdgeResponse(BaseModel):
    id: UUID
    parlementair_item_id: UUID
    target_node_id: UUID
    target_node: CorpusNodeResponse | None = None
    edge_type_id: str
    confidence: float
    reason: str | None = None
    status: str
    edge_id: UUID | None = None
    reviewed_at: datetime | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class Oppakker(BaseModel):
    id: UUID
    naam: str

    model_config = ConfigDict(from_attributes=True)


class ParlementairItemResponse(BaseModel):
    id: UUID
    type: str
    zaak_id: str
    zaak_nummer: str
    titel: str
    onderwerp: str
    bron: str
    datum: NoSentinelDate = None
    status: str
    corpus_node_id: UUID | None = None
    indieners: list[str] | None = None
    document_tekst: str | None = None
    document_url: str | None = None
    llm_samenvatting: str | None = None
    matched_tags: list[str] | None = None
    deadline: NoSentinelDate = None
    ministerie: str | None = None
    extra_data: dict | None = None
    imported_at: datetime | None = None
    reviewed_at: datetime | None = None
    created_at: datetime
    suggested_edges: list[SuggestedEdgeResponse] = []
    # The status, with "imported" split up: nieuw, opgepakt or niet_opgepakt.
    stand: str | None = None
    opgepakt_door: Oppakker | None = None

    model_config = ConfigDict(from_attributes=True)


class StukInitiatief(BaseModel):
    id: UUID
    naam: str


class StukLead(BaseModel):
    id: UUID
    title: str


class StukKoppeling(BaseModel):
    """One initiatief or lead a stuk belongs to, as far as the reader sees it."""

    # Of the lead when there is one; empty for a lead without an initiatief.
    initiatief: StukInitiatief | None = None
    lead: StukLead | None = None
    # The search terms that found it; empty when someone linked it by hand.
    termen: list[str] = []
    gekoppeld_op: datetime


class StukResponse(BaseModel):
    """A stuk without its full text, which ``/imports/{id}`` has."""

    id: UUID
    # Fixed per stuk. The id is not: a stuk that waited for the language model
    # gets a new one when it is tried again.
    zaak_id: str
    zaak_nummer: str
    type: str
    soort: str | None = None
    categorie: str | None = None
    titel: str
    onderwerp: str
    bron: str
    datum: NoSentinelDate = None
    deadline: NoSentinelDate = None
    ministerie: str | None = None
    indieners: list[str] = []
    status: str
    llm_samenvatting: str | None = None
    relevantie_score: int | None = None
    document_url: str | None = None
    nieuw_op: datetime
    koppelingen: list[StukKoppeling] = []


class StukkenResponse(BaseModel):
    stukken: list[StukResponse]
    # There is more now: ask again with both values below.
    meer: bool
    volgende_sinds: datetime
    volgende_na_id: UUID | None = None


class ReviewAction(BaseModel):
    """Used when reviewing/approving/rejecting suggested edges."""

    status: str  # "approved" | "rejected"
