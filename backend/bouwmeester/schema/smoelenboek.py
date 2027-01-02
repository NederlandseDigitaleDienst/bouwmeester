"""Schemas for the smoelenboek, photos and the name choice."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from bouwmeester.schema.person import Werkgever


class SmoelenboekKring(BaseModel):
    id: UUID
    naam: str
    slug: str


class MijnSmoelenboekResponse(BaseModel):
    kringen: list[SmoelenboekKring]
    toestemmingstekst: str
    toestemmingsversie: str
    heeft_foto: bool
    foto_versie: str | None = None
    toestemming_actueel: bool
    alleen_rol_tonen: bool
    privacykeuze_at: datetime | None = None
    # Ask for a photo in the smoelenboek, until someone closes the question.
    foto_herinnering: bool = False


class PrivacykeuzeUpdate(BaseModel):
    alleen_rol_tonen: bool


class ToestemmingUpdate(BaseModel):
    toestemmingsversie: str


class ZichtbareFotosResponse(BaseModel):
    fotos: dict[str, str]


class SmoelenboekEenheid(BaseModel):
    id: UUID
    naam: str
    type: str
    parent_id: UUID | None = None
    # What it is a part of, in short ("NLDD"), to show behind the name.
    onderdeel_van: str | None = None


class SmoelenboekSamenwerkingsverband(BaseModel):
    id: UUID
    naam: str
    type: str


class SmoelenboekPlaatsing(BaseModel):
    eenheid_id: UUID
    dienstverband: str
    in_dienst_bij: Werkgever | None = None
    functietitel: str | None = None


class SmoelenboekSvbLid(BaseModel):
    id: UUID
    rol: str | None = None


class SmoelenboekPersoon(BaseModel):
    id: UUID
    naam: str
    functie: str | None = None
    foto_versie: str | None = None
    plaatsingen: list[SmoelenboekPlaatsing] = []
    samenwerkingsverbanden: list[SmoelenboekSvbLid] = []


class SmoelenboekResponse(BaseModel):
    kringen: list[SmoelenboekKring]
    kring: SmoelenboekKring | None
    eenheden: list[SmoelenboekEenheid] = []
    samenwerkingsverbanden: list[SmoelenboekSamenwerkingsverband] = []
    personen: list[SmoelenboekPersoon] = []
