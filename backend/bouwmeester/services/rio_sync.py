"""E-maildomeinen uit het Register Internetdomeinen Overheid (RIO).

Bron: `https://organisaties.overheid.nl/archive/exportRIO.xml`, dagelijks ververst
(CC0): per overheidsorganisatie de geregistreerde domeinen. Match op TOOI-URI.

Het domein van een e-mailadres wijst bij een nieuwe persoon de organisatie aan
(`@cjib.nl` -> CJIB). Een domein dat iemand met de hand toevoegde
(bron='handmatig') blijft altijd zoals het is.
"""

from __future__ import annotations

import asyncio
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.org_email_domein import OrganisatieEmailDomein
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.syncs.http import http_client, request
from bouwmeester.services.syncs.xml import (
    attribute,
    descendants,
    organisations,
    path_text,
)

RIO_URL = "https://organisaties.overheid.nl/archive/exportRIO.xml"


def parse_rio(content: bytes) -> dict[str, str]:
    """{domein: TOOI-URI van de eigenaar}.

    Staat een domein bij twee organisaties, dan wint altijd dezelfde. Anders
    wisselt het bij elke ronde van eigenaar.
    """
    eigenaar: dict[str, str] = {}
    for organisatie in organisations(content):
        tooi_uri = attribute(organisatie, "resourceIdentifierTOOI")
        if not tooi_uri:
            continue
        for registratie in descendants(organisatie, "domeinnaamregistratie"):
            domein = (path_text(registratie, "naam") or "").lower()
            if domein:
                eigenaar[domein] = min(tooi_uri, eigenaar.get(domein, tooi_uri))
    return eigenaar


async def fetch_rio(_session: AsyncSession) -> dict[str, str]:
    async with http_client(timeout=120.0) as client:
        content = (await request(client, RIO_URL)).content
    return await asyncio.to_thread(parse_rio, content)


async def apply_rio(
    session: AsyncSession, feed: dict[str, str], sync_run_id: uuid.UUID
) -> SyncOutcome:
    eenheid_per_uri = dict(
        (
            await session.execute(
                select(OrganisatieEenheid.tooi_uri, OrganisatieEenheid.id).where(
                    OrganisatieEenheid.tooi_uri.is_not(None)
                )
            )
        )
        .tuples()
        .all()
    )
    bestaand = {
        d.domein.lower(): d
        for d in (await session.execute(select(OrganisatieEmailDomein))).scalars()
    }
    outcome = SyncOutcome(existing=sum(d.bron == "rio" for d in bestaand.values()))
    # Per eenheid wat erbij kwam en wat eraf ging, voor het logboek.
    erbij: dict[uuid.UUID, list[str]] = {}
    eraf: dict[uuid.UUID, list[str]] = {}

    for domein, tooi_uri in sorted(feed.items()):
        eenheid_id = eenheid_per_uri.get(tooi_uri)
        if eenheid_id is None:
            continue
        rij = bestaand.get(domein)
        if rij is None:
            session.add(
                OrganisatieEmailDomein(
                    organisatie_eenheid_id=eenheid_id, domein=domein, bron="rio"
                )
            )
            outcome.added += 1
            erbij.setdefault(eenheid_id, []).append(domein)
        elif rij.bron == "rio" and rij.organisatie_eenheid_id != eenheid_id:
            eraf.setdefault(rij.organisatie_eenheid_id, []).append(domein)
            erbij.setdefault(eenheid_id, []).append(domein)
            rij.organisatie_eenheid_id = eenheid_id
            outcome.changed += 1

    for domein, rij in bestaand.items():
        if rij.bron == "rio" and domein not in feed:
            eraf.setdefault(rij.organisatie_eenheid_id, []).append(domein)
            await session.delete(rij)
            outcome.ended += 1

    for eenheid_id in sorted({*erbij, *eraf}):
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="rio",
                action="enrich",
                organisatie_eenheid_id=eenheid_id,
                before={"domeinen": eraf[eenheid_id]} if eenheid_id in eraf else None,
                after={"domeinen": erbij[eenheid_id]} if eenheid_id in erbij else None,
            )
        )
    return outcome
