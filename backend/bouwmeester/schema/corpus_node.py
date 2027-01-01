"""Pydantic schemas for CorpusNode."""

import enum
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

if TYPE_CHECKING:
    from bouwmeester.schema.edge import EdgeResponse


class NodeType(enum.StrEnum):
    dossier = "dossier"
    doel = "doel"
    instrument = "instrument"
    beleidskader = "beleidskader"
    maatregel = "maatregel"
    politieke_input = "politieke_input"
    probleem = "probleem"
    effect = "effect"
    beleidsoptie = "beleidsoptie"
    bron = "bron"


# --- Temporal record schemas ---


class NodeTitleRecord(BaseModel):
    id: UUID
    title: str
    geldig_van: date
    geldig_tot: date | None = None

    model_config = ConfigDict(from_attributes=True)


class NodeStatusRecord(BaseModel):
    id: UUID
    status: str
    geldig_van: date
    geldig_tot: date | None = None

    model_config = ConfigDict(from_attributes=True)


# --- CRUD schemas ---

# Stripped first, so a title of only spaces is refused as empty.
NodeTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
]


class CorpusNodeBase(BaseModel):
    title: NodeTitle
    description: str | None = Field(None, max_length=10000)
    node_type: NodeType
    status: str = Field("actief", max_length=50)


InstrumentType = Literal[
    "wetgeving", "subsidie", "voorlichting", "handhaving", "overig"
]


class CorpusNodeCreate(CorpusNodeBase):
    geldig_van: date | None = None  # defaults to today in repository
    # Only meaningful when node_type == "instrument": sets Instrument.type
    # on the auto-created extension row. Ignored for other node types.
    # Defaults to "overig" in NodeService.create when omitted.
    instrument_type: InstrumentType | None = None

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "title": "Woningbouwopgave",
                    "description": "Dossier over de nationale woningbouwopgave",
                    "node_type": "dossier",
                    "status": "actief",
                }
            ]
        }
    )


class CorpusNodeUpdate(BaseModel):
    title: NodeTitle | None = None
    description: str | None = Field(None, max_length=10000)
    status: str | None = Field(None, max_length=50)
    geldig_tot: date | None = None  # to dissolve the node
    wijzig_datum: date | None = None  # effective date of the change


class BeleidskompasProgress(BaseModel):
    completed_steps: int
    total_steps: int


class FinancieelSummary(BaseModel):
    begrotingsjaar: int
    totaal_budget: Decimal
    totaal_gerealiseerd: Decimal


class CorpusNodeResponse(CorpusNodeBase):
    # Override fields without length constraints — response schemas must be
    # able to return data that already exists in the database (e.g. long
    # titles from the parlementaire import).
    title: str
    description: str | None = None
    status: str = "actief"

    id: UUID
    organisatie_eenheid_id: UUID | None = None
    created_by_id: UUID | None = None
    geldig_van: date | None = None
    geldig_tot: date | None = None
    created_at: datetime
    updated_at: datetime | None = None
    edge_count: int | None = None
    beleidskompas_progress: BeleidskompasProgress | None = None
    financieel_summary: FinancieelSummary | None = None

    model_config = ConfigDict(from_attributes=True)


class CorpusNodeWithEdges(CorpusNodeResponse):
    edges_from: list["EdgeResponse"] = []
    edges_to: list["EdgeResponse"] = []
