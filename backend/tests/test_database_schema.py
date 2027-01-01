"""Production keeps its tables in a schema of its own (``DATABASE_SCHEMA``).

The migration that rewrites old descriptions looked in ``public`` only, found
nothing there in production, and passed. The tests run in another schema too
(see ``_worker_database.py``), and these look for the mistake itself.
"""

import importlib.util
import json
import re
from pathlib import Path

from sqlalchemy import text

from bouwmeester.core.config import get_settings
from bouwmeester.schema.publieke_tekst import verwijzingen_als_tekst
from bouwmeester.services import database_backup_service as backup
from bouwmeester.services.merge_organisatie_eenheden import _discover_fk_columns

_BACKEND = Path(__file__).resolve().parent.parent
_MIGRATION = (
    _BACKEND / "bouwmeester/migrations/versions/6b1e04a7c8d2_tiptap_json_to_markdown.py"
)

# schema = 'public', schemaname='public', schema="public", public.task
_FIXED_SCHEMA = re.compile(
    r"""(?:schema|schemaname|nspname)\s*=\s*['"]public['"]"""
    r"""|'public'::regnamespace"""
    r"""|\b(?:from|join|into|update|table)\s+"?public"?\.""",
    re.IGNORECASE,
)


def test_the_pattern_recognises_a_fixed_schema():
    for wrong in (
        "WHERE table_schema = 'public'",
        'inspector.get_columns("task", schema="public")',
        "SELECT id FROM public.task",
        "WHERE connamespace = 'public'::regnamespace",
    ):
        assert _FIXED_SCHEMA.search(wrong), wrong
    assert not _FIXED_SCHEMA.search("WHERE table_schema = current_schema()")


def test_no_code_names_the_schema_public():
    found = [
        f"{path.relative_to(_BACKEND)}:{number}"
        for folder in ("bouwmeester", "scripts", "tests")
        for path in (_BACKEND / folder).rglob("*.py")
        if path != Path(__file__).resolve()
        for number, line in enumerate(path.read_text().splitlines(), 1)
        if _FIXED_SCHEMA.search(line)
    ]
    assert not found, (
        "Use current_schema() or '<table>'::regclass; in production the tables "
        f"are not in public: {found}"
    )


async def test_the_description_migration_finds_its_columns(db_session):
    spec = importlib.util.spec_from_file_location("tiptap_migration", _MIGRATION)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    connection = await db_session.connection()
    present = await connection.run_sync(migration._existing_columns)

    assert set(migration.COLUMNS) <= present


async def test_merging_eenheden_only_looks_at_its_own_schema(db_session):
    await db_session.execute(text("CREATE SCHEMA another_deploy"))
    await db_session.execute(
        text("CREATE TABLE another_deploy.organisatie_eenheid (id uuid PRIMARY KEY)")
    )
    await db_session.execute(
        text(
            "CREATE TABLE another_deploy.only_there (eenheid_id uuid "
            "REFERENCES another_deploy.organisatie_eenheid (id))"
        )
    )

    tables = {ref.table for ref in await _discover_fk_columns(db_session)}

    assert "person_organisatie_eenheid" in tables
    assert "only_there" not in tables


def test_the_backup_programs_get_the_schema(monkeypatch):
    monkeypatch.setattr(get_settings(), "DATABASE_SCHEMA", "elsewhere")
    assert backup._pg_env({"password": "x"})["PGOPTIONS"] == "-c search_path=elsewhere"

    monkeypatch.setattr(get_settings(), "DATABASE_SCHEMA", "")
    monkeypatch.delenv("PGOPTIONS", raising=False)
    assert "PGOPTIONS" not in backup._pg_env({"password": "x"})


def test_an_old_document_goes_outside_without_its_mentions():
    document = {
        "type": "doc",
        "content": [
            {
                "type": "paragraph",
                "content": [
                    {"type": "text", "text": "Vraag het aan "},
                    {
                        "type": "mention",
                        "attrs": {"id": "0b6f0d3e-secret", "label": "Anne"},
                    },
                ],
            }
        ],
    }
    outside = verwijzingen_als_tekst(json.dumps(document))
    assert outside == "Vraag het aan @Anne"
