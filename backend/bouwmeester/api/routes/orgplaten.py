"""Org plates: read with orgplaat:read, change with orgplaat:edit.

Both permissions come from system roles granted per person (orgplaat_lezer,
orgplaat_bewerker). Reading also comes with a placement in an eenheid that a
super admin opened the plates for (``orgplaat_toegang.py``). The
captions are frank, so plates stay out of search, the chat tools and the
activity details: activity records the slug and who acted, not the text.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.models.kring import Kring
from bouwmeester.models.org_plaat import OrgPlaat, OrgPlaatVersie
from bouwmeester.models.person import Person
from bouwmeester.schema.org_plaat import (
    Layout,
    OrgPlaatCreate,
    OrgPlaatNieuw,
    OrgPlaatStored,
    OrgPlaatUpdate,
    OrgPlaatVakVan,
    OrgPlaatVersieDetail,
    OrgPlaatVersieItem,
    OrgPlatenResponse,
)
from bouwmeester.services.activity_service import log_activity, resolve_actor
from bouwmeester.services.orgplaat_service import (
    bewaar_versie,
    layout_sha256,
    resolve_platen,
    sorteer,
)
from bouwmeester.services.orgplaat_volgt import (
    Gevolgd,
    dezelfde_mensen,
    volg_plaat,
    volgt,
)

router = APIRouter(prefix="/orgplaten", tags=["orgplaten"])


async def _door(current_user, db: AsyncSession) -> UUID | None:
    person_id, _ = await resolve_actor(current_user, None, db)
    return person_id


def _layout_dict(layout) -> dict:
    return layout.model_dump(by_alias=True, exclude_none=True)


async def _get(db: AsyncSession, slug: str, *, for_update: bool = False) -> OrgPlaat:
    stmt = select(OrgPlaat).where(OrgPlaat.slug == slug)
    if for_update:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    plaat = (await db.execute(stmt)).scalar_one_or_none()
    if plaat is None:
        raise HTTPException(404, "Plaat niet gevonden")
    return plaat


async def _check_kring(db: AsyncSession, kring_id) -> None:
    if kring_id is not None and await db.get(Kring, kring_id) is None:
        raise HTTPException(404, "Smoelenboek niet gevonden")


def _nieuwste(platen: list[OrgPlaat]) -> date | None:
    data = [p.peildatum for p in platen if p.soort == "gedateerd" and p.peildatum]
    return max(data, default=None)


async def _gevolgd(db: AsyncSession, plaat: OrgPlaat) -> Gevolgd | None:
    """The plate as the organisation has it now, or None when it stands still."""
    nieuwste = await db.scalar(
        select(func.max(OrgPlaat.peildatum)).where(OrgPlaat.soort == "gedateerd")
    )
    return await volg_plaat(db, plaat) if volgt(plaat, nieuwste) else None


async def _bron(db: AsyncSession, plaat: OrgPlaat) -> OrgPlaatStored:
    """What the editor works on. Saving it keeps where things stand; the names
    and people are read from the organisation again the next time."""
    uit = _stored(plaat)
    g = await _gevolgd(db, plaat)
    if g is None:
        return uit
    vakken = {
        **{nid: ("eenheid", eid) for nid, eid in g.herkend.eenheid.items()},
        **{nid: ("svb", sid) for nid, sid in g.herkend.svb.items()},
    }
    return uit.model_copy(
        update={
            "layout": Layout.model_validate(g.layout),
            "viewbox_hoogte": g.viewbox_hoogte,
            "vakken": {
                nid: OrgPlaatVakVan(soort=soort, id=vid, mensen=nid in g.met_mensen)
                for nid, (soort, vid) in vakken.items()
            },
        }
    )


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
            "layout_sha256": p.layout_sha256,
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
    nieuwste = _nieuwste(platen)
    gevolgd = {}
    in_kring = {}
    for p in platen:
        if volgt(p, nieuwste):
            g = await volg_plaat(db, p)
            gevolgd = {
                o.id: (dezelfde_mensen(o.layout, g.layout), o.viewbox_hoogte)
                for o in platen
            } | {p.id: (g.layout, g.viewbox_hoogte)}
            in_kring[p.id] = g.in_kring
    return OrgPlatenResponse(
        platen=await resolve_platen(
            db,
            platen,
            voor_bewerker=kan_bewerken,
            gevolgd=gevolgd,
            in_kring=in_kring,
        ),
        kan_bewerken=kan_bewerken,
    )


@router.get("/{slug}/versies", response_model=list[OrgPlaatVersieItem])
async def list_versies(
    slug: str,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> list[OrgPlaatVersieItem]:
    """Every saved state of the plate, newest first."""
    plaat = await _get(db, slug)
    rows = (
        await db.execute(
            select(OrgPlaatVersie, Person.naam)
            .outerjoin(Person, Person.id == OrgPlaatVersie.gemaakt_door_id)
            .where(OrgPlaatVersie.plaat_id == plaat.id)
            .order_by(OrgPlaatVersie.gemaakt_op.desc())
        )
    ).all()
    return [
        OrgPlaatVersieItem(
            id=v.id, gemaakt_op=v.gemaakt_op, notitie=v.notitie, bron=v.bron, door=naam
        )
        for v, naam in rows
    ]


@router.get("/{slug}/versies/{versie_id}", response_model=OrgPlaatVersieDetail)
async def get_versie(
    slug: str,
    versie_id: UUID,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatVersieDetail:
    plaat = await _get(db, slug)
    row = (
        await db.execute(
            select(OrgPlaatVersie, Person.naam)
            .outerjoin(Person, Person.id == OrgPlaatVersie.gemaakt_door_id)
            .where(OrgPlaatVersie.id == versie_id, OrgPlaatVersie.plaat_id == plaat.id)
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(404, "Versie niet gevonden")
    v, naam = row
    return OrgPlaatVersieDetail(
        id=v.id,
        gemaakt_op=v.gemaakt_op,
        notitie=v.notitie,
        bron=v.bron,
        door=naam,
        **v.inhoud,
    )


@router.get("/{slug}/bron", response_model=OrgPlaatStored)
async def get_bron(
    slug: str,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatStored:
    """The stored plate (layout with refs), for the editor."""
    return await _bron(db, await _get(db, slug))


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
    await bewaar_versie(db, plaat, door_id=await _door(current_user, db))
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
    plaat = await _get(db, slug, for_update=True)
    if plaat.bevroren_at is not None:
        if not perm_ctx.is_super_admin:
            raise HTTPException(
                409,
                "Deze plaat is bevroren. Een latere verandering hoort in een "
                "nieuwe plaat; een correctie doet een systeembeheerder.",
            )
        if not (body.correctie_notitie or "").strip():
            raise HTTPException(422, "Leg in een notitie uit wat er gecorrigeerd is")
    if body.basis_sha256 not in (None, plaat.layout_sha256):
        raise HTTPException(
            409,
            "Iemand anders heeft deze plaat intussen gewijzigd. Laad de pagina "
            "opnieuw en doe je wijziging op de nieuwe versie.",
        )
    data = body.model_dump(
        exclude_unset=True, exclude={"correctie_notitie", "notitie", "basis_sha256"}
    )
    if "kring_id" in data:
        await _check_kring(db, data["kring_id"])
    for veld, waarde in data.items():
        if veld == "layout":
            plaat.layout = _layout_dict(body.layout)
        else:
            setattr(plaat, veld, waarde)
    plaat.layout_sha256 = layout_sha256(plaat)
    await db.flush()
    await bewaar_versie(
        db,
        plaat,
        notitie=body.correctie_notitie or body.notitie,
        door_id=await _door(current_user, db),
    )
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
    return await _bron(db, plaat)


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
    if laatste.bevroren_at is None and laatste.peildatum is not None:
        # From here on it stands still, with the people of its last day.
        g = await volg_plaat(
            db,
            laatste,
            max(
                laatste.peildatum,
                min(date.today(), body.peildatum - timedelta(days=1)),
            ),
        )
        laatste.layout = g.layout
        laatste.viewbox_hoogte = g.viewbox_hoogte
    laatste.bevroren_at = datetime.now(UTC)
    laatste.layout_sha256 = layout_sha256(laatste)
    await bewaar_versie(db, laatste, notitie="Bevroren")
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
    await bewaar_versie(
        db,
        nieuw,
        notitie=f"Begonnen als kopie van {laatste.nav}",
        door_id=await _door(current_user, db),
    )
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.nieuw",
        details={"slug": nieuw.slug, "bevroren": laatste.slug},
    )
    return await _bron(db, nieuw)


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
