"""Background worker for polling TK/EK APIs, importing parliamentary items,
and running the persistent Mattermost websocket."""

import asyncio
import logging
import time
import traceback
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.config import get_settings
from bouwmeester.core.database import async_session, engine
from bouwmeester.core.worker_lock import WorkerLock
from bouwmeester.services.worker_health import tick as health_tick
from bouwmeester.utils.dutch_time import AMSTERDAM

# Note on stdout buffering: PYTHONUNBUFFERED=1 lives in the Dockerfile and
# entrypoint.sh runs us with `python -u`. Setting it from inside Python is
# pointless (the runtime reads the env var at startup, before this module
# runs).

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


def _short_error(exc: BaseException) -> str:
    """One-line summary of an exception for the heartbeat detail field."""
    tb = traceback.format_exception_only(type(exc), exc)
    return "".join(tb).strip()[:500]


@dataclass(frozen=True)
class Round:
    """How one round of a loop went, for the page Worker status."""

    detail: str | None = None
    status: str = "ok"


# Loops that run every few seconds say so only this often, unless one failed.
_HEARTBEAT_SECONDS = 60.0


async def _repeat(
    name: str,
    run: Callable[[], Awaitable[Round]],
    interval: Callable[[], float],
    *,
    heartbeat_seconds: float = 0.0,
) -> None:
    """Run a round, record how it went, wait, and again.

    A round that fails is logged and shown as an error; the loop goes on.
    """
    await health_tick(name, status="starting")
    last_heartbeat = 0.0
    while True:
        try:
            outcome = await run()
        except Exception as exc:
            logger.exception("Error in %s round", name)
            outcome = Round(_short_error(exc), "error")

        if (
            outcome.status == "error"
            or time.monotonic() - last_heartbeat >= heartbeat_seconds
        ):
            last_heartbeat = time.monotonic()
            await health_tick(name, status=outcome.status, detail=outcome.detail)

        await asyncio.sleep(interval())


async def _switched_off(name: str, setting: str) -> None:
    """Off is a choice, and must not show up as a loop that died."""
    logger.info("%s staat uit (%s=false)", name, setting)
    await health_tick(name, status="disabled")


async def _import_items(item_types: list[str] | None = None) -> int:
    """One round of the parlementair import, for these types or all."""
    from bouwmeester.services.parlementair_import_service import (
        ParlementairImportService,
    )

    async with async_session() as session:
        count = await ParlementairImportService(session).poll_and_import(
            item_types=item_types
        )
    if count:
        logger.info("%s: %d geïmporteerd", ", ".join(item_types or ["alles"]), count)
    return count


async def _parlementair_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Poll TK/EK APIs for parliamentary items."""

    async def run() -> Round:
        return Round(f"{await _import_items()} nieuwe stukken")

    await _repeat("parlementair", run, lambda: settings.TK_POLL_INTERVAL_SECONDS)


def _tkconv_interval(settings, nu: datetime | None = None) -> int:  # type: ignore[no-untyped-def]
    """Hoe lang tot de volgende tkconv-ronde, naar het uur van de dag.

    Kamerstukken verschijnen tijdens kantooruren: een meting over 1010
    stukken in acht dagen gaf 08:00-18:00, met een piek om 16:00 (188
    stukken) en daarbuiten 2 stukken in acht dagen. Overdag kort pollen is
    dus waar de winst zit; 's nachts hetzelfde doen belast alleen Berts
    server.

    De grens is bewust niet hard op 18:00: de avondstaart is dun maar niet
    leeg, en een stuk dat om 20:00 verschijnt hoeft niet tot de volgende
    ochtend te wachten.
    """
    # De kantooruren van de Tweede Kamer, niet die van de server.
    nu = nu or datetime.now(AMSTERDAM)
    uur = nu.hour
    if settings.TKCONV_KANTOORUREN_START <= uur < settings.TKCONV_KANTOORUREN_EIND:
        return settings.TKCONV_POLL_INTERVAL_KANTOORUREN_SECONDS
    # De avond is het venster ná kantooruren, niet "alles vóór 23:00": zonder
    # de ondergrens zou 03:00 ook als avond tellen en 's nachts even vaak
    # gepolld worden als om 20:00.
    if settings.TKCONV_KANTOORUREN_EIND <= uur < settings.TKCONV_AVOND_EIND:
        return settings.TKCONV_POLL_INTERVAL_AVOND_SECONDS
    return settings.TKCONV_POLL_INTERVAL_NACHT_SECONDS


async def _tkconv_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Volg zoektermen in nieuwe kamerstukken via tkconv.

    Eigen loop, los van `_parlementair_loop`: de officiële TK-API is
    rijksinfrastructuur, tkconv is de privéserver van één persoon. Dezelfde
    frequentie opleggen omdat ze toevallig in dezelfde loop zitten, is geen
    keuze maar een bijwerking.

    De client houdt ETags vast, dus een ronde waarin niets is verschenen
    kost één HEAD met 0 bytes body.
    """

    async def run() -> Round:
        return Round(f"{await _import_items(['tkconv_document'])} kamerstukken")

    await _repeat("tkconv", run, lambda: _tkconv_interval(settings))


async def _bekendmakingen_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Volg zoektermen in de Staatscourant, het Staatsblad en het Tractatenblad.

    Eigen loop en eigen ritme, zoals tkconv: de bron verschijnt in één
    ochtendbatch, en dat vraagt een ander ritme dan de kamerstukken.
    """

    async def run() -> Round:
        return Round(f"{await _import_items(['bekendmaking'])} bekendmakingen")

    await _repeat(
        "bekendmakingen", run, lambda: settings.BEKENDMAKINGEN_POLL_INTERVAL_SECONDS
    )


async def _nieuws_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Volg zoektermen in de feeds van de vakpers (tabel `nieuwsbron`)."""

    async def run() -> Round:
        return Round(f"{await _import_items(['nieuwsartikel'])} artikelen")

    await _repeat("nieuws", run, lambda: settings.NIEUWS_POLL_INTERVAL_SECONDS)


async def _opdracht_task_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Daily check for deadline-approaching and budget-preparation tasks."""

    async def run() -> Round:
        from bouwmeester.services.opdracht_task_service import OpdrachtTaskService

        async with async_session() as session:
            service = OpdrachtTaskService(session)
            deadline_count = await service.check_deadlines()
            budget_count = await service.check_budget_preparation()
            await session.commit()
        return Round(f"{deadline_count} deadline, {budget_count} budget")

    await _repeat("opdracht_task", run, lambda: settings.OPDRACHT_TASK_INTERVAL_SECONDS)


async def _mattermost_retry_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Bied Mattermost-posts opnieuw aan die de LLM niet kon beoordelen.

    Bij een VLAM-storing komt de lead-classificatie niet door en wordt de
    post weggeschreven als ``llm_unavailable``. Zonder deze loop blijft zo'n
    bericht definitief liggen, want ``ingest_post`` slaat alles over wat al
    een ``mattermost_post_link`` heeft. Een echte lead die tijdens een
    storing langskwam zou dus nooit meer opgepikt worden.
    """

    async def run() -> Round:
        from bouwmeester.services.mattermost_ingest_service import retry_llm_unavailable

        # Elke post krijgt binnen deze call een eigen sessie en commit,
        # zodat één mislukking de rest van de ronde niet terugdraait.
        processed, leads = await retry_llm_unavailable()
        return Round(f"{processed} herverwerkt, {leads} suggesties")

    await _repeat(
        "mattermost_retry", run, lambda: settings.MATTERMOST_RETRY_INTERVAL_SECONDS
    )


async def _casus_kanaal_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Verstuur casusberichten die op "wacht" bleven staan.

    Een voortgangsbericht gaat na de commit uit een achtergrondtaak in het
    API-proces naar Mattermost. Loopt die taak stuk of herstart het proces
    ertussen, dan blijft het bericht op "wacht" staan en gaat het nooit
    meer weg. Deze loop pakt wat langer dan tien minuten wacht alsnog op,
    met dezelfde controles als de eerste keer.
    """

    async def run() -> Round:
        from bouwmeester.services.casus_kanaal_service import verstuur_blijven_hangen
        from bouwmeester.services.mattermost_service import MattermostService

        async with async_session() as session:
            mm = MattermostService(session)
            try:
                aantal = await verstuur_blijven_hangen(session, mm)
            finally:
                await mm.close()
            await session.commit()
        return Round(f"{aantal} alsnog verstuurd")

    await _repeat(
        "casus_kanaal", run, lambda: settings.MATTERMOST_RETRY_INTERVAL_SECONDS
    )


async def _weekbericht_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """The weekly direct message about leads, on Monday morning."""

    async def run() -> Round:
        from bouwmeester.services.weekbericht import verstuur_ronde

        sent = await verstuur_ronde()
        if sent is None:
            return Round("staat uit", "disabled")
        return Round(f"{sent} verstuurd")

    await _repeat("weekbericht", run, lambda: settings.WEEKBERICHT_INTERVAL_SECONDS)


async def _app_gebruik_loop() -> None:
    """Wipe the day someone last opened the installed app once it is old."""

    async def run() -> Round:
        from bouwmeester.services.app_gebruik import wipe_old

        async with async_session() as session:
            wiped = await wipe_old(session)
            await session.commit()
        return Round(f"{wiped} gewist")

    await _repeat("app_gebruik", run, lambda: 6 * 3600)


async def _onderwerp_proef_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """The trial in which the model chooses subjects for Kamerstukken."""

    async def run() -> Round:
        from bouwmeester.services.onderwerp_proef import ronde

        done = await ronde()
        if done is None:
            return Round("staat uit", "disabled")
        return Round(f"{done} stukken bekeken")

    await _repeat(
        "onderwerp_proef", run, lambda: settings.ONDERWERP_PROEF_INTERVAL_SECONDS
    )


async def _fcc_sync_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Bidirectional sync with Fortes Change Cloud."""
    await health_tick("fcc_sync", status="starting")
    while True:
        try:
            async with async_session() as session:
                from sqlalchemy import select

                from bouwmeester.core.encryption import decrypt_value
                from bouwmeester.models.app_config import AppConfig

                result = await session.execute(
                    select(AppConfig).where(AppConfig.key == "FCC_SYNC_ENABLED")
                )
                entry = result.scalar_one_or_none()
                if not entry or decrypt_value(entry.value) != "true":
                    await health_tick(
                        "fcc_sync",
                        status="disabled",
                        detail="staat uit (FCC_SYNC_ENABLED)",
                    )
                    await asyncio.sleep(settings.FCC_POLL_INTERVAL_SECONDS)
                    continue

                from bouwmeester.services.fcc_import_service import FccImportService
                from bouwmeester.services.fcc_status import record_run

                started_at = datetime.now(UTC)
                import_service = FccImportService(session)
                pull_count = await import_service.poll_and_import()

                push_count = 0
                if await import_service.is_push_enabled():
                    from bouwmeester.services.fcc_export_service import (
                        FccExportService,
                    )

                    export_service = FccExportService(session)
                    push_count = await export_service.push_pending()

                await session.commit()
                await record_run(
                    session, started_at, pull_count, import_service.read_error
                )
                logger.info(
                    "FCC sync cycle complete: %d pulled, %d pushed",
                    pull_count,
                    push_count,
                )

                # Match contacts for newly imported opdrachten
                if pull_count > 0:
                    try:
                        async with async_session() as match_session:
                            from bouwmeester.services.opdracht_matching_service import (
                                OpdrachtMatchingService,
                            )

                            svc = OpdrachtMatchingService(match_session)
                            result = await svc.match_all_unlinked()
                            await match_session.commit()
                            logger.info(
                                "Contact matching: %d matched, %d skipped",
                                result["matched"],
                                result["skipped"],
                            )
                    except Exception:
                        logger.exception("Error in contact matching after FCC sync")
            if import_service.read_error is not None:
                await health_tick(
                    "fcc_sync",
                    status="error",
                    detail=import_service.read_error.reden,
                )
            else:
                await health_tick(
                    "fcc_sync",
                    detail=f"{pull_count} opgehaald, {push_count} teruggeschreven",
                )
        except Exception as exc:
            logger.exception("Error in FCC sync cycle")
            await health_tick("fcc_sync", status="error", detail=_short_error(exc))

        await asyncio.sleep(settings.FCC_POLL_INTERVAL_SECONDS)


async def _mattermost_websocket_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Persistent Mattermost websocket voor het meelezen in gekoppelde kanalen.

    Service heeft eigen reconnect/backoff binnen ``run()``. Deze loop vangt
    alleen onverwachte exceptions op en herstart dan na een korte pauze.
    """
    from bouwmeester.services.mattermost_assistent import op_de_achtergrond, zet_klaar

    await health_tick("mattermost_websocket", status="starting")
    op_de_achtergrond(zet_klaar())
    while True:
        try:
            from bouwmeester.services.mattermost_websocket_service import (
                MattermostWebsocketService,
            )

            service = MattermostWebsocketService()
            await service.run()
            # run() only returns when stop() is called from the outside.
            await health_tick("mattermost_websocket", status="stopped")
        except Exception as exc:
            logger.exception("Mattermost websocket loop crashed, restart in 5s")
            await health_tick(
                "mattermost_websocket", status="error", detail=_short_error(exc)
            )
        await asyncio.sleep(5)


async def _debat_round(
    make: Callable[[AsyncSession], Any],
    happened: Callable[[Any], object],
    tick: Callable[[Any], Awaitable[Any]] = lambda service: service.tick(),
) -> Round:
    """One tick of a debate service, in a session of its own.

    *happened* says from the result whether there is anything to log.
    """
    async with async_session() as session:
        service = make(session)
        try:
            result = await tick(service)
        finally:
            await service.close()
    summary = result.summary()
    errors = result.fouten if hasattr(result, "fouten") else result.errors
    if errors or happened(result):
        logger.info("%s: %s", type(service).__name__, summary)
    return Round(summary, "error" if errors else "ok")


async def _debat_tijdlijn_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Post who speaks when, in the channels of debates that are on today."""
    if not settings.DEBAT_TIJDLIJN_ENABLED:
        return await _switched_off("debat_tijdlijn", "DEBAT_TIJDLIJN_ENABLED")
    from bouwmeester.services.debat_tijdlijn_service import DebatTijdlijnService

    await _repeat(
        "debat_tijdlijn",
        lambda: _debat_round(
            DebatTijdlijnService, lambda r: r.berichten or r.gekoppeld
        ),
        lambda: settings.DEBAT_TIJDLIJN_INTERVAL_SECONDS,
        heartbeat_seconds=_HEARTBEAT_SECONDS,
    )


async def _debat_vragen_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Mark the questions to the bewindspersoon in turns that are finished.

    Not in the tick of the timeline: a model reads a turn for seconds, and
    the timeline has to say who speaks now.
    """
    if not settings.DEBAT_VRAGEN_ENABLED:
        return await _switched_off("debat_vragen", "DEBAT_VRAGEN_ENABLED")
    from bouwmeester.services.debat_vraag_worker import DebatVraagWorker

    # What the TK API says about each debate, asked once per debate for as
    # long as this process lives.
    contexts: dict = {}
    await _repeat(
        "debat_vragen",
        lambda: _debat_round(
            lambda session: DebatVraagWorker(session, contexts=contexts),
            lambda r: r.beoordeeld,
        ),
        lambda: settings.DEBAT_VRAGEN_INTERVAL_SECONDS,
        heartbeat_seconds=_HEARTBEAT_SECONDS,
    )


async def _debat_aankondiging_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Remind the channels of an initiatief of the debates announced there."""
    from bouwmeester.services.debat_aankondiging_service import (
        DebatAankondigingService,
    )

    await _repeat(
        "debat_aankondiging",
        lambda: _debat_round(
            DebatAankondigingService, lambda r: r.herinnerd or r.afgelast or r.verzet
        ),
        lambda: settings.DEBAT_AANKONDIGING_INTERVAL_SECONDS,
    )


async def _debat_stemmingen_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Put the outcome of the votes on a bill in the channel of its debate."""
    if not settings.DEBAT_STEMMINGEN_ENABLED:
        return await _switched_off("debat_stemmingen", "DEBAT_STEMMINGEN_ENABLED")
    from bouwmeester.services.debat_stemmingsuitslag import DebatStemmingsuitslag

    await _repeat(
        "debat_stemmingen",
        lambda: _debat_round(
            DebatStemmingsuitslag,
            lambda r: r.posted or r.updated,
            lambda service: service.tick(datetime.now(UTC)),
        ),
        lambda: settings.DEBAT_STEMMINGEN_INTERVAL_SECONDS,
    )


async def _debat_cleanup_loop(settings) -> None:  # type: ignore[no-untyped-def]
    """Archive the channel of a debate that is long over and quiet."""
    if not settings.DEBAT_CLEANUP_ENABLED:
        return await _switched_off("debat_cleanup", "DEBAT_CLEANUP_ENABLED")
    from bouwmeester.services.debat_channel_cleanup import DebateChannelCleanup

    await _repeat(
        "debat_cleanup",
        lambda: _debat_round(DebateChannelCleanup, lambda r: r.archived),
        lambda: settings.DEBAT_CLEANUP_INTERVAL_SECONDS,
    )


async def _cleanup_obsolete_heartbeats() -> None:
    """Verwijder heartbeat-rijen van loops die niet meer bestaan.

    De ``mattermost_link``-rij bleef hangen toen we die loop schrapten,
    waardoor de admin-UI 'm als 'unexpected, down' bleef tonen. Run-once
    bij worker-startup is genoeg — best-effort, fout wordt gelogd.
    """
    from sqlalchemy import delete

    from bouwmeester.models.worker_heartbeat import WorkerHeartbeat

    obsolete = [
        "mattermost_link",
        "overheidsorganisaties_daily",
        "overheidsorganisaties_weekly",
    ]
    try:
        async with async_session() as session:
            await session.execute(
                delete(WorkerHeartbeat).where(WorkerHeartbeat.loop_name.in_(obsolete))
            )
            await session.commit()
    except Exception:
        logger.exception("Cleanup obsolete heartbeats faalde")


_SYNC_TICK_SECONDS = 5.0


async def _sync_loop() -> None:
    """Draai de syncs met bronnen van buiten, een voor een.

    Wat er aan de beurt is staat in de database (``services/syncs/schedule``):
    eerst wat iemand vroeg, dan wat volgens het ritme moet. Een herstart
    begint dus niet alles opnieuw.
    """
    from bouwmeester.services.syncs.schedule import abort_interrupted, run_next

    await health_tick("syncs", status="starting")
    opruimen = True
    last_heartbeat = 0.0
    while True:
        try:
            async with async_session() as session:
                if opruimen:
                    await abort_interrupted(session)
                    opruimen = False
                run = await run_next(session)
            if run is not None or time.monotonic() - last_heartbeat > 60.0:
                last_heartbeat = time.monotonic()
                await health_tick(
                    "syncs",
                    detail=f"{run.bron}: {run.status}" if run else "niets te doen",
                )
            if run is not None:
                continue  # Er kan nog meer klaarstaan.
        except Exception as exc:
            logger.exception("Error in sync loop")
            # De ronde kan half zijn blijven staan; anders komt die bron nooit
            # meer aan de beurt.
            opruimen = True
            await health_tick("syncs", status="error", detail=_short_error(exc))

        await asyncio.sleep(_SYNC_TICK_SECONDS)


_SINGLETON_LOCK_RETRY_SECONDS = 5.0


async def _acquire_singleton_lock_or_wait(lock: WorkerLock) -> None:
    """Blokkeert tot deze instantie de worker-singleton-lock krijgt.

    Bij een overlappende deploy (oude pod's worker nog niet gestopt,
    nieuwe pod al gestart) mag maar één instantie de achtergrond-loops
    (met name de Mattermost-websocket) draaien — anders verwerken beide
    dezelfde posts en ontstaan dubbele Mattermost-suggesties. Deze
    instantie wacht gewoon tot de lock vrijkomt (oude pod stopt of
    crasht) in plaats van zelf ook te gaan draaien."""
    logged_waiting = False
    while not await lock.acquire():
        if not logged_waiting:
            logger.warning(
                "Worker-singleton-lock is al in gebruik door een andere "
                "instantie, wacht tot die vrijkomt..."
            )
            await health_tick(
                "worker_singleton",
                status="waiting",
                detail="lock in gebruik door andere instantie",
            )
            logged_waiting = True
        await asyncio.sleep(_SINGLETON_LOCK_RETRY_SECONDS)

    if logged_waiting:
        logger.info("Worker-singleton-lock verkregen, start achtergrond-loops")
    await health_tick("worker_singleton", status="ok", detail="lock verkregen")


async def main() -> None:
    settings = get_settings()
    logger.info(
        f"Worker started. Parlementair poll interval: "
        f"{settings.TK_POLL_INTERVAL_SECONDS}s"
    )

    # The assistant in Mattermost needs every route. Import them while nothing
    # runs yet: later it would hold up the websocket for seconds.
    import bouwmeester.api.routes  # noqa: F401

    lock = WorkerLock(engine)
    await _acquire_singleton_lock_or_wait(lock)

    await _cleanup_obsolete_heartbeats()

    tasks = [
        asyncio.create_task(_parlementair_loop(settings)),
        asyncio.create_task(_tkconv_loop(settings)),
        asyncio.create_task(_bekendmakingen_loop(settings)),
        asyncio.create_task(_nieuws_loop(settings)),
        asyncio.create_task(_mattermost_websocket_loop(settings)),
        asyncio.create_task(_opdracht_task_loop(settings)),
        asyncio.create_task(_fcc_sync_loop(settings)),
        asyncio.create_task(_mattermost_retry_loop(settings)),
        asyncio.create_task(_casus_kanaal_loop(settings)),
        asyncio.create_task(_sync_loop()),
        asyncio.create_task(_weekbericht_loop(settings)),
        asyncio.create_task(_app_gebruik_loop()),
        asyncio.create_task(_onderwerp_proef_loop(settings)),
        asyncio.create_task(_debat_tijdlijn_loop(settings)),
        asyncio.create_task(_debat_vragen_loop(settings)),
        asyncio.create_task(_debat_aankondiging_loop(settings)),
        asyncio.create_task(_debat_stemmingen_loop(settings)),
        asyncio.create_task(_debat_cleanup_loop(settings)),
    ]
    await asyncio.gather(*tasks)


if __name__ == "__main__":
    asyncio.run(main())
