"""Keep who made a node or opdracht

The maker may delete what belongs to no eenheid. Existing rows get their maker
from the activity log; where the log does not know, the column stays empty.

Revision ID: 7a41c9e2b5d8
Revises: 3d8f1a6c40e7
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "7a41c9e2b5d8"
down_revision: str | None = "3d8f1a6c40e7"
branch_labels: str | None = None
depends_on: str | None = None

_TABLES = ("corpus_node", "opdracht")

BACKFILL = (
    """
    UPDATE corpus_node n SET created_by_id = a.actor_id
    FROM (
        SELECT DISTINCT ON (node_id) node_id, actor_id
        FROM activity
        WHERE event_type = 'node.created'
          AND node_id IS NOT NULL AND actor_id IS NOT NULL
        ORDER BY node_id, created_at
    ) a
    WHERE a.node_id = n.id
    """,
    """
    UPDATE opdracht o SET created_by_id = a.actor_id
    FROM (
        SELECT DISTINCT ON (details->>'opdracht_id')
               details->>'opdracht_id' AS opdracht_id, actor_id
        FROM activity
        WHERE event_type = 'opdracht.created'
          AND details->>'opdracht_id' IS NOT NULL AND actor_id IS NOT NULL
        ORDER BY details->>'opdracht_id', created_at
    ) a
    WHERE a.opdracht_id = o.id::text
    """,
)


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column("created_by_id", postgresql.UUID(as_uuid=True), nullable=True),
        )
        op.create_foreign_key(
            f"fk_{table}_created_by_id",
            table,
            "person",
            ["created_by_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(f"ix_{table}_created_by_id", table, ["created_by_id"])
    for statement in BACKFILL:
        op.execute(statement)


def downgrade() -> None:
    for table in reversed(_TABLES):
        op.drop_index(f"ix_{table}_created_by_id", table_name=table)
        op.drop_constraint(f"fk_{table}_created_by_id", table, type_="foreignkey")
        op.drop_column(table, "created_by_id")
