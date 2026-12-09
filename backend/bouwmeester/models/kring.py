"""Kring: a named circle of colleagues, made of eenheden and samenwerkingsverbanden.

A circle decides who sees each other's photos in the smoelenboek, which part
of the organisation a member sees by default, and which people an org plate
expects to find on it. Membership is derived, never stored: a person is in a
circle while they have a current placement in one of its eenheden (or below
one, with ``met_subeenheden``) or a current membership of one of its
samenwerkingsverbanden. A placement that ends removes them automatically.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bouwmeester.core.database import Base


class Kring(Base):
    __tablename__ = "kring"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    naam: Mapped[str] = mapped_column(nullable=False)
    slug: Mapped[str] = mapped_column(nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    eenheden: Mapped[list["KringEenheid"]] = relationship(
        back_populates="kring", cascade="all, delete-orphan"
    )
    samenwerkingsverbanden: Mapped[list["KringSamenwerkingsverband"]] = relationship(
        back_populates="kring", cascade="all, delete-orphan"
    )


class KringEenheid(Base):
    __tablename__ = "kring_eenheid"
    __table_args__ = (
        UniqueConstraint("kring_id", "organisatie_eenheid_id", name="uq_kring_eenheid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    kring_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("kring.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    organisatie_eenheid_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    met_subeenheden: Mapped[bool] = mapped_column(
        nullable=False, default=True, server_default=text("true")
    )

    kring: Mapped[Kring] = relationship(back_populates="eenheden")
    eenheid: Mapped["OrganisatieEenheid"] = relationship(  # noqa: F821
        "OrganisatieEenheid"
    )


class KringSamenwerkingsverband(Base):
    __tablename__ = "kring_samenwerkingsverband"
    __table_args__ = (
        UniqueConstraint(
            "kring_id",
            "samenwerkingsverband_id",
            name="uq_kring_samenwerkingsverband",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    kring_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("kring.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    samenwerkingsverband_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("samenwerkingsverband.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    kring: Mapped[Kring] = relationship(back_populates="samenwerkingsverbanden")
    samenwerkingsverband: Mapped["Samenwerkingsverband"] = relationship(  # noqa: F821
        "Samenwerkingsverband"
    )
