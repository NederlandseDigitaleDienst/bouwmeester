"""What the boxes of an org plate stand for.

A box on a plate stands for an eenheid or a samenwerkingsverband: because
someone said so (``ref`` on the node), or because its name matches exactly one.
``los`` says a box is only a drawing. Everything that matches nothing is an
idea or a product, and stays as it was drawn.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.org_naam import OrganisatieEenheidNaam
from bouwmeester.models.organisatie_eenheid import (
    INTERNAL_EENHEID_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband

VAK_KINDS = {"org", "brand", "group", "card"}
PERSOON_KINDS = {"chip", "mini"}
# What the renderer shows; a node with less is hidden on this plate.
_ZICHTBAAR = 0.3

# Words in front of a name that only say what kind of eenheid it is, longest first.
_SOORTEN = [
    "directoraat-generaal",
    "directoraat generaal",
    "ministerie van",
    "ministerie",
    "directie",
    "afdeling",
    "cluster",
    "bureau",
    "dienst",
    "team",
    "dg",
]


def vak_label(node: dict) -> str:
    """The name on a box, on one line."""
    if node.get("kind") == "card":
        tekst = ""
        for regel in node.get("lines") or []:
            regel = regel.strip()
            if re.search(r"[a-z]-$", tekst) and regel[:1].islower():
                tekst = tekst[:-1] + regel  # a word broken over two lines
            elif tekst.endswith("."):
                tekst += regel  # "code." above "overheid.nl"
            else:
                tekst = f"{tekst} {regel}"
    elif node.get("kind") == "group":
        st = node.get("st") or []
        tekst = st[5] if len(st) > 5 and isinstance(st[5], str) else ""
    else:
        tekst = node.get("label") or ""
    return " ".join(tekst.replace("\u00ad", "").split())


def gewone_letters(naam: str) -> str:
    """Lower case, without accents: Chloë is Chloe."""
    kaal = unicodedata.normalize("NFKD", naam.replace("&", " en ").casefold())
    return " ".join("".join(c for c in kaal if not unicodedata.combining(c)).split())


def _sleutel(naam: str) -> str:
    """Letters and digits only: "DG DOO" and "DGDOO" are the same name."""
    return re.sub(r"[^a-z0-9]", "", naam)


def _zonder_soort(naam: str) -> str:
    for woord in _SOORTEN:
        if naam.startswith(woord + " "):
            return naam[len(woord) + 1 :].strip()
    return naam


def _namen_van(label: str) -> list[str]:
    """What to look for: the whole text, and "Naam (AFK)" as its two halves."""
    uit = [gewone_letters(label)]
    if m := re.fullmatch(r"(.+?)\s*\(([^()]+)\)", label):
        uit += [gewone_letters(m[1]), gewone_letters(m[2])]
    return [n for n in uit if n]


def zelfde_naam(node: dict, e: OrganisatieEenheid) -> bool:
    """Does the box carry the name or abbreviation of this eenheid?"""
    bekend = {
        k
        for naam in (e.naam, e.afkorting or "")
        for n in _namen_van(naam)
        for k in (_sleutel(n), _sleutel(_zonder_soort(n)))
    }
    return bool(
        {_sleutel(_zonder_soort(n)) for n in _namen_van(vak_label(node))} & bekend
    )


def _ref(node: dict, soort: str) -> UUID | None:
    ref = node.get("ref") or ""
    return UUID(ref.split(":", 1)[1]) if ref.startswith(f"{soort}:") else None


def omhullende(nodes: list[dict]) -> dict[str, list[dict]]:
    """node id -> the visible boxes around it, innermost first."""

    def vlak(n: dict) -> float:
        return n["st"][2] * n["st"][3]

    def erin(a: dict, b: dict) -> bool:
        ax, ay, aw, ah = a["st"][:4]
        bx, by, bw, bh = b["st"][:4]
        return (
            ax >= bx - 1
            and ay >= by - 1
            and ax + aw <= bx + bw + 1
            and ay + ah <= by + bh + 1
        )

    zichtbaar = [n for n in nodes if n["st"][4] > _ZICHTBAAR]
    # Smallest first, so the first box found around something is the innermost.
    vakken = sorted((n for n in zichtbaar if n["kind"] in VAK_KINDS), key=vlak)
    return {
        n["id"]: [
            v
            for v in vakken
            if v["id"] != n["id"]
            and erin(n, v)
            and (n["kind"] not in VAK_KINDS or vlak(v) > vlak(n))
        ]
        for n in zichtbaar
    }


@dataclass
class Organisatie:
    """The organisation as it is now, with its names as an index."""

    eenheden: dict[UUID, OrganisatieEenheid]
    beeindigd: dict[UUID, str]
    svbs: dict[UUID, str]
    kinderen: dict[UUID, list[UUID]] = field(default_factory=dict)
    # Three indexes, the surest first: name or abbreviation, the name without
    # "Directie" and the like, and names of the past.
    lagen: list[dict[str, set[UUID]]] = field(default_factory=list)
    svb_namen: dict[str, set[UUID]] = field(default_factory=dict)

    def boven(self, eid: UUID) -> list[UUID]:
        """Every eenheid above this one, nearest first."""
        uit: list[UUID] = []
        huidig = self.eenheden.get(eid)
        while huidig is not None and huidig.parent_id is not None:
            if huidig.parent_id in uit:
                break
            uit.append(huidig.parent_id)
            huidig = self.eenheden.get(huidig.parent_id)
        return uit

    def onder(self, eid: UUID, mogelijk: UUID) -> bool:
        """Is *mogelijk* this eenheid or something below it?"""
        return mogelijk == eid or eid in self.boven(mogelijk)

    def pad(self, eid: UUID | None) -> str:
        if eid is None or eid not in self.eenheden:
            return ""
        ids = [*reversed(self.boven(eid)), eid]
        return " › ".join(
            (e.afkorting or e.naam) if i != eid else e.naam
            for i in ids
            if (e := self.eenheden.get(i)) is not None
        )


async def laad_organisatie(db: AsyncSession) -> Organisatie:
    alle = (await db.execute(select(OrganisatieEenheid))).scalars().all()
    org = Organisatie(
        eenheden={e.id: e for e in alle if e.geldig_tot is None},
        beeindigd={e.id: e.naam for e in alle if e.geldig_tot is not None},
        svbs={
            s.id: s.naam
            for s in (
                await db.execute(
                    select(Samenwerkingsverband).where(
                        or_(
                            Samenwerkingsverband.eind_datum.is_(None),
                            Samenwerkingsverband.eind_datum >= date.today(),
                        )
                    )
                )
            ).scalars()
        },
    )
    kinderen: dict[UUID, list[UUID]] = defaultdict(list)
    exact: dict[str, set[UUID]] = defaultdict(set)
    kaal: dict[str, set[UUID]] = defaultdict(set)
    oud: dict[str, set[UUID]] = defaultdict(set)
    for e in org.eenheden.values():
        if e.parent_id is not None:
            kinderen[e.parent_id].append(e.id)
        for naam in _namen_van(e.naam) + _namen_van(e.afkorting or ""):
            exact[_sleutel(naam)].add(e.id)
            kaal[_sleutel(_zonder_soort(naam))].add(e.id)
    for eid, naam in await db.execute(
        select(OrganisatieEenheidNaam.eenheid_id, OrganisatieEenheidNaam.naam)
    ):
        if eid in org.eenheden:
            oud[_sleutel(gewone_letters(naam))].add(eid)
    svb_namen: dict[str, set[UUID]] = defaultdict(set)
    for sid, naam in org.svbs.items():
        svb_namen[_sleutel(gewone_letters(naam))].add(sid)
    org.kinderen = dict(kinderen)
    org.lagen = [exact, kaal, oud]
    org.svb_namen = svb_namen
    return org


def _zoek(
    org: Organisatie, node: dict, ouder: UUID | None
) -> tuple[UUID | None, list[UUID]]:
    """The one eenheid a box must be, or the ones it could be.

    An exact name decides by itself. Of several with the same name, the one
    below the box around it wins.
    """
    namen = _namen_van(vak_label(node))
    gezien: list[UUID] = []
    for i, laag in enumerate(org.lagen):
        hits: set[UUID] = set()
        for naam in namen:
            hits |= laag.get(_sleutel(_zonder_soort(naam) if i == 1 else naam), set())
        if node["kind"] in ("group", "card"):
            hits = {h for h in hits if org.eenheden[h].type in INTERNAL_EENHEID_TYPES}
        if not hits:
            continue
        dichtbij = {h for h in hits if ouder is not None and org.onder(ouder, h)}
        beste = dichtbij or hits
        if len(beste) == 1:
            return next(iter(beste)), []
        gezien += sorted(
            (h for h in beste if h not in gezien), key=lambda h: org.pad(h)
        )
    return None, gezien[:8]


@dataclass
class Herkend:
    """What the boxes of one plate stand for."""

    eenheid: dict[str, UUID] = field(default_factory=dict)
    svb: dict[str, UUID] = field(default_factory=dict)
    vast: set[str] = field(default_factory=set)
    los: set[str] = field(default_factory=set)
    vervallen: dict[str, UUID] = field(default_factory=dict)
    onbekend: dict[str, list[UUID]] = field(default_factory=dict)

    def dichtstbij(self, rond: list[dict], *, behalve: UUID | None = None):
        """The innermost box that is an eenheid: (node id, eenheid id)."""
        for v in rond:
            eid = self.eenheid.get(v["id"])
            if eid is not None and eid != behalve:
                return v["id"], eid
        return None


def herken(nodes: list[dict], rond: dict[str, list[dict]], org: Organisatie) -> Herkend:
    uit = Herkend()
    vakken = [n for n in nodes if n["id"] in rond and n["kind"] in VAK_KINDS]
    # Outer boxes first: they decide between eenheden with the same name.
    for n in sorted(vakken, key=lambda n: len(rond[n["id"]])):
        nid = n["id"]
        if n.get("los"):
            uit.los.add(nid)
            continue
        if (eid := _ref(n, "eenheid")) is not None:
            uit.vast.add(nid)
            if eid in org.eenheden:
                uit.eenheid[nid] = eid
            else:
                uit.vervallen[nid] = eid
            continue
        if (sid := _ref(n, "svb")) is not None:
            uit.vast.add(nid)
            if sid in org.svbs:
                uit.svb[nid] = sid
            else:
                uit.vervallen[nid] = sid
            continue
        if not vak_label(n):
            uit.los.add(nid)  # a frame without a name says nothing
            continue
        ouder = uit.dichtstbij(rond[nid])
        eid, mogelijk = _zoek(org, n, ouder[1] if ouder else None)
        if eid is not None:
            uit.eenheid[nid] = eid
            continue
        svbs = org.svb_namen.get(_sleutel(gewone_letters(vak_label(n))), set())
        if len(svbs) == 1 and not mogelijk:
            uit.svb[nid] = next(iter(svbs))
            continue
        if n["kind"] == "card" and not mogelijk:
            uit.los.add(nid)
            continue
        uit.onbekend[nid] = mogelijk
    return uit
