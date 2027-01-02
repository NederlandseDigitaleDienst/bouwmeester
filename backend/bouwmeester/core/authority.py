"""Authority over grants: who may change who has access to what.

Every decision about handing out or changing access lives here: placing
people in an eenheid, naming a manager, moving an eenheid, assigning roles,
editing someone's identity, and granting roles on a resource.  Routes and
services call these guards instead of composing their own checks.

Two layers sit below this module: ``core.permissions`` resolves what a
person holds (roles and permissions per eenheid) and ``core.org_context``
decides what a person can see.  Seeing an eenheid never implies authority
over it.

Inheritance rule: a role held on an eenheid also applies to every eenheid
below it.  "Effective on E" therefore means: held as a system role, or held
on E or on any ancestor of E.
"""

from __future__ import annotations

from collections.abc import Awaitable
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.permissions import (
    RESOURCE_ROLE_PERMISSIONS,
    PermissionContext,
    check_resource_permission,
)
from bouwmeester.models.organisatie_eenheid import (
    INTERNAL_EENHEID_TYPES,
    OrganisatieEenheid,
)
from bouwmeester.models.organisatie_voorstel import OrganisatieVoorstel
from bouwmeester.models.person import Person
from bouwmeester.models.person_email import PersonEmail
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.role import ORGANISATION_AGENT_ROLE, PersonRole, Role
from bouwmeester.repositories.org_tree import (
    get_membership_ids,
    get_self_and_ancestor_ids,
    get_subtree_ids,
)
from bouwmeester.repositories.resource_scope import get_authority_eenheid_ids

# Roles that make someone responsible for the members of an eenheid (and
# of everything below it).
MEMBER_MANAGER_ROLES = frozenset({"unit_manager", "ministry_admin"})


def _forbidden(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


# ---------------------------------------------------------------------------
# Rights on an eenheid
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class EenheidRights:
    """Roles and permissions a person effectively holds on one eenheid."""

    roles: frozenset[str]
    permissions: frozenset[str]
    is_super_admin: bool

    def has(self, perm: str) -> bool:
        return self.is_super_admin or perm in self.permissions

    def has_role(self, *roles: str) -> bool:
        return self.is_super_admin or bool(self.roles & set(roles))


async def rights_on_eenheid(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    eenheid_id: UUID,
    *,
    include_system_roles: bool = True,
) -> EenheidRights:
    """Resolve what *perm_ctx* may do on *eenheid_id*, inheriting downward.

    ``include_system_roles=False`` leaves out system roles other than
    super_admin, for decisions that belong to the organisation rather than
    to platform operators (who manages whom).
    """
    if perm_ctx.is_super_admin:
        return EenheidRights(frozenset(), frozenset(), is_super_admin=True)

    roles: set[str] = set(perm_ctx.system_roles) if include_system_roles else set()
    permissions: set[str] = (
        set(perm_ctx.system_permissions) if include_system_roles else set()
    )
    for eid in await get_self_and_ancestor_ids(db, eenheid_id):
        roles.update(perm_ctx.scoped_roles.get(eid, ()))
        permissions |= perm_ctx.scoped_permissions.get(eid, set())
    return EenheidRights(frozenset(roles), frozenset(permissions), False)


async def require_permission_on_eenheid(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    perm: str,
    eenheid_id: UUID,
) -> None:
    """403 unless *perm* is effective on *eenheid_id* (not just anywhere)."""
    rights = await rights_on_eenheid(db, perm_ctx, eenheid_id)
    if not rights.has(perm):
        raise _forbidden("Onvoldoende rechten voor deze organisatie-eenheid")


# ---------------------------------------------------------------------------
# Managing members
# ---------------------------------------------------------------------------


async def can_manage_members(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    eenheid_id: UUID,
) -> bool:
    """True if the person manages *eenheid_id* or one of its ancestors."""
    rights = await rights_on_eenheid(db, perm_ctx, eenheid_id)
    return rights.has_role(*MEMBER_MANAGER_ROLES)


async def member_manager_ids(db: AsyncSession, eenheid_id: UUID) -> set[UUID]:
    """People who may decide about the members of *eenheid_id*.

    Everyone holding a manager role on the eenheid or on any eenheid above
    it: the same set ``can_manage_members`` lets through.
    """
    from datetime import date

    chain = await get_self_and_ancestor_ids(db, eenheid_id)
    today = date.today()
    result = await db.execute(
        select(PersonRole.person_id).where(
            PersonRole.organisatie_eenheid_id.in_(chain),
            PersonRole.role_id.in_(MEMBER_MANAGER_ROLES),
            PersonRole.active_on(today),
        )
    )
    return set(result.scalars().all())


def managed_eenheid_ids(perm_ctx: PermissionContext) -> list[UUID]:
    """Eenheden on which the person holds a manager role directly."""
    return [
        eid
        for eid, roles in perm_ctx.scoped_roles.items()
        if MEMBER_MANAGER_ROLES & set(roles)
    ]


async def managed_subtree_ids(
    db: AsyncSession, perm_ctx: PermissionContext
) -> set[UUID] | None:
    """Eenheden whose members the person manages; ``None`` means all."""
    if perm_ctx.is_super_admin:
        return None
    return await get_subtree_ids(db, managed_eenheid_ids(perm_ctx))


async def is_account(db: AsyncSession, person: Person) -> bool:
    """True if *person* can act in Bouwmeester (as opposed to a contact).

    Accounts are people who have logged in, agents, and anyone holding a
    role.  Contacts are records that others maintain about external people.
    """
    if person.oidc_subject is not None or person.is_agent:
        return True
    has_role = await db.scalar(
        select(PersonRole.id).where(PersonRole.person_id == person.id).limit(1)
    )
    return has_role is not None


async def has_address(db: AsyncSession, person: Person) -> bool:
    """True if someone can become *person* by logging in with an address."""
    return person.email is not None or bool(
        await db.scalar(
            select(PersonEmail.id).where(PersonEmail.person_id == person.id).limit(1)
        )
    )


async def has_access_waiting(db: AsyncSession, person: Person) -> bool:
    """True if whoever logs in as *person* gets to see something by it.

    A place inside the organisation, a role on something, or a place in a
    samenwerkingsverband that opens channels and photos.  Being the contact of
    a lead or an opdracht gives nothing.
    """
    # A placement that has yet to begin counts as well.
    if await db.scalar(
        select(PersonOrganisatieEenheid.id)
        .join(
            OrganisatieEenheid,
            OrganisatieEenheid.id == PersonOrganisatieEenheid.organisatie_eenheid_id,
        )
        .where(
            PersonOrganisatieEenheid.person_id == person.id,
            or_(
                PersonOrganisatieEenheid.eind_datum.is_(None),
                PersonOrganisatieEenheid.eind_datum >= date.today(),
            ),
            OrganisatieEenheid.type.in_(INTERNAL_EENHEID_TYPES),
        )
        .limit(1)
    ):
        return True
    if await db.scalar(
        select(ResourcePermission.id)
        .where(
            ResourcePermission.person_id == person.id,
            or_(
                ResourcePermission.resource_type.not_in(("lead", "opdracht")),
                ResourcePermission.rol == "eigenaar",
            ),
        )
        .limit(1)
    ):
        return True
    svbs = await db.scalars(
        select(PersoonSamenwerkingsverband.samenwerkingsverband_id).where(
            PersoonSamenwerkingsverband.person_id == person.id
        )
    )
    for svb_id in svbs.all():
        if await svb_gives_access(db, svb_id):
            return True
    return False


def updates_organisation(perm_ctx: PermissionContext) -> bool:
    """True for the agent that keeps the organisation up to date.

    It may change the tree everywhere, without managing any of it.  It never
    hands out a role, names a manager or touches someone who can log in.
    """
    return ORGANISATION_AGENT_ROLE in perm_ctx.system_roles


async def _require_cannot_log_in(db: AsyncSession, person: Person) -> None:
    """Guard what the organisation agent does to a person.

    The same line as for the syncs (``services/syncs/persons.py``): a placement
    gives rights, and an address is enough to log in with later.
    """
    if await is_account(db, person) or await has_address(db, person):
        raise _forbidden(
            "Een agent wijzigt niets aan iemand met een account of e-mailadres. "
            "Dien een voorstel in bij /api/organisatie-voorstellen."
        )


async def require_can_place(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person,
    eenheid: OrganisatieEenheid,
    *,
    ending: bool = False,
) -> None:
    """Guard creating, changing or ending a placement of *person* in *eenheid*.

    A placement of an account grants access (implicit viewer, visibility of
    the eenheid and its ancestors), so only a manager of the eenheid or of
    an ancestor may create or change it; everyone else files a placement
    request.  Ending your own placement only gives access up, so that is
    always allowed.

    Placing a contact is ordinary contact administration (a counterpart at a
    gemeente) and stays open to ``people:update``.  Not inside the organisation
    when the contact has an address: whoever logs in with it gets the place.
    """
    if updates_organisation(perm_ctx) and not perm_ctx.is_super_admin:
        await _require_cannot_log_in(db, person)
        return
    if ending and person.id == perm_ctx.person_id:
        return
    if await can_manage_members(db, perm_ctx, eenheid.id):
        return
    if (
        perm_ctx.has_permission("people:update")
        and not await is_account(db, person)
        and (
            ending
            or eenheid.type not in INTERNAL_EENHEID_TYPES
            or not await has_address(db, person)
        )
    ):
        return
    # Linking your own staff to an external organisation (a detachering) is
    # the person's manager's call: it grants nothing inside the organisation.
    if eenheid.type not in INTERNAL_EENHEID_TYPES and await _manages_person(
        db, perm_ctx, person
    ):
        return
    ask = await _who_decides(db, eenheid)
    if ending:
        raise _forbidden(
            "Alleen de persoon zelf of een leidinggevende kan deze plaatsing "
            f"beëindigen. {ask}"
        )
    if person.id == perm_ctx.person_id:
        raise _forbidden(
            f"Je kunt jezelf niet in {eenheid.naam} plaatsen. Dien een "
            "plaatsingsverzoek in; een leidinggevende beslist."
        )
    raise _forbidden(
        f"Alleen een leidinggevende kan iemand in {eenheid.naam} plaatsen. {ask}"
    )


async def is_allowed(guard: Awaitable[None]) -> bool:
    """Ask a ``require_can_*`` guard instead of obeying it, to show a button."""
    try:
        await guard
    except HTTPException as exc:
        if exc.status_code != status.HTTP_403_FORBIDDEN:
            raise
        return False
    return True


async def can_place_somewhere(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person
) -> bool:
    """True if there can be an eenheid ``require_can_place`` lets through."""
    if perm_ctx.is_super_admin:
        return True
    if not perm_ctx.has_permission("people:update"):
        return False
    if updates_organisation(perm_ctx):
        return await is_allowed(_require_cannot_log_in(db, person))
    return bool(managed_eenheid_ids(perm_ctx)) or not await is_account(db, person)


async def _who_decides(db: AsyncSession, eenheid: OrganisatieEenheid) -> str:
    """A sentence naming whom to ask about members of *eenheid*."""
    ids = await member_manager_ids(db, eenheid.id)
    names = sorted(
        (await db.scalars(select(Person.naam).where(Person.id.in_(ids)))).all()
    )
    if not names:
        return "Vraag het aan een systeembeheerder."
    if len(names) == 1:
        return f"Vraag het aan {names[0]}."
    return f"Vraag het aan {', '.join(names[:-1])} of {names[-1]}."


async def require_can_decide_placement_request(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    requester_id: UUID,
    eenheid_id: UUID,
) -> None:
    """Guard approving, denying or redirecting a placement request."""
    if perm_ctx.is_super_admin:
        return
    if requester_id == perm_ctx.person_id:
        raise _forbidden("Je kunt niet over je eigen verzoek beslissen")
    if not await can_manage_members(db, perm_ctx, eenheid_id):
        raise _forbidden("Geen bevoegdheid")


# What is about one placement, which whoever leads the eenheid can also do by hand.
_PLACEMENT_PROPOSALS = frozenset(
    {
        "plaatsing",
        "plaatsing_wijzigen",
        "einde_plaatsing",
        "plaatsing_verwijderen",
    }
)


async def proposal_decider_ids(
    db: AsyncSession, voorstel: OrganisatieVoorstel
) -> set[UUID]:
    """Who a super admin may hand this proposal to.

    Handing over gives nobody a right they lack: only who manages the eenheid,
    and never the person it is about.
    """
    if voorstel.soort not in _PLACEMENT_PROPOSALS or voorstel.eenheid_id is None:
        return set()
    return await member_manager_ids(db, voorstel.eenheid_id) - {voorstel.person_id}


async def can_decide_on_proposal(
    db: AsyncSession, perm_ctx: PermissionContext, voorstel: OrganisatieVoorstel
) -> bool:
    """A super admin, or whom it was handed to for as long as they manage it."""
    if perm_ctx.is_super_admin:
        return True
    return (
        perm_ctx.person_id is not None
        and voorstel.doorgegeven_aan_id == perm_ctx.person_id
        and perm_ctx.person_id in await proposal_decider_ids(db, voorstel)
    )


# ---------------------------------------------------------------------------
# Structure of the tree
# ---------------------------------------------------------------------------


async def _eenheid_type(db: AsyncSession, eenheid_id: UUID | None) -> str | None:
    if eenheid_id is None:
        return None
    return await db.scalar(
        select(OrganisatieEenheid.type).where(OrganisatieEenheid.id == eenheid_id)
    )


async def _has_internal_descendant(db: AsyncSession, eenheid_id: UUID) -> bool:
    below = await get_subtree_ids(db, [eenheid_id]) - {eenheid_id}
    if not below:
        return False
    hit = await db.scalar(
        select(OrganisatieEenheid.id)
        .where(
            OrganisatieEenheid.id.in_(below),
            OrganisatieEenheid.type.in_(INTERNAL_EENHEID_TYPES),
        )
        .limit(1)
    )
    return hit is not None


async def require_can_move_eenheid(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    eenheid: OrganisatieEenheid,
    *,
    new_parent_id: UUID | None,
    new_type: str,
) -> None:
    """Guard moving an eenheid or changing it between internal and external.

    Whoever manages a parent manages everything below it, and members see
    all their ancestors.  So when the internal organisation is involved
    (before or after, the eenheid, its parent or anything below it), the
    caller must manage the eenheid itself and the new parent.  Detaching
    into a new root is super_admin-only.  External organisations without
    internal parts can be arranged freely by anyone allowed to edit them.
    """
    if perm_ctx.is_super_admin:
        return
    if new_parent_id == eenheid.parent_id and new_type == eenheid.type:
        return
    involved = {
        eenheid.type,
        new_type,
        await _eenheid_type(db, eenheid.parent_id),
        await _eenheid_type(db, new_parent_id),
    }
    if not involved & INTERNAL_EENHEID_TYPES and not await _has_internal_descendant(
        db, eenheid.id
    ):
        return
    anywhere = updates_organisation(perm_ctx)
    if not anywhere and not await can_manage_members(db, perm_ctx, eenheid.id):
        raise _forbidden(
            "Alleen een leidinggevende van deze eenheid kan hem verplaatsen "
            "of van soort veranderen"
        )
    if new_parent_id == eenheid.parent_id:
        return
    if new_parent_id is None:
        raise _forbidden("Alleen systeembeheerders maken een losse eenheid")
    if not anywhere and not await can_manage_members(db, perm_ctx, new_parent_id):
        raise _forbidden(
            "Alleen een leidinggevende van de nieuwe bovenliggende eenheid kan "
            "hier een eenheid onder hangen"
        )


async def require_can_dissolve_eenheid(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    eenheid: OrganisatieEenheid,
    *,
    has_manager: bool,
    in_use: bool,
) -> None:
    """Guard dissolving an eenheid (``geldig_tot``).

    Dissolving ends the manager's role, so that needs the same authority as
    removing the manager.  An internal eenheid is only dissolved by someone
    who manages it, or by the organisation agent once nothing hangs on it
    (*in_use*: people or sub-eenheden).
    """
    if perm_ctx.is_super_admin:
        return
    if updates_organisation(perm_ctx):
        if in_use:
            raise _forbidden(
                "Een agent heft alleen een eenheid op zonder mensen en subeenheden"
            )
    elif eenheid.type in INTERNAL_EENHEID_TYPES and not await can_manage_members(
        db, perm_ctx, eenheid.id
    ):
        raise _forbidden("Alleen een leidinggevende kan deze eenheid opheffen")
    if has_manager:
        await require_can_set_manager(
            db, perm_ctx, eenheid_id=eenheid.id, new_manager_id=None
        )


# ---------------------------------------------------------------------------
# Roles
# ---------------------------------------------------------------------------


async def _role_rank(db: AsyncSession, role_ids: set[str]) -> int:
    if not role_ids:
        return 0
    ranks = await db.scalars(select(Role.rank).where(Role.id.in_(role_ids)))
    return max(ranks, default=0)


async def _require_role_authority(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    role: Role,
    eenheid_id: UUID | None,
) -> None:
    """Guard granting or revoking *role* on *eenheid_id*, whoever it is for.

    System roles are super_admin-only.  Otherwise ``people:assign_role``
    must be effective on the eenheid through an organisational role
    (platform_admin operates the platform, it does not staff the
    organisation), and *role* must rank below the caller's highest role
    there.
    """
    if perm_ctx.is_super_admin:
        return
    if eenheid_id is None:
        raise _forbidden("Alleen systeembeheerders kennen systeemrollen toe")
    rights = await rights_on_eenheid(
        db, perm_ctx, eenheid_id, include_system_roles=False
    )
    if not rights.has("people:assign_role"):
        raise _forbidden("Geen bevoegdheid om rollen toe te kennen in deze eenheid")
    if role.rank >= await _role_rank(db, set(rights.roles)):
        raise _forbidden("Je kunt geen rol toekennen op of boven je eigen niveau")


async def require_can_assign_role(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    role: Role,
    eenheid_id: UUID | None,
    target_person_id: UUID,
) -> None:
    """Guard granting *role* to a person: authority, and never to yourself."""
    if not perm_ctx.is_super_admin and target_person_id == perm_ctx.person_id:
        raise _forbidden("Je kunt jezelf geen rol toekennen")
    await _require_role_authority(db, perm_ctx, role=role, eenheid_id=eenheid_id)


async def require_can_revoke_role(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    assignment: PersonRole,
) -> None:
    """Guard ending a role assignment.

    Giving up one of your own roles is always allowed, except your own
    super_admin role (that would lock the platform out of its last admin).
    """
    if assignment.person_id == perm_ctx.person_id:
        if assignment.role_id == "super_admin":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Je kunt je eigen systeembeheerder-rol niet intrekken",
            )
        return
    role = await db.get(Role, assignment.role_id)
    if role is None:
        raise _forbidden("Onbekende rol")
    await _require_role_authority(
        db, perm_ctx, role=role, eenheid_id=assignment.organisatie_eenheid_id
    )


async def require_can_set_manager(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    eenheid_id: UUID,
    new_manager_id: UUID | None,
) -> None:
    """Guard naming or clearing the manager of an eenheid.

    Both change who holds the ``unit_manager`` role, so they follow the same
    rules as assigning or revoking that role directly.  ``None`` takes one off.
    """
    role = await db.get(Role, "unit_manager")
    if role is None:  # pragma: no cover - seeded by migrations
        raise _forbidden("Rol unit_manager ontbreekt")
    if new_manager_id is None:
        await _require_role_authority(db, perm_ctx, role=role, eenheid_id=eenheid_id)
    else:
        await require_can_assign_role(
            db,
            perm_ctx,
            role=role,
            eenheid_id=eenheid_id,
            target_person_id=new_manager_id,
        )


async def require_can_create_eenheid(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    parent_id: UUID | None,
    manager_id: UUID | None,
) -> None:
    """Guard creating an eenheid.

    Creating is free (stakeholder eenheden live anywhere): a new eenheid
    has no members, so it grants nobody anything.  Naming a manager does,
    and the new eenheid inherits its parent's rights, so the parent decides.
    """
    if manager_id is None or perm_ctx.is_super_admin:
        return
    if parent_id is None:
        raise _forbidden("Alleen systeembeheerders benoemen hier een leidinggevende")
    await require_can_set_manager(
        db, perm_ctx, eenheid_id=parent_id, new_manager_id=manager_id
    )


# ---------------------------------------------------------------------------
# Person records
# ---------------------------------------------------------------------------


async def _manages_person(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person
) -> bool:
    """True if the caller manages one of the eenheden *person* is placed in."""
    for eenheid_id in await get_membership_ids(db, person.id):
        if await can_manage_members(db, perm_ctx, eenheid_id):
            return True
    return False


async def require_can_onboard_in_eenheid(
    db: AsyncSession, perm_ctx: PermissionContext, eenheid_id: UUID
) -> None:
    """Guard choosing the Mattermost teams and channels of an eenheid.

    Whoever is placed there is added to them, so this hands out access and
    belongs to whoever decides about the members of the eenheid.
    """
    if not await can_manage_members(db, perm_ctx, eenheid_id):
        raise _forbidden(
            "Alleen een leidinggevende van deze eenheid kan hier teams koppelen"
        )


async def svb_gives_access(db: AsyncSession, samenwerkingsverband_id: UUID) -> bool:
    """True if members get into Mattermost channels or a circle by it."""
    from bouwmeester.models.kring import KringSamenwerkingsverband
    from bouwmeester.models.mattermost_lidmaatschap import MattermostLidmaatschap

    return bool(
        await db.scalar(
            select(
                select(MattermostLidmaatschap.id)
                .where(
                    MattermostLidmaatschap.scope_type == "samenwerkingsverband",
                    MattermostLidmaatschap.scope_id == samenwerkingsverband_id,
                )
                .exists()
                | select(KringSamenwerkingsverband.id)
                .where(
                    KringSamenwerkingsverband.samenwerkingsverband_id
                    == samenwerkingsverband_id
                )
                .exists()
            )
        )
    )


async def require_can_add_svb_lid(
    db: AsyncSession, perm_ctx: PermissionContext, samenwerkingsverband_id: UUID
) -> None:
    """Guard adding someone (yourself included) to a samenwerkingsverband.

    ``samenwerkingsverband:update`` is enough as long as membership gives
    nothing. Once Mattermost teams hang on it, or it is part of a circle,
    joining opens private channels and photos, so then only someone who is in
    it can add people.
    """
    from bouwmeester.repositories.samenwerkingsverband import (
        SamenwerkingsverbandRepository,
    )

    if perm_ctx.is_super_admin:
        return
    if not await svb_gives_access(db, samenwerkingsverband_id):
        return
    leden = await SamenwerkingsverbandRepository(db).list_members(
        samenwerkingsverband_id
    )
    if perm_ctx.person_id not in {lid.person_id for lid in leden}:
        raise _forbidden(
            "Dit samenwerkingsverband geeft toegang tot Mattermost-kanalen of een "
            "smoelenboek. Alleen een lid of een systeembeheerder kan mensen toevoegen."
        )


async def require_can_sync_person(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person
) -> None:
    """Guard running the Mattermost onboarding for someone else."""
    if perm_ctx.is_super_admin or person.id == perm_ctx.person_id:
        return
    if not await _manages_person(db, perm_ctx, person):
        raise _forbidden("Alleen een leidinggevende van deze persoon kan dit bijwerken")


def require_can_create_person(perm_ctx: PermissionContext, email: str | None) -> None:
    """Guard creating a person, on top of ``people:create``.

    Whoever logs in with the address of a person becomes that person, with the
    placements they have.  So the organisation agent enters a name only.
    """
    if email and updates_organisation(perm_ctx) and not perm_ctx.is_super_admin:
        raise _forbidden("Een agent voert geen e-mailadressen in")


async def require_can_edit_person(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person,
    *,
    identity: bool,
) -> None:
    """Guard editing a person.

    ``identity`` covers email addresses: they decide which login maps to
    which person and who the admin seed promotes, so on an account only the
    person themselves or a super_admin may change them.  Other fields
    (naam, functie, phone numbers) may also be kept up to date by a manager
    of one of the person's eenheden.  Contacts are maintained by anyone
    with ``people:update``, but an address on a contact for whom access is
    waiting hands that access out, so that is for a manager.
    """
    if updates_organisation(perm_ctx) and not perm_ctx.is_super_admin:
        if identity:
            raise _forbidden("Een agent voert geen e-mailadressen in")
        await _require_cannot_log_in(db, person)
        return
    if perm_ctx.is_super_admin or person.id == perm_ctx.person_id:
        return
    if not await is_account(db, person):
        if not perm_ctx.has_permission("people:update"):
            raise _forbidden("Onvoldoende rechten")
        if (
            identity
            and await has_access_waiting(db, person)
            and not await _manages_person(db, perm_ctx, person)
        ):
            raise _forbidden(
                "Wie met dit e-mailadres inlogt, krijgt de toegang van deze persoon. "
                "Alleen een leidinggevende of een systeembeheerder kan het wijzigen."
            )
        return
    if identity:
        raise _forbidden(
            "Alleen de persoon zelf of een systeembeheerder kan e-mailadressen wijzigen"
        )
    if await _manages_person(db, perm_ctx, person):
        return
    raise _forbidden("Alleen de persoon zelf of een leidinggevende kan dit wijzigen")


async def require_can_delete_person(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person,
) -> None:
    """Guard deleting a person.

    Deleting cascades to their roles, placements and resource grants, so an
    account is super_admin-only.  Contacts can be cleaned up by a
    people-manager.
    """
    if perm_ctx.is_super_admin:
        return
    if await is_account(db, person):
        raise _forbidden("Alleen systeembeheerders kunnen accounts verwijderen")
    if not perm_ctx.has_permission("people:manage"):
        raise _forbidden("Onvoldoende rechten")


# ---------------------------------------------------------------------------
# Resource roles
# ---------------------------------------------------------------------------


def _require_known_rol(resource_type: str, rol: str) -> None:
    if rol not in RESOURCE_ROLE_PERMISSIONS.get(resource_type, {}):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Onbekende rol '{rol}' voor {resource_type}",
        )


async def _grant_reaches_caller(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    target_person_id: UUID | None,
    target_eenheid_id: UUID | None,
) -> bool:
    """True if a grant to this person or eenheid would benefit the caller.

    An eenheid grant counts for every member of that eenheid
    (``ResourcePermissionRepository.get_roles_for_person_resource``).
    """
    if perm_ctx.person_id is None:
        return False
    if target_person_id is not None:
        return target_person_id == perm_ctx.person_id
    if target_eenheid_id is not None:
        return target_eenheid_id in await get_membership_ids(db, perm_ctx.person_id)
    return False


# Resource types whose non-owner roles are contact administration: without
# an owning eenheid, anyone who manages resource roles may keep them current.
_UNSCOPED_CONTACT_TYPES = frozenset({"corpus_node", "opdracht"})


async def _require_grant_authority(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    resource_type: str,
    resource_id: UUID,
    owner_rol: bool,
    target_person_id: UUID | None,
    target_eenheid_id: UUID | None,
) -> None:
    """Authority to hand out (or change) a rol on a resource.

    - an eigenaar of the resource may hand out any rol;
    - otherwise ``resource_permission:manage`` must be effective on one of
      the eenheden that own the resource, and not for yourself (a grant to
      an eenheid you are a member of reaches you too);
    - a resource without such an eenheid only has its eigenaars, except that
      corpus nodes and opdrachten (both mostly without an eenheid today, the
      latter because FCC does not fill one) take non-owner contacts, yourself
      included, from anyone with ``resource_permission:manage``.
    """
    if perm_ctx.is_super_admin:
        return
    if perm_ctx.person_id is not None and await check_resource_permission(
        db, perm_ctx.person_id, resource_type, resource_id, "resource_permission:manage"
    ):
        return

    found, eenheid_ids = await get_authority_eenheid_ids(db, resource_type, resource_id)
    if not found:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item niet gevonden")
    if resource_type in _UNSCOPED_CONTACT_TYPES and not eenheid_ids and not owner_rol:
        if perm_ctx.has_permission("resource_permission:manage"):
            return
        raise _forbidden("Onvoldoende rechten")
    if await _grant_reaches_caller(
        db,
        perm_ctx,
        target_person_id=target_person_id,
        target_eenheid_id=target_eenheid_id,
    ):
        raise _forbidden("Je kunt jezelf geen rol op dit item geven")
    for eenheid_id in eenheid_ids:
        rights = await rights_on_eenheid(db, perm_ctx, eenheid_id)
        if rights.has("resource_permission:manage"):
            return
    raise _forbidden("Alleen de eigenaar kan hier rollen toekennen")


async def _require_keeps_an_owner(
    db: AsyncSession,
    grant: ResourcePermission,
    new_rol: str | None,
    *,
    whole_holder: bool = False,
) -> None:
    """409 when the change would leave the resource without any eigenaar.

    *whole_holder*: the change covers every eigenaar row of this person or
    eenheid, so a second one is not an eigenaar that stays.
    """
    if grant.rol != "eigenaar" or new_rol == "eigenaar":
        return
    # One at a time per resource: two eigenaren leaving at the same moment
    # would each still count the other.
    await db.execute(
        select(func.pg_advisory_xact_lock(func.hashtext(f"owner:{grant.resource_id}")))
    )
    stays = ResourcePermission.id != grant.id
    if whole_holder:
        stays = or_(
            ResourcePermission.person_id.is_distinct_from(grant.person_id),
            ResourcePermission.organisatie_eenheid_id.is_distinct_from(
                grant.organisatie_eenheid_id
            ),
        )
    owners = await db.scalar(
        select(func.count())
        .select_from(ResourcePermission)
        .where(
            ResourcePermission.resource_type == grant.resource_type,
            ResourcePermission.resource_id == grant.resource_id,
            ResourcePermission.rol == "eigenaar",
            stays,
        )
    )
    if not owners:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Er moet minstens één eigenaar overblijven",
        )


async def require_can_grant_resource_role(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    resource_type: str,
    resource_id: UUID,
    rol: str,
    target_person_id: UUID | None = None,
    target_eenheid_id: UUID | None = None,
) -> None:
    """Guard giving *rol* on a resource to a person or an eenheid."""
    _require_known_rol(resource_type, rol)
    await _require_grant_authority(
        db,
        perm_ctx,
        resource_type=resource_type,
        resource_id=resource_id,
        owner_rol=rol == "eigenaar",
        target_person_id=target_person_id,
        target_eenheid_id=target_eenheid_id,
    )


# The opdracht screen gives a person or eenheid one rol, so a second one is not
# handed out. Existing second roles stay. Elsewhere someone may hold several
# roles, each of them once.
_ONE_ROL_PER_HOLDER = {"opdracht"}


async def require_new_grant(
    db: AsyncSession,
    *,
    resource_type: str,
    resource_id: UUID,
    rol: str,
    person_id: UUID | None = None,
    eenheid_id: UUID | None = None,
    exclude_id: UUID | None = None,
) -> None:
    """409 when this person or eenheid already holds *rol* on the resource.

    ``uq_resource_permission`` does not catch this: either ``person_id`` or
    ``organisatie_eenheid_id`` is NULL in every row, and Postgres treats two
    NULLs as different values.
    """
    from bouwmeester.repositories.resource_permission import (
        ResourcePermissionRepository,
    )

    # Changing one of two existing roles (*exclude_id*) hands out nothing extra.
    one_rol = resource_type in _ONE_ROL_PER_HOLDER and exclude_id is None
    grants = await ResourcePermissionRepository(db).find_grants(
        resource_type, resource_id, person_id=person_id, eenheid_id=eenheid_id
    )
    if any(
        grant.id != exclude_id and (grant.rol == rol or one_rol) for grant in grants
    ):
        wie = "persoon" if person_id is not None else "eenheid"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Deze {wie} is hier al gekoppeld"
            if one_rol
            else f"Deze {wie} heeft deze rol hier al",
        )


async def require_can_change_grants(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    *,
    resource_type: str,
    resource_id: UUID,
    person_id: UUID | None = None,
    eenheid_id: UUID | None = None,
    new_rol: str | None,
    current_rol: str | None = None,
) -> None:
    """Guard changing or removing the grant of a person or eenheid on a resource.

    For routes that address a grant by (resource, person) or (resource,
    eenheid) rather than by its id. A holder with several roles needs
    *current_rol* to say which one is meant, so that the others do not
    disappear along with it.
    """
    from bouwmeester.repositories.resource_permission import (
        ResourcePermissionRepository,
    )

    grants = await ResourcePermissionRepository(db).find_grants(
        resource_type, resource_id, person_id=person_id, eenheid_id=eenheid_id
    )
    wie = "persoon" if person_id is not None else "eenheid"
    rollen = {grant.rol for grant in grants}
    if current_rol is None and len(rollen) > 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Deze {wie} heeft hier meer dan één rol, geef aan welke",
        )
    if current_rol is not None:
        if new_rol != current_rol and new_rol in rollen:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Deze {wie} heeft deze rol hier al",
            )
        grants = [grant for grant in grants if grant.rol == current_rol]
    for grant in grants:
        await require_can_change_resource_role(
            db, perm_ctx, grant, new_rol=new_rol, whole_holder=True
        )


async def require_can_change_resource_role(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    grant: ResourcePermission,
    *,
    new_rol: str | None,
    whole_holder: bool = False,
) -> None:
    """Guard changing (``new_rol``) or removing (``None``) an existing grant.

    A resource never loses its last eigenaar this way.  Otherwise leaving a
    resource yourself is always allowed; anything else needs the authority
    to hand out both the current and the new rol.
    """
    await _require_keeps_an_owner(db, grant, new_rol, whole_holder=whole_holder)
    if new_rol is None and grant.person_id == perm_ctx.person_id:
        return
    if new_rol is not None:
        _require_known_rol(grant.resource_type, new_rol)
    await _require_grant_authority(
        db,
        perm_ctx,
        resource_type=grant.resource_type,
        resource_id=grant.resource_id,
        owner_rol="eigenaar" in {grant.rol, new_rol},
        target_person_id=grant.person_id,
        target_eenheid_id=grant.organisatie_eenheid_id,
    )


# ---------------------------------------------------------------------------
# Casussen
# ---------------------------------------------------------------------------
# Een casus hoort bij een initiatief. Zien volgt het initiatief (zie
# core.initiatief_context); wijzigen vraagt een rol. Het casusteam is een
# toekenning van rollen (resource_permission, resource_type "casus") en gaat
# daarom hier langs, met dezelfde regel als de casus zelf.


async def _casus_niveau(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person | None, casus
) -> tuple[int, bool]:
    """(rang op het initiatief, is trekker van deze casus)."""
    from bouwmeester.core.initiatief_context import initiatief_niveau
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    niveau = (
        await initiatief_niveau(db, casus.initiatief_id, person, perm_ctx)
        if casus.initiatief_id is not None
        else None
    )
    rang = EENHEID_ROL_RANK.get(niveau or "", 0)
    trekker = False
    # Werk zonder casus (core/werkplek.py) heeft geen trekker.
    if person is not None and casus.id is not None:
        trekker = (
            await db.scalar(
                select(func.count())
                .select_from(ResourcePermission)
                .where(
                    ResourcePermission.resource_type == "casus",
                    ResourcePermission.resource_id == casus.id,
                    ResourcePermission.person_id == person.id,
                    ResourcePermission.rol == "trekker",
                )
            )
            or 0
        ) > 0
    return rang, trekker


async def require_can_start_casus(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person | None,
    initiatief_id: UUID,
) -> None:
    """Een casus starten: bijdrager of eigenaar van het initiatief."""
    from bouwmeester.core.initiatief_context import initiatief_niveau
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    niveau = await initiatief_niveau(db, initiatief_id, person, perm_ctx)
    if EENHEID_ROL_RANK.get(niveau or "", 0) < EENHEID_ROL_RANK["contributor"]:
        raise _forbidden(
            "Een casus starten kan een bijdrager of eigenaar van het initiatief"
        )


async def require_can_change_casus(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person | None, casus
) -> None:
    """Een casus wijzigen (fase, gegevens, soorten, eisen): bijdrager of
    eigenaar van het initiatief, of de trekker van deze casus."""
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    rang, trekker = await _casus_niveau(db, perm_ctx, person, casus)
    if rang < EENHEID_ROL_RANK["contributor"] and not trekker:
        raise _forbidden(
            "Een casus wijzigen kan een bijdrager of eigenaar van het initiatief, "
            "of de trekker"
        )


async def require_can_publish_issue(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person | None, casus
) -> None:
    """Een onderzoeksvraag of een afgeronde casus vrijgeven voor buiten:
    bijdrager of eigenaar van het initiatief, net als een update publiceren.

    De trekker alleen is niet genoeg: een kijker kan trekker zijn, en iets
    naar buiten brengen is een stap verder dan de casus wijzigen. Intrekken
    mag wel iedereen die de casus wijzigt (require_can_change_casus).
    """
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    rang, _ = await _casus_niveau(db, perm_ctx, person, casus)
    if rang < EENHEID_ROL_RANK["contributor"]:
        raise _forbidden(
            "Iets naar buiten brengen kan een bijdrager of eigenaar van het initiatief"
        )


async def require_can_change_initiatief_work(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person | None,
    initiatief_id: UUID,
) -> None:
    """Changing what hangs on an initiatief: a contributor or an eigenaar.

    Seeing the initiatief is not enough: that is what a viewer does.
    """
    from bouwmeester.core.initiatief_context import initiatief_niveau
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    level = await initiatief_niveau(db, initiatief_id, person, perm_ctx)
    if EENHEID_ROL_RANK.get(level or "", 0) < EENHEID_ROL_RANK["contributor"]:
        raise _forbidden("Dit kan alleen een bijdrager of eigenaar van het initiatief")


async def require_can_change_channel(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person | None,
    scope_type: str,
    scope_id: UUID,
) -> None:
    """Linking, changing or unlinking a Mattermost channel, in the app and in
    Mattermost itself.

    404 for who may not see what it hangs on. On an initiatief or a casus it is
    for who may change that, because it sends its content to Mattermost or
    copies messages here. A lead is for everyone who sees it.
    """
    from bouwmeester.models.mattermost_channel_link import (
        SCOPE_CASUS,
        SCOPE_INITIATIEF,
    )
    from bouwmeester.repositories.mattermost_channel_link import scope_of

    thing = await scope_of(db, scope_type, scope_id)
    if thing is None and perm_ctx.is_super_admin:
        # What it hung on is gone; then somebody has to be able to clean up.
        return
    if thing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Niet gevonden"
        )
    if scope_type == SCOPE_INITIATIEF:
        await require_can_change_initiatief_work(db, perm_ctx, person, scope_id)
    elif scope_type == SCOPE_CASUS:
        await require_can_change_casus(db, perm_ctx, person, thing)


def require_can_delete(
    perm_ctx: PermissionContext,
    perm: str,
    eenheid_ids: list[UUID],
    created_by_id: UUID | None,
) -> None:
    """Deleting a node or opdracht.

    What belongs to no eenheid is everyone's, so nobody's rights on an eenheid
    cover it: only its maker, or a role that holds for the whole organisation.
    Editing it stays open.  What belongs to an eenheid takes *perm*; the caller
    checks the eenheid.
    """
    if eenheid_ids:
        if not perm_ctx.has_permission(perm):
            raise _forbidden("Onvoldoende rechten")
        return
    is_maker = created_by_id is not None and created_by_id == perm_ctx.person_id
    if not is_maker and not perm_ctx.has_system_permission(perm):
        raise _forbidden(
            "Dit hoort bij geen eenheid. Alleen de maker of een systeembeheerder "
            "verwijdert het."
        )


async def require_can_decide_on_lead(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person | None,
    lead,
) -> None:
    """Deleting a lead, moving it to another initiatief, putting it outside.

    Everyone who sees a lead may edit it.  These three reach further: they take
    a contributor or eigenaar of its initiatief.  For a lead without one it is
    whoever is involved: who brought it in, who it is assigned to, or who has a
    role on it.
    """
    if person is None or perm_ctx.is_super_admin:
        return
    if lead.initiatief_id is not None:
        await require_can_change_initiatief_work(
            db, perm_ctx, person, lead.initiatief_id
        )
        return
    if person.id in {lead.assignee_id, lead.brought_by_id}:
        return
    involved = await db.scalar(
        select(ResourcePermission.id)
        .where(
            ResourcePermission.resource_type == "lead",
            ResourcePermission.resource_id == lead.id,
            ResourcePermission.person_id == person.id,
        )
        .limit(1)
    )
    if involved is None:
        raise _forbidden("Dit kan alleen wie bij deze lead betrokken is")


async def require_can_delete_casus(
    db: AsyncSession, perm_ctx: PermissionContext, person: Person | None, casus
) -> None:
    """Een casus verwijderen: alleen de eigenaar van het initiatief.

    De trekker niet: een bijdrager kan zichzelf trekker maken, en dan zou
    "alleen de eigenaar verwijdert" geen grens meer zijn.
    """
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    rang, _ = await _casus_niveau(db, perm_ctx, person, casus)
    if rang < EENHEID_ROL_RANK["eigenaar"]:
        raise _forbidden(
            "Een casus verwijderen kan alleen de eigenaar van het initiatief"
        )


async def require_can_manage_casus_team(
    db: AsyncSession,
    perm_ctx: PermissionContext,
    person: Person | None,
    casus,
    *,
    rol: str | None = None,
    target_person_id: UUID | None = None,
    verwijderen: bool = False,
) -> None:
    """Het casusteam beheren.

    Jezelf uit het team halen mag altijd, zoals bij andere rollen. Een
    teamlid toevoegen of weghalen kan wie de casus mag wijzigen (bijdrager,
    eigenaar of trekker). De trekker aanwijzen of weghalen kan alleen een
    bijdrager of eigenaar van het initiatief: trekker geeft wijzigrechten,
    en die deelt een trekker die zelf alleen kijker is niet uit. Een
    bijdrager mag zichzelf trekker maken, die wint er niets mee; een kijker
    nooit. Wie in het team mag, bewaakt de route: alleen leden van het
    initiatief.
    """
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    if verwijderen and person is not None and target_person_id == person.id:
        return
    rang, trekker = await _casus_niveau(db, perm_ctx, person, casus)
    if rol == "trekker":
        if rang < EENHEID_ROL_RANK["contributor"]:
            raise _forbidden(
                "De trekker aanwijzen of weghalen kan een bijdrager of eigenaar "
                "van het initiatief"
            )
        return
    if rang < EENHEID_ROL_RANK["contributor"] and not trekker:
        raise _forbidden(
            "Het team wijzigen kan een bijdrager of eigenaar van het initiatief, "
            "of de trekker"
        )
