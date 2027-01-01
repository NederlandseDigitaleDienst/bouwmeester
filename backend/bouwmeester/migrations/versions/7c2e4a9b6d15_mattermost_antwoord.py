"""antwoorden van de bot in een Mattermost-thread

Revision ID: 7c2e4a9b6d15
Revises: 5b1e9d7c2f84
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "7c2e4a9b6d15"
down_revision: str | None = "5b1e9d7c2f84"
branch_labels: str | None = None
depends_on: str | None = None

_UUID = postgresql.UUID(as_uuid=True)


def _fk(name: str, target: str, ondelete: str, **kwargs) -> sa.Column:
    return sa.Column(
        name, _UUID, sa.ForeignKey(f"{target}.id", ondelete=ondelete), **kwargs
    )


def upgrade() -> None:
    op.create_table(
        "mattermost_antwoord",
        sa.Column(
            "id",
            _UUID,
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("channel_id", sa.String(26), nullable=False),
        sa.Column("root_id", sa.String(26), nullable=False),
        sa.Column("post_id", sa.String(26), nullable=False),
        _fk("initiatief_id", "initiatief", "CASCADE", nullable=False),
        _fk(
            "person_id",
            "person",
            "CASCADE",
            nullable=False,
            comment="Who asked; only this person can undo it",
        ),
        _fk(
            "lead_id",
            "lead",
            "SET NULL",
            nullable=True,
            comment="The lead this answer made or changed",
        ),
        sa.Column(
            "terugdraaien",
            postgresql.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
            comment="Changes of this answer that can be undone, oldest first",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    for column in ("root_id", "initiatief_id", "person_id", "lead_id"):
        op.create_index(
            op.f(f"ix_mattermost_antwoord_{column}"), "mattermost_antwoord", [column]
        )
    op.create_index(
        op.f("ix_mattermost_antwoord_post_id"),
        "mattermost_antwoord",
        ["post_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_table("mattermost_antwoord")
