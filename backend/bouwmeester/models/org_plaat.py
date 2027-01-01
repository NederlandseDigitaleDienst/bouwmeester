"""OrgPlaat: a hand-laid org plate for one date (gedateerd) or a scenario.

The plate stores layout only: positions, texts drawn on the plate, and the
lines between boxes. Who a chip is comes from ``ref`` (``person:<uuid>``),
so names follow Bouwmeester's own person data and a person's choice to be
shown by role only. A dated plate records that date and is frozen once a
newer dated plate exists; changing a frozen plate takes a super admin and a
correction note, logged as activity. Scenarios are never frozen.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Integer, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from bouwmeester.core.database import Base

ORGPLAAT_SOORTEN = ("gedateerd", "scenario")


class OrgPlaat(Base):
    __tablename__ = "org_plaat"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    slug: Mapped[str] = mapped_column(nullable=False, unique=True)
    soort: Mapped[str] = mapped_column(nullable=False, comment="gedateerd|scenario")
    peildatum: Mapped[date | None] = mapped_column(Date, nullable=True)
    volgorde: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    nav: Mapped[str] = mapped_column(nullable=False)
    titel: Mapped[str] = mapped_column(nullable=False)
    bijschrift: Mapped[str] = mapped_column(Text, nullable=False, default="")
    bijschrift_abd: Mapped[str | None] = mapped_column(Text, nullable=True)
    viewbox_hoogte: Mapped[int] = mapped_column(Integer, nullable=False)
    layout: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        comment="{nodes: [...], edges: [...]}, see schema/org_plaat.py",
    )
    layout_sha256: Mapped[str] = mapped_column(nullable=False)
    kring_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("kring.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="Circle whose members the plate should show (zonder plek check)",
    )
    bevroren_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), onupdate=func.now(), nullable=True
    )


class OrgPlaatVersie(Base):
    """One saved state of a plate: what nldd-org kept as a git commit.

    Every save that changes the plate adds one, with an optional note (the
    commit message, for history imported from nldd-org). Restoring loads one
    into the editor; saving it is a new version again, so nothing is lost.
    """

    __tablename__ = "org_plaat_versie"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    plaat_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("org_plaat.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    inhoud: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        comment="nav, titel, bijschrift, bijschrift_abd, viewbox_hoogte, layout",
    )
    layout_sha256: Mapped[str] = mapped_column(nullable=False)
    notitie: Mapped[str | None] = mapped_column(Text, nullable=True)
    bron: Mapped[str] = mapped_column(
        nullable=False,
        default="bouwmeester",
        server_default=text("'bouwmeester'"),
        comment="bouwmeester|nldd-org",
    )
    gemaakt_door_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    gemaakt_op: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class OrgPlaatToegang(Base):
    """An eenheid whose people may read the plates, those below it included.

    Who that is follows from the current placements, so a new colleague sees
    the plates and someone who leaves no longer does. Not unique on purpose:
    merging two eenheden may leave two equal rows, which mean the same.
    """

    __tablename__ = "org_plaat_toegang"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    organisatie_eenheid_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
