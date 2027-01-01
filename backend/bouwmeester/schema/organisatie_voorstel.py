"""Schemas for what an agent proposes for the organisation."""

from datetime import date, datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from bouwmeester.schema.person import Dienstverband

Soort = Literal["plaatsing", "einde_plaatsing", "functie", "leidinggevende"]
VoorstelStatus = Literal["open", "goedgekeurd", "afgewezen"]

# What each kind needs besides the person and the explanation.
_VELDEN: dict[str, set[str]] = {
    "plaatsing": {"eenheid_id", "datum"},
    "einde_plaatsing": {"plaatsing_id", "datum"},
    "functie": {"functie"},
    "leidinggevende": {"eenheid_id", "datum"},
}
_KEUZE = {"eenheid_id", "plaatsing_id", "functie", "datum", "dienstverband"}


class OrganisatieVoorstelCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    soort: Soort
    person_id: UUID
    eenheid_id: UUID | None = None
    plaatsing_id: UUID | None = None
    dienstverband: Dienstverband | None = None
    functie: str | None = Field(None, min_length=1, max_length=200)
    datum: date | None = Field(
        None, description="First day, or the last one for einde_plaatsing"
    )
    toelichting: str = Field(
        min_length=1, max_length=1000, description="Why, in Dutch, for who decides"
    )
    bron_url: str | None = Field(None, max_length=2000, pattern=r"^https://\S+$")

    @model_validator(mode="after")
    def _fits_the_kind(self) -> Self:
        nodig = _VELDEN[self.soort]
        gegeven = {veld for veld in _KEUZE if getattr(self, veld) is not None}
        if ontbreekt := nodig - gegeven:
            raise ValueError(f"{self.soort} vraagt ook {', '.join(sorted(ontbreekt))}")
        mag = nodig | ({"dienstverband"} if self.soort == "plaatsing" else set())
        if teveel := gegeven - mag:
            raise ValueError(f"{self.soort} kent geen {', '.join(sorted(teveel))}")
        return self


class OrganisatieVoorstellenCreate(BaseModel):
    voorstellen: list[OrganisatieVoorstelCreate] = Field(min_length=1, max_length=200)


class OrganisatieVoorstelResponse(BaseModel):
    """A proposal with the names as they are now."""

    id: UUID
    soort: Soort
    status: VoorstelStatus
    person_id: UUID
    person_naam: str
    person_email: str | None
    person_functie: str | None
    eenheid_id: UUID | None
    eenheid_naam: str | None
    # Which of the eenheden with this name.
    eenheid_onder: str | None
    plaatsing_id: UUID | None
    dienstverband: Dienstverband | None
    functie: str | None
    datum: date | None
    # Who manages the eenheid now, when that changes.
    huidige_leidinggevende: str | None = None
    # Whether approving gives someone rights in Bouwmeester.
    geeft_rechten: bool
    toelichting: str
    bron_url: str | None
    ingediend_door: str | None
    created_at: datetime
    besloten_op: datetime | None


class VoorstellenBeslissen(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=500)


class VoorstelUitkomst(BaseModel):
    id: UUID
    gelukt: bool
    # Why not. The proposal then stays open.
    reden: str | None = None
