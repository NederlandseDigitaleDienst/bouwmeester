"""Pydantic schemas for LeadColumn (per-initiatief funnel-kolommen)."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from bouwmeester.schema.kleuren import check_kleur

# Default columns inserted for every initiatief; also the fallback set used
# by orphan-leads (initiatief_id IS NULL) and as a frontend loading fallback.
DEFAULT_COLUMNS: list[dict] = [
    {
        "slug": "inbox",
        "name": "Inbox",
        "color": "lintblauw",
        "is_active_stage": False,
        "is_public_visible": False,
    },
    {
        "slug": "verkennen",
        "name": "Verkennen",
        "color": "hemelblauw",
        "is_active_stage": True,
        "is_public_visible": False,
    },
    {
        "slug": "eerste_gesprek",
        "name": "Eerste gesprek",
        "color": "geel",
        "is_active_stage": True,
        "is_public_visible": True,
    },
    {
        "slug": "interne_check",
        "name": "Interne check",
        "color": "oranje",
        "is_active_stage": True,
        "is_public_visible": True,
    },
    {
        "slug": "follow_up",
        "name": "Follow-up",
        "color": "paars",
        "is_active_stage": True,
        "is_public_visible": True,
    },
    {
        "slug": "in_the_pocket",
        "name": "In the pocket",
        "color": "success",
        "is_active_stage": False,
        "is_public_visible": True,
    },
    {
        "slug": "koelkast",
        "name": "Koelkast",
        "color": "neutral",
        "is_active_stage": False,
        "is_public_visible": False,
    },
]

# De kolommen die een lead met een casus volgt (services/lead_volgt_casus.py).
KOELKAST_SLUG = "koelkast"
DONE_SLUG = "done"
AFGEWEZEN_SLUG = "afgewezen"
# In deze kolommen hoort een toelichting: wie zette hem hier, en waarom.
STILSTAND_SLUGS: frozenset[str] = frozenset({KOELKAST_SLUG, AFGEWEZEN_SLUG})

# Komen erbij zodra een initiatief met casussen werkt. Geen standaardkolommen:
# een initiatief zonder casussen houdt zijn bord zoals het is.
CASUS_COLUMNS: list[dict] = [
    {
        "slug": DONE_SLUG,
        "name": "Done",
        "color": "groen",
        "is_active_stage": False,
        # Niet publiek: een lead komt hier vanzelf, en wat vanzelf gaat mag
        # niets openbaar maken. De eigenaar kan de kolom zelf openzetten.
        "is_public_visible": False,
    },
    {
        "slug": AFGEWEZEN_SLUG,
        "name": "Afgewezen",
        "color": "critical",
        "is_active_stage": False,
        "is_public_visible": False,
    },
]

DEFAULT_SLUGS: frozenset[str] = frozenset(c["slug"] for c in DEFAULT_COLUMNS)
DEFAULT_ACTIVE_SLUGS: frozenset[str] = frozenset(
    c["slug"] for c in DEFAULT_COLUMNS if c["is_active_stage"]
)
DEFAULT_PUBLIC_SLUGS: frozenset[str] = frozenset(
    c["slug"] for c in DEFAULT_COLUMNS if c["is_public_visible"]
)


class LeadColumnCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(description="One of NLDD_COLORS.")
    is_active_stage: bool = True
    is_public_visible: bool = False

    _validate_color = field_validator("color")(check_kleur)


class LeadColumnUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    color: str | None = Field(None, description="One of NLDD_COLORS.")
    is_active_stage: bool | None = None
    is_public_visible: bool | None = None

    _validate_color = field_validator("color")(check_kleur)


class LeadColumnReorder(BaseModel):
    column_ids: list[UUID] = Field(min_length=1)


class LeadColumnResponse(BaseModel):
    id: UUID
    initiatief_id: UUID
    name: str
    slug: str
    sort_order: int
    color: str
    is_active_stage: bool
    is_public_visible: bool
    lead_count: int = 0
    created_at: datetime
    updated_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)
