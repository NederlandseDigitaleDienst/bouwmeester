"""Schemas for what an agent proposes for the organisation."""

from datetime import date, datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

from bouwmeester.core.query_utils import normalize_email
from bouwmeester.schema.person import Dienstverband, Werkgever

Soort = Literal[
    "plaatsing",
    "plaatsing_wijzigen",
    "einde_plaatsing",
    "plaatsing_verwijderen",
    "functie",
    "naam",
    "leidinggevende",
    "leidinggevende_weg",
    "email_toevoegen",
    "email_verwijderen",
]
VoorstelStatus = Literal["open", "goedgekeurd", "afgewezen"]

# What each kind needs besides the person and the explanation.
_VELDEN: dict[str, set[str]] = {
    "plaatsing": {"eenheid_id", "datum"},
    "plaatsing_wijzigen": {"plaatsing_id"},
    "einde_plaatsing": {"plaatsing_id", "datum"},
    "plaatsing_verwijderen": {"plaatsing_id"},
    "functie": {"functie"},
    "naam": {"naam"},
    "leidinggevende": {"eenheid_id", "datum"},
    "leidinggevende_weg": {"eenheid_id", "datum"},
    "email_toevoegen": {"email"},
    "email_verwijderen": {"email"},
}
_PLAATSING = {"dienstverband", "werkgever_eenheid_id", "functietitel", "eind_datum"}
_MAG_OOK = {"plaatsing": _PLAATSING, "plaatsing_wijzigen": _PLAATSING | {"datum"}}
_KEUZE = _PLAATSING | set().union(*_VELDEN.values())
# What may be given as null, to make it empty.
_LEEG = {
    "functie": {"functie"},
    "plaatsing_wijzigen": {"werkgever_eenheid_id", "functietitel", "eind_datum"},
}


class OrganisatieVoorstelCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    soort: Soort
    person_id: UUID
    eenheid_id: UUID | None = None
    plaatsing_id: UUID | None = None
    dienstverband: Dienstverband | None = None
    werkgever_eenheid_id: UUID | None = Field(
        None, description="Who employs someone, when that is not the eenheid itself"
    )
    functietitel: str | None = Field(
        None, min_length=1, max_length=200, description="What someone does there"
    )
    functie: str | None = Field(None, min_length=1, max_length=200)
    naam: str | None = Field(None, min_length=1, max_length=200)
    email: EmailStr | None = None
    datum: date | None = Field(
        None, description="First day, or the last one for einde_plaatsing"
    )
    eind_datum: date | None = Field(None, description="Last day of a placement")
    toelichting: str = Field(
        min_length=1, max_length=1000, description="Why, in Dutch, for who decides"
    )
    bron_url: str | None = Field(None, max_length=2000, pattern=r"^https://\S+$")

    @field_validator("email")
    @classmethod
    def _one_spelling(cls, v: str | None) -> str | None:
        return normalize_email(v) if v else v

    @model_validator(mode="after")
    def _fits_the_kind(self) -> Self:
        nodig = _VELDEN[self.soort]
        leeg = _LEEG.get(self.soort, set()) & self.model_fields_set
        gegeven = {v for v in _KEUZE if getattr(self, v) is not None} | leeg
        if ontbreekt := nodig - gegeven:
            raise ValueError(f"{self.soort} vraagt ook {', '.join(sorted(ontbreekt))}")
        if teveel := gegeven - nodig - _MAG_OOK.get(self.soort, set()):
            raise ValueError(f"{self.soort} kent geen {', '.join(sorted(teveel))}")
        if self.soort == "plaatsing_wijzigen" and gegeven == nodig:
            raise ValueError("plaatsing_wijzigen vraagt wat er verandert")
        if (
            self.soort.startswith("plaatsing")
            and self.datum
            and self.eind_datum
            and self.eind_datum < self.datum
        ):
            raise ValueError("eind_datum ligt voor datum")
        return self


class OrganisatieVoorstellenCreate(BaseModel):
    voorstellen: list[OrganisatieVoorstelCreate] = Field(min_length=1, max_length=200)


class AnderePlek(BaseModel):
    """Another placement of the person, that stays as it is."""

    eenheid_naam: str
    # Against the eenheid of the proposal: the same one, below it or above it.
    ligging: Literal["zelfde", "eronder", "erboven", "elders"]


class Beslisser(BaseModel):
    """Someone a proposal is with."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    naam: str


class Ontvanger(Beslisser):
    """Someone a proposal can be handed to."""

    # Whether the notification also arrives as a direct message there.
    mattermost: bool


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
    werkgever_eenheid_id: UUID | None = None
    # Who employs someone in a new placement; a change is in ``wijzigingen``.
    in_dienst_bij: Werkgever | None = None
    functietitel: str | None = None
    functie: str | None
    naam: str | None = None
    email: str | None = None
    datum: date | None
    eind_datum: date | None = None
    # Per field of the placement: what it is and what it becomes, with names.
    wijzigingen: dict[str, tuple[str | None, str | None]] | None = None
    # Who else manages the eenheid, and goes on doing so.
    andere_leidinggevenden: list[str] = []
    # Where else the person stands and stays: leaving a directie for which
    # someone still works in a team is not leaving it.
    andere_plekken: list[AnderePlek] = []
    # Whether approving gives someone rights in Bouwmeester.
    geeft_rechten: bool
    # Whether someone can log in with this address right away. Only for who decides.
    op_toegangslijst: bool | None = None
    # Only for a super admin: who else decides on it now, and who could.
    ligt_bij: Beslisser | None = None
    kan_naar: list[Ontvanger] = []
    toelichting: str
    bron_url: str | None
    ingediend_door: str | None
    created_at: datetime
    besloten_op: datetime | None


class VoorstellenBeslissen(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=500)


class VoorstellenDoorgeven(VoorstellenBeslissen):
    # Empty takes them back.
    person_id: UUID | None


class VoorstelUitkomst(BaseModel):
    id: UUID
    gelukt: bool
    # Why not. The proposal then stays open.
    reden: str | None = None
