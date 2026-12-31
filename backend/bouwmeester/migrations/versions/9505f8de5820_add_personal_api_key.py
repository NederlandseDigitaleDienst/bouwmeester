"""Add personal_api_key

A program of someone's own reads with it what that person sees.

Revision ID: 9505f8de5820
Revises: c4e8b1d7a539
Create Date: 2026-12-31

"""

import sqlalchemy as sa
from alembic import op

revision: str = "9505f8de5820"
down_revision: str | None = "c4e8b1d7a539"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "personal_api_key",
        sa.Column(
            "id",
            sa.UUID(),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("person_id", sa.UUID(), nullable=False),
        sa.Column(
            "naam",
            sa.String(length=100),
            nullable=False,
            comment="What the key is for",
        ),
        sa.Column(
            "key_hash",
            sa.String(length=64),
            nullable=False,
            comment="SHA-256; the key is not kept",
        ),
        sa.Column(
            "hint",
            sa.String(length=4),
            nullable=False,
            comment="Last characters, to recognise it by",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["person_id"], ["person.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key_hash"),
    )
    op.create_index("ix_personal_api_key_person_id", "personal_api_key", ["person_id"])


def downgrade() -> None:
    op.drop_table("personal_api_key")
