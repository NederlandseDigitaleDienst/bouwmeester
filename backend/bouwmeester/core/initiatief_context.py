"""Initiatief-based access context for leads visibility filtering.

Determines which initiatieven a user can see based on:
- Direct membership (resource_permission with person_id set)
- Organisatie-eenheid membership (resource_permission with eenheid_id set
  + PersonOrganisatieEenheid)
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from sqlalchemy import or_, select, union
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import get_optional_user
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, get_permission_context
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.resource_permission import ResourcePermission

logger = logging.getLogger(__name__)


@dataclass
class InitiatiefContext:
    """Initiatief-based access context for the current user."""

    person_id: UUID | None = None
    visible_initiatief_ids: list[UUID] = field(default_factory=list)
    is_admin: bool = False
    is_authenticated: bool = False


async def build_initiatief_context(
    db: AsyncSession,
    person: Person | None,
    *,
    perm_ctx: PermissionContext | None = None,
) -> InitiatiefContext:
    """Build an InitiatiefContext for the given person.

    Pass an existing *perm_ctx* to avoid building it a second time.
    """
    from bouwmeester.core.permissions import (
        anonymous_permission_context,
        build_permission_context,
    )

    if person is None:
        # Dev mode sees everything; otherwise an anonymous request sees nothing.
        anon = perm_ctx or anonymous_permission_context()
        return InitiatiefContext(
            is_admin=anon.is_super_admin, is_authenticated=anon.is_authenticated
        )
    if perm_ctx is None:
        perm_ctx = await build_permission_context(db, person)
    if perm_ctx.is_super_admin:
        return InitiatiefContext(
            person_id=person.id,
            is_admin=True,
            is_authenticated=True,
        )

    # Direct person-scoped membership
    direct_stmt = select(ResourcePermission.resource_id.label("initiatief_id")).where(
        ResourcePermission.resource_type == "initiatief",
        ResourcePermission.person_id == person.id,
    )

    # Via eenheid-scoped resource_permission + PersonOrganisatieEenheid
    today = date.today()
    eenheid_stmt = (
        select(ResourcePermission.resource_id.label("initiatief_id"))
        .join(
            PersonOrganisatieEenheid,
            PersonOrganisatieEenheid.organisatie_eenheid_id
            == ResourcePermission.organisatie_eenheid_id,
        )
        .where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.organisatie_eenheid_id.isnot(None),
            PersonOrganisatieEenheid.person_id == person.id,
            PersonOrganisatieEenheid.start_datum <= today,
            or_(
                PersonOrganisatieEenheid.eind_datum.is_(None),
                PersonOrganisatieEenheid.eind_datum >= today,
            ),
        )
    )

    combined = union(direct_stmt, eenheid_stmt)
    result = await db.execute(combined)
    visible_ids = list(result.scalars().all())

    return InitiatiefContext(
        person_id=person.id,
        visible_initiatief_ids=visible_ids,
        is_admin=False,
        is_authenticated=True,
    )


async def get_initiatief_context(
    request: Request,
    person: Person | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> InitiatiefContext:
    """FastAPI dependency that returns the InitiatiefContext."""
    cached = getattr(request.state, "initiatief_context", None)
    if cached is not None:
        return cached

    ctx = await build_initiatief_context(db, person, perm_ctx=perm_ctx)

    request.state.initiatief_context = ctx
    return ctx


def apply_initiatief_filter(stmt, column, ctx: InitiatiefContext | None):
    """Apply initiatief-based visibility filter to a SQLAlchemy statement."""
    if ctx is None or ctx.is_admin:
        return stmt
    if not ctx.is_authenticated:
        return stmt.where(column.is_(None))
    return stmt.where(
        or_(
            column.in_(ctx.visible_initiatief_ids),
            column.is_(None),
        )
    )


def initiatief_filter_sql_clause(ctx: InitiatiefContext | None) -> tuple[str, dict]:
    """Same rule as :func:`apply_initiatief_filter`, for raw SQL on a table with
    an ``initiatief_id``: an ``" AND ..."`` fragment and its parameters."""
    if ctx is None or ctx.is_admin:
        return "", {}
    if not ctx.is_authenticated:
        return " AND initiatief_id IS NULL", {}
    return (
        " AND (initiatief_id IS NULL OR initiatief_id = ANY(:visible_initiatief_ids))",
        {"visible_initiatief_ids": [str(i) for i in ctx.visible_initiatief_ids]},
    )


async def require_initiatief_member(
    db: AsyncSession, initiatief_id: UUID | None, person_id: UUID
) -> None:
    """400 als de persoon het initiatief niet kan zien.

    Eén regel voor alles wat een persoon aan een casus hangt: trekker,
    teamlid, en wie een taak doet. Alleen wie het initiatief ziet, kan het
    werk eronder zien, dus alleen die mensen zijn te kiezen. Zonder
    initiatief is er niets om lid van te zijn.
    """
    if initiatief_id is None:
        return
    from bouwmeester.repositories.initiatief import InitiatiefRepository

    init_repo = InitiatiefRepository(db)
    if await init_repo.is_member(initiatief_id, person_id):
        return
    initiatief = await init_repo.get_by_id(initiatief_id)
    naam = initiatief.naam if initiatief else "dit initiatief"
    raise HTTPException(
        status_code=400,
        detail=(
            f"Deze persoon is geen lid van {naam} en kan het werk niet zien. "
            "Voeg de persoon eerst toe aan het initiatief."
        ),
    )


def require_initiatief_visible(
    initiatief_id: UUID | None,
    ctx: InitiatiefContext,
    *,
    detail: str = "Niet gevonden",
) -> None:
    """404 buiten de zichtbare initiatieven, 404 en geen 403: bestaan lekt niet.

    Zonder initiatief is iets zichtbaar voor iedereen die is ingelogd; een
    admin ziet alles. Voor casussen, hun stories, vragen en taken.
    """
    if ctx.is_admin:
        return
    if not ctx.is_authenticated:
        raise HTTPException(status_code=404, detail=detail)
    if initiatief_id is not None and initiatief_id not in ctx.visible_initiatief_ids:
        raise HTTPException(status_code=404, detail=detail)


async def initiatief_niveau(
    db: AsyncSession,
    initiatief_id: UUID,
    person: Person | None,
    perm_ctx: PermissionContext | None = None,
) -> str | None:
    """Het hoogste niveau van een persoon op een initiatief, of None.

    Eigenaar, contributor of viewer, uit drie bronnen: een systeemrol
    (initiatief:delete telt als eigenaar, initiatief:update als
    contributor), een directe rol op dit initiatief en een rol die een
    eenheid op dit initiatief heeft. Zonder persoon (dev-modus, geen OIDC)
    eigenaar. Eén regel voor de initiatiefroutes en voor wat iemand met een
    casus mag.

    Een rol in een willekeurige andere eenheid telt niet: wie elders editor
    of unit_manager is, heeft daarmee niets te zeggen over dit initiatief.
    """
    from bouwmeester.core.permissions import build_permission_context
    from bouwmeester.repositories.initiatief import InitiatiefRepository
    from bouwmeester.schema.initiatief import EENHEID_ROL_RANK

    if person is None:
        return "eigenaar"
    if perm_ctx is None:
        perm_ctx = await build_permission_context(db, person)
    if perm_ctx.is_super_admin:
        return "eigenaar"

    levels: list[str] = []
    if perm_ctx.has_system_permission("initiatief:delete"):
        levels.append("eigenaar")
    elif perm_ctx.has_system_permission("initiatief:update"):
        levels.append("contributor")

    repo = InitiatiefRepository(db)
    direct_role = await repo.get_member_role(initiatief_id, person.id)
    if direct_role:
        levels.append(direct_role)
    eenheid_role = await repo.get_eenheid_access_level(initiatief_id, person.id)
    if eenheid_role:
        levels.append(eenheid_role)

    if not levels:
        return None
    return max(levels, key=lambda r: EENHEID_ROL_RANK.get(r, 0))
