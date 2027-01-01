"""Voorstellen van een agent voor de organisatie

Revision ID: b6d2f4a81c39
Revises: e2b7c94f1a68
Create Date: 2027-01-01 15:40:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b6d2f4a81c39"
down_revision: str | None = "e2b7c94f1a68"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "organisatie_voorstel"


def _ref(name: str, target: str, ondelete: str, nullable: bool = True) -> sa.Column:
    return sa.Column(
        name,
        sa.UUID(),
        sa.ForeignKey(f"{target}.id", ondelete=ondelete),
        nullable=nullable,
    )


def upgrade() -> None:
    op.create_table(
        _TABLE,
        sa.Column(
            "id",
            sa.UUID(),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("soort", sa.String(), nullable=False),
        _ref("person_id", "person", "CASCADE", nullable=False),
        _ref("eenheid_id", "organisatie_eenheid", "CASCADE"),
        _ref("plaatsing_id", "person_organisatie_eenheid", "CASCADE"),
        sa.Column("dienstverband", sa.String(), comment="in_dienst|ingehuurd|extern"),
        sa.Column("functie", sa.String()),
        sa.Column(
            "datum",
            sa.Date(),
            comment="Eerste dag, of de laatste bij einde_plaatsing",
        ),
        sa.Column("was", sa.String()),
        sa.Column("toelichting", sa.String(), nullable=False),
        sa.Column("bron_url", sa.String()),
        sa.Column(
            "status", sa.String(), nullable=False, server_default=sa.text("'open'")
        ),
        _ref("ingediend_door_id", "person", "SET NULL"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        _ref("besloten_door_id", "person", "SET NULL"),
        sa.Column("besloten_op", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "soort IN ('plaatsing', 'einde_plaatsing', 'functie', 'leidinggevende')",
            name="ck_organisatie_voorstel_soort",
        ),
        sa.CheckConstraint(
            "status IN ('open', 'goedgekeurd', 'afgewezen')",
            name="ck_organisatie_voorstel_status",
        ),
    )
    for column in (
        "person_id",
        "eenheid_id",
        "plaatsing_id",
        "status",
        "ingediend_door_id",
        "besloten_door_id",
    ):
        op.create_index(f"ix_{_TABLE}_{column}", _TABLE, [column])


def downgrade() -> None:
    op.drop_table(_TABLE)
