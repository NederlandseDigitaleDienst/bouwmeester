"""Schemas for circles (kringen)."""

from uuid import UUID

from pydantic import BaseModel, Field


class KringCreate(BaseModel):
    naam: str = Field(min_length=1, max_length=200)
    slug: str = Field(min_length=1, max_length=60)


class KringUpdate(BaseModel):
    naam: str = Field(min_length=1, max_length=200)


class KringEenheidCreate(BaseModel):
    organisatie_eenheid_id: UUID
    met_subeenheden: bool = True


class KringSamenwerkingsverbandCreate(BaseModel):
    samenwerkingsverband_id: UUID


class KringEenheidOut(BaseModel):
    organisatie_eenheid_id: UUID
    naam: str
    met_subeenheden: bool


class KringSvbOut(BaseModel):
    samenwerkingsverband_id: UUID
    naam: str


class KringResponse(BaseModel):
    id: UUID
    naam: str
    slug: str
    eenheden: list[KringEenheidOut] = []
    samenwerkingsverbanden: list[KringSvbOut] = []


class MijnKring(BaseModel):
    id: UUID
    naam: str
    slug: str
    eenheid_ids: list[UUID]
    samenwerkingsverband_ids: list[UUID]
