"""Wie zette iets stil, en waarom: koelkast en afgewezen, op beide borden.

Een casus op de RegelReis en een lead op het leadbord kunnen in de koelkast
staan of afgewezen zijn. In beide gevallen hoort erbij wiens keuze dat was:
die van ons, of die van de organisatie. Dat staat als label op het kaartje;
een koelkast van de organisatie heet daar waakvlam.
"""

import enum
from datetime import date

from pydantic import BaseModel, Field, field_validator


class StilstandDoor(enum.StrEnum):
    ons = "ons"
    organisatie = "organisatie"


class Uitkomst(enum.StrEnum):
    """Wat er uit een lead kwam toen hij gesloten werd."""

    initiatief = "initiatief"
    doorverwezen = "doorverwezen"
    doodgelopen = "doodgelopen"
    niet_relevant = "niet_relevant"


UITKOMST_LABELS: dict[str, str] = {
    Uitkomst.initiatief: "Werd een initiatief",
    Uitkomst.doorverwezen: "Doorverwezen",
    Uitkomst.doodgelopen: "Liep dood",
    Uitkomst.niet_relevant: "Niet relevant",
}


class Afwijzing(BaseModel):
    """Afwijzen: waarom, en wiens keuze het was. Beide verplicht."""

    reden: str = Field(..., min_length=1, max_length=2000)
    door: StilstandDoor

    @field_validator("reden", mode="before")
    @classmethod
    def _zonder_witruimte(cls, v: object) -> object:
        # Alleen spaties is geen reden: eerst strippen, dan min_length.
        return v.strip() if isinstance(v, str) else v


class Stilstand(BaseModel):
    """De toelichting bij een lead die naar Koelkast gaat of gesloten wordt.

    In de koelkast zijn reden, door en datum verplicht (routes/leads.py). Bij
    sluiten mag alles leeg blijven; de uitkomst hoort alleen daarbij.
    """

    reden: str | None = Field(None, max_length=2000)
    door: StilstandDoor | None = None
    verwacht_terug: date | None = None
    uitkomst: Uitkomst | None = None

    @field_validator("reden", mode="before")
    @classmethod
    def _leeg_is_geen_reden(cls, v: object) -> object:
        return (v.strip() or None) if isinstance(v, str) else v
