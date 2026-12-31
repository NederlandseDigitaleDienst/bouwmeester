"""A key with which a program of someone's own reads what that person sees."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base


class PersonalApiKey(Base):
    __tablename__ = "personal_api_key"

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
    naam: Mapped[str] = mapped_column(
        String(100), nullable=False, comment="What the key is for"
    )
    key_hash: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True, comment="SHA-256; the key is not kept"
    )
    hint: Mapped[str] = mapped_column(
        String(4), nullable=False, comment="Last characters, to recognise it by"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
