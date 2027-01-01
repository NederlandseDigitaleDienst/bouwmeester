"""What the bot answered in a thread, and how to take back what it did there."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import JSON, UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base


class MattermostAntwoord(Base):
    """One post of the bot in a channel, written for the person who asked.

    The conversation itself is not kept: that is the thread in Mattermost. This
    row tells that the bot takes part in the thread, so that the next message
    needs no mention, and holds what undoes the changes named in the post.
    """

    __tablename__ = "mattermost_antwoord"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    channel_id: Mapped[str] = mapped_column(String(26), nullable=False)
    root_id: Mapped[str] = mapped_column(String(26), nullable=False, index=True)
    post_id: Mapped[str] = mapped_column(
        String(26), nullable=False, unique=True, index=True
    )
    initiatief_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("initiatief.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    person_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="Who asked; only this person can undo it",
    )
    lead_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("lead.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="The lead this answer made or changed",
    )
    terugdraaien: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=False,
        server_default=text("'[]'"),
        comment="Changes of this answer that can be undone, oldest first",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
