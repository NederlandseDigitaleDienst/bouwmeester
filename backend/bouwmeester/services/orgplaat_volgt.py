"""The current plate follows the organisation.

A change is made once, in the organisation. The plate keeps what the
organisation does not know: where a box is drawn, the lines, and boxes that are
only an idea or a product. Which teams there are, what they are called and who is
in them is read from the organisation, each time the plate is read.

Teams and people are only filled in within the circle of the plate. Around it stand
ministries with hundreds of people, and there the plate shows who was drawn. Only
who leaves the circle for an organisation with a box of its own goes along to it.

``volg`` gives a new layout and is idempotent: the editor gets the result,
and what it saves only matters for where things stand. A name nobody in
Bouwmeester has stays on the plate until that person is there.
"""

from __future__ import annotations

import copy
import re
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.kring import Kring
from bouwmeester.models.org_plaat import OrgPlaat
from bouwmeester.models.organisatie_eenheid import (
    INTERNAL_EENHEID_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.role import PersonRole
from bouwmeester.schema.person import Werkgever
from bouwmeester.services.kring_service import current_on, kring_scope
from bouwmeester.services.orgplaat_herken import (
    PERSOON_KINDS,
    VAK_KINDS,
    Herkend,
    Organisatie,
    gewone_letters,
    herken,
    laad_organisatie,
    omhullende,
    zelfde_naam,
)
from bouwmeester.services.orgplaat_service import op_achternaam, passend, person_ref
from bouwmeester.services.werkgever import in_dienst_bij

_TUSSEN = 8
_RAND = 12
# What stays between two boxes that come closer, with room for a line.
_LIJN = 24
# Width of a name with a role, when there is no other to go by.
_GROOT = 240
# As narrow as it may be to stand beside another one.
_SMAL = 206
# Width of a capital in the name of a group.
_LETTER = 7.6


@dataclass
class Plek:
    """Someone in an eenheid or samenwerkingsverband, as the organisation has it."""

    person_id: UUID
    naam: str
    groep: UUID
    functie: str | None = None
    leidt: bool = False
    # The color of the employer; None when the organisation does not know it.
    emp: str | None = None


@dataclass
class Gevolgd:
    """A plate as the organisation has it now."""

    layout: dict
    viewbox_hoogte: int
    herkend: Herkend
    # Boxes whose people come from the organisation.
    met_mensen: set[str] = field(default_factory=set)
    # Who is in the circle now, drawn or not.
    in_kring: set[UUID] = field(default_factory=set)


def volgt(plaat: OrgPlaat, nieuwste: date | None) -> bool:
    """Only the newest dated plate says how it is now. An older one records its
    date and a scenario is an idea."""
    return (
        plaat.soort == "gedateerd"
        and plaat.bevroren_at is None
        and plaat.peildatum is not None
        and (nieuwste is None or plaat.peildatum >= nieuwste)
    )


def _overlapt(a: list[float], b: list[float]) -> bool:
    return (
        a[0] < b[0] + b[2]
        and b[0] < a[0] + a[2]
        and a[1] < b[1] + b[3]
        and b[1] < a[1] + a[3]
    )


def _kop(vak: dict) -> int:
    """Height of the title and the text below it."""
    st5 = vak["st"][5] if len(vak["st"]) > 5 else ""
    onder = len(st5.split("\n")) if isinstance(st5, str) and st5 else 0
    if vak["kind"] == "group":
        return 32
    if vak["kind"] == "card":
        return 14 + 18 * len(vak.get("lines") or []) + 16 * onder
    return 46 + 16 * onder


def _groei(nodes: list[dict], vak: dict, erbij: float) -> None:
    """Make a box taller, and move and stretch no more than that takes.

    Boxes beside it that start and end at the same height stay as tall as it is.
    What is below moves only as far as there is no room left, and what is around
    it grows the same way. Another column does not change.
    """
    rond = omhullende(nodes)
    ouder = {n["id"]: (rond[n["id"]] or [None])[0] for n in nodes if n["id"] in rond}

    def schuif(n: dict, d: float) -> None:
        n["st"][1] += d
        for m in nodes:
            if any(v is n for v in rond.get(m["id"], [])):
                m["st"][1] += d

    while erbij > 0:
        boven = ouder.get(vak["id"])
        naast = [n for n in nodes if n["id"] in rond and ouder[n["id"]] is boven]
        was = {n["id"]: (n["st"][1], n["st"][1] + n["st"][3]) for n in naast}
        begin, eind = was[vak["id"]]
        klaar = []
        for n in naast:
            b, e = was[n["id"]]
            gelijk = abs(b - begin) <= 1 and abs(e - eind) <= 1
            if n is vak or (gelijk and n["kind"] in VAK_KINDS):
                n["st"][3] += erbij
                klaar.append(n)
        eronder = sorted(
            (n for n in naast if was[n["id"]][0] >= eind - 1),
            key=lambda n: was[n["id"]][0],
        )
        while eronder:
            top = was[eronder[0]["id"]][0]
            rij = [n for n in eronder if was[n["id"]][0] <= top + 1]
            eronder = eronder[len(rij) :]
            d = 0.0
            for n in rij:
                for m in klaar:
                    tussen = was[n["id"]][0] - was[m["id"]][1]
                    x, w = n["st"][0], n["st"][2]
                    if (
                        tussen >= -1
                        and x < m["st"][0] + m["st"][2]
                        and m["st"][0] < x + w
                    ):
                        onder = m["st"][1] + m["st"][3] + min(tussen, _LIJN)
                        d = max(d, onder - n["st"][1])
            for n in rij:
                if d:
                    schuif(n, d)
            klaar += rij
        if boven is None:
            return
        onder_was = max(e for _, e in was.values())
        onder_nu = max(n["st"][1] + n["st"][3] for n in naast)
        rand = boven["st"][1] + boven["st"][3] - onder_was
        erbij = onder_nu + min(rand, _RAND) - (boven["st"][1] + boven["st"][3])
        vak = boven


def _onderkant(nodes: list[dict]) -> float:
    return max((n["st"][1] + n["st"][3] for n in nodes if n["st"][4] > 0), default=0)


def _zoek_plek(nodes: list[dict], vak: dict, nieuw: dict) -> tuple[float, float, bool]:
    """Where something new goes in its box: the first free spot, left to right
    and top to bottom, in line with what stands there like it. Below everything,
    and False, when there is none."""
    vx, vy, vw, vh = vak["st"][:4]
    w, h = nieuw["st"][2:4]
    erin = [
        n
        for n in nodes
        if n is not vak
        and n["st"][4] > 0
        and _overlapt(n["st"], vak["st"])
        # not the boxes around this one
        and not (n["st"][1] <= vy and n["st"][1] + n["st"][3] >= vy + vh)
    ]
    anderen = [n["st"] for n in erin]
    vakken = [n["st"] for n in erin if n["kind"] in VAK_KINDS]
    gelijke = [
        n["st"]
        for n in erin
        if n["kind"] == nieuw["kind"]
        and not any(v is not n["st"] and _overlapt(v, n["st"]) for v in vakken)
    ]
    begin = vy + _kop(vak)
    links = vx + _RAND
    if gelijke:
        links = min(st[0] for st in gelijke)
        if nieuw["kind"] in PERSOON_KINDS:
            begin = max(begin, min(st[1] for st in gelijke))
    xs = {links} | {st[0] for st in anderen}
    xs |= {st[0] + st[2] + _TUSSEN for st in anderen}
    ys = {begin} | {st[1] for st in anderen}
    ys |= {st[1] + st[3] + _TUSSEN for st in anderen}
    # The next row at the distance the rows there have.
    rijen = sorted({st[1] for st in gelijke})
    stap = min((b - a for a, b in zip(rijen, rijen[1:])), default=0)
    onder = stap - h if h <= stap <= h + 2 * _TUSSEN else _TUSSEN
    ys |= {st[1] + st[3] + onder for st in gelijke}
    for y in sorted(y for y in ys if begin <= y and y + h <= vy + vh - _RAND / 2):
        for x in sorted(x for x in xs if links <= x and x + w <= vx + vw - _RAND / 2):
            if not any(_overlapt([x, y, w, h], st) for st in anderen):
                return x, y, True
    laagste = max([begin - _TUSSEN, *(st[1] + st[3] for st in anderen)])
    in_rij = any(st[1] + st[3] == laagste for st in gelijke)
    x = links if links + w <= vx + vw else vx + _RAND
    return x, laagste + (onder if in_rij else _TUSSEN), False


def _lijnen(edges: list[dict]) -> list[list[float]]:
    """The vertical parts of the lines drawn by hand, as narrow boxes."""
    uit = []
    for e in edges:
        x = y = 0.0
        for letter, rest in re.findall(r"([MHV])\s*([\d.,\s]+)", e.get("path") or ""):
            getal = [float(g) for g in re.findall(r"\d+(?:\.\d+)?", rest)]
            if letter == "M" and len(getal) > 1:
                x, y = getal[:2]
            elif letter == "H" and getal:
                x = getal[0]
            elif letter == "V" and getal:
                uit.append([x - 2, min(y, getal[0]), 4, abs(getal[0] - y)])
                y = getal[0]
    return uit


def _mee(pad: str, top: float, d: float) -> str:
    """A path whose last part, from just above *top*, moves down by *d*."""
    return re.sub(
        r"V\s*(\d+(?:\.\d+)?)",
        lambda m: f"V{float(m[1]) + d:g}" if abs(float(m[1]) - top) <= _LIJN else m[0],
        pad,
    )


def _in_kop(
    nodes: list[dict], vak: dict, nieuw: dict, lijnen: list[list[float]]
) -> bool:
    """Put a name beside the title of a group of teams, from the right and clear
    of the lines, and say whether there was room. Who leads a group stands there."""
    vx, vy, vw, _ = vak["st"][:4]
    if vak["kind"] != "group" or nieuw["kind"] not in PERSOON_KINDS:
        return False
    rond = omhullende(nodes)
    erin = [n for n in nodes if any(v is vak for v in rond.get(n["id"], []))]
    direct = [n for n in erin if rond[n["id"]][0] is vak]
    teams = [n["st"][1] for n in direct if n["kind"] in VAK_KINDS]
    mensen = [n for n in direct if n["kind"] in PERSOON_KINDS]
    if not teams or any(n["st"][1] >= min(teams) for n in mensen):
        return False
    w, h = nieuw["st"][2:4]
    rechts = min([vx + vw, *(n["st"][0] for n in mensen)])
    titel = vx + 2 * _RAND + len(str(vak["st"][5])) * _LETTER
    langs = [st for st in lijnen if _overlapt([vx, vy, vw, min(teams) - vy], st)]
    x = next(
        (
            x
            for r in sorted((rechts, *(st[0] for st in langs)), reverse=True)
            if titel <= (x := r - _TUSSEN - w)
            and r <= rechts
            and not any(x < st[0] + st[2] and st[0] < x + w for st in langs)
        ),
        None,
    )
    if x is None:
        return False
    y = vy + 5
    if mensen and h < mensen[0]["st"][3]:
        y = mensen[0]["st"][1] + (mensen[0]["st"][3] - h) / 2
    nieuw["st"][:2] = [x, y]
    erbij = y + h + 5 - min(teams)
    if erbij > 0:
        _groei(nodes, vak, erbij)
        for n in erin:
            if n not in mensen:
                n["st"][1] += erbij
    nodes.append(nieuw)
    return True


def _boven_de_kleine(nodes: list[dict], vak: dict, nieuw: dict) -> bool:
    """In a team a name with a role goes above the small ones, as wide as they
    are together. Not when the team has its roles somewhere else."""
    if vak["kind"] != "card" or not _heeft_rol(nieuw):
        return False
    rond = omhullende(nodes)
    namen = [
        n
        for n in nodes
        if n["kind"] in PERSOON_KINDS and (rond.get(n["id"]) or [None])[0] is vak
    ]
    klein = [n for n in namen if not _heeft_rol(n)]
    y = min((n["st"][1] for n in klein), default=0)
    if not klein or any(n["st"][1] >= y for n in namen if _heeft_rol(n)):
        return False
    links = min(n["st"][0] for n in klein)
    breed = max(n["st"][0] + n["st"][2] for n in klein) - links
    nieuw["st"][:3] = [links, y, max(breed, min(_SMAL, vak["st"][2] - 2 * _RAND))]
    erbij = nieuw["st"][3] + _TUSSEN
    onder = max(n["st"][1] + n["st"][3] for n in klein) + erbij
    # First the room, then the names: a name below its box would count as another's.
    _groei(nodes, vak, onder + _RAND / 2 - (vak["st"][1] + vak["st"][3]))
    for n in klein:
        n["st"][1] += erbij
    nodes.append(nieuw)
    return True


def _zet_neer(
    nodes: list[dict], vak: dict, nieuw: dict, lijnen: list[list[float]]
) -> None:
    """Give what is new its place, in a taller box if there is no free spot."""
    if _in_kop(nodes, vak, nieuw, lijnen) or _boven_de_kleine(nodes, vak, nieuw):
        return
    vx, vy, vw, vh = vak["st"][:4]
    nieuw["st"][2] = min(nieuw["st"][2], max(20, vw - 2 * _RAND))
    x, y, _vrij = _zoek_plek(nodes, vak, nieuw)
    nieuw["st"][:2] = [x, y]
    _groei(nodes, vak, y + nieuw["st"][3] + _RAND / 2 - (vy + vh))
    nodes.append(nieuw)


def _heeft_rol(node: dict) -> bool:
    return len(node["st"]) > 6 and bool(node["st"][6])


def _nieuwe_naam(
    plek: Plek, buren: list[dict], eigen: dict | None, *, groot: bool
) -> dict:
    """A name in a box, large with the role or small.

    *buren* are the names that stand there, *eigen* is how the plate has this
    person somewhere else: the role, the employer and how the name is written
    are the same everywhere.
    """
    rol = _rol_van(plek, eigen)
    groot = groot and bool(rol)
    als = next((n for n in reversed(buren) if _heeft_rol(n) == groot), None)
    w, h = als["st"][2:4] if als else (_GROOT, 40) if groot else (100, 22)
    node = {
        **(eigen or {}),
        "emp": plek.emp or (eigen or {}).get("emp", "ext"),
        "id": f"volgt-{plek.groep}-{plek.person_id}",
        "label": plek.naam.split()[0] if plek.naam.split() else plek.naam,
        "kind": "chip" if groot else "mini",
        "layer": "top",
        "st": [0, 0, w, max(h, 54) if groot and "\n" in rol else h, 1],
        "ref": f"person:{plek.person_id}",
    }
    if groot:
        node["st"] += ["", rol]
    return node


def _volgorde(plek: Plek, *, groot: bool, leidt: bool) -> tuple:
    """Who leads first, then the large names by last name, then the small ones as
    they are written: by first name."""
    naam = op_achternaam(plek.naam) if groot else (plek.naam.casefold(), "")
    return not leidt, not groot, naam, str(plek.person_id)


def _rol_van(plek: Plek, eigen: dict | None) -> str:
    getekend = str(eigen["st"][6]) if eigen and _heeft_rol(eigen) else ""
    return plek.functie or getekend or ("leidinggevende" if plek.leidt else "")


def _nieuw_vak(
    nodes: list[dict],
    eenheid: OrganisatieEenheid,
    ouder: dict,
    rollen: list[str],
    klein: int,
    teams: int,
) -> tuple[dict, float]:
    """A box for an eenheid that has none, just large enough for its people: a
    card, or a group when other teams hang under it. In the shape that fits
    highest in the box around it. With the width of the names with a role."""
    hoogte = 54 if any("\n" in rol for rol in rollen) else 40
    ruimte = ouder["st"][2] - 2 * _RAND
    vormen = []
    naast_elkaar = (2, 3, 1) if len(rollen) > 1 else (1,)
    for naast, breed in ((n, b) for n in naast_elkaar for b in (_GROOT, _SMAL)):
        w = naast * (breed + _TUSSEN) + 2 * _RAND - _TUSSEN if rollen else 232
        if w > ruimte and naast > 1:
            continue
        w = min(w, max(40, ruimte))
        per_rij = max(1, int((w - 2 * _RAND + _TUSSEN) // (100 + _TUSSEN)))
        h = 32 + (hoogte + _TUSSEN) * -(-len(rollen) // naast)
        h += 30 * -(-klein // per_rij) + _RAND - _TUSSEN
        node = {"id": f"volgt-{eenheid.id}", "ref": f"eenheid:{eenheid.id}"}
        if teams:
            tint = ouder.get("tone") or "min"
            node |= {
                "kind": "group",
                "layer": "org",
                "tone": {"nldd": "ezk"}.get(tint, tint),
                "st": [0, 0, w, max(80, h), 1, eenheid.naam],
            }
        else:
            node |= {
                "kind": "card",
                "layer": "top",
                "lines": [eenheid.naam],
                # Over 90 the title stands at the top, with names below it.
                "st": [0, 0, w, max(92, h) if rollen or klein else 64, 1],
            }
        _x, y, vrij = _zoek_plek(nodes, ouder, node)
        onder = (y if vrij else 0) + node["st"][3]
        vormen.append((not vrij, onder, len(vormen), node, breed))
    return min(vormen, key=lambda v: v[:3])[3:]


def _noem(node: dict, org: Organisatie, eid: UUID) -> None:
    """The name of the eenheid on its box, unless the box has it in another
    way: short, or over two lines. The abbreviation where the name does not fit."""
    e = org.eenheden[eid]
    nu = node["st"][5] if node["kind"] == "group" else node.get("label")
    if zelfde_naam(node, e) and nu != e.naam:
        return
    afkorting = e.afkorting
    if not afkorting and (m := re.search(r"\(([^()]+)\)$", e.naam)):
        afkorting = m[1]
    kort = node["kind"] in ("org", "brand") or (
        node["kind"] == "group" and len(e.naam) * _LETTER > node["st"][2] - 28
    )
    naam = (kort and afkorting) or e.naam
    if node["kind"] == "card":
        if not zelfde_naam(node, e):
            node["lines"] = [naam]
    elif node["kind"] == "group":
        node["st"][5:6] = [naam]
    else:
        node["label"] = naam


def volg(
    layout: dict,
    org: Organisatie,
    scope: set[UUID],
    plekken: list[Plek],
    vertrokken: Sequence[Plek] = (),
) -> Gevolgd:
    """The layout with the names and people of the organisation.

    *scope* holds the eenheden and samenwerkingsverbanden whose people the plate
    shows, *plekken* everyone in them. *vertrokken* says where who left them
    works now.
    """
    layout = copy.deepcopy(layout)
    nodes: list[dict] = layout.get("nodes", [])
    op_id = {n["id"]: n for n in nodes}
    rond = omhullende(nodes)
    h = herken(nodes, rond, org)
    # A box that came by itself makes way for one someone linked to that eenheid.
    dubbel = {
        f"volgt-{eid}"
        for nid, eid in h.eenheid.items()
        if nid != f"volgt-{eid}" and f"volgt-{eid}" in op_id
    }
    if dubbel:
        nodes[:] = [n for n in nodes if n["id"] not in dubbel]
        layout["edges"] = [
            e
            for e in layout.get("edges", [])
            if e["from"] not in dubbel and e["to"] not in dubbel
        ]
        op_id = {n["id"]: n for n in nodes}
        rond = omhullende(nodes)
        h = herken(nodes, rond, org)
    for nid, eid in h.eenheid.items():
        _noem(op_id[nid], org, eid)
        # From now on the link counts, also after another name.
        op_id[nid]["ref"] = f"eenheid:{eid}"
    for nid, sid in h.svb.items():
        op_id[nid]["ref"] = f"svb:{sid}"

    # The box of a group: the largest, when it is drawn twice.
    vak_van: dict[UUID, str] = {}
    vak_buiten: dict[UUID, str] = {}
    for nid, gid in sorted(
        {**h.eenheid, **h.svb}.items(),
        key=lambda i: op_id[i[0]]["st"][2] * op_id[i[0]]["st"][3],
    ):
        (vak_van if gid in scope else vak_buiten)[gid] = nid
    te_maken = _ontbrekend(org, scope, vak_van)
    for e in te_maken:
        vak_van[e.id] = f"volgt-{e.id}"

    # Who belongs in which box. An eenheid that could not get one counts for
    # the nearest above it, unless someone already has a box of their own.
    hoort: dict[str, dict[UUID, Plek]] = defaultdict(dict)
    zonder_vak: list[Plek] = []
    groepen: dict[UUID, set[UUID]] = defaultdict(set)
    for p in plekken:
        groepen[p.person_id].add(p.groep)
    hoger_ook = {
        (pid, boven)
        for pid, gs in groepen.items()
        for g in gs
        for boven in org.boven(g)
    }
    # Who leads an eenheid, or one above it, comes first in its box.
    leidt_hier = {(p.person_id, p.groep) for p in plekken if p.leidt}
    leidt_hier |= {
        (p.person_id, p.groep)
        for p in plekken
        for boven in org.boven(p.groep)
        if (p.person_id, boven) in leidt_hier
    }
    for p in plekken:
        if (p.person_id, p.groep) in hoger_ook:
            # Also in a team below this one: drawn there, not twice. That holds
            # for who leads the eenheid above it too.
            continue
        if p.groep in vak_van:
            hoort[vak_van[p.groep]].setdefault(p.person_id, p)
        else:
            zonder_vak.append(p)
    met_vak = {pid for mensen in hoort.values() for pid in mensen}
    for p in zonder_vak:
        boven = next((b for b in org.boven(p.groep) if b in vak_van), None)
        if boven is not None and p.person_id not in met_vak:
            hoort[vak_van[boven]].setdefault(p.person_id, p)
    in_scope = {p.person_id for p in plekken}

    # Every name on the plate, by the innermost box that is an eenheid.
    groep_van = {**h.eenheid, **h.svb}
    weg: set[str] = set()
    buiten: set[UUID | None] = set()
    getekend: dict[str, list[dict]] = defaultdict(list)
    los: dict[str, list[dict]] = defaultdict(list)
    for n in nodes:
        if n["kind"] not in PERSOON_KINDS or n["id"] not in rond:
            continue
        vak = next((v for v in rond[n["id"]] if v["id"] in groep_van), None)
        if vak is None or groep_van[vak["id"]] not in scope:
            buiten.add(person_ref(n))
            continue
        vid = vak_van[groep_van[vak["id"]]]
        direct = rond[n["id"]][0]["id"] == vak["id"]
        pid = person_ref(n)
        if pid is None:
            los[vid].append(n)
        elif pid in hoort[vid]:
            getekend[vid].append(n)
        elif direct or pid not in in_scope:
            # Works somewhere else now. In a box that is no eenheid someone may
            # stand as long as they are in the circle.
            weg.add(n["id"])

    for p in vertrokken:
        if p.groep in vak_buiten and p.person_id not in buiten | in_scope:
            hoort[vak_buiten[p.groep]].setdefault(p.person_id, p)

    for vid, namen in los.items():
        er_al = {person_ref(n) for n in getekend[vid]}
        per_voornaam: dict[str, list[dict]] = defaultdict(list)
        for pid, p in hoort[vid].items():
            if pid not in er_al and p.naam.split():
                per_voornaam[gewone_letters(p.naam.split()[0])].append(
                    {"person_id": pid, "naam": p.naam}
                )
        keuzes = [
            (n, passend((n.get("label") or "").strip(), per_voornaam)) for n in namen
        ]
        for n, mogelijk in keuzes:
            # Two drawn names that fit the same person: leave both for a person.
            if len(mogelijk) == 1 and sum(mogelijk == m for _, m in keuzes) == 1:
                n["ref"] = f"person:{mogelijk[0]['person_id']}"
                getekend[vid].append(n)

    # How the plate has someone: with a role, and an employer, if it does anywhere.
    eigen: dict[UUID, dict] = {}
    verhuisd: dict[UUID, str] = {}
    for n in nodes:
        if n["kind"] not in PERSOON_KINDS or (pid := person_ref(n)) is None:
            continue
        al = eigen.get(pid)
        if al is None or (_heeft_rol(n) and not _heeft_rol(al)):
            eigen[pid] = {**n, "emp": n.get("emp", "ext")}
        for x in (n, al or n):
            if eigen[pid]["emp"] == "ext":
                eigen[pid]["emp"] = x.get("emp", "ext")
        if n["id"] in weg and (pid not in verhuisd or _heeft_rol(n)):
            verhuisd[pid] = n["id"]
    nodes[:] = [n for n in nodes if n["id"] not in weg]
    layout["edges"] = [
        e
        for e in layout.get("edges", [])
        if e["from"] not in weg and e["to"] not in weg
    ]
    onderkant = _onderkant(nodes)
    boven_was = {n["id"]: n["st"][1] for n in nodes}
    breed: dict[str, float] = {}
    lijnen = _lijnen(layout["edges"])
    for e in sorted(
        te_maken,
        # The one most people go to takes the room they leave.
        key=lambda e: (len(org.boven(e.id)), -len(hoort[vak_van[e.id]])),
    ):
        vid = vak_van[e.id]
        mensen = hoort[vid].values()
        teams = sum(k in scope for k in org.kinderen.get(e.id, []))
        rollen = [rol for p in mensen if (rol := _rol_van(p, eigen.get(p.person_id)))]
        ouder = op_id[vak_van[e.parent_id]]
        op_id[vid], breed[vid] = _nieuw_vak(
            nodes, e, ouder, rollen, len(mensen) - len(rollen), teams
        )
        _zet_neer(nodes, ouder, op_id[vid], lijnen)
        h.eenheid[vid] = e.id
    # Who moved comes with the role, in the box that is new when there is a choice.
    volgorde = sorted(
        hoort,
        key=lambda v: (bool(getekend[v]), op_id[v]["st"][1], op_id[v]["st"][0]),
    )
    al_groot = {
        person_ref(n) for n in nodes if n["kind"] in PERSOON_KINDS and _heeft_rol(n)
    }
    for vid in volgorde:
        mensen = hoort[vid]
        for n in getekend[vid]:
            plek = mensen[person_ref(n)]
            functie = plek.functie
            if plek.emp:
                n["emp"] = plek.emp
            # A name drawn without a role stays like the others in its team.
            if functie and _heeft_rol(n):
                _rol(n, functie)
        er_al = {person_ref(n) for n in getekend[vid]}
        # Others are drawn like the members who stood there.
        leden = [n for n in getekend[vid] if not mensen[person_ref(n)].leidt]
        direct = [n for n in leden if rond[n["id"]][0]["id"] == vid] or leden
        direct += [n for n in los[vid] if n not in getekend[vid]]
        leeg = not getekend[vid] and not los[vid]
        alle_met_rol = all(_heeft_rol(n) for n in direct)
        nieuw = sorted(
            (p for pid, p in mensen.items() if pid not in er_al),
            key=lambda p: _volgorde(
                p,
                groot=not getekend[vid] and bool(_rol_van(p, eigen.get(p.person_id))),
                leidt=(p.person_id, p.groep) in leidt_hier,
            ),
        )
        twee = any("\n" in _rol_van(p, eigen.get(p.person_id)) for p in nieuw)
        hoogte = 54 if twee else 40
        for p in nieuw:
            oud_id = verhuisd.pop(p.person_id, None)
            node = _nieuwe_naam(
                p,
                direct,
                eigen.get(p.person_id),
                # Large in one place is enough, unless it is beside the title of
                # a group that person leads.
                groot=oud_id is not None
                or leeg
                or (p.leidt and op_id[vid]["kind"] == "group")
                or ((p.leidt or alle_met_rol) and p.person_id not in al_groot),
            )
            if oud_id:
                # The same name for the move from one plate to the next.
                node["id"] = oud_id
            if not getekend[vid] and node["kind"] == "chip":
                # In a new box everyone with a role is as tall as the tallest.
                node["st"][3] = hoogte
                node["st"][2] = breed.get(vid, node["st"][2])
            _zet_neer(nodes, op_id[vid], node, lijnen)
            direct.append(node)
            if _heeft_rol(node):
                al_groot.add(p.person_id)
    for e in layout["edges"]:
        # A line drawn by hand comes down on its box where that starts now.
        naar = e["to"]
        if e.get("path") and naar in op_id and naar in boven_was:
            top = boven_was[naar]
            e["path"] = _mee(e["path"], top, op_id[naar]["st"][1] - top)
    return Gevolgd(
        layout,
        round(max(0, _onderkant(nodes) - onderkant)),
        h,
        set(vak_van.values()),
        in_scope,
    )


def _ontbrekend(
    org: Organisatie, scope: set[UUID], vak_van: dict[UUID, str]
) -> list[OrganisatieEenheid]:
    """The eenheden of the circle without a box that can get one, from the top
    down: the eenheid above it has one, or gets one too."""
    uit: list[OrganisatieEenheid] = []
    krijgt = set(vak_van)
    for e in sorted(
        (org.eenheden[i] for i in scope if i in org.eenheden and i not in vak_van),
        key=lambda e: (len(org.boven(e.id)), e.naam.casefold(), str(e.id)),
    ):
        if e.parent_id in krijgt and e.type in INTERNAL_EENHEID_TYPES:
            krijgt.add(e.id)
            uit.append(e)
    return uit


def _rol(node: dict, functie: str) -> None:
    """The role on a name. The plate may break it over lines or say more."""
    st = node["st"]
    nu = " ".join(str(st[6]).split()).casefold()
    if functie.casefold() not in nu:
        st[6] = functie


def _stip(plek: PersonOrganisatieEenheid, werkgever: Werkgever | None) -> str | None:
    """The color of the dot; None when the organisation does not know it."""
    if werkgever is None:
        return None
    return werkgever.kleur or ("ext" if plek.werkgever_eenheid_id else None)


async def _met_werkgever(db: AsyncSession, layout: dict, op: date) -> dict:
    """The layout with the employer of everyone linked, wherever they stand.

    Someone above or beside the circle has no box that follows, but the same
    person has one employer on every screen. With employers in several places the
    drawing stays, unless their box says which one counts there.
    """
    nodes = layout.get("nodes", [])
    wie = {
        n["id"]: pid
        for n in nodes
        if n["kind"] in PERSOON_KINDS and (pid := person_ref(n))
    }
    pl = PersonOrganisatieEenheid
    plekken = (
        await db.scalars(
            select(pl).where(pl.person_id.in_(set(wie.values())), pl.listed_on(op))
        )
    ).all()
    werkgevers = await in_dienst_bij(db, plekken)
    stippen: dict[UUID, set[str]] = defaultdict(set)
    for p in plekken:
        if stip := _stip(p, werkgevers[p.id]):
            stippen[p.person_id].add(stip)
    return {
        **layout,
        "nodes": [
            {**n, "emp": next(iter(s))}
            if len(s := stippen.get(wie.get(n["id"]), set())) == 1
            else n
            for n in nodes
        ],
    }


async def _plekken(
    db: AsyncSession, org: Organisatie, eenheden: set[UUID], svbs: set[UUID], op: date
) -> list[Plek]:
    uit: list[Plek] = []
    if eenheden:
        pl = PersonOrganisatieEenheid
        rijen = (
            await db.execute(
                select(pl, Person.naam)
                .join(Person, Person.id == pl.person_id)
                .where(
                    pl.organisatie_eenheid_id.in_(eenheden),
                    Person.is_active.is_(True),
                    Person.is_agent.is_(False),
                    pl.listed_on(op),
                )
                .order_by(Person.naam, pl.start_datum, pl.id)
            )
        ).all()
        werkgevers = await in_dienst_bij(db, [p for p, _ in rijen])
        uit += [
            Plek(
                p.person_id,
                naam,
                p.organisatie_eenheid_id,
                p.functietitel,
                emp=_stip(p, werkgevers[p.id]),
            )
            for p, naam in rijen
        ]
        # Who leads an eenheid stands in it, placed there or not.
        rows = await db.execute(
            select(PersonRole.person_id, Person.naam, PersonRole.organisatie_eenheid_id)
            .join(Person, Person.id == PersonRole.person_id)
            .where(
                PersonRole.organisatie_eenheid_id.in_(eenheden),
                PersonRole.role_id == "unit_manager",
                PersonRole.active_on(op),
                Person.is_active.is_(True),
                Person.is_agent.is_(False),
            )
        )
        al = {(p.person_id, p.groep): p for p in uit}
        for pid, naam, eid in rows:
            if (pid, eid) in al:
                al[pid, eid].leidt = True
            else:
                uit.append(Plek(pid, naam, eid, leidt=True))
    if svbs:
        lid = PersoonSamenwerkingsverband
        rows = await db.execute(
            select(lid.person_id, Person.naam, lid.samenwerkingsverband_id)
            .join(Person, Person.id == lid.person_id)
            .where(
                lid.samenwerkingsverband_id.in_(svbs),
                Person.is_active.is_(True),
                Person.is_agent.is_(False),
                current_on(lid.start_datum, lid.eind_datum, op),
            )
            .order_by(Person.naam, lid.start_datum, lid.id)
        )
        uit += [Plek(*r) for r in rows]
    return uit


async def _vertrokken(
    db: AsyncSession, eenheden: set[UUID], sinds: date, op: date
) -> list[Plek]:
    """Where the people work now who were in *eenheden* on *sinds* or later and
    left. Someone who was never there is not brought in from outside."""
    pl = PersonOrganisatieEenheid
    was_lid = select(pl.person_id).where(
        pl.organisatie_eenheid_id.in_(eenheden),
        pl.start_datum <= op,
        pl.eind_datum >= sinds,
    )
    rijen = (
        await db.execute(
            select(pl, Person.naam)
            .join(Person, Person.id == pl.person_id)
            .where(
                pl.person_id.in_(was_lid),
                pl.organisatie_eenheid_id.not_in(eenheden),
                Person.is_active.is_(True),
                Person.is_agent.is_(False),
                pl.listed_on(op),
            )
            .order_by(Person.naam, pl.start_datum, pl.id)
        )
    ).all()
    werkgevers = await in_dienst_bij(db, [p for p, _ in rijen])
    return [
        Plek(
            p.person_id,
            naam,
            p.organisatie_eenheid_id,
            p.functietitel,
            emp=_stip(p, werkgevers[p.id]),
        )
        for p, naam in rijen
    ]


async def volg_plaat(
    db: AsyncSession, plaat: OrgPlaat, op: date | None = None
) -> Gevolgd:
    """This plate as the organisation has it on *op*: today, or the date of the
    plate when that is still to come."""
    op = op or max(date.today(), plaat.peildatum or date.min)
    org = await laad_organisatie(db)
    eenheden: set[UUID] = set()
    svbs: set[UUID] = set()
    kring = await db.get(Kring, plaat.kring_id) if plaat.kring_id else None
    if kring is not None:
        scope = await kring_scope(db, kring)
        eenheden, svbs = scope.eenheid_ids, scope.samenwerkingsverband_ids
    uit = volg(
        await _met_werkgever(db, plaat.layout, op),
        org,
        eenheden | svbs,
        await _plekken(db, org, eenheden, svbs, op),
        await _vertrokken(db, eenheden, plaat.peildatum or op, op) if eenheden else (),
    )
    uit.viewbox_hoogte += plaat.viewbox_hoogte
    return uit


def dezelfde_mensen(layout: dict, nieuwste: dict) -> dict:
    """An older plate with the people behind its names, as far as the newest one
    knows them. The same id is the same person on every plate, and the plate
    itself does not change. So who chose to be shown by role only is that on
    every plate, without anyone linking names."""
    bekend = {
        n["id"]: (n["ref"], n.get("label"))
        for n in nieuwste.get("nodes", [])
        if n["kind"] in PERSOON_KINDS and n.get("ref")
    }
    nodes = []
    for n in layout.get("nodes", []):
        ref, label = bekend.get(n["id"], (None, None))
        if ref and n["kind"] in PERSOON_KINDS and not n.get("ref"):
            if (n.get("label") or "").split()[:1] == (label or "").split()[:1]:
                n = {**n, "ref": ref}
        nodes.append(n)
    return {**layout, "nodes": nodes}
