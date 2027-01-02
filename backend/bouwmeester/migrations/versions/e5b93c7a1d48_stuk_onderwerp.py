"""Welk onderwerp het model bij een Kamerstuk kiest (proef)

Revision ID: e5b93c7a1d48
Revises: c41e8a5d2f70
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e5b93c7a1d48"
down_revision: str | None = "c41e8a5d2f70"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "stuk_onderwerp",
        sa.Column(
            "id",
            sa.UUID(),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "parlementair_item_id",
            sa.UUID(),
            sa.ForeignKey("parlementair_item.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "node_id", sa.UUID(), sa.ForeignKey("corpus_node.id", ondelete="CASCADE")
        ),
        sa.Column("zin", sa.Text()),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint(
            "parlementair_item_id",
            "node_id",
            name="uq_stuk_onderwerp",
            postgresql_nulls_not_distinct=True,
        ),
    )
    op.create_index("ix_stuk_onderwerp_node_id", "stuk_onderwerp", ["node_id"])


def downgrade() -> None:
    op.drop_table("stuk_onderwerp")
