"""OrganisatieEenheid model - organizational hierarchy unit.

``naam`` and ``parent_id`` are the name and place of now, for everyone who asks.
Earlier ones are in two history tables. Both change only through
``repositories/eenheid_changes.py``. Who manages the unit is a person_role
(role_id='unit_manager').
"""

import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import ARRAY, DateTime, ForeignKey, String, Text, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bouwmeester.core.database import Base

if TYPE_CHECKING:
    from bouwmeester.models.org_email_domein import OrganisatieEmailDomein
    from bouwmeester.models.org_naam import OrganisatieEenheidNaam
    from bouwmeester.models.org_parent import OrganisatieEenheidParent
    from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid


# Types that make up the internal organisation (ministerie down to team).
# Everything else (gemeente, zbo, marktpartij, ...) is an external
# organisation that people are linked to as contacts.  Keep in sync with the
# internal part of HANDMATIG_AANMAAKBARE_TYPES in frontend/src/types/index.ts.
INTERNAL_EENHEID_TYPES = frozenset(
    {
        "ministerie",
        "directoraat_generaal",
        "directie",
        "dienst",
        "afdeling",
        "cluster",
        "bureau",
        "team",
    }
)

# Nobody is in dienst at a part of an organisation: a ministry, an agency or another
# organisation employs them. A "dienst" is a part too, because that is what the
# organogram calls a part it has no other word for; an agency gets its type from a
# register. A category ("Gemeenten") only groups organisations.
GEEN_WERKGEVER_TYPES = (INTERNAL_EENHEID_TYPES - {"ministerie"}) | {
    "synthetische_groep"
}

# What someone may choose by hand; the other types only come from a source.  Keep
# in sync with HANDMATIG_AANMAAKBARE_TYPES in frontend/src/types/index.ts.
MANUAL_EENHEID_TYPES = INTERNAL_EENHEID_TYPES | {
    "stichting",
    "marktpartij",
    "koepelorganisatie",
    "overig",
}


class OrganisatieEenheid(Base):
    __tablename__ = "organisatie_eenheid"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    naam: Mapped[str] = mapped_column(nullable=False)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="RESTRICT"),
        nullable=True,
    )

    type: Mapped[str] = mapped_column(
        nullable=False,
        comment=(
            "Internal: ministerie > directoraat_generaal > directie > afdeling > "
            "(cluster|bureau) > team. External: zbo, agentschap, gemeente, provincie, "
            "waterschap, hoge_college_van_staat, rechtspraak, openbaar_ministerie, "
            "uitvoeringsorganisatie, koepelorganisatie, stichting, marktpartij, "
            "synthetische_groep, overig"
        ),
    )
    beschrijving: Mapped[str | None] = mapped_column(Text, nullable=True)
    afkorting: Mapped[str | None] = mapped_column(nullable=True)
    website: Mapped[str | None] = mapped_column(nullable=True)
    kvk_nummer: Mapped[str | None] = mapped_column(nullable=True)

    tooi_uri: Mapped[str | None] = mapped_column(unique=True, nullable=True, index=True)
    tooi_organisatiesoort: Mapped[str | None] = mapped_column(nullable=True)
    oin: Mapped[str | None] = mapped_column(nullable=True)
    fte_aantal: Mapped[int | None] = mapped_column(nullable=True)
    bron: Mapped[str] = mapped_column(
        nullable=False,
        server_default=text("'handmatig'"),
        comment="handmatig | tooi | synthetisch | organogram_scrape | fcc_import",
    )

    by_hand: Mapped[list[str]] = mapped_column(
        ARRAY(String),
        nullable=False,
        server_default=text("'{}'"),
        comment="Fields someone changed by hand on a TOOI row; the sync skips them",
    )

    geldig_van: Mapped[date] = mapped_column(
        nullable=False,
        server_default=text("CURRENT_DATE"),
    )
    geldig_tot: Mapped[date | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    parent: Mapped[Optional["OrganisatieEenheid"]] = relationship(
        "OrganisatieEenheid",
        remote_side="OrganisatieEenheid.id",
        back_populates="children",
    )
    children: Mapped[list["OrganisatieEenheid"]] = relationship(
        "OrganisatieEenheid",
        back_populates="parent",
    )

    # Placements (people assigned to this unit via junction table)
    plaatsingen: Mapped[list["PersonOrganisatieEenheid"]] = relationship(
        "PersonOrganisatieEenheid",
        back_populates="organisatie_eenheid",
        cascade="all, delete-orphan",
        foreign_keys="PersonOrganisatieEenheid.organisatie_eenheid_id",
    )

    email_domeinen: Mapped[list["OrganisatieEmailDomein"]] = relationship(
        "OrganisatieEmailDomein",
        back_populates="organisatie_eenheid",
        cascade="all, delete-orphan",
    )

    # What is over, never the present value
    namen: Mapped[list["OrganisatieEenheidNaam"]] = relationship(
        "OrganisatieEenheidNaam",
        back_populates="eenheid",
        cascade="all, delete-orphan",
        order_by="OrganisatieEenheidNaam.geldig_van.desc()",
    )
    parent_records: Mapped[list["OrganisatieEenheidParent"]] = relationship(
        "OrganisatieEenheidParent",
        back_populates="eenheid",
        foreign_keys="OrganisatieEenheidParent.eenheid_id",
        cascade="all, delete-orphan",
        order_by="OrganisatieEenheidParent.geldig_van.desc()",
    )
