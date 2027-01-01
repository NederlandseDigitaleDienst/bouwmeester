"""Compare an org plate with the organisation in Bouwmeester.

A box on a plate stands for an eenheid or a samenwerkingsverband: because
someone said so (``ref`` on the node), or because its name matches exactly one.
``los`` says a box is only a drawing. Where a box lies inside another says what
hangs under what, and a name inside a box says who works there. This module
reads those statements and lists where the organisation says something else. It
changes nothing; ``api/routes/orgplaat_vergelijking.py`` applies what someone
picked.

A card is often a project or a product ("RegelRecht"), so a card that matches
nothing is a drawing, not a question. And the dot of a person says who employs
them while the box says who steers: someone of ODI in a box of the NLDD works
there and stays employed where they are.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.org_naam import OrganisatieEenheidNaam
from bouwmeester.models.org_plaat import OrgPlaat
from bouwmeester.models.organisatie_eenheid import (
    INTERNAL_EENHEID_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.schema.orgplaat_vergelijking import (
    AndereNaam,
    AnderePlek,
    Keuze,
    OnbekendVak,
    OntbrekendeEenheid,
    OntbrekendePersoon,
    OrgPlaatVergelijking,
    PersoonElders,
    Plaatsing,
    Vak,
    VervallenVak,
)
from bouwmeester.services.orgplaat_service import person_ref

VAK_KINDS = {"org", "brand", "group", "card"}
_PERSOON_KINDS = {"chip", "mini"}
# What the renderer shows; a node with less is hidden on this plate.
_ZICHTBAAR = 0.3

# Words that say what kind of eenheid it is, longest first.
_SOORTEN = [
    ("directoraat-generaal", "directoraat_generaal"),
    ("directoraat generaal", "directoraat_generaal"),
    ("ministerie van", "ministerie"),
    ("ministerie", "ministerie"),
    ("directie", "directie"),
    ("afdeling", "afdeling"),
    ("cluster", "cluster"),
    ("bureau", "bureau"),
    ("dienst", "dienst"),
    ("team", "team"),
    ("dg", "directoraat_generaal"),
]
_ONDER = {
    "ministerie": "directie",
    "directoraat_generaal": "directie",
    "directie": "afdeling",
    "dienst": "afdeling",
}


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


def _norm(naam: str) -> str:
    kaal = unicodedata.normalize("NFKD", naam.replace("&", " en ").casefold())
    return " ".join("".join(c for c in kaal if not unicodedata.combining(c)).split())


def _sleutel(naam: str) -> str:
    """Letters and digits only: "DG DOO" and "DGDOO" are the same name."""
    return re.sub(r"[^a-z0-9]", "", naam)


def _zonder_soort(naam: str) -> str:
    for woord, _ in _SOORTEN:
        if naam.startswith(woord + " "):
            return naam[len(woord) + 1 :].strip()
    return naam


def _namen_van(label: str) -> list[str]:
    """What to look for: the whole text, and "Naam (AFK)" as its two halves."""
    uit = [_norm(label)]
    if m := re.fullmatch(r"(.+?)\s*\(([^()]+)\)", label):
        uit += [_norm(m[1]), _norm(m[2])]
    return [n for n in uit if n]


def soort_voor(label: str, ouder_type: str | None) -> str:
    """The likely type of a new eenheid: its own name says it, else its place."""
    naam = _norm(label)
    for woord, soort in _SOORTEN:
        if naam == woord or naam.startswith(woord + " "):
            return soort
    return _ONDER.get(ouder_type or "", "team")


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
            oud[_sleutel(_norm(naam))].add(eid)
    svb_namen: dict[str, set[UUID]] = defaultdict(set)
    for sid, naam in org.svbs.items():
        svb_namen[_sleutel(_norm(naam))].add(sid)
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
        svbs = org.svb_namen.get(_sleutel(_norm(vak_label(n))), set())
        if len(svbs) == 1 and not mogelijk:
            uit.svb[nid] = next(iter(svbs))
            continue
        if n["kind"] == "card" and not mogelijk:
            uit.los.add(nid)
            continue
        uit.onbekend[nid] = mogelijk
    return uit


def waarom_niet(plaat: OrgPlaat, nieuwste: date | None) -> str | None:
    """Why nothing of this plate can be taken over, or None."""
    if plaat.soort != "gedateerd":
        return "Dit is een voorstel. Alleen een gedateerde plaat zegt hoe het is."
    if nieuwste is not None and (plaat.peildatum or date.min) < nieuwste:
        return "Er is een nieuwere plaat. Vergelijk die met de organisatie."
    if plaat.peildatum is not None and plaat.peildatum > date.today():
        return (
            "Deze plaat gaat over een latere datum. Een verandering gaat meteen "
            "in, dus overnemen kan vanaf die dag."
        )
    return None


async def _personen(
    db: AsyncSession, nodes: list[dict], rond: dict[str, list[dict]]
) -> dict[str, Person]:
    """node id -> person: linked, or the only one with this full name."""
    chips = [n for n in nodes if n["id"] in rond and n["kind"] in _PERSOON_KINDS]
    ids = {pid for n in chips if (pid := person_ref(n)) is not None}
    namen = {
        " ".join(n["label"].split())
        for n in chips
        if person_ref(n) is None and len((n.get("label") or "").split()) > 1
    }
    if not ids and not namen:
        return {}
    rows = (
        (
            await db.execute(
                select(Person).where(
                    Person.is_active.is_(True),
                    or_(Person.id.in_(ids), Person.naam.in_(namen)),
                )
            )
        )
        .scalars()
        .all()
    )
    op_id = {p.id: p for p in rows}
    op_naam: dict[str, list[Person]] = defaultdict(list)
    for p in rows:
        op_naam[p.naam].append(p)
    uit: dict[str, Person] = {}
    for n in chips:
        pid = person_ref(n)
        if pid is not None:
            if pid in op_id:
                uit[n["id"]] = op_id[pid]
            continue
        gelijk = op_naam.get(" ".join((n.get("label") or "").split()), [])
        if len(gelijk) == 1:
            uit[n["id"]] = gelijk[0]
    return uit


async def vergelijk(db: AsyncSession, plaat: OrgPlaat) -> OrgPlaatVergelijking:
    nodes = plaat.layout.get("nodes", [])
    op_id = {n["id"]: n for n in nodes}
    rond = omhullende(nodes)
    org = await laad_organisatie(db)
    h = herken(nodes, rond, org)
    nieuwste = await db.scalar(
        select(func.max(OrgPlaat.peildatum)).where(
            OrgPlaat.soort == "gedateerd", OrgPlaat.peildatum <= date.today()
        )
    )
    reden = waarom_niet(plaat, nieuwste)

    def keuze(eid: UUID) -> Keuze:
        return Keuze(id=eid, naam=org.eenheden[eid].naam, pad=org.pad(eid))

    uit = OrgPlaatVergelijking(
        slug=plaat.slug,
        titel=plaat.titel,
        peildatum=plaat.peildatum,
        kan_overnemen=reden is None,
        reden=reden,
    )

    for nid in (*h.eenheid, *h.svb, *h.los):
        label = vak_label(op_id[nid])
        if nid in h.los and not label:
            continue
        eid, sid = h.eenheid.get(nid), h.svb.get(nid)
        uit.vakken.append(
            Vak(
                node_id=nid,
                label=label,
                soort="eenheid" if eid else "svb" if sid else "los",
                id=eid or sid,
                naam=org.eenheden[eid].naam if eid else org.svbs[sid] if sid else None,
                pad=org.pad(eid) if eid else None,
                vast=nid in h.vast or bool(op_id[nid].get("los")),
            )
        )
    uit.vakken.sort(key=lambda v: v.label.casefold())

    for nid, mogelijk in h.onbekend.items():
        ouder = h.dichtstbij(rond[nid])
        uit.onbekend.append(
            OnbekendVak(
                node_id=nid,
                label=vak_label(op_id[nid]),
                onder=keuze(ouder[1]) if ouder else None,
                suggesties=[keuze(m) for m in mogelijk],
                type_voorstel=soort_voor(
                    vak_label(op_id[nid]),
                    org.eenheden[ouder[1]].type if ouder else None,
                ),
            )
        )
    uit.vervallen = [
        VervallenVak(
            node_id=nid, label=vak_label(op_id[nid]), naam=org.beeindigd.get(oud)
        )
        for nid, oud in h.vervallen.items()
    ]

    # --- what hangs where, and what it is called
    gedaan: set[tuple[UUID, UUID]] = set()
    for nid, eid in h.eenheid.items():
        e = org.eenheden[eid]
        if e.type not in INTERNAL_EENHEID_TYPES or e.type == "ministerie":
            continue
        ouder = h.dichtstbij(rond[nid], behalve=eid)
        # A box in between that nobody knows yet: first decide what that is.
        tussen = [v["id"] for v in rond[nid]]
        if ouder is not None:
            tussen = tussen[: tussen.index(ouder[0])]
        wacht = any(t in h.onbekend for t in tussen)
        uit.wacht += wacht
        if (
            ouder is not None
            and not wacht
            and org.eenheden[ouder[1]].type in INTERNAL_EENHEID_TYPES
            and ouder[1] not in org.boven(eid)
            and not org.onder(eid, ouder[1])
            and (eid, ouder[1]) not in gedaan
        ):
            gedaan.add((eid, ouder[1]))
            uit.andere_plek.append(
                AnderePlek(
                    node_id=nid,
                    eenheid=keuze(eid),
                    naar=keuze(ouder[1]),
                    nu=org.pad(e.parent_id) or None,
                )
            )
        label = vak_label(op_id[nid])
        bekend = {
            k
            for naam in (e.naam, e.afkorting or "")
            for n in _namen_van(naam)
            for k in (_sleutel(n), _sleutel(_zonder_soort(n)))
        }
        if (
            nid in h.vast
            and label
            and not {_sleutel(_zonder_soort(n)) for n in _namen_van(label)} & bekend
        ):
            uit.andere_naam.append(
                AndereNaam(
                    node_id=nid,
                    eenheid=keuze(eid),
                    op_plaat=label,
                    # The plate still has a name the eenheid had before.
                    plaat_is_ouder=eid
                    in org.lagen[2].get(_sleutel(_norm(label)), set()),
                )
            )

    # --- who works where
    personen = await _personen(db, nodes, rond)
    vandaag = date.today()
    op_plaat = {p.id for p in personen.values()}
    in_vak: dict[UUID, set[UUID]] = defaultdict(set)
    plekken: dict[UUID, set[UUID]] = defaultdict(set)
    for nid, persoon in personen.items():
        binnenste = next((v for v in rond[nid] if v["id"] not in h.los), None)
        eid = h.eenheid.get(binnenste["id"]) if binnenste else None
        if eid is None or org.eenheden[eid].type not in INTERNAL_EENHEID_TYPES:
            continue
        in_vak[eid].add(persoon.id)
        plekken[persoon.id].add(eid)

    relevant = [
        PersonOrganisatieEenheid.person_id.in_(op_plaat),
        PersonOrganisatieEenheid.organisatie_eenheid_id.in_(list(in_vak)),
    ]
    plaatsingen: dict[UUID, list[PersonOrganisatieEenheid]] = defaultdict(list)
    namen: dict[UUID, str] = {}
    for pl, naam in await db.execute(
        select(PersonOrganisatieEenheid, Person.naam)
        .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
        .where(
            or_(*relevant),
            Person.is_active.is_(True),
            or_(
                PersonOrganisatieEenheid.eind_datum.is_(None),
                PersonOrganisatieEenheid.eind_datum >= vandaag,
            ),
        )
        .order_by(Person.naam, PersonOrganisatieEenheid.start_datum)
    ):
        plaatsingen[pl.person_id].append(pl)
        namen[pl.person_id] = naam
    leidt = {
        (r.person_id, r.organisatie_eenheid_id)
        for r in await db.execute(
            select(PersonRole.person_id, PersonRole.organisatie_eenheid_id).where(
                PersonRole.person_id.in_(op_plaat),
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(vandaag),
            )
        )
    }
    persoon_van = {p.id: p for p in personen.values()}
    for nid, persoon in personen.items():
        binnenste = next((v for v in rond[nid] if v["id"] not in h.los), None)
        eid = h.eenheid.get(binnenste["id"]) if binnenste else None
        if eid is None or eid not in in_vak:
            continue
        huidig = plaatsingen.get(persoon.id, [])
        if (persoon.id, eid) in leidt or any(
            org.onder(eid, p.organisatie_eenheid_id) for p in huidig
        ):
            continue
        if any(
            x.person_id == persoon.id and x.naar.id == eid for x in uit.persoon_elders
        ):
            continue
        intern = [
            p
            for p in huidig
            if (o := org.eenheden.get(p.organisatie_eenheid_id)) is not None
            and o.type in INTERNAL_EENHEID_TYPES
            and p.eind_datum is None
        ]
        # Someone moves only if it is clear from where (one place, entered by
        # hand, and one place on the plate) and their employer is the ministry
        # they are drawn in. Otherwise this place comes on top.
        emp = op_id[nid].get("emp") or ""
        eigen = emp in {
            (org.eenheden[b].afkorting or "").casefold() for b in (eid, *org.boven(eid))
        }
        verhuist = (
            intern[0].id
            if len(intern) == 1
            and intern[0].bron == "handmatig"
            and len(plekken[persoon.id]) == 1
            and eigen
            else None
        )
        uit.persoon_elders.append(
            PersoonElders(
                node_id=nid,
                person_id=persoon.id,
                naam=persoon_van[persoon.id].naam,
                naar=keuze(eid),
                nu=[
                    Plaatsing(
                        id=p.id,
                        pad=org.pad(p.organisatie_eenheid_id),
                    )
                    for p in intern
                ],
                verhuist_van=verhuist,
                ingehuurd=emp != "" and not eigen,
            )
        )

    # --- what the organisation has and the plate does not
    getekend = set(h.eenheid.values())
    met_bovenliggend = getekend | {b for e in getekend for b in org.boven(e)}
    met_kinderen = {
        ouder[1]
        for nid, eid in h.eenheid.items()
        if (ouder := h.dichtstbij(rond[nid], behalve=eid))
    }
    for eid in met_kinderen:
        if org.eenheden[eid].type not in INTERNAL_EENHEID_TYPES:
            continue
        for kind in org.kinderen.get(eid, []):
            k = org.eenheden[kind]
            if kind not in met_bovenliggend and k.type in INTERNAL_EENHEID_TYPES:
                uit.eenheid_niet_op_plaat.append(
                    OntbrekendeEenheid(
                        eenheid=keuze(kind), onder=org.eenheden[eid].naam
                    )
                )
    for pid, pls in plaatsingen.items():
        if pid in op_plaat:
            continue
        eid = next(
            (
                p.organisatie_eenheid_id
                for p in pls
                if p.organisatie_eenheid_id in in_vak
            ),
            None,
        )
        if eid is not None:
            uit.persoon_niet_op_plaat.append(
                OntbrekendePersoon(
                    person_id=pid, naam=namen[pid], eenheid=org.eenheden[eid].naam
                )
            )
    return uit
