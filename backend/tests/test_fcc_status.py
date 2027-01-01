"""Since when FCC cannot be read, and that someone hears about it."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.core.encryption import is_unreadable_secret
from bouwmeester.models.fcc_sync_log import FccSyncLog
from bouwmeester.models.notification import Notification
from bouwmeester.models.sync_run import SyncRun
from bouwmeester.services.fcc_fout import FccUnreadableError
from bouwmeester.services.fcc_import_service import FccImportService
from bouwmeester.services.fcc_status import fcc_status, record_run
from tests.factories import grant_role, make_person

FOUT = FccUnreadableError("FCC weigert de toegang (code 401).")
NU = datetime.now(UTC)


def _log(db, geleden: timedelta, action="error", details=None) -> datetime:
    moment = NU - geleden
    db.add(
        FccSyncLog(
            direction="inbound", action=action, details=details, created_at=moment
        )
    )
    return moment


async def test_failure_from_before_the_runs_has_its_real_start(db_session, client):
    laatste = _log(db_session, timedelta(days=91), "updated", {"fcc_id": "1"})
    _log(db_session, timedelta(days=90))  # once, after that it worked again
    begin = _log(db_session, timedelta(days=5))
    for uren in range(1, 5 * 24, 6):
        _log(db_session, timedelta(hours=uren))
    await record_run(db_session, NU, 0, FOUT)

    stand = (await client.get("/api/fcc/sync/last")).json()
    assert datetime.fromisoformat(stand["last_synced_at"]) == laatste
    assert datetime.fromisoformat(stand["failing_since"]) == begin
    assert stand["reden"] == FOUT.reden


async def test_a_project_that_failed_is_no_failing_fcc(db_session):
    _log(db_session, timedelta(hours=3), details={"fcc_id": "1"})
    await record_run(db_session, NU, 0, FOUT)
    stand = await fcc_status(db_session)
    assert stand.failing_since is not None
    assert NU - stand.failing_since < timedelta(hours=1)


async def test_a_round_without_changes_counts_as_an_import(db_session):
    _log(db_session, timedelta(days=91), "updated")
    _log(db_session, timedelta(hours=2))
    await record_run(db_session, NU, 0, None)
    stand = await fcc_status(db_session)
    assert stand.last_import is not None
    assert NU - stand.last_import < timedelta(hours=1)
    assert stand.failing_since is None


async def test_admins_hear_it_once_after_a_day(db_session):
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")

    async def meldingen() -> list[str]:
        rows = await db_session.execute(
            select(Notification.title).where(Notification.person_id == admin.id)
        )
        return list(rows.scalars())

    for uren, aantal in ((26, 0), (1, 1), (0, 1)):
        bestaand = set((await db_session.execute(select(SyncRun.id))).scalars())
        await record_run(db_session, NU, 0, FOUT)
        runs = (await db_session.execute(select(SyncRun))).scalars()
        nieuw = next(r for r in runs if r.id not in bestaand)
        assert len(await meldingen()) == aantal, uren
        nieuw.created_at = nieuw.finished_at = NU - timedelta(hours=uren)
        await db_session.flush()
    assert (await meldingen())[0] == ("Ophalen lukt al een dag niet: bedragen uit FCC")


async def test_a_key_that_cannot_be_decrypted_is_not_sent(db_session, monkeypatch):
    assert is_unreadable_secret("gAAAAABo_x")
    assert not is_unreadable_secret("gewone-sleutel")

    async def config(self, key):
        return {"FCC_ODATA_URL": "https://x.example", "FCC_API_KEY": "gAAAAABo"}.get(
            key, ""
        )

    monkeypatch.setattr(FccImportService, "get_config_value", config)
    with pytest.raises(FccUnreadableError, match="ontsleutelen"):
        await FccImportService(db_session).fetch_projects()
