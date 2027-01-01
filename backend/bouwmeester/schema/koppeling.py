"""What hangs on a person, an eenheid or a node."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

KoppelingSoort = Literal["initiatief", "lead", "casus", "vraag", "opdracht", "node"]


class Koppeling(BaseModel):
    """One thing that names the person, eenheid or node, to click through to."""

    soort: KoppelingSoort
    id: UUID
    titel: str
    # As what: "verantwoordelijke", "opdrachtnemer", "trekker". Empty when the
    # link itself says it all, such as a lead on a node.
    rollen: list[str] = Field(default_factory=list)
    # Done, closed or cancelled: the screen puts these last.
    afgesloten: bool = False
    # Where a casus or a vraag is opened.
    initiatief_id: UUID | None = None
    begrotingsjaar: int | None = None
    node_type: str | None = None
