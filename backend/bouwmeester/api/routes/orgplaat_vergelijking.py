"""Compare an org plate with the organisation, and take over what differs.

Every change goes through the route that the app itself uses for it, as the
person who asks: the same guards, history, notifications and audit log. The
right to edit plates gives no say over the organisation.
"""

from collections.abc import Awaitable, Callable
from datetime import date, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.api.routes.organisatie import create_organisatie, update_organisatie
from bouwmeester.api.routes.orgplaten import _door, _get
from bouwmeester.api.routes.people import (
    add_person_organisatie,
    update_person_organisatie,
)
from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.org_context import OrgContext, get_org_context
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.models.org_plaat import OrgPlaat
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.schema.organisatie_eenheid import (
    OrganisatieEenheidCreate,
    OrganisatieEenheidUpdate,
)
from bouwmeester.schema.orgplaat_vergelijking import (
    NietGelukt,
    OrgPlaatOvername,
    OrgPlaatOvernameResultaat,
    OrgPlaatVergelijking,
    VakKoppeling,
    VakKoppelingen,
)
from bouwmeester.schema.person import PersonOrganisatieCreate, PersonOrganisatieUpdate
from bouwmeester.services.activity_service import log_activity
from bouwmeester.services.orgplaat_service import (
    bewaar_versie,
    koppel_vakken,
    layout_sha256,
)
from bouwmeester.services.orgplaat_vergelijking import (
    herken,
    laad_organisatie,
    omhullende,
    vergelijk,
)

router = APIRouter(prefix="/orgplaten", tags=["orgplaten"])


@router.get("/{slug}/vergelijking", response_model=OrgPlaatVergelijking)
async def get_vergelijking(
    slug: str,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatVergelijking:
    """What the boxes of a plate stand for, and where the organisation differs."""
    return await vergelijk(db, await _get(db, slug))


async def _bewaar_vakken(
    db: AsyncSession, koppelingen: dict[str, str | None], door: UUID | None
) -> int:
    """Link boxes on every plate that can still change. The same id is the same
    box on each of them; a frozen plate stays as it was."""
    aantal = 0
    for plaat in (
        await db.execute(
            select(OrgPlaat).where(OrgPlaat.bevroren_at.is_(None)).with_for_update()
        )
    ).scalars():
        layout, gewijzigd = koppel_vakken(plaat.layout, koppelingen)
        if not gewijzigd:
            continue
        plaat.layout = layout
        plaat.layout_sha256 = layout_sha256(plaat)
        aantal += gewijzigd
        await bewaar_versie(
            db, plaat, notitie="Vakken aan de organisatie gekoppeld", door_id=door
        )
    return aantal


async def _waarden(
    db: AsyncSession, vakken: list[VakKoppeling]
) -> dict[str, str | None]:
    uit: dict[str, str | None] = {}
    for v in vakken:
        if v.soort in ("los", "geen"):
            uit[v.node_id] = "los" if v.soort == "los" else None
            continue
        model = OrganisatieEenheid if v.soort == "eenheid" else Samenwerkingsverband
        if v.id is None or await db.get(model, v.id) is None:
            raise HTTPException(422, "Kies een eenheid die bestaat")
        uit[v.node_id] = f"{v.soort}:{v.id}"
    return uit


@router.put("/{slug}/vakken", response_model=OrgPlaatVergelijking)
async def put_vakken(
    slug: str,
    body: VakKoppelingen,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _perm=Depends(require_permission("orgplaat:edit")),
) -> OrgPlaatVergelijking:
    """Say what boxes stand for. Returns the new comparison."""
    plaat = await _get(db, slug)
    if plaat.bevroren_at is not None:
        raise HTTPException(409, "Deze plaat is bevroren. Koppel op de nieuwste.")
    aantal = await _bewaar_vakken(
        db, await _waarden(db, body.vakken), await _door(current_user, db)
    )
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.vakken_gekoppeld",
        details={"slug": slug, "vakken": aantal},
    )
    return await vergelijk(db, plaat)


@router.post("/{slug}/overnemen", response_model=OrgPlaatOvernameResultaat)
async def neem_plaat_over(
    slug: str,
    body: OrgPlaatOvername,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
    org_ctx: OrgContext = Depends(get_org_context),
) -> OrgPlaatOvernameResultaat:
    """Change the organisation where the plate is right.

    Only what the comparison shows at this moment can be taken over. Each
    change stands on its own: one that is refused is reported and the rest
    goes on.
    """
    plaat = await _get(db, slug)
    stand = await vergelijk(db, plaat)
    if not stand.kan_overnemen:
        raise HTTPException(409, stand.reden)
    if body.per > date.today():
        raise HTTPException(
            422, "Een verandering gaat meteen in. Kies vandaag of een eerdere datum."
        )
    door = await _door(current_user, db)
    uit = OrgPlaatOvernameResultaat()

    async def probeer(
        wat: str, mag: tuple[str, ...], doe: Callable[[], Awaitable[object]]
    ) -> bool:
        # The functions below are called directly, so the gate that FastAPI
        # puts in front of them is repeated here.
        try:
            if not perm_ctx.has_any_permission(*mag):
                raise HTTPException(403, "Daar heb je geen rechten voor")
            async with db.begin_nested():
                await doe()
        except HTTPException as e:
            uit.niet_gelukt.append(NietGelukt(wat=wat, waarom=str(e.detail)))
            return False
        return True

    def verouderd(wat: str) -> None:
        uit.niet_gelukt.append(
            NietGelukt(
                wat=wat, waarom="Dit is intussen veranderd. Kijk het opnieuw na."
            )
        )

    beheer = ("org:create", "org:manage")
    koppelingen = await _waarden(db, body.vakken)
    if koppelingen:
        uit.gekoppeld = await _bewaar_vakken(db, koppelingen, door)

    # New eenheden from the outside in, so an inner one finds the outer one.
    nodes = plaat.layout.get("nodes", [])
    rond = omhullende(nodes)
    onbekend = {o.node_id for o in stand.onbekend}
    for nieuw in sorted(body.nieuw, key=lambda n: len(rond.get(n.node_id, []))):
        if nieuw.node_id not in onbekend:
            verouderd(nieuw.naam)
            continue
        h = herken(plaat.layout["nodes"], rond, await laad_organisatie(db))
        ouder = h.dichtstbij(rond[nieuw.node_id])
        if ouder is None:
            uit.niet_gelukt.append(
                NietGelukt(
                    wat=nieuw.naam,
                    waarom="Het ligt in geen vak dat een eenheid is. Koppel dat eerst.",
                )
            )
            continue
        gemaakt: list[UUID] = []

        async def maak(nieuw=nieuw, ouder_id=ouder[1], gemaakt=gemaakt) -> None:
            eenheid = await create_organisatie(
                OrganisatieEenheidCreate(
                    naam=nieuw.naam,
                    type=nieuw.type,
                    parent_id=ouder_id,
                    geldig_van=body.per,
                ),
                current_user,
                None,
                db,
                perm_ctx,
            )
            gemaakt.append(eenheid.id)

        if await probeer(nieuw.naam, beheer, maak):
            uit.aangemaakt += 1
            await _bewaar_vakken(db, {nieuw.node_id: f"eenheid:{gemaakt[0]}"}, door)

    # A change keeps the link it was based on, so a later rename does not
    # lose the box.
    vast: dict[str, str | None] = {}
    plekken = {(a.eenheid.id, a.naar.id): a for a in stand.andere_plek}
    for v in body.verplaats:
        plek = plekken.get((v.eenheid_id, v.naar_id))
        if plek is None:
            verouderd("Een verplaatsing")
            continue
        if await probeer(
            f"{plek.eenheid.naam} naar {plek.naar.naam}",
            beheer,
            lambda v=v: update_organisatie(
                v.eenheid_id,
                OrganisatieEenheidUpdate(parent_id=v.naar_id, wijzig_datum=body.per),
                current_user,
                None,
                db,
                perm_ctx,
                org_ctx,
            ),
        ):
            uit.verplaatst += 1
            vast[plek.node_id] = f"eenheid:{v.eenheid_id}"

    namen = {a.eenheid.id: a for a in stand.andere_naam}
    for r in body.hernoem:
        naam = namen.get(r.eenheid_id)
        if naam is None:
            verouderd(r.naam)
            continue
        if await probeer(
            f"{naam.eenheid.naam} hernoemen",
            beheer,
            lambda r=r: update_organisatie(
                r.eenheid_id,
                OrganisatieEenheidUpdate(naam=r.naam, wijzig_datum=body.per),
                current_user,
                None,
                db,
                perm_ctx,
                org_ctx,
            ),
        ):
            uit.hernoemd += 1

    elders = {(p.person_id, p.naar.id): p for p in stand.persoon_elders}
    for p in body.plaats:
        verschil = elders.get((p.person_id, p.naar_id))
        if verschil is None or (
            p.verhuist_van is not None
            and p.verhuist_van not in {n.id for n in verschil.nu}
        ):
            persoon = await db.get(Person, p.person_id)
            verouderd(persoon.naam if persoon else "Een plaatsing")
            continue

        async def plaats(p=p) -> None:
            oud = (
                await db.get(PersonOrganisatieEenheid, p.verhuist_van)
                if p.verhuist_van
                else None
            )
            await add_person_organisatie(
                p.person_id,
                PersonOrganisatieCreate(
                    organisatie_eenheid_id=p.naar_id,
                    dienstverband=(
                        oud.dienstverband
                        if oud
                        else "ingehuurd"
                        if p.ingehuurd
                        else "in_dienst"
                    ),
                    start_datum=body.per,
                ),
                current_user,
                None,
                db,
                perm_ctx,
            )
            if oud is not None:
                # The end date is the last day that counts.
                await update_person_organisatie(
                    p.person_id,
                    oud.id,
                    PersonOrganisatieUpdate(
                        eind_datum=max(oud.start_datum, body.per - timedelta(days=1))
                    ),
                    current_user,
                    None,
                    db,
                    perm_ctx,
                )

        if await probeer(
            f"{verschil.naam} naar {verschil.naar.naam}", ("people:update",), plaats
        ):
            uit.geplaatst += 1

    if vast:
        await _bewaar_vakken(db, vast, door)
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.overgenomen",
        details={"slug": slug, **uit.model_dump(exclude={"niet_gelukt"})},
    )
    return uit
