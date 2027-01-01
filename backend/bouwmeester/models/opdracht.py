"""Opdracht model - assignments and subsidies linked to instruments.

Opdracht is a standalone transactional entity (not a CorpusNode) that tracks
budget and spending per begrotingsjaar for a given instrument.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Numeric,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bouwmeester.core.database import Base

if TYPE_CHECKING:
    from bouwmeester.models.corpus_node import CorpusNode
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
    from bouwmeester.models.person import Person
    from bouwmeester.models.task import Task


class Opdracht(Base):
    __tablename__ = "opdracht"
    __table_args__ = (
        CheckConstraint(
            "type IN ('opdracht', 'subsidie')",
            name="ck_opdracht_type",
        ),
        CheckConstraint(
            "status IN ('concept', 'actief', 'afgerond', 'verantwoord', 'geannuleerd')",
            name="ck_opdracht_status",
        ),
        CheckConstraint(
            "kostensoort IS NULL OR kostensoort IN "
            "('investering', 'exploitatie', 'gemengd')",
            name="ck_opdracht_kostensoort",
        ),
        CheckConstraint(
            "budget IS NULL OR budget >= 0",
            name="ck_opdracht_budget_nonneg",
        ),
        CheckConstraint(
            "gerealiseerd IS NULL OR gerealiseerd >= 0",
            name="ck_opdracht_gerealiseerd_nonneg",
        ),
        CheckConstraint(
            "volgend_jaar_benodigd IS NULL OR volgend_jaar_benodigd >= 0",
            name="ck_opdracht_volgend_jaar_benodigd_nonneg",
        ),
        CheckConstraint(
            "volgend_jaar_aangevraagd IS NULL OR volgend_jaar_aangevraagd >= 0",
            name="ck_opdracht_volgend_jaar_aangevraagd_nonneg",
        ),
        CheckConstraint(
            "sync_status IS NULL OR sync_status IN "
            "('synced', 'pending_push', 'pending_pull', 'conflict', 'error')",
            name="ck_opdracht_sync_status",
        ),
        CheckConstraint(
            "sync_direction IS NULL OR sync_direction IN "
            "('inbound', 'outbound', 'bidirectional')",
            name="ck_opdracht_sync_direction",
        ),
        # An FCC project has one opdracht per begrotingsjaar.
        UniqueConstraint(
            "fcc_id",
            "begrotingsjaar",
            name="uq_opdracht_fcc_id_begrotingsjaar",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    type: Mapped[str] = mapped_column(
        comment="opdracht|subsidie",
        nullable=False,
    )
    titel: Mapped[str] = mapped_column(nullable=False)
    beschrijving: Mapped[str | None] = mapped_column(Text, nullable=True)
    begrotingsjaar: Mapped[int] = mapped_column(nullable=False, index=True)

    # Financieel
    budget: Mapped[Decimal | None] = mapped_column(
        Numeric(precision=14, scale=2), nullable=True
    )
    gerealiseerd: Mapped[Decimal | None] = mapped_column(
        Numeric(precision=14, scale=2), nullable=True
    )
    kostensoort: Mapped[str | None] = mapped_column(
        comment="investering|exploitatie|gemengd",
        nullable=True,
    )
    volgend_jaar_benodigd: Mapped[Decimal | None] = mapped_column(
        Numeric(precision=14, scale=2), nullable=True
    )
    volgend_jaar_aangevraagd: Mapped[Decimal | None] = mapped_column(
        Numeric(precision=14, scale=2), nullable=True
    )

    # Links — nullable for FCC-imported opdrachten that haven't been linked yet
    instrument_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("corpus_node.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    opdrachtnemer_eenheid_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    opdrachtgever_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="SET NULL"),
        nullable=True,
    )
    verantwoordelijke_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Subsidie-specifiek (nullable)
    subsidieregeling: Mapped[str | None] = mapped_column(nullable=True)
    beschikking_nummer: Mapped[str | None] = mapped_column(nullable=True)

    # Status & dates
    status: Mapped[str] = mapped_column(
        default="concept",
        server_default="concept",
        comment="concept|actief|afgerond|verantwoord|geannuleerd",
    )
    referentie: Mapped[str | None] = mapped_column(nullable=True)
    startdatum: Mapped[date | None] = mapped_column(nullable=True)
    einddatum: Mapped[date | None] = mapped_column(nullable=True)

    # FCC sync tracking
    fcc_id: Mapped[str | None] = mapped_column(nullable=True, index=True)
    fcc_entity_type: Mapped[str | None] = mapped_column(nullable=True)
    sync_status: Mapped[str | None] = mapped_column(
        nullable=True,
        comment="synced|pending_push|pending_pull|conflict|error",
    )
    sync_direction: Mapped[str | None] = mapped_column(
        nullable=True,
        comment="inbound|outbound|bidirectional",
    )
    fcc_raw_data: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    fcc_modified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # FCC metadata (searchable/filterable)
    fcc_funnelfase: Mapped[str | None] = mapped_column(nullable=True, index=True)
    fcc_afdeling: Mapped[str | None] = mapped_column(nullable=True, index=True)
    fcc_portfolio: Mapped[str | None] = mapped_column(nullable=True)
    fcc_labels: Mapped[str | None] = mapped_column(nullable=True)

    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), onupdate=func.now(), nullable=True
    )

    # Relationships
    instrument: Mapped["CorpusNode"] = relationship(
        "CorpusNode",
        foreign_keys=[instrument_id],
        lazy="joined",
    )
    opdrachtnemer: Mapped["OrganisatieEenheid | None"] = relationship(
        "OrganisatieEenheid",
        foreign_keys=[opdrachtnemer_eenheid_id],
        lazy="joined",
    )
    opdrachtgever: Mapped["OrganisatieEenheid | None"] = relationship(
        "OrganisatieEenheid",
        foreign_keys=[opdrachtgever_id],
        lazy="joined",
    )
    verantwoordelijke: Mapped["Person | None"] = relationship(
        "Person",
        foreign_keys=[verantwoordelijke_id],
        lazy="joined",
    )
    node_koppelingen: Mapped[list["OpdrachtNode"]] = relationship(
        "OpdrachtNode",
        back_populates="opdracht",
        cascade="all, delete-orphan",
    )
    tasks: Mapped[list["Task"]] = relationship(
        "Task",
        back_populates="opdracht",
    )


class OpdrachtNode(Base):
    """Junction table linking an Opdracht to additional CorpusNodes."""

    __tablename__ = "opdracht_node"
    __table_args__ = (
        UniqueConstraint(
            "opdracht_id",
            "node_id",
            name="uq_opdracht_node_opdracht_node",
        ),
        CheckConstraint(
            "relatie_type IN ('bekostigt', 'draagt_bij_aan')",
            name="ck_opdracht_node_relatie_type",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    opdracht_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("opdracht.id", ondelete="CASCADE"),
        nullable=False,
    )
    node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("corpus_node.id", ondelete="CASCADE"),
        nullable=False,
    )
    relatie_type: Mapped[str] = mapped_column(
        comment="bekostigt|draagt_bij_aan",
        default="bekostigt",
        server_default="bekostigt",
    )

    opdracht: Mapped["Opdracht"] = relationship(
        "Opdracht",
        back_populates="node_koppelingen",
    )
    node: Mapped["CorpusNode"] = relationship(
        "CorpusNode",
        foreign_keys=[node_id],
        lazy="joined",
    )
