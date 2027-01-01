"""The import's tasks on nobody's name are closed, and can all come back."""

import importlib
import uuid

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.task import Task
from bouwmeester.models.task_comment import TaskComment

migratie = importlib.import_module(
    "bouwmeester.migrations.versions.c3a94e17d5b8_close_review_tasks_of_nobody"
)


async def test_closes_only_what_nobody_touched(db_session, sample_node, sample_person):
    def stuk(status: str) -> ParlementairItem:
        return ParlementairItem(
            type="motie",
            zaak_id=uuid.uuid4().hex,
            zaak_nummer="1",
            titel="Motie",
            onderwerp="Iets",
            bron="tweede_kamer",
            status=status,
        )

    nieuw, beoordeeld = stuk("imported"), stuk("reviewed")
    db_session.add_all([nieuw, beoordeeld])
    await db_session.flush()

    def taak(**extra) -> Task:
        basis = {
            "title": "Beoordeel motie: Iets",
            "node_id": sample_node.id,
            "parlementair_item_id": nieuw.id,
        }
        return Task(**(basis | extra))

    taken = {
        "van niemand": taak(),
        "op naam": taak(assignee_id=sample_person.id),
        "begonnen": taak(status="in_progress"),
        "eigen titel": taak(title="Bel de indiener"),
        "na beoordeling": taak(parlementair_item_id=beoordeeld.id),
        "met opmerking": taak(),
        "los": taak(parlementair_item_id=None),
    }
    db_session.add_all(taken.values())
    await db_session.flush()
    db_session.add(TaskComment(task_id=taken["met opmerking"].id, content="Kijk"))
    await db_session.flush()
    ids = {naam: t.id for naam, t in taken.items()}
    connection = await db_session.connection()

    async def draai(stap) -> None:
        def run(sync_connection) -> None:
            with Operations.context(MigrationContext.configure(sync_connection)):
                stap()

        await connection.run_sync(run)

    async def dicht() -> set[str]:
        rijen = await connection.execute(
            text("SELECT id FROM task WHERE status = 'cancelled'")
        )
        gesloten = set(rijen.scalars())
        return {naam for naam, id_ in ids.items() if id_ in gesloten}

    await draai(migratie.upgrade)
    assert await dicht() == {"van niemand"}
    await draai(migratie.downgrade)
    assert await dicht() == set()
