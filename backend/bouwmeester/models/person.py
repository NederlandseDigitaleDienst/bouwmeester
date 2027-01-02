"""Person model."""

import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import Date, DateTime, func, text
from sqlalchemy.dialects.postgresql import JSON, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.orm.attributes import instance_state

from bouwmeester.core.database import Base

if TYPE_CHECKING:
    from bouwmeester.models.person_email import PersonEmail
    from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
    from bouwmeester.models.person_phone import PersonPhone


class Person(Base):
    __tablename__ = "person"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    naam: Mapped[str] = mapped_column(nullable=False)
    email: Mapped[str | None] = mapped_column(nullable=True)
    functie: Mapped[str | None] = mapped_column(nullable=True)
    expertise: Mapped[str | None] = mapped_column(nullable=True)
    description: Mapped[str | None] = mapped_column(nullable=True)
    oidc_subject: Mapped[str | None] = mapped_column(unique=True, nullable=True)
    # Email claim from the most recent OIDC login.  Unlike ``email`` and the
    # PersonEmail rows it cannot be edited through the API, so it is what the
    # whitelist is checked against when someone signs in without OIDC.
    oidc_email: Mapped[str | None] = mapped_column(nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True, server_default="true")
    is_agent: Mapped[bool] = mapped_column(default=False, server_default="false")

    api_key_hash: Mapped[str | None] = mapped_column(nullable=True, unique=True)
    tk_persoon_id: Mapped[str | None] = mapped_column(
        unique=True,
        nullable=True,
        index=True,
        comment="UUID van TK Open Data Persoon-entity",
    )
    wikidata_qid: Mapped[str | None] = mapped_column(
        nullable=True,
        index=True,
        comment="Wikidata Q-identifier (bv. Q33181); cross-link naar foto/loopbaan",
    )
    bron: Mapped[str] = mapped_column(
        nullable=False,
        server_default=text("'handmatig'"),
        comment="handmatig | tk_odata | roo_leidinggevende | kabinet_yaml | abd_scrape",
    )
    alleen_rol_tonen: Mapped[bool] = mapped_column(
        default=False,
        server_default="false",
        comment="Objection to the name on org plates: show the role instead",
    )
    privacykeuze_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="When the person saw the name/photo notice and made their choice",
    )
    weekbericht_uit: Mapped[list] = mapped_column(
        JSON,
        default=list,
        server_default="[]",
        nullable=False,
        comment="Parts of the weekly message about leads this person turned off",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    last_seen_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )

    # Only the last day, never a history or a device: see services/app_gebruik.py.
    app_geopend_op: Mapped[date | None] = mapped_column(
        Date,
        nullable=True,
        comment="Last day the person opened the app installed on their phone",
    )

    profiel_bevestigd_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="When the person confirmed their functie and leidinggevende",
    )

    # Relationships
    organisatie_plaatsingen: Mapped[list["PersonOrganisatieEenheid"]] = relationship(
        "PersonOrganisatieEenheid",
        back_populates="person",
        cascade="all, delete-orphan",
    )
    emails: Mapped[list["PersonEmail"]] = relationship(
        "PersonEmail",
        back_populates="person",
        cascade="all, delete-orphan",
    )
    phones: Mapped[list["PersonPhone"]] = relationship(
        "PersonPhone",
        back_populates="person",
        cascade="all, delete-orphan",
    )

    @property
    def default_email(self) -> str | None:
        """Return the default email, falling back to legacy email field."""
        if "emails" not in instance_state(self).dict:
            return self.email
        for e in self.emails:
            if e.is_default:
                return e.email
        return self.email

    @property
    def default_phone(self) -> str | None:
        """Return the default phone number."""
        if "phones" not in instance_state(self).dict:
            return None
        for p in self.phones:
            if p.is_default:
                return p.phone_number
        return None
