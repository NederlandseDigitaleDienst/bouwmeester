"""Pydantic schemas for Edge."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from bouwmeester.schema.corpus_node import CorpusNodeResponse


class EdgeBase(BaseModel):
    from_node_id: UUID
    to_node_id: UUID
    edge_type_id: str = Field(max_length=100)
    weight: float = 1.0
    description: str | None = Field(None, max_length=2000)


class EdgeCreate(EdgeBase):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "from_node_id": "00000000-0000-0000-0000-000000000001",
                    "to_node_id": "00000000-0000-0000-0000-000000000002",
                    "edge_type_id": "draagt_bij_aan",
                    "description": "Dit instrument draagt bij aan het doel",
                }
            ]
        }
    )

    @model_validator(mode="after")
    def _two_nodes(self) -> EdgeCreate:
        if self.from_node_id == self.to_node_id:
            raise ValueError("Een onderwerp kan niet met zichzelf verbonden worden.")
        return self


class EdgeUpdate(BaseModel):
    weight: float | None = None
    description: str | None = Field(None, max_length=2000)
    edge_type_id: str | None = Field(None, max_length=100)


class EdgeResponse(EdgeBase):
    # Override fields without length constraints — response schemas must be
    # able to return data that already exists in the database.
    edge_type_id: str
    description: str | None = None

    id: UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class EdgeWithNodes(EdgeResponse):
    from_node: CorpusNodeResponse
    to_node: CorpusNodeResponse
