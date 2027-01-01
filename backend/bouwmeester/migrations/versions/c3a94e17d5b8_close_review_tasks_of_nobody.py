"""close the review tasks of Kamerstukken that are on nobody's name

Until January 2027 the import made a task for every stuk. Nobody picked them
up: more than a thousand lay open without an eenheid or a name. They are
cancelled here, not deleted. The stukken stay as they are and can be picked up.

Only what the import made and nobody touched: open, no name, no eenheid, no
comment, file or subtask, at a stuk that is not judged yet.

All of them get the same `updated_at`, which one line in the activity log keeps.
That is how `downgrade()` finds them, except what someone changed since.

Revision ID: c3a94e17d5b8
Revises: f1c6b82d4e07
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "c3a94e17d5b8"
down_revision = "f1c6b82d4e07"
branch_labels = None
depends_on = None

EVENT = "parlementair.review_tasks_closed"


def upgrade() -> None:
    conn = op.get_bind()
    closed = conn.execute(
        sa.text(
            """
            UPDATE task t SET status = 'cancelled', updated_at = now()
            FROM parlementair_item i
            WHERE i.id = t.parlementair_item_id
              AND i.status = 'imported'
              AND t.status = 'open'
              AND t.title LIKE 'Beoordeel %'
              AND t.assignee_id IS NULL
              AND t.organisatie_eenheid_id IS NULL
              AND t.parent_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM task s WHERE s.parent_id = t.id)
              AND NOT EXISTS (SELECT 1 FROM task_comment c WHERE c.task_id = t.id)
              AND NOT EXISTS (SELECT 1 FROM task_attachment a WHERE a.task_id = t.id)
            """
        )
    ).rowcount
    if closed:
        conn.execute(
            sa.text(
                """
                INSERT INTO activity (event_type, details)
                VALUES (
                  CAST(:event AS varchar),
                  json_build_object('count', CAST(:count AS int), 'at', now()::text)
                )
                """
            ),
            {"event": EVENT, "count": closed},
        )


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text(
            """
            UPDATE task t SET status = 'open', updated_at = NULL
            FROM activity a
            WHERE a.event_type = :event
              AND t.updated_at = CAST(a.details->>'at' AS timestamptz)
              AND t.status = 'cancelled'
              AND t.parlementair_item_id IS NOT NULL
            """
        ),
        {"event": EVENT},
    )
    conn.execute(
        sa.text("DELETE FROM activity WHERE event_type = :event"), {"event": EVENT}
    )
