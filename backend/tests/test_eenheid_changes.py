"""Name and place of an eenheid are kept once, and a sync respects handwork."""

import ast
import importlib.util
import uuid
from datetime import date, timedelta
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select, text

import bouwmeester
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.repositories.eenheid_changes import change_eenheid, periods
from bouwmeester.repositories.org_tree import get_ancestor_chains, get_subtree_ids
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.schema.organisatie_eenheid import OrganisatieEenheidUpdate
from bouwmeester.services.merge_organisatie_eenheden import merge_organisatie_eenheden
from bouwmeester.services.tooi_sync import TooiOrganisatie, apply_tooi
from tests.factories import make_org

TODAY = date.today()
GROEP = "Groep Xyzzy"
BACKEND = Path(bouwmeester.__file__).parent


async def _places(db, eenheid) -> list[tuple]:
    return [
        (p.value, p.geldig_van, p.geldig_tot)
        for p in await periods(db, eenheid, "parent_id")
    ]


async def test_history_follows_every_move_also_to_the_top(db_session):
    a, b = [await make_org(db_session, n, "ministerie") for n in ("A", "B")]
    team = await make_org(db_session, "Team", "team", parent=a)
    start = team.geldig_van
    await change_eenheid(db_session, team, {"parent_id": None}, by_sync=True)
    await change_eenheid(db_session, team, {"parent_id": b.id})
    assert await _places(db_session, team) == [
        (b.id, TODAY, None),
        (None, TODAY, TODAY),
        (a.id, start, TODAY),
    ]
    assert team.id in await get_subtree_ids(db_session, [b.id])
    assert team.id not in await get_subtree_ids(db_session, [a.id])


async def test_ended_and_taken_up_again_keeps_one_running_period(db_session):
    a = await make_org(db_session, "A", "ministerie")
    repo = OrganisatieEenheidRepository(db_session)
    await repo.update(a.id, OrganisatieEenheidUpdate(geldig_tot=TODAY))
    assert [p.geldig_tot for p in await periods(db_session, a, "naam")] == [TODAY]
    await repo.update(a.id, OrganisatieEenheidUpdate(geldig_tot=None))
    assert [p.geldig_tot for p in await periods(db_session, a, "naam")] == [None]


async def test_ancestor_chain_survives_a_circle(db_session):
    a = await make_org(db_session, "A", "ministerie")
    b = await make_org(db_session, "B", "directie", parent=a)
    a.parent_id = b.id
    await db_session.flush()
    assert await get_ancestor_chains(db_session, [b.id]) == {b.id: [a.id]}


# --- TOOI against handwork ---


def _feed(**anders) -> list[TooiOrganisatie]:
    return [
        TooiOrganisatie(
            **{
                "tooi_uri": "https://identifier.overheid.nl/tooi/id/test/hand",
                "naam": "ZBO Plugh",
                "afkorting": None,
                "organisatiecode": "hand",
                "organisatiesoort": None,
                "einddatum": None,
                "rwc_lijst": "rwc_zbo_compleet",
                "rwc_default_type": "zbo",
                "rwc_default_parent_synth": GROEP,
                **anders,
            }
        )
    ]


@pytest.fixture
async def zbo(db_session):
    db_session.add(
        OrganisatieEenheid(naam=GROEP, type="synthetische_groep", bron="synthetisch")
    )
    await db_session.flush()
    await apply_tooi(db_session, _feed(), uuid.uuid4())
    return await db_session.scalar(
        select(OrganisatieEenheid).where(OrganisatieEenheid.naam == "ZBO Plugh")
    )


async def _by_hand(db, eenheid, **values) -> None:
    await OrganisatieEenheidRepository(db).update(
        eenheid.id, OrganisatieEenheidUpdate(**values)
    )


async def test_tooi_leaves_a_move_and_a_rename_by_hand(db_session, zbo):
    elders = await make_org(db_session, "Elders", "ministerie")
    await _by_hand(db_session, zbo, parent_id=elders.id, naam="Plugh zelf")
    outcome = await apply_tooi(db_session, _feed(naam="ZBO Anders"), uuid.uuid4())
    assert (zbo.parent_id, zbo.naam, outcome.changed) == (elders.id, "Plugh zelf", 0)
    assert any("Plugh zelf" in note for note in outcome.notes)


@pytest.mark.parametrize("einddatum", [None, TODAY - timedelta(days=9)])
async def test_tooi_leaves_an_end_by_hand(db_session, zbo, einddatum):
    await _by_hand(db_session, zbo, geldig_tot=TODAY)
    await apply_tooi(db_session, _feed(einddatum=einddatum), uuid.uuid4())
    assert zbo.geldig_tot == TODAY


async def test_absent_from_tooi_does_not_end_what_was_taken_up_by_hand(db_session, zbo):
    await apply_tooi(db_session, [], uuid.uuid4())
    assert zbo.geldig_tot == TODAY
    await _by_hand(db_session, zbo, geldig_tot=None)
    await apply_tooi(db_session, [], uuid.uuid4())
    assert zbo.geldig_tot is None


async def test_tooi_leads_again_once_it_says_the_same(db_session, zbo):
    await _by_hand(db_session, zbo, naam="ZBO Nieuw")
    await apply_tooi(db_session, _feed(naam="ZBO Nieuw"), uuid.uuid4())
    await apply_tooi(db_session, _feed(naam="ZBO Later"), uuid.uuid4())
    assert zbo.naam == "ZBO Later"
    namen = [p.value for p in await periods(db_session, zbo, "naam")]
    assert namen == ["ZBO Later", "ZBO Nieuw", "ZBO Plugh"]


# --- Merging ---


async def test_merge_keeps_name_and_place_of_the_one_that_goes(db_session):
    a, b = [await make_org(db_session, n, "ministerie") for n in ("A", "B")]
    weg = await make_org(db_session, "Directie Oud", parent=a)
    blijft = await make_org(db_session, "Directie Nieuw", parent=b)
    kind = await make_org(db_session, "Team", "team", parent=weg)
    a_id, b_id, kind_id = a.id, b.id, kind.id
    await merge_organisatie_eenheden(db_session, weg.id, blijft.id)
    namen = [p.value for p in await periods(db_session, blijft, "naam")]
    assert namen == ["Directie Nieuw", "Directie Oud"]
    plekken = [p.value for p in await periods(db_session, blijft, "parent_id")]
    assert plekken == [b_id, a_id]
    assert kind_id in await get_subtree_ids(db_session, [b_id])


# --- Nobody writes past it ---


def test_only_one_module_changes_the_place_or_end_of_an_eenheid():
    """``x.parent_id = ...`` on an eenheid would leave no history."""
    elsewhere = {
        # geldig_tot of something that is not an eenheid
        ("repositories/temporal.py", "geldig_tot"),
        ("repositories/corpus_node.py", "geldig_tot"),
    }
    found = set()
    for path in BACKEND.rglob("*.py"):
        if "migrations" in path.parts:
            continue
        for node in ast.walk(ast.parse(path.read_text())):
            targets = node.targets if isinstance(node, ast.Assign) else []
            for target in targets:
                if isinstance(target, ast.Attribute) and (
                    target.attr in ("parent_id", "geldig_tot")
                    or (
                        target.attr == "naam"
                        and isinstance(target.value, ast.Name)
                        and target.value.id in ("eenheid", "row", "org", "rij")
                    )
                ):
                    found.add((path.relative_to(BACKEND).as_posix(), target.attr))
    assert found == elsewhere


# --- The migration ---


def _migration():
    path = next((BACKEND / "migrations/versions").glob("e4b7d20c96fa_*.py"))
    spec = importlib.util.spec_from_file_location("migration_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def _run(db, step: str) -> None:
    def go(connection) -> None:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(_migration(), step)()

    await (await db.connection()).run_sync(go)
    db.expire_all()


async def test_migration_keeps_the_tree_and_all_that_is_over(db_session):
    """Rights read only ``parent_id``, so an untouched tree is the same sight."""
    a, b = [await make_org(db_session, n, "ministerie") for n in ("A", "B")]
    gewoon = await make_org(db_session, "Gewoon", parent=a)
    met_hand = await make_org(db_session, "Met de hand", parent=b)
    door_sync = await make_org(db_session, "Door sync", parent=b)
    los = await make_org(db_session, "Los geweest", parent=b)
    met_hand.tooi_uri, door_sync.tooi_uri = "test:hand", "test:sync"
    await db_session.flush()
    ids = {
        "a": a.id,
        "b": b.id,
        "gewoon": gewoon.id,
        "hand": met_hand.id,
        "sync": door_sync.id,
        "los": los.id,
    }
    tree = text("SELECT id, parent_id, naam, geldig_tot FROM organisatie_eenheid")
    before = set((await db_session.execute(tree)).all())

    await _run(db_session, "downgrade")
    # The old way: an open row for the present, which a sync did not keep up.
    wis = "DELETE FROM organisatie_eenheid_parent WHERE eenheid_id"
    await db_session.execute(text(f"{wis} IN (:hand, :sync, :los)"), ids)
    await db_session.execute(
        text("""
            INSERT INTO organisatie_eenheid_parent
                (eenheid_id, parent_id, geldig_van, geldig_tot) VALUES
            (:hand, :a, '2026-03-01', '2026-06-01'), (:hand, :b, '2026-06-01', NULL),
            (:sync, :a, '2026-03-01', NULL),
            (:los, :a, '2026-03-01', '2026-04-01'), (:los, :b, '2026-06-01', NULL)
        """),
        ids,
    )
    await db_session.execute(
        text(
            "UPDATE organisatie_eenheid SET geldig_van = '2026-03-01' WHERE id = :los"
        ),
        ids,
    )
    await _run(db_session, "upgrade")

    assert set((await db_session.execute(tree)).all()) == before

    async def past(eenheid_id) -> list[tuple]:
        eenheid = await db_session.get(OrganisatieEenheid, eenheid_id)
        return (await _places(db_session, eenheid))[1:]

    mrt, apr, jun = date(2026, 3, 1), date(2026, 4, 1), date(2026, 6, 1)
    assert await past(ids["gewoon"]) == []
    assert await past(ids["hand"]) == [(ids["a"], mrt, jun)]
    assert await past(ids["sync"]) == [(ids["a"], mrt, TODAY)]
    assert await past(ids["los"]) == [(None, apr, jun), (ids["a"], mrt, apr)]
    rows = dict(
        (
            await db_session.execute(
                text(
                    "SELECT id, by_hand FROM organisatie_eenheid WHERE by_hand <> '{}'"
                )
            )
        ).all()
    )
    assert rows == {ids["hand"]: ["parent_id"]}
