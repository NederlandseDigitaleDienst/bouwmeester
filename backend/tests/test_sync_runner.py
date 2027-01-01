"""The one way every sync runs: fetch, check, apply, check, commit, record."""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import delete, func, select, update

from bouwmeester.models.notification import Notification
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.sync_run import (
    ABORTED,
    FAILED,
    HELD,
    OK,
    REQUESTED,
    RUNNING,
    SyncRun,
)
from bouwmeester.services.sync_notifications import OPGELOST
from bouwmeester.services.syncs import schedule
from bouwmeester.services.syncs.base import DAILY, WEEKLY, SyncOutcome, SyncSource
from bouwmeester.services.syncs.registry import SOURCES
from bouwmeester.services.syncs.runner import (
    execute_run,
    last_finished_runs,
    request_run,
)
from tests.factories import grant_role, make_person

NOW = datetime(2026, 6, 1, 12, tzinfo=UTC)


@pytest.fixture(autouse=True)
async def _no_runs_yet(db_session):
    await db_session.execute(delete(SyncRun))


class Fake:
    """A source whose answer and effect a test decides."""

    def __init__(self, records: int = 100, **outcome) -> None:
        self.records = records
        self.outcome = SyncOutcome(**outcome)
        self.error: Exception | None = None
        self.naam = f"Spoor {uuid.uuid4().hex}"

    async def fetch(self, _session) -> list[int]:
        if self.error:
            raise self.error
        return list(range(self.records))

    async def apply(self, session, _data, _run_id) -> SyncOutcome:
        session.add(OrganisatieEenheid(naam=self.naam, type="overig"))
        return self.outcome

    def source(self, **changes) -> SyncSource:
        source = SyncSource(
            bron="proef",
            naam="Proefbron",
            gebruik="Alleen in tests.",
            fetch=self.fetch,
            apply=self.apply,
            in_use=select(func.count(SyncRun.id)),
            in_use_label="dingen",
            every=DAILY,
            min_size=10,
        )
        return replace(source, **changes)


async def _run(db, fake: Fake, *, forced: bool = False, **changes) -> SyncRun:
    run = await request_run(db, "proef", forced=forced)
    return await execute_run(db, fake.source(**changes), run)


async def _was_written(db, fake: Fake) -> bool:
    return bool(
        await db.scalar(
            select(func.count(OrganisatieEenheid.id)).where(
                OrganisatieEenheid.naam == fake.naam
            )
        )
    )


async def test_a_good_run_is_recorded_also_without_changes(db_session):
    fake = Fake(notes=["Niets bijzonders"])
    run = await _run(db_session, fake)
    assert (run.status, run.size, run.added, run.message) == (OK, 100, 0, None)
    assert run.notes == ["Niets bijzonders"]
    assert run.started_at and run.finished_at
    assert await _was_written(db_session, fake)


async def test_a_nearly_empty_answer_is_held_even_when_forced(db_session):
    for forced in (False, True):
        fake = Fake(records=3)
        run = await _run(db_session, fake, forced=forced)
        assert run.status == HELD
        assert "minstens 10" in run.message
        assert not await _was_written(db_session, fake)


async def test_half_a_list_is_held_until_someone_says_it_is_right(db_session):
    await _run(db_session, Fake(records=100))
    half = Fake(records=50)
    run = await _run(db_session, half)
    assert run.status == HELD
    assert "50" in run.message and "100" in run.message
    assert not await _was_written(db_session, half)

    # What was held is not the new normal: the same answer is held again.
    assert (await _run(db_session, half)).status == HELD

    assert (await _run(db_session, half, forced=True)).status == OK
    assert await _was_written(db_session, half)
    assert (await _run(db_session, half)).status == OK


@pytest.mark.parametrize(
    ("outcome", "status"),
    [
        ({"ended": 10}, OK),
        ({"ended": 11}, HELD),
        ({"added": 1000}, OK),  # nothing was there yet
        ({"added": 20, "existing": 100}, OK),
        ({"added": 21, "existing": 100}, HELD),
    ],
)
async def test_too_big_a_change_is_rolled_back(db_session, outcome, status):
    fake = Fake(**outcome)
    run = await _run(db_session, fake, max_added_share=0.2)
    assert run.status == status
    assert await _was_written(db_session, fake) == (status == OK)
    # A held run changed nothing and says so.
    assert run.ended == (outcome.get("ended", 0) if status == OK else 0)


async def test_a_handful_is_always_fine(db_session):
    assert (await _run(db_session, Fake(records=10, ended=5))).status == OK


async def test_a_fault_in_apply_leaves_nothing_behind(db_session):
    fake = Fake()

    async def apply(session, data, run_id):
        await fake.apply(session, data, run_id)
        await session.flush()
        raise ValueError("kapot")

    run = await _run(db_session, fake, apply=apply)
    assert (run.status, run.message) == (FAILED, "ValueError: kapot")
    assert not await _was_written(db_session, fake)


async def test_a_slow_source_is_cut_off(db_session):
    fake = Fake()
    fake.error = TimeoutError()
    run = await _run(db_session, fake)
    assert (run.status, run.message) == (FAILED, "Het ophalen duurde te lang.")


@pytest.mark.parametrize(
    ("code", "message"),
    [
        (502, "Storing bij bron.test (foutcode 502)."),
        (404, "De bron weigerde https://bron.test/lijst (foutcode 404)."),
    ],
)
async def test_a_fault_of_the_source_is_said_in_dutch(db_session, code, message):
    fake = Fake()
    request = httpx.Request("GET", "https://bron.test/lijst")
    fake.error = httpx.HTTPStatusError(
        "x", request=request, response=httpx.Response(code, request=request)
    )
    run = await _run(db_session, fake)
    assert (run.status, run.message) == (FAILED, message)


@pytest.fixture
async def told(db_session):
    """The titles an admin got about the source so far."""
    admin = await make_person(db_session, "Beheerder Test")
    await grant_role(db_session, admin, "super_admin")

    async def titles() -> list[str]:
        return list(
            await db_session.scalars(
                select(Notification.title).where(
                    Notification.person_id == admin.id,
                    Notification.title.contains("Proefbron"),
                )
            )
        )

    return titles


async def test_admins_hear_at_once_and_once_that_something_is_held(db_session, told):
    good, held = Fake(), Fake(records=0)
    await _run(db_session, good)
    await _run(db_session, held)
    await _run(db_session, held)
    assert await told() == ["Ophalen tegengehouden: Proefbron"]
    await _run(db_session, good)
    await _run(db_session, held)
    assert len(await told()) == 2


async def test_admins_hear_of_a_failure_only_when_it_lasts(db_session, told):
    broken = Fake()
    broken.error = ValueError("kapot")

    async def fail_and_wait(wait: timedelta) -> None:
        await _run(db_session, broken)
        await db_session.execute(
            update(SyncRun).values(
                created_at=SyncRun.created_at - wait,
                finished_at=SyncRun.finished_at - wait,
            )
        )

    await fail_and_wait(timedelta(hours=12))
    await fail_and_wait(timedelta(hours=11))
    assert await told() == []
    await fail_and_wait(timedelta(hours=2))
    assert await told() == []
    await fail_and_wait(timedelta(hours=3))
    await fail_and_wait(timedelta(hours=3))
    assert await told() == ["Ophalen lukt al een dag niet: Proefbron"]

    # It works again, so the next failure is a new one.
    await _run(db_session, Fake())
    await fail_and_wait(timedelta(hours=3))
    await fail_and_wait(timedelta(hours=3))
    assert len(await told()) == 1


async def test_a_good_run_settles_what_was_told(db_session):
    admin = await make_person(db_session, "Beheerder")
    for title in (
        "Ophalen mislukt: Proefbron",
        "Ophalen mislukt: Andere Proefbron",
        "6 mensen zijn waarschijnlijk vertrokken",
    ):
        db_session.add(
            Notification(
                person_id=admin.id,
                type="sync_alert",
                title=title,
                message="HTTPStatusError: Server error '502 Bad Gateway'",
            )
        )
    await db_session.flush()

    await _run(db_session, Fake())

    rows = (await db_session.execute(select(Notification))).scalars().all()
    settled = {n.title: n.is_read for n in rows}
    assert settled == {
        "Ophalen mislukt: Proefbron": True,
        "Ophalen mislukt: Andere Proefbron": False,
        "6 mensen zijn waarschijnlijk vertrokken": False,
    }
    assert next(n.message for n in rows if n.is_read) == OPGELOST


async def test_asking_twice_runs_once(db_session):
    first = await request_run(db_session, "proef")
    second = await request_run(db_session, "proef", forced=True)
    assert second.id == first.id
    assert first.forced

    first.status = RUNNING
    first.forced = False
    await db_session.flush()
    # A run that is busy already decided; it does not become forced half way.
    await request_run(db_session, "proef", forced=True)
    assert not first.forced


# --- When a source is due ---------------------------------------------------


def _finished(status: str, ago: timedelta, bron: str = "proef") -> SyncRun:
    moment = NOW - ago
    return SyncRun(
        bron=bron, status=status, created_at=moment, finished_at=moment, size=100
    )


@pytest.mark.parametrize(
    ("status", "every", "wait"),
    [
        (OK, DAILY, DAILY),
        (OK, WEEKLY, WEEKLY),
        (FAILED, WEEKLY, schedule.RETRY_AFTER_FAILURE),
        (HELD, WEEKLY, schedule.RETRY_AFTER_HELD),
        (ABORTED, WEEKLY, schedule.RETRY_AFTER_ABORT),
    ],
)
def test_next_due(status, every, wait):
    last = _finished(status, timedelta(0))
    assert schedule.next_due(Fake().source(every=every), last) == NOW + wait


def test_due_at_once_or_never():
    assert schedule.next_due(Fake().source(), None) < NOW
    assert schedule.next_due(Fake().source(every=None), None) is None


def test_overdue_after_two_missed_rounds():
    source = Fake().source()
    hours = {h: _finished(OK, timedelta(hours=h)) for h in (47, 49)}
    assert not schedule.is_overdue(source, hours[47], NOW)
    assert schedule.is_overdue(source, hours[49], NOW)
    assert not schedule.is_overdue(source, None, NOW)


@pytest.fixture
def two_sources(monkeypatch):
    first = Fake().source(bron="een")
    second = Fake().source(bron="twee", every=None)
    monkeypatch.setattr(schedule, "SOURCES", (first, second))
    monkeypatch.setattr(schedule, "SOURCES_BY_BRON", {"een": first, "twee": second})
    return first, second


async def test_a_request_goes_before_the_schedule(db_session, two_sources):
    asked = await request_run(db_session, "twee")
    source, run = await schedule.pick_next(db_session, NOW)
    assert (source.bron, run.id) == ("twee", asked.id)


async def test_a_deploy_does_not_run_everything_again(db_session, two_sources):
    db_session.add(_finished(OK, timedelta(hours=2), "een"))
    await db_session.flush()
    assert await schedule.pick_next(db_session, NOW) is None
    source, _run_ = await schedule.pick_next(db_session, NOW + DAILY)
    assert source.bron == "een"


async def test_a_run_of_a_source_that_is_gone_does_not_wait_forever(
    db_session, two_sources
):
    run = await request_run(db_session, "bestaat_niet_meer")
    await schedule.pick_next(db_session, NOW)
    assert run.status == ABORTED


async def test_a_stopped_worker_leaves_no_running_run(db_session):
    run = await request_run(db_session, "proef")
    run.status = RUNNING
    waiting = await request_run(db_session, "ander")
    await db_session.flush()
    assert await schedule.abort_interrupted(db_session) == 1
    await db_session.refresh(run)
    await db_session.refresh(waiting)
    assert (run.status, waiting.status) == (ABORTED, REQUESTED)


async def test_last_finished_run_skips_what_waits(db_session):
    db_session.add_all(
        [_finished(FAILED, timedelta(hours=5)), _finished(OK, timedelta(hours=2))]
    )
    await request_run(db_session, "proef")
    assert (await last_finished_runs(db_session))["proef"].status == OK


# --- The registry -----------------------------------------------------------


def test_every_source_is_complete():
    assert len({s.bron for s in SOURCES}) == len(SOURCES)
    for source in SOURCES:
        assert source.min_size >= 1, source.bron
        assert source.gebruik.endswith("."), source.bron
        # Shown to people: no names from the code.
        assert "_" not in source.naam + source.gebruik + source.in_use_label


async def test_every_source_can_be_counted(db_session):
    for source in SOURCES:
        assert (await db_session.execute(source.in_use)).scalar_one() >= 0
