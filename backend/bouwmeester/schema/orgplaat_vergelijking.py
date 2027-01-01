"""Schemas for comparing an org plate with the organisation."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from bouwmeester.models.organisatie_eenheid import INTERNAL_EENHEID_TYPES


class Keuze(BaseModel):
    """An eenheid with its place, because names repeat ("Bedrijfsvoering")."""

    id: UUID
    naam: str
    pad: str


class Vak(BaseModel):
    node_id: str
    label: str
    soort: Literal["eenheid", "svb", "los"]
    id: UUID | None = None
    naam: str | None = None
    pad: str | None = None
    # Chosen by someone; otherwise recognised by name.
    vast: bool


class OnbekendVak(BaseModel):
    node_id: str
    label: str
    onder: Keuze | None
    suggesties: list[Keuze]
    type_voorstel: str


class VervallenVak(BaseModel):
    """Linked to something that has ended."""

    node_id: str
    label: str
    naam: str | None


class AnderePlek(BaseModel):
    node_id: str
    eenheid: Keuze
    naar: Keuze
    nu: str | None


class AndereNaam(BaseModel):
    node_id: str
    eenheid: Keuze
    op_plaat: str
    plaat_is_ouder: bool


class Plaatsing(BaseModel):
    id: UUID
    pad: str


class PersoonElders(BaseModel):
    node_id: str
    person_id: UUID
    naam: str
    naar: Keuze
    nu: list[Plaatsing]
    verhuist_van: UUID | None
    # Employed by someone else than the ministry they are drawn in.
    ingehuurd: bool


class OntbrekendeEenheid(BaseModel):
    eenheid: Keuze
    onder: str


class OntbrekendePersoon(BaseModel):
    person_id: UUID
    naam: str
    eenheid: str


class OrgPlaatVergelijking(BaseModel):
    slug: str
    titel: str
    peildatum: date | None
    kan_overnemen: bool
    reden: str | None
    vakken: list[Vak] = []
    onbekend: list[OnbekendVak] = []
    vervallen: list[VervallenVak] = []
    # Eenheden in a box nobody knows yet: their place is compared after that.
    wacht: int = 0
    andere_plek: list[AnderePlek] = []
    andere_naam: list[AndereNaam] = []
    persoon_elders: list[PersoonElders] = []
    eenheid_niet_op_plaat: list[OntbrekendeEenheid] = []
    persoon_niet_op_plaat: list[OntbrekendePersoon] = []


# --- taking over -----------------------------------------------------------


class VakKoppeling(BaseModel):
    """What a box stands for. Without an id: ``los`` is only a drawing,
    ``geen`` forgets the choice, so the name decides again."""

    node_id: str = Field(max_length=200)
    soort: Literal["eenheid", "svb", "los", "geen"]
    id: UUID | None = None


class VakKoppelingen(BaseModel):
    vakken: list[VakKoppeling] = Field(max_length=1000)


class NieuweEenheid(BaseModel):
    node_id: str = Field(max_length=200)
    naam: str = Field(min_length=1, max_length=200)
    type: str

    @field_validator("type")
    @classmethod
    def _intern(cls, v: str) -> str:
        if v not in INTERNAL_EENHEID_TYPES:
            raise ValueError("onbekend soort eenheid")
        return v


class Verplaatsing(BaseModel):
    """The eenheid and the new place as they were on the screen."""

    eenheid_id: UUID
    naar_id: UUID


class Hernoeming(BaseModel):
    eenheid_id: UUID
    naam: str = Field(min_length=1, max_length=200)


class PersoonPlaatsing(BaseModel):
    person_id: UUID
    naar_id: UUID
    ingehuurd: bool = False
    # The placement that ends; empty when this one comes on top.
    verhuist_van: UUID | None = None


class OrgPlaatOvername(BaseModel):
    per: date
    vakken: list[VakKoppeling] = Field(default_factory=list, max_length=1000)
    nieuw: list[NieuweEenheid] = Field(default_factory=list, max_length=200)
    verplaats: list[Verplaatsing] = Field(default_factory=list, max_length=200)
    hernoem: list[Hernoeming] = Field(default_factory=list, max_length=200)
    plaats: list[PersoonPlaatsing] = Field(default_factory=list, max_length=500)


class NietGelukt(BaseModel):
    wat: str
    waarom: str


class OrgPlaatOvernameResultaat(BaseModel):
    gekoppeld: int = 0
    aangemaakt: int = 0
    verplaatst: int = 0
    hernoemd: int = 0
    geplaatst: int = 0
    niet_gelukt: list[NietGelukt] = []
