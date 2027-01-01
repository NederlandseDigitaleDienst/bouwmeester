"""De kolom van een lead volgt zijn casus.

Zodra uit een lead een casus is gestart, bepaalt de RegelReis waar de lead op
het leadbord staat. Zelf verslepen kan dan niet meer (routes/leads.py):

- casus afgewezen: lead in Afgewezen;
- casus in de koelkast: lead in Koelkast;
- casus in de laatste fase (afgerond): lead in Done;
- anders: lead terug in de startkolom, als hij in een van die drie stond.

Heeft het initiatief zo'n kolom niet (weggehaald), dan geldt de startkolom.
Wie de casus stilzette en waarom gaat mee, zodat het kaartje van de lead
hetzelfde zegt als dat van de casus.
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.models.casus import Casus
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.repositories.casus import CasusRepository
from bouwmeester.repositories.lead import LeadRepository
from bouwmeester.repositories.lead_column import LeadColumnRepository
from bouwmeester.schema.lead_column import AFGEWEZEN_SLUG, DONE_SLUG, KOELKAST_SLUG
from bouwmeester.services.publieke_casussen import is_afgerond, laatste_fase

VOLGKOLOMMEN = frozenset({KOELKAST_SLUG, DONE_SLUG, AFGEWEZEN_SLUG})


def volgkolom(casus: Casus, laatste: str | None) -> str | None:
    """De kolom die bij de stand van de casus hoort; None is de startkolom."""
    if casus.afgewezen_sinds is not None:
        return AFGEWEZEN_SLUG
    if casus.koelkast_sinds is not None:
        return KOELKAST_SLUG
    if is_afgerond(casus, laatste):
        return DONE_SLUG
    return None


async def laat_lead_volgen(
    db: AsyncSession,
    casus: Casus,
    author_id: UUID | None = None,
    *,
    naar_start: bool = False,
) -> None:
    """Zet de lead van deze casus in de kolom die bij de casus hoort.

    Hoort daar geen volgkolom bij, dan blijft een lead buiten de volgkolommen
    staan, tenzij `naar_start`: dan gaat hij naar de startkolom.

    Verwacht dat casus.lead en casus.initiatief geladen zijn.
    """
    lead: Lead = casus.lead
    doel = volgkolom(casus, laatste_fase(casus.initiatief))
    if doel is not None and casus.initiatief_id is not None:
        kolommen = await LeadColumnRepository(db).list_for_initiatief(
            casus.initiatief_id
        )
        if doel not in {k.slug for k in kolommen}:
            doel = None
    if doel is None:
        if lead.stage not in VOLGKOLOMMEN and not naar_start:
            return
        doel = await CasusRepository(db).start_stage_for_lead(lead)
    if lead.stage != doel:
        # Via de repository, zodat de stap in de tijdlijn van de lead komt.
        await LeadRepository(db).move(lead.id, doel, author_id=author_id)
    # Rechtstreeks: een oude koelkast heeft nog geen "door".
    lead.stilstand_door = lead.stilstand_reden = None
    lead.stilstand_verwacht_terug = lead.uitkomst = None
    if doel == AFGEWEZEN_SLUG:
        lead.stilstand_door = casus.afgewezen_door
        lead.stilstand_reden = casus.afgewezen_reden
    elif doel == KOELKAST_SLUG and casus.koelkast_sinds is not None:
        lead.stilstand_door = casus.koelkast_door
        lead.stilstand_reden = casus.koelkast_reden
        lead.stilstand_verwacht_terug = casus.koelkast_verwacht_terug
    await db.flush()


async def laat_leads_volgen(
    db: AsyncSession, initiatief: Initiatief, author_id: UUID | None = None
) -> None:
    """Alle leads met een casus in dit initiatief, na een andere funnel."""
    for casus in await _casussen(db, Casus.initiatief_id == initiatief.id):
        await laat_lead_volgen(db, casus, author_id)


async def herstel_na_kolom_weg(
    db: AsyncSession, lead_ids: list[UUID], author_id: UUID | None = None
) -> None:
    """Leads die met een verwijderde kolom zijn meeverhuisd.

    Wie een casus heeft, gaat naar de kolom die daarbij hoort, en niet naar
    de kolom die voor de hele groep is gekozen.
    """
    if not lead_ids:
        return
    for casus in await _casussen(db, Casus.lead_id.in_(lead_ids)):
        await laat_lead_volgen(db, casus, author_id, naar_start=True)


async def _casussen(db: AsyncSession, voorwaarde) -> list[Casus]:
    # Vastgehouden en vers gelezen: een casus die net wijzigt, telt mee.
    stmt = (
        select(Casus)
        .where(voorwaarde)
        .order_by(Casus.id)
        .options(selectinload(Casus.lead), selectinload(Casus.initiatief))
        .with_for_update(of=Casus)
        .execution_options(populate_existing=True)
    )
    return list((await db.execute(stmt)).scalars().all())
