"""Add the Mattermost direct message to chat_conversation

A conversation with the assistant can also be held in a direct message with
the bot. The two columns say in which one, and up to which message it was
answered, so that a restart does not answer a question twice.

Revision ID: a7d2c94e1f36
Revises: b8f3a6d17c25
Create Date: 2026-12-31

"""

import sqlalchemy as sa
from alembic import op

revision: str = "a7d2c94e1f36"
down_revision: str | None = "b8f3a6d17c25"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "chat_conversation",
        sa.Column(
            "mattermost_channel_id",
            sa.String(26),
            nullable=True,
            comment="Direct message with the bot; empty for a chat in the app",
        ),
    )
    op.add_column(
        "chat_conversation",
        sa.Column(
            "mattermost_seen_at",
            sa.BigInteger(),
            nullable=True,
            comment="create_at (ms) of the last message that was picked up",
        ),
    )
    op.create_index(
        "ix_chat_conversation_mattermost_channel_id",
        "chat_conversation",
        ["mattermost_channel_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_chat_conversation_mattermost_channel_id", table_name="chat_conversation"
    )
    op.drop_column("chat_conversation", "mattermost_seen_at")
    op.drop_column("chat_conversation", "mattermost_channel_id")
