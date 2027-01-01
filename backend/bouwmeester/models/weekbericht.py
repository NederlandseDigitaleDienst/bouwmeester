"""Weekbericht - a message about leads the bot sent on its own initiative."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import JSON, UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base

UITLEG, OVERZICHT, MISLUKT = "uitleg", "overzicht", "mislukt"


class Weekbericht(Base):
    """One message to one person.

    Kept to know who already had one this week, when it all began for someone,
    and which leads were asked about.  ``mislukt`` is one that Mattermost did
    not confirm: it may have arrived, so it is not sent again that week.
    """

    __tablename__ = "weekbericht"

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
    soort: Mapped[str] = mapped_column(
        String(16), nullable=False, comment="uitleg|overzicht|mislukt"
    )
    # The ids of the leads in it.
    leads: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    verstuurd_op: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
