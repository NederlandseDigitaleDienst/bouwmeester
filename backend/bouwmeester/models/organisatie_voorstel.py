"""A change to the organisation that an agent proposes and a person decides on."""

import uuid
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from bouwmeester.core.database import Base

if TYPE_CHECKING:
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
    from bouwmeester.models.person import Person


class OrganisatieVoorstel(Base):
    """Never changes after it was filed, so what is approved is what was read.

    Only who was asked to decide and the decision are added.  A correction is a
    new proposal, which replaces the open one about the same thing and goes to
    the super admins again.
    """

    __tablename__ = "organisatie_voorstel"
    __table_args__ = (
        CheckConstraint(
            "soort IN ('plaatsing', 'plaatsing_wijzigen', 'einde_plaatsing', "
            "'plaatsing_verwijderen', 'functie', 'naam', 'leidinggevende', "
            "'leidinggevende_weg', 'email_toevoegen', 'email_verwijderen')",
            name="ck_organisatie_voorstel_soort",
        ),
        CheckConstraint(
            "status IN ('open', 'goedgekeurd', 'afgewezen')",
            name="ck_organisatie_voorstel_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    soort: Mapped[str] = mapped_column()
    person_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("person.id", ondelete="CASCADE"), index=True
    )
    # Empty for what is about the person alone.
    eenheid_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"), index=True
    )
    # The placement that changes, ends or goes.
    plaatsing_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("person_organisatie_eenheid.id", ondelete="CASCADE"), index=True
    )
    dienstverband: Mapped[str | None] = mapped_column(
        comment="in_dienst|op_opdracht|gedetacheerd|ingehuurd|extern"
    )
    # Who employs someone in a new placement, and what they do there.
    werkgever_eenheid_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("organisatie_eenheid.id", ondelete="CASCADE"), index=True
    )
    functietitel: Mapped[str | None] = mapped_column()
    eind_datum: Mapped[date | None] = mapped_column()
    # Per field of the placement what stands there and what it becomes.
    wijzigingen: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    # Empty means that the functie goes away.
    functie: Mapped[str | None] = mapped_column()
    naam: Mapped[str | None] = mapped_column()
    email: Mapped[str | None] = mapped_column()
    datum: Mapped[date | None] = mapped_column(
        comment="Eerste dag, of de laatste bij einde_plaatsing"
    )
    # What stood there when it was filed: the functie, naam or id of the manager.
    # Something else by now means that the proposal is out of date.
    was: Mapped[str | None] = mapped_column()
    toelichting: Mapped[str] = mapped_column()
    bron_url: Mapped[str | None] = mapped_column()

    status: Mapped[str] = mapped_column(server_default=text("'open'"), index=True)
    ingediend_door_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("person.id", ondelete="SET NULL"), index=True
    )
    # Per row and not now() of the database: a batch keeps its order.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    # Who leads the eenheid and was asked by a super admin to decide on this one.
    doorgegeven_aan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("person.id", ondelete="SET NULL"), index=True
    )
    besloten_door_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("person.id", ondelete="SET NULL"), index=True
    )
    besloten_op: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    person: Mapped["Person"] = relationship("Person", foreign_keys=[person_id])
    eenheid: Mapped[Optional["OrganisatieEenheid"]] = relationship(
        "OrganisatieEenheid", foreign_keys=[eenheid_id]
    )
    werkgever: Mapped[Optional["OrganisatieEenheid"]] = relationship(
        "OrganisatieEenheid", foreign_keys=[werkgever_eenheid_id]
    )
    ingediend_door: Mapped[Optional["Person"]] = relationship(
        "Person", foreign_keys=[ingediend_door_id]
    )
    doorgegeven_aan: Mapped[Optional["Person"]] = relationship(
        "Person", foreign_keys=[doorgegeven_aan_id]
    )
