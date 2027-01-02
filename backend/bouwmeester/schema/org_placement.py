"""Pydantic schemas for org placement requests."""

import enum
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from bouwmeester.schema.person import Dienstverband, Werkgever


class PlacementStatus(enum.StrEnum):
    pending = "pending"
    approved = "approved"
    denied = "denied"


class OrgPlacementRequestCreate(BaseModel):
    organisatie_eenheid_id: UUID
    dienstverband: Dienstverband = "in_dienst"
    werkgever_eenheid_id: UUID | None = None


class OrgPlacementRequestUpdate(BaseModel):
    organisatie_eenheid_id: UUID
    # Left out: what was asked stays.
    dienstverband: Dienstverband | None = None
    werkgever_eenheid_id: UUID | None = None


class OrgPlacementRequestDecision(BaseModel):
    status: PlacementStatus


class OrgPlacementRequestResponse(BaseModel):
    id: UUID
    person_id: UUID
    person_naam: str
    organisatie_eenheid_id: UUID
    eenheid_naam: str
    # What it is a part of, in short ("NLDD"), to show behind the name.
    onderdeel_van: str | None = None
    dienstverband: str
    werkgever_eenheid_id: UUID | None = None
    in_dienst_bij: Werkgever | None = None
    status: str
    requested_at: datetime
    decided_at: datetime | None = None
    decided_by: UUID | None = None

    model_config = ConfigDict(from_attributes=True)
