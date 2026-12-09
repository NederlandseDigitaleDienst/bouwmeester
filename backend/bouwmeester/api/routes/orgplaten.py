"""Org plates: read with orgplaat:read, change with orgplaat:edit.

Both permissions come from system roles granted per person (orgplaat_lezer,
orgplaat_bewerker), mirroring the invite list the plates had before. The
captions are frank, so plates stay out of search, the chat tools and the
activity details: activity records the slug and who acted, not the text.
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.models.kring import Kring
from bouwmeester.models.org_plaat import OrgPlaat
from bouwmeester.models.person import Person
from bouwmeester.schema.org_plaat import (
    OrgPlaatCreate,
    OrgPlaatImport,
    OrgPlaatImportResultaat,
    OrgPlaatKoppelingen,
    OrgPlaatKoppelResultaat,
    OrgPlaatNaam,
    OrgPlaatNieuw,
    OrgPlaatStored,
    OrgPlaatUpdate,
    OrgPlatenResponse,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.orgplaat_service import (
    bestaande_koppelingen,
    koppel,
    layout_sha256,
    namen_op_platen,
    resolve_platen,
    sorteer,
)

router = APIRouter(prefix="/orgplaten", tags=["orgplaten"])


def _layout_dict(layout) -> dict:
    return layout.model_dump(by_alias=True, exclude_none=True)


async def _get(db: AsyncSession, slug: str) -> OrgPlaat:
    plaat = (
        await db.execute(select(OrgPlaat).where(OrgPlaat.slug == slug))
    ).scalar_one_or_none()
    if plaat is None:
        raise HTTPException(404, "Plaat niet gevonden")
    return plaat


async def _check_kring(db: AsyncSession, kring_id) -> None:
    if kring_id is not None and await db.get(Kring, kring_id) is None:
        raise HTTPException(404, "Kring niet gevonden")


def _stored(p: OrgPlaat) -> OrgPlaatStored:
    return OrgPlaatStored.model_validate(
        {
            "id": p.id,
            "slug": p.slug,
            "soort": p.soort,
            "peildatum": p.peildatum,
            "nav": p.nav,
            "titel": p.titel,
            "bijschrift": p.bijschrift,
            "bijschrift_abd": p.bijschrift_abd,
            "viewbox_hoogte": p.viewbox_hoogte,
            "layout": p.layout,
            "kring_id": p.kring_id,
            "volgorde": p.volgorde,
            "bevroren_at": p.bevroren_at,
        }
    )


@router.get("", response_model=OrgPlatenResponse, response_model_by_alias=True)
async def list_platen(
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:read")),
) -> OrgPlatenResponse:
    """Every plate, resolved for drawing, in display order."""
    kan_bewerken = perm_ctx.has_permission("orgplaat:edit")
    platen = sorteer(list((await db.execute(select(OrgPlaat))).scalars().all()))
    return OrgPlatenResponse(
        platen=await resolve_platen(db, platen, met_zonder_plek=kan_bewerken),
        kan_bewerken=kan_bewerken,
    )


def _alleen_beheerder(perm_ctx: PermissionContext) -> None:
    # Linking changes frozen plates too, so it is a super admin's job.
    if not perm_ctx.is_super_admin:
        raise HTTPException(403, "Alleen systeembeheerders koppelen namen")


@router.get("/namen/koppelingen", response_model=list[OrgPlaatNaam])
async def get_namen(
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
) -> list[OrgPlaatNaam]:
    """Every name on the plates, with its link and suggestions."""
    _alleen_beheerder(perm_ctx)
    platen = sorteer(list((await db.execute(select(OrgPlaat))).scalars().all()))
    return [OrgPlaatNaam.model_validate(i) for i in await namen_op_platen(db, platen)]


@router.put("/namen/koppelingen", response_model=OrgPlaatKoppelResultaat)
async def put_namen(
    body: OrgPlaatKoppelingen,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatKoppelResultaat:
    """Link names to people on every plate, frozen ones included: a link
    only says who a name is, the plate keeps its layout and texts."""
    _alleen_beheerder(perm_ctx)
    ids = {pid for pid in body.koppelingen.values() if pid is not None}
    if ids:
        bestaand = set(
            (await db.execute(select(Person.id).where(Person.id.in_(ids)))).scalars()
        )
        if ids - bestaand:
            raise HTTPException(422, "Een gekoppelde persoon bestaat niet")
    nodes = 0
    platen = 0
    for plaat in (await db.execute(select(OrgPlaat))).scalars():
        layout, aantal = koppel(plaat.layout, body.koppelingen)
        if aantal:
            plaat.layout = layout
            plaat.layout_sha256 = layout_sha256(plaat)
            nodes += aantal
            platen += 1
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.gekoppeld",
        details={"nodes": nodes, "platen": platen},
    )
    return OrgPlaatKoppelResultaat(gekoppelde_nodes=nodes, platen=platen)


@router.get("/{slug}/bron", response_model=OrgPlaatStored)
async def get_bron(
    slug: str,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatStored:
    """The stored plate (layout with refs), for the editor."""
    return _stored(await _get(db, slug))


@router.post("", response_model=OrgPlaatStored, status_code=status.HTTP_201_CREATED)
async def create_plaat(
    body: OrgPlaatCreate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatStored:
    if body.soort == "gedateerd" and body.peildatum is None:
        raise HTTPException(422, "Een gedateerde plaat heeft een peildatum")
    await _check_kring(db, body.kring_id)
    plaat = OrgPlaat(
        slug=body.slug,
        soort=body.soort,
        peildatum=body.peildatum if body.soort == "gedateerd" else None,
        nav=body.nav,
        titel=body.titel,
        bijschrift=body.bijschrift,
        bijschrift_abd=body.bijschrift_abd,
        viewbox_hoogte=body.viewbox_hoogte,
        layout=_layout_dict(body.layout),
        kring_id=body.kring_id,
        volgorde=body.volgorde,
        layout_sha256="",
    )
    plaat.layout_sha256 = layout_sha256(plaat)
    try:
        async with db.begin_nested():
            db.add(plaat)
            await db.flush()
    except IntegrityError:
        raise HTTPException(409, "Deze slug bestaat al") from None
    await log_activity(
        db, current_user, None, "orgplaat.aangemaakt", details={"slug": plaat.slug}
    )
    return _stored(plaat)


@router.put("/{slug}", response_model=OrgPlaatStored)
async def update_plaat(
    slug: str,
    body: OrgPlaatUpdate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatStored:
    """Change a plate. A frozen plate takes a super admin and a correction
    note: it was wrong on its date, not overtaken by a later change."""
    plaat = await _get(db, slug)
    if plaat.bevroren_at is not None:
        if not perm_ctx.is_super_admin:
            raise HTTPException(
                409,
                "Deze plaat is bevroren. Een latere verandering hoort in een "
                "nieuwe plaat; een correctie doet een systeembeheerder.",
            )
        if not (body.correctie_notitie or "").strip():
            raise HTTPException(422, "Leg in een notitie uit wat er gecorrigeerd is")
    data = body.model_dump(exclude_unset=True, exclude={"correctie_notitie"})
    if "kring_id" in data:
        await _check_kring(db, data["kring_id"])
    for veld, waarde in data.items():
        if veld == "layout":
            plaat.layout = _layout_dict(body.layout)
        else:
            setattr(plaat, veld, waarde)
    plaat.layout_sha256 = layout_sha256(plaat)
    await db.flush()
    if plaat.bevroren_at is not None:
        await log_activity(
            db,
            current_user,
            None,
            "orgplaat.gecorrigeerd",
            details={"slug": slug, "notitie": body.correctie_notitie},
        )
    else:
        await log_activity(
            db, current_user, None, "orgplaat.bijgewerkt", details={"slug": slug}
        )
    return _stored(plaat)


@router.post(
    "/nieuw", response_model=OrgPlaatStored, status_code=status.HTTP_201_CREATED
)
async def nieuwe_plaat(
    body: OrgPlaatNieuw,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatStored:
    """Start a new dated plate from the newest one, and freeze that one.

    A change in reality goes into a new plate; the old one keeps recording
    its own date.
    """
    gedateerd = [
        p
        for p in sorteer(list((await db.execute(select(OrgPlaat))).scalars().all()))
        if p.soort == "gedateerd"
    ]
    if not gedateerd:
        raise HTTPException(409, "Er is nog geen gedateerde plaat om van te beginnen")
    laatste = gedateerd[-1]
    if laatste.peildatum is not None and body.peildatum <= laatste.peildatum:
        raise HTTPException(422, "De nieuwe peildatum ligt na de nieuwste plaat")
    laatste.bevroren_at = datetime.now(UTC)
    laatste.layout_sha256 = layout_sha256(laatste)
    nieuw = OrgPlaat(
        slug=body.slug,
        soort="gedateerd",
        peildatum=body.peildatum,
        nav=body.nav,
        titel=body.titel,
        bijschrift=laatste.bijschrift,
        bijschrift_abd=laatste.bijschrift_abd,
        viewbox_hoogte=laatste.viewbox_hoogte,
        layout=laatste.layout,
        kring_id=laatste.kring_id,
        layout_sha256="",
    )
    nieuw.layout_sha256 = layout_sha256(nieuw)
    try:
        async with db.begin_nested():
            db.add(nieuw)
            await db.flush()
    except IntegrityError:
        raise HTTPException(409, "Deze slug bestaat al") from None
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.nieuw",
        details={"slug": nieuw.slug, "bevroren": laatste.slug},
    )
    return _stored(nieuw)


@router.delete("/{slug}", status_code=204)
async def delete_plaat(
    slug: str,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
) -> Response:
    plaat = await _get(db, slug)
    if plaat.bevroren_at is not None and not perm_ctx.is_super_admin:
        raise HTTPException(409, "Een bevroren plaat verwijdert alleen een beheerder")
    await db.delete(plaat)
    await db.flush()
    await log_activity(
        db, current_user, None, "orgplaat.verwijderd", details={"slug": slug}
    )
    return Response(status_code=204)


@router.post("/import", response_model=OrgPlaatImportResultaat)
async def import_platen(
    body: OrgPlaatImport,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatImportResultaat:
    """Load plates exported elsewhere. Upserts by slug and is safe to rerun:
    an identical plate is left alone, a frozen one that differs is skipped
    and reported, never overwritten."""
    if not perm_ctx.is_super_admin:
        raise HTTPException(403, "Alleen systeembeheerders importeren platen")
    await _check_kring(db, body.kring_id)
    if body.koppelingen:
        bestaand = set(
            (
                await db.execute(
                    select(Person.id).where(Person.id.in_(body.koppelingen.values()))
                )
            ).scalars()
        )
        onbekend = set(body.koppelingen.values()) - bestaand
        if onbekend:
            raise HTTPException(
                422, f"{len(onbekend)} gekoppelde personen bestaan niet"
            )

    koppelingen = {
        **bestaande_koppelingen(
            list((await db.execute(select(OrgPlaat))).scalars().all())
        ),
        **body.koppelingen,
    }
    resultaat = OrgPlaatImportResultaat()
    gekoppeld_personen: set = set()
    alle_personen_nodes: set[str] = set()
    for item in body.platen:
        if item.soort == "gedateerd" and item.peildatum is None:
            raise HTTPException(
                422, f"{item.slug}: een gedateerde plaat heeft een peildatum"
            )
        layout, aantal = koppel(_layout_dict(item.layout), koppelingen)
        resultaat.gekoppelde_nodes += aantal
        for n in layout.get("nodes", []):
            if n.get("kind") in ("chip", "mini"):
                alle_personen_nodes.add(n["id"])
                if n.get("ref"):
                    gekoppeld_personen.add(n["id"])
        kandidaat = OrgPlaat(
            slug=item.slug,
            soort=item.soort,
            peildatum=item.peildatum if item.soort == "gedateerd" else None,
            nav=item.nav,
            titel=item.titel,
            bijschrift=item.bijschrift,
            bijschrift_abd=item.bijschrift_abd,
            viewbox_hoogte=item.viewbox_hoogte,
            layout=layout,
            kring_id=item.kring_id or body.kring_id,
            volgorde=item.volgorde,
            layout_sha256="",
        )
        sha = layout_sha256(kandidaat)
        bestaand_plaat = (
            await db.execute(select(OrgPlaat).where(OrgPlaat.slug == item.slug))
        ).scalar_one_or_none()
        if bestaand_plaat is None:
            kandidaat.layout_sha256 = sha
            if item.bevroren and item.soort == "gedateerd":
                kandidaat.bevroren_at = datetime.now(UTC)
            db.add(kandidaat)
            resultaat.aangemaakt.append(item.slug)
            continue
        if bestaand_plaat.layout_sha256 == sha:
            resultaat.ongewijzigd.append(item.slug)
            continue
        if bestaand_plaat.bevroren_at is not None:
            resultaat.bevroren_overgeslagen.append(item.slug)
            continue
        for veld in (
            "soort",
            "peildatum",
            "nav",
            "titel",
            "bijschrift",
            "bijschrift_abd",
            "viewbox_hoogte",
            "layout",
            "kring_id",
            "volgorde",
        ):
            setattr(bestaand_plaat, veld, getattr(kandidaat, veld))
        bestaand_plaat.layout_sha256 = sha
        if item.bevroren and item.soort == "gedateerd":
            bestaand_plaat.bevroren_at = datetime.now(UTC)
        resultaat.bijgewerkt.append(item.slug)
    resultaat.ongekoppelde_personen = len(alle_personen_nodes - gekoppeld_personen)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.geimporteerd",
        details={
            "aangemaakt": resultaat.aangemaakt,
            "bijgewerkt": resultaat.bijgewerkt,
            "bevroren_overgeslagen": resultaat.bevroren_overgeslagen,
        },
    )
    return resultaat
