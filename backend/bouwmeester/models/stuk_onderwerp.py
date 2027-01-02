"""StukOnderwerp - a subject of Beleid a Kamerstuk is about, with the sentence."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Text, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base


class StukOnderwerp(Base):
    """One subject the model chose for a stuk.

    A row without a subject says that the model looked and found none, so that
    the stuk is not asked about again. This is a trial: nothing that comes in,
    is shown to a team or goes to Mattermost depends on it.
    """

    __tablename__ = "stuk_onderwerp"
    __table_args__ = (
        UniqueConstraint(
            "parlementair_item_id",
            "node_id",
            name="uq_stuk_onderwerp",
            postgresql_nulls_not_distinct=True,
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    parlementair_item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("parlementair_item.id", ondelete="CASCADE"),
        nullable=False,
    )
    node_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("corpus_node.id", ondelete="CASCADE"),
        index=True,
    )
    zin: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
