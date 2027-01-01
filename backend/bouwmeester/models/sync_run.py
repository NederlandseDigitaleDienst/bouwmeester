"""One row per run of a sync with an outside source.

``tooi_sync_log`` says what a run changed.  This table says that it ran, how
much it read and how it ended, also when nothing changed.  The worker reads
it to decide what is due, Beheer > Sync-status shows it.
"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base

REQUESTED = "requested"
RUNNING = "running"
OK = "ok"
HELD = "held"
FAILED = "failed"
ABORTED = "aborted"

OPEN_STATUSES = (REQUESTED, RUNNING)
BAD_STATUSES = (HELD, FAILED)


class SyncRun(Base):
    __tablename__ = "sync_run"
    __table_args__ = (
        Index("ix_sync_run_bron_created_at", "bron", "created_at"),
        # One waiting or running run per source, whoever asks for it.
        Index(
            "uq_sync_run_open",
            "bron",
            unique=True,
            postgresql_where=text("status IN ('requested', 'running')"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    bron: Mapped[str] = mapped_column(nullable=False, comment="SyncSource.bron")
    status: Mapped[str] = mapped_column(
        nullable=False,
        comment="requested | running | ok | held | failed | aborted",
    )
    forced: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        server_default=text("false"),
        comment="Someone looked at a held result and wants it processed",
    )
    requested_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="Empty for a run of the schedule",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    size: Mapped[int | None] = mapped_column(
        Integer, nullable=True, comment="How many records the source gave"
    )
    added: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("0")
    )
    changed: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("0")
    )
    ended: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=text("0")
    )
    warnings: Mapped[list[str]] = mapped_column(
        JSONB,
        nullable=False,
        server_default=text("'[]'::jsonb"),
        comment="Something to look at, though the run went through",
    )
    notes: Mapped[list[str]] = mapped_column(
        JSONB,
        nullable=False,
        server_default=text("'[]'::jsonb"),
        comment="Good to know, nothing to do",
    )
    message: Mapped[str | None] = mapped_column(
        nullable=True, comment="Why the run was held or failed"
    )
