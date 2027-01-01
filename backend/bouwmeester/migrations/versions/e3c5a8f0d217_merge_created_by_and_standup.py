"""Merge the created_by and stand-up branches

Two migrations were merged to main with the same parent. An empty merge works
whichever of the two a database already has.

Revision ID: e3c5a8f0d217
Revises: 7a41c9e2b5d8, b7e2d94f1c05
Create Date: 2027-01-01

"""

revision: str = "e3c5a8f0d217"
down_revision: tuple[str, str] = ("7a41c9e2b5d8", "b7e2d94f1c05")
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
