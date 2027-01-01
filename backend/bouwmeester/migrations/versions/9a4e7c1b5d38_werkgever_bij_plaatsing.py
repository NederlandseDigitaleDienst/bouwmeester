"""Bij wie iemand in dienst is, op de plaatsing

Revision ID: 9a4e7c1b5d38
Revises: b6d2f4a81c39
Create Date: 2027-01-01 16:00:00.000000

Someone can work in one eenheid and be employed by another organisation. Only
adds an empty column; existing placements keep their meaning.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "9a4e7c1b5d38"
down_revision: str | None = "b6d2f4a81c39"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("person_organisatie_eenheid", "org_placement_request")
_OLD_COMMENT = "in_dienst|ingehuurd|extern"
_NEW_COMMENT = "in_dienst|op_opdracht|gedetacheerd|ingehuurd|extern"


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column(
                "werkgever_eenheid_id", postgresql.UUID(as_uuid=True), nullable=True
            ),
        )
        op.create_foreign_key(
            f"fk_{table}_werkgever",
            table,
            "organisatie_eenheid",
            ["werkgever_eenheid_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(
            f"ix_{table}_werkgever_eenheid_id", table, ["werkgever_eenheid_id"]
        )
        op.alter_column(
            table,
            "dienstverband",
            comment=_NEW_COMMENT,
            existing_comment=_OLD_COMMENT,
            existing_type=sa.String(),
            existing_nullable=False,
        )


def downgrade() -> None:
    for table in _TABLES:
        # What the older code does not know becomes what it used to be called.
        op.execute(
            sa.text(
                f"UPDATE {table} SET dienstverband = 'extern' "  # noqa: S608
                "WHERE dienstverband IN ('op_opdracht', 'gedetacheerd')"
            )
        )
        op.alter_column(
            table,
            "dienstverband",
            comment=_OLD_COMMENT,
            existing_comment=_NEW_COMMENT,
            existing_type=sa.String(),
            existing_nullable=False,
        )
        op.drop_index(f"ix_{table}_werkgever_eenheid_id", table_name=table)
        op.drop_constraint(f"fk_{table}_werkgever", table, type_="foreignkey")
        op.drop_column(table, "werkgever_eenheid_id")
