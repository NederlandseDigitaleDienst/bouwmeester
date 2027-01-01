"""Benoemingen van topambtenaren, uit het nieuws van de Algemene Bestuursdienst.

De sitemap van algemenebestuursdienst.nl geeft de adressen van de nieuwsberichten;
elk bericht heeft een kop als "Naam directeur Iets bij JenV" en een inleiding met
de ingangsdatum. De overzichtspagina zelf laat zonder browser geen berichten zien
en gaf ook met browser bij elk paginanummer de eerste pagina.

Per benoeming komt er een plaatsing met bron='abd_scrape'. Een nieuwe benoeming
beëindigt de vorige van dezelfde persoon, want een ABD'er heeft één functie. Alleen
een waarneming komt ernaast.

Namen en functies staan openbaar op de site (AVG art. 6.1.e). Heeft iemand met die
naam al een account, dan doet de sync niets: een plaatsing bepaalt wat iemand mag
zien, en een naam in het nieuws mag dat niet veranderen.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome
from bouwmeester.services.syncs.http import get_text, http_client
from bouwmeester.services.syncs.names import naam_sleutel
from bouwmeester.services.syncs.persons import find_public_person, is_known_user
from bouwmeester.services.syncs.webpage import main_content, page_root, text_of

BASE_URL = "https://www.algemenebestuursdienst.nl"
BRON = "abd_scrape"
# De sitemap staat op volgorde van wijziging; het nieuws zit vooraan.
_SITEMAPS = (1, 2, 3)
_NIEUWS_RE = re.compile(
    re.escape(BASE_URL) + r"/actueel/nieuws/(\d{4})/(\d{2})/(\d{2})/[a-z0-9\-.]+"
)
DAGEN_TERUG = 90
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

    @property
    def is_waarneming(self) -> bool:
        return self.functietitel.lower().startswith(("waarnemend", "interim"))


@dataclass
class AbdFeed:
    benoemingen: list[Benoeming]
    berichten: int
    # Koppen die een benoeming lijken, maar niet te lezen zijn.
    onleesbaar: int = 0

    def __len__(self) -> int:
        return self.berichten


# --- Lezen ---

# Het woord waar de functie begint. Het hele woord, want een "procesdirecteur" is
# geen "directeur" die "proces" heet.
_FUNCTIE_RE = re.compile(
    r"\b(?:waarnemend|interim|plaatsvervangend|algemeen|nieuwe|beoogd|lid|voorzitter|"
    r"kwartiermaker|chief|ambassadeur|raadadviseur|politiechef|griffier|"
    r"(?:[a-z]+-?)?(?:directeur|hoofd|inspecteur|secretaris)(?:-generaal)?)\b"
)
_TUSSENVOEGSELS = frozenset(
    "van de den der het ten ter te in op aan bij la le du von y el al ben".split()
) | {"'t", "’t", "d'", "d’"}
_MAANDEN = {
    maand: nummer
    for nummer, maand in enumerate(
        (
            "januari februari maart april mei juni juli augustus september oktober "
            "november december"
        ).split(),
        start=1,
    )
}
_INGANGSDATUM_RE = re.compile(
    r"\b(?:met ingang van|per|vanaf|start(?: per| op)?|in op)\s+"
    rf"(\d{{1,2}})\s+({'|'.join(_MAANDEN)})\s+(\d{{4}})",
    re.IGNORECASE,
)


def _is_persoonsnaam(tekst: str) -> bool:
    woorden = tekst.split()
    return (
        len(woorden) >= 2
        and woorden[0].lower() not in ("benoeming", "vertrek", "afscheid", "nieuwe")
        and woorden[-1][0].isupper()
        and all(w[0].isupper() or w in _TUSSENVOEGSELS for w in woorden)
    )


def lijkt_benoeming(kop: str) -> bool:
    functie = _FUNCTIE_RE.search(kop)
    return functie is not None and _is_persoonsnaam(kop[: functie.start()].strip())


def parse_kop(kop: str) -> tuple[str, str, tuple[str, ...]] | None:
    """(naam, functie, organisaties) uit "Naam functie bij organisatie"."""
    functie = _FUNCTIE_RE.search(kop)
    if functie is None:
        return None
    naam = kop[: functie.start()].strip()
    functietitel, *organisaties = re.split(r"\s+bij\s+", kop[functie.start() :])
    namen = [
        re.sub(r"^(?:de|het)\s+", "", deel.strip(), flags=re.IGNORECASE)
        for organisatie in organisaties
        for deel in re.split(r"\s+met\s+in\s+portefeuille\s+.*$|,\s+", organisatie)
        if deel.strip()
    ]
    if not _is_persoonsnaam(naam) or not namen:
        return None
    return naam, functietitel.strip(" ,"), tuple(namen)


def parse_ingangsdatum(tekst: str) -> date | None:
    gevonden = _INGANGSDATUM_RE.search(tekst)
    if gevonden is None:
        return None
    dag, maand, jaar = gevonden.groups()
    try:
        return date(int(jaar), _MAANDEN[maand.lower()], int(dag))
    except ValueError:
        return None


def parse_bericht(page: str) -> tuple[str, str]:
    """(kop, inleiding) van een nieuwsbericht."""
    root = page_root(page)
    kop = text_of(root.find(".//h1")) if root is not None else ""
    main = main_content(page)
    alineas = main.iter("p") if main is not None else ()
    return kop, next(filter(None, map(text_of, alineas)), "")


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
    vanaf = date.today() - timedelta(days=DAGEN_TERUG)
    tegelijk = asyncio.Semaphore(_CONCURRENT_REQUESTS)
    async with http_client() as client:
        adressen: dict[str, date] = {}
        for nummer in _SITEMAPS:
            adressen |= parse_sitemap(
                await get_text(client, f"{BASE_URL}/sitemap/{nummer}.xml")
            )

        async def bericht(url: str, gepubliceerd: date) -> tuple[str, date, str, str]:
            async with tegelijk:
                page = await get_text(client, url)
            return url, gepubliceerd, *parse_bericht(page)

        berichten = await asyncio.gather(
            *(bericht(url, dag) for url, dag in adressen.items() if dag >= vanaf)
        )

    benoemingen: list[Benoeming] = []
    onleesbaar = 0
    for url, gepubliceerd, kop, inleiding in berichten:
        gelezen = parse_kop(kop)
        if gelezen is None:
            onleesbaar += lijkt_benoeming(kop)
            continue
        naam, functietitel, organisaties = gelezen
        benoemingen.append(
            Benoeming(
                naam=naam,
                functietitel=functietitel,
                organisaties=organisaties,
                ingangsdatum=parse_ingangsdatum(inleiding) or gepubliceerd,
                url=url,
            )
        )
    if berichten and not benoemingen:
        raise SuspiciousResultError(
            f"In {len(berichten)} nieuwsberichten was geen enkele benoeming te lezen. "
            "Waarschijnlijk zijn de berichten anders opgebouwd."
        )
    return AbdFeed(benoemingen, berichten=len(berichten), onleesbaar=onleesbaar)


# --- Verwerken ---


class _Organisaties:
    """De lopende organisaties, op te zoeken met wat er in een kop staat."""

    def __init__(self, eenheden: list[OrganisatieEenheid]) -> None:
        self._per_afkorting: dict[str, list[OrganisatieEenheid]] = {}
        self._per_naam: dict[str, list[OrganisatieEenheid]] = {}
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

    def zoek(self, organisatie: str) -> OrganisatieEenheid | None:
        afkorting = organisatie.lower()
        sleutel = naam_sleutel(organisatie)
        gevonden = (
            self._ministerie(MINISTERIE_PER_AFKORTING.get(afkorting))
            or self._ministerie(organisatie)
            or self._de_ene(self._per_afkorting.get(afkorting, []))
            or self._de_ene(self._per_naam.get(sleutel, []))
        )
        if gevonden is None and len(sleutel) >= 6:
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
    onbekend: list[str] = []
    met_account = 0

    for benoeming in sorted(feed.benoemingen, key=lambda b: b.ingangsdatum):
        persoon = await find_public_person(session, benoeming.naam)
        if persoon is None and await is_known_user(session, benoeming.naam):
            met_account += 1
            continue
        eerdere = await _plaatsingen_van(session, persoon) if persoon else []
        open_ = [p for p in eerdere if p.eind_datum is None]
        if any(p.start_datum > benoeming.ingangsdatum for p in open_):
            continue  # Er is al een latere functie.
        eenheid = next(
            filter(None, map(organisaties.zoek, benoeming.organisaties)), None
        )
        if eenheid is None:
            onbekend.append(benoeming.organisaties[0])
            continue
        if any(
            p.functietitel == benoeming.functietitel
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
            plaatsing.eind_datum = benoeming.ingangsdatum
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron=BRON,
                    action="soft_delete",
                    person_id=persoon.id,
                    organisatie_eenheid_id=plaatsing.organisatie_eenheid_id,
                    note=f"opgevolgd door de benoeming tot {benoeming.functietitel}",
                )
            )
        # Eerst afsluiten: er mag maar één open plaatsing per organisatie zijn.
        await session.flush()
        session.add(
            PersonOrganisatieEenheid(
                person_id=persoon.id,
                organisatie_eenheid_id=eenheid.id,
                dienstverband="extern",
                functietitel=benoeming.functietitel,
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
                    "functietitel": benoeming.functietitel,
                    "van": benoeming.ingangsdatum.isoformat(),
                    "bericht": benoeming.url,
                },
            )
        )
        await session.flush()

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
    if feed.onleesbaar:
        outcome.notes.append(
            f"{feed.onleesbaar} koppen lijken een benoeming, maar noemen geen "
            "organisatie."
        )
    return outcome
