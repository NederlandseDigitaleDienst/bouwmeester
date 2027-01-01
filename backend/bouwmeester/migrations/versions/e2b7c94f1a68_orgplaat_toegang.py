"""eenheden die de orgplaten mogen bekijken

Revision ID: e2b7c94f1a68
Revises: 3f8b1d6e9a27
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e2b7c94f1a68"
down_revision: str | None = "3f8b1d6e9a27"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "org_plaat_toegang",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            primary_key=True,
        ),
        sa.Column(
            "organisatie_eenheid_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_org_plaat_toegang_organisatie_eenheid_id",
        "org_plaat_toegang",
        ["organisatie_eenheid_id"],
    )


def downgrade() -> None:
    op.drop_table("org_plaat_toegang")
