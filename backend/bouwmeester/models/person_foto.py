"""PersonFoto: a person's own photo for the smoelenboek, with their consent.

There is no photo without consent: the row is only written together with
the consent, and withdrawing consent deletes the row and the file. The
consent covers circles and the parts of them that may see the photo;
``toestemming_tekst`` keeps the exact sentence the person agreed to,
``toestemming_versie`` a hash of it and the group. ``bereik`` decides who sees
the photo.
"""

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Text, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base


class PersonFoto(Base):
    __tablename__ = "person_foto"

    person_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="CASCADE"),
        primary_key=True,
    )
    blob_key: Mapped[str] = mapped_column(nullable=False)
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    toestemming_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    toestemming_tekst: Mapped[str] = mapped_column(Text, nullable=False)
    toestemming_versie: Mapped[str] = mapped_column(nullable=False)
    bereik: Mapped[dict[str, list[str]]] = mapped_column(
        JSON,
        nullable=False,
        default=dict,
        comment="Circle id -> keys of the parts the consent covers",
    )
