"""toegangsverzoek van iemand die al een profiel heeft

Revision ID: c8e1a5d93b47
Revises: b6d2f4a81c39
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c8e1a5d93b47"
down_revision: str | None = "b6d2f4a81c39"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column("access_request", sa.Column("oude_email", sa.String()))
    op.add_column("access_request", sa.Column("oidc_subject", sa.String()))
    op.add_column(
        "access_request",
        sa.Column(
            "gekoppeld_person_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("person.id", ondelete="SET NULL"),
        ),
    )


def downgrade() -> None:
    op.drop_column("access_request", "gekoppeld_person_id")
    op.drop_column("access_request", "oidc_subject")
    op.drop_column("access_request", "oude_email")
