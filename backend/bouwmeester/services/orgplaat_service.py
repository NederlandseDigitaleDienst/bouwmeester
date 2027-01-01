"""Resolve org plates against live data, and keep frozen plates frozen.

A plate's layout says where things are and what is written on them. For a
chip or team pill linked to a person (``ref: person:<uuid>``) the name comes
from Bouwmeester: first name, the full name for ABD people (``abd``), an
initial added when two people on the plate share a first name, and the role
only for someone who objected to their name on plates.
"""

from __future__ import annotations

import copy
import hashlib
import json
from collections import Counter
from collections.abc import Mapping
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.kring import Kring
from bouwmeester.models.org_plaat import OrgPlaat, OrgPlaatVersie
from bouwmeester.models.person import Person
from bouwmeester.schema.org_plaat import (
    OrgPlaatEdgeOut,
    OrgPlaatNodeOut,
    OrgPlaatOut,
    OrgPlaatZonderPlek,
)
from bouwmeester.services.kring_service import kring_scope, leden

_PERSOON_KINDS = {"chip", "mini"}


def layout_sha256(plaat: OrgPlaat) -> str:
    """Hash of everything a frozen plate freezes: layout and texts."""
    payload = {
        "layout": plaat.layout,
        "nav": plaat.nav,
        "titel": plaat.titel,
        "bijschrift": plaat.bijschrift,
        "bijschrift_abd": plaat.bijschrift_abd,
        "viewbox_hoogte": plaat.viewbox_hoogte,
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def inhoud(plaat: OrgPlaat) -> dict:
    """What a version keeps: everything the editor and an import change."""
    return {
        "nav": plaat.nav,
        "titel": plaat.titel,
        "bijschrift": plaat.bijschrift,
        "bijschrift_abd": plaat.bijschrift_abd,
        "viewbox_hoogte": plaat.viewbox_hoogte,
        "layout": plaat.layout,
    }


async def bewaar_versie(
    db: AsyncSession,
    plaat: OrgPlaat,
    *,
    notitie: str | None = None,
    door_id: UUID | None = None,
) -> OrgPlaatVersie | None:
    """Keep the plate's current state as a version, unless the newest version
    already is exactly this."""
    await db.flush()
    laatste = (
        await db.execute(
            select(OrgPlaatVersie.layout_sha256)
            .where(OrgPlaatVersie.plaat_id == plaat.id)
            .order_by(OrgPlaatVersie.gemaakt_op.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if laatste == plaat.layout_sha256:
        return None
    versie = OrgPlaatVersie(
        plaat_id=plaat.id,
        inhoud=copy.deepcopy(inhoud(plaat)),
        layout_sha256=plaat.layout_sha256,
        notitie=(notitie or "").strip() or None,
        gemaakt_door_id=door_id,
        # Set here, not by the database: now() is the same for the whole
        # transaction, and versions are ordered by this.
        gemaakt_op=datetime.now(UTC),
    )
    db.add(versie)
    return versie


async def verhuis_koppelingen(
    db: AsyncSession, oude: set[str], nieuw: str, *, notitie: str
) -> None:
    """Point every ``ref`` in *oude* at *nieuw*, on frozen plates too.

    For a merge: a ref is text in the layout, so no foreign key moves it.
    """
    for plaat in (await db.execute(select(OrgPlaat).with_for_update())).scalars():
        layout = copy.deepcopy(plaat.layout)
        geraakt = [n for n in layout.get("nodes", []) if n.get("ref") in oude]
        if not geraakt:
            continue
        for n in geraakt:
            n["ref"] = nieuw
        plaat.layout = layout
        plaat.layout_sha256 = layout_sha256(plaat)
        await bewaar_versie(db, plaat, notitie=notitie)


def person_ref(node: dict) -> UUID | None:
    ref = node.get("ref") or ""
    if ref.startswith("person:"):
        try:
            return UUID(ref.split(":", 1)[1])
        except ValueError:
            return None
    return None


def _voornaam(naam: str) -> str:
    return naam.split()[0] if naam.split() else naam


def _met_initiaal(naam: str) -> str:
    delen = naam.split()
    if len(delen) < 2:
        return naam
    return f"{delen[0]} {delen[-1][0]}."


def plaat_namen(nodes: list[dict], personen: dict[UUID, Person]) -> dict[str, str]:
    """node id -> name to draw, for nodes linked to a person."""
    gekoppeld = [
        (n, personen[pid])
        for n in nodes
        if n.get("kind") in _PERSOON_KINDS
        and (pid := person_ref(n)) is not None
        and pid in personen
    ]
    # Count first names over distinct people, not over nodes: the same person
    # may appear twice (a chip and a pill).
    uniek = {p.id: p for _, p in gekoppeld}
    tellingen = Counter(_voornaam(p.naam) for p in uniek.values())
    namen: dict[str, str] = {}
    for node, person in gekoppeld:
        if person.alleen_rol_tonen:
            namen[node["id"]] = ""
        elif node.get("abd"):
            namen[node["id"]] = person.naam
        elif tellingen[_voornaam(person.naam)] > 1:
            namen[node["id"]] = _met_initiaal(person.naam)
        else:
            namen[node["id"]] = _voornaam(person.naam)
    return namen


def _resolve_node(
    node: dict, naam: str | None, person_id: UUID | None
) -> OrgPlaatNodeOut:
    st = list(node["st"])
    uit = OrgPlaatNodeOut(
        id=node["id"],
        kind=node["kind"],
        layer=node["layer"],
        st=st,
        tone=node.get("tone"),
        label=node.get("label"),
        dash=node.get("dash"),
        lines=node.get("lines"),
        dashed=node.get("dashed"),
        emp=node.get("emp"),
        extra=node.get("extra"),
        abd=node.get("abd"),
        person_id=person_id,
    )
    if naam is None:
        return uit
    if naam == "":
        # Role only: the renderer draws "-" as no name, with the role kept.
        uit.label = "-" if node["kind"] == "chip" else ""
        uit.abd = False
        if len(st) > 5 and isinstance(st[5], str):
            st[5] = ""
    else:
        uit.label = naam
        if len(st) > 5 and isinstance(st[5], str) and st[5] not in ("", "-"):
            # A per-plate name override would bypass the person's own name.
            st[5] = ""
    return uit


async def resolve_platen(
    db: AsyncSession, platen: list[OrgPlaat], *, voor_bewerker: bool
) -> list[OrgPlaatOut]:
    """Plates ready to draw. An editor also gets who is missing, and who is
    behind a node that shows only a role; a reader gets neither."""
    ids: set[UUID] = set()
    for p in platen:
        for n in p.layout.get("nodes", []):
            if (pid := person_ref(n)) is not None:
                ids.add(pid)
    personen = (
        {
            p.id: p
            for p in (
                await db.execute(select(Person).where(Person.id.in_(ids)))
            ).scalars()
        }
        if ids
        else {}
    )

    uit: list[OrgPlaatOut] = []
    for plaat in platen:
        nodes = plaat.layout.get("nodes", [])
        namen = plaat_namen(nodes, personen)
        resolved = []
        for n in nodes:
            pid = person_ref(n)
            person = personen.get(pid) if pid else None
            verborgen = person is not None and person.alleen_rol_tonen
            linked = pid if person and (voor_bewerker or not verborgen) else None
            resolved.append(_resolve_node(n, namen.get(n["id"]), linked))

        zonder_plek: list[OrgPlaatZonderPlek] = []
        if (
            voor_bewerker
            and plaat.soort == "gedateerd"
            and plaat.kring_id is not None
            and plaat.peildatum is not None
        ):
            kring = await db.get(Kring, plaat.kring_id)
            if kring is not None:
                scope = await kring_scope(db, kring)
                verwacht = await leden(db, scope, plaat.peildatum)
                op_plaat = {pid for n in nodes if (pid := person_ref(n)) is not None}
                missend = verwacht - op_plaat
                if missend:
                    rows = (
                        await db.execute(
                            select(Person.id, Person.naam)
                            .where(Person.id.in_(missend), Person.is_active.is_(True))
                            .order_by(Person.naam)
                        )
                    ).all()
                    zonder_plek = [
                        OrgPlaatZonderPlek(person_id=r.id, naam=r.naam) for r in rows
                    ]

        uit.append(
            OrgPlaatOut(
                id=plaat.id,
                slug=plaat.slug,
                soort=plaat.soort,
                peildatum=plaat.peildatum,
                nav=plaat.nav,
                titel=plaat.titel,
                bijschrift=plaat.bijschrift,
                bijschrift_abd=plaat.bijschrift_abd,
                viewbox_hoogte=plaat.viewbox_hoogte,
                bevroren_at=plaat.bevroren_at,
                nodes=resolved,
                edges=[
                    OrgPlaatEdgeOut(
                        from_=e["from"],
                        to=e["to"],
                        kind=e["kind"],
                        label=e.get("label"),
                        path=e.get("path"),
                    )
                    for e in plaat.layout.get("edges", [])
                ],
                zonder_plek=zonder_plek,
            )
        )
    return uit


def sorteer(platen: list[OrgPlaat]) -> list[OrgPlaat]:
    """Dated plates by date, then scenarios by their order and slug."""
    gedateerd = sorted(
        (p for p in platen if p.soort == "gedateerd"),
        key=lambda p: (p.peildatum is None, p.peildatum, p.slug),
    )
    scenario = sorted(
        (p for p in platen if p.soort == "scenario"), key=lambda p: (p.volgorde, p.slug)
    )
    return gedateerd + scenario


def koppel(layout: dict, koppelingen: Mapping[str, UUID | None]) -> tuple[dict, int]:
    """Set ``ref`` on person nodes whose id is in *koppelingen*; ``None``
    removes it. Returns the new layout and the number of nodes changed."""
    nieuw = copy.deepcopy(layout)
    aantal = 0
    for n in nieuw.get("nodes", []):
        nid = n.get("id", "")
        if nid not in koppelingen or n.get("kind") not in _PERSOON_KINDS:
            continue
        pid = koppelingen[nid]
        ref = f"person:{pid}" if pid is not None else None
        if n.get("ref") != ref:
            if ref is None:
                n.pop("ref", None)
            else:
                n["ref"] = ref
            aantal += 1
    return nieuw, aantal


def koppel_vakken(
    layout: dict, koppelingen: Mapping[str, str | None]
) -> tuple[dict, int]:
    """Set what boxes stand for: ``eenheid:<id>``, ``svb:<id>``, ``los``, or
    ``None`` to let the name decide again."""
    nieuw = copy.deepcopy(layout)
    aantal = 0
    for n in nieuw.get("nodes", []):
        if n.get("id") not in koppelingen or n.get("kind") in _PERSOON_KINDS:
            continue
        waarde = koppelingen[n["id"]]
        oud = (n.get("ref"), n.get("los"))
        n.pop("ref", None)
        n.pop("los", None)
        if waarde == "los":
            n["los"] = True
        elif waarde is not None:
            n["ref"] = waarde
        aantal += (n.get("ref"), n.get("los")) != oud
    return nieuw, aantal


def bestaande_vakken(platen: list[OrgPlaat]) -> dict[str, str]:
    """node id -> what the box stands for, the newest plate first. A re-import
    keeps these, like the names."""
    uit: dict[str, str] = {}
    for p in reversed(sorteer(platen)):
        for n in p.layout.get("nodes", []):
            if n.get("kind") in _PERSOON_KINDS:
                continue
            if waarde := ("los" if n.get("los") else n.get("ref")):
                uit.setdefault(n["id"], waarde)
    return uit


def bestaande_koppelingen(platen: list[OrgPlaat]) -> dict[str, UUID]:
    """node id -> person id, over every stored plate. A re-import keeps the
    links made in Bouwmeester, so an export never has to carry them."""
    uit: dict[str, UUID] = {}
    for p in platen:
        for n in p.layout.get("nodes", []):
            if n.get("kind") in _PERSOON_KINDS and (pid := person_ref(n)):
                uit.setdefault(n["id"], pid)
    return uit


def _rol(node: dict) -> str | None:
    st = node.get("st") or []
    if len(st) > 6 and isinstance(st[6], str) and st[6].strip():
        return st[6].strip()
    return None


def _passend(label: str, per_voornaam: dict[str, list[dict]]) -> list[dict]:
    """People this name can be: the full name, "Sam J.", or a first name.

    What stands behind the first name has to fit: "Sam M." is never Sam Jansen.
    """
    voornaam, *rest = label.lower().split() or [""]
    zelfde = per_voornaam.get(voornaam, [])
    if not rest:
        return zelfde
    achter = " ".join(rest)
    if achter.endswith(".") or len(achter) == 1:
        begin = achter.rstrip(".")

        def past(woorden: list[str]) -> bool:
            # "Sam M." may be Sam van der Meer.
            return bool(begin) and (
                " ".join(woorden).startswith(begin) or woorden[-1].startswith(begin)
            )
    else:

        def past(woorden: list[str]) -> bool:
            return " ".join(woorden) == achter

    return [
        p
        for p in zelfde
        if len(woorden := p["naam"].lower().split()) > 1 and past(woorden[1:])
    ]


async def namen_op_platen(db: AsyncSession, platen: list[OrgPlaat]) -> list[dict]:
    """Every person node over all plates, once per node id, with its link and
    people whose first name matches the label. Unlinked names first."""
    per_node: dict[str, dict] = {}
    for p in platen:
        for n in p.layout.get("nodes", []):
            if n.get("kind") not in _PERSOON_KINDS:
                continue
            item = per_node.setdefault(
                n["id"],
                {
                    "node_id": n["id"],
                    "label": "",
                    "rol": None,
                    "platen": [],
                    "person_id": None,
                },
            )
            label = (n.get("label") or "").strip()
            # Plates come sorted, so the newest label and role win.
            if label and label != "-":
                item["label"] = label
            item["rol"] = _rol(n) or item["rol"]
            if p.slug not in item["platen"]:
                item["platen"].append(p.slug)
            if item["person_id"] is None:
                item["person_id"] = person_ref(n)

    rows = (
        await db.execute(
            select(Person.id, Person.naam, Person.is_active).order_by(Person.naam)
        )
    ).all()
    namen = {r.id: r.naam for r in rows}
    per_voornaam: dict[str, list[dict]] = {}
    for r in rows:
        if r.is_active and r.naam.split():
            per_voornaam.setdefault(r.naam.split()[0].lower(), []).append(
                {"person_id": r.id, "naam": r.naam}
            )

    uit = []
    for item in per_node.values():
        if not item["label"]:
            item["label"] = item["rol"] or item["node_id"]
        pid = item["person_id"]
        item["person_naam"] = namen.get(pid) if pid else None
        if pid is not None and pid not in namen:
            item["person_id"] = None
        item["suggesties"] = (
            _passend(item["label"], per_voornaam)[:8]
            if item["person_id"] is None
            else []
        )
        # A first name alone fits too many people to take over unseen.
        item["zeker"] = len(item["suggesties"]) == 1 and len(item["label"].split()) > 1
        uit.append(item)
    uit.sort(key=lambda i: (i["person_id"] is not None, i["label"].lower()))
    return uit
