"""One hidden row in every table, for tests that ask what an outsider can see.

``build_secret_world`` fills every table of the application with a row that
belongs to an eenheid and an initiatief the outsider has nothing to do with.
Every free text in it starts with ``MARKER``, so a response that contains the
marker shows something it should not.

The rows are made from the table definitions, not by hand: a new table is
filled by itself.  When that fails, a check constraint or a fixed set of values
needs a line in ``_VALUES``.
"""

import importlib
import pkgutil
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncConnection

from bouwmeester import models
from bouwmeester.core.database import Base

# Some models are only imported by the worker; every table counts here.
for _module in pkgutil.iter_modules(models.__path__):
    importlib.import_module(f"{models.__name__}.{_module.name}")

MARKER = "GEHEIM"

# Values the generated row cannot guess: enumerations, polymorphic scopes and
# what a check constraint asks for.  ``None`` leaves the column empty; a string
# that starts with "@" is the id of the row in that table.
_VALUES: dict[str, dict[str, Any]] = {
    "casus": {
        "koelkast_reden": None,
        "koelkast_door": None,
        "afgewezen_reden": None,
        "afgewezen_door": None,
        "published_at": None,
    },
    "casus_kanaalbericht": {"status": "wacht"},
    "corpus_node": {"node_type": "dossier"},
    "github_link": {
        "scope_type": "lead",
        "scope_id": "@lead",
        "link_type": "repo",
    },
    "lead": {"engagement_type": "verkenning", "stilstand_door": None, "uitkomst": None},
    "mattermost_channel_link": {"scope_type": "initiatief", "scope_id": "@initiatief"},
    "mattermost_post_link": {"scope_type": "initiatief", "scope_id": "@initiatief"},
    "mention": {
        "source_type": "node",
        "source_id": "@corpus_node",
        "mention_type": "node",
        "target_id": "@corpus_node",
    },
    "opdracht": {
        "type": "opdracht",
        "kostensoort": None,
        "sync_status": None,
        "sync_direction": None,
    },
    "organisatie_eenheid": {"type": "directie"},
    "organisatie_voorstel": {"soort": "functie", "dienstverband": None},
    "parlementair_abonnement": {
        "scope_type": "initiatief",
        "scope_id": "@initiatief",
    },
    "resource_permission": {
        "organisatie_eenheid_id": None,
        "resource_type": "initiatief",
        "resource_id": "@initiatief",
        "rol": "eigenaar",
    },
    "shared_access": {"source_node_id": None, "access_level": "read"},
    "signaalcontext": {"scope_type": "initiatief", "scope_id": "@initiatief"},
    "stakeholder_assessment": {
        "scope_type": "initiatief",
        "scope_id": "@initiatief",
        "houding": None,
    },
}

# Tables that are not filled: filled by the test itself or without content.
_SKIP: set[str] = {
    # With one eenheid it would be its own parent, and the tree a circle.
    "organisatie_eenheid_parent",
    # A pair of two different roles, with nothing in it but their names.
    "initiatief_rol_raakvlak",
}


def _value(table: sa.Table, column: sa.Column, ids: dict[str, Any], open_: bool) -> Any:
    kind = column.type
    if isinstance(kind, sa.Uuid | sa.UUID):
        return uuid.uuid4()
    if isinstance(kind, JSONB | sa.JSON):
        return None if column.nullable else {}
    if isinstance(kind, sa.String):
        prefix = "Open" if open_ else MARKER
        return f"{prefix} {table.name} {column.name}"[: kind.length]
    if isinstance(kind, sa.Boolean):
        return True
    if isinstance(kind, sa.Integer | sa.Float | sa.Numeric):
        return 1
    if isinstance(kind, sa.DateTime):
        return datetime.now(UTC)
    if isinstance(kind, sa.Date):
        return date.today() - timedelta(days=1)
    if isinstance(kind, sa.LargeBinary):
        return b"x"
    raise NotImplementedError(f"{table.name}.{column.name}: {kind!r}")


def _row(table: sa.Table, ids: dict[str, Any], open_: bool) -> dict[str, Any]:
    fixed = _VALUES.get(table.name, {})
    row: dict[str, Any] = {}
    for column in table.columns:
        if column.computed is not None or column.name == "search_vector":
            continue
        if column.name in fixed:
            value = fixed[column.name]
            if isinstance(value, str) and value.startswith("@"):
                value = ids[value[1:]]
            row[column.name] = value
            continue
        target = next(iter(column.foreign_keys), None)
        if target is not None:
            parent = target.column.table.name
            if parent == table.name:
                continue  # A parent of its own kind: a root row will do.
            row[column.name] = ids.get(parent)
            continue
        free_text = isinstance(column.type, sa.String) and not column.primary_key
        if column.server_default is not None or column.default is not None:
            # A default is a code ("open", "normaal"), not text of a person.
            continue
        if column.nullable and not free_text and not column.name.endswith("datum"):
            continue
        row[column.name] = _value(table, column, ids, open_)
    if "id" in table.columns and "id" not in row:
        row["id"] = uuid.uuid4()
    return row


def _in_order() -> list[sa.Table]:
    """The tables, each after the ones it points at.

    ``sorted_tables`` knows the foreign keys but not the polymorphic scopes.
    """
    waiting, ready = list(Base.metadata.sorted_tables), []
    done: set[str] = set()
    while waiting:
        for table in waiting:
            needs = {
                value[1:]
                for value in _VALUES.get(table.name, {}).values()
                if isinstance(value, str) and value.startswith("@")
            } | {fk.column.table.name for fk in table.foreign_keys}
            if needs - done - {table.name}:
                continue
            waiting.remove(table)
            ready.append(table)
            done.add(table.name)
            break
    return ready


async def build_secret_world(
    conn: AsyncConnection, open_tables: set[str]
) -> dict[str, Any]:
    """Insert the rows and return the id per table name.

    Tables in *open_tables* hold what everyone may read; their text does not
    get the marker.
    """
    ids: dict[str, Any] = {}
    for table in _in_order():
        if table.name in _SKIP:
            continue
        row = _row(table, ids, table.name in open_tables)
        try:
            async with conn.begin_nested():
                await conn.execute(table.insert().values(row))
        except sa.exc.DBAPIError as exc:
            raise AssertionError(
                f"Geen voorbeeldrij voor {table.name}: {exc.orig}. "
                "Zet de juiste waarden in _VALUES."
            ) from exc
        ids[table.name] = row.get("id") or row.get("slug")
    return ids
