"""Importeer onderwijsinstellingen uit handmatige YAML.

Universiteiten + hogescholen worden onder synthetische 'Onderwijsinstellingen'
gehangen. Bron='handmatig' want curated lijst.
"""

from __future__ import annotations

import uuid
from pathlib import Path

import yaml
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome

YAML_PATH = (
    Path(__file__).resolve().parent.parent / "data" / "onderwijsinstellingen.yaml"
)
TYPE_PER_LIJST = {"universiteiten": "universiteit", "hogescholen": "hogeschool"}


async def fetch_onderwijsinstellingen(_session: AsyncSession) -> list[dict]:
    """De instellingen uit het bestand in de code, elk met een type."""
    data = yaml.safe_load(YAML_PATH.read_text()) or {}
    return [
        {**item, "type": type_}
        for lijst, type_ in TYPE_PER_LIJST.items()
        for item in data.get(lijst) or []
    ]


async def apply_onderwijsinstellingen(
    session: AsyncSession, feed: list[dict], sync_run_id: uuid.UUID
) -> SyncOutcome:
    outcome = SyncOutcome()

    parent = (
        (
            await session.execute(
                select(OrganisatieEenheid).where(
                    OrganisatieEenheid.bron == "synthetisch",
                    OrganisatieEenheid.naam == "Onderwijsinstellingen",
                )
            )
        )
        .scalars()
        .first()
    )
    if parent is None:
        raise SuspiciousResultError(
            "De groep 'Onderwijsinstellingen' ontbreekt, dus er is geen plek om ze "
            "onder te hangen."
        )

    bestaand = set((await session.execute(select(OrganisatieEenheid.naam))).scalars())
    for item in feed:
        naam = (item.get("naam") or "").strip()
        if not naam or naam in bestaand:
            continue
        eenheid = OrganisatieEenheid(
            naam=naam,
            afkorting=(item.get("afkorting") or "").strip() or None,
            type=item["type"],
            parent_id=parent.id,
            bron="handmatig",
        )
        session.add(eenheid)
        await session.flush()
        bestaand.add(naam)
        outcome.added += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="onderwijs",
                action="add",
                organisatie_eenheid_id=eenheid.id,
                after={"naam": naam, "type": item["type"]},
            )
        )
    return outcome
