"""Tweede en Eerste Kamer OData personen-sync.

Twee bronnen op `gegevensmagazijn.tweedekamer.nl/OData/v4/2.0`:

1. **FractieZetelPersoon** (Tweede Kamer): levert echte Van/TotEnMet datums
   per fractie-zittingsperiode. Eén persoon kan meerdere periodes hebben.
2. **Persoon** (Eerste Kamer): geen FractieZetelPersoon-equivalent voor EK.
   Filter op `Functie='Eerste Kamerlid'` en koppel aan de 'Eerste Kamer'-
   eenheid met `start_datum=today` (of bestaande start als persoon al gekend
   is). Bij verdwijnen uit feed -> `eind_datum=today`.

CC0/public, dagelijks geüpdatet sinds 2012.

AVG: kamerleden zijn publieke functies onder art. 6.1.e — geen issue.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome
from bouwmeester.services.syncs.http import http_client, request

log = logging.getLogger(__name__)

ODATA_BASE = "https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0"
PAGE_SIZE = 250

TK_EENHEID_NAAM = "Tweede Kamer"
EK_EENHEID_NAAM = "Eerste Kamer"


# Zetels in beide Kamers. De bron noemt er in de Eerste Kamer meer: daar blijven
# oud-leden soms als lid staan.
EK_ZETELS = 75
# Onder deze aantallen is de lijst niet compleet, hoe groot het totaal ook is.
TK_MINIMUM = 120
EK_MINIMUM = 60


@dataclass
class KamerFeed:
    """Wat de Tweede Kamer teruggeeft over beide Kamers."""

    zetels: list[dict]
    eerste_kamer: list[dict]
    # Zetels die het afgelopen jaar vrijkwamen, voor de echte einddatum.
    beeindigd: list[dict] = field(default_factory=list)

    def __len__(self) -> int:
        return len(self.zetels) + len(self.eerste_kamer)


def _bouw_naam(record: dict) -> str:
    delen: list[str] = []
    if record.get("Roepnaam"):
        delen.append(record["Roepnaam"])
    elif record.get("Voornamen"):
        delen.append(record["Voornamen"])
    if record.get("Tussenvoegsel"):
        delen.append(record["Tussenvoegsel"])
    if record.get("Achternaam"):
        delen.append(record["Achternaam"])
    return " ".join(delen).strip()


def _parse_datum(s: str | None) -> date | None:
    if not s:
        return None
    return datetime.fromisoformat(s).date()


async def _fetch_all(client, entity: str, filt: str, expand: str | None = None):
    params = {"$filter": filt, "$top": str(PAGE_SIZE)}
    if expand:
        params["$expand"] = expand
    payload = (await request(client, f"{ODATA_BASE}/{entity}", params=params)).json()
    out: list[dict] = list(payload["value"])
    while url := payload.get("@odata.nextLink"):
        payload = (await request(client, url)).json()
        out.extend(payload["value"])
    return out


async def fetch_kamerleden(_session: AsyncSession) -> KamerFeed:
    """Haal de leden van beide Kamers op.

    Zonder filter op ``Functie``: een fractievoorzitter is daar geen ``Lid``,
    en wie het wordt zou anders uit de lijst vallen.
    """
    expand = "Persoon,FractieZetel($expand=Fractie)"
    sinds = (date.today() - timedelta(days=400)).isoformat()
    async with http_client() as client:
        zetels = await _fetch_all(
            client,
            "FractieZetelPersoon",
            "Verwijderd eq false and TotEnMet eq null",
            expand,
        )
        beeindigd = await _fetch_all(
            client,
            "FractieZetelPersoon",
            f"Verwijderd eq false and TotEnMet ge {sinds}",
            expand,
        )
        eerste_kamer = await _fetch_all(
            client, "Persoon", "Verwijderd eq false and Functie eq 'Eerste Kamerlid'"
        )
    for naam, leden, minimum in (
        (TK_EENHEID_NAAM, zetels, TK_MINIMUM),
        (EK_EENHEID_NAAM, eerste_kamer, EK_MINIMUM),
    ):
        if len(leden) < minimum:
            raise SuspiciousResultError(
                f"De bron gaf {len(leden)} leden van de {naam}, "
                f"minstens {minimum} verwacht."
            )
    return KamerFeed(zetels=zetels, eerste_kamer=eerste_kamer, beeindigd=beeindigd)


async def _get_eenheid(session: AsyncSession, naam: str) -> OrganisatieEenheid:
    eenheid = (
        (
            await session.execute(
                select(OrganisatieEenheid).where(
                    OrganisatieEenheid.naam == naam,
                    OrganisatieEenheid.geldig_tot.is_(None),
                )
            )
        )
        .scalars()
        .first()
    )
    if eenheid is None:
        raise SuspiciousResultError(
            f"Er is geen organisatie met de naam '{naam}' om de leden aan te hangen."
        )
    return eenheid


async def _existing_persons_by_tk_id(
    session: AsyncSession,
) -> dict[str, Person]:
    return {
        p.tk_persoon_id: p
        for p in (
            await session.execute(
                select(Person).where(Person.tk_persoon_id.is_not(None))
            )
        )
        .scalars()
        .all()
        if p.tk_persoon_id
    }


async def _sync_tk(
    session: AsyncSession,
    sync_run_id: uuid.UUID,
    kamers: KamerFeed,
    bestaande_personen: dict[str, Person],
    stats: SyncOutcome,
) -> None:
    eenheid = await _get_eenheid(session, TK_EENHEID_NAAM)

    feed = kamers.zetels
    tk_ids_in_feed: set[str] = set()

    huidige_plaatsingen = (
        (
            await session.execute(
                select(PersonOrganisatieEenheid).where(
                    PersonOrganisatieEenheid.bron == "tk_odata",
                    PersonOrganisatieEenheid.organisatie_eenheid_id == eenheid.id,
                )
            )
        )
        .scalars()
        .all()
    )
    plc_per_key: dict[tuple[uuid.UUID, date], PersonOrganisatieEenheid] = {
        (p.person_id, p.start_datum): p for p in huidige_plaatsingen
    }
    # Aparte index op de open rijen. uq_active_placement staat per
    # (person, eenheid, bron) maar één open rij toe, en zonder deze index
    # zouden we daar per record lineair voor moeten scannen.
    open_per_person: dict[uuid.UUID, PersonOrganisatieEenheid] = {
        p.person_id: p for p in huidige_plaatsingen if p.eind_datum is None
    }

    for record in feed:
        persoon = record.get("Persoon") or {}
        tk_id = persoon.get("Id")
        if not tk_id:
            continue
        tk_ids_in_feed.add(tk_id)
        naam = _bouw_naam(persoon)
        if not naam:
            continue
        van = _parse_datum(record.get("Van"))
        if van is None:
            stats.warnings.append(f"{naam}: zetel zonder begindatum, overgeslagen.")
            continue
        tot = _parse_datum(record.get("TotEnMet"))
        fractie = (record.get("FractieZetel") or {}).get("Fractie") or {}
        fractielabel = fractie.get("Afkorting") or fractie.get("NaamNL") or "?"
        functietitel = f"Tweede Kamerlid ({fractielabel})"

        person = bestaande_personen.get(tk_id)
        if person is None:
            person = Person(naam=naam, bron="tk_odata", tk_persoon_id=tk_id)
            session.add(person)
            await session.flush()
            bestaande_personen[tk_id] = person
        elif person.naam != naam:
            person.naam = naam

        key = (person.id, van)
        bestaand_plc = plc_per_key.get(key)
        if bestaand_plc is None:
            # Een tweede open zetel-record voor dezelfde persoon (andere
            # Van-datum) zou op uq_active_placement stuklopen. De nieuwste
            # Van-datum wint: die is de actuele termijn. De oudere rij
            # sluiten we af op de startdatum van de nieuwe.
            open_plc = open_per_person.get(person.id)
            if tot is None and open_plc is not None:
                if open_plc.start_datum >= van:
                    # Bestaande open rij is even nieuw of nieuwer: overslaan.
                    continue
                open_plc.eind_datum = van
                stats.changed += 1
            nieuw_plc = PersonOrganisatieEenheid(
                person_id=person.id,
                organisatie_eenheid_id=eenheid.id,
                dienstverband="extern",
                functietitel=functietitel,
                bron="tk_odata",
                start_datum=van,
                eind_datum=tot,
            )
            session.add(nieuw_plc)
            # Meteen registreren: een tweede feed-record voor dezelfde persoon
            # in dezelfde run moet deze rij zien, anders ontstaan er alsnog
            # twee open plaatsingen.
            plc_per_key[key] = nieuw_plc
            if tot is None:
                open_per_person[person.id] = nieuw_plc
            stats.added += 1
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron="tk_odata",
                    action="add",
                    person_id=person.id,
                    organisatie_eenheid_id=eenheid.id,
                    after={
                        "naam": naam,
                        "functietitel": functietitel,
                        "van": van.isoformat(),
                        "tot": tot.isoformat() if tot else None,
                    },
                )
            )
        else:
            if (
                bestaand_plc.eind_datum != tot
                or bestaand_plc.functietitel != functietitel
            ):
                # Een upstream-correctie kan TotEnMet weghalen, waardoor een
                # afgesloten rij heropent. Staat er dan al een andere open rij
                # voor deze persoon, dan botsen ze op uq_active_placement. De
                # nieuwste Van-datum is de actuele termijn en blijft open.
                ander_open = open_per_person.get(person.id)
                if (
                    tot is None
                    and ander_open is not None
                    and ander_open is not bestaand_plc
                ):
                    if ander_open.start_datum >= van:
                        # De andere rij is actueler; deze niet heropenen.
                        continue
                    ander_open.eind_datum = van
                    stats.changed += 1

                bestaand_plc.eind_datum = tot
                bestaand_plc.functietitel = functietitel
                stats.changed += 1
                # De open/dicht-status van deze rij is net veranderd, dus de
                # index meeveranderen — anders ziet een volgend record een
                # verouderd beeld.
                if tot is None:
                    open_per_person[person.id] = bestaand_plc
                elif open_per_person.get(person.id) is bestaand_plc:
                    del open_per_person[person.id]

    # Wie geen zetel meer heeft, is geen Kamerlid meer.  De einddatum komt uit
    # de bron; staat die er niet, dan is het vandaag.
    laatste_dag: dict[str, date] = {}
    for record in kamers.beeindigd:
        tk_id = (record.get("Persoon") or {}).get("Id")
        tot = _parse_datum(record.get("TotEnMet"))
        if tk_id and tot and tot > laatste_dag.get(tk_id, date.min):
            laatste_dag[tk_id] = tot
    tk_id_van = {p.id: tk_id for tk_id, p in bestaande_personen.items()}
    for person_id, plaatsing in open_per_person.items():
        tk_id = tk_id_van.get(person_id)
        if tk_id is None or tk_id in tk_ids_in_feed:
            continue
        eind = laatste_dag.get(tk_id, date.today())
        plaatsing.eind_datum = max(eind, plaatsing.start_datum)
        stats.ended += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="tk_odata",
                action="soft_delete",
                person_id=person_id,
                organisatie_eenheid_id=eenheid.id,
                note=f"geen Tweede Kamerlid meer sinds {eind:%d-%m-%Y}",
            )
        )


async def _sync_ek(
    session: AsyncSession,
    sync_run_id: uuid.UUID,
    kamers: KamerFeed,
    bestaande_personen: dict[str, Person],
    stats: SyncOutcome,
) -> None:
    eenheid = await _get_eenheid(session, EK_EENHEID_NAAM)

    feed = kamers.eerste_kamer
    today = date.today()

    huidige_plaatsingen = (
        (
            await session.execute(
                select(PersonOrganisatieEenheid).where(
                    PersonOrganisatieEenheid.bron == "tk_odata",
                    PersonOrganisatieEenheid.organisatie_eenheid_id == eenheid.id,
                    PersonOrganisatieEenheid.eind_datum.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    actief_per_person_id: dict[uuid.UUID, PersonOrganisatieEenheid] = {
        p.person_id: p for p in huidige_plaatsingen
    }

    feed_person_ids: set[uuid.UUID] = set()

    for record in feed:
        tk_id = record.get("Id")
        if not tk_id:
            continue
        naam = _bouw_naam(record)
        if not naam:
            continue
        fractielabel = record.get("Fractielabel") or "?"
        functietitel = f"Eerste Kamerlid ({fractielabel})"

        person = bestaande_personen.get(tk_id)
        if person is None:
            person = Person(naam=naam, bron="tk_odata", tk_persoon_id=tk_id)
            session.add(person)
            await session.flush()
            bestaande_personen[tk_id] = person
        elif person.naam != naam:
            person.naam = naam

        feed_person_ids.add(person.id)

        if person.id in actief_per_person_id:
            plc = actief_per_person_id[person.id]
            if plc.functietitel != functietitel:
                plc.functietitel = functietitel
                stats.changed += 1
        else:
            session.add(
                PersonOrganisatieEenheid(
                    person_id=person.id,
                    organisatie_eenheid_id=eenheid.id,
                    dienstverband="extern",
                    functietitel=functietitel,
                    bron="tk_odata",
                    start_datum=today,
                )
            )
            stats.added += 1
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron="tk_odata",
                    action="add",
                    person_id=person.id,
                    organisatie_eenheid_id=eenheid.id,
                    after={"naam": naam, "functietitel": functietitel},
                )
            )

    # Verlopen: actieve plaatsingen die niet meer in EK-feed zitten
    for person_id, plc in actief_per_person_id.items():
        if person_id not in feed_person_ids:
            plc.eind_datum = today
            stats.ended += 1
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron="tk_odata",
                    action="soft_delete",
                    person_id=person_id,
                    organisatie_eenheid_id=eenheid.id,
                    note="geen Eerste Kamerlid meer",
                )
            )


async def apply_kamerleden(
    session: AsyncSession, kamers: KamerFeed, sync_run_id: uuid.UUID
) -> SyncOutcome:
    """Zet beide Kamers in de tabel. Commit niet; dat doet de runner."""
    stats = SyncOutcome()
    personen = await _existing_persons_by_tk_id(session)
    await _sync_tk(session, sync_run_id, kamers, personen, stats)
    await _sync_ek(session, sync_run_id, kamers, personen, stats)
    if len(kamers.eerste_kamer) > EK_ZETELS:
        stats.notes.append(
            f"De bron noemt {len(kamers.eerste_kamer)} Eerste Kamerleden voor "
            f"{EK_ZETELS} zetels: er staan oud-leden tussen."
        )
    return stats
