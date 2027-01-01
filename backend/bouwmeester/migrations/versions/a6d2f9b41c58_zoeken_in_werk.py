"""Zoeken ook in initiatieven, casussen, vragen, updates, opdrachten en svb's

Revision ID: a6d2f9b41c58
Revises: e5a9c3d71f24
Create Date: 2027-01-01 18:00:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "a6d2f9b41c58"
down_revision: str | None = "e5a9c3d71f24"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Per table: the columns that are searched, with their weight, and whether the
# column may hold a TipTap document.
_SEARCHED: dict[str, tuple[tuple[str, str, bool], ...]] = {
    "initiatief": (("naam", "A", False), ("beschrijving", "B", True)),
    "casus": (
        ("title", "A", False),
        ("organization", "B", False),
        ("description", "B", True),
        ("lessen", "C", True),
    ),
    "issue": (
        ("title", "A", False),
        ("toelichting", "B", True),
        ("antwoord", "B", True),
    ),
    "initiatief_update": (("titel", "A", False), ("body", "B", True)),
    "opdracht": (
        ("titel", "A", False),
        ("beschrijving", "B", True),
        ("referentie", "B", False),
        ("fcc_id", "B", False),
        ("beschikking_nummer", "B", False),
        ("subsidieregeling", "B", False),
    ),
    "samenwerkingsverband": (("naam", "A", False), ("beschrijving", "B", True)),
}


def _vector(columns: tuple[tuple[str, str, bool], ...]) -> str:
    parts = []
    for name, weight, rich in columns:
        value = f"coalesce({name}, '')"
        if rich:
            value = f"tiptap_to_plain({value})"
        parts.append(f"setweight(to_tsvector('dutch', {value}), '{weight}')")
    return " || ".join(parts)


def upgrade() -> None:
    for table, columns in _SEARCHED.items():
        op.execute(
            f"ALTER TABLE {table} ADD COLUMN search_vector tsvector "
            f"GENERATED ALWAYS AS ({_vector(columns)}) STORED"
        )
        op.execute(
            f"CREATE INDEX ix_{table}_search ON {table} USING GIN (search_vector)"
        )


def downgrade() -> None:
    for table in _SEARCHED:
        op.execute(f"DROP INDEX IF EXISTS ix_{table}_search")
        op.execute(f"ALTER TABLE {table} DROP COLUMN IF EXISTS search_vector")
