"""PersonOrganisatieEenheid junction model — temporal org membership."""

import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    ColumnElement,
    DateTime,
    ForeignKey,
    and_,
    func,
    or_,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bouwmeester.core.database import Base

if TYPE_CHECKING:
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
    from bouwmeester.models.person import Person


class PersonOrganisatieEenheid(Base):
    __tablename__ = "person_organisatie_eenheid"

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
    organisatie_eenheid_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    dienstverband: Mapped[str] = mapped_column(
        nullable=False,
        server_default="in_dienst",
        comment="in_dienst|op_opdracht|gedetacheerd|ingehuurd|extern",
    )
    # Who employs them, when that is not this eenheid. Says nothing about
    # rights: only the eenheid of the placement counts for those.
    werkgever_eenheid_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    functietitel: Mapped[str | None] = mapped_column(
        nullable=True,
        comment="Bv. 'Tweede Kamerlid', 'Minister', 'SG', 'directeur'",
    )
    bron: Mapped[str] = mapped_column(
        nullable=False,
        server_default=text("'handmatig'"),
        comment="handmatig | tk_odata | kabinet_yaml | roo_leidinggevende",
    )
    start_datum: Mapped[date] = mapped_column(nullable=False)
    eind_datum: Mapped[date | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    person: Mapped["Person"] = relationship(
        "Person",
        back_populates="organisatie_plaatsingen",
    )
    organisatie_eenheid: Mapped["OrganisatieEenheid"] = relationship(
        "OrganisatieEenheid",
        back_populates="plaatsingen",
        foreign_keys=[organisatie_eenheid_id],
    )
    werkgever: Mapped["OrganisatieEenheid | None"] = relationship(
        "OrganisatieEenheid", foreign_keys=[werkgever_eenheid_id]
    )

    @classmethod
    def not_ended_on(cls, day: date) -> ColumnElement[bool]:
        """Still running or yet to begin.

        For lists and counts: ended today is gone from them at once. Rights
        (``get_membership_ids``) last through the last day.
        """
        return or_(cls.eind_datum.is_(None), cls.eind_datum > day)

    @classmethod
    def listed_on(cls, day: date) -> ColumnElement[bool]:
        """Who counts as a member of the eenheid on *day*."""
        return and_(cls.start_datum <= day, cls.not_ended_on(day))
