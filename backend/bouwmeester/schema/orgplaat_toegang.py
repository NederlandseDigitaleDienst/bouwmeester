"""Schemas for who may read the org plates."""

from uuid import UUID

from pydantic import BaseModel, Field


class OrgPlaatToegangEenheid(BaseModel):
    id: UUID
    naam: str
    # People placed there or below it today.
    personen: int


class OrgPlaatToegangUpdate(BaseModel):
    eenheid_ids: list[UUID] = Field(max_length=200)
