"""What an initiatief works on in Beleid, and what comes from the Kamer for it."""

from uuid import UUID

from pydantic import BaseModel, Field

from bouwmeester.schema.parlementair_item import NoSentinelDate


class OnderwerpKort(BaseModel):
    id: UUID
    titel: str
    node_type: str


class InitiatiefOnderwerp(OnderwerpKort):
    # Where it leads to, over the connections in Beleid.
    doelen: list[OnderwerpKort] = Field(default_factory=list)


class InitiatiefOnderwerpCreate(BaseModel):
    node_id: UUID


class InitiatiefStuk(BaseModel):
    """A Kamerstuk. In the list of an initiatief with why it is there."""

    id: UUID
    type: str
    titel: str
    datum: NoSentinelDate = None
    # Its own node in Beleid.
    node_id: UUID | None = None
    past_bij: list[OnderwerpKort] = Field(default_factory=list)
    termen: list[str] = Field(default_factory=list)


class InitiatiefStukken(BaseModel):
    stukken: list[InitiatiefStuk]
    # How many there are in all; the list may hold fewer.
    totaal: int
    # Left out because they only mention a search term.
    terloops: int = 0


class StukVoorInitiatief(BaseModel):
    """An initiatief a Kamerstuk is for, and why."""

    initiatief_id: UUID
    naam: str
    past_bij: list[OnderwerpKort] = Field(default_factory=list)
    termen: list[str] = Field(default_factory=list)
