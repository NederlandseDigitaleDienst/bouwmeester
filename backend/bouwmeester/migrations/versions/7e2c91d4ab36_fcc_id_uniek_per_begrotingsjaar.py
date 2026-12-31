"""fcc_id uniek per begrotingsjaar

Een FCC-project krijgt per begrotingsjaar een eigen opdracht. Bestaande rijen
veranderen niet: fcc_id was al uniek, dus het paar is dat ook.

Terugdraaien kan alleen zolang geen project al twee jaren heeft.

Revision ID: 7e2c91d4ab36
Revises: 52b42e355438
Create Date: 2026-12-31

"""

from alembic import op

revision: str = "7e2c91d4ab36"
down_revision: str | None = "52b42e355438"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_opdracht_fcc_id_begrotingsjaar", "opdracht", ["fcc_id", "begrotingsjaar"]
    )
    op.drop_index("ix_opdracht_fcc_id", table_name="opdracht")
    op.create_index("ix_opdracht_fcc_id", "opdracht", ["fcc_id"])


def downgrade() -> None:
    op.drop_index("ix_opdracht_fcc_id", table_name="opdracht")
    op.create_index("ix_opdracht_fcc_id", "opdracht", ["fcc_id"], unique=True)
    op.drop_constraint("uq_opdracht_fcc_id_begrotingsjaar", "opdracht")
