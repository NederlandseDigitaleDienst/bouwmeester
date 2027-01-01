"""Weekly message about leads, and the outcome of a closed lead

Revision ID: 5b2e9c71d4a6
Revises: e3c5a8f0d217
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "5b2e9c71d4a6"
down_revision: str | None = "e3c5a8f0d217"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "lead",
        sa.Column(
            "uitkomst",
            sa.String(),
            nullable=True,
            comment="initiatief|doorverwezen|doodgelopen|niet_relevant",
        ),
    )
    op.add_column(
        "person",
        sa.Column(
            "weekbericht_uit",
            postgresql.JSON(),
            server_default="[]",
            nullable=False,
            comment="Parts of the weekly message about leads this person turned off",
        ),
    )
    op.create_table(
        "weekbericht",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            primary_key=True,
        ),
        sa.Column(
            "person_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("person.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "soort",
            sa.String(16),
            nullable=False,
            comment="uitleg|overzicht|mislukt",
        ),
        sa.Column("leads", postgresql.JSON(), nullable=False),
        sa.Column(
            "verstuurd_op",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_weekbericht_person_id", "weekbericht", ["person_id"])


def downgrade() -> None:
    op.drop_table("weekbericht")
    op.drop_column("person", "weekbericht_uit")
    op.drop_column("lead", "uitkomst")
