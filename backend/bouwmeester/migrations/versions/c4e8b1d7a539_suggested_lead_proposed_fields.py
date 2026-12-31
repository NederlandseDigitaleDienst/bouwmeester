"""Add proposed_fields to suggested_lead

What the bot read in the message besides a title: the organisation and the
next action. Whoever approves the suggestion puts them on the lead.

Revision ID: c4e8b1d7a539
Revises: a7d2c94e1f36
Create Date: 2026-12-31

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c4e8b1d7a539"
down_revision: str | None = "a7d2c94e1f36"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "suggested_lead",
        sa.Column(
            "proposed_fields",
            postgresql.JSON(),
            nullable=False,
            server_default=sa.text("'{}'"),
            comment=(
                "organization, next_action, next_action_date uit het bericht; was ="
                " volgende actie van de bestaande lead toen het kaartje verscheen"
            ),
        ),
    )


def downgrade() -> None:
    op.drop_column("suggested_lead", "proposed_fields")
