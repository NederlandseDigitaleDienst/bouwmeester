"""Tests voor de worker-singleton-lock-wait in bouwmeester.worker.main().

Bij een overlappende deploy mag een tweede worker-instantie niet ook de
achtergrond-loops starten; hij moet wachten tot de eerste stopt. Zie
``bouwmeester.core.worker_lock.WorkerLock`` voor de onderliggende
Postgres-advisory-lock."""

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from bouwmeester import worker as worker_module
from bouwmeester.services.fcc_fout import FccUnreadableError


async def test_acquire_singleton_lock_or_wait_returns_immediately_when_free():
    lock = AsyncMock()
    lock.acquire = AsyncMock(return_value=True)

    with patch.object(worker_module, "health_tick", new=AsyncMock()) as health_tick:
        await worker_module._acquire_singleton_lock_or_wait(lock)

    lock.acquire.assert_awaited_once()
    health_tick.assert_awaited_once_with(
        "worker_singleton", status="ok", detail="lock verkregen"
    )


async def test_acquire_singleton_lock_or_wait_retries_until_free():
    """Als de lock al bezet is, moet de functie blijven pollen (zonder
    zelf door te gaan) tot een latere poging wél lukt."""
    lock = AsyncMock()
    lock.acquire = AsyncMock(side_effect=[False, False, True])

    with (
        patch.object(worker_module, "health_tick", new=AsyncMock()) as health_tick,
        patch.object(worker_module.asyncio, "sleep", new=AsyncMock()) as sleep,
    ):
        await worker_module._acquire_singleton_lock_or_wait(lock)

    assert lock.acquire.await_count == 3
    assert sleep.await_count == 2

    # Eerste tick meldt "waiting", laatste meldt "ok" — geen tussentijdse
    # duplicaten (de waiting-tick wordt maar één keer gelogd/geticked).
    statuses = [call.kwargs["status"] for call in health_tick.await_args_list]
    assert statuses == ["waiting", "ok"]


async def test_fcc_loop_reports_that_fcc_could_not_be_read():
    """The import itself carries on, so nothing else would show the failure."""

    class Import:
        read_error = FccUnreadableError("FCC antwoordt niet op tijd.")

        def __init__(self, _session):
            pass

        async def poll_and_import(self):
            return 0

        async def is_push_enabled(self):
            return False

    entry = MagicMock(value="true")
    session = AsyncMock()
    session.execute.return_value = MagicMock(
        scalar_one_or_none=MagicMock(return_value=entry)
    )
    context = MagicMock()
    context.__aenter__ = AsyncMock(return_value=session)
    context.__aexit__ = AsyncMock(return_value=False)

    with (
        patch.object(worker_module, "async_session", return_value=context),
        patch.object(worker_module, "health_tick", new=AsyncMock()) as health_tick,
        patch.object(
            worker_module.asyncio,
            "sleep",
            new=AsyncMock(side_effect=asyncio.CancelledError),
        ),
        patch("bouwmeester.core.encryption.decrypt_value", return_value="true"),
        patch("bouwmeester.services.fcc_import_service.FccImportService", Import),
        patch(
            "bouwmeester.services.fcc_status.record_run", new=AsyncMock()
        ) as record_run,
        pytest.raises(asyncio.CancelledError),
    ):
        await worker_module._fcc_sync_loop(MagicMock())

    session.commit.assert_awaited_once()
    assert record_run.await_args.args[3] is Import.read_error
    health_tick.assert_awaited_with(
        "fcc_sync", status="error", detail="FCC antwoordt niet op tijd."
    )
