"""Proposals of the organisation agent: filing, checking and carrying out.

The agent may not touch people who can log in, because a placement or a manager
gives rights.  It files those changes here, and a super admin decides.  Carrying
one out goes through the function of the ordinary route, as the person who
approves: the same guards, audit line and Mattermost onboarding as by hand.
"""

from collections.abc import Sequence
from datetime import UTC, date, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.api.routes.organisatie import update_organisatie
from bouwmeester.api.routes.people import (
    add_person_organisatie,
    update_person,
    update_person_organisatie,
)
from bouwmeester.core.org_context import OrgContext
from bouwmeester.core.permissions import PermissionContext
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.organisatie_voorstel import OrganisatieVoorstel
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.schema.notification import NotificationType
from bouwmeester.schema.organisatie_eenheid import OrganisatieEenheidUpdate
from bouwmeester.schema.organisatie_voorstel import (
    OrganisatieVoorstelCreate,
    OrganisatieVoorstelResponse,
    VoorstelUitkomst,
)
from bouwmeester.schema.person import (
    PersonOrganisatieCreate,
    PersonOrganisatieUpdate,
    PersonUpdate,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.sync_notifications import notify_super_admins

NIET_OPEN = "Dit voorstel staat niet meer open."


async def _nu(db: AsyncSession, voorstel: OrganisatieVoorstel) -> str | None:
    """What the proposal replaces, as it is now."""
    if voorstel.soort == "functie":
        return await db.scalar(
            select(Person.functie).where(Person.id == voorstel.person_id)
        )
    if voorstel.soort == "leidinggevende":
        manager = await OrganisatieEenheidRepository(db).get_current_manager_id(
            voorstel.eenheid_id
        )
        return str(manager) if manager else None
    return None


async def _controleer(db: AsyncSession, voorstel: OrganisatieVoorstel) -> None:
    """Whether the proposal makes sense now: when filed, and again on approval."""
    persoon = await db.get(Person, voorstel.person_id)
    if persoon is None or not persoon.is_active:
        raise HTTPException(404, "Deze persoon bestaat niet of is niet meer actief.")
    if persoon.is_agent:
        raise HTTPException(400, "Een voorstel gaat niet over een agent.")
    if voorstel.soort == "einde_plaatsing":
        plaatsing = await db.get(PersonOrganisatieEenheid, voorstel.plaatsing_id)
        if plaatsing is None or plaatsing.person_id != voorstel.person_id:
            raise HTTPException(404, "Deze persoon heeft die plaatsing niet.")
        if voorstel.datum < plaatsing.start_datum:
            raise HTTPException(400, "De laatste dag ligt voor het begin.")
        if plaatsing.eind_datum and plaatsing.eind_datum <= voorstel.datum:
            raise HTTPException(409, "Deze plaatsing is al beëindigd.")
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
    nieuw = {"functie": voorstel.functie, "leidinggevende": str(voorstel.person_id)}
    if nieuw.get(voorstel.soort, "") == await _nu(db, voorstel):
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
        try:
            await _controleer(db, voorstel)
        except HTTPException as fout:
            raise HTTPException(
                fout.status_code, f"Voorstel {nummer}: {fout.detail}"
            ) from fout
        voorstel.was = await _nu(db, voorstel)
        if voorstel.soort == "plaatsing" and voorstel.dienstverband is None:
            voorstel.dienstverband = "in_dienst"
        if voorstel.soort == "einde_plaatsing":
            plaatsing = await db.get(PersonOrganisatieEenheid, voorstel.plaatsing_id)
            voorstel.eenheid_id = plaatsing.organisatie_eenheid_id
        # An eenheid has one manager and a person one functie, so those replace
        # an open proposal for someone else or something else too.
        zelfde = [
            OrganisatieVoorstel.status == "open",
            OrganisatieVoorstel.soort == voorstel.soort,
            OrganisatieVoorstel.ingediend_door_id == agent.id,
        ]
        if voorstel.soort != "leidinggevende":
            zelfde.append(OrganisatieVoorstel.person_id == voorstel.person_id)
        if voorstel.soort in ("plaatsing", "leidinggevende"):
            zelfde.append(OrganisatieVoorstel.eenheid_id == voorstel.eenheid_id)
        if voorstel.soort == "einde_plaatsing":
            zelfde.append(OrganisatieVoorstel.plaatsing_id == voorstel.plaatsing_id)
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
        .where(OrganisatieVoorstel.status == "open")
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
    if await _nu(db, voorstel) != voorstel.was:
        raise HTTPException(409, "Dit is intussen gewijzigd.")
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
                start_datum=voorstel.datum,
            ),
            **wie,
        )
    elif voorstel.soort == "einde_plaatsing":
        await update_person_organisatie(
            voorstel.person_id,
            voorstel.plaatsing_id,
            PersonOrganisatieUpdate(eind_datum=voorstel.datum),
            **wie,
        )
    elif voorstel.soort == "functie":
        await update_person(
            voorstel.person_id,
            PersonUpdate(functie=voorstel.functie),
            person=voorstel.person,
            **wie,
        )
    else:
        await update_organisatie(
            voorstel.eenheid_id,
            OrganisatieEenheidUpdate(
                manager_id=voorstel.person_id, wijzig_datum=voorstel.datum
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
    """Approve or reject a series.  One that fails stays open, the rest goes on."""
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


async def _kan_inloggen(db: AsyncSession, personen: set[UUID]) -> set[UUID]:
    """Who of these has an account, a role or an address to log in with."""
    return set(
        await db.scalars(
            select(Person.id).where(
                Person.id.in_(personen),
                Person.oidc_subject.is_not(None)
                | Person.email.is_not(None)
                | Person.id.in_(select(PersonEmail.person_id))
                | Person.id.in_(select(PersonRole.person_id)),
            )
        )
    )


async def lijst(
    db: AsyncSession, *, status: str, ingediend_door_id: UUID | None
) -> list[OrganisatieVoorstelResponse]:
    """Proposals in the order they were filed; *ingediend_door_id* narrows it."""
    vraag = (
        select(OrganisatieVoorstel)
        .where(OrganisatieVoorstel.status == status)
        .options(
            selectinload(OrganisatieVoorstel.person).selectinload(Person.emails),
            selectinload(OrganisatieVoorstel.ingediend_door),
            selectinload(OrganisatieVoorstel.eenheid).selectinload(
                OrganisatieEenheid.parent
            ),
        )
        .order_by(OrganisatieVoorstel.created_at.desc())
        .limit(500)
    )
    if ingediend_door_id is not None:
        vraag = vraag.where(OrganisatieVoorstel.ingediend_door_id == ingediend_door_id)
    rijen = list(reversed((await db.scalars(vraag)).all()))
    accounts = await _kan_inloggen(db, {rij.person_id for rij in rijen})
    leiding = await OrganisatieEenheidRepository(db).get_unit_managers_batch(
        [rij.eenheid_id for rij in rijen if rij.soort == "leidinggevende"]
    )
    antwoord = []
    for rij in rijen:
        eenheid, manager = rij.eenheid, leiding.get(rij.eenheid_id)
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
                functie=rij.functie,
                datum=rij.datum,
                huidige_leidinggevende=manager.naam
                if manager and rij.soort == "leidinggevende"
                else None,
                geeft_rechten=rij.soort in ("plaatsing", "leidinggevende")
                and rij.person_id in accounts,
                toelichting=rij.toelichting,
                bron_url=rij.bron_url,
                ingediend_door=rij.ingediend_door.naam if rij.ingediend_door else None,
                created_at=rij.created_at,
                besloten_op=rij.besloten_op,
            )
        )
    return antwoord
