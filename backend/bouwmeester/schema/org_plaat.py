"""Schemas for org plates. The node and edge shapes match
``frontend/src/types/orgplaat.ts``; the stored layout adds ``ref``."""

import re
from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

NodeKind = Literal["org", "brand", "group", "card", "chip", "mini", "money"]
EdgeKind = Literal["opdracht", "geld", "geld2", "sturing"]

_REF = re.compile(r"^(person|eenheid|svb):[0-9a-f-]{36}$")
# A path template: SVG path commands and numbers outside braces, and inside
# braces only A./B. box fields, numbers and arithmetic. The frontend
# evaluates it without eval; this check keeps anything else out of storage.
_PATH_OUTSIDE = re.compile(r"^[MLHVZCSQTAmlhvzcsqta0-9.,\s\-]*$")
# Every token can be read in one way only (a number runs to its last digit):
# otherwise a long number followed by a wrong character backtracks for days.
_PATH_INSIDE = re.compile(r"^(?:[AB]\.[xywh]|\d+(?:\.\d+)?(?![\d.])|[-+*/()\s])+$")


def check_path_template(path: str) -> str:
    if len(path) > 500:
        raise ValueError("pad te lang")
    buiten = re.sub(r"\{[^{}]*\}", "0", path)
    if "{" in buiten or "}" in buiten or not _PATH_OUTSIDE.match(buiten):
        raise ValueError(f"ongeldig pad: {path!r}")
    for expr in re.findall(r"\{([^{}]*)\}", path):
        if not _PATH_INSIDE.match(expr):
            raise ValueError(f"ongeldige expressie in pad: {expr!r}")
    return path


class LayoutNode(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    kind: NodeKind
    layer: Literal["org", "top"]
    st: list[Any] = Field(min_length=5, max_length=8)
    tone: str | None = Field(None, max_length=40)
    label: str | None = Field(None, max_length=300)
    dash: bool | None = None
    lines: list[str] | None = Field(None, max_length=6)
    dashed: bool | None = None
    emp: str | None = Field(None, max_length=40)
    extra: str | None = Field(None, max_length=60)
    abd: bool | None = None
    ref: str | None = None
    # Someone said this box is only a drawing, not an eenheid.
    los: bool | None = None

    @field_validator("st")
    @classmethod
    def _st(cls, v: list[Any]) -> list[Any]:
        for x in v[:5]:
            if not isinstance(x, int | float) or isinstance(x, bool):
                raise ValueError("de eerste vijf waarden van st zijn getallen")
        for x in v[5:]:
            if not isinstance(x, str | dict):
                raise ValueError("st na de vijfde waarde: tekst of object")
        return v

    @field_validator("ref")
    @classmethod
    def _ref(cls, v: str | None) -> str | None:
        if v is not None and not _REF.match(v):
            raise ValueError("ref is person:, eenheid: of svb: met een uuid")
        return v


class LayoutEdge(BaseModel):
    from_: str = Field(alias="from", min_length=1, max_length=200)
    to: str = Field(min_length=1, max_length=200)
    kind: EdgeKind
    label: str | None = Field(None, max_length=200)
    path: str | None = None

    model_config = {"populate_by_name": True}

    @field_validator("path")
    @classmethod
    def _path(cls, v: str | None) -> str | None:
        return check_path_template(v) if v else v


class Layout(BaseModel):
    nodes: list[LayoutNode] = Field(max_length=3000)
    edges: list[LayoutEdge] = Field(default_factory=list, max_length=3000)

    @field_validator("nodes")
    @classmethod
    def _unique(cls, v: list[LayoutNode]) -> list[LayoutNode]:
        seen: set[str] = set()
        for n in v:
            if n.id in seen:
                raise ValueError(f"dubbele node-id: {n.id}")
            seen.add(n.id)
        return v


_SLUG = r"^[a-z0-9]+(-[a-z0-9]+)*$"


class OrgPlaatBase(BaseModel):
    nav: str = Field(min_length=1, max_length=60)
    titel: str = Field(min_length=1, max_length=200)
    bijschrift: str = Field("", max_length=4000)
    bijschrift_abd: str | None = Field(None, max_length=4000)
    viewbox_hoogte: int = Field(ge=100, le=10000)
    layout: Layout
    kring_id: UUID | None = None
    volgorde: int = 0


class OrgPlaatCreate(OrgPlaatBase):
    slug: str = Field(pattern=_SLUG, max_length=60)
    soort: Literal["gedateerd", "scenario"]
    peildatum: date | None = None


class OrgPlaatUpdate(BaseModel):
    nav: str | None = Field(None, min_length=1, max_length=60)
    titel: str | None = Field(None, min_length=1, max_length=200)
    bijschrift: str | None = Field(None, max_length=4000)
    bijschrift_abd: str | None = Field(None, max_length=4000)
    viewbox_hoogte: int | None = Field(None, ge=100, le=10000)
    layout: Layout | None = None
    kring_id: UUID | None = None
    volgorde: int | None = None
    correctie_notitie: str | None = Field(None, max_length=1000)
    # What changed, kept with the version (optional; a frozen plate uses
    # correctie_notitie, which is required there).
    notitie: str | None = Field(None, max_length=1000)
    # layout_sha256 of the plate the change was made on; 409 when it moved on.
    basis_sha256: str | None = Field(None, max_length=64)

    @field_validator(
        "nav", "titel", "bijschrift", "viewbox_hoogte", "layout", "volgorde"
    )
    @classmethod
    def _niet_leeg(cls, v: Any) -> Any:
        # Leaving a field out keeps it; null would be stored.
        if v is None:
            raise ValueError("mag niet null zijn")
        return v


class OrgPlaatNieuw(BaseModel):
    """A new dated plate as a copy of the newest one, which then freezes."""

    slug: str = Field(pattern=_SLUG, max_length=60)
    peildatum: date
    nav: str = Field(min_length=1, max_length=60)
    titel: str = Field(min_length=1, max_length=200)


class OrgPlaatHistorie(BaseModel):
    """An earlier state of a plate, from the git history of nldd-org."""

    datum: datetime
    notitie: str | None = Field(None, max_length=1000)
    nav: str = Field(min_length=1, max_length=60)
    titel: str = Field(min_length=1, max_length=200)
    bijschrift: str = Field("", max_length=4000)
    bijschrift_abd: str | None = Field(None, max_length=4000)
    viewbox_hoogte: int = Field(ge=100, le=10000)
    layout: Layout


class OrgPlaatImportItem(OrgPlaatCreate):
    bevroren: bool = False
    # Oldest first. Imported as versions, never as the current state.
    geschiedenis: list[OrgPlaatHistorie] = Field(default_factory=list, max_length=500)


class OrgPlaatImport(BaseModel):
    platen: list[OrgPlaatImportItem] = Field(max_length=200)
    # node id -> person id: links chips (and team minis) to Bouwmeester people.
    koppelingen: dict[str, UUID] = Field(default_factory=dict)
    kring_id: UUID | None = None


class OrgPlaatImportResultaat(BaseModel):
    versies: int = 0
    aangemaakt: list[str] = []
    bijgewerkt: list[str] = []
    ongewijzigd: list[str] = []
    bevroren_overgeslagen: list[str] = []
    gekoppelde_nodes: int = 0
    ongekoppelde_personen: int = 0


class OrgPlaatNaamSuggestie(BaseModel):
    person_id: UUID
    naam: str


class OrgPlaatNaam(BaseModel):
    """A name on the plates (chip or team pill), with its link if any."""

    node_id: str
    label: str
    rol: str | None = None
    platen: list[str]
    person_id: UUID | None = None
    person_naam: str | None = None
    suggesties: list[OrgPlaatNaamSuggestie] = []
    # One suggestion, and it fits more than the first name.
    zeker: bool = False


class OrgPlaatKoppelingen(BaseModel):
    # node id -> person id, or null to remove the link.
    koppelingen: dict[str, UUID | None] = Field(max_length=1000)


class OrgPlaatKoppelResultaat(BaseModel):
    gekoppelde_nodes: int
    platen: int


class OrgPlaatVersieItem(BaseModel):
    id: UUID
    gemaakt_op: datetime
    notitie: str | None
    bron: str
    door: str | None = None


class OrgPlaatVersieDetail(OrgPlaatVersieItem):
    nav: str
    titel: str
    bijschrift: str
    bijschrift_abd: str | None
    viewbox_hoogte: int
    layout: dict


class OrgPlaatStored(OrgPlaatCreate):
    """The stored plate, for the editor."""

    id: UUID
    bevroren_at: datetime | None = None
    layout_sha256: str


# --- resolved for the renderer -------------------------------------------


class OrgPlaatNodeOut(BaseModel):
    id: str
    kind: str
    layer: str
    st: list[Any]
    tone: str | None = None
    label: str | None = None
    dash: bool | None = None
    lines: list[str] | None = None
    dashed: bool | None = None
    emp: str | None = None
    extra: str | None = None
    abd: bool | None = None
    person_id: UUID | None = None


class OrgPlaatEdgeOut(BaseModel):
    from_: str = Field(serialization_alias="from")
    to: str
    kind: str
    label: str | None = None
    path: str | None = None


class OrgPlaatZonderPlek(BaseModel):
    person_id: UUID
    naam: str


class OrgPlaatOut(BaseModel):
    id: UUID
    slug: str
    soort: str
    peildatum: date | None
    nav: str
    titel: str
    bijschrift: str
    bijschrift_abd: str | None
    viewbox_hoogte: int
    bevroren_at: datetime | None
    nodes: list[OrgPlaatNodeOut]
    edges: list[OrgPlaatEdgeOut]
    zonder_plek: list[OrgPlaatZonderPlek] = []


class OrgPlatenResponse(BaseModel):
    platen: list[OrgPlaatOut]
    kan_bewerken: bool
