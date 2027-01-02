"""What hangs on a person, an eenheid or a node, in one list.

A lead names its organisation, so the organisation must lead back to the lead.
These are those ways back. The queries read through the visibility rules
(``core/visibility.py``), so what the viewer may not see is not in the list.
"""

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.permissions import PermissionContext
from bouwmeester.models.casus import Casus
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.initiatief_node import InitiatiefNode
from bouwmeester.models.issue import Issue
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_node import LeadNode
from bouwmeester.models.opdracht import Opdracht, OpdrachtNode
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.schema.koppeling import Koppeling, KoppelingSoort
from bouwmeester.schema.lead_column import AFGEWEZEN_SLUG, DONE_SLUG

_SOORTEN: tuple[KoppelingSoort, ...] = (
    "initiatief",
    "lead",
    "casus",
    "vraag",
    "opdracht",
    "node",
)
_OPDRACHT_DICHT = {"afgerond", "verantwoord", "geannuleerd"}


def _koppeling(ding: Any) -> Koppeling:
    match ding:
        case Initiatief():
            return Koppeling(soort="initiatief", id=ding.id, titel=ding.naam)
        case Lead():
            return Koppeling(
                soort="lead",
                id=ding.id,
                titel=ding.title,
                afgesloten=ding.stage in (DONE_SLUG, AFGEWEZEN_SLUG),
                initiatief_id=ding.initiatief_id,
            )
        case Casus():
            return Koppeling(
                soort="casus",
                id=ding.id,
                titel=ding.title,
                afgesloten=ding.afgewezen_sinds is not None,
                initiatief_id=ding.initiatief_id,
            )
        case Issue():
            return Koppeling(
                soort="vraag",
                id=ding.id,
                titel=ding.title,
                afgesloten=ding.status == "done",
                # A vraag of a casus belongs to the initiatief of that casus.
                initiatief_id=ding.casus.initiatief_id
                if ding.casus
                else ding.initiatief_id,
            )
        case Opdracht():
            return Koppeling(
                soort="opdracht",
                id=ding.id,
                titel=ding.titel,
                afgesloten=ding.status in _OPDRACHT_DICHT,
                begrotingsjaar=ding.begrotingsjaar,
            )
        case CorpusNode():
            return Koppeling(
                soort="node", id=ding.id, titel=ding.title, node_type=ding.node_type
            )
    raise TypeError(type(ding).__name__)


class _Lijst:
    """Collects the rows: one per thing, with every role on it."""

    def __init__(self) -> None:
        self._rijen: dict[tuple[str, UUID], Koppeling] = {}

    def voeg_toe(self, ding: Any, *rollen: str | None) -> None:
        nieuw = _koppeling(ding)
        rij = self._rijen.setdefault((nieuw.soort, nieuw.id), nieuw)
        for rol in rollen:
            if rol and rol not in rij.rollen:
                rij.rollen.append(rol)

    def uitkomst(self) -> list[Koppeling]:
        return sorted(
            self._rijen.values(),
            key=lambda k: (
                _SOORTEN.index(k.soort),
                k.afgesloten,
                -(k.begrotingsjaar or 0),
                k.titel.casefold(),
            ),
        )


async def _met_rol(
    db: AsyncSession, lijst: _Lijst, houder: Any, soorten: Iterable[tuple[str, type]]
) -> None:
    """What the holder (a condition on ResourcePermission) has a role on."""
    for resource_type, model in soorten:
        rows = await db.execute(
            select(model, ResourcePermission.rol)
            .join(ResourcePermission, ResourcePermission.resource_id == model.id)
            .where(ResourcePermission.resource_type == resource_type, houder)
        )
        for ding, rol in rows.all():
            lijst.voeg_toe(ding, rol)


async def van_persoon(
    db: AsyncSession, person_id: UUID, perms: PermissionContext
) -> list[Koppeling]:
    """Nodes and tasks are not in it: the summary of a person has those."""
    lijst = _Lijst()
    for lead in await db.scalars(
        select(Lead).where(
            or_(Lead.assignee_id == person_id, Lead.brought_by_id == person_id)
        )
    ):
        lijst.voeg_toe(
            lead,
            "verantwoordelijke" if lead.assignee_id == person_id else None,
            "aanbrenger" if lead.brought_by_id == person_id else None,
        )
    for vraag in await db.scalars(
        select(Issue)
        .options(selectinload(Issue.casus))
        .where(Issue.assignee_id == person_id)
    ):
        lijst.voeg_toe(vraag, "verantwoordelijke")
    soorten: list[tuple[str, type]] = [
        ("initiatief", Initiatief),
        ("lead", Lead),
        ("casus", Casus),
    ]
    if perms.has_permission("opdracht:read"):
        for opdracht in await db.scalars(
            select(Opdracht).where(Opdracht.verantwoordelijke_id == person_id)
        ):
            lijst.voeg_toe(opdracht, "verantwoordelijke")
        soorten.append(("opdracht", Opdracht))
    await _met_rol(db, lijst, ResourcePermission.person_id == person_id, soorten)
    return lijst.uitkomst()


async def van_eenheid(
    db: AsyncSession, eenheid_id: UUID, perms: PermissionContext
) -> list[Koppeling]:
    """Of this eenheid itself; an eenheid below it has its own list."""
    lijst = _Lijst()
    for lead in await db.scalars(
        select(Lead).where(Lead.organisatie_eenheid_id == eenheid_id)
    ):
        lijst.voeg_toe(lead)
    soorten: list[tuple[str, type]] = [("initiatief", Initiatief)]
    if perms.has_permission("opdracht:read"):
        for opdracht in await db.scalars(
            select(Opdracht).where(
                or_(
                    Opdracht.opdrachtgever_id == eenheid_id,
                    Opdracht.opdrachtnemer_eenheid_id == eenheid_id,
                )
            )
        ):
            lijst.voeg_toe(
                opdracht,
                "opdrachtgever" if opdracht.opdrachtgever_id == eenheid_id else None,
                "opdrachtnemer"
                if opdracht.opdrachtnemer_eenheid_id == eenheid_id
                else None,
            )
        soorten.append(("opdracht", Opdracht))
    if perms.has_permission("node:read"):
        for node in await db.scalars(
            select(CorpusNode).where(CorpusNode.organisatie_eenheid_id == eenheid_id)
        ):
            lijst.voeg_toe(node)
        soorten.append(("corpus_node", CorpusNode))
    await _met_rol(
        db, lijst, ResourcePermission.organisatie_eenheid_id == eenheid_id, soorten
    )
    return lijst.uitkomst()


async def van_node(
    db: AsyncSession, node_id: UUID, perms: PermissionContext
) -> list[Koppeling]:
    lijst = _Lijst()
    for initiatief in await db.scalars(
        select(Initiatief)
        .join(InitiatiefNode, InitiatiefNode.initiatief_id == Initiatief.id)
        .where(InitiatiefNode.node_id == node_id)
    ):
        lijst.voeg_toe(initiatief)
    for lead in await db.scalars(
        select(Lead)
        .join(LeadNode, LeadNode.lead_id == Lead.id)
        .where(LeadNode.node_id == node_id)
    ):
        lijst.voeg_toe(lead)
    if perms.has_permission("opdracht:read"):
        for opdracht in await db.scalars(
            select(Opdracht).where(
                or_(
                    Opdracht.instrument_id == node_id,
                    Opdracht.id.in_(
                        select(OpdrachtNode.opdracht_id).where(
                            OpdrachtNode.node_id == node_id
                        )
                    ),
                )
            )
        ):
            lijst.voeg_toe(opdracht)
    return lijst.uitkomst()
