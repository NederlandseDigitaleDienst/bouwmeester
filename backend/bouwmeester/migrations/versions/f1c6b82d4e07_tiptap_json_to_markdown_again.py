"""tiptap json to markdown, also outside schema public

6b1e04a7c8d2 looked for its columns in schema `public` only. Production keeps
its tables in the schema of `DATABASE_SCHEMA`, so it found none and changed
nothing. This does it again in the schema in use, with the columns that were
missing: those of a casus, a vraag and a comment.

Every old text is kept in `tiptap_origineel`, so `downgrade()` can put back what
nobody changed since. Nothing in the app reads that table, and it may go once
this has proven itself. A column that is not there makes the migration fail.

Revision ID: f1c6b82d4e07
Revises: e5a9c3d71f24
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

from bouwmeester.core.tiptap_markdown import tiptap_to_markdown

revision = "f1c6b82d4e07"
down_revision = "e5a9c3d71f24"
branch_labels = None
depends_on = None

COLUMNS: list[tuple[str, str]] = [
    ("corpus_node", "description"),
    ("task", "description"),
    ("task_comment", "content"),
    ("lead", "description"),
    ("lead_activity", "content"),
    ("lead_update", "body_internal"),
    ("lead_update", "body_public"),
    ("casus", "description"),
    ("casus", "lessen"),
    ("issue", "toelichting"),
    ("issue", "antwoord"),
    ("initiatief", "beschrijving"),
    ("initiatief_update", "body"),
    ("opdracht", "beschrijving"),
    ("organisatie_eenheid", "beschrijving"),
    ("samenwerkingsverband", "beschrijving"),
    ("person", "description"),
    ("notification", "message"),
]


def upgrade() -> None:
    bind = op.get_bind()
    op.create_table(
        "tiptap_origineel",
        sa.Column("tabel", sa.Text, primary_key=True),
        sa.Column("kolom", sa.Text, primary_key=True),
        sa.Column("rij_id", sa.Uuid, primary_key=True),
        sa.Column("oud", sa.Text, nullable=False),
        sa.Column("nieuw", sa.Text, nullable=False),
    )
    for table, column in COLUMNS:
        # Names are the literals above. Only a row that starts as JSON can be one.
        rows = bind.execute(
            sa.text(
                f"SELECT id, {column} FROM {table} "  # noqa: S608
                f"WHERE ltrim({column}) LIKE '{{%'"
            )
        ).fetchall()
        for row_id, value in rows:
            converted = tiptap_to_markdown(value)
            if converted == value:
                continue
            bind.execute(
                sa.text(
                    "INSERT INTO tiptap_origineel (tabel, kolom, rij_id, oud, nieuw) "
                    "VALUES (:tabel, :kolom, :id, :oud, :nieuw)"
                ),
                {
                    "tabel": table,
                    "kolom": column,
                    "id": row_id,
                    "oud": value,
                    "nieuw": converted,
                },
            )
            bind.execute(
                sa.text(f"UPDATE {table} SET {column} = :value WHERE id = :id"),  # noqa: S608
                {"value": converted, "id": row_id},
            )


def downgrade() -> None:
    bind = op.get_bind()
    for table, column in COLUMNS:
        bind.execute(
            sa.text(
                f"UPDATE {table} AS t SET {column} = o.oud "  # noqa: S608
                "FROM tiptap_origineel AS o "
                "WHERE o.tabel = :tabel AND o.kolom = :kolom "
                f"AND o.rij_id = t.id AND t.{column} = o.nieuw"
            ),
            {"tabel": table, "kolom": column},
        )
    op.drop_table("tiptap_origineel")
