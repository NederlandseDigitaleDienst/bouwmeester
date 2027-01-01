"""Directoraten-generaal en directies van de organogrammen op rijksoverheid.nl.

TOOI houdt op bij het ministerie. De laag eronder staat op
`rijksoverheid.nl/ministeries/<slug>/organisatie/organogram`: een lijst links naar
de onderdelen, en op de pagina van een onderdeel de directies, als kopjes of als
lijstje onder het kopje "Directies". Staat het organogram ergens anders, zoals bij
IenW, dan volgt de sync de links vanaf de pagina van het ministerie.

Wat de sync wel en niet doet:
- Nieuwe onderdelen en directies toevoegen met bron='organogram_scrape'.
- Nooit iets wijzigen of toevoegen onder wat met de hand is ingevoerd.
- Nooit opnieuw aanmaken wat in de app is verplaatst, hernoemd of beëindigd. De site
  loopt bij een herindeling maanden achter.
- Nooit iets beëindigen. Wat van de site verdween, telt de sync in een opmerking.
"""

from __future__ import annotations

import asyncio
import logging
import re
import unicodedata
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field

import httpx
from lxml.html import HtmlElement
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.org_naam import OrganisatieEenheidNaam
from bouwmeester.models.org_parent import OrganisatieEenheidParent
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome
from bouwmeester.services.syncs.http import http_client, request
from bouwmeester.services.syncs.names import naam_sleutel
from bouwmeester.services.syncs.webpage import main_content, page_root, text_of

log = logging.getLogger(__name__)

BRON = "organogram_scrape"
BASE_URL = "https://www.rijksoverheid.nl"
_CONCURRENT_REQUESTS = 4

# Adressen die niet uit de naam van het ministerie volgen, als de gewone niet
# bestaat.
SLUG_ALIAS: dict[str, tuple[str, ...]] = {
    "ministerie-van-economische-zaken-en-klimaat": (
        "ministerie-van-economische-zaken",
    ),
    "ministerie-van-landbouw-visserij-voedselzekerheid-en-natuur": (
        "ministerie-van-landbouw-natuur-en-voedselkwaliteit",
    ),
}


@dataclass(frozen=True)
class Onderdeel:
    """Een directoraat-generaal, cluster, dienst of ander onderdeel."""

    naam: str
    type: str
    directies: tuple[str, ...] = ()


@dataclass
class OrganogramFeed:
    """Wat de site zegt, per ministerie (id van de eenheid)."""

    per_ministerie: dict[uuid.UUID, list[Onderdeel]] = field(default_factory=dict)
    # Ministeries zonder pagina op de site, met een pagina maar zonder vindbaar
    # organogram, en met een organogram dat leeg lijkt.
    zonder_pagina: list[str] = field(default_factory=list)
    niet_gevonden: list[str] = field(default_factory=list)
    leeg: list[str] = field(default_factory=list)

    def __len__(self) -> int:
        return sum(
            1 + len(onderdeel.directies)
            for onderdelen in self.per_ministerie.values()
            for onderdeel in onderdelen
        )


# --- Namen ---

# Links op een organogram die zelf geen onderdeel zijn: mensen, en pagina's die
# alleen andere organisaties opsommen. Die organisaties komen uit TOOI.
_GEEN_ONDERDEEL_RE = re.compile(
    r"^(?:politieke leiding|bewindspersonen|"
    r"diensten(?: en .*)?|agentschappen|rijksdiensten|inspecties|adviesraden|"
    r"adviescolleges|commissies\b.*|zelfstandige bestuursorganen.*|"
    r"shared service organisaties.*|vertegenwoordiging in het buitenland)$",
    re.IGNORECASE,
)
# Pagina's die zelf geen onderdeel zijn, maar onderdelen opsommen die nergens
# anders staan: de krijgsmachtdelen en de bijzondere eenheden van Defensie.
_OPSOMMING_RE = re.compile(
    r"^(?:militaire leiding|bijzondere organisatie-eenheden)$", re.IGNORECASE
)
# Leiding en staf: alleen de moeite waard als er directies onder hangen.
_LEIDING_RE = re.compile(
    r"^(?:ambtelijke leiding|(?:plaatsvervangend )?secretaris-generaal|"
    r"inspecteur-generaal|stafdiensten|eenheden bestuursstaf)\b",
    re.IGNORECASE,
)


def onderdeel_type(naam: str) -> str:
    n = naam.lower()
    if _LEIDING_RE.match(naam) or "cluster" in n:
        return "cluster"
    if n.startswith(("dg ", "directoraat-generaal", "generale thesaurie")):
        return "directoraat_generaal"
    if (
        "commissie" in n
        or "raad voor" in n
        or n.startswith(
            (
                "nationaal coördinator",
                "nationaal coordinator",
                "regeringscommissaris",
                "bestuurlijk regisseur",
            )
        )
    ):
        return "overig"
    if n.startswith("directie "):
        return "directie"
    if n.startswith(("dienst ", "inspectie ", "agentschap ")) or "autoriteit" in n:
        return "agentschap"
    return "directoraat_generaal" if "directoraat-generaal" in n else "dienst"


def onderdeel_naam(naam: str) -> str:
    """Sommige ministeries noemen het hoofd in plaats van het onderdeel."""
    naam = re.sub(
        r"^(programma)?directeur-generaal\b",
        lambda m: f"{'Programmad' if m.group(1) else 'D'}irectoraat-generaal",
        naam,
        flags=re.IGNORECASE,
    )
    return naam.replace("generaal (DG) ", "generaal ")


# Kopjes op de pagina van een onderdeel die geen directie zijn.
_GEEN_DIRECTIE_RE = re.compile(
    r"^(?:inhoudsopgave|contact\b.*|documenten|uitgelicht|nieuws|service|"
    r"over deze site|verantwoordelijk|leiding\b.*|ambtelijke leiding|"
    r"bestuursraad|bewindspersonen|minister\b.*|de rol van .*|taken\b.*|taak|"
    r"opdracht|adviezen|achtergrond .*|foto.?s|werkwijze\b.*|samenstelling\b.*|"
    r"team\b.*|aanstelling .*|neem contact .*|over\b.*|missie\b.*|"
    r"directoraten-generaal|directoraat-generaal\b.*|"
    r"(?:plaatsvervangend\s+)?(?:directeur|s\s?ecretaris|inspecteur)\b.*|"
    r"secretaris-generaal\b.*|.*:|directies?|directies en .*)$",
    re.IGNORECASE,
)
_LIJSTKOP_RE = re.compile(r"^directies(?: en .*)?$", re.IGNORECASE)
# Een lijst zonder kopje, na "... omvat de volgende onderdelen:" of "Onder de SG
# vallen de directies:".
_LIJSTINTRO_RE = re.compile(
    r"\b(?:de volgende (?:onderdelen|directies)|vallen de directies)\b[^.]*:$",
    re.IGNORECASE,
)
# Buiten een directoraat-generaal of cluster telt een kopje alleen als het zelf
# zegt dat het een directie of afdeling is.
_ZEKER_DIRECTIE_RE = re.compile(
    r"^(?:de )?(?:hoofd|concern|programma)?(?:directie|afdeling)\s+\S", re.IGNORECASE
)


def parse_index(page: str) -> list[tuple[str, str]]:
    """(naam, pad) van ieder onderdeel waarnaar het organogram verwijst."""
    main = main_content(page)
    if main is None:
        return []
    onderdelen: dict[str, str] = {}
    for link in main.iter("a"):
        pad = (link.get("href") or "").removeprefix(BASE_URL).split("#")[0]
        naam = text_of(link)
        if naam and re.fullmatch(r"/ministeries/[^/]+/[^/]+/organogram/[^/?]+", pad):
            onderdelen.setdefault(pad, naam)
    return [(naam, pad) for pad, naam in onderdelen.items()]


def organisatie_links(page: str, slug: str) -> list[str]:
    """Waar het organogram van een ministerie kan staan, het beste eerst.

    Een link naar het organogram zelf, of naar een pagina over de organisatie.
    """
    root = page_root(page)
    if root is None:
        return []
    gevonden: dict[str, None] = {}
    for link in root.iter("a"):
        pad = (link.get("href") or "").removeprefix(BASE_URL).split("#")[0]
        if re.fullmatch(
            rf"/ministeries/{re.escape(slug)}/"
            r"(?:[^/?]*organisatie[^/?]*(?:/organogram)?|organogram)",
            pad,
        ):
            gevonden.setdefault(pad)
    return sorted(gevonden, key=lambda pad: not pad.endswith("/organogram"))


def _punten(lijst: HtmlElement) -> list[str]:
    return [text_of(punt).rstrip(" ;.") for punt in lijst.iterchildren("li")]


def parse_opsomming(page: str) -> list[Onderdeel]:
    """De onderdelen in de eerste lijst van een pagina."""
    main = main_content(page)
    lijst = next(main.iter("ul"), None) if main is not None else None
    if lijst is None:
        return []
    return [
        Onderdeel(
            naam, type_ if (type_ := onderdeel_type(naam)) != "cluster" else "dienst"
        )
        for naam in _punten(lijst)
        if naam
    ]


def _lijst_onder(kop: HtmlElement) -> Iterator[str]:
    """De punten van de eerste lijst na een kopje, tot het volgende kopje."""
    for element in kop.itersiblings():
        if element.tag in ("h1", "h2"):
            return
        if element.tag in ("ul", "ol"):
            yield from _punten(element)
            return


def parse_directies(page: str, onderdeel: str, type_: str) -> tuple[str, ...]:
    """De directies op de pagina van een onderdeel."""
    main = main_content(page)
    if main is None:
        return ()
    alle_koppen = type_ == "directoraat_generaal" or (
        type_ == "cluster" and "leiding" not in onderdeel.lower()
    )
    # Bij een programma beschrijven de kopjes het werk, niet de organisatie.
    if onderdeel.lower().startswith("programma"):
        alle_koppen = False
    gevonden: dict[str, str] = {}
    # Zo'n zin somt alleen bij een cluster directies op, bij een dienst ook teams.
    for kop in main.iter("h2", "p") if type_ == "cluster" else main.iter("h2"):
        tekst = text_of(kop)
        if kop.tag == "p":
            if not _LIJSTINTRO_RE.search(tekst):
                continue
            namen = list(_lijst_onder(kop))
        elif _LIJSTKOP_RE.match(tekst):
            namen = list(_lijst_onder(kop))
        elif _GEEN_DIRECTIE_RE.match(tekst) or not (
            alle_koppen or _ZEKER_DIRECTIE_RE.match(tekst)
        ):
            continue
        else:
            namen = [tekst]
        for naam in namen:
            naam = re.sub(r"^de (?=directie\b)", "", naam, flags=re.IGNORECASE)
            naam = naam[:1].upper() + naam[1:]
            sleutel = naam_sleutel(naam)
            if sleutel and sleutel != naam_sleutel(onderdeel) and len(naam) <= 150:
                gevonden.setdefault(sleutel, naam)
    return tuple(gevonden.values())


# --- Ophalen ---


def slug_van_naam(naam: str) -> str:
    kaal = unicodedata.normalize("NFKD", naam.lower())
    kaal = "".join(c for c in kaal if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", kaal).strip("-")


def _slugs(ministerie: OrganisatieEenheid) -> list[str]:
    naam = ministerie.naam
    if not naam.lower().startswith("ministerie van "):
        naam = f"ministerie van {naam}"
    slugs = [slug_van_naam(naam)]
    slugs.extend(SLUG_ALIAS.get(slugs[0], ()))
    op_site = re.search(r"/ministeries/([a-z0-9-]+)", ministerie.website or "")
    if op_site:
        slugs.append(op_site.group(1))
    return list(dict.fromkeys(slugs))


class _GeenOrganogramError(Exception):
    """Het ministerie heeft een pagina, maar het organogram is niet te vinden."""


async def _fetch_ministerie(
    client: httpx.AsyncClient, tegelijk: asyncio.Semaphore, slugs: list[str]
) -> list[Onderdeel] | None:
    """De onderdelen van een ministerie; ``None`` als het niet op de site staat."""

    async def pagina(pad: str) -> str | None:
        async with tegelijk:
            antwoord = await request(client, BASE_URL + pad, allow_missing=True)
        return None if antwoord.status_code == 404 else antwoord.text

    async def zoek_organogram(slug: str) -> str | None:
        gewoon = await pagina(f"/ministeries/{slug}/organisatie/organogram")
        if gewoon is not None:
            return gewoon
        ministerie = await pagina(f"/ministeries/{slug}")
        if ministerie is None:
            return None
        for pad in organisatie_links(ministerie, slug):
            gevonden = await pagina(pad)
            if gevonden is None:
                continue
            if pad.endswith("/organogram"):
                return gevonden
            for dieper in organisatie_links(gevonden, slug):
                if dieper.endswith("/organogram"):
                    organogram = await pagina(dieper)
                    if organogram is not None:
                        return organogram
        raise _GeenOrganogramError

    for slug in slugs:
        index = await zoek_organogram(slug)
        if index is not None:
            break
    else:
        return None

    async def onderdelen_op(naam: str, pad: str) -> list[Onderdeel]:
        naam = onderdeel_naam(naam)
        if _GEEN_ONDERDEEL_RE.match(naam):
            return []
        if _OPSOMMING_RE.match(naam):
            return parse_opsomming(await pagina(pad) or "")
        type_ = onderdeel_type(naam)
        directies = parse_directies(await pagina(pad) or "", naam, type_)
        if _LEIDING_RE.match(naam) and not directies:
            return []
        return [Onderdeel(naam=naam, type=type_, directies=directies)]

    per_pagina = await asyncio.gather(
        *(onderdelen_op(naam, pad) for naam, pad in parse_index(index))
    )
    return [onderdeel for onderdelen in per_pagina for onderdeel in onderdelen]


async def _ministeries(session: AsyncSession) -> list[OrganisatieEenheid]:
    return list(
        (
            await session.execute(
                select(OrganisatieEenheid)
                .where(
                    OrganisatieEenheid.type == "ministerie",
                    OrganisatieEenheid.geldig_tot.is_(None),
                )
                .order_by(OrganisatieEenheid.naam)
            )
        ).scalars()
    )


async def fetch_organogram(session: AsyncSession) -> OrganogramFeed:
    ministeries = await _ministeries(session)
    if not ministeries:
        raise SuspiciousResultError(
            "Er staan nog geen ministeries in de app. Haal eerst TOOI op."
        )
    feed = OrganogramFeed()
    tegelijk = asyncio.Semaphore(_CONCURRENT_REQUESTS)
    async with http_client() as client:
        for ministerie in ministeries:
            try:
                onderdelen = await _fetch_ministerie(
                    client, tegelijk, _slugs(ministerie)
                )
            except _GeenOrganogramError:
                feed.niet_gevonden.append(ministerie.naam)
                continue
            if onderdelen is None:
                feed.zonder_pagina.append(ministerie.naam)
            elif not onderdelen:
                feed.leeg.append(ministerie.naam)
            else:
                feed.per_ministerie[ministerie.id] = onderdelen
    return feed


# --- Verwerken ---


def _ministerie_boven(
    eenheid: OrganisatieEenheid | None,
    per_id: dict[uuid.UUID, OrganisatieEenheid],
) -> uuid.UUID | None:
    gezien: set[uuid.UUID] = set()
    while eenheid is not None and eenheid.id not in gezien:
        if eenheid.type == "ministerie":
            return eenheid.id
        gezien.add(eenheid.id)
        eenheid = per_id.get(eenheid.parent_id) if eenheid.parent_id else None
    return None


class _Vroeger:
    """Wat ooit onder een ministerie hing, onder elke naam die het had.

    Ook wat daar nu nog hangt staat erin. Wie hier pas zoekt als de lopende boom
    niets geeft, vindt dus wat verplaatst, hernoemd of beëindigd is.
    """

    def __init__(
        self,
        alle: list[OrganisatieEenheid],
        namen: list[OrganisatieEenheidNaam],
        plekken: list[OrganisatieEenheidParent],
    ) -> None:
        per_id = {e.id: e for e in alle}
        sleutels = {e.id: {naam_sleutel(e.naam)} for e in alle}
        for naam in namen:
            sleutels[naam.eenheid_id].add(naam_sleutel(naam.naam))
        ouders = {e.id: {e.parent_id} for e in alle}
        for plek in plekken:
            ouders[plek.eenheid_id].add(plek.parent_id)
        self._per_plek: dict[tuple[uuid.UUID, str], list[OrganisatieEenheid]] = {}
        for eenheid in alle:
            if eenheid.type == "ministerie":
                continue
            ministeries = {
                _ministerie_boven(per_id.get(ouder), per_id)
                for ouder in ouders[eenheid.id]
                if ouder is not None
            } - {None}
            for ministerie_id in ministeries:
                for sleutel in sleutels[eenheid.id]:
                    self._per_plek.setdefault((ministerie_id, sleutel), []).append(
                        eenheid
                    )

    @classmethod
    async def laad(cls, session: AsyncSession) -> _Vroeger:
        return cls(
            list((await session.scalars(select(OrganisatieEenheid))).all()),
            list((await session.scalars(select(OrganisatieEenheidNaam))).all()),
            list((await session.scalars(select(OrganisatieEenheidParent))).all()),
        )

    def zoek(
        self, naam: str, ministerie_id: uuid.UUID, type_: str | None = None
    ) -> OrganisatieEenheid | None:
        is_dg = type_ == "directoraat_generaal"
        kandidaten = [
            e
            for e in self._per_plek.get((ministerie_id, naam_sleutel(naam)), [])
            if (e.type == "directoraat_generaal") == is_dg
        ]
        # Wat nog loopt gaat voor wat beëindigd is.
        return min(kandidaten, key=lambda e: e.geldig_tot is not None, default=None)


class _Boom:
    """De lopende eenheden, op te zoeken op naam."""

    def __init__(self, eenheden: list[OrganisatieEenheid]) -> None:
        self.per_id = {e.id: e for e in eenheden}
        self.per_sleutel: dict[str, list[OrganisatieEenheid]] = {}
        for eenheid in eenheden:
            self._indexeer(eenheid)

    def _indexeer(self, eenheid: OrganisatieEenheid) -> None:
        self.per_sleutel.setdefault(naam_sleutel(eenheid.naam), []).append(eenheid)

    def voeg_toe(self, eenheid: OrganisatieEenheid) -> None:
        self.per_id[eenheid.id] = eenheid
        self._indexeer(eenheid)

    def ministerie_van(self, eenheid: OrganisatieEenheid) -> uuid.UUID | None:
        return _ministerie_boven(eenheid, self.per_id)

    def zoek(
        self, naam: str, ministerie_id: uuid.UUID, type_: str | None = None
    ) -> OrganisatieEenheid | None:
        """Bestaat deze eenheid al? Eerst binnen het ministerie.

        ``type_`` is het type van een onderdeel, leeg voor een directie. Een
        directoraat-generaal en een directie mogen dezelfde naam hebben, zoals
        'DG Klimaat' en 'directie Klimaat'. Buiten het ministerie telt alleen een
        naam die nergens anders voor staat: bijna elk ministerie heeft een
        directie Communicatie en een SG-cluster.
        """
        is_dg = type_ == "directoraat_generaal"
        zelfde_naam = [
            e
            for e in self.per_sleutel.get(naam_sleutel(naam), [])
            if e.type != "ministerie"
        ]
        kandidaten = [
            e for e in zelfde_naam if (e.type == "directoraat_generaal") == is_dg
        ]
        if type_ is not None:
            # Eerdere rondes noemden ook een dienst een directoraat-generaal.
            kandidaten += [e for e in zelfde_naam if e.parent_id == ministerie_id]
        for eenheid in kandidaten:
            if self.ministerie_van(eenheid) == ministerie_id:
                return eenheid
        elders = [
            e for e in kandidaten if type_ not in (None, "cluster") or e.bron == "tooi"
        ]
        if elders:
            return elders[0]
        return self._in_tooi(naam) if type_ not in (None, "cluster") else None

    def _in_tooi(self, naam: str) -> OrganisatieEenheid | None:
        """Een dienst die TOOI al heeft, onder een andere schrijfwijze.

        'Directoraat-generaal Rijkswaterstaat' is Rijkswaterstaat, en soms staat
        er alleen de afkorting.
        """
        kaal = re.sub(
            r"^(?:directoraat-generaal|dg)\s+", "", naam, flags=re.IGNORECASE
        ).casefold()
        gevonden = [
            e
            for e in self.per_id.values()
            if e.bron == "tooi"
            and e.type != "ministerie"
            and (e.naam.casefold() == kaal or e.afkorting == naam)
        ]
        return gevonden[0] if len(gevonden) == 1 else None


async def apply_organogram(
    session: AsyncSession, feed: OrganogramFeed, sync_run_id: uuid.UUID
) -> SyncOutcome:
    boom = _Boom(
        list(
            (
                await session.execute(
                    select(OrganisatieEenheid)
                    .where(OrganisatieEenheid.geldig_tot.is_(None))
                    .order_by(OrganisatieEenheid.created_at, OrganisatieEenheid.id)
                )
            ).scalars()
        )
    )
    vroeger = await _Vroeger.laad(session)
    van_de_site = [e for e in boom.per_id.values() if e.bron == BRON]
    outcome = SyncOutcome(existing=len(van_de_site))
    gezien: set[uuid.UUID] = set()
    verhuisd = 0
    anders: dict[uuid.UUID, str] = {}

    async def maak(naam: str, type_: str, parent: uuid.UUID) -> OrganisatieEenheid:
        eenheid = OrganisatieEenheid(naam=naam, type=type_, parent_id=parent, bron=BRON)
        session.add(eenheid)
        await session.flush()
        boom.voeg_toe(eenheid)
        outcome.added += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="organogram",
                action="add",
                organisatie_eenheid_id=eenheid.id,
                after={"naam": naam, "type": type_},
            )
        )
        return eenheid

    for ministerie_id, onderdelen in feed.per_ministerie.items():
        for onderdeel in onderdelen:
            eenheid = boom.zoek(onderdeel.naam, ministerie_id, onderdeel.type)
            eerder = None
            if eenheid is None:
                eerder = vroeger.zoek(onderdeel.naam, ministerie_id, onderdeel.type)
                if eerder is not None:
                    anders[eerder.id] = onderdeel.naam
                    eenheid = eerder
            if eenheid is None:
                eenheid = await maak(onderdeel.naam, onderdeel.type, ministerie_id)
            gezien.add(eenheid.id)
            zoek_in = boom.ministerie_van(eenheid) if eerder is None else None
            for directie in onderdeel.directies:
                bestaand = boom.zoek(directie, zoek_in or ministerie_id)
                if bestaand is None:
                    bestaand = vroeger.zoek(directie, ministerie_id)
                    if bestaand is not None:
                        anders[bestaand.id] = directie
                        gezien.add(bestaand.id)
                        continue
                if bestaand is not None:
                    gezien.add(bestaand.id)
                    verhuisd += (
                        bestaand.bron == BRON and bestaand.parent_id != eenheid.id
                    )
                elif eerder is None and eenheid.bron == BRON:
                    type_ = (
                        "afdeling"
                        if directie.lower().startswith("afdeling ")
                        else "directie"
                    )
                    nieuw = await maak(directie, type_, eenheid.id)
                    gezien.add(nieuw.id)

    _beschrijf(outcome, feed, boom, van_de_site, gezien, verhuisd)
    if anders:
        outcome.notes.append(
            f"In de app verplaatst, hernoemd of beëindigd, maar nog op de site: "
            f"{', '.join(sorted(anders.values()))}. De sync maakt ze niet opnieuw aan."
        )
    return outcome


def _beschrijf(
    outcome: SyncOutcome,
    feed: OrganogramFeed,
    boom: _Boom,
    van_de_site: list[OrganisatieEenheid],
    gezien: set[uuid.UUID],
    verhuisd: int,
) -> None:
    """Wat een beheerder moet weten, maar de sync niet zelf beslist."""
    if feed.leeg:
        outcome.warnings.append(
            f"Op het organogram van {', '.join(feed.leeg)} staan geen onderdelen; "
            "mogelijk is die pagina anders opgebouwd."
        )
    if feed.niet_gevonden:
        outcome.warnings.append(
            f"Het organogram van {', '.join(feed.niet_gevonden)} is niet te vinden; "
            "mogelijk staat het op een ander adres."
        )
    if feed.zonder_pagina:
        outcome.notes.append(
            f"Geen pagina op rijksoverheid.nl: {', '.join(feed.zonder_pagina)}."
        )
    weg = [
        e
        for e in van_de_site
        if e.id not in gezien and boom.ministerie_van(e) in feed.per_ministerie
    ]
    if weg:
        outcome.notes.append(
            f"{len(weg)} eerder opgehaalde onderdelen staan niet meer op de site. "
            "Ze blijven bestaan tot iemand ze beëindigt."
        )
    if verhuisd:
        outcome.notes.append(
            f"{verhuisd} directies hangen op de site onder een ander onderdeel dan "
            "in de app."
        )
