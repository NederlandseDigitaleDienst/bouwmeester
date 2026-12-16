"""Orgplaat: versies

Revision ID: d4a8f1c3e7b2
Revises: c7d2e9a41b06
Create Date: 2026-12-09 15:00:00.000000

Every save of an org plate keeps the state it saved, so a change can be
looked up and undone after nldd-org (where git kept this) is gone. History
from nldd-org arrives through the import with source ``nldd-org``.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d4a8f1c3e7b2"
down_revision: str | None = "c7d2e9a41b06"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "org_plaat_versie",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("plaat_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "inhoud",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            comment="nav, titel, bijschrift, bijschrift_abd, viewbox_hoogte, layout",
        ),
        sa.Column("layout_sha256", sa.String(), nullable=False),
        sa.Column("notitie", sa.Text(), nullable=True),
        sa.Column(
            "bron",
            sa.String(),
            server_default=sa.text("'bouwmeester'"),
            nullable=False,
            comment="bouwmeester|nldd-org",
        ),
        sa.Column("gemaakt_door_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "gemaakt_op",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["plaat_id"], ["org_plaat.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["gemaakt_door_id"], ["person.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_org_plaat_versie_plaat_id"), "org_plaat_versie", ["plaat_id"]
    )
    op.create_index(
        op.f("ix_org_plaat_versie_gemaakt_door_id"),
        "org_plaat_versie",
        ["gemaakt_door_id"],
    )
    # Plates that already exist start their history with what they are now.
    op.execute(
        """
        INSERT INTO org_plaat_versie (plaat_id, inhoud, layout_sha256, gemaakt_op)
        SELECT id,
               jsonb_build_object(
                   'nav', nav, 'titel', titel, 'bijschrift', bijschrift,
                   'bijschrift_abd', bijschrift_abd,
                   'viewbox_hoogte', viewbox_hoogte, 'layout', layout),
               layout_sha256,
               coalesce(updated_at, created_at, now())
        FROM org_plaat
        """
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_org_plaat_versie_gemaakt_door_id"), table_name="org_plaat_versie"
    )
    op.drop_index(op.f("ix_org_plaat_versie_plaat_id"), table_name="org_plaat_versie")
    op.drop_table("org_plaat_versie")
