"""The role of who leads an eenheid is called Leidinggevende, as on every screen.

Only the name people read. The key `unit_manager` and its rights stay.

Revision ID: e2b7d4096a1f
Revises: c3a94e17d5b8
"""

from collections.abc import Sequence

from alembic import op

revision: str = "e2b7d4096a1f"
down_revision: str | None = "c3a94e17d5b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _rename(old: str, new: str) -> None:
    # A name someone changed in the meantime stays.
    op.execute(
        f"UPDATE role SET naam = '{new}' WHERE id = 'unit_manager' AND naam = '{old}'"
    )


def upgrade() -> None:
    _rename("Eenheidmanager", "Leidinggevende")


def downgrade() -> None:
    _rename("Leidinggevende", "Eenheidmanager")
