"""naam en plek van een eenheid staan nog maar op één plek

De eenheid zelf zegt wat nu geldt, de twee geschiedenistabellen alleen wat
voorbij is. De rij die herhaalde wat nu geldt, gaat weg. Zei die iets anders dan
de eenheid (een sync wijzigde alleen de eenheid), dan blijft hij staan als
vroegere naam of plek.

Revision ID: e4b7d20c96fa
Revises: c8e1a5d93b47
Create Date: 2027-01-01

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e4b7d20c96fa"
down_revision: str | None = "c8e1a5d93b47"
branch_labels: str | None = None
depends_on: str | None = None

# (table, column of the value, the same column on the eenheid, index)
_TABLES = (
    ("organisatie_eenheid_naam", "naam", "ix_org_naam_active"),
    ("organisatie_eenheid_parent", "parent_id", "ix_org_parent_active"),
)


def upgrade() -> None:
    op.add_column(
        "organisatie_eenheid",
        sa.Column(
            "by_hand",
            postgresql.ARRAY(sa.String()),
            nullable=False,
            server_default=sa.text("'{}'"),
            comment="Fields someone changed by hand on a TOOI row; the sync skips them",
        ),
    )
    op.alter_column("organisatie_eenheid_parent", "parent_id", nullable=True)

    # What was changed by hand on a TOOI row and still stands. Only the app closed
    # one period and began the next on the same day; a sync wrote no history.
    for table, col, _ in _TABLES:
        op.execute(f"""
            UPDATE organisatie_eenheid e SET by_hand = array_append(by_hand, '{col}')
            WHERE e.tooi_uri IS NOT NULL AND EXISTS (
                SELECT 1 FROM {table} nu JOIN {table} eerder
                  ON eerder.eenheid_id = nu.eenheid_id
                 AND eerder.geldig_tot = nu.geldig_van
                 AND eerder.{col} IS DISTINCT FROM nu.{col}
                WHERE nu.eenheid_id = e.id AND nu.geldig_tot IS NULL
                  AND nu.{col} = e.{col}
            )
        """)
    # Ended after it came in, and not by the sync, which always logs that.
    op.execute("""
        UPDATE organisatie_eenheid e SET by_hand = array_append(by_hand, 'geldig_tot')
        WHERE e.tooi_uri IS NOT NULL AND e.geldig_tot >= e.created_at::date
          AND NOT EXISTS (
            SELECT 1 FROM tooi_sync_log l
            WHERE l.organisatie_eenheid_id = e.id AND l.action = 'soft_delete'
          )
    """)

    # The name has been known since the first of these dates.
    op.execute("""
        UPDATE organisatie_eenheid e SET geldig_van = n.sinds
        FROM (
            SELECT eenheid_id, min(geldig_van) AS sinds
            FROM organisatie_eenheid_naam GROUP BY eenheid_id
        ) n
        WHERE n.eenheid_id = e.id AND n.sinds < e.geldig_van
    """)
    # Before its first place, and between two, it hung under nothing.
    op.execute("""
        INSERT INTO organisatie_eenheid_parent
            (eenheid_id, parent_id, geldig_van, geldig_tot)
        SELECT eenheid_id, NULL, vorige_tot, geldig_van
        FROM (
            SELECT h.eenheid_id, h.geldig_van, lag(h.geldig_tot, 1, e.geldig_van) OVER (
                PARTITION BY h.eenheid_id ORDER BY h.geldig_van, h.created_at
            ) AS vorige_tot
            FROM organisatie_eenheid_parent h
            JOIN organisatie_eenheid e ON e.id = h.eenheid_id
        ) p
        WHERE vorige_tot < geldig_van
    """)

    for table, col, index in _TABLES:
        # The latest row, when it says what the eenheid says: that is the present,
        # also when it was closed because the eenheid itself ended.
        op.execute(f"""
            DELETE FROM {table} h USING organisatie_eenheid e
            WHERE e.id = h.eenheid_id AND h.{col} = e.{col}
              AND (h.geldig_tot IS NULL OR h.geldig_tot = e.geldig_tot)
              AND NOT EXISTS (
                SELECT 1 FROM {table} later
                WHERE later.eenheid_id = h.eenheid_id AND later.id <> h.id
                  AND (later.geldig_van, later.created_at)
                    > (h.geldig_van, h.created_at)
              )
        """)
        # Still open, but the eenheid says something else: over since the sync
        # that changed it, as far as the log knows.
        op.execute(f"""
            UPDATE {table} h SET geldig_tot = greatest(h.geldig_van, coalesce(
                (SELECT max(l.created_at)::date FROM tooi_sync_log l
                 WHERE l.organisatie_eenheid_id = h.eenheid_id
                   AND l.action IN ('rename', 'move')),
                CURRENT_DATE
            ))
            WHERE h.geldig_tot IS NULL
        """)
        op.drop_index(index, table_name=table)
        op.alter_column(table, "geldig_tot", nullable=False)


def downgrade() -> None:
    op.execute("DELETE FROM organisatie_eenheid_parent WHERE parent_id IS NULL")
    op.alter_column("organisatie_eenheid_parent", "parent_id", nullable=False)
    for table, col, index in _TABLES:
        op.alter_column(table, "geldig_tot", nullable=True)
        op.execute(f"""
            INSERT INTO {table} (eenheid_id, {col}, geldig_van, geldig_tot)
            SELECT e.id, e.{col}, coalesce(
                (SELECT max(h.geldig_tot) FROM {table} h WHERE h.eenheid_id = e.id),
                e.geldig_van
            ), e.geldig_tot
            FROM organisatie_eenheid e WHERE e.{col} IS NOT NULL
        """)
        op.create_index(
            index,
            table,
            ["eenheid_id"],
            unique=True,
            postgresql_where=sa.text("geldig_tot IS NULL"),
        )
    op.drop_column("organisatie_eenheid", "by_hand")
