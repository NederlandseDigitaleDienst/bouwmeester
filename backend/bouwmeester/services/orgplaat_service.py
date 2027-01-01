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
from bouwmeester.services.orgplaat_herken import gewone_letters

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
    """The first name, in two words where a "van" or "de" shows that: "Kim Bo"
    of Kim Bo van Dijk."""
    delen = naam.split()
    for i, deel in enumerate(delen):
        if i and deel[0].islower():
            return " ".join(delen[:i])
    return delen[0] if delen else naam


def op_achternaam(naam: str) -> tuple[str, str]:
    """To sort on the last name, without "van" or "de" before it."""
    delen = naam.split()
    begin = next((i for i in range(len(delen) - 1, 0, -1) if delen[i][0].islower()), 0)
    return " ".join(delen[begin + 1 :]).casefold(), naam.casefold()


def _is_klein(node: dict) -> bool:
    """Drawn small, with room for a first name."""
    st = node.get("st") or []
    return node["kind"] == "mini" or not (len(st) > 6 and st[6])


def _met_initiaal(naam: str) -> str:
    delen = naam.split()
    if len(delen) < 2:
        return naam
    return f"{_voornaam(naam)} {delen[-1][0]}."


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
    # A name of someone who is not in Bouwmeester is another person too.
    tellingen.update(
        {
            (n.get("label") or "").strip()
            for n in nodes
            if n.get("kind") in _PERSOON_KINDS and person_ref(n) is None
        }
    )
    namen: dict[str, str] = {}
    for node, person in gekoppeld:
        if person.alleen_rol_tonen:
            namen[node["id"]] = ""
        elif node.get("abd") and not _is_klein(node):
            namen[node["id"]] = person.naam
        elif tellingen[_voornaam(person.naam)] > 1:
            namen[node["id"]] = _met_initiaal(person.naam)
        else:
            namen[node["id"]] = _voornaam(person.naam)
    for node in nodes:
        # A name nobody in Bouwmeester has, written in full where the others
        # have a first name.
        label = node.get("label") or ""
        if (
            node.get("kind") in _PERSOON_KINDS
            and node["id"] not in namen
            and _is_klein(node)
            and any(deel[0].islower() for deel in label.split()[1:])
        ):
            namen[node["id"]] = _voornaam(label)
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
    db: AsyncSession,
    platen: list[OrgPlaat],
    *,
    voor_bewerker: bool,
    gevolgd: Mapping[UUID, tuple[dict, int]] | None = None,
) -> list[OrgPlaatOut]:
    """Plates ready to draw. An editor also gets who is missing, and who is
    behind a node that shows only a role; a reader gets neither.

    *gevolgd* has the layout and height of a plate that follows the
    organisation, instead of what was stored."""
    gevolgd = gevolgd or {}
    vorm = {p.id: gevolgd.get(p.id, (p.layout, p.viewbox_hoogte)) for p in platen}
    ids: set[UUID] = set()
    for p in platen:
        for n in vorm[p.id][0].get("nodes", []):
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
        layout, hoogte = vorm[plaat.id]
        nodes = layout.get("nodes", [])
        namen = plaat_namen(nodes, personen)
        resolved = []
        # The id of a name that followed from the organisation holds the person.
        anders: dict[str, str] = {}
        for i, n in enumerate(nodes):
            pid = person_ref(n)
            person = personen.get(pid) if pid else None
            verborgen = person is not None and person.alleen_rol_tonen
            linked = pid if person and (voor_bewerker or not verborgen) else None
            node = _resolve_node(n, namen.get(n["id"]), linked)
            if verborgen and not voor_bewerker and str(pid) in node.id:
                node.id = anders[n["id"]] = f"volgt-{i}"
            resolved.append(node)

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
                            .where(
                                Person.id.in_(missend),
                                Person.is_active.is_(True),
                                Person.is_agent.is_(False),
                            )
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
                viewbox_hoogte=hoogte,
                bevroren_at=plaat.bevroren_at,
                nodes=resolved,
                edges=[
                    OrgPlaatEdgeOut(
                        from_=anders.get(e["from"], e["from"]),
                        to=anders.get(e["to"], e["to"]),
                        kind=e["kind"],
                        label=e.get("label"),
                        path=e.get("path"),
                    )
                    for e in layout.get("edges", [])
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


def passend(label: str, per_voornaam: dict[str, list[dict]]) -> list[dict]:
    """People this name can be: the full name, "Sam J.", or a first name.

    What stands behind the first name has to fit: "Sam M." is never Sam Jansen.
    """
    voornaam, *rest = gewone_letters(label).split() or [""]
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
        if len(woorden := gewone_letters(p["naam"]).split()) > 1 and past(woorden[1:])
    ]
