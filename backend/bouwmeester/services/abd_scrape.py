"""Benoemingen van topambtenaren, uit het nieuws van de Algemene Bestuursdienst.

De sitemap van algemenebestuursdienst.nl geeft de adressen van de nieuwsberichten;
elk bericht heeft een kop als "Naam directeur Iets bij JenV" en een inleiding met
de ingangsdatum. De overzichtspagina zelf laat zonder browser geen berichten zien
en gaf ook met browser bij elk paginanummer de eerste pagina.

Per benoeming komt er een plaatsing met bron='abd_scrape'. Een nieuwe benoeming
beëindigt de vorige van dezelfde persoon, want een ABD'er heeft één functie. Alleen
een waarneming komt ernaast. Een plaatsing komt pas op de dag dat iemand begint.

Het nieuws meldt ook wie er weggaat en wie iemand opvolgt. Een plaatsing van de sync
zelf eindigt dan; over wie met de hand is ingevoerd krijgt een beheerder een signaal
(`vertrek.py`).

Namen en functies staan openbaar op de site (AVG art. 6.1.e). Heeft iemand met die
naam al een account, dan doet de sync niets: een plaatsing bepaalt wat iemand mag
zien, en een naam in het nieuws mag dat niet veranderen.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import delete, exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome
from bouwmeester.services.syncs.dates import DATUM, datum_van, parse_datum
from bouwmeester.services.syncs.http import get_text, http_client
from bouwmeester.services.syncs.names import naam_sleutel
from bouwmeester.services.syncs.persons import (
    find_public_person,
    is_known_user,
    reachable,
)
from bouwmeester.services.syncs.webpage import main_content, page_root, text_of
from bouwmeester.services.vertrek import VertrekSignaal, signaleer_vertrek

BASE_URL = "https://www.algemenebestuursdienst.nl"
BRON = "abd_scrape"
# De sitemap is in delen geknipt, op volgorde van wijziging: het nieuws zit vooraan.
# Verder dan dit deel hoeft de sync nooit.
_LAATSTE_SITEMAP = 20
_NIEUWS_RE = re.compile(
    re.escape(BASE_URL) + r"/actueel/nieuws/(\d{4})/(\d{2})/(\d{2})/[a-z0-9\-.]+"
)
DAGEN_TERUG = 90
# Zo ver terug leest de sync mee: een op de twintig benoemingen wordt langer dan
# negentig dagen van tevoren bekendgemaakt, en een vertrek vaak ook.
DAGEN_LEZEN = 270
_CONCURRENT_REQUESTS = 4

MINISTERIE_PER_AFKORTING: dict[str, str] = {
    "az": "Algemene Zaken",
    "bzk": "Binnenlandse Zaken en Koninkrijksrelaties",
    "buza": "Buitenlandse Zaken",
    "bz": "Buitenlandse Zaken",
    "ez": "Economische Zaken en Klimaat",
    "ezk": "Economische Zaken en Klimaat",
    "fin": "Financiën",
    "ienw": "Infrastructuur en Waterstaat",
    "jenv": "Justitie en Veiligheid",
    "ocw": "Onderwijs, Cultuur en Wetenschap",
    "szw": "Sociale Zaken en Werkgelegenheid",
    "vws": "Volksgezondheid, Welzijn en Sport",
    "lnv": "Landbouw, Visserij, Voedselzekerheid en Natuur",
    "lvvn": "Landbouw, Visserij, Voedselzekerheid en Natuur",
    "kgg": "Klimaat en Groene Groei",
    "vro": "Volkshuisvesting en Ruimtelijke Ordening",
    "aenm": "Asiel en Migratie",
}

# Diensten die niet altijd zelf in de app staan: dan het ministerie erboven.
MINISTERIE_PER_DIENST: dict[str, str] = {
    "belastingdienst": "Financiën",
    "douane": "Financiën",
    "fiod": "Financiën",
    "nctv": "Justitie en Veiligheid",
    "politie": "Justitie en Veiligheid",
    "nationale politie": "Justitie en Veiligheid",
    "dji": "Justitie en Veiligheid",
    "nfi": "Justitie en Veiligheid",
    "ind": "Asiel en Migratie",
    "ilt": "Infrastructuur en Waterstaat",
    "rijkswaterstaat": "Infrastructuur en Waterstaat",
}


@dataclass(frozen=True)
class Benoeming:
    naam: str
    functietitel: str
    # Van precies naar ruim: eerst de dienst, dan het ministerie erboven.
    organisaties: tuple[str, ...]
    ingangsdatum: date
    url: str = ""
    kop: str = ""
    gepubliceerd: date | None = None

    @property
    def is_waarneming(self) -> bool:
        return self.functietitel.lower().startswith(("waarnemend", "interim"))


@dataclass(frozen=True)
class Vertrek:
    """Iemand verlaat een functie, volgens het bericht met deze kop."""

    naam: str
    kop: str
    url: str
    gepubliceerd: date
    # Vanaf wanneer iemand weg is, als het bericht dat zegt.
    per: date | None = None


@dataclass
class AbdFeed:
    benoemingen: list[Benoeming]
    berichten: int
    vertrokken: list[Vertrek] = field(default_factory=list)

    def __len__(self) -> int:
        return self.berichten


# --- Lezen ---

# Het woord waar de functie begint. Het hele woord, want een "procesdirecteur" is
# geen "directeur" die "proces" heet.
_FUNCTIE_RE = re.compile(
    r"\b(?:waarnemend|interim|plaatsvervangend|algemeen|nieuwe|beoogd|lid|MT-lid|"
    r"(?:onder|vice-?)?voorzitter|kwartiermaker|chief|ambassadeur|raadadviseur|"
    r"politiechef|griffier|(?:[a-z]+-?)?manager|"
    r"(?:[a-z]+-?)?(?:directeur|hoofd|inspecteur|secretaris)(?:-generaal)?)\b",
    # "Centrumhoofd" staat ook weleens met een hoofdletter.
    re.IGNORECASE,
)
_TUSSENVOEGSELS = frozenset(
    "van de den der het ten ter te in op aan bij la le du von y el al ben".split()
) | {"'t", "’t", "d'", "d’", "-", "–"}
_GEEN_NAAM = frozenset(
    "benoeming benoemingen vertrek afscheid nieuwe podcast interview".split()
)
_INGANG_RE = re.compile(
    rf"\b(?:met ingang van|(?:uiterlijk\s+)?per|vanaf|start(?: per| op)?|in op)\s+"
    rf"{DATUM}",
    re.IGNORECASE,
)
# Zoals het ook staat, maar niet altijd over de ingang gaat: alleen met het
# werkwoord erbij.
_INGANG_WERKWOORD_RE = re.compile(
    rf"\b(?:benoeming gaat(?: in)?(?: per| op)?|begint(?: per| op)?|"
    rf"voor de periode(?: van)?)\s+{DATUM}|^Op\s+{DATUM.replace('?P<', '?P<op_')}"
    r"\s+(?:start|begint|wordt)\b",
    re.IGNORECASE,
)
_NAAM = r"(?P<naam>[A-Z][\w’'.-]+(?:\s+(?:[a-z’']{1,3}|[A-Z][\w’'-]+|[-–])){1,6}?)"
_VERTREK_RE = re.compile(
    rf"^(?:{_NAAM}\s+(?:verlaat|vertrekt|stopt|neemt afscheid|gaat met pensioen|"
    r"kondigt (?:\w+ )?vertrek aan|(?:is |wordt )?voorgedragen als|"
    r"beoogd (?:minister|staatssecretaris)|legt\b.*\bneer$|"
    r"draagt\b.*\brol\b.*\bover)"
    rf"|(?:Vertrek|Afscheid)\s+(?:van\s+)?{_NAAM.replace('?P<naam>', '?P<vertrekt>')}"
    r"(?=\s+(?:bij|als)\b|$))"
)
_OPVOLGER_RE = re.compile(
    rf"\bvolgt\s+(?:daarmee\s+|hiermee\s+)?{_NAAM}\s+op\b"
    rf"|\b(?:als\s+)?opvolger\s+van\s+"
    rf"{_NAAM.replace('?P<naam>', '?P<voorganger>')}(?=[,.]|\s+(?:die|als|bij)\b|$)"
)
_VERTREKDATUM_RE = re.compile(
    rf"\b(?:met ingang van|uiterlijk|per|vanaf|op|tot)\s+{DATUM}", re.IGNORECASE
)


def _is_persoonsnaam(tekst: str) -> bool:
    woorden = tekst.split()
    return (
        len(woorden) >= 2
        and woorden[0].lower() not in _GEEN_NAAM
        and woorden[-1][0].isupper()
        and all(w[0].isupper() or w in _TUSSENVOEGSELS for w in woorden)
    )


def _schone_naam(tekst: str) -> str:
    """De naam, zonder "Benoeming" ervoor of "als" erachter."""
    tekst = re.sub(r"^Benoeming\s+(?:van\s+)?", "", tekst.strip())
    return re.sub(r"\s+(?:als|tot|wordt|benoemd tot|is)$", "", tekst)


def herstel_naam(naam: str) -> str | None:
    """De echte naam achter een naam die eerder verkeerd uit een kop kwam.

    "Benoeming Kim Test" en "Kim Test proces" heten Kim Test. ``None`` als de naam
    al goed is, of als er geen naam in te herkennen is.
    """
    if _is_persoonsnaam(naam):
        return None
    schoon = _schone_naam(naam)
    if not _is_persoonsnaam(schoon):
        schoon = re.sub(r"(?:\s+[a-z-]+)+$", "", schoon)
    return schoon if _is_persoonsnaam(schoon) else None


def parse_kop(kop: str) -> tuple[str, str, tuple[str, ...]] | None:
    """(naam, functie, organisaties) uit "Naam functie bij organisatie".

    Staat er geen "bij", dan zit de organisatie nog achter aan de functie.
    """
    functie = _FUNCTIE_RE.search(kop)
    if functie is None or _VERTREK_RE.match(kop):
        return None
    naam = _schone_naam(kop[: functie.start()])
    rest = kop[functie.start() :].strip()
    functietitel, *organisaties = re.split(r"\s+bij\s+", rest)
    # Meer mensen in een kop: alleen de eerste heeft een naam.
    functietitel = re.split(r"\s+en\s+(?:twee|drie|vier|vijf)\s+", functietitel)[0]
    namen = [
        re.sub(r"^(?:de|het)\s+", "", deel.strip(), flags=re.IGNORECASE)
        for organisatie in organisaties
        for deel in re.split(r"\s+met\s+in\s+portefeuille\s+.*$|,\s+", organisatie)
        if deel.strip()
    ]
    if not _is_persoonsnaam(naam):
        return None
    return naam, functietitel.strip(" ,"), tuple(namen)


def parse_vertrek(kop: str) -> str | None:
    """Wie er volgens de kop weggaat."""
    gevonden = _VERTREK_RE.match(kop)
    naam = gevonden and (gevonden["naam"] or gevonden["vertrekt"])
    return naam if naam and _is_persoonsnaam(naam) else None


def parse_voorgangers(tekst: str) -> list[str]:
    """Wie er volgens de tekst is opgevolgd."""
    namen = (m["naam"] or m["voorganger"] for m in _OPVOLGER_RE.finditer(tekst))
    return [naam for naam in namen if _is_persoonsnaam(naam)]


def parse_ingangsdatum(tekst: str, gepubliceerd: date | None = None) -> date | None:
    gevonden = _INGANG_RE.search(tekst)
    if gevonden is not None:
        return datum_van(gevonden, gepubliceerd)
    gevonden = _INGANG_WERKWOORD_RE.search(tekst)
    return parse_datum(gevonden.group(0), gepubliceerd) if gevonden else None


def parse_vertrekdatum(tekst: str, gepubliceerd: date) -> date | None:
    """De eerste datum vanaf het bericht; wat ervoor ligt gaat over de loopbaan."""
    for gevonden in _VERTREKDATUM_RE.finditer(tekst):
        dag = datum_van(gevonden, gepubliceerd)
        if dag is not None and dag >= gepubliceerd:
            return dag
    return None


def parse_bericht(page: str) -> tuple[str, list[str]]:
    """(kop, alinea's) van een nieuwsbericht."""
    root = page_root(page)
    kop = text_of(root.find(".//h1")) if root is not None else ""
    main = main_content(page)
    alineas = main.iter("p") if main is not None else ()
    return kop, [tekst for tekst in map(text_of, alineas) if tekst]


def lees_bericht(
    kop: str, alineas: list[str], url: str, gepubliceerd: date
) -> tuple[Benoeming | None, list[Vertrek]]:
    """Wie er volgens een bericht begint, en wie er weggaat."""
    inleiding = alineas[0] if alineas else ""
    weg = parse_vertrek(kop)
    if weg is not None:
        per = next(
            filter(None, (parse_vertrekdatum(a, gepubliceerd) for a in alineas[:3])),
            None,
        )
        return None, [Vertrek(weg, kop, url, gepubliceerd, per)]
    gelezen = parse_kop(kop)
    if gelezen is None:
        return None, []
    naam, functietitel, organisaties = gelezen
    ingang = parse_ingangsdatum(inleiding, gepubliceerd)
    if ingang is None:
        # Verderop in het bericht telt alleen wat echt over de benoeming gaat.
        ingang = next(
            (
                parse_datum(m.group(0), gepubliceerd)
                for a in alineas[1:]
                if (m := re.search(rf"benoeming gaat\b.{{0,12}}?{DATUM}", a))
            ),
            None,
        )
    benoeming = Benoeming(
        naam=naam,
        functietitel=functietitel,
        organisaties=organisaties,
        ingangsdatum=ingang or gepubliceerd,
        url=url,
        kop=kop,
        gepubliceerd=gepubliceerd,
    )
    if benoeming.is_waarneming:
        # Wie waarneemt, volgt niemand op.
        return benoeming, []
    return benoeming, [
        Vertrek(voorganger, kop, url, gepubliceerd, benoeming.ingangsdatum)
        for voorganger in dict.fromkeys(
            n for alinea in alineas for n in parse_voorgangers(alinea)
        )
        if voorganger != naam
    ]


def parse_sitemap(xml: str) -> dict[str, date]:
    """{adres: publicatiedatum} van de nieuwsberichten in een sitemap."""
    berichten: dict[str, date] = {}
    for gevonden in _NIEUWS_RE.finditer(xml):
        jaar, maand, dag = map(int, gevonden.groups())
        try:
            berichten[gevonden.group(0)] = date(jaar, maand, dag)
        except ValueError:
            continue
    return berichten


async def fetch_benoemingen(_session: AsyncSession) -> AbdFeed:
    vandaag = date.today()
    vanaf = vandaag - timedelta(days=DAGEN_LEZEN)
    recent = vandaag - timedelta(days=DAGEN_TERUG)
    tegelijk = asyncio.Semaphore(_CONCURRENT_REQUESTS)
    async with http_client() as client:
        adressen: dict[str, date] = {}
        for nummer in range(1, _LAATSTE_SITEMAP + 1):
            deel = parse_sitemap(
                await get_text(client, f"{BASE_URL}/sitemap/{nummer}.xml")
            )
            adressen |= deel
            if max(deel.values(), default=date.min) < vanaf:
                break

        async def bericht(
            url: str, gepubliceerd: date
        ) -> tuple[str, date, str, list[str]]:
            async with tegelijk:
                page = await get_text(client, url)
            return url, gepubliceerd, *parse_bericht(page)

        berichten = await asyncio.gather(
            *(bericht(url, dag) for url, dag in adressen.items() if dag >= vanaf)
        )

    feed = AbdFeed([], berichten=len(berichten))
    for url, gepubliceerd, kop, alineas in berichten:
        benoeming, vertrokken = lees_bericht(kop, alineas, url, gepubliceerd)
        feed.vertrokken += vertrokken
        if benoeming is not None:
            # Wat ouder is stond er al in, tenzij het nu pas ingaat.
            if max(gepubliceerd, benoeming.ingangsdatum) >= recent:
                feed.benoemingen.append(benoeming)
    if berichten and not feed.benoemingen:
        raise SuspiciousResultError(
            f"In {len(berichten)} nieuwsberichten was geen enkele benoeming te lezen. "
            "Waarschijnlijk zijn de berichten anders opgebouwd."
        )
    return feed


# --- Verwerken ---


_LEIDT_RE = re.compile(
    r"^(?:(?:waarnemend|interim)\s+)?"
    r"(?P<rang>directeur-generaal|directeur)\s+(?P<naam>.+)$",
    re.I,
)
_LEIDT_TYPE = {
    "directeur-generaal": "directoraat_generaal",
    "directeur": "directie",
}


class _Organisaties:
    """De lopende organisaties, op te zoeken met wat er in een kop staat."""

    def __init__(self, eenheden: list[OrganisatieEenheid]) -> None:
        self._per_afkorting: dict[str, list[OrganisatieEenheid]] = {}
        self._per_naam: dict[str, list[OrganisatieEenheid]] = {}
        self._boven = {e.id: e.parent_id for e in eenheden}
        self._ministeries = {e.id for e in eenheden if e.type == "ministerie"}
        for eenheid in eenheden:
            if eenheid.afkorting:
                self._per_afkorting.setdefault(eenheid.afkorting.lower(), []).append(
                    eenheid
                )
            self._per_naam.setdefault(naam_sleutel(eenheid.naam), []).append(eenheid)

    @staticmethod
    def _de_ene(
        kandidaten: list[OrganisatieEenheid],
    ) -> OrganisatieEenheid | None:
        """De enige kandidaat, of de enige uit het officiële register."""
        if len(kandidaten) == 1:
            return kandidaten[0]
        officieel = [k for k in kandidaten if k.tooi_uri]
        return officieel[0] if len(officieel) == 1 else None

    def _ministerie(self, naam: str | None) -> OrganisatieEenheid | None:
        if naam is None:
            return None
        return self._de_ene(
            [
                e
                for e in self._per_naam.get(naam_sleutel(naam), [])
                if e.type == "ministerie"
            ]
        )

    def zoek(
        self, organisatie: str, *, precies: bool = False
    ) -> OrganisatieEenheid | None:
        afkorting = organisatie.lower()
        sleutel = naam_sleutel(organisatie)
        gevonden = (
            self._ministerie(MINISTERIE_PER_AFKORTING.get(afkorting))
            or self._ministerie(organisatie)
            or self._de_ene(self._per_afkorting.get(afkorting, []))
            or self._de_ene(self._per_naam.get(sleutel, []))
        )
        if gevonden is None and len(sleutel) >= 6 and not precies:
            # "Raad van State" voor "Afdeling advisering Raad van State" mag,
            # zolang er maar één is die zo heet.
            gevonden = self._de_ene(
                [
                    e
                    for naam, eenheden in self._per_naam.items()
                    if re.search(rf"\b{re.escape(sleutel)}\b", naam)
                    for e in eenheden
                ]
            )
        return gevonden or self._ministerie(MINISTERIE_PER_DIENST.get(sleutel))

    def van(self, benoeming: Benoeming) -> tuple[str, OrganisatieEenheid] | None:
        """De functie en waar die is."""
        for organisatie in benoeming.organisaties:
            if (eenheid := self.zoek(organisatie)) is not None:
                return benoeming.functietitel, eenheid
        if benoeming.organisaties:
            return None
        # "directeur Dienst Voorbeeld": het langste einde dat een organisatie is.
        woorden = benoeming.functietitel.split()
        for i in range(1, len(woorden)):
            naam = re.sub(r"^(?:de|het)\s+", "", " ".join(woorden[i:]))
            if (eenheid := self.zoek(naam, precies=True)) is not None:
                functie = re.sub(
                    r"(?:\s+(?:van|voor|de|het))+$", "", " ".join(woorden[:i])
                )
                return functie, eenheid
        return None

    def _valt_onder(self, eenheid: OrganisatieEenheid, boven: uuid.UUID) -> bool:
        gezien: set[uuid.UUID] = set()
        huidig = eenheid.parent_id
        while huidig is not None and huidig not in gezien:
            if huidig == boven:
                return True
            gezien.add(huidig)
            huidig = self._boven.get(huidig)
        return False

    def is_ruimer(self, plek: uuid.UUID, eenheid: OrganisatieEenheid) -> bool:
        """Ligt *plek* boven de eenheid, of is het een ministerie en zij niet?

        Een dienst als het NFI staat in TOOI niet onder zijn ministerie.
        """
        return self._valt_onder(eenheid, plek) or (
            plek in self._ministeries and eenheid.type != "ministerie"
        )

    def onderdeel(
        self, functietitel: str, organisatie: OrganisatieEenheid
    ) -> OrganisatieEenheid:
        """Het onderdeel dat iemand leidt, als dat onder de organisatie bestaat.

        "directeur-generaal Voorbeeld bij EZK" hoort bij dat directoraat-generaal
        en niet los onder het ministerie.
        """
        if (m := _LEIDT_RE.match(functietitel)) is None:
            return organisatie
        type_ = _LEIDT_TYPE[m["rang"].lower()]
        kandidaten = [
            e
            for e in self._per_naam.get(naam_sleutel(m["naam"]), [])
            if e.type == type_ and self._valt_onder(e, organisatie.id)
        ]
        return kandidaten[0] if len(kandidaten) == 1 else organisatie


async def _plaatsingen_van(
    session: AsyncSession, persoon: Person
) -> list[PersonOrganisatieEenheid]:
    return list(
        (
            await session.execute(
                select(PersonOrganisatieEenheid).where(
                    PersonOrganisatieEenheid.person_id == persoon.id,
                    PersonOrganisatieEenheid.bron == BRON,
                )
            )
        ).scalars()
    )


async def _herstel_namen(session: AsyncSession, outcome: SyncOutcome) -> None:
    """Geef wie "Benoeming Kim Test" heet de eigen naam terug.

    Zo las de sync ze tot januari 2027. Staat Kim Test er ook zelf in, dan gaan de
    plaatsingen daarheen, behalve als die de app gebruikt: dan vervallen ze.
    """
    fout = (
        await session.execute(
            select(Person).where(Person.bron == BRON, ~Person.is_agent, ~reachable())
        )
    ).scalars()
    for persoon in fout:
        naam = herstel_naam(persoon.naam)
        if naam is None:
            continue
        echt = await find_public_person(session, naam)
        if echt is None and not await is_known_user(session, naam):
            outcome.notes.append(f"{persoon.naam} heet nu {naam}.")
            persoon.naam = naam
            outcome.changed += 1
            continue
        if await _heeft_meer(session, persoon):
            outcome.warnings.append(
                f"{persoon.naam} is {naam}, maar er hangt werk aan. Voeg ze samen."
            )
            continue
        bezet = {
            p.organisatie_eenheid_id
            for p in (await _plaatsingen_van(session, echt) if echt else [])
            if p.eind_datum is None
        }
        for plaatsing in await _plaatsingen_van(session, persoon):
            if echt is None or plaatsing.organisatie_eenheid_id in bezet:
                await session.delete(plaatsing)
            else:
                plaatsing.person_id = echt.id
        await session.flush()
        await session.execute(delete(Person).where(Person.id == persoon.id))
        outcome.notes.append(f"{persoon.naam} is samengevoegd met {naam}.")
        outcome.changed += 1
    await session.flush()


async def _heeft_meer(session: AsyncSession, persoon: Person) -> bool:
    """Verwijst er nog iets naar deze persoon, behalve wat de sync zelf maakte?"""
    for tabel in Person.metadata.tables.values():
        if tabel.name == TooiSyncLog.__tablename__:
            continue
        for kolom in tabel.columns:
            if not any(
                fk.column.table is Person.__table__ for fk in kolom.foreign_keys
            ):
                continue
            voorwaarden = [kolom == persoon.id]
            if tabel is PersonOrganisatieEenheid.__table__:
                voorwaarden.append(tabel.c.bron != BRON)
            if await session.scalar(select(exists().where(*voorwaarden))):
                return True
    return False


async def _draai_terug(
    session: AsyncSession, plaatsing: PersonOrganisatieEenheid
) -> None:
    """Haal een functie weg die nog niet begonnen is, en heropen de vorige."""
    vorige = [
        p
        for p in await session.scalars(
            select(PersonOrganisatieEenheid).where(
                PersonOrganisatieEenheid.person_id == plaatsing.person_id,
                PersonOrganisatieEenheid.bron == BRON,
                PersonOrganisatieEenheid.eind_datum == plaatsing.start_datum,
            )
        )
    ]
    await session.delete(plaatsing)
    await session.flush()
    for p in vorige:
        p.eind_datum = None
    await session.flush()


async def _beeindig(
    session: AsyncSession,
    plaatsing: PersonOrganisatieEenheid,
    per: date,
    sync_run_id: uuid.UUID,
    note: str,
) -> None:
    plaatsing.eind_datum = max(per, plaatsing.start_datum)
    session.add(
        TooiSyncLog(
            sync_run_id=sync_run_id,
            bron=BRON,
            action="soft_delete",
            person_id=plaatsing.person_id,
            organisatie_eenheid_id=plaatsing.organisatie_eenheid_id,
            note=note,
        )
    )


async def apply_benoemingen(
    session: AsyncSession, feed: AbdFeed, sync_run_id: uuid.UUID
) -> SyncOutcome:
    outcome = SyncOutcome()
    organisaties = _Organisaties(
        list(
            (
                await session.execute(
                    select(OrganisatieEenheid).where(
                        OrganisatieEenheid.geldig_tot.is_(None)
                    )
                )
            ).scalars()
        )
    )
    vandaag = date.today()
    onbekend: list[str] = []
    met_account = 0
    signalen: list[VertrekSignaal] = []

    await _herstel_namen(session, outcome)
    for plaatsing in (
        await session.scalars(
            select(PersonOrganisatieEenheid).where(
                PersonOrganisatieEenheid.bron == BRON,
                PersonOrganisatieEenheid.start_datum > vandaag,
            )
        )
    ).all():
        await _draai_terug(session, plaatsing)
        outcome.changed += 1

    for benoeming in sorted(feed.benoemingen, key=lambda b: b.ingangsdatum):
        gevonden = organisaties.van(benoeming)
        begonnen = benoeming.ingangsdatum <= vandaag
        if gevonden is not None and begonnen:
            signalen.append(
                VertrekSignaal(
                    naam=benoeming.naam,
                    kop=benoeming.kop or benoeming.functietitel,
                    url=benoeming.url,
                    gepubliceerd=benoeming.gepubliceerd or benoeming.ingangsdatum,
                    per=benoeming.ingangsdatum,
                    nieuwe_eenheid_id=gevonden[1].id,
                )
            )
        persoon = await find_public_person(session, benoeming.naam)
        if persoon is None and await is_known_user(session, benoeming.naam):
            met_account += 1
            continue
        if gevonden is None:
            onbekend.append((*benoeming.organisaties, benoeming.functietitel)[0])
            continue
        functietitel, organisatie = gevonden
        eenheid = organisaties.onderdeel(functietitel, organisatie)
        eerdere = await _plaatsingen_van(session, persoon) if persoon else []
        if not any(p.organisatie_eenheid_id == eenheid.id for p in eerdere):
            begin = (benoeming.ingangsdatum, benoeming.gepubliceerd)
            # De dienst of het onderdeel kwam er later bij: de functie verhuist
            # erheen van de ruimere plek waar de sync haar eerst zette.
            for p in eerdere:
                if (
                    organisaties.is_ruimer(p.organisatie_eenheid_id, eenheid)
                    and p.functietitel == functietitel
                    and p.start_datum in begin
                    and p.eind_datum is None
                ):
                    p.organisatie_eenheid_id = eenheid.id
                    outcome.changed += 1
            await session.flush()
        # Zonder datum in het bericht begon iemand op de dag van het bericht.
        geschat = next(
            (
                p
                for p in eerdere
                if p.organisatie_eenheid_id == eenheid.id
                and p.start_datum == benoeming.gepubliceerd
                and p.start_datum != benoeming.ingangsdatum
            ),
            None,
        )
        if not begonnen:
            # De plaatsing komt pas op de dag zelf; tot dan geldt de oude functie.
            if geschat is not None:
                await _draai_terug(session, geschat)
                outcome.changed += 1
            continue
        if geschat is not None and geschat.functietitel == functietitel:
            geschat.start_datum = benoeming.ingangsdatum
            outcome.changed += 1
            continue
        open_ = [p for p in eerdere if p.eind_datum is None]
        if any(p.start_datum > benoeming.ingangsdatum for p in open_):
            continue  # Er is al een latere functie.
        if any(
            p.functietitel == functietitel
            # Of iemand hing de plaatsing intussen ergens anders onder.
            and (
                p.organisatie_eenheid_id == eenheid.id
                or p.start_datum == benoeming.ingangsdatum
            )
            for p in eerdere
        ):
            continue

        if persoon is None:
            persoon = Person(naam=benoeming.naam, bron=BRON)
            session.add(persoon)
            await session.flush()
        for plaatsing in open_:
            if (
                benoeming.is_waarneming
                and plaatsing.organisatie_eenheid_id != eenheid.id
            ):
                continue
            await _beeindig(
                session,
                plaatsing,
                benoeming.ingangsdatum,
                sync_run_id,
                f"opgevolgd door de benoeming tot {functietitel}",
            )
        # Eerst afsluiten: er mag maar één open plaatsing per organisatie zijn.
        await session.flush()
        session.add(
            PersonOrganisatieEenheid(
                person_id=persoon.id,
                organisatie_eenheid_id=eenheid.id,
                dienstverband="extern",
                functietitel=functietitel,
                bron=BRON,
                start_datum=benoeming.ingangsdatum,
            )
        )
        outcome.added += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron=BRON,
                action="add",
                person_id=persoon.id,
                organisatie_eenheid_id=eenheid.id,
                after={
                    "naam": benoeming.naam,
                    "functietitel": functietitel,
                    "van": benoeming.ingangsdatum.isoformat(),
                    "bericht": benoeming.url,
                },
            )
        )
        await session.flush()

    for vertrek in feed.vertrokken:
        if vertrek.per is not None and vertrek.per > vandaag:
            continue
        signalen.append(
            VertrekSignaal(
                naam=vertrek.naam,
                kop=vertrek.kop,
                url=vertrek.url,
                gepubliceerd=vertrek.gepubliceerd,
                per=vertrek.per,
            )
        )
        # Een voordracht is nog geen benoeming: dat beslist een mens.
        if vertrek.per is None or "voorgedragen" in vertrek.kop:
            continue
        persoon = await find_public_person(session, vertrek.naam)
        for plaatsing in await _plaatsingen_van(session, persoon) if persoon else []:
            if (
                plaatsing.eind_datum is None
                and plaatsing.start_datum < vertrek.gepubliceerd
            ):
                await _beeindig(
                    session, plaatsing, vertrek.per, sync_run_id, vertrek.kop
                )
                outcome.ended += 1
    await session.flush()
    await signaleer_vertrek(session, BRON, signalen, outcome)

    if onbekend:
        outcome.notes.append(
            f"Organisatie niet gevonden voor {len(onbekend)} benoemingen: "
            f"{', '.join(sorted(set(onbekend)))}."
        )
    if met_account:
        outcome.notes.append(
            f"{met_account} benoemingen zijn van iemand die zelf in de app zit. "
            "Die plaatsing past de sync niet aan."
        )
    return outcome
