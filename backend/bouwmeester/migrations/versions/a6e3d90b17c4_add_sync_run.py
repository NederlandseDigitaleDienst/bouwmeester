"""Add sync_run, and name the log of the historical cabinets apart

Revision ID: a6e3d90b17c4
Revises: b7e2d94f1c05, 7a41c9e2b5d8
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a6e3d90b17c4"
down_revision: str | None = ("b7e2d94f1c05", "7a41c9e2b5d8")
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "sync_run",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            primary_key=True,
        ),
        sa.Column("bron", sa.String(), nullable=False, comment="SyncSource.bron"),
        sa.Column(
            "status",
            sa.String(),
            nullable=False,
            comment="requested | running | ok | held | failed | aborted",
        ),
        sa.Column(
            "forced",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
            comment="Someone looked at a held result and wants it processed",
        ),
        sa.Column(
            "requested_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("person.id", ondelete="SET NULL"),
            nullable=True,
            comment="Empty for a run of the schedule",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "size",
            sa.Integer(),
            nullable=True,
            comment="How many records the source gave",
        ),
        sa.Column("added", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("changed", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("ended", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "warnings",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
            comment="Something to look at, though the run went through",
        ),
        sa.Column(
            "notes",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
            comment="Good to know, nothing to do",
        ),
        sa.Column(
            "message",
            sa.String(),
            nullable=True,
            comment="Why the run was held or failed",
        ),
    )
    op.create_index("ix_sync_run_bron_created_at", "sync_run", ["bron", "created_at"])
    op.create_index("ix_sync_run_requested_by_id", "sync_run", ["requested_by_id"])
    op.create_index(
        "uq_sync_run_open",
        "sync_run",
        ["bron"],
        unique=True,
        postgresql_where=sa.text("status IN ('requested', 'running')"),
    )
    op.alter_column("tooi_sync_log", "bron", comment="SyncSource.bron")
    # Both used to write "kabinet", so the one-off import looked like a run of
    # the daily sync.  Only the import wrote which cabinet it was.
    op.execute(
        "UPDATE tooi_sync_log SET bron = 'historische_kabinetten' "
        "WHERE bron = 'kabinet' AND after ? 'kabinet'"
    )
    # The CSV of the ministries made way for the register it was taken from.
    op.execute(
        "UPDATE tooi_sync_log SET bron = 'overheidsregister' "
        "WHERE bron = 'ministeries_csv'"
    )
    # Names of appointments were cut at the word "directeur", so the front of a
    # "procesdirecteur" ended up as the last word of the name.
    op.execute(
        r"""
        WITH cut AS (
            SELECT id, substring(naam from ' ([a-z]+)$') AS rest
            FROM person WHERE bron = 'abd_scrape' AND naam ~ ' [a-z]+$'
        ), retitled AS (
            UPDATE person_organisatie_eenheid AS p
            SET functietitel = cut.rest
                || CASE WHEN cut.rest IN ('algemeen', 'waarnemend', 'interim',
                                          'tijdelijk', 'nieuwe', 'beoogd')
                        THEN ' ' ELSE '' END
                || p.functietitel
            FROM cut WHERE p.person_id = cut.id AND p.bron = 'abd_scrape'
        )
        UPDATE person SET naam = regexp_replace(naam, ' [a-z]+$', '')
        FROM cut WHERE person.id = cut.id
        """
    )


def downgrade() -> None:
    op.execute(
        "UPDATE tooi_sync_log SET bron = 'ministeries_csv' "
        "WHERE bron = 'overheidsregister'"
    )
    op.execute(
        "UPDATE tooi_sync_log SET bron = 'kabinet' "
        "WHERE bron = 'historische_kabinetten'"
    )
    op.drop_table("sync_run")
