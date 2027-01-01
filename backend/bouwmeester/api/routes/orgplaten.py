"""Org plates: read with orgplaat:read, change with orgplaat:edit.

Both permissions come from system roles granted per person (orgplaat_lezer,
orgplaat_bewerker). Reading also comes with a placement in an eenheid that a
super admin opened the plates for (``orgplaat_toegang.py``). The
captions are frank, so plates stay out of search, the chat tools and the
activity details: activity records the slug and who acted, not the text.
"""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.models.kring import Kring
from bouwmeester.models.org_plaat import OrgPlaat, OrgPlaatVersie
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
    OrgPlaatVersieDetail,
    OrgPlaatVersieItem,
    OrgPlatenResponse,
)
from bouwmeester.services.activity_service import log_activity, resolve_actor
from bouwmeester.services.orgplaat_service import (
    bestaande_koppelingen,
    bestaande_vakken,
    bewaar_versie,
    koppel,
    koppel_vakken,
    layout_sha256,
    namen_op_platen,
    resolve_platen,
    sorteer,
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
    return OrgPlatenResponse(
        platen=await resolve_platen(db, platen, voor_bewerker=kan_bewerken),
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
    gewijzigd: list[OrgPlaat] = []
    for plaat in (await db.execute(select(OrgPlaat))).scalars():
        layout, aantal = koppel(plaat.layout, body.koppelingen)
        if aantal:
            plaat.layout = layout
            plaat.layout_sha256 = layout_sha256(plaat)
            nodes += aantal
            platen += 1
            gewijzigd.append(plaat)
    door = await _door(current_user, db)
    for plaat in gewijzigd:
        await bewaar_versie(db, plaat, notitie="Namen gekoppeld", door_id=door)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.gekoppeld",
        details={"nodes": nodes, "platen": platen},
    )
    return OrgPlaatKoppelResultaat(gekoppelde_nodes=nodes, platen=platen)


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


async def _importeer_geschiedenis(
    db: AsyncSession, plaat: OrgPlaat, geschiedenis: list, koppelingen: dict
) -> int:
    """Earlier states of a plate as versions, each once: a rerun adds only
    what is new. Consecutive identical states count once."""
    bekend = {
        (r.layout_sha256, r.gemaakt_op)
        for r in (
            await db.execute(
                select(OrgPlaatVersie.layout_sha256, OrgPlaatVersie.gemaakt_op).where(
                    OrgPlaatVersie.plaat_id == plaat.id
                )
            )
        ).all()
    }
    vorige = None
    aantal = 0
    for h in geschiedenis:
        layout, _ = koppel(_layout_dict(h.layout), koppelingen)
        inhoud = {
            "nav": h.nav,
            "titel": h.titel,
            "bijschrift": h.bijschrift,
            "bijschrift_abd": h.bijschrift_abd,
            "viewbox_hoogte": h.viewbox_hoogte,
            "layout": layout,
        }
        sha = layout_sha256(SimpleNamespace(**inhoud))
        if sha == vorige:
            continue
        vorige = sha
        if (sha, h.datum) in bekend:
            continue
        db.add(
            OrgPlaatVersie(
                plaat_id=plaat.id,
                inhoud=inhoud,
                layout_sha256=sha,
                notitie=h.notitie,
                bron="nldd-org",
                gemaakt_op=h.datum,
            )
        )
        bekend.add((sha, h.datum))
        aantal += 1
    return aantal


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

    opgeslagen = {p.slug: p for p in (await db.execute(select(OrgPlaat))).scalars()}
    koppelingen = {
        **bestaande_koppelingen(list(opgeslagen.values())),
        **body.koppelingen,
    }
    vakken = bestaande_vakken(list(opgeslagen.values()))
    resultaat = OrgPlaatImportResultaat()
    gekoppeld_personen: set = set()
    alle_personen_nodes: set[str] = set()
    verwerkt: list[tuple] = []
    for item in body.platen:
        if item.soort == "gedateerd" and item.peildatum is None:
            raise HTTPException(
                422, f"{item.slug}: een gedateerde plaat heeft een peildatum"
            )
        layout, aantal = koppel(_layout_dict(item.layout), koppelingen)
        # A frozen plate keeps the boxes as it has them: links made later are
        # not a change of that plate.
        oud = opgeslagen.get(item.slug)
        bevroren = oud is not None and oud.bevroren_at is not None
        layout, _ = koppel_vakken(
            layout, bestaande_vakken([oud]) if bevroren else vakken
        )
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
            verwerkt.append((item, kandidaat))
            continue
        verwerkt.append((item, bestaand_plaat))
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
    door = await _door(current_user, db)
    for item, plaat in verwerkt:
        resultaat.versies += await _importeer_geschiedenis(
            db, plaat, item.geschiedenis, koppelingen
        )
        if await bewaar_versie(db, plaat, notitie="Geïmporteerd", door_id=door):
            resultaat.versies += 1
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
