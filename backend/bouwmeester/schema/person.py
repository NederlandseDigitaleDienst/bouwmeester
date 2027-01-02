"""Pydantic schemas for Person."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

import phonenumbers
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

PHONE_LABELS = {"werk": "Werk", "mobiel": "Mobiel", "prive": "Priv\u00e9"}


def _normalize_email(value: str | None) -> str | None:
    """Store emails lower-case and trimmed.

    Lookups compare case-insensitively, and the unique index is on
    ``lower(email)``, so an address must never enter in another case.
    """
    return value.strip().lower() if value else value


class PersonEmailCreate(BaseModel):
    email: EmailStr
    is_default: bool = False

    normalize_email = field_validator("email")(_normalize_email)


class PersonEmailResponse(BaseModel):
    id: UUID
    email: str
    is_default: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PersonPhoneCreate(BaseModel):
    phone_number: str = Field(min_length=3, max_length=50)
    label: str = Field(max_length=20)
    is_default: bool = False

    @field_validator("phone_number")
    @classmethod
    def normalize_phone_number(cls, v: str) -> str:
        """Parse and normalize to E.164 international format."""
        try:
            parsed = phonenumbers.parse(v, "NL")  # default region NL
        except phonenumbers.NumberParseException as exc:
            raise ValueError(f"Ongeldig telefoonnummer: {exc}") from exc
        if not phonenumbers.is_valid_number(parsed):
            raise ValueError("Ongeldig telefoonnummer")
        return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


class PersonPhoneResponse(BaseModel):
    id: UUID
    phone_number: str
    label: str
    is_default: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PersonBase(BaseModel):
    normalize_email = field_validator("email")(_normalize_email)

    naam: str = Field(min_length=1, max_length=200)
    email: str | None = Field(None, max_length=254)
    functie: str | None = Field(None, max_length=200)
    expertise: str | None = Field(None, max_length=200)
    description: str | None = Field(None, max_length=5000)
    is_agent: bool = False


class PersonCreate(PersonBase):
    pass


class PersonUpdate(BaseModel):
    normalize_email = field_validator("email")(_normalize_email)

    naam: str | None = Field(None, min_length=1, max_length=200)
    email: str | None = Field(None, max_length=254)
    functie: str | None = Field(None, max_length=200)
    expertise: str | None = Field(None, max_length=200)
    description: str | None = Field(None, max_length=5000)
    is_agent: bool | None = None


class PersonResponse(PersonBase):
    """Response schema for person lists — api_key excluded for security."""

    # Override fields without length constraints — response schemas must be
    # able to return data that already exists in the database.
    naam: str
    email: str | None = None
    functie: str | None = None
    expertise: str | None = None
    description: str | None = None

    id: UUID
    is_active: bool
    is_agent: bool
    is_admin: bool = False
    created_at: datetime
    last_seen_at: datetime | None = None
    emails: list[PersonEmailResponse] = []
    phones: list[PersonPhoneResponse] = []
    default_email: str | None = None
    default_phone: str | None = None
    has_api_key: bool = False
    tk_persoon_id: str | None = None
    wikidata_qid: str | None = None
    bron: str = "handmatig"

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode="before")
    @classmethod
    def _handle_unloaded_relations(cls, data):
        """Set empty defaults for unloaded email/phone relationships on ORM objects.

        When a Person is fetched without ``selectinload(Person.emails)``
        or ``selectinload(Person.phones)``, accessing those attributes
        would trigger a lazy load which fails in async context
        (MissingGreenlet).  We detect this via the SQLAlchemy instance
        state and replace the unloaded attributes with safe defaults so
        Pydantic never touches the lazy attribute.
        """
        if not hasattr(data, "__tablename__"):
            return data

        from sqlalchemy.orm.attributes import instance_state

        state = instance_state(data)
        loaded = state.dict

        if "emails" not in loaded or "phones" not in loaded:
            # Pydantic will read the ORM attr → MissingGreenlet.
            # Build a dict from all loaded column attrs, then override
            # the unloaded relationship attrs with safe defaults.
            result = {k: v for k, v in loaded.items() if not k.startswith("_")}
            result["emails"] = loaded.get("emails", [])
            result["phones"] = loaded.get("phones", [])
            # Both cope with a relation that is not loaded.
            result["default_email"] = data.default_email
            result["default_phone"] = data.default_phone
            return result

        return data


class Werkgever(BaseModel):
    """Who employs someone. Filled in only by ``services/werkgever.py``."""

    id: UUID
    naam: str
    # The afkorting, for a list: "ODI".
    kort: str
    # Which color the employer has on every screen; None for one without its own.
    kleur: str | None = None


class PersonInEenheidResponse(PersonResponse):
    """A person in the list of an eenheid, with what they do there."""

    # From the placement.  Whoever comes from a public source has no functie of
    # their own, only this one.
    functietitel: str | None = None
    dienstverband: str | None = None
    in_dienst_bij: Werkgever | None = None


class PersonElders(BaseModel):
    """Someone employed by an eenheid who works in another one."""

    person_id: UUID
    person_naam: str
    functie: str | None = None
    organisatie_eenheid_id: UUID
    organisatie_eenheid_naam: str
    # What it is a part of, in short ("NLDD"), to show behind the name.
    onderdeel_van: str | None = None
    dienstverband: str
    start_datum: date
    eind_datum: date | None = None


class PersonDetailResponse(PersonResponse):
    """Full response for a single person."""

    # What the viewer may do, only in `GET /people/{id}`; the guards in
    # core/authority.py decide again when it happens.
    can_edit: bool | None = None
    can_place: bool | None = None


class ApiKeyResponse(BaseModel):
    """Returned after key rotation (one-time display)."""

    api_key: str
    person_id: UUID


class PersonCreateResponse(PersonDetailResponse):
    """Returned after creating a person.

    For agents, ``api_key`` contains the one-time plaintext key.
    For non-agents, ``api_key`` is always ``None``.
    This is the **only** response type that ever carries the plaintext key.
    """

    api_key: str | None = None


class NodeStakeholderCreate(BaseModel):
    person_id: UUID
    rol: str


class NodeStakeholderUpdate(BaseModel):
    rol: str


class NodeStakeholderResponse(BaseModel):
    id: UUID
    person: PersonResponse
    rol: str

    model_config = ConfigDict(from_attributes=True)


class PersonTaskSummary(BaseModel):
    id: UUID
    title: str
    status: str
    priority: str
    due_date: date | None = Field(None, validation_alias="deadline")

    model_config = ConfigDict(from_attributes=True)


class PersonStakeholderNode(BaseModel):
    node_id: UUID
    node_title: str
    node_type: str
    stakeholder_rol: str


class PersonSummaryResponse(BaseModel):
    open_task_count: int
    done_task_count: int
    open_tasks: list[PersonTaskSummary]
    stakeholder_nodes: list[PersonStakeholderNode]


class PersonMergeRequest(BaseModel):
    source_ids: list[UUID]
    target_id: UUID


class DuplicateCheckHit(BaseModel):
    id: UUID
    naam: str
    email: str | None = None
    functie: str | None = None


Dienstverband = Literal[
    "in_dienst", "op_opdracht", "gedetacheerd", "ingehuurd", "extern"
]

_ANDERE_WERKGEVER = (
    "De organisatie waar iemand in dienst is, als dat niet de eenheid zelf is: "
    "'op opdracht bij een team, in dienst bij ODI'. Geeft geen rechten."
)


class OnboardingRequest(BaseModel):
    naam: str = Field(min_length=1, max_length=200)
    functie: str = Field(min_length=1, max_length=200)
    # Only for who is not placed yet.
    organisatie_eenheid_id: UUID | None = None
    dienstverband: Dienstverband = "in_dienst"
    werkgever_eenheid_id: UUID | None = Field(None, description=_ANDERE_WERKGEVER)


class TeamMetLeiding(BaseModel):
    naam: str
    leidinggevenden: list[str]


class KloptDitResponse(BaseModel):
    functie: str | None
    teams: list[TeamMetLeiding]


class KloptDitRequest(BaseModel):
    functie: str = Field(min_length=1, max_length=200)
    leidinggevende_klopt_niet: bool = False
    # Who it is according to them, in their own words.
    wie_wel: str | None = Field(None, max_length=200)


class OnboardingDismissRequest(BaseModel):
    feature_key: str = Field(min_length=1, max_length=50)
    permanent: bool = False


# What someone does in this eenheid; an empty one is none.
_Functietitel = Annotated[
    str | None,
    StringConstraints(strip_whitespace=True, max_length=200),
    AfterValidator(lambda v: v or None),
]


class PersonOrganisatieCreate(BaseModel):
    organisatie_eenheid_id: UUID
    dienstverband: Dienstverband = "in_dienst"
    werkgever_eenheid_id: UUID | None = Field(None, description=_ANDERE_WERKGEVER)
    functietitel: _Functietitel = None
    start_datum: date
    eind_datum: date | None = None


class PersonOrganisatieUpdate(BaseModel):
    dienstverband: Dienstverband | None = None
    werkgever_eenheid_id: UUID | None = Field(None, description=_ANDERE_WERKGEVER)
    functietitel: _Functietitel = None
    start_datum: date | None = None
    eind_datum: date | None = None

    @field_validator("dienstverband", "start_datum")
    @classmethod
    def _not_empty(cls, value):
        """Leave it out to keep it; these two cannot be made empty."""
        if value is None:
            raise ValueError("Dit veld mag niet leeg zijn.")
        return value


class PersonOrganisatieResponse(BaseModel):
    id: UUID
    person_id: UUID
    organisatie_eenheid_id: UUID
    organisatie_eenheid_naam: str
    # What it is a part of, in short ("NLDD"), to show behind the name.
    onderdeel_van: str | None = None
    dienstverband: str
    # The employer as it was filled in, empty for who is in dienst here. Who
    # employs someone in the end is ``in_dienst_bij``.
    werkgever_eenheid_id: UUID | None = None
    werkgever_naam: str | None = None
    in_dienst_bij: Werkgever | None = None
    functietitel: str | None = None
    bron: str = "handmatig"
    start_datum: date
    eind_datum: date | None = None
    # What the viewer may do with it, only in the list.
    can_change: bool | None = None
    can_end: bool | None = None


class Plaatsing(BaseModel):
    """Where someone works now, for a list of many people."""

    person_id: UUID
    eenheid_id: UUID
    eenheid_naam: str
    # What it is a part of, in short ("NLDD"), to show behind the name.
    onderdeel_van: str | None = None
    dienstverband: str
    in_dienst_bij: Werkgever | None = None
    functietitel: str | None = None
