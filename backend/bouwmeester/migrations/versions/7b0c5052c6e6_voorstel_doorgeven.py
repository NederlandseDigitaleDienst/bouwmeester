"""Een voorstel doorgeven aan wie de eenheid leidt

Revision ID: 7b0c5052c6e6
Revises: e2b7d4096a1f
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7b0c5052c6e6"
down_revision: str | None = "e2b7d4096a1f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "organisatie_voorstel"
_COLUMN = "doorgegeven_aan_id"
_INDEX = f"ix_{_TABLE}_{_COLUMN}"


def upgrade() -> None:
    op.add_column(
        _TABLE,
        sa.Column(
            _COLUMN,
            sa.UUID(),
            sa.ForeignKey(
                "person.id", name=f"fk_{_TABLE}_{_COLUMN}", ondelete="SET NULL"
            ),
        ),
    )
    op.create_index(_INDEX, _TABLE, [_COLUMN])


def downgrade() -> None:
    op.drop_index(_INDEX, table_name=_TABLE)
    op.drop_column(_TABLE, _COLUMN)
