"""Voorstellen ook over werkgever, naam, e-mailadres en bestaande plaatsing

The organisation agent may also read the orgplaten, to compare them with the
organisation.

Revision ID: e5a9c3d71f24
Revises: e4b7d20c96fa
Create Date: 2027-01-01 17:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "e5a9c3d71f24"
down_revision: str | None = "e4b7d20c96fa"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "organisatie_voorstel"
_CHECK = "ck_organisatie_voorstel_soort"
_OLD = "'plaatsing', 'einde_plaatsing', 'functie', 'leidinggevende'"
_NEW = (
    "'plaatsing', 'plaatsing_wijzigen', 'einde_plaatsing', "
    "'plaatsing_verwijderen', 'functie', 'naam', 'leidinggevende', "
    "'leidinggevende_weg', 'email_toevoegen', 'email_verwijderen'"
)
_COLUMNS = (
    "werkgever_eenheid_id",
    "functietitel",
    "eind_datum",
    "wijzigingen",
    "naam",
    "email",
)


def upgrade() -> None:
    op.add_column(
        _TABLE,
        sa.Column(
            "werkgever_eenheid_id",
            sa.UUID(),
            sa.ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"),
        ),
    )
    op.create_index(
        f"ix_{_TABLE}_werkgever_eenheid_id", _TABLE, ["werkgever_eenheid_id"]
    )
    op.add_column(_TABLE, sa.Column("functietitel", sa.String()))
    op.add_column(_TABLE, sa.Column("eind_datum", sa.Date()))
    op.add_column(_TABLE, sa.Column("wijzigingen", JSONB()))
    op.add_column(_TABLE, sa.Column("naam", sa.String()))
    op.add_column(_TABLE, sa.Column("email", sa.String()))
    op.alter_column(
        _TABLE,
        "dienstverband",
        comment="in_dienst|op_opdracht|gedetacheerd|ingehuurd|extern",
        existing_comment="in_dienst|ingehuurd|extern",
        existing_type=sa.String(),
    )
    op.drop_constraint(_CHECK, _TABLE, type_="check")
    op.create_check_constraint(_CHECK, _TABLE, f"soort IN ({_NEW})")
    op.execute(
        "INSERT INTO role_permission (role_id, permission_id) "
        "VALUES ('organisatie_agent', 'orgplaat:read')"
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM role_permission WHERE role_id = 'organisatie_agent' "
        "AND permission_id = 'orgplaat:read'"
    )
    op.execute(f"DELETE FROM {_TABLE} WHERE soort NOT IN ({_OLD})")
    op.drop_constraint(_CHECK, _TABLE, type_="check")
    op.create_check_constraint(_CHECK, _TABLE, f"soort IN ({_OLD})")
    op.alter_column(
        _TABLE,
        "dienstverband",
        comment="in_dienst|ingehuurd|extern",
        existing_comment="in_dienst|op_opdracht|gedetacheerd|ingehuurd|extern",
        existing_type=sa.String(),
    )
    for column in _COLUMNS:
        op.drop_column(_TABLE, column)
