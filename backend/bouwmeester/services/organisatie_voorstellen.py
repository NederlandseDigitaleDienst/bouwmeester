"""Proposals of the organisation agent: filing, checking and carrying out.

The agent may not touch people who can log in, because a placement or a manager
gives rights.  It files those changes here, and a super admin decides, or who
leads the eenheid once a super admin hands it over (``geef_door``).  Carrying
one out goes through the function of the ordinary route, as the person who
approves: the same guards, audit line and Mattermost onboarding as by hand.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.api.routes.organisatie import update_organisatie
from bouwmeester.api.routes.people import (
    add_person_email,
    add_person_organisatie,
    delete_person_organisatie,
    remove_person_email,
    update_person,
    update_person_organisatie,
)
from bouwmeester.core.authority import can_decide_on_proposal, proposal_decider_ids
from bouwmeester.core.org_context import OrgContext
from bouwmeester.core.permissions import PermissionContext
from bouwmeester.core.query_utils import find_person_by_email
from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.organisatie_voorstel import OrganisatieVoorstel
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.repositories.org_tree import get_ancestor_chains
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.schema.notification import NotificationCreate, NotificationType
from bouwmeester.schema.organisatie_eenheid import OrganisatieEenheidUpdate
from bouwmeester.schema.organisatie_voorstel import (
    AnderePlek,
    Beslisser,
    Ontvanger,
    OrganisatieVoorstelCreate,
    OrganisatieVoorstelResponse,
    VoorstelUitkomst,
)
from bouwmeester.schema.person import (
    PersonEmailCreate,
    PersonOrganisatieCreate,
    PersonOrganisatieUpdate,
    PersonUpdate,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.notification_service import NotificationService
from bouwmeester.services.sync_notifications import notify_super_admins
from bouwmeester.services.werkgever import (
    LossePlek,
    checked_werkgever,
    in_dienst_bij,
    korte_naam,
)

NIET_OPEN = "Dit voorstel staat niet meer open."
GEWIJZIGD = "Dit is intussen gewijzigd."

_LEIDING = ("leidinggevende", "leidinggevende_weg")
# What may be proposed about another agent: where it stands, nothing else.
_OOK_AGENT = (
    "plaatsing",
    "plaatsing_wijzigen",
    "einde_plaatsing",
    "plaatsing_verwijderen",
)
# The fields of a placement, and what the proposal calls them.
_PLAATSINGSVELDEN = {
    "dienstverband": "dienstverband",
    "werkgever_eenheid_id": "werkgever_eenheid_id",
    "functietitel": "functietitel",
    "start_datum": "datum",
    "eind_datum": "eind_datum",
}


def _tekst(waarde: Any) -> str | None:
    """As it is kept in ``wijzigingen``: an id or a date as text."""
    return None if waarde is None else str(waarde)


def _wat_wijzigt(
    plaatsing: PersonOrganisatieEenheid, data: OrganisatieVoorstelCreate
) -> dict[str, list[str | None]]:
    nieuw = {
        veld: getattr(data, naam)
        for veld, naam in _PLAATSINGSVELDEN.items()
        if naam in data.model_fields_set
        # Only these can be made empty.
        and (
            getattr(data, naam) is not None
            or veld not in ("dienstverband", "start_datum")
        )
    }
    if nieuw.get("dienstverband") == "in_dienst":
        # Then there is no other employer: say so, because that is what happens.
        nieuw.setdefault("werkgever_eenheid_id", None)
    return {
        veld: [_tekst(getattr(plaatsing, veld)), _tekst(waarde)]
        for veld, waarde in nieuw.items()
        if _tekst(getattr(plaatsing, veld)) != _tekst(waarde)
    }


async def _nu(db: AsyncSession, voorstel: OrganisatieVoorstel) -> str | None:
    """What the proposal replaces, as it is now."""
    if voorstel.soort == "functie":
        return await db.scalar(
            select(Person.functie).where(Person.id == voorstel.person_id)
        )
    if voorstel.soort == "naam":
        return await db.scalar(
            select(Person.naam).where(Person.id == voorstel.person_id)
        )
    return None


async def _leidt(db: AsyncSession, voorstel: OrganisatieVoorstel) -> bool:
    repo = OrganisatieEenheidRepository(db)
    return voorstel.person_id in await repo.get_current_manager_ids(voorstel.eenheid_id)


async def _controleer_adres(
    db: AsyncSession, voorstel: OrganisatieVoorstel, persoon: Person
) -> None:
    eigenaar = await find_person_by_email(db, voorstel.email)
    if voorstel.soort == "email_toevoegen":
        if eigenaar is not None and eigenaar.id == persoon.id:
            raise HTTPException(409, "Deze persoon heeft dit e-mailadres al.")
        if eigenaar is not None:
            raise HTTPException(409, "Dit e-mailadres hoort al bij iemand anders.")
    elif eigenaar is None or eigenaar.id != persoon.id:
        raise HTTPException(404, "Deze persoon heeft dat e-mailadres niet.")
    elif persoon.oidc_subject and persoon.oidc_email == voorstel.email:
        raise HTTPException(409, "Met dit e-mailadres logt deze persoon in.")


async def _controleer_plaatsing(
    db: AsyncSession, voorstel: OrganisatieVoorstel
) -> None:
    """For what is about a placement that exists."""
    plaatsing = await db.get(PersonOrganisatieEenheid, voorstel.plaatsing_id)
    if plaatsing is None or plaatsing.person_id != voorstel.person_id:
        raise HTTPException(404, "Deze persoon heeft die plaatsing niet.")
    if voorstel.soort == "einde_plaatsing":
        if voorstel.datum < plaatsing.start_datum:
            raise HTTPException(400, "De laatste dag ligt voor het begin.")
        if plaatsing.eind_datum and plaatsing.eind_datum <= voorstel.datum:
            raise HTTPException(409, "Deze plaatsing is al beëindigd.")
    if voorstel.soort == "plaatsing_wijzigen":
        if not voorstel.wijzigingen:
            raise HTTPException(409, "Dit staat al zo in de app.")
        nieuw = {veld: _tekst(getattr(plaatsing, veld)) for veld in _PLAATSINGSVELDEN}
        for veld, (oud, wordt) in voorstel.wijzigingen.items():
            if nieuw[veld] != oud:
                raise HTTPException(409, GEWIJZIGD)
            nieuw[veld] = wordt
        if nieuw["eind_datum"] and nieuw["eind_datum"] < nieuw["start_datum"]:
            raise HTTPException(400, "De laatste dag ligt voor het begin.")
        if {"dienstverband", "werkgever_eenheid_id"} & set(voorstel.wijzigingen):
            werkgever = nieuw["werkgever_eenheid_id"]
            await checked_werkgever(
                db,
                eenheid_id=plaatsing.organisatie_eenheid_id,
                dienstverband=nieuw["dienstverband"],
                werkgever_id=UUID(werkgever) if werkgever else None,
            )


async def _controleer(db: AsyncSession, voorstel: OrganisatieVoorstel) -> None:
    """Whether the proposal makes sense now: when filed, and again on approval."""
    persoon = await db.get(Person, voorstel.person_id)
    if persoon is None or not persoon.is_active:
        raise HTTPException(404, "Deze persoon bestaat niet of is niet meer actief.")
    if persoon.is_agent and (
        voorstel.soort not in _OOK_AGENT or persoon.id == voorstel.ingediend_door_id
    ):
        raise HTTPException(
            400, "Over een agent gaat alleen een plaatsing, en nooit over jezelf."
        )
    if voorstel.soort in (
        "plaatsing_wijzigen",
        "einde_plaatsing",
        "plaatsing_verwijderen",
    ):
        await _controleer_plaatsing(db, voorstel)
        return
    if voorstel.email is not None:
        await _controleer_adres(db, voorstel, persoon)
        return
    if voorstel.soort == "leidinggevende_weg":
        if not await _leidt(db, voorstel):
            raise HTTPException(409, "Deze persoon leidt deze eenheid niet.")
        return
    if voorstel.eenheid_id is not None:
        eenheid = await db.get(OrganisatieEenheid, voorstel.eenheid_id)
        if eenheid is None:
            raise HTTPException(404, "Deze eenheid bestaat niet.")
        if eenheid.geldig_tot and eenheid.geldig_tot <= max(
            voorstel.datum, date.today()
        ):
            raise HTTPException(409, "Deze eenheid is dan opgeheven.")
    if voorstel.soort == "plaatsing" and await db.scalar(
        select(PersonOrganisatieEenheid.id)
        .where(
            PersonOrganisatieEenheid.person_id == voorstel.person_id,
            PersonOrganisatieEenheid.organisatie_eenheid_id == voorstel.eenheid_id,
            PersonOrganisatieEenheid.eind_datum.is_(None),
        )
        .limit(1)
    ):
        raise HTTPException(409, "Deze persoon staat al in deze eenheid.")
    if voorstel.soort == "plaatsing":
        await checked_werkgever(
            db,
            eenheid_id=voorstel.eenheid_id,
            dienstverband=voorstel.dienstverband,
            werkgever_id=voorstel.werkgever_eenheid_id,
        )
        return
    if voorstel.soort == "leidinggevende":
        staat_er_al = await _leidt(db, voorstel)
    else:
        staat_er_al = getattr(voorstel, voorstel.soort) == await _nu(db, voorstel)
    if staat_er_al:
        raise HTTPException(409, "Dit staat al zo in de app.")


async def dien_in(
    db: AsyncSession, agent: Person, nieuwe: Sequence[OrganisatieVoorstelCreate]
) -> list[OrganisatieVoorstel]:
    """File a series, all or nothing, and tell the super admins once."""
    rijen = []
    for nummer, data in enumerate(nieuwe, 1):
        voorstel = OrganisatieVoorstel(
            **data.model_dump(), status="open", ingediend_door_id=agent.id
        )
        if voorstel.soort == "plaatsing" and voorstel.dienstverband is None:
            voorstel.dienstverband = "in_dienst"
        if voorstel.plaatsing_id is not None:
            plaatsing = await db.get(PersonOrganisatieEenheid, voorstel.plaatsing_id)
            if plaatsing is not None:
                voorstel.eenheid_id = plaatsing.organisatie_eenheid_id
                if voorstel.soort == "plaatsing_wijzigen":
                    voorstel.wijzigingen = _wat_wijzigt(plaatsing, data)
        try:
            await _controleer(db, voorstel)
        except HTTPException as fout:
            raise HTTPException(
                fout.status_code, f"Voorstel {nummer}: {fout.detail}"
            ) from fout
        voorstel.was = await _nu(db, voorstel)
        # A person has one functie, so that replaces an open proposal for another.
        # An eenheid can have more managers: each is a proposal of its own.
        zelfde = [
            OrganisatieVoorstel.status == "open",
            OrganisatieVoorstel.soort.in_(
                _LEIDING if voorstel.soort in _LEIDING else (voorstel.soort,)
            ),
            OrganisatieVoorstel.ingediend_door_id == agent.id,
            OrganisatieVoorstel.person_id == voorstel.person_id,
        ]
        if voorstel.soort in ("plaatsing", *_LEIDING):
            zelfde.append(OrganisatieVoorstel.eenheid_id == voorstel.eenheid_id)
        if voorstel.plaatsing_id is not None:
            zelfde.append(OrganisatieVoorstel.plaatsing_id == voorstel.plaatsing_id)
        if voorstel.email is not None:
            zelfde.append(OrganisatieVoorstel.email == voorstel.email)
        await db.execute(delete(OrganisatieVoorstel).where(*zelfde))
        db.add(voorstel)
        await db.flush()
        rijen.append(voorstel)

    await log_activity(
        db,
        agent,
        None,
        "organisatie_voorstel.ingediend",
        details={"aantal": len(rijen)},
    )
    open_ = await db.scalar(
        select(func.count())
        .select_from(OrganisatieVoorstel)
        .where(
            OrganisatieVoorstel.status == "open",
            OrganisatieVoorstel.doorgegeven_aan_id.is_(None),
        )
    )
    await notify_super_admins(
        db,
        title=(
            "1 voorstel voor de organisatie"
            if open_ == 1
            else f"{open_} voorstellen voor de organisatie"
        ),
        message=(
            "Een agent stelt wijzigingen voor bij mensen of leidinggevenden. Er "
            "verandert niets tot je ze goedkeurt bij Beheer > Te beoordelen."
        ),
        type_=NotificationType.organisatie_voorstellen,
        bundel=True,
    )
    return rijen


async def _voer_uit(
    db: AsyncSession,
    voorstel: OrganisatieVoorstel,
    beheerder: Person | None,
    perm_ctx: PermissionContext,
    org_ctx: OrgContext,
) -> None:
    await _controleer(db, voorstel)
    # Who else manages it does not matter: this is about one person.
    if voorstel.soort not in _LEIDING and await _nu(db, voorstel) != voorstel.was:
        raise HTTPException(409, GEWIJZIGD)
    wie = {
        "current_user": beheerder,
        "actor_id": None,
        "db": db,
        "perm_ctx": perm_ctx,
    }
    if voorstel.soort == "plaatsing":
        await add_person_organisatie(
            voorstel.person_id,
            PersonOrganisatieCreate(
                organisatie_eenheid_id=voorstel.eenheid_id,
                dienstverband=voorstel.dienstverband,
                werkgever_eenheid_id=voorstel.werkgever_eenheid_id,
                functietitel=voorstel.functietitel,
                start_datum=voorstel.datum,
                eind_datum=voorstel.eind_datum,
            ),
            **wie,
        )
    elif voorstel.soort == "plaatsing_wijzigen":
        await update_person_organisatie(
            voorstel.person_id,
            voorstel.plaatsing_id,
            PersonOrganisatieUpdate(
                **{veld: wordt for veld, (_, wordt) in voorstel.wijzigingen.items()}
            ),
            **wie,
        )
    elif voorstel.soort == "plaatsing_verwijderen":
        plaatsing_id = voorstel.plaatsing_id
        # What was decided stays on record. Other open proposals go with it.
        await db.execute(
            update(OrganisatieVoorstel)
            .where(
                OrganisatieVoorstel.plaatsing_id == plaatsing_id,
                or_(
                    OrganisatieVoorstel.id == voorstel.id,
                    OrganisatieVoorstel.status != "open",
                ),
            )
            .values(plaatsing_id=None)
        )
        await delete_person_organisatie(voorstel.person_id, plaatsing_id, **wie)
    elif voorstel.soort == "einde_plaatsing":
        await update_person_organisatie(
            voorstel.person_id,
            voorstel.plaatsing_id,
            PersonOrganisatieUpdate(eind_datum=voorstel.datum),
            **wie,
        )
    elif voorstel.soort in ("functie", "naam"):
        await update_person(
            voorstel.person_id,
            PersonUpdate(**{voorstel.soort: getattr(voorstel, voorstel.soort)}),
            person=voorstel.person,
            **wie,
        )
    elif voorstel.soort == "email_toevoegen":
        # Only on the profile: never on the whitelist, which is decided apart.
        await add_person_email(
            voorstel.person_id,
            PersonEmailCreate(email=voorstel.email),
            current_user=beheerder,
            db=db,
            _person=voorstel.person,
        )
    elif voorstel.soort == "email_verwijderen":
        adres = await db.scalar(
            select(PersonEmail.id).where(
                PersonEmail.person_id == voorstel.person_id,
                func.lower(PersonEmail.email) == voorstel.email,
            )
        )
        await remove_person_email(
            voorstel.person_id,
            adres,
            current_user=beheerder,
            db=db,
            _person=voorstel.person,
        )
    else:
        await update_organisatie(
            voorstel.eenheid_id,
            OrganisatieEenheidUpdate(
                wijzig_datum=voorstel.datum,
                **{
                    "add_manager_ids"
                    if voorstel.soort == "leidinggevende"
                    else "remove_manager_ids": [voorstel.person_id]
                },
            ),
            org_ctx=org_ctx,
            **wie,
        )


async def beslis(
    db: AsyncSession,
    ids: Sequence[UUID],
    *,
    goed: bool,
    beheerder: Person | None,
    perm_ctx: PermissionContext,
    org_ctx: OrgContext,
) -> list[VoorstelUitkomst]:
    """Approve or reject a series.  One that fails stays open, the rest goes on.

    One this person does not decide on gives the same answer as one that is gone.
    """
    gevonden = {
        voorstel.id: voorstel
        for voorstel in await db.scalars(
            select(OrganisatieVoorstel)
            .where(
                OrganisatieVoorstel.id.in_(ids), OrganisatieVoorstel.status == "open"
            )
            .options(selectinload(OrganisatieVoorstel.person))
            .order_by(OrganisatieVoorstel.created_at)
            .with_for_update()
        )
        if await can_decide_on_proposal(db, perm_ctx, voorstel)
    }
    uitkomst = {
        id_: VoorstelUitkomst(id=id_, gelukt=False, reden=NIET_OPEN)
        for id_ in ids
        if id_ not in gevonden
    }
    for id_, voorstel in gevonden.items():
        try:
            async with db.begin_nested():
                if goed:
                    await _voer_uit(db, voorstel, beheerder, perm_ctx, org_ctx)
                voorstel.status = "goedgekeurd" if goed else "afgewezen"
                voorstel.besloten_door_id = beheerder.id if beheerder else None
                voorstel.besloten_op = datetime.now(UTC)
                await log_activity(
                    db,
                    beheerder,
                    None,
                    f"organisatie_voorstel.{voorstel.status}",
                    details={
                        "voorstel_id": str(id_),
                        "soort": voorstel.soort,
                        "person_id": str(voorstel.person_id),
                        "ingediend_door_id": str(voorstel.ingediend_door_id),
                    },
                )
            uitkomst[id_] = VoorstelUitkomst(id=id_, gelukt=True)
        except HTTPException as fout:
            uitkomst[id_] = VoorstelUitkomst(
                id=id_, gelukt=False, reden=str(fout.detail)
            )
    return [uitkomst[id_] for id_ in dict.fromkeys(ids)]


async def _ontvangers(
    db: AsyncSession, rijen: Sequence[OrganisatieVoorstel], *, behalve: UUID | None
) -> dict[UUID, list[Ontvanger]]:
    """Per proposal who it can be handed to: someone who has logged in before."""
    ids = {rij.id: await proposal_decider_ids(db, rij) - {behalve} for rij in rijen}
    personen = list(
        await db.scalars(
            select(Person)
            .where(
                Person.id.in_(set().union(*ids.values())),
                Person.is_active.is_(True),
                Person.is_agent.is_(False),
                Person.oidc_subject.is_not(None),
            )
            .order_by(Person.naam)
        )
    )
    with unrestricted(db, "does a notification reach them in Mattermost"):
        gekoppeld = set(
            await db.scalars(
                select(MattermostUser.person_id).where(
                    MattermostUser.person_id.in_([p.id for p in personen])
                )
            )
        )
    return {
        id_: [
            Ontvanger(id=p.id, naam=p.naam, mattermost=p.id in gekoppeld)
            for p in personen
            if p.id in wie
        ]
        for id_, wie in ids.items()
    }


async def geef_door(
    db: AsyncSession,
    ids: Sequence[UUID],
    *,
    person_id: UUID | None,
    beheerder: Person | None,
) -> list[VoorstelUitkomst]:
    """Let *person_id* decide on these, or take them back with ``None``."""
    rijen = list(
        await db.scalars(
            select(OrganisatieVoorstel)
            .where(
                OrganisatieVoorstel.id.in_(ids), OrganisatieVoorstel.status == "open"
            )
            .with_for_update()
        )
    )
    kan_naar = await _ontvangers(db, rijen, behalve=beheerder.id if beheerder else None)
    uitkomst = {
        id_: VoorstelUitkomst(id=id_, gelukt=False, reden=NIET_OPEN) for id_ in ids
    }
    nieuw = 0
    for rij in rijen:
        if person_id is not None and person_id not in {p.id for p in kan_naar[rij.id]}:
            uitkomst[rij.id].reden = "Deze persoon kan hier niet over beslissen."
            continue
        uitkomst[rij.id] = VoorstelUitkomst(id=rij.id, gelukt=True)
        if rij.doorgegeven_aan_id == person_id:
            continue
        nieuw += 1
        await log_activity(
            db,
            beheerder,
            None,
            "organisatie_voorstel.doorgegeven"
            if person_id
            else "organisatie_voorstel.teruggehaald",
            details={
                "voorstel_id": str(rij.id),
                "soort": rij.soort,
                "person_id": str(rij.person_id),
                "beslisser_id": str(person_id or rij.doorgegeven_aan_id),
            },
        )
        rij.doorgegeven_aan_id = person_id
    await db.flush()
    if person_id is not None and nieuw:
        wie = beheerder.naam if beheerder else "Een systeembeheerder"
        await NotificationService(db).send(
            NotificationCreate(
                person_id=person_id,
                type=NotificationType.organisatie_voorstellen,
                title=(
                    "1 voorstel om te beoordelen"
                    if nieuw == 1
                    else f"{nieuw} voorstellen om te beoordelen"
                ),
                message=(
                    f"{wie} vraagt je te beslissen over mensen in een eenheid die je "
                    "leidt. Er verandert niets tot je dat doet bij Beheer > Te "
                    "beoordelen."
                ),
            )
        )
    return list(uitkomst.values())


async def trek_in(
    db: AsyncSession, agent: Person, ids: Sequence[UUID]
) -> list[VoorstelUitkomst]:
    """Take back open proposals of this agent: gone, like one that is replaced.

    One of someone else gives the same answer as one that is not there.
    """
    eigen = {
        voorstel.id: voorstel
        for voorstel in await db.scalars(
            select(OrganisatieVoorstel)
            .where(
                OrganisatieVoorstel.id.in_(ids),
                OrganisatieVoorstel.status == "open",
                OrganisatieVoorstel.ingediend_door_id == agent.id,
            )
            .with_for_update()
        )
    }
    for id_, voorstel in eigen.items():
        await log_activity(
            db,
            agent,
            None,
            "organisatie_voorstel.ingetrokken",
            details={
                "voorstel_id": str(id_),
                "soort": voorstel.soort,
                "person_id": str(voorstel.person_id),
                "eenheid_id": str(voorstel.eenheid_id) if voorstel.eenheid_id else None,
            },
        )
        await db.delete(voorstel)
    await db.flush()
    return [
        VoorstelUitkomst(id=id_, gelukt=True)
        if id_ in eigen
        else VoorstelUitkomst(id=id_, gelukt=False, reden=NIET_OPEN)
        for id_ in dict.fromkeys(ids)
    ]


def _met_namen(
    wijzigingen: dict[str, Any] | None, werkgevers: dict[str, str | None]
) -> dict[str, tuple[str | None, str | None]] | None:
    """The changes as the audit log tells them: an employer by name."""
    if wijzigingen is None:
        return None
    return {
        "werkgever" if veld == "werkgever_eenheid_id" else veld: tuple(
            werkgevers.get(w, "onbekend") if w and veld == "werkgever_eenheid_id" else w
            for w in waarden
        )
        for veld, waarden in wijzigingen.items()
    }


async def _kan_inloggen(db: AsyncSession, personen: set[UUID]) -> set[UUID]:
    """Who of these has an account, a role or an address to log in with."""
    return set(
        await db.scalars(
            select(Person.id).where(
                Person.id.in_(personen),
                Person.is_agent.is_(True)
                | Person.oidc_subject.is_not(None)
                | Person.email.is_not(None)
                | Person.id.in_(select(PersonEmail.person_id))
                | Person.id.in_(select(PersonRole.person_id)),
            )
        )
    )


def _geeft_rechten(voorstel: OrganisatieVoorstel, accounts: set[UUID]) -> bool:
    if voorstel.soort == "email_toevoegen":
        # Who logs in with this address gets this profile, with its rights.
        return True
    if voorstel.person_id not in accounts:
        return False
    if voorstel.soort == "plaatsing_wijzigen":
        # A longer period does; who employs someone never gives rights.
        start = voorstel.wijzigingen.get("start_datum")
        eind = voorstel.wijzigingen.get("eind_datum")
        return bool(
            (start and start[1] < start[0])
            or (eind and eind[0] and (eind[1] is None or eind[1] > eind[0]))
        )
    return voorstel.soort in ("plaatsing", "leidinggevende")


async def _andere_plekken(
    db: AsyncSession, rijen: Sequence[OrganisatieVoorstel]
) -> dict[UUID, list[AnderePlek]]:
    """Per proposal where else its person stands, and goes on standing.

    What another open proposal ends does not count: approved together, nothing
    would be left of it.
    """
    gaat_weg = select(OrganisatieVoorstel.plaatsing_id).where(
        OrganisatieVoorstel.status == "open",
        OrganisatieVoorstel.soort.in_(("einde_plaatsing", "plaatsing_verwijderen")),
        OrganisatieVoorstel.plaatsing_id.is_not(None),
    )
    plekken: dict[UUID, list[tuple[UUID, UUID, str]]] = defaultdict(list)
    for person_id, plaatsing_id, eenheid_id, naam in await db.execute(
        select(
            PersonOrganisatieEenheid.person_id,
            PersonOrganisatieEenheid.id,
            OrganisatieEenheid.id,
            OrganisatieEenheid.naam,
        )
        .join(
            OrganisatieEenheid,
            OrganisatieEenheid.id == PersonOrganisatieEenheid.organisatie_eenheid_id,
        )
        .where(
            PersonOrganisatieEenheid.person_id.in_({rij.person_id for rij in rijen}),
            PersonOrganisatieEenheid.not_ended_on(date.today()),
            PersonOrganisatieEenheid.id.not_in(gaat_weg),
        )
        .order_by(OrganisatieEenheid.naam)
    ):
        plekken[person_id].append((plaatsing_id, eenheid_id, naam))
    boven = await get_ancestor_chains(
        db,
        list(
            {rij.eenheid_id for rij in rijen if rij.eenheid_id}
            | {eenheid_id for per in plekken.values() for _, eenheid_id, _ in per}
        ),
    )

    def ligging(plek: UUID, eenheid: UUID | None) -> str:
        if plek == eenheid:
            return "zelfde"
        if eenheid in boven.get(plek, ()):
            return "eronder"
        return "erboven" if plek in boven.get(eenheid, ()) else "elders"

    antwoord = {}
    for rij in rijen:
        # Not the placement this is about, and two in one eenheid are one place.
        ander = {
            eenheid_id: naam
            for plaatsing_id, eenheid_id, naam in plekken[rij.person_id]
            if plaatsing_id != rij.plaatsing_id
        }
        antwoord[rij.id] = [
            AnderePlek(eenheid_naam=naam, ligging=ligging(eenheid_id, rij.eenheid_id))
            for eenheid_id, naam in ander.items()
        ]
    return antwoord


async def lijst(
    db: AsyncSession,
    *,
    status: str,
    perm_ctx: PermissionContext,
    eigen: bool = False,
) -> list[OrganisatieVoorstelResponse]:
    """Proposals in the order they were filed, as far as this person gets them.

    All for a super admin, with *eigen* what someone filed, and otherwise what
    was handed to them.
    """
    beheer = perm_ctx.is_super_admin and not eigen
    vraag = (
        select(OrganisatieVoorstel)
        .where(OrganisatieVoorstel.status == status)
        .options(
            selectinload(OrganisatieVoorstel.person).selectinload(Person.emails),
            selectinload(OrganisatieVoorstel.ingediend_door),
            selectinload(OrganisatieVoorstel.eenheid).selectinload(
                OrganisatieEenheid.parent
            ),
            selectinload(OrganisatieVoorstel.werkgever),
            selectinload(OrganisatieVoorstel.doorgegeven_aan),
        )
        .order_by(OrganisatieVoorstel.created_at.desc())
        .limit(500)
    )
    if eigen:
        vraag = vraag.where(OrganisatieVoorstel.ingediend_door_id == perm_ctx.person_id)
    elif not beheer:
        vraag = vraag.where(
            OrganisatieVoorstel.doorgegeven_aan_id == perm_ctx.person_id
        )
    rijen = [
        rij
        for rij in reversed((await db.scalars(vraag)).all())
        if eigen or await can_decide_on_proposal(db, perm_ctx, rij)
    ]
    kan_naar = (
        await _ontvangers(db, rijen, behalve=perm_ctx.person_id)
        if beheer and status == "open"
        else {}
    )
    accounts = await _kan_inloggen(db, {rij.person_id for rij in rijen})
    leiding = await OrganisatieEenheidRepository(db).get_unit_managers_batch(
        [rij.eenheid_id for rij in rijen if rij.soort in _LEIDING]
    )
    # An employer in a change is an id there: give it its name.
    gewijzigd = {
        UUID(waarde)
        for rij in rijen
        for waarde in (rij.wijzigingen or {}).get("werkgever_eenheid_id", [])
        if waarde
    }
    werkgevers = {
        str(eenheid.id): korte_naam(eenheid)
        for eenheid in await db.scalars(
            select(OrganisatieEenheid).where(OrganisatieEenheid.id.in_(gewijzigd))
        )
    }
    toegelaten = None
    if beheer:
        toegelaten = set(
            await db.scalars(
                select(func.lower(WhitelistEmail.email)).where(
                    func.lower(WhitelistEmail.email).in_(
                        [rij.email for rij in rijen if rij.email]
                    )
                )
            )
        )
    plekken = await _andere_plekken(db, rijen)
    in_dienst = await in_dienst_bij(
        db,
        [
            LossePlek(
                rij.id,
                rij.eenheid_id,
                rij.dienstverband or "in_dienst",
                rij.werkgever_eenheid_id,
            )
            for rij in rijen
            if rij.soort == "plaatsing" and rij.eenheid_id
        ],
    )
    antwoord = []
    for rij in rijen:
        eenheid = rij.eenheid
        antwoord.append(
            OrganisatieVoorstelResponse(
                id=rij.id,
                soort=rij.soort,
                status=rij.status,
                person_id=rij.person_id,
                person_naam=rij.person.naam,
                person_email=rij.person.default_email,
                person_functie=rij.person.functie,
                eenheid_id=rij.eenheid_id,
                eenheid_naam=eenheid.naam if eenheid else None,
                eenheid_onder=eenheid.parent.naam
                if eenheid and eenheid.parent
                else None,
                plaatsing_id=rij.plaatsing_id,
                dienstverband=rij.dienstverband,
                werkgever_eenheid_id=rij.werkgever_eenheid_id,
                in_dienst_bij=in_dienst.get(rij.id),
                functietitel=rij.functietitel,
                functie=rij.functie,
                naam=rij.naam,
                email=rij.email,
                datum=rij.datum,
                eind_datum=rij.eind_datum,
                wijzigingen=_met_namen(rij.wijzigingen, werkgevers),
                andere_leidinggevenden=[
                    p.naam
                    for p in leiding.get(rij.eenheid_id, [])
                    if p.id != rij.person_id
                ]
                if rij.soort in _LEIDING
                else [],
                andere_plekken=plekken[rij.id],
                geeft_rechten=_geeft_rechten(rij, accounts),
                op_toegangslijst=rij.email in toegelaten
                if rij.email and toegelaten is not None
                else None,
                ligt_bij=Beslisser.model_validate(rij.doorgegeven_aan)
                if beheer
                and rij.doorgegeven_aan
                and rij.doorgegeven_aan_id != perm_ctx.person_id
                else None,
                kan_naar=kan_naar.get(rij.id, []),
                toelichting=rij.toelichting,
                bron_url=rij.bron_url,
                ingediend_door=rij.ingediend_door.naam if rij.ingediend_door else None,
                created_at=rij.created_at,
                besloten_op=rij.besloten_op,
            )
        )
    return antwoord
