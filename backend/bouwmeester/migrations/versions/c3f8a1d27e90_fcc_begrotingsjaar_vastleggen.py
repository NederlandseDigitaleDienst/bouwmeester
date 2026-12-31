"""begrotingsjaar van FCC vastleggen

De bedragen in FCC gaan over 2026. Zonder deze regel zou een deploy na
1 januari ze voor 2027 aanzien. Een omgeving zonder FCC-opdrachten legt het
jaar zelf vast bij de eerste import.

Revision ID: c3f8a1d27e90
Revises: 7e2c91d4ab36
Create Date: 2026-12-31

"""

from alembic import op

revision: str = "c3f8a1d27e90"
down_revision: str | None = "7e2c91d4ab36"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.execute(
        """
        INSERT INTO app_config (key, value, description, is_secret)
        SELECT 'FCC_BEGROTINGSJAAR', '2026',
               'Begrotingsjaar van de bedragen in FCC', false
        WHERE EXISTS (SELECT 1 FROM opdracht WHERE fcc_id IS NOT NULL)
        ON CONFLICT (key) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute("DELETE FROM app_config WHERE key = 'FCC_BEGROTINGSJAAR'")
