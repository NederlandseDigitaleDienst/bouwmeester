"""Which eenheden may read the org plates.

There are names on the plates, so this is a grant of access and stays with
super admins. Reading only: changing plates goes by the role of a person.
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import OptionalUser
from bouwmeester.core.database import get_db
from bouwmeester.core.permissions import PermissionContext, require_permission
from bouwmeester.models.org_plaat import OrgPlaatToegang
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.repositories.org_tree import get_subtree_ids
from bouwmeester.schema.orgplaat_toegang import (
    OrgPlaatToegangEenheid,
    OrgPlaatToegangUpdate,
)
from bouwmeester.services.activity_service import log_activity

router = APIRouter(prefix="/orgplaten/toegang", tags=["orgplaten"])


def _alleen_beheerder(
    perm_ctx: PermissionContext = Depends(require_permission("orgplaat:edit")),
) -> None:
    if not perm_ctx.is_super_admin:
        raise HTTPException(403, "Alleen systeembeheerders bepalen wie de platen ziet")


async def _stand(db: AsyncSession) -> list[OrgPlaatToegangEenheid]:
    eenheden = (
        await db.execute(
            select(OrganisatieEenheid.id, OrganisatieEenheid.naam)
            .where(
                OrganisatieEenheid.id.in_(
                    select(OrgPlaatToegang.organisatie_eenheid_id)
                )
            )
            .order_by(OrganisatieEenheid.naam)
        )
    ).all()
    vandaag = date.today()
    uit = []
    for eenheid_id, naam in eenheden:
        aantal = await db.scalar(
            select(func.count(func.distinct(PersonOrganisatieEenheid.person_id))).where(
                PersonOrganisatieEenheid.organisatie_eenheid_id.in_(
                    await get_subtree_ids(db, [eenheid_id])
                ),
                PersonOrganisatieEenheid.start_datum <= vandaag,
                or_(
                    PersonOrganisatieEenheid.eind_datum.is_(None),
                    PersonOrganisatieEenheid.eind_datum >= vandaag,
                ),
            )
        )
        uit.append(
            OrgPlaatToegangEenheid(id=eenheid_id, naam=naam, personen=aantal or 0)
        )
    return uit


@router.get("/eenheden", response_model=list[OrgPlaatToegangEenheid])
async def get_plaat_toegang(
    db: AsyncSession = Depends(get_db),
    _admin: None = Depends(_alleen_beheerder),
) -> list[OrgPlaatToegangEenheid]:
    """The eenheden whose people may read the plates."""
    return await _stand(db)


@router.put("/eenheden", response_model=list[OrgPlaatToegangEenheid])
async def put_plaat_toegang(
    body: OrgPlaatToegangUpdate,
    current_user: OptionalUser,
    db: AsyncSession = Depends(get_db),
    _admin: None = Depends(_alleen_beheerder),
) -> list[OrgPlaatToegangEenheid]:
    """Replace the list of eenheden whose people may read the plates."""
    ids = set(body.eenheid_ids)
    bestaand = set(
        (
            await db.execute(
                select(OrganisatieEenheid.id).where(OrganisatieEenheid.id.in_(ids))
            )
        ).scalars()
    )
    if ids - bestaand:
        raise HTTPException(404, "Organisatie-eenheid niet gevonden")
    await db.execute(delete(OrgPlaatToegang))
    db.add_all(OrgPlaatToegang(organisatie_eenheid_id=i) for i in ids)
    await db.flush()
    await log_activity(
        db,
        current_user,
        None,
        "orgplaat.toegang_gewijzigd",
        details={"eenheid_ids": sorted(str(i) for i in ids)},
    )
    return await _stand(db)
