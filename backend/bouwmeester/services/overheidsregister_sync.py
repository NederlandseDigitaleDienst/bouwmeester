"""Vul organisaties aan uit het Register van Overheidsorganisaties.

Bron: `https://organisaties.overheid.nl/archive/exportOO.xml`, de dagelijkse
export van het hele register (CC0). Match op TOOI-URI; er komen geen
organisaties bij, dat doet tooi_sync.

OIN en fte volgen het register: die zijn in de app niet in te vullen. Website en
KvK-nummer wel, dus die vullen we alleen als ze leeg zijn. Het register kent fte
maar van een deel van de organisaties, en niet van de ministeries.
"""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass
from xml.etree.ElementTree import Element

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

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

BRON = "overheidsregister"
EXPORT_URL = "https://organisaties.overheid.nl/archive/exportOO.xml"


@dataclass(frozen=True)
class RegisterOrganisatie:
    tooi_uri: str
    oin: str | None = None
    kvk_nummer: str | None = None
    fte: int | None = None
    website: str | None = None


def parse_fte(value: str | None) -> int | None:
    """'1.234,5' -> 1234. Nul betekent in het register: niet ingevuld."""
    try:
        fte = float((value or "").replace(".", "").replace(",", "."))
    except ValueError:
        return None
    return int(fte + 0.5) or None


def _parse_organisatie(element: Element) -> RegisterOrganisatie | None:
    nummers = {
        attribute(e, "naam"): (e.text or "").strip() or None
        for e in descendants(element, "resourceIdentifier")
    }
    tooi_uri = attribute(element, "resourceIdentifierTOOI") or nummers.get(
        "resourceIdentifierTOOI"
    )
    if not tooi_uri:
        return None
    website = path_text(element, "contact", "internetadressen", "internetadres", "url")
    is_web = (website or "").startswith(("http://", "https://"))
    return RegisterOrganisatie(
        tooi_uri=tooi_uri,
        oin=nummers.get("OIN"),
        kvk_nummer=nummers.get("KVK-nummer"),
        fte=parse_fte(next((e.text for e in descendants(element, "aantalFte")), None)),
        website=website if is_web else None,
    )


def parse_export(content: bytes) -> list[RegisterOrganisatie]:
    return [
        organisatie
        for element in organisations(content)
        if (organisatie := _parse_organisatie(element)) is not None
    ]


async def fetch_register(_session: AsyncSession) -> list[RegisterOrganisatie]:
    async with http_client(timeout=180.0) as client:
        content = (await request(client, EXPORT_URL)).content
    # Een paar seconden rekenen; ondertussen moet de rest van de worker door.
    return await asyncio.to_thread(parse_export, content)


async def apply_register(
    session: AsyncSession, feed: list[RegisterOrganisatie], sync_run_id: uuid.UUID
) -> SyncOutcome:
    outcome = SyncOutcome()
    per_uri = {
        e.tooi_uri: e
        for e in (
            await session.execute(
                select(OrganisatieEenheid).where(
                    OrganisatieEenheid.tooi_uri.is_not(None)
                )
            )
        ).scalars()
    }
    for organisatie in feed:
        eenheid = per_uri.get(organisatie.tooi_uri)
        if eenheid is None:
            continue
        nieuw: dict[str, str | int] = {}
        if organisatie.oin and organisatie.oin != eenheid.oin:
            nieuw["oin"] = organisatie.oin
        if organisatie.fte and organisatie.fte != eenheid.fte_aantal:
            nieuw["fte_aantal"] = organisatie.fte
        if organisatie.website and not eenheid.website:
            nieuw["website"] = organisatie.website
        if organisatie.kvk_nummer and not eenheid.kvk_nummer:
            nieuw["kvk_nummer"] = organisatie.kvk_nummer
        if not nieuw:
            continue
        before = {veld: getattr(eenheid, veld) for veld in nieuw}
        for veld, waarde in nieuw.items():
            setattr(eenheid, veld, waarde)
        outcome.changed += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron=BRON,
                action="enrich",
                tooi_uri=eenheid.tooi_uri,
                organisatie_eenheid_id=eenheid.id,
                before=before,
                after=nieuw,
            )
        )
    return outcome
