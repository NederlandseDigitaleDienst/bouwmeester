"""What an initiatief works on, and which stukken it does not want to see."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bouwmeester.core.database import Base

if TYPE_CHECKING:
    from bouwmeester.models.corpus_node import CorpusNode


class InitiatiefNode(Base):
    """An initiatief works on a node.

    There is no role on it: the kind of node says it. A probleem or beleidsoptie
    is explored, a maatregel or instrument is carried out.
    """

    __tablename__ = "initiatief_node"
    __table_args__ = (
        UniqueConstraint("initiatief_id", "node_id", name="uq_initiatief_node"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    initiatief_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("initiatief.id", ondelete="CASCADE"),
        nullable=False,
    )
    node_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("corpus_node.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    node: Mapped["CorpusNode"] = relationship("CorpusNode")


class InitiatiefStukWeg(Base):
    """Someone said that a stuk does not belong to this initiatief.

    Only the list of the initiatief leaves it out. The stuk itself, its search
    terms and its connections stay as they are.
    """

    __tablename__ = "initiatief_stuk_weg"
    __table_args__ = (
        UniqueConstraint(
            "initiatief_id", "parlementair_item_id", name="uq_initiatief_stuk_weg"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )
    initiatief_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("initiatief.id", ondelete="CASCADE"),
        nullable=False,
    )
    parlementair_item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("parlementair_item.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    person_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("person.id", ondelete="SET NULL"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
