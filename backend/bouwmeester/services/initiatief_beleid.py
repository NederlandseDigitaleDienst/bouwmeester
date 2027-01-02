"""How initiatieven and Beleid hang together.

An initiatief works on a few nodes. From there the connections lead up to the
goal and down to the problem, and the Kamerstukken about those nodes are for
this initiatief. Everything is read through ``core/visibility.py``, so what the
viewer may not see is in none of the answers.
"""

from collections import defaultdict
from collections.abc import Callable, Iterable
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.edge import Edge
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.initiatief_node import InitiatiefNode, InitiatiefStukWeg
from bouwmeester.models.parlementair_abonnement import (
    SCOPE_INITIATIEF,
    ParlementairAbonnement,
)
from bouwmeester.models.parlementair_item import ParlementairItem, SuggestedEdge
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.schema.initiatief_beleid import (
    InitiatiefOnderwerp,
    InitiatiefStuk,
    InitiatiefStukken,
    OnderwerpKort,
    StukVoorInitiatief,
)
from bouwmeester.services.kamerstuk_soort import (
    CAT_VERGADERING_TERUG,
    CAT_VERGADERING_VOORUIT,
)
from bouwmeester.services.parlementair_alert_service import DREMPEL_HOOG, _relevantie

# The steps of a policy theory, from what is wrong to what should be reached.
# Maatregel and instrument are both means, so neither comes before the other.
_STAP = {
    "probleem": 0,
    "beleidsoptie": 1,
    "maatregel": 2,
    "instrument": 2,
    "effect": 3,
    "doel": 4,
}
# What one can work on. A doel or effect is what comes of it.
WERKT_AAN = ("probleem", "beleidsoptie", "maatregel", "instrument")
# These say that two things have something to do with each other, not that one
# leads to the other.
_GEEN_STAP = ("verwijst_naar", "conflicteert_met", "vervangt")
# News and announcements are for the channels; this list is about the Kamer.
_NIET_UIT_DE_KAMER = ("nieuwsartikel", "bekendmaking")
# Agendas and lists of decisions name everything and are about nothing.
_VERGADERSTUKKEN = (CAT_VERGADERING_TERUG, CAT_VERGADERING_VOORUIT)
NIEUW = timedelta(days=90)
_DAG = func.coalesce(ParlementairItem.datum, func.date(ParlementairItem.created_at))


def _kort(node: Any) -> OnderwerpKort:
    return OnderwerpKort(id=node.id, titel=node.title, node_type=node.node_type)


class _Keten:
    """The connections between the steps, to walk up or down.

    Between two of the same step (an effect that leads to an effect, an instrument
    that carries out a maatregel) the connection itself says which comes first.
    """

    def __init__(self, nodes: dict[UUID, OnderwerpKort], edges: Iterable) -> None:
        self.nodes = nodes
        self._buren: dict[int, dict[UUID, set[UUID]]] = {
            1: defaultdict(set),
            -1: defaultdict(set),
        }
        for a, b, soort in edges:
            if a not in nodes or b not in nodes:
                continue
            terug = self.stap(a) > self.stap(b) or (
                self.stap(a) == self.stap(b) and soort == "vloeit_voort_uit"
            )
            eerst, daarna = (b, a) if terug else (a, b)
            self._buren[1][eerst].add(daarna)
            self._buren[-1][daarna].add(eerst)

    def stap(self, node_id: UUID) -> int:
        return _STAP[self.nodes[node_id].node_type]

    def loop(self, van: UUID, richting: int) -> set[UUID]:
        """Everything further on (1) or further back (-1), without turning
        round: what else leads to the same goal is another story."""
        gezien: set[UUID] = set()
        open_ = [van]
        while open_:
            hier = open_.pop()
            nieuw = self._buren[richting][hier] - gezien
            gezien |= nieuw
            open_.extend(nieuw)
        # A circle of connections comes back to where it began.
        return gezien - {van}

    def sorteer(self, ids: Iterable[UUID]) -> list[OnderwerpKort]:
        """From problem to goal; what leads to something else comes before it."""
        ids = set(ids)

        def plek(i: UUID) -> tuple[int, int, str]:
            stap = self.stap(i)
            ervoor = sum(self.stap(j) == stap for j in self.loop(i, -1) & ids)
            return stap, ervoor, self.nodes[i].titel.casefold()

        return [self.nodes[i] for i in sorted(ids, key=plek)]


async def _laad_keten(db: AsyncSession) -> _Keten:
    nodes = await db.execute(
        select(CorpusNode.id, CorpusNode.title, CorpusNode.node_type).where(
            CorpusNode.node_type.in_(_STAP)
        )
    )
    edges = await db.execute(
        select(Edge.from_node_id, Edge.to_node_id, Edge.edge_type_id).where(
            Edge.edge_type_id.not_in(_GEEN_STAP)
        )
    )
    return _Keten({n.id: _kort(n) for n in nodes}, edges.tuples())


async def keten_van(db: AsyncSession, node_id: UUID) -> list[OnderwerpKort]:
    """From problem to goal, through this node; empty when nothing hangs on it."""
    keten = await _laad_keten(db)
    if node_id not in keten.nodes:
        return []
    rest = keten.loop(node_id, 1) | keten.loop(node_id, -1)
    return keten.sorteer({node_id} | rest) if rest else []


async def onderwerpen_van(
    db: AsyncSession, initiatief_id: UUID
) -> list[InitiatiefOnderwerp]:
    # As the team put them there: what it is for usually comes first.
    ids = list(
        await db.scalars(
            select(InitiatiefNode.node_id)
            .where(InitiatiefNode.initiatief_id == initiatief_id)
            .order_by(InitiatiefNode.created_at, InitiatiefNode.node_id)
        )
    )
    if not ids:
        return []
    keten = await _laad_keten(db)
    return [
        InitiatiefOnderwerp(
            **node.model_dump(),
            doelen=[
                n
                for n in keten.sorteer(keten.loop(node.id, 1))
                if n.node_type == "doel"
            ],
        )
        for node in (keten.nodes[i] for i in ids if i in keten.nodes)
    ]


async def _past_bij(
    db: AsyncSession, *where: ColumnElement[bool]
) -> dict[tuple[UUID, UUID], list[OnderwerpKort]]:
    """Per initiatief and stuk the nodes it is about.

    Proposed by the import and not turned down, or connected by hand.
    """
    voorgesteld = (
        select(
            InitiatiefNode.initiatief_id,
            ParlementairItem.id.label("item_id"),
            CorpusNode.id,
            CorpusNode.title,
            CorpusNode.node_type,
        )
        .join(CorpusNode, CorpusNode.id == InitiatiefNode.node_id)
        .join(SuggestedEdge, SuggestedEdge.target_node_id == CorpusNode.id)
        .join(
            ParlementairItem, ParlementairItem.id == SuggestedEdge.parlementair_item_id
        )
        .where(SuggestedEdge.status != "rejected", *where)
    )
    verbonden = (
        select(
            InitiatiefNode.initiatief_id,
            ParlementairItem.id,
            CorpusNode.id,
            CorpusNode.title,
            CorpusNode.node_type,
        )
        .join(CorpusNode, CorpusNode.id == InitiatiefNode.node_id)
        .join(
            Edge,
            or_(Edge.from_node_id == CorpusNode.id, Edge.to_node_id == CorpusNode.id),
        )
        .join(
            ParlementairItem,
            ParlementairItem.corpus_node_id.in_((Edge.from_node_id, Edge.to_node_id)),
        )
        .where(*where)
    )
    uit: dict[tuple[UUID, UUID], list[OnderwerpKort]] = defaultdict(list)
    for stmt in (voorgesteld, verbonden):
        for row in await db.execute(stmt):
            node = _kort(row)
            rij = uit[(row[0], row[1])]
            if node not in rij:
                rij.append(node)
    return uit


async def _gevonden_op(
    db: AsyncSession, *where: ColumnElement[bool]
) -> tuple[dict[tuple[UUID, UUID], list[str]], set[UUID]]:
    """Per initiatief and stuk the search terms that found it.

    The same line as for a message in Mattermost: a term that is on, and a stuk
    that is relevant enough for that term.  With it the stukken that only
    mention a term in passing.
    """
    rows = await db.execute(
        select(
            ParlementairAbonnement.scope_id,
            ParlementairItem.id,
            ParlementairAbonnement.term,
            ParlementairAbonnement.minimum_relevantie,
            ParlementairAbonnement.uitgezette_categorieen,
            ParlementairItem.extra_data,
            ParlementairItem.titel,
        )
        .join(
            ParlementairTreffer,
            ParlementairTreffer.abonnement_id == ParlementairAbonnement.id,
        )
        .join(
            ParlementairItem,
            ParlementairItem.id == ParlementairTreffer.parlementair_item_id,
        )
        .where(
            ParlementairAbonnement.scope_type == SCOPE_INITIATIEF,
            ParlementairAbonnement.actief.is_(True),
            *where,
        )
        .order_by(ParlementairAbonnement.term)
    )
    uit: dict[tuple[UUID, UUID], list[str]] = defaultdict(list)
    terloops: set[UUID] = set()
    for initiatief_id, item_id, term, minimum, uitgezet, extra, titel in rows:
        extra = extra or {}
        if _relevantie(extra) >= minimum and extra.get("categorie") not in (
            uitgezet or []
        ):
            uit[(initiatief_id, item_id)].append(term)
            if not _gaat_erover(extra, titel):
                terloops.add(item_id)
    return uit, terloops


def _gaat_erover(extra: dict, titel: str) -> bool:
    """Whether a stuk is about it, or only mentions it.

    A beslisnota says the same as the letter it comes with.
    """
    return (
        _relevantie(extra) >= DREMPEL_HOOG
        and extra.get("categorie") not in _VERGADERSTUKKEN
        and not titel.casefold().startswith("beslisnota")
    )


async def stukken_van(
    db: AsyncSession, initiatief_id: UUID, *, limit: int = 50, terloops: bool = False
) -> InitiatiefStukken:
    """What is new from the Kamer for this initiatief, newest first.

    What only mentions a search term is counted and left out, until asked for.
    """
    nieuw = (
        ParlementairItem.type.not_in(_NIET_UIT_DE_KAMER),
        ParlementairItem.status != "rejected",
        _DAG >= (datetime.now(UTC) - NIEUW).date(),
        ParlementairItem.id.not_in(
            select(InitiatiefStukWeg.parlementair_item_id).where(
                InitiatiefStukWeg.initiatief_id == initiatief_id
            )
        ),
    )
    past_bij = await _past_bij(
        db, InitiatiefNode.initiatief_id == initiatief_id, *nieuw
    )
    termen, zijdelings = await _gevonden_op(
        db, ParlementairAbonnement.scope_id == initiatief_id, *nieuw
    )
    zijdelings -= {item_id for _, item_id in past_bij}
    ids = {item_id for _, item_id in past_bij.keys() | termen.keys()}
    gevonden = await _nieuwste_eerst(
        db,
        ids if terloops else ids - zijdelings,
        limit,
        lambda item_id: {
            "past_bij": past_bij.get((initiatief_id, item_id), []),
            "termen": termen.get((initiatief_id, item_id), []),
        },
    )
    gevonden.terloops = 0 if terloops else len(zijdelings)
    return gevonden


async def stukken_over(
    db: AsyncSession, node_id: UUID, *, limit: int = 50
) -> InitiatiefStukken:
    """The Kamerstukken about a node, of any age, newest first."""
    ids = await db.scalars(
        select(SuggestedEdge.parlementair_item_id).where(
            SuggestedEdge.target_node_id == node_id, SuggestedEdge.status != "rejected"
        )
    )
    verbonden = await db.scalars(
        select(ParlementairItem.id).join(
            Edge,
            or_(
                and_(
                    Edge.from_node_id == ParlementairItem.corpus_node_id,
                    Edge.to_node_id == node_id,
                ),
                and_(
                    Edge.to_node_id == ParlementairItem.corpus_node_id,
                    Edge.from_node_id == node_id,
                ),
            ),
        )
    )
    return await _nieuwste_eerst(db, {*ids, *verbonden}, limit)


async def _nieuwste_eerst(
    db: AsyncSession,
    ids: set[UUID],
    limit: int,
    waarom: Callable[[UUID], dict[str, Any]] = lambda _: {},
) -> InitiatiefStukken:
    # Turned down as a whole: it is for nobody, whatever it is connected to.
    hier = and_(ParlementairItem.id.in_(ids), ParlementairItem.status != "rejected")
    totaal = await db.scalar(
        select(func.count()).select_from(ParlementairItem).where(hier)
    )
    rows = await db.execute(
        select(
            ParlementairItem.id,
            ParlementairItem.type,
            ParlementairItem.titel,
            ParlementairItem.onderwerp,
            ParlementairItem.datum,
            ParlementairItem.corpus_node_id,
        )
        .where(hier)
        .order_by(_DAG.desc(), ParlementairItem.id)
        .limit(limit)
    )
    return InitiatiefStukken(
        totaal=totaal or 0,
        stukken=[
            InitiatiefStuk(
                id=row.id,
                type=row.type,
                titel=row.onderwerp or row.titel,
                datum=row.datum,
                node_id=row.corpus_node_id,
                **waarom(row.id),
            )
            for row in rows
        ],
    )


async def initiatieven_van_stuk(
    db: AsyncSession, item_id: UUID
) -> list[StukVoorInitiatief]:
    """Who a stuk is for, and why. What an initiatief clicked away is not for it."""
    dit = (ParlementairItem.id == item_id, ParlementairItem.status != "rejected")
    past_bij = await _past_bij(db, *dit)
    termen, _ = await _gevonden_op(db, *dit)
    ids = {initiatief_id for initiatief_id, _ in past_bij.keys() | termen.keys()}
    weg = set(
        await db.scalars(
            select(InitiatiefStukWeg.initiatief_id).where(
                InitiatiefStukWeg.parlementair_item_id == item_id
            )
        )
    )
    rows = await db.execute(
        select(Initiatief.id, Initiatief.naam)
        .where(Initiatief.id.in_(ids - weg))
        .order_by(Initiatief.naam)
    )
    return [
        StukVoorInitiatief(
            initiatief_id=row.id,
            naam=row.naam,
            past_bij=past_bij.get((row.id, item_id), []),
            termen=termen.get((row.id, item_id), []),
        )
        for row in rows
    ]
