"""Het zittende kabinet, van rijksoverheid.nl/regering/bewindspersonen.

Per ronde:
- Nieuw op de pagina: persoon (bron='kabinet_yaml') en plaatsing erbij.
- Van de pagina af: de plaatsing eindigt vandaag, de persoon blijft bestaan.
- Van staatssecretaris naar minister of andersom: oude plaatsing eindigt, nieuwe
  begint.

De sync raakt alleen plaatsingen met bron='kabinet_yaml' aan. Die naam is van
toen de lijst nog via een bestand liep. Staat er met de hand een minister of
staatssecretaris die niet op de pagina staat, dan krijgt een beheerder een signaal
(`vertrek.py`).

Bij een nieuw kabinet verandert bijna alles tegelijk. De runner houdt dat tegen
tot een beheerder "Toch verwerken" kiest.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.syncs.http import get_text, http_client
from bouwmeester.services.syncs.persons import find_public_person, reachable
from bouwmeester.services.syncs.webpage import clean, main_content
from bouwmeester.services.vertrek import (
    VertrekSignaal,
    naam_kern,
    signaleer_vertrek,
)

URL = "https://www.rijksoverheid.nl/regering/bewindspersonen"
BRON = "kabinet_yaml"
_FUNCTIE_RE = re.compile(r"^(?:vice)?(?:minister|staatssecretaris)\b", re.IGNORECASE)

# Portefeuilles die anders heten dan het ministerie waar ze bij horen.
PORTEFEUILLE_MINISTERIE: dict[str, str] = {
    "buitenlandse handel en ontwikkelingssamenwerking": "buitenlandse zaken",
    "economische zaken": "economische zaken en klimaat",
    "landbouw, natuur en voedselkwaliteit": (
        "landbouw, visserij, voedselzekerheid en natuur"
    ),
    "werk en participatie": "sociale zaken en werkgelegenheid",
    "langdurige zorg, jeugd en sport": "volksgezondheid, welzijn en sport",
    "koninkrijksrelaties en slagvaardige overheid": (
        "binnenlandse zaken en koninkrijksrelaties"
    ),
    "onderwijs en emancipatie": "onderwijs, cultuur en wetenschap",
    "herstel toeslagen": "financiën",
    "digitale economie en soevereiniteit": "economische zaken en klimaat",
    # Opgeheven ministeries, waarvan de minister elders werkt. Bestaat er weer een
    # ministerie met die naam, dan wint dat.
    "asiel en migratie": "justitie en veiligheid",
    "klimaat en groene groei": "economische zaken en klimaat",
    "volkshuisvesting en ruimtelijke ordening": (
        "binnenlandse zaken en koninkrijksrelaties"
    ),
}


@dataclass(frozen=True)
class Bewindspersoon:
    naam: str
    functietitel: str

    @property
    def is_staatssecretaris(self) -> bool:
        return _is_staatssecretaris(self.functietitel)

    @property
    def portefeuilles(self) -> list[str]:
        """Waar het ministerie uit af te leiden is, de langste naam eerst."""
        gevonden = re.search(
            r"(?:minister|staatssecretaris)\s+(?:(?:van|voor)\s+)?(.+)$",
            self.functietitel,
            re.IGNORECASE,
        )
        if gevonden is None:
            return []
        delen = gevonden.group(1).lower().split(", ")
        return [", ".join(delen[:n]) for n in range(len(delen), 0, -1)]


def _is_staatssecretaris(functietitel: str | None) -> bool:
    return (functietitel or "").lower().startswith("staatssecretaris")


def parse_bewindspersonen(page: str) -> list[Bewindspersoon]:
    """Iedere link naar een bewindspersoon waar een naam en een functie in staan.

    Zonder te letten op de opmaak eromheen: die veranderde en toen vond de sync
    niemand meer.
    """
    main = main_content(page)
    if main is None:
        return []
    gevonden: dict[str, Bewindspersoon] = {}
    for link in main.iter("a"):
        if "/regering/bewindspersonen/" not in (link.get("href") or ""):
            continue
        teksten = [t for t in map(clean, link.itertext()) if t]
        functie = next((t for t in teksten if _FUNCTIE_RE.match(t)), None)
        naam = next((t for t in teksten if not _FUNCTIE_RE.match(t)), None)
        if naam and functie:
            gevonden.setdefault(naam, Bewindspersoon(naam, functie))
    return list(gevonden.values())


async def fetch_kabinet(_session: AsyncSession) -> list[Bewindspersoon]:
    async with http_client() as client:
        return parse_bewindspersonen(await get_text(client, URL))


def _kale_naam(ministerie: str) -> str:
    return ministerie.lower().removeprefix("ministerie van ").strip()


async def _ministeries_per_naam(
    session: AsyncSession,
) -> dict[str, OrganisatieEenheid]:
    """De lopende ministeries. Of er een is opgeheven, zegt TOOI."""
    per_naam: dict[str, OrganisatieEenheid] = {}
    for ministerie in (
        await session.execute(
            select(OrganisatieEenheid)
            .where(
                OrganisatieEenheid.type == "ministerie",
                OrganisatieEenheid.geldig_tot.is_(None),
            )
            .order_by(OrganisatieEenheid.tooi_uri.nulls_last())
        )
    ).scalars():
        per_naam.setdefault(_kale_naam(ministerie.naam), ministerie)
    return per_naam


def _ministerie_van(
    persoon: Bewindspersoon, per_naam: dict[str, OrganisatieEenheid]
) -> OrganisatieEenheid | None:
    for portefeuille in persoon.portefeuilles:
        ministerie = per_naam.get(portefeuille) or per_naam.get(
            PORTEFEUILLE_MINISTERIE.get(portefeuille, "")
        )
        if ministerie is not None:
            return ministerie
    return None


async def _zoek_persoon(session: AsyncSession, naam: str) -> Person | None:
    """Wie het al is. Een bewindspersoon was vaak Kamerlid, soms onder een langere
    naam ('Pieter Enneüs Heerma')."""
    persoon = await find_public_person(session, naam)
    if persoon is not None or " " not in naam:
        return persoon
    voornaam, *_, achternaam = naam.split()
    kandidaten = (
        (
            await session.execute(
                select(Person).where(
                    Person.naam.istartswith(f"{voornaam} ", autoescape=True),
                    Person.naam.iendswith(f" {achternaam}", autoescape=True),
                    Person.tk_persoon_id.is_not(None),
                    ~reachable(),
                )
            )
        )
        .scalars()
        .all()
    )
    return kandidaten[0] if len(kandidaten) == 1 else None


async def _oud_bewindspersonen(
    session: AsyncSession, feed: list[Bewindspersoon]
) -> list[VertrekSignaal]:
    """Wie met de hand als bewindspersoon is ingevoerd en niet op de pagina staat."""
    zittend = {naam_kern(b.naam) for b in feed}
    rijen = await session.execute(
        select(Person.naam, Person.functie, PersonOrganisatieEenheid.functietitel)
        .join(PersonOrganisatieEenheid, PersonOrganisatieEenheid.person_id == Person.id)
        .where(
            ~Person.is_agent,
            PersonOrganisatieEenheid.bron == "handmatig",
            PersonOrganisatieEenheid.eind_datum.is_(None),
        )
    )
    return [
        VertrekSignaal(
            naam=naam,
            kop="Staat niet op de lijst van bewindspersonen van rijksoverheid.nl",
            url=URL,
            gepubliceerd=date.today(),
        )
        for naam, functie, functietitel in rijen
        if naam_kern(naam) not in zittend
        # Ook "minister_president"; een "ministerieel adviseur" is er geen.
        and _FUNCTIE_RE.match((functietitel or functie or "").replace("_", " "))
    ]


async def apply_kabinet(
    session: AsyncSession, feed: list[Bewindspersoon], sync_run_id: uuid.UUID
) -> SyncOutcome:
    vandaag = date.today()
    huidig = (
        await session.execute(
            select(PersonOrganisatieEenheid, Person.naam)
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(
                PersonOrganisatieEenheid.bron == BRON,
                PersonOrganisatieEenheid.eind_datum.is_(None),
            )
        )
    ).all()
    open_plaatsingen: dict[uuid.UUID, list[PersonOrganisatieEenheid]] = {}
    persoon_per_naam: dict[str, uuid.UUID] = {}
    for plaatsing, naam in huidig:
        open_plaatsingen.setdefault(plaatsing.person_id, []).append(plaatsing)
        persoon_per_naam[naam] = plaatsing.person_id

    outcome = SyncOutcome(existing=len(huidig))
    ministeries = await _ministeries_per_naam(session)
    # Van wie de lijst zegt dat die in het kabinet zit, ook zonder ministerie.
    in_kabinet: set[uuid.UUID] = set()
    behouden: set[uuid.UUID] = set()
    nieuw: list[tuple[Bewindspersoon, uuid.UUID | None, OrganisatieEenheid]] = []
    zonder_ministerie: list[str] = []

    for bewindspersoon in feed:
        person_id = persoon_per_naam.get(bewindspersoon.naam)
        if person_id is None:
            persoon = await _zoek_persoon(session, bewindspersoon.naam)
            person_id = persoon.id if persoon else None
        if person_id is not None:
            in_kabinet.add(person_id)
        ministerie = _ministerie_van(bewindspersoon, ministeries)
        if ministerie is None:
            zonder_ministerie.append(
                f"{bewindspersoon.naam} ({bewindspersoon.functietitel})"
            )
            if person_id is not None:
                behouden.update(p.id for p in open_plaatsingen.get(person_id, []))
            continue
        bestaand = next(
            (
                p
                for p in open_plaatsingen.get(person_id, [])
                if p.organisatie_eenheid_id == ministerie.id
                and _is_staatssecretaris(p.functietitel)
                == bewindspersoon.is_staatssecretaris
            ),
            None,
        )
        if bestaand is None:
            nieuw.append((bewindspersoon, person_id, ministerie))
            continue
        behouden.add(bestaand.id)
        if bestaand.functietitel != bewindspersoon.functietitel:
            bestaand.functietitel = bewindspersoon.functietitel
            outcome.changed += 1

    for plaatsing, _ in huidig:
        if plaatsing.id in behouden:
            continue
        plaatsing.eind_datum = max(vandaag, plaatsing.start_datum)
        if plaatsing.person_id not in in_kabinet:
            outcome.ended += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="kabinet",
                action="soft_delete",
                person_id=plaatsing.person_id,
                organisatie_eenheid_id=plaatsing.organisatie_eenheid_id,
                note=(
                    "andere functie in het kabinet"
                    if plaatsing.person_id in in_kabinet
                    else "geen bewindspersoon meer"
                ),
            )
        )
    # Eerst afsluiten: er mag maar één open plaatsing per ministerie zijn.
    await session.flush()

    for bewindspersoon, person_id, ministerie in nieuw:
        if person_id is None:
            persoon = Person(naam=bewindspersoon.naam, bron=BRON)
            session.add(persoon)
            await session.flush()
            person_id = persoon.id
        session.add(
            PersonOrganisatieEenheid(
                person_id=person_id,
                organisatie_eenheid_id=ministerie.id,
                dienstverband="extern",
                functietitel=bewindspersoon.functietitel,
                bron=BRON,
                start_datum=vandaag,
            )
        )
        outcome.added += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="kabinet",
                action="add",
                person_id=person_id,
                organisatie_eenheid_id=ministerie.id,
                after={
                    "naam": bewindspersoon.naam,
                    "functietitel": bewindspersoon.functietitel,
                },
            )
        )

    await signaleer_vertrek(
        session, BRON, await _oud_bewindspersonen(session, feed), outcome
    )
    if zonder_ministerie:
        outcome.warnings.append(
            "Niet te koppelen aan een ministerie, aan hen is niets veranderd: "
            f"{', '.join(zonder_ministerie)}."
        )
    return outcome
