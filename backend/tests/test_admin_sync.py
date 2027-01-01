"""Beheer > Sync-status: what the screen gets and who may ask for a run."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, select

from bouwmeester.models.sync_run import FAILED, HELD, OK, REQUESTED, SyncRun
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.registry import SOURCES
from tests.factories import client_as, grant_role, make_person

URL = "/api/admin/sync"


@pytest.fixture
async def admin(db_session):
    await db_session.execute(delete(SyncRun))
    person = await make_person(db_session, "Beheerder Test")
    await grant_role(db_session, person, "super_admin")
    return person


def _run(bron: str, status: str, hours_ago: int, **values) -> SyncRun:
    moment = datetime.now(UTC) - timedelta(hours=hours_ago)
    return SyncRun(
        bron=bron, status=status, created_at=moment, finished_at=moment, **values
    )


async def test_status_per_source(db_session, admin):
    db_session.add_all(
        [
            _run("tooi", OK, 2, size=1400),
            _run("rio", OK, 30),
            _run("rio", HELD, 1, message="De bron gaf 3 regels."),
            _run("kabinet", OK, 72),
            _run("organogram", FAILED, 1, message="kapot"),
            SyncRun(bron="tk_odata", status=REQUESTED),
        ]
    )
    await db_session.flush()
    async with client_as(db_session, admin) as c:
        body = (await c.get(f"{URL}/status")).json()

    per_bron = {s["bron"]: s for s in body["sources"]}
    assert list(per_bron) == [s.bron for s in SOURCES]
    assert {b: per_bron[b]["state"] for b in per_bron} == {
        "tooi": "ok",
        "overheidsregister": "never",
        "rio": "held",
        "organogram": "failed",
        "tk_odata": "queued",
        "kabinet": "overdue",
        "abd_scrape": "never",
        "wikidata": "never",
        "historische_kabinetten": "never",
        "onderwijs": "never",
    }
    rio = per_bron["rio"]
    assert rio["last_run"]["message"] == "De bron gaf 3 regels."
    assert rio["last_good_at"] < rio["last_run"]["finished_at"]
    assert per_bron["onderwijs"]["next_run_at"] is None


async def test_a_request_goes_in_the_queue(db_session, admin):
    async with client_as(db_session, admin) as c:
        resp = await c.post(f"{URL}/rio?forced=true")
        everything = await c.post(f"{URL}/all")
        unknown = await c.post(f"{URL}/bestaat-niet")
    assert (resp.status_code, resp.json()) == (202, {"bronnen": ["rio"]})
    assert unknown.status_code == 404
    runs = {r.bron: r for r in (await db_session.execute(select(SyncRun))).scalars()}
    assert set(runs) == set(everything.json()["bronnen"])
    assert set(runs) == {s.bron for s in SOURCES if s.every}
    assert {r.status for r in runs.values()} == {REQUESTED}
    assert runs["rio"].forced and not runs["tooi"].forced
    assert runs["rio"].requested_by_id == admin.id


async def test_runs_and_changes(db_session, admin):
    run = _run("kabinet", OK, 1, added=1)
    db_session.add(run)
    await db_session.flush()
    db_session.add(
        TooiSyncLog(
            sync_run_id=run.id, bron="kabinet", action="add", person_id=admin.id
        )
    )
    await db_session.flush()
    async with client_as(db_session, admin) as c:
        runs = (await c.get(f"{URL}/kabinet/runs")).json()
        changes = (await c.get(f"{URL}/kabinet/changes?limit=1")).json()
    assert [r["added"] for r in runs] == [1]
    assert (changes[0]["onderwerp"], changes[0]["organisatie"]) == (admin.naam, None)


async def test_only_who_manages_the_whole_organisation(db_session):
    person = await make_person(db_session, "Gewoon Test")
    async with client_as(db_session, person) as c:
        answers = [
            await c.get(f"{URL}/status"),
            await c.get(f"{URL}/tooi/runs"),
            await c.get(f"{URL}/tooi/changes"),
            await c.post(f"{URL}/tooi"),
            await c.post(f"{URL}/all"),
        ]
    assert {a.status_code for a in answers} == {403}
