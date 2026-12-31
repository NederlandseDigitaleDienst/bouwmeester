"""MattermostLidmaatschap: which Mattermost team and channels go with an eenheid or a
samenwerkingsverband.

When someone is placed in the eenheid (or below it, with ``met_subeenheden``)
or joins the samenwerkingsverband, the onboarding sync adds them to the team
and then to the channels. Removal when a placement ends is not automatic.
``scope_id`` has no database foreign key because it points at one of two
tables; routes check that it exists.
"""

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base

LIDMAATSCHAP_SCOPES = ("eenheid", "samenwerkingsverband")


class MattermostLidmaatschap(Base):
    __tablename__ = "mattermost_lidmaatschap"
    __table_args__ = (
        UniqueConstraint(
            "scope_type", "scope_id", "team_id", name="uq_mattermost_lidmaatschap"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    scope_type: Mapped[str] = mapped_column(
        nullable=False, comment="eenheid|samenwerkingsverband"
    )
    scope_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
    team_id: Mapped[str] = mapped_column(nullable=False)
    channel_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    met_subeenheden: Mapped[bool] = mapped_column(
        nullable=False, default=True, server_default=text("true")
    )
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("person.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
