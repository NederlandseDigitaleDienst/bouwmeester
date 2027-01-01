"""Pydantic schemas for OrganisatieEenheid."""

from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from bouwmeester.schema.person import (
    PersonInEenheidResponse,
    PersonResponse,
    Werkgever,
)

# --- Temporal record schemas ---


class OrgNaamRecord(BaseModel):
    id: UUID
    naam: str
    geldig_van: date
    geldig_tot: date | None = None

    model_config = ConfigDict(from_attributes=True)


class OrgParentRecord(BaseModel):
    id: UUID
    parent_id: UUID
    geldig_van: date
    geldig_tot: date | None = None

    model_config = ConfigDict(from_attributes=True)


class OrgManagerRecord(BaseModel):
    id: UUID
    manager_id: UUID | None = None
    manager: PersonResponse | None = None
    geldig_van: date
    geldig_tot: date | None = None

    model_config = ConfigDict(from_attributes=True)


# --- CRUD schemas ---


class OrganisatieEenheidCreate(BaseModel):
    naam: str = Field(min_length=1, max_length=200)
    type: str = Field(min_length=1, max_length=100)
    parent_id: UUID | None = None
    manager_id: UUID | None = None
    beschrijving: str | None = Field(None, max_length=5000)
    afkorting: str | None = Field(None, max_length=50)
    website: str | None = Field(None, max_length=500)
    kvk_nummer: str | None = Field(None, max_length=20)
    geldig_van: date | None = None  # defaults to today in repository


class OrganisatieEenheidUpdate(BaseModel):
    naam: str | None = Field(None, min_length=1, max_length=200)
    type: str | None = Field(None, min_length=1, max_length=100)
    parent_id: UUID | None = None
    # An eenheid can have more managers. Each is named or taken off one by one;
    # the others stay.
    add_manager_ids: list[UUID] = Field(default=[], max_length=20)
    remove_manager_ids: list[UUID] = Field(default=[], max_length=20)
    beschrijving: str | None = Field(None, max_length=5000)
    afkorting: str | None = Field(None, max_length=50)
    website: str | None = Field(None, max_length=500)
    kvk_nummer: str | None = Field(None, max_length=20)
    geldig_tot: date | None = None  # to dissolve the unit
    wijzig_datum: date | None = None  # effective date of the change


class OrganisatieEenheidResponse(BaseModel):
    id: UUID
    naam: str
    type: str
    parent_id: UUID | None = None
    managers: list[PersonResponse] = []
    beschrijving: str | None = None
    afkorting: str | None = None
    website: str | None = None
    kvk_nummer: str | None = None
    tooi_uri: str | None = None
    tooi_organisatiesoort: str | None = None
    oin: str | None = None
    fte_aantal: int | None = None
    bron: str = "handmatig"
    geldig_van: date | None = None
    geldig_tot: date | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OrganisatieEenheidDetail(OrganisatieEenheidResponse):
    """One org unit by itself."""

    # Who employs the people who are simply in dienst here.
    werkgever: Werkgever | None = None


class OrganisatieEenheidTreeNode(OrganisatieEenheidResponse):
    children: list[OrganisatieEenheidTreeNode] = []
    personen_count: int = 0
    # Everyone in this eenheid or anywhere below it, each person once. Only
    # filled in the whole tree, not when a level is fetched by itself.
    personen_totaal: int | None = None
    # Who is employed in this branch and only works outside it, each person once.
    # Who works here too is in the number above, so the two add up.
    personen_elders: int | None = None
    children_count: int = 0
    has_children: bool = False


class OrganisatieEenheidPersonenGroup(BaseModel):
    eenheid: OrganisatieEenheidResponse
    personen: list[PersonInEenheidResponse]
    children: list[OrganisatieEenheidPersonenGroup] = []

    model_config = ConfigDict(from_attributes=True)


class MijnOrganisatie(BaseModel):
    """An organisation someone belongs to, by where they work or who employs them."""

    id: UUID
    naam: str
    # False for a ministry that only employs them: too large to show whole.
    geheel: bool
    eenheid_ids: list[UUID]
