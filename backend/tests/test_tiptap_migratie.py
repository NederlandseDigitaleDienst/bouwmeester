"""The old TipTap texts go to markdown, and come back for who did not edit them."""

import importlib
import json

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

from bouwmeester.models.lead import Lead

migratie = importlib.import_module(
    "bouwmeester.migrations.versions.f1c6b82d4e07_tiptap_json_to_markdown_again"
)


def _doc(tekst: str) -> str:
    return json.dumps(
        {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": tekst, "marks": [{"type": "bold"}]}
                    ],
                }
            ],
        }
    )


async def test_upgrade_and_downgrade(db_session):
    leads = {
        "oud": Lead(title="Oud", description=_doc("Gesprek")),
        "later gewijzigd": Lead(title="Later", description=_doc("Plan")),
        "markdown": Lead(title="Nieuw", description="**al goed**"),
        "andere json": Lead(title="Json", description='{"foo": 1}'),
    }
    db_session.add_all(leads.values())
    await db_session.flush()
    ids = {naam: lead.id for naam, lead in leads.items()}
    connection = await db_session.connection()

    async def draai(stap) -> None:
        def run(sync_connection) -> None:
            with Operations.context(MigrationContext.configure(sync_connection)):
                stap()

        await connection.run_sync(run)

    async def teksten() -> dict[str, str]:
        rijen = dict(
            (await connection.execute(text("SELECT id, description FROM lead")))
            .tuples()
            .all()
        )
        return {naam: rijen[id_] for naam, id_ in ids.items()}

    # The test database is at head already, so the table is there and empty.
    await draai(migratie.downgrade)
    await draai(migratie.upgrade)
    assert await teksten() == {
        "oud": "**Gesprek**",
        "later gewijzigd": "**Plan**",
        "markdown": "**al goed**",
        "andere json": '{"foo": 1}',
    }

    await connection.execute(
        text("UPDATE lead SET description = 'Nieuw plan' WHERE id = :id"),
        {"id": ids["later gewijzigd"]},
    )
    await draai(migratie.downgrade)
    assert await teksten() == {
        "oud": _doc("Gesprek"),
        "later gewijzigd": "Nieuw plan",
        "markdown": "**al goed**",
        "andere json": '{"foo": 1}',
    }
