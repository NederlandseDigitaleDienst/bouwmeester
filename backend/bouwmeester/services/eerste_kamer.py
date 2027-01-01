"""De leden van de Eerste Kamer, van eerstekamer.nl.

De gegevens van de Tweede Kamer noemen ook Eerste Kamerleden, maar die lijst
wordt daar nauwelijks bijgehouden: in januari 2027 was ruim een derde van de
namen al weg en ontbraken er ruim twintig zittende leden. Die bron geeft nu
alleen nog het nummer waaronder iemand in de Tweede Kamer bekend is.

De ledenlijst heeft initialen en geen begindatum; die staan op de pagina van het
lid. De site staat maar weinig verzoeken achter elkaar toe, dus die pagina wordt
alleen gelezen van wie nog niet goed in de app staat.

De geboortedatum dient om iemand in beide bronnen te herkennen en wordt niet
bewaard.
"""

from __future__ import annotations

import asyncio
import re
import unicodedata
import uuid
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome
from bouwmeester.services.syncs.dates import parse_datum
from bouwmeester.services.syncs.http import get_text, http_client
from bouwmeester.services.syncs.persons import find_public_person, is_known_user
from bouwmeester.services.syncs.webpage import clean, main_content, page_root

BASE_URL = "https://www.eerstekamer.nl"
EENHEID_NAAM = "Eerste Kamer"
BRON = "tk_odata"
ZETELS = 75
# Er staat weleens een zetel leeg, maar nooit meer dan een paar tegelijk.
MINIMUM = 70
_SECONDEN_TUSSEN_PAGINAS = 3.0

_TITEL_ACHTER_RE = re.compile(
    r"(?:\s+(?:LL\.?\s?M\.?|MDR|[BM][A-Z]{1,2}|[BM]Sc|PhD))+$"
)
_LID_RE = re.compile(r"^(?P<naam>.+?)\s+is\s+(?:vanaf|sinds)\s+(?P<sinds>.+)$")
_EERDER_RE = re.compile(
    r"\bvan\s+(\d{1,2} \w+ \d{4})\s+tot\s+(\d{1,2} \w+ \d{4})", re.IGNORECASE
)


@dataclass
class Senator:
    """Een regel van de ledenlijst, aangevuld met wat op de eigen pagina staat."""

    achternaam: str
    fractie: str
    url: str
    geboortedatum: date | None = None
    naam: str | None = None
    sinds: date | None = None
    # Wie het in de app is, als dat al vaststaat.
    person_id: uuid.UUID | None = None


def _sleutel(naam: str) -> str:
    kaal = unicodedata.normalize("NFKD", naam.lower())
    kaal = "".join(c for c in kaal if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^a-z]+", " ", kaal).split())


def _achternaam(naam: str) -> str:
    """'dr. mr. K. van Test-Naam MSc' wordt 'van Test-Naam'."""
    return _TITEL_ACHTER_RE.sub("", naam).rpartition(". ")[2].strip()


def parse_ledenlijst(page: str) -> list[Senator]:
    """Elke link naar een persoon waar ook de anciënniteit bij staat."""
    root = main_content(page)
    if root is None:
        root = page_root(page)
    leden: dict[str, Senator] = {}
    for link in root.iter("a") if root is not None else ():
        url = link.get("href") or ""
        teksten = [t for t in map(clean, link.itertext()) if t]
        if "/persoon/" not in url or len(teksten) < 3:
            continue
        if not any(t.startswith("Anciënniteit") for t in teksten):
            continue
        geboren = next(
            (t for t in teksten if t.startswith("Geboortedatum:")), ""
        ).removeprefix("Geboortedatum:")
        try:
            geboortedatum = datetime.strptime(geboren.strip(), "%d-%m-%Y").date()
        except ValueError:
            geboortedatum = None
        leden[url] = Senator(
            _achternaam(teksten[0]), teksten[1], url, geboortedatum=geboortedatum
        )
    return list(leden.values())


def parse_lid(page: str) -> tuple[str, date | None] | None:
    """(naam, lid sinds) uit de samenvatting van de pagina van een lid.

    Wie van fractie wisselde, is lid sinds de eerste van de aansluitende periodes.
    """
    root = page_root(page)
    for meta in root.iter("meta") if root is not None else ():
        if (meta.get("name") or "").lower() != "description":
            continue
        tekst = clean(meta.get("content") or "")
        gevonden = _LID_RE.match(tekst)
        if gevonden is None:
            return None
        naam = clean(re.sub(r"\([^)]*\)", " ", gevonden["naam"]))
        sinds = parse_datum(gevonden["sinds"])
        eerder = {
            parse_datum(tot): parse_datum(van)
            for van, tot in _EERDER_RE.findall(gevonden["sinds"])
        }
        while sinds in eerder:
            sinds = eerder.pop(sinds)
        return naam, sinds
    return None


def _is_geschat(plaatsing: PersonOrganisatieEenheid) -> bool:
    """Begon de plaatsing op de dag dat de sync haar maakte, omdat de bron toen
    geen begindatum gaf?"""
    return plaatsing.start_datum == plaatsing.created_at.date()


async def _zittend(
    session: AsyncSession, eenheid_id: uuid.UUID
) -> list[tuple[PersonOrganisatieEenheid, Person]]:
    rijen = await session.execute(
        select(PersonOrganisatieEenheid, Person)
        .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
        .where(
            PersonOrganisatieEenheid.bron == BRON,
            PersonOrganisatieEenheid.organisatie_eenheid_id == eenheid_id,
            PersonOrganisatieEenheid.eind_datum.is_(None),
        )
    )
    return [(plaatsing, persoon) for plaatsing, persoon in rijen]


async def _lees_lid(client: httpx.AsyncClient, lid: Senator) -> None:
    gelezen = parse_lid(await get_text(client, f"{BASE_URL}{lid.url}"))
    if gelezen is None:
        raise SuspiciousResultError(
            f"Op {BASE_URL}{lid.url} staat niet meer hoe het lid heet en sinds wanneer."
        )
    lid.naam, lid.sinds = gelezen


async def fetch_eerste_kamer(session: AsyncSession) -> list[Senator]:
    async with http_client() as client:
        leden = parse_ledenlijst(await get_text(client, f"{BASE_URL}/alle_leden"))
        if not MINIMUM <= len(leden) <= ZETELS:
            raise SuspiciousResultError(
                f"De ledenlijst van de Eerste Kamer heeft {len(leden)} namen, "
                f"voor {ZETELS} zetels."
            )
        bekend: dict[uuid.UUID, str] = {}
        eenheid_id = await session.scalar(
            select(OrganisatieEenheid.id).where(
                OrganisatieEenheid.naam == EENHEID_NAAM,
                OrganisatieEenheid.geldig_tot.is_(None),
            )
        )
        if eenheid_id is not None:
            bekend = {
                persoon.id: f" {_sleutel(persoon.naam)}"
                for plaatsing, persoon in await _zittend(session, eenheid_id)
                if not _is_geschat(plaatsing)
            }
        vaker = Counter(_sleutel(lid.achternaam) for lid in leden)
        for lid in leden:
            sleutel = _sleutel(lid.achternaam)
            dezelfde = [i for i, n in bekend.items() if n.endswith(f" {sleutel}")]
            if vaker[sleutel] == 1 and len(dezelfde) == 1:
                lid.person_id = dezelfde[0]
                continue
            await _lees_lid(client, lid)
            await asyncio.sleep(_SECONDEN_TUSSEN_PAGINAS)
    return leden


def _tk_ids(lid: Senator, tk_personen: list[dict]) -> list[str]:
    """Onder welke nummers de Tweede Kamer dit lid kent; soms zijn dat er twee."""
    if lid.geboortedatum is None:
        return []
    return sorted(
        p["Id"]
        for p in tk_personen
        if (p.get("Geboortedatum") or "")[:10] == lid.geboortedatum.isoformat()
        and set(_sleutel(p.get("Achternaam") or "").split())
        & {w for w in _sleutel(lid.achternaam).split() if len(w) > 3}
    )


async def apply_eerste_kamer(
    session: AsyncSession,
    eenheid: OrganisatieEenheid,
    leden: list[Senator],
    tk_personen: list[dict],
    sync_run_id: uuid.UUID,
    stats: SyncOutcome,
) -> None:
    vandaag = date.today()
    per_tk_id = {
        persoon.tk_persoon_id: persoon
        for persoon in (
            await session.execute(
                select(Person).where(Person.tk_persoon_id.is_not(None))
            )
        ).scalars()
    }
    open_ = {
        persoon.id: plaatsing
        for plaatsing, persoon in await _zittend(session, eenheid.id)
    }
    zittend: set[uuid.UUID] = set()
    met_account = 0

    def log(action: str, person_id: uuid.UUID, **velden) -> None:
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron=BRON,
                action=action,
                person_id=person_id,
                organisatie_eenheid_id=eenheid.id,
                **velden,
            )
        )

    for lid in leden:
        tk_ids = _tk_ids(lid, tk_personen)
        persoon = (
            await session.get(Person, lid.person_id)
            if lid.person_id
            else next((per_tk_id[i] for i in tk_ids if i in per_tk_id), None)
        )
        if persoon is None and lid.naam:
            persoon = await find_public_person(session, lid.naam)
            if persoon is None and await is_known_user(session, lid.naam):
                met_account += 1
                continue
            if persoon is None:
                persoon = Person(
                    naam=lid.naam, bron=BRON, tk_persoon_id=next(iter(tk_ids), None)
                )
                session.add(persoon)
                await session.flush()
        if persoon is None:
            continue
        zittend.add(persoon.id)
        functietitel = f"Eerste Kamerlid ({lid.fractie})"
        plaatsing = open_.get(persoon.id)
        if plaatsing is None:
            session.add(
                PersonOrganisatieEenheid(
                    person_id=persoon.id,
                    organisatie_eenheid_id=eenheid.id,
                    dienstverband="extern",
                    functietitel=functietitel,
                    bron=BRON,
                    start_datum=lid.sinds or vandaag,
                )
            )
            stats.added += 1
            log(
                "add",
                persoon.id,
                after={"naam": persoon.naam, "functietitel": functietitel},
            )
            continue
        start = lid.sinds or plaatsing.start_datum
        if (plaatsing.functietitel, plaatsing.start_datum) != (functietitel, start):
            plaatsing.functietitel = functietitel
            plaatsing.start_datum = start
            stats.changed += 1

    bijgewerkt = {
        p["Id"]: p["GewijzigdOp"][:10] for p in tk_personen if p.get("GewijzigdOp")
    }
    tk_id_van = {persoon.id: tk_id for tk_id, persoon in per_tk_id.items()}
    nooit = 0
    for person_id, plaatsing in open_.items():
        if person_id in zittend:
            continue
        # De oude bron noemde iemand lid in een gegeven van voor de plaatsing. Dan
        # was die al weg toen de sync begon, en klopte de hele plaatsing niet.
        gegeven_van = bijgewerkt.get(tk_id_van.get(person_id))
        if (
            _is_geschat(plaatsing)
            and gegeven_van
            and gegeven_van < plaatsing.start_datum.isoformat()
        ):
            await session.delete(plaatsing)
            nooit += 1
            log("soft_delete", person_id, note="was al geen Eerste Kamerlid meer")
            continue
        plaatsing.eind_datum = max(vandaag, plaatsing.start_datum)
        stats.ended += 1
        log("soft_delete", person_id, note="geen Eerste Kamerlid meer")

    if nooit:
        stats.changed += nooit
        stats.notes.append(
            f"{nooit} oud-leden van de Eerste Kamer stonden er ten onrechte als lid in."
        )
    if met_account:
        stats.notes.append(
            f"{met_account} Eerste Kamerleden hebben een naamgenoot die zelf in de "
            "app zit. Die past de sync niet aan."
        )
