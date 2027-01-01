"""Iemand staat nog in een functie die hij volgens een openbare bron verliet.

Wat iemand met de hand invoerde verandert een sync niet: een plaatsing geeft
rechten, en een naam in het nieuws kan van een ander zijn. Wel komt er een signaal
bij Beheer. Bevestigt een beheerder het, dan krijgen de plaatsing en de rol van
leidinggevende een einddatum.

Een signaal is een `PendingReconciliation` van een persoon. Wat er zou eindigen
staat er niet in, maar wordt opgezocht als iemand kijkt.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.pending_reconciliation import PendingReconciliation
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.schema.notification import NotificationType
from bouwmeester.services.sync_notifications import notify_super_admins
from bouwmeester.services.syncs.base import SyncOutcome

RESOURCE_TYPE = "person"
REDEN = "vertrek"
# Wat een sync zelf bijhoudt, eindigt daar. De benoemingen staan er wel bij: zonder
# datum in het bericht kan die sync het ook niet weten.
_BRONNEN = ("handmatig", "abd_scrape")


@dataclass(frozen=True)
class VertrekSignaal:
    naam: str
    kop: str
    url: str
    gepubliceerd: date
    per: date | None = None
    # Bij een nieuwe functie: waar. Wie daar al staat, is niet vertrokken.
    nieuwe_eenheid_id: uuid.UUID | None = None


@dataclass
class OpenFuncties:
    """Waar iemand nu staat volgens de app."""

    plaatsingen: list[tuple[PersonOrganisatieEenheid, OrganisatieEenheid]] = field(
        default_factory=list
    )
    leidt: list[tuple[PersonRole, OrganisatieEenheid]] = field(default_factory=list)

    def __bool__(self) -> bool:
        return bool(self.plaatsingen or self.leidt)


def naam_kern(naam: str) -> tuple[str, str]:
    """Voornaam en laatste achternaam.

    "Kim Test" en "Kim van Dam-Test" zijn waarschijnlijk dezelfde. Dat is genoeg
    voor een vraag aan een mens, en nooit om zelf iets te wijzigen.
    """
    kaal = unicodedata.normalize("NFKD", naam.lower())
    kaal = "".join(c for c in kaal if not unicodedata.combining(c))
    delen = [d for d in re.split(r"[\s\-–]+", kaal) if d]
    return (delen[0], delen[-1]) if delen else ("", "")


async def open_functies(
    session: AsyncSession, person_ids: list[uuid.UUID]
) -> dict[uuid.UUID, OpenFuncties]:
    per_persoon: dict[uuid.UUID, OpenFuncties] = {}
    for plaatsing, eenheid in await session.execute(
        select(PersonOrganisatieEenheid, OrganisatieEenheid)
        .join(
            OrganisatieEenheid,
            OrganisatieEenheid.id == PersonOrganisatieEenheid.organisatie_eenheid_id,
        )
        .where(
            PersonOrganisatieEenheid.person_id.in_(person_ids),
            PersonOrganisatieEenheid.eind_datum.is_(None),
            PersonOrganisatieEenheid.bron.in_(_BRONNEN),
        )
        .order_by(OrganisatieEenheid.naam)
    ):
        per_persoon.setdefault(plaatsing.person_id, OpenFuncties()).plaatsingen.append(
            (plaatsing, eenheid)
        )
    for rol, eenheid in await session.execute(
        select(PersonRole, OrganisatieEenheid)
        .join(
            OrganisatieEenheid,
            OrganisatieEenheid.id == PersonRole.organisatie_eenheid_id,
        )
        .where(
            PersonRole.person_id.in_(person_ids),
            PersonRole.role_id == "unit_manager",
            PersonRole.active_on(date.today()),
        )
        .order_by(OrganisatieEenheid.naam)
    ):
        per_persoon.setdefault(rol.person_id, OpenFuncties()).leidt.append(
            (rol, eenheid)
        )
    return per_persoon


async def _eenheid_en_erboven(
    session: AsyncSession, eenheid: OrganisatieEenheid
) -> set[uuid.UUID]:
    keten = {eenheid.id}
    boven = eenheid.parent_id
    while boven is not None and boven not in keten:
        keten.add(boven)
        boven = await session.scalar(
            select(OrganisatieEenheid.parent_id).where(OrganisatieEenheid.id == boven)
        )
    return keten


def _is_deze_functie(functies: OpenFuncties, signaal: VertrekSignaal) -> bool:
    """Is wat er openstaat de nieuwe functie zelf, maar op een andere plek?

    De sync beëindigt wat hij zelf plaatste. Blijft er alleen zo'n plaatsing over
    en begon die niet eerder, dan begint iemand net en is niemand vertrokken.
    """
    return not functies.leidt and all(
        plaatsing.bron != "handmatig"
        and plaatsing.start_datum >= min(signaal.per or date.max, signaal.gepubliceerd)
        for plaatsing, _ in functies.plaatsingen
    )


async def _staat_er_al(
    session: AsyncSession, functies: OpenFuncties, nieuwe_eenheid_id: uuid.UUID
) -> bool:
    for _, eenheid in (*functies.plaatsingen, *functies.leidt):
        if nieuwe_eenheid_id in await _eenheid_en_erboven(session, eenheid):
            return True
    return False


async def signaleer_vertrek(
    session: AsyncSession,
    bron: str,
    signalen: list[VertrekSignaal],
    outcome: SyncOutcome,
) -> None:
    """Leg vast over wie een beheerder moet beslissen, en zeg het één keer."""
    # Het laatste nieuws over iemand telt: wie wegging kan alweer terug zijn.
    laatste: dict[tuple[str, str], VertrekSignaal] = {}
    for signaal in sorted(
        signalen, key=lambda s: (s.gepubliceerd, s.nieuwe_eenheid_id is not None)
    ):
        laatste[naam_kern(signaal.naam)] = signaal
    if not laatste:
        return

    personen: dict[tuple[str, str], list[uuid.UUID]] = {}
    for person_id, naam in await session.execute(
        select(Person.id, Person.naam).where(~Person.is_agent)
    ):
        if (kern := naam_kern(naam)) in laatste:
            personen.setdefault(kern, []).append(person_id)
    functies = await open_functies(
        session, [i for ids in personen.values() for i in ids]
    )

    nieuw = 0
    for kern, person_ids in personen.items():
        signaal = laatste[kern]
        for person_id in person_ids:
            huidig = functies.get(person_id)
            if not huidig:
                continue
            if signaal.nieuwe_eenheid_id and (
                _is_deze_functie(huidig, signaal)
                or await _staat_er_al(session, huidig, signaal.nieuwe_eenheid_id)
            ):
                continue
            nieuw += await _leg_vast(session, bron, person_id, signaal)
    await session.flush()
    if nieuw:
        wie = "1 persoon is" if nieuw == 1 else f"{nieuw} mensen zijn"
        outcome.notes.append(f"{wie} volgens de bron vertrokken, zie Vertrokken.")
        # Wat er nu te beslissen valt, ook van een andere bron: één melding.
        aantal = len(await open_signalen(session))
        if aantal == 1:
            title = "1 persoon is waarschijnlijk vertrokken"
            staat = "staat deze persoon nog in de oude functie"
        else:
            title = f"{aantal} mensen zijn waarschijnlijk vertrokken"
            staat = "staan ze nog in hun oude functie"
        await notify_super_admins(
            session,
            title=title,
            message=(
                f"Dat blijkt uit openbare bronnen, maar in de app {staat}. "
                "Bevestig het of wijs het af bij Beheer > Te beoordelen."
            ),
            type_=NotificationType.people_left,
            bundel=True,
        )


async def _leg_vast(
    session: AsyncSession, bron: str, person_id: uuid.UUID, signaal: VertrekSignaal
) -> bool:
    eerdere = (
        await session.scalars(
            select(PendingReconciliation).where(
                PendingReconciliation.resource_type == RESOURCE_TYPE,
                PendingReconciliation.match_reden == REDEN,
                PendingReconciliation.handmatige_id == person_id,
            )
        )
    ).all()
    if any((e.details or {}).get("url") == signaal.url for e in eerdere):
        return False
    details = {
        "kop": signaal.kop,
        "url": signaal.url,
        "gepubliceerd": signaal.gepubliceerd.isoformat(),
        "per": signaal.per.isoformat() if signaal.per else None,
    }
    open_ = next((e for e in eerdere if e.status == "open"), None)
    if open_ is not None:
        open_.details = details
        open_.kandidaat_bron = bron
        return False
    session.add(
        PendingReconciliation(
            resource_type=RESOURCE_TYPE,
            handmatige_id=person_id,
            kandidaat_bron=bron,
            match_reden=REDEN,
            details=details,
        )
    )
    return True


async def open_signalen(
    session: AsyncSession,
) -> list[tuple[PendingReconciliation, Person, OpenFuncties]]:
    """De signalen waar nog iets te beslissen valt."""
    rijen = (
        await session.execute(
            select(PendingReconciliation, Person)
            .join(Person, Person.id == PendingReconciliation.handmatige_id)
            .where(
                PendingReconciliation.resource_type == RESOURCE_TYPE,
                PendingReconciliation.match_reden == REDEN,
                PendingReconciliation.status == "open",
            )
            .order_by(Person.naam)
        )
    ).all()
    functies = await open_functies(session, [persoon.id for _, persoon in rijen])
    return [
        (signaal, persoon, functies[persoon.id])
        for signaal, persoon in rijen
        if persoon.id in functies
    ]


def beeindig(functies: OpenFuncties, per: date) -> None:
    """Geef alles een einddatum. Rechten vervallen meteen, ook als het vandaag is."""
    for plaatsing, _ in functies.plaatsingen:
        plaatsing.eind_datum = max(per, plaatsing.start_datum)
    for rol, _ in functies.leidt:
        # De laatste dag dat een rol telt; op de dag van vertrek dus al niet meer.
        rol.eind_datum = per - timedelta(days=1)
