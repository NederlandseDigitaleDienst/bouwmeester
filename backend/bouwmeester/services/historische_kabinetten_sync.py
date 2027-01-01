"""Importeer historische kabinetten met van/tot-data per bewindspersoon.

Bron: handmatig gecureerde YAML in `bouwmeester/data/kabinetten_historisch.yaml`.
Per kabinet staan de bewindspersonen + functies. De van/tot van het kabinet
geeft default voor de plaatsing, individuele afwijkingen kunnen later via
extra YAML-velden.

Idempotent: bestaande plaatsingen met dezelfde (person_naam, eenheid_id,
start_datum) worden overgeslagen.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from pathlib import Path

import yaml
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.syncs.persons import find_public_person

YAML_PATH = (
    Path(__file__).resolve().parent.parent / "data" / "kabinetten_historisch.yaml"
)


def _parse_datum(s) -> date | None:
    if s is None:
        return None
    if isinstance(s, date):
        return s
    return datetime.fromisoformat(str(s)).date()


async def fetch_historische_kabinetten(_session: AsyncSession) -> dict[str, dict]:
    """De kabinetten uit het bestand in de code."""
    data = yaml.safe_load(YAML_PATH.read_text()) or {}
    return {
        naam: kabinet
        for naam, kabinet in data.items()
        if isinstance(kabinet, dict) and "bewindspersonen" in kabinet
    }


def tel_bewindspersonen(data: dict[str, dict]) -> int:
    return sum(len(kabinet["bewindspersonen"]) for kabinet in data.values())


async def apply_historische_kabinetten(
    session: AsyncSession, data: dict[str, dict], sync_run_id: uuid.UUID
) -> SyncOutcome:
    outcome = SyncOutcome()
    for kabinet_key, kabinet in data.items():
        van = _parse_datum(kabinet.get("van"))
        tot = _parse_datum(kabinet.get("tot"))
        for entry in kabinet["bewindspersonen"]:
            naam = entry.get("naam", "").strip()
            tooi_uri = entry.get("ministerie_tooi_uri", "").strip()
            if not naam or not tooi_uri:
                continue

            eenheid = (
                (
                    await session.execute(
                        select(OrganisatieEenheid).where(
                            OrganisatieEenheid.tooi_uri == tooi_uri
                        )
                    )
                )
                .scalars()
                .first()
            )
            if eenheid is None:
                outcome.warnings.append(
                    f"Het ministerie van {naam} ({tooi_uri}) staat niet in de app."
                )
                continue

            person = await find_public_person(session, naam)
            if person is None:
                person = Person(naam=naam, bron="kabinet_yaml")
                session.add(person)
                await session.flush()

            entry_van = _parse_datum(entry.get("van")) or van
            entry_tot = _parse_datum(entry.get("tot")) or tot
            if entry_van is None:
                outcome.warnings.append(f"{naam}: geen begindatum.")
                continue

            # Bestaande plaatsing op (person_id, eenheid_id, start_datum)
            bestaand = (
                (
                    await session.execute(
                        select(PersonOrganisatieEenheid).where(
                            PersonOrganisatieEenheid.person_id == person.id,
                            PersonOrganisatieEenheid.organisatie_eenheid_id
                            == eenheid.id,
                            PersonOrganisatieEenheid.start_datum == entry_van,
                        )
                    )
                )
                .scalars()
                .first()
            )
            if bestaand is not None:
                continue

            session.add(
                PersonOrganisatieEenheid(
                    person_id=person.id,
                    organisatie_eenheid_id=eenheid.id,
                    dienstverband="extern",
                    functietitel=entry.get("functietitel"),
                    bron="kabinet_yaml",
                    start_datum=entry_van,
                    eind_datum=entry_tot,
                )
            )
            outcome.added += 1
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron="historische_kabinetten",
                    action="add",
                    person_id=person.id,
                    organisatie_eenheid_id=eenheid.id,
                    after={
                        "kabinet": kabinet_key,
                        "naam": naam,
                        "van": entry_van.isoformat(),
                        "tot": entry_tot.isoformat() if entry_tot else None,
                    },
                )
            )

    return outcome
