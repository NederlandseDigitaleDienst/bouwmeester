"""Beantwoorde onderzoeksvragen die naar buiten mogen.

De casus gaat nooit naar buiten. Wat van een onderzoeksvraag naar buiten gaat, is
alleen de publieke tekst (vraag en antwoord) die iemand bewust vrijgaf, en
alleen zolang de vraag afgerond is. Deze module is de enige plek die bepaalt
welke vragen dat zijn; de tab Updates, de publieke pagina en de mailbrief
lezen allemaal hier.

Het onderzoeksverslag gaat mee als de vraag naar buiten mag en iemand akkoord
gaf voor het verslag zelf (openbaar_op). Trekt iemand de vraag in, of gaat
hij weer open, dan vervalt dat akkoord (repositories/issue.py): opnieuw
vrijgeven brengt het verslag pas na een nieuw akkoord weer naar buiten.
Buiten heet het bestand naar de publieke vraag, niet naar de naam waaronder
het binnen werd geüpload.
"""

import re
import unicodedata
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import contains_eager, selectinload

from bouwmeester.models.casus import Casus
from bouwmeester.models.issue import Issue
from bouwmeester.models.onderzoeksverslag import Onderzoeksverslag
from bouwmeester.schema.initiatief_update import PubliekeVraag, PubliekeVraagBuiten
from bouwmeester.schema.onderzoeksverslag import PubliekVerslag
from bouwmeester.schema.publieke_tekst import verwijzingen_als_tekst

# De extensie bij elk type dat een verslag mag zijn (VERSLAG_CONTENT_TYPES).
_EXTENSIE = {
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.oasis.opendocument.text": ".odt",
}


def is_buiten(issue: Issue) -> bool:
    """Mag deze vraag nu naar buiten? Vrijgegeven, afgerond, met tekst.

    Hetzelfde als _buiten_filter, maar dan voor een geladen vraag.
    """
    return (
        issue.published_at is not None
        and issue.status == "done"
        and issue.is_onderzoeksvraag
        and bool((issue.public_title or "").strip())
        and bool((issue.public_answer or "").strip())
    )


def is_buiten_bij(issue: Issue, initiatief_id: UUID) -> bool:
    """is_buiten, en de vraag hoort (nog) bij dit initiatief.

    Verhuizen kan nu alleen binnen een initiatief, maar een update toont
    nooit een vraag van een ander initiatief, ook niet als dat ooit kan.
    Vraagt een geladen `issue.casus`: hoort de vraag bij een casus, dan telt
    ook het initiatief van die casus.
    """
    if not is_buiten(issue):
        return False
    if issue.casus is None:
        return issue.initiatief_id == initiatief_id
    return issue.casus.initiatief_id == initiatief_id and (
        issue.initiatief_id is None or issue.initiatief_id == initiatief_id
    )


def _van_initiatief(initiatief_id: UUID):
    """De vraag hoort bij dit initiatief, en zijn casus (als hij er een heeft)
    ook. Is initiatief_id leeg (een vraag uit een oude versie van de app), dan
    telt het initiatief van de casus. Vraagt een outer join op Casus."""
    return (
        func.coalesce(Issue.initiatief_id, Casus.initiatief_id) == initiatief_id,
        or_(Issue.casus_id.is_(None), Casus.initiatief_id == initiatief_id),
    )


def _buiten_filter():
    return (
        Issue.published_at.is_not(None),
        Issue.status == "done",
        Issue.is_onderzoeksvraag.is_(True),
        func.length(func.trim(Issue.public_title)) > 0,
        func.length(func.trim(Issue.public_answer)) > 0,
    )


async def vrijgegeven_vragen(db: AsyncSession, initiatief_id: UUID) -> list[Issue]:
    """Alle vragen van dit initiatief die nu naar buiten mogen, nieuwste eerst."""
    stmt = (
        select(Issue)
        .outerjoin(Casus, Casus.id == Issue.casus_id)
        .where(*_van_initiatief(initiatief_id), *_buiten_filter())
        .options(selectinload(Issue.verslag), selectinload(Issue.casus))
        .order_by(Issue.published_at.desc(), Issue.id)
    )
    return list((await db.execute(stmt)).scalars().all())


async def publiek_verslag_bestand(
    db: AsyncSession, initiatief_id: UUID, verslag_id: UUID
) -> Onderzoeksverslag | None:
    """Het verslag als het nu op de publieke pagina van dit initiatief staat.

    Akkoord gegeven, en de vraag mag naar buiten. Anders None, zonder
    onderscheid: wie raadt, leert niets over wat er binnen bestaat.
    """
    stmt = (
        select(Onderzoeksverslag)
        .join(Onderzoeksverslag.issue)
        .outerjoin(Casus, Casus.id == Issue.casus_id)
        .where(
            Onderzoeksverslag.id == verslag_id,
            Onderzoeksverslag.openbaar_op.is_not(None),
            *_van_initiatief(initiatief_id),
            *_buiten_filter(),
        )
        # De vraag erbij, voor de naam van het bestand buiten.
        .options(contains_eager(Onderzoeksverslag.issue))
    )
    return (await db.execute(stmt)).scalar_one_or_none()


def publieke_verslagnaam(issue: Issue, content_type: str) -> str:
    """De naam van het verslag buiten: afgeleid van de publieke vraag.

    De naam waaronder iemand het bestand uploadde, blijft binnen: die kan
    een naam, een gemeente of "concept-v3" bevatten. Buiten heet het
    `onderzoeksverslag-<publieke-vraag>.pdf`, in ASCII, hooguit 60 tekens
    van de vraag.
    """
    vraag = verwijzingen_als_tekst(issue.public_title) or ""
    ascii_vraag = (
        unicodedata.normalize("NFKD", vraag).encode("ascii", "ignore").decode()
    )
    stam = re.sub(r"[^a-z0-9]+", "-", ascii_vraag.lower()).strip("-")[:60].strip("-")
    extensie = _EXTENSIE.get(content_type, "")
    return (
        f"onderzoeksverslag-{stam}{extensie}"
        if stam
        else f"onderzoeksverslag{extensie}"
    )


def publiek_verslag(issue: Issue) -> PubliekVerslag | None:
    """Het verslag van een vraag die naar buiten mag, als het openbaar is.

    Vraagt een geladen `issue.verslag`.
    """
    v = issue.verslag
    if v is None or v.openbaar_op is None:
        return None
    return PubliekVerslag(
        id=v.id,
        bestandsnaam=publieke_verslagnaam(issue, v.content_type),
        content_type=v.content_type,
        bestandsgrootte=v.bestandsgrootte,
    )


async def vragen_voor_update(
    db: AsyncSession, initiatief_id: UUID, vraag_ids: list[UUID]
) -> list[Issue]:
    """De vragen die een update meeneemt; 400 als er één niet mag.

    Alleen vrijgegeven vragen van hetzelfde initiatief. Een onbekende vraag en
    een vraag van een ander initiatief geven dezelfde melding, zodat het
    bestaan van andermans vragen niet lekt.
    """
    uniek = list(dict.fromkeys(vraag_ids))
    if not uniek:
        return []
    toegestaan = {i.id: i for i in await vrijgegeven_vragen(db, initiatief_id)}
    if any(vid not in toegestaan for vid in uniek):
        raise HTTPException(
            status_code=400,
            detail=(
                "Een update neemt alleen vrijgegeven, beantwoorde "
                "onderzoeksvragen van dit initiatief mee"
            ),
        )
    return [toegestaan[vid] for vid in uniek]


def als_publieke_vraag(issue: Issue) -> PubliekeVraag:
    return PubliekeVraag(
        id=issue.id,
        vraag=verwijzingen_als_tekst(issue.public_title) or "",
        antwoord=verwijzingen_als_tekst(issue.public_answer) or "",
        published_at=issue.published_at,
        verslag=publiek_verslag(issue),
    )


def als_vraag_buiten(issue: Issue) -> PubliekeVraagBuiten:
    return PubliekeVraagBuiten(
        vraag=verwijzingen_als_tekst(issue.public_title) or "",
        antwoord=verwijzingen_als_tekst(issue.public_answer) or "",
        published_at=issue.published_at,
        verslag=publiek_verslag(issue),
    )
