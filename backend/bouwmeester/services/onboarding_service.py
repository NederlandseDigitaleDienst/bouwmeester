"""Onboarding into Mattermost: put people in the teams and channels that go
with their eenheden and samenwerkingsverbanden.

``sync_mattermost`` is idempotent: it adds what is missing, counts what is
already there, and never removes anyone (a placement that ends is left to a
human for now). It runs after a placement is approved, after a Mattermost
account is linked, after someone joins a samenwerkingsverband, and from an
admin button. A failure never breaks the request that triggered it.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.mattermost_lidmaatschap import MattermostLidmaatschap
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.repositories.org_tree import get_ancestor_ids
from bouwmeester.services.activity_service import ActivityService

logger = logging.getLogger(__name__)


@dataclass
class SyncResultaat:
    toegevoegd: list[str] = field(default_factory=list)
    al_lid: list[str] = field(default_factory=list)
    mislukt: list[str] = field(default_factory=list)
    reden: str | None = None


async def vereiste_lidmaatschappen(
    db: AsyncSession, person_id: UUID
) -> dict[str, list[str]]:
    """team_id -> channel ids, from the person's current placements and
    samenwerkingsverband memberships."""
    today = date.today()
    eenheid_ids = set(
        (
            await db.execute(
                select(PersonOrganisatieEenheid.organisatie_eenheid_id).where(
                    PersonOrganisatieEenheid.person_id == person_id,
                    PersonOrganisatieEenheid.start_datum <= today,
                    or_(
                        PersonOrganisatieEenheid.eind_datum.is_(None),
                        PersonOrganisatieEenheid.eind_datum >= today,
                    ),
                )
            )
        ).scalars()
    )
    svb_ids = set(
        (
            await db.execute(
                select(PersoonSamenwerkingsverband.samenwerkingsverband_id).where(
                    PersoonSamenwerkingsverband.person_id == person_id,
                    PersoonSamenwerkingsverband.start_datum <= today,
                    or_(
                        PersoonSamenwerkingsverband.eind_datum.is_(None),
                        PersoonSamenwerkingsverband.eind_datum >= today,
                    ),
                )
            )
        ).scalars()
    )
    boven = await get_ancestor_ids(db, list(eenheid_ids)) if eenheid_ids else set()

    rows = (
        (
            await db.execute(
                select(MattermostLidmaatschap).where(
                    or_(
                        MattermostLidmaatschap.scope_id.in_(eenheid_ids | boven),
                        MattermostLidmaatschap.scope_id.in_(svb_ids),
                    )
                )
            )
        )
        .scalars()
        .all()
        if eenheid_ids or svb_ids
        else []
    )
    vereist: dict[str, list[str]] = {}
    for row in rows:
        if row.scope_type == "eenheid":
            direct = row.scope_id in eenheid_ids
            if not direct and not (row.met_subeenheden and row.scope_id in boven):
                continue
        elif row.scope_type == "samenwerkingsverband":
            if row.scope_id not in svb_ids:
                continue
        else:
            continue
        kanalen = vereist.setdefault(row.team_id, [])
        for ch in row.channel_ids or []:
            if ch not in kanalen:
                kanalen.append(ch)
    return vereist


async def koppel_op_email(
    db: AsyncSession, svc, person: Person
) -> MattermostUser | None:
    """Link a Mattermost account found by the person's verified login email.

    ``Person.oidc_email`` is only ever set from an address the identity
    provider verified (see ``core/auth.get_or_create_person``). The address on
    the Mattermost side has to be verified as well, or someone could register
    with a colleague's address; otherwise only the link code links.
    """
    if not person.oidc_email:
        return None
    mm = await svc.get_user_by_email(person.oidc_email)
    if not mm or not mm.get("id"):
        return None
    if not await svc.login_email_is_verified(mm):
        logger.info("Niet op e-mail gekoppeld: Mattermost verifieert adressen niet")
        return None
    repo = MattermostUserRepository(db)
    if await repo.get_by_mattermost_user_id(mm["id"]) is not None:
        return None
    try:
        async with db.begin_nested():
            return await repo.create_mapping(
                person_id=person.id,
                mattermost_user_id=mm["id"],
                mattermost_username=str(mm.get("username") or ""),
            )
    except IntegrityError:
        return None


async def sync_mattermost(
    db: AsyncSession,
    person: Person,
    *,
    actor_id: UUID | None = None,
    toon_privekanalen: bool = True,
) -> SyncResultaat:
    """Add the person to every team and channel their units ask for.

    ``toon_privekanalen=False`` when the result goes to someone else: the name
    of a private channel often names a casus.
    """
    from bouwmeester.services.mattermost_service import MattermostService

    resultaat = SyncResultaat()
    vereist = await vereiste_lidmaatschappen(db, person.id)
    if not vereist:
        resultaat.reden = "Er horen geen Mattermost-teams bij je eenheden."
        return resultaat

    svc = MattermostService(db)
    try:
        return await _voeg_toe(
            db, svc, person, vereist, resultaat, actor_id, toon_privekanalen
        )
    finally:
        await svc.close()


async def _voeg_toe(
    db: AsyncSession,
    svc,
    person: Person,
    vereist: dict[str, list[str]],
    resultaat: SyncResultaat,
    actor_id: UUID | None,
    toon_privekanalen: bool,
) -> SyncResultaat:
    from bouwmeester.services.mattermost_service import MattermostUnavailableError

    if not await svc.is_enabled():
        resultaat.reden = "Mattermost staat uit."
        return resultaat

    repo = MattermostUserRepository(db)
    mm_user = await repo.get_by_person_id(person.id)
    if mm_user is None:
        mm_user = await koppel_op_email(db, svc, person)
    if mm_user is None:
        resultaat.reden = "Je Mattermost-account is nog niet gekoppeld."
        return resultaat

    teams = await svc.teams_info()
    for team_id, kanalen in vereist.items():
        team_naam = (teams.get(team_id) or {}).get("display_name") or team_id
        try:
            lid = await svc.is_team_member(team_id, mm_user.mattermost_user_id)
        except MattermostUnavailableError:
            resultaat.mislukt.append(team_naam)
            continue
        if lid:
            resultaat.al_lid.append(team_naam)
        elif await svc.add_team_member(team_id, mm_user.mattermost_user_id):
            resultaat.toegevoegd.append(team_naam)
        else:
            resultaat.mislukt.append(team_naam)
            continue
        for channel_id in kanalen:
            kanaal = await svc.get_channel(channel_id)
            naam = (kanaal or {}).get("display_name") or channel_id
            # Unknown counts as private: the name is then only an id anyway.
            if not toon_privekanalen and (kanaal or {}).get("type") != "O":
                naam = "Privékanaal"
            try:
                # Adding a member again succeeds too, so ask first: otherwise
                # every run reports the same channels as new.
                lid = await svc.is_channel_member(
                    channel_id, mm_user.mattermost_user_id
                )
            except MattermostUnavailableError:
                resultaat.mislukt.append(f"{team_naam} / {naam}")
                continue
            if lid:
                resultaat.al_lid.append(f"{team_naam} / {naam}")
            elif await svc.add_channel_member(channel_id, mm_user.mattermost_user_id):
                resultaat.toegevoegd.append(f"{team_naam} / {naam}")
            else:
                resultaat.mislukt.append(f"{team_naam} / {naam}")

    try:
        await ActivityService(db).log_event(
            "mattermost.onboarding_sync",
            actor_id=actor_id,
            details={
                "person_id": str(person.id),
                "toegevoegd": resultaat.toegevoegd,
                "mislukt": resultaat.mislukt,
            },
        )
    except Exception:  # noqa: BLE001 - logging must not undo the sync
        logger.exception("Kon de Mattermost-sync niet loggen")
    return resultaat


async def sync_mattermost_stil(
    db: AsyncSession, person_id: UUID, *, actor_id: UUID | None = None
) -> None:
    """Run the sync as a side effect: log failures, never raise."""
    try:
        person = await db.get(Person, person_id)
        if person is None:
            return
        async with db.begin_nested():
            await sync_mattermost(db, person, actor_id=actor_id)
    except Exception:  # noqa: BLE001 - a side effect must not fail the request
        logger.exception("Mattermost-sync voor %s mislukt", person_id)
