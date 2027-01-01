"""Add stand-up channels and the proposals that come out of them

Revision ID: b7e2d94f1c05
Revises: 3d8f1a6c40e7
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7e2d94f1c05"
down_revision: str | None = "3d8f1a6c40e7"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "mattermost_channel_link",
        sa.Column(
            "standup_enabled",
            sa.Boolean(),
            server_default="false",
            nullable=False,
            comment=(
                "Volg dit kanaal als stand-up: wie er een bericht schrijft, krijgt"
                " in een privébericht updates voor leads voorgesteld. Alleen bij"
                " een initiatief."
            ),
        ),
    )
    op.create_table(
        "standup_voorstel",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("person_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "mm_post_id",
            sa.String(26),
            nullable=False,
            comment="Direct message with the proposal, where the reactions go",
        ),
        sa.Column("source_post_id", sa.String(26), nullable=False),
        sa.Column("source_channel_id", sa.String(26), nullable=False),
        sa.Column(
            "regels",
            postgresql.JSON(),
            nullable=False,
            comment=(
                "Per lead: lead_id, titel, tekst, next_action, next_action_date, was"
                " (next action when the proposal was made), uitkomst once handled"
            ),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["person_id"], ["person.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("mm_post_id"),
    )
    op.create_index("ix_standup_voorstel_person_id", "standup_voorstel", ["person_id"])
    op.create_index(
        "ix_standup_voorstel_source_post_id", "standup_voorstel", ["source_post_id"]
    )


def downgrade() -> None:
    op.drop_table("standup_voorstel")
    op.drop_column("mattermost_channel_link", "standup_enabled")
