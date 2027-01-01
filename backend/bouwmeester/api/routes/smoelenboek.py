"""Smoelenboek: the people of a circle, their photos, and each person's own
choices about photo and name.

Photos are visible only within the circles their owner consented to (see
``services/foto_service.py``). The person's choice to be shown by role only
applies to org plates; inside Bouwmeester names are visible anyway.
"""

import asyncio
import uuid
from datetime import UTC, date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.blob_store import get_blob_store
from bouwmeester.core.database import get_db
from bouwmeester.core.onboarding import wants_foto_herinnering
from bouwmeester.core.permissions import (
    PermissionContext,
    get_permission_context,
    require_permission,
)
from bouwmeester.core.signed_in import SignedInUser
from bouwmeester.models.kring import Kring
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_foto import PersonFoto
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.repositories.org_tree import get_ancestor_ids
from bouwmeester.schema.smoelenboek import (
    MijnSmoelenboekResponse,
    PrivacykeuzeUpdate,
    SmoelenboekEenheid,
    SmoelenboekKring,
    SmoelenboekPersoon,
    SmoelenboekPlaatsing,
    SmoelenboekResponse,
    SmoelenboekSamenwerkingsverband,
    SmoelenboekSvbLid,
    ToestemmingUpdate,
    ZichtbareFotosResponse,
)
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.foto_service import (
    MAX_FOTO_BYTES,
    FotoOngeldigError,
    foto_versie,
    foto_zichtbaar,
    kringen_voor_toestemming,
    toestemming_actueel,
    toestemmingsbereik,
    toestemmingstekst,
    toestemmingsversie,
    verwerk_foto,
    zichtbare_fotos,
)
from bouwmeester.services.kring_service import KringScope, kring_index
from bouwmeester.services.werkgever import korte_naam

router = APIRouter(prefix="/smoelenboek", tags=["smoelenboek"])

# Eenheid types that sit inside an employer; the nearest ancestor of
# another type is the employer (a ministry, agency or outside organisation).
_ONDERDEEL_TYPES = {
    "directoraat_generaal",
    "directie",
    "afdeling",
    "cluster",
    "bureau",
    "team",
}

_NIET_GEVONDEN = HTTPException(status_code=404, detail="Foto niet gevonden")

# Read one byte more than allowed, so verwerk_foto can tell "too big".
MAX_UPLOAD_READ = MAX_FOTO_BYTES + 1


def _kring_out(k: Kring) -> SmoelenboekKring:
    return SmoelenboekKring(id=k.id, naam=k.naam, slug=k.slug)


async def _mijn(db: AsyncSession, person: Person) -> MijnSmoelenboekResponse:
    index = await kring_index(db)
    scopes = kringen_voor_toestemming(index, person.id)
    foto = await db.get(PersonFoto, person.id)
    return MijnSmoelenboekResponse(
        kringen=[_kring_out(s.kring) for s in scopes],
        toestemmingstekst=toestemmingstekst(scopes) if scopes else "",
        toestemmingsversie=toestemmingsversie(scopes) if scopes else "",
        heeft_foto=foto is not None,
        foto_versie=foto_versie(foto) if foto else None,
        toestemming_actueel=bool(foto and scopes and toestemming_actueel(foto, scopes)),
        alleen_rol_tonen=person.alleen_rol_tonen,
        privacykeuze_at=person.privacykeuze_at,
        foto_herinnering=bool(scopes) and await wants_foto_herinnering(db, person.id),
    )


@router.get("/mijn", response_model=MijnSmoelenboekResponse)
async def get_mijn(
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> MijnSmoelenboekResponse:
    """The caller's own circles, consent text, photo state and name choice."""
    return await _mijn(db, current_user)


@router.put("/mijn/keuze", response_model=MijnSmoelenboekResponse)
async def put_privacykeuze(
    body: PrivacykeuzeUpdate,
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> MijnSmoelenboekResponse:
    """Record the caller's choice about their name on org plates."""
    current_user.alleen_rol_tonen = body.alleen_rol_tonen
    current_user.privacykeuze_at = datetime.now(UTC)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "person.privacykeuze",
        details={"alleen_rol_tonen": body.alleen_rol_tonen},
    )
    return await _mijn(db, current_user)


async def _scopes_met_toestemming(
    db: AsyncSession, person_id: UUID, versie: str
) -> list[KringScope]:
    """The caller's circles, provided *versie* is the consent they just read."""
    scopes = kringen_voor_toestemming(await kring_index(db), person_id)
    if not scopes:
        raise HTTPException(
            400, "Je hoort nog niet bij een kring, dus niemand zou je foto zien."
        )
    if versie != toestemmingsversie(scopes):
        raise HTTPException(409, "De toestemmingstekst is veranderd. Lees hem opnieuw.")
    return scopes


def _leg_toestemming_vast(foto: PersonFoto, scopes: list[KringScope]) -> None:
    foto.toestemming_at = datetime.now(UTC)
    foto.toestemming_tekst = toestemmingstekst(scopes)
    foto.toestemming_versie = toestemmingsversie(scopes)
    foto.bereik = toestemmingsbereik(scopes)


@router.put("/mijn/foto", response_model=MijnSmoelenboekResponse)
async def put_mijn_foto(
    current_user: SignedInUser,
    file: UploadFile = File(...),
    toestemming: bool = Form(...),
    toestemmingsversie_: str = Form("", alias="toestemmingsversie"),
    db: AsyncSession = Depends(get_db),
) -> MijnSmoelenboekResponse:
    """Upload the caller's own photo. Consent comes in the same request.

    The version proves the caller saw the current text: if their circles
    changed in the meantime, the upload is refused and the text is shown
    again.
    """
    if not toestemming:
        raise HTTPException(400, "Zonder toestemming slaan we geen foto op.")
    scopes = await _scopes_met_toestemming(db, current_user.id, toestemmingsversie_)
    data = await file.read(MAX_UPLOAD_READ)
    try:
        # In a thread: decoding and scaling a large photo takes a while.
        webp = await asyncio.to_thread(verwerk_foto, data)
    except FotoOngeldigError as exc:
        raise HTTPException(400, str(exc)) from exc

    store = get_blob_store()
    key = f"fotos/{current_user.id}/{uuid.uuid4().hex}.webp"
    await store.put(key, webp, "image/webp")

    foto = await db.get(PersonFoto, current_user.id)
    oude_key = foto.blob_key if foto else None
    now = datetime.now(UTC)
    if foto is None:
        foto = PersonFoto(person_id=current_user.id)
        db.add(foto)
    foto.blob_key = key
    foto.uploaded_at = now
    _leg_toestemming_vast(foto, scopes)
    if current_user.privacykeuze_at is None:
        current_user.privacykeuze_at = now
    await db.flush()
    if oude_key:
        await store.delete(oude_key)
    await log_activity(
        db,
        current_user,
        None,
        "person.foto_geplaatst",
        details={"kringen": [s.kring.naam for s in scopes]},
    )
    return await _mijn(db, current_user)


@router.put("/mijn/foto/toestemming", response_model=MijnSmoelenboekResponse)
async def put_mijn_toestemming(
    body: ToestemmingUpdate,
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> MijnSmoelenboekResponse:
    """Consent again for the photo already there, after the circle grew."""
    foto = await db.get(PersonFoto, current_user.id)
    if foto is None:
        raise _NIET_GEVONDEN
    scopes = await _scopes_met_toestemming(db, current_user.id, body.toestemmingsversie)
    _leg_toestemming_vast(foto, scopes)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "person.foto_toestemming",
        details={"kringen": [s.kring.naam for s in scopes]},
    )
    return await _mijn(db, current_user)


async def _verwijder_foto(db: AsyncSession, person_id: UUID) -> bool:
    foto = await db.get(PersonFoto, person_id)
    if foto is None:
        return False
    key = foto.blob_key
    await db.delete(foto)
    await db.flush()
    await get_blob_store().delete(key)
    return True


@router.delete("/mijn/foto", response_model=MijnSmoelenboekResponse)
async def delete_mijn_foto(
    current_user: SignedInUser,
    db: AsyncSession = Depends(get_db),
) -> MijnSmoelenboekResponse:
    """Withdraw consent: the photo and its file are deleted at once."""
    if await _verwijder_foto(db, current_user.id):
        await log_activity(db, current_user, None, "person.foto_verwijderd")
    return await _mijn(db, current_user)


@router.get("/fotos", response_model=ZichtbareFotosResponse)
async def get_zichtbare_fotos(
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("people:read")),
) -> ZichtbareFotosResponse:
    """Every photo the caller may see, as person id -> version token.

    One request per page instead of a lookup per avatar; the avatar builds
    the image URL from the token.
    """
    fotos = await zichtbare_fotos(db, current_user.id if current_user else None)
    return ZichtbareFotosResponse(fotos={str(k): v for k, v in fotos.items()})


@router.get("/fotos/{person_id}")
async def get_foto(
    person_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("people:read")),
) -> Response:
    """The photo itself. 404 when absent and when not visible alike."""
    foto = await db.get(PersonFoto, person_id)
    if foto is None:
        raise _NIET_GEVONDEN
    index = await kring_index(db)
    if not foto_zichtbaar(index, foto, current_user.id if current_user else None):
        raise _NIET_GEVONDEN
    data = await get_blob_store().get(foto.blob_key)
    if data is None:
        raise _NIET_GEVONDEN
    return Response(
        content=data,
        media_type="image/webp",
        headers={
            # private: never in a shared cache. Five minutes keeps a page of
            # avatars from refetching on every render; a new upload changes
            # the URL (?v=), withdrawing deletes the file on the server.
            "Cache-Control": "private, max-age=300",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/fotos/{person_id}", status_code=204)
async def delete_foto_beheer(
    person_id: UUID,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> Response:
    """A super admin may remove someone's photo (never upload one for them)."""
    if not perm_ctx.is_super_admin:
        raise HTTPException(403, "Alleen systeembeheerders mogen dit")
    if not await _verwijder_foto(db, person_id):
        raise _NIET_GEVONDEN
    await log_activity(
        db,
        current_user,
        None,
        "person.foto_verwijderd_door_beheer",
        details={"person_id": str(person_id)},
    )
    return Response(status_code=204)


@router.get("", response_model=SmoelenboekResponse)
async def get_smoelenboek(
    current_user: OptionalUser,
    kring: str | None = Query(None, description="Slug of the circle"),
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("people:read")),
) -> SmoelenboekResponse:
    """The people of one of the caller's circles, with their units and photos.

    Only members see a circle; asking for another circle gives 404.
    """
    viewer_id = current_user.id if current_user else None
    index = await kring_index(db)
    mijn_ids = index.kringen_van(viewer_id) if viewer_id else set()
    mijn = [s.kring for s in index.scopes if s.kring.id in mijn_ids]
    mijn.sort(key=lambda k: k.naam)
    if not mijn:
        if kring is not None:
            raise HTTPException(404, "Kring niet gevonden")
        return SmoelenboekResponse(kringen=[], kring=None)
    if kring is None:
        gekozen = mijn[0]
    else:
        gekozen = next((k for k in mijn if k.slug == kring), None)
        if gekozen is None:
            raise HTTPException(404, "Kring niet gevonden")
    scope = index.scope(gekozen.id)
    assert scope is not None
    leden = index.leden_per_kring[gekozen.id]
    today = date.today()

    eenheid_ids = set(scope.eenheid_ids)
    alle_ids = eenheid_ids | await get_ancestor_ids(db, list(eenheid_ids))
    eenheden = {
        e.id: e
        for e in (
            await db.execute(
                select(OrganisatieEenheid).where(OrganisatieEenheid.id.in_(alle_ids))
            )
        ).scalars()
    }

    def werkgever(eenheid_id: UUID) -> str | None:
        e = eenheden.get(eenheid_id)
        seen: set[UUID] = set()
        while e is not None and e.type in _ONDERDEEL_TYPES and e.id not in seen:
            seen.add(e.id)
            e = eenheden.get(e.parent_id) if e.parent_id else None
        if e is None:
            return None
        return e.afkorting or e.naam

    huidig = or_(
        PersonOrganisatieEenheid.eind_datum.is_(None),
        PersonOrganisatieEenheid.eind_datum >= today,
    )
    plaatsingen = (
        (
            await db.execute(
                select(PersonOrganisatieEenheid)
                .options(selectinload(PersonOrganisatieEenheid.werkgever))
                .where(
                    PersonOrganisatieEenheid.person_id.in_(leden),
                    PersonOrganisatieEenheid.start_datum <= today,
                    huidig,
                )
            )
        )
        .scalars()
        .all()
        if leden
        else []
    )
    # An employer is usually outside the kring; its ministry is what we show.
    van_buiten = {p.werkgever_eenheid_id for p in plaatsingen if p.werkgever_eenheid_id}
    if van_buiten:
        buiten_ids = van_buiten | await get_ancestor_ids(db, list(van_buiten))
        for e in await db.scalars(
            select(OrganisatieEenheid).where(
                OrganisatieEenheid.id.in_(buiten_ids - set(eenheden))
            )
        ):
            eenheden[e.id] = e
    svb_leden = (
        (
            await db.execute(
                select(PersoonSamenwerkingsverband).where(
                    PersoonSamenwerkingsverband.person_id.in_(leden),
                    PersoonSamenwerkingsverband.samenwerkingsverband_id.in_(
                        scope.samenwerkingsverband_ids
                    ),
                    PersoonSamenwerkingsverband.start_datum <= today,
                    or_(
                        PersoonSamenwerkingsverband.eind_datum.is_(None),
                        PersoonSamenwerkingsverband.eind_datum >= today,
                    ),
                )
            )
        )
        .scalars()
        .all()
        if leden and scope.samenwerkingsverband_ids
        else []
    )
    svbs = (
        (
            await db.execute(
                select(Samenwerkingsverband)
                .where(Samenwerkingsverband.id.in_(scope.samenwerkingsverband_ids))
                .order_by(Samenwerkingsverband.naam)
            )
        )
        .scalars()
        .all()
        if scope.samenwerkingsverband_ids
        else []
    )
    personen = (
        (
            await db.execute(
                select(Person)
                .where(Person.id.in_(leden), Person.is_active.is_(True))
                .order_by(Person.naam)
            )
        )
        .scalars()
        .all()
        if leden
        else []
    )
    fotos = (
        {
            f.person_id: f
            for f in (
                await db.execute(
                    select(PersonFoto).where(PersonFoto.person_id.in_(leden))
                )
            ).scalars()
        }
        if leden
        else {}
    )

    per_persoon: dict[UUID, list[PersonOrganisatieEenheid]] = {}
    for p in plaatsingen:
        if p.organisatie_eenheid_id in eenheid_ids:
            per_persoon.setdefault(p.person_id, []).append(p)
    svb_per_persoon: dict[UUID, list[PersoonSamenwerkingsverband]] = {}
    for lid in svb_leden:
        svb_per_persoon.setdefault(lid.person_id, []).append(lid)

    out: list[SmoelenboekPersoon] = []
    for person in personen:
        eigen = per_persoon.get(person.id, [])
        in_dienst = [p for p in eigen if p.dienstverband == "in_dienst"]
        foto = fotos.get(person.id)
        out.append(
            SmoelenboekPersoon(
                id=person.id,
                naam=person.naam,
                functie=person.functie,
                foto_versie=(
                    foto_versie(foto)
                    if foto and foto_zichtbaar(index, foto, viewer_id)
                    else None
                ),
                werkgever=(
                    werkgever(in_dienst[0].organisatie_eenheid_id)
                    if in_dienst
                    else next(
                        (
                            werkgever(p.werkgever_eenheid_id)
                            for p in eigen
                            if p.werkgever_eenheid_id
                        ),
                        None,
                    )
                ),
                plaatsingen=[
                    SmoelenboekPlaatsing(
                        eenheid_id=p.organisatie_eenheid_id,
                        dienstverband=p.dienstverband,
                        werkgever=korte_naam(p.werkgever),
                        functietitel=p.functietitel,
                    )
                    for p in eigen
                ],
                samenwerkingsverbanden=[
                    SmoelenboekSvbLid(id=lid.samenwerkingsverband_id, rol=lid.rol)
                    for lid in svb_per_persoon.get(person.id, [])
                ],
            )
        )

    return SmoelenboekResponse(
        kringen=[_kring_out(k) for k in mijn],
        kring=_kring_out(gekozen),
        eenheden=[
            SmoelenboekEenheid(
                id=e.id,
                naam=e.naam,
                type=e.type,
                parent_id=e.parent_id if e.parent_id in eenheid_ids else None,
            )
            for e in sorted(
                (eenheden[i] for i in eenheid_ids if i in eenheden),
                key=lambda e: e.naam,
            )
        ],
        samenwerkingsverbanden=[
            SmoelenboekSamenwerkingsverband(id=s.id, naam=s.naam, type=s.type)
            for s in svbs
        ],
        personen=out,
    )
