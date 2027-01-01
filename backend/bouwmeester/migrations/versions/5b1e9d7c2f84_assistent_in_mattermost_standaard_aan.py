"""assistent in Mattermost standaard aan

Het beheerscherm zet ontbrekende instellingen zelf in de database, dus daar
staat nu "false" zonder dat iemand dat koos. Wie een waarde opslaat, komt in
``updated_by``; die keuze blijft staan.

Revision ID: 5b1e9d7c2f84
Revises: 3d8f1a6c40e7
Create Date: 2027-01-01

"""

from alembic import op

revision: str = "5b1e9d7c2f84"
down_revision: str | None = "3d8f1a6c40e7"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    # Without a row the assistant is on; the settings page makes a new one.
    op.execute(
        """
        DELETE FROM app_config
        WHERE key = 'MATTERMOST_ASSISTENT_ENABLED' AND updated_by IS NULL
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DELETE FROM app_config
        WHERE key = 'MATTERMOST_ASSISTENT_ENABLED' AND updated_by IS NULL
        """
    )
