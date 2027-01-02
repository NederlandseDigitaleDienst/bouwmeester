"""Waar een initiatief aan werkt in Beleid

Revision ID: c41e8a5d2f70
Revises: 7b0c5052c6e6
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c41e8a5d2f70"
down_revision: str | None = "7b0c5052c6e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _link(table: str, other: str, target: str, unique: str, *more: sa.Column) -> None:
    op.create_table(
        table,
        sa.Column(
            "id",
            sa.UUID(),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "initiatief_id",
            sa.UUID(),
            sa.ForeignKey("initiatief.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            other,
            sa.UUID(),
            sa.ForeignKey(f"{target}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        *more,
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("initiatief_id", other, name=unique),
    )
    op.create_index(f"ix_{table}_{other}", table, [other])


def upgrade() -> None:
    _link("initiatief_node", "node_id", "corpus_node", "uq_initiatief_node")
    _link(
        "initiatief_stuk_weg",
        "parlementair_item_id",
        "parlementair_item",
        "uq_initiatief_stuk_weg",
        sa.Column(
            "person_id", sa.UUID(), sa.ForeignKey("person.id", ondelete="SET NULL")
        ),
    )
    op.create_index(
        "ix_initiatief_stuk_weg_person_id", "initiatief_stuk_weg", ["person_id"]
    )


def downgrade() -> None:
    op.drop_table("initiatief_stuk_weg")
    op.drop_table("initiatief_node")
