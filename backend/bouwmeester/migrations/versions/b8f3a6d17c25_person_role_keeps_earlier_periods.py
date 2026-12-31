"""person_role keeps earlier periods

Someone who gets a role back gets a new row, so the period before it stays
known. One open row per person, role and eenheid is still the limit.

No row changes. The old constraint already allowed one row per person, role
and eenheid, so the new index always fits.

Going back works as long as nobody has the same role on an eenheid twice.

Revision ID: b8f3a6d17c25
Revises: c3f8a1d27e90
Create Date: 2026-12-31

"""

import sqlalchemy as sa
from alembic import op

revision: str = "b8f3a6d17c25"
down_revision: str | None = "c3f8a1d27e90"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.drop_constraint("uq_person_role", "person_role", type_="unique")
    op.create_index(
        "uq_person_role_open",
        "person_role",
        ["person_id", "role_id", "organisatie_eenheid_id"],
        unique=True,
        postgresql_where=sa.text("eind_datum IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_person_role_open", table_name="person_role")
    op.create_unique_constraint(
        "uq_person_role",
        "person_role",
        ["person_id", "role_id", "organisatie_eenheid_id"],
    )
