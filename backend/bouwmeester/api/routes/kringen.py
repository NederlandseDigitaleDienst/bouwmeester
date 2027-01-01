"""Circles (kringen): managed by super admins, read by their members.

A circle decides who sees whose photo, so changing one is a grant of access
and stays with super admins, like other tenant-wide changes.
"""

import re
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.authority import updates_organisation
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, get_permission_context
from bouwmeester.core.signed_in import SignedInUser
from bouwmeester.models.kring import Kring, KringEenheid, KringSamenwerkingsverband
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.schema.kring import (
    KringCreate,
    KringEenheidCreate,
    KringEenheidOut,
    KringResponse,
    KringSamenwerkingsverbandCreate,
    KringSvbOut,
    KringUpdate,
    MijnKring,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.kring_service import kring_index

router = APIRouter(prefix="/kringen", tags=["kringen"])

_SLUG = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")


def _require_super_admin(
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> PermissionContext:
    if not perm_ctx.is_authenticated:
        raise HTTPException(401, "Not authenticated")
    if not perm_ctx.is_super_admin:
        raise HTTPException(403, "Alleen systeembeheerders beheren smoelenboeken")
    return perm_ctx


def _may_read_all(
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> PermissionContext:
    """The organisation agent reads which eenheden a kring holds, no more."""
    if updates_organisation(perm_ctx):
        return perm_ctx
    return _require_super_admin(perm_ctx)


async def _load(db: AsyncSession, kring_id: UUID) -> Kring:
    kring = (
        await db.execute(
            select(Kring)
            .where(Kring.id == kring_id)
            .options(
                selectinload(Kring.eenheden).selectinload(KringEenheid.eenheid),
                selectinload(Kring.samenwerkingsverbanden).selectinload(
                    KringSamenwerkingsverband.samenwerkingsverband
                ),
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if kring is None:
        raise HTTPException(404, "Smoelenboek niet gevonden")
    return kring


def _out(k: Kring) -> KringResponse:
    return KringResponse(
        id=k.id,
        naam=k.naam,
        slug=k.slug,
        eenheden=[
            KringEenheidOut(
                organisatie_eenheid_id=e.organisatie_eenheid_id,
                naam=e.eenheid.naam if e.eenheid else "",
                met_subeenheden=e.met_subeenheden,
            )
            for e in sorted(
                k.eenheden, key=lambda e: e.eenheid.naam if e.eenheid else ""
            )
        ],
        samenwerkingsverbanden=[
            KringSvbOut(
                samenwerkingsverband_id=s.samenwerkingsverband_id,
                naam=s.samenwerkingsverband.naam if s.samenwerkingsverband else "",
            )
            for s in k.samenwerkingsverbanden
        ],
    )


@router.get("/mijn", response_model=list[MijnKring])
async def mijn_kringen(
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> list[MijnKring]:
    """The caller's circles with every eenheid they cover, for the trimmed
    org view. Self-scoped: only circles the caller is in."""
    index = await kring_index(db)
    mijn = index.kringen_van(current_user.id)
    return [
        MijnKring(
            id=s.kring.id,
            naam=s.kring.naam,
            slug=s.kring.slug,
            eenheid_ids=sorted(s.eenheid_ids, key=str),
            samenwerkingsverband_ids=sorted(s.samenwerkingsverband_ids, key=str),
        )
        for s in index.scopes
        if s.kring.id in mijn
    ]


@router.get("", response_model=list[KringResponse])
async def list_kringen(
    _admin: PermissionContext = Depends(_may_read_all),
    db: AsyncSession = Depends(get_db),
) -> list[KringResponse]:
    ids = (await db.execute(select(Kring.id).order_by(Kring.naam))).scalars().all()
    return [_out(await _load(db, i)) for i in ids]


@router.post("", response_model=KringResponse, status_code=status.HTTP_201_CREATED)
async def create_kring(
    body: KringCreate,
    current_user: OptionalUser,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> KringResponse:
    if not _SLUG.match(body.slug):
        raise HTTPException(422, "Gebruik kleine letters, cijfers en streepjes.")
    kring = Kring(naam=body.naam.strip(), slug=body.slug)
    try:
        async with db.begin_nested():
            db.add(kring)
            await db.flush()
    except IntegrityError:
        raise HTTPException(409, "Deze slug bestaat al") from None
    await log_activity(
        db, current_user, None, "kring.aangemaakt", details={"kring": kring.naam}
    )
    return _out(await _load(db, kring.id))


@router.put("/{kring_id}", response_model=KringResponse)
async def update_kring(
    kring_id: UUID,
    body: KringUpdate,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> KringResponse:
    kring = await _load(db, kring_id)
    kring.naam = body.naam.strip()
    await db.flush()
    return _out(await _load(db, kring_id))


@router.delete("/{kring_id}", status_code=204)
async def delete_kring(
    kring_id: UUID,
    current_user: OptionalUser,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> Response:
    kring = await _load(db, kring_id)
    naam = kring.naam
    await db.delete(kring)
    await db.flush()
    await log_activity(
        db, current_user, None, "kring.verwijderd", details={"kring": naam}
    )
    return Response(status_code=204)


@router.post("/{kring_id}/eenheden", response_model=KringResponse)
async def add_kring_eenheid(
    kring_id: UUID,
    body: KringEenheidCreate,
    current_user: OptionalUser,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> KringResponse:
    kring = await _load(db, kring_id)
    if await db.get(OrganisatieEenheid, body.organisatie_eenheid_id) is None:
        raise HTTPException(404, "Organisatie-eenheid niet gevonden")
    bestaand = next(
        (
            e
            for e in kring.eenheden
            if e.organisatie_eenheid_id == body.organisatie_eenheid_id
        ),
        None,
    )
    if bestaand is not None:
        bestaand.met_subeenheden = body.met_subeenheden
    else:
        db.add(
            KringEenheid(
                kring_id=kring.id,
                organisatie_eenheid_id=body.organisatie_eenheid_id,
                met_subeenheden=body.met_subeenheden,
            )
        )
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "kring.eenheid_toegevoegd",
        details={
            "kring": kring.naam,
            "eenheid_id": str(body.organisatie_eenheid_id),
        },
    )
    return _out(await _load(db, kring_id))


@router.delete("/{kring_id}/eenheden/{eenheid_id}", response_model=KringResponse)
async def remove_kring_eenheid(
    kring_id: UUID,
    eenheid_id: UUID,
    current_user: OptionalUser,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> KringResponse:
    kring = await _load(db, kring_id)
    for e in list(kring.eenheden):
        if e.organisatie_eenheid_id == eenheid_id:
            await db.delete(e)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "kring.eenheid_verwijderd",
        details={"kring": kring.naam, "eenheid_id": str(eenheid_id)},
    )
    return _out(await _load(db, kring_id))


@router.post("/{kring_id}/samenwerkingsverbanden", response_model=KringResponse)
async def add_kring_svb(
    kring_id: UUID,
    body: KringSamenwerkingsverbandCreate,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> KringResponse:
    kring = await _load(db, kring_id)
    if await db.get(Samenwerkingsverband, body.samenwerkingsverband_id) is None:
        raise HTTPException(404, "Samenwerkingsverband niet gevonden")
    if not any(
        s.samenwerkingsverband_id == body.samenwerkingsverband_id
        for s in kring.samenwerkingsverbanden
    ):
        db.add(
            KringSamenwerkingsverband(
                kring_id=kring.id,
                samenwerkingsverband_id=body.samenwerkingsverband_id,
            )
        )
        await db.flush()
    return _out(await _load(db, kring_id))


@router.delete(
    "/{kring_id}/samenwerkingsverbanden/{svb_id}", response_model=KringResponse
)
async def remove_kring_svb(
    kring_id: UUID,
    svb_id: UUID,
    _admin: PermissionContext = Depends(_require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> KringResponse:
    kring = await _load(db, kring_id)
    for s in list(kring.samenwerkingsverbanden):
        if s.samenwerkingsverband_id == svb_id:
            await db.delete(s)
    await db.flush()
    return _out(await _load(db, kring_id))
