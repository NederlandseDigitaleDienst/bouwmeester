"""Index the foreign keys of mattermost_post_link and suggested_lead

Deleting a person, lead or activity looks up every row that points at it. These
two tables grow with every message the bot reads, and had to be read in full.

Revision ID: 3d8f1a6c40e7
Revises: 9505f8de5820
Create Date: 2026-12-31

"""

from alembic import op

revision: str = "3d8f1a6c40e7"
down_revision: str | None = "9505f8de5820"
branch_labels: str | None = None
depends_on: str | None = None

_COLUMNS = [
    ("mattermost_post_link", "lead_activity_id"),
    ("mattermost_post_link", "suggested_lead_id"),
    ("mattermost_post_link", "person_id"),
    ("suggested_lead", "match_existing_lead_id"),
    ("suggested_lead", "approved_lead_id"),
    ("suggested_lead", "reviewed_by_id"),
]


def upgrade() -> None:
    for table, column in _COLUMNS:
        op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade() -> None:
    for table, column in reversed(_COLUMNS):
        op.drop_index(f"ix_{table}_{column}", table_name=table)
