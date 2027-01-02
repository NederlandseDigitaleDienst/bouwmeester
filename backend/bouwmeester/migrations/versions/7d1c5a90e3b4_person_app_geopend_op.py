"""The day someone last opened the app, and when they confirmed their profile.

Revision ID: 7d1c5a90e3b4
Revises: c41e8a5d2f70
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7d1c5a90e3b4"
down_revision: str | None = "c41e8a5d2f70"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "person",
        sa.Column(
            "app_geopend_op",
            sa.Date(),
            nullable=True,
            comment="Last day the person opened the app installed on their phone",
        ),
    )
    op.add_column(
        "person",
        sa.Column(
            "profiel_bevestigd_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="When the person confirmed their functie and leidinggevende",
        ),
    )


def downgrade() -> None:
    op.drop_column("person", "profiel_bevestigd_at")
    op.drop_column("person", "app_geopend_op")
