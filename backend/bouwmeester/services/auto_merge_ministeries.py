"""Auto-merge handmatige ministerie-rijen met TOOI-rijen.

Wordt aangeroepen aan het einde van apply_tooi(). Voor type=ministerie
auto-mergen we omdat ministerie-namen wettelijk uniek zijn — kans op
valse positief is nul. Voor andere types blijft reconciliation handmatig.

Alleen voor conflicten die de lopende ronde zelf maakte. De TOOI-rij is dan net
aangemaakt en heeft nog niets aan zich hangen, dus weggooien verliest niets.
Een conflict dat al openstond beslist een beheerder: samenvoegen is niet terug
te draaien.
"""

from __future__ import annotations

import logging

from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.pending_reconciliation import PendingReconciliation

log = logging.getLogger(__name__)


def _normalize(naam: str) -> str:
    n = " ".join(naam.lower().split())
    if n.startswith("ministerie van "):
        n = n[len("ministerie van ") :]
    return n.strip()


async def merge_ministries(
    session: AsyncSession, conflicten: list[PendingReconciliation]
) -> int:
    """Voeg samen wat zeker hetzelfde ministerie is. Geeft het aantal terug."""
    merged_count = 0
    for rec in conflicten:
        handmatig = await session.get(OrganisatieEenheid, rec.handmatige_id)
        kandidaat = await session.get(OrganisatieEenheid, rec.kandidaat_id)
        if handmatig is None or kandidaat is None:
            continue
        if handmatig.type != "ministerie" or kandidaat.type != "ministerie":
            continue
        if _normalize(handmatig.naam) != _normalize(kandidaat.naam):
            continue

        # Per rij in een savepoint zodat één onverwachte FK-constraint
        # of unique-violation de hele sync niet rollback'd. Bij failure:
        # log + door met volgende reconciliation. Het Beheer > Te beoordelen-
        # paneel toont dan nog steeds de open rij voor handmatige merge.
        try:
            async with session.begin_nested():
                log.info(
                    "Auto-merge ministerie: handmatig %s (%s) <- TOOI %s (%s)",
                    handmatig.id,
                    handmatig.naam,
                    kandidaat.id,
                    kandidaat.naam,
                )

                kandidaat_tooi_uri = kandidaat.tooi_uri
                kandidaat_organisatiesoort = kandidaat.tooi_organisatiesoort
                kandidaat_afkorting = kandidaat.afkorting
                kandidaat_oin = kandidaat.oin

                rec.status = "merged"
                rec.kandidaat_id = None

                await session.delete(kandidaat)
                await session.flush()

                handmatig.tooi_uri = kandidaat_tooi_uri
                handmatig.tooi_organisatiesoort = kandidaat_organisatiesoort
                if not handmatig.afkorting and kandidaat_afkorting:
                    handmatig.afkorting = kandidaat_afkorting
                if not handmatig.oin and kandidaat_oin:
                    handmatig.oin = kandidaat_oin
                if handmatig.bron == "handmatig":
                    handmatig.bron = "tooi"
                merged_count += 1
        except Exception as exc:  # noqa: BLE001
            log.warning(
                "Auto-merge faalde voor reconciliation %s (%s): %s — overslaan",
                rec.id,
                handmatig.naam if handmatig else "?",
                exc,
            )

    return merged_count
