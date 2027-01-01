"""StandupVoorstel - updates for leads, taken from one stand-up message."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import JSON, UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base


class StandupVoorstel(Base):
    """What the writer of a stand-up message is asked to confirm.

    Stays for a week, also when every line is answered, so that a stand-up that
    is edited afterwards does not ask the same again.
    """

    __tablename__ = "standup_voorstel"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    person_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    mm_post_id: Mapped[str] = mapped_column(
        String(26),
        nullable=False,
        unique=True,
        comment="Direct message with the proposal, where the reactions go",
    )
    source_post_id: Mapped[str] = mapped_column(String(26), nullable=False, index=True)
    source_channel_id: Mapped[str] = mapped_column(String(26), nullable=False)
    regels: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=False,
        comment=(
            "Per lead: lead_id, titel, tekst, next_action, next_action_date, was"
            " (next action when the proposal was made), uitkomst once handled"
        ),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
