"""The weekly message about leads: one direct message, only when something waits.

The bot starts this by itself, so everything here is about restraint:

- At most one message per person per week, on Monday morning (Tuesday if the
  worker was down), and none when nothing waits for that person.
- It builds up (``_ruimte``).  First only an explanation, then two weeks with at
  most two leads that moved recently, and from then on at most three, older ones
  included.  So nobody gets the whole backlog when it is turned on.
- A lead that was asked about stays away for four weeks, whatever the answer.
- Each part can be turned off, at Instellingen.  Who turned all of them off, is
  away, or could not log in today gets nothing.

What is in it is read as the one who gets it (``view_as``), never with the eyes
of the worker.  No model reads or writes this text.

The answers are links to the app.  Real buttons under a message do nothing here:
Mattermost does not call our address when someone clicks one (see
``MattermostService.format_notification``).

Off until an admin sets ``LEADS_WEEKBERICHT_ENABLED``.
"""

import logging
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import and_, delete, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.config import get_settings
from bouwmeester.core.database import async_session
from bouwmeester.core.permissions import build_permission_context
from bouwmeester.core.personal_api_key import could_log_in_now
from bouwmeester.core.visibility import view_as
from bouwmeester.core.whitelist import refresh_whitelist_cache
from bouwmeester.models.absence import Absence
from bouwmeester.models.casus import Casus
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_update import LeadUpdatePost
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.weekbericht import MISLUKT, OVERZICHT, UITLEG, Weekbericht
from bouwmeester.repositories.lead import _non_active_subq
from bouwmeester.repositories.parlementair_item import ParlementairItemRepository
from bouwmeester.schema.lead_column import DEFAULT_ACTIVE_SLUGS
from bouwmeester.services.mattermost_assistent import voor_mattermost
from bouwmeester.services.mattermost_service import (
    MattermostService,
    _load_mattermost_config,
)
from bouwmeester.services.mattermost_utils import (
    escape_mattermost_md,
    escape_mattermost_prose,
)
from bouwmeester.services.parlementair_alert_service import _nl_datum
from bouwmeester.utils.tiptap import tiptap_to_plain

logger = logging.getLogger(__name__)

STILSTAND, ACTIES, ZONDER_EIGENAAR = ONDERDELEN = (
    "stilstand",
    "acties",
    "zonder_eigenaar",
)

_AMSTERDAM = ZoneInfo("Europe/Amsterdam")
_STIL_NA = timedelta(days=14)
_RECENT = timedelta(weeks=6)
_NIET_OPNIEUW = timedelta(weeks=4)
_BEWAREN = timedelta(days=90)
_MAX_ZONDER_EIGENAAR = 2


@dataclass
class Vraag:
    """A lead, and why it is in the message."""

    lead: Lead
    bewogen: datetime
    nieuwe_stukken: int = 0


@dataclass
class Bericht:
    vragen: list[Vraag] = field(default_factory=list)
    zonder_eigenaar: list[Lead] = field(default_factory=list)
    zonder_eigenaar_totaal: int = 0

    def __bool__(self) -> bool:
        return bool(self.vragen or self.zonder_eigenaar)

    @property
    def lead_ids(self) -> list[str]:
        leads = [v.lead for v in self.vragen] + self.zonder_eigenaar
        return [str(lead.id) for lead in leads]


# ---------------------------------------------------------------------------
# When
# ---------------------------------------------------------------------------


def _maandag(moment: datetime) -> date:
    day = moment.astimezone(_AMSTERDAM).date()
    return day - timedelta(days=day.weekday())


def is_moment(now: datetime) -> bool:
    """Monday between nine and twelve; Tuesday for what Monday missed."""
    local = now.astimezone(_AMSTERDAM)
    return local.weekday() in (0, 1) and 9 <= local.hour < 12


def _ruimte(weken: int) -> tuple[int, timedelta | None]:
    """How many leads, and how recently moved, this many weeks after the start."""
    return (2, _RECENT) if weken <= 2 else (3, None)


# ---------------------------------------------------------------------------
# What
# ---------------------------------------------------------------------------


def _laatst_bewogen():
    """The last moment someone did something with a lead.

    ``greatest`` skips what is empty.
    """
    last_activity = (
        select(func.max(LeadActivity.created_at))
        .where(LeadActivity.lead_id == Lead.id)
        .correlate(Lead)
        .scalar_subquery()
    )
    last_update = (
        select(
            func.max(
                func.greatest(LeadUpdatePost.created_at, LeadUpdatePost.updated_at)
            )
        )
        .where(LeadUpdatePost.lead_id == Lead.id)
        .correlate(Lead)
        .scalar_subquery()
    )
    return func.greatest(Lead.created_at, Lead.updated_at, last_activity, last_update)


def _open():
    """Still being worked on: not closed, parked or done, and no casus yet."""
    return and_(
        ~exists().where(Casus.lead_id == Lead.id),
        or_(
            Lead.stage == "inbox",
            and_(
                Lead.initiatief_id.is_not(None), Lead.stage.notin_(_non_active_subq())
            ),
            and_(Lead.initiatief_id.is_(None), Lead.stage.in_(DEFAULT_ACTIVE_SLUGS)),
        ),
    )


async def stel_samen(
    db: AsyncSession,
    person: Person,
    *,
    now: datetime,
    maximum: int = 3,
    sinds: datetime | None = None,
    overslaan: set[UUID] | None = None,
) -> Bericht:
    """What waits for *person*.  The session must be bound to them.

    *sinds*: only leads that moved after this.  *overslaan*: leads they were
    asked about not long ago.
    """
    uit = set(person.weekbericht_uit)
    today = now.astimezone(_AMSTERDAM).date()
    moved = _laatst_bewogen()
    narrowed = [_open(), Lead.id.notin_(overslaan or set())]
    if sinds is not None:
        narrowed.append(moved >= sinds)

    reasons = []
    if ACTIES not in uit:
        reasons.append(Lead.next_action_date < today)
    if STILSTAND not in uit:
        # A date that is still to come means someone has a plan.
        reasons.append(
            and_(Lead.next_action_date.is_(None), moved < now - _STIL_NA),
        )
    bericht = Bericht()
    if reasons:
        rows = await db.execute(
            select(Lead, moved)
            .where(
                *narrowed,
                or_(*reasons),
                or_(
                    Lead.assignee_id == person.id,
                    and_(
                        Lead.assignee_id.is_(None),
                        Lead.initiatief_id.is_(None),
                        Lead.brought_by_id == person.id,
                    ),
                ),
            )
            .order_by(moved.desc(), Lead.id)
            .limit(maximum)
        )
        bericht.vragen = [Vraag(lead, at) for lead, at in rows]
        rights = await build_permission_context(db, person)
        if rights.has_permission("parlementair:read"):
            stukken = ParlementairItemRepository(db)
            for vraag in bericht.vragen:
                _, vraag.nieuwe_stukken = await stukken.get_for_lead(
                    vraag.lead, since=vraag.bewogen, limit=1
                )

    if ZONDER_EIGENAAR not in uit and len(bericht.vragen) < maximum:
        mine = select(ResourcePermission.resource_id).where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.person_id == person.id,
            ResourcePermission.rol == "eigenaar",
        )
        rows = await db.execute(
            select(Lead, func.count().over())
            .where(
                *narrowed,
                Lead.assignee_id.is_(None),
                Lead.initiatief_id.in_(mine),
                # Someone who just put it there may still be dividing the work.
                Lead.created_at < now - timedelta(days=7),
            )
            .order_by(moved.desc(), Lead.id)
            .limit(min(_MAX_ZONDER_EIGENAAR, maximum - len(bericht.vragen)))
        )
        for lead, total in rows:
            bericht.zonder_eigenaar.append(lead)
            bericht.zonder_eigenaar_totaal = total
    return bericht


# ---------------------------------------------------------------------------
# The text
# ---------------------------------------------------------------------------

_TELWOORD = {1: "één", 2: "twee", 3: "drie"}


def _app(path: str) -> str:
    return f"{get_settings().FRONTEND_URL.rstrip('/')}{path}"


def _kort(text: str, size: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= size else f"{text[: size - 1].rstrip()}…"


def _leadlink(lead: Lead) -> str:
    title = voor_mattermost(_kort(lead.title, 90))
    return f"[{escape_mattermost_md(title)}]({_app(f'/leads?lead={lead.id}')})"


def _reden(vraag: Vraag, today: date) -> str:
    lead = vraag.lead
    if lead.next_action_date and lead.next_action_date < today:
        reason = f"De actie van {_nl_datum(lead.next_action_date)}"
        action = _kort(tiptap_to_plain(lead.next_action) or "", 100)
        if action:
            text = voor_mattermost(escape_mattermost_prose(action))
            return f"{reason} staat nog open: {text}"
        return f"{reason} staat nog open."
    moved = vraag.bewogen.astimezone(_AMSTERDAM).date()
    return f"Sinds {_nl_datum(moved)} is er niets mee gebeurd."


def _stukken(count: int) -> str:
    if count == 1:
        return "Er verscheen wel een nieuw stuk over."
    return f"Er verschenen wel {count} nieuwe stukken over." if count else ""


def overzicht_tekst(bericht: Bericht, today: date) -> str:
    parts = []
    count = len(bericht.vragen)
    if count:
        parts.append(
            "Eén lead wacht op jou."
            if count == 1
            else f"{_TELWOORD[count].capitalize()} leads wachten op jou."
        )
    for vraag in bericht.vragen:
        extra = _stukken(vraag.nieuwe_stukken)
        answers = " · ".join(
            f"[{label}]({_app(f'/leads?lead={vraag.lead.id}&antwoord={answer}')})"
            for label, answer in (
                ("Nog actueel", "actueel"),
                ("Parkeren", "parkeren"),
                ("Sluiten", "sluiten"),
            )
        )
        reason = f"{_reden(vraag, today)}{' ' + extra if extra else ''}"
        parts.append(f"**{_leadlink(vraag.lead)}**\n{reason}\n{answers}")
    if bericht.zonder_eigenaar:
        names = [_leadlink(lead) for lead in bericht.zonder_eigenaar]
        more = bericht.zonder_eigenaar_totaal - len(names)
        if more > 0:
            names.append(f"nog {more}")
        listed = " en ".join(
            [", ".join(names[:-1]), names[-1]] if len(names) > 1 else names
        )
        verb = "heeft" if bericht.zonder_eigenaar_totaal == 1 else "hebben"
        parts.append(f"Nog geen eigenaar in jouw initiatief {verb}: {listed}.")
    parts.append(f"[Minder of niets ontvangen]({_app('/instellingen#weekbericht')})")
    return "\n\n".join(parts)


def uitleg_tekst() -> str:
    return (
        "Hoi! Vanaf volgende week stuur ik je op maandagochtend hooguit één "
        "bericht over je leads, met alleen wat op jou wacht: een lead die twee "
        "weken stilligt, een actie waarvan de datum voorbij is, of een lead "
        "zonder eigenaar in een initiatief van jou. Is er niets, dan hoor je "
        "niets.\n\n"
        "We beginnen klein: de eerste twee weken hooguit twee leads waar kort "
        "geleden nog aan gewerkt is. Oudere komen daarna, een paar per keer.\n\n"
        f"Liever niet? [Kies wat je wilt horen]({_app('/instellingen#weekbericht')})."
    )


# ---------------------------------------------------------------------------
# Sending
# ---------------------------------------------------------------------------


async def staat_aan(db: AsyncSession) -> bool:
    config = await _load_mattermost_config(db)
    return config.get("LEADS_WEEKBERICHT_ENABLED", "").lower() in ("true", "1")


async def _ontvangers(db: AsyncSession, today: date) -> list[UUID]:
    """Everyone with a linked account who is here today and wants a part of it."""
    await refresh_whitelist_cache(db)
    away = select(Absence.person_id).where(
        Absence.start_date <= today, Absence.end_date >= today
    )
    people = await db.scalars(
        select(Person)
        .join(MattermostUser, MattermostUser.person_id == Person.id)
        .where(Person.is_active, Person.id.notin_(away))
        .order_by(Person.id)
    )
    return [
        p.id
        for p in people
        if could_log_in_now(p) and not set(ONDERDELEN) <= set(p.weekbericht_uit)
    ]


async def _bericht_voor(
    db: AsyncSession, person: Person, now: datetime
) -> tuple[str, str, list[str]] | None:
    """Kind, text and leads of the message *person* gets now, if any."""
    earlier = list(
        await db.scalars(
            select(Weekbericht)
            .where(Weekbericht.person_id == person.id)
            .order_by(Weekbericht.verstuurd_op)
        )
    )
    if any(_maandag(w.verstuurd_op) == _maandag(now) for w in earlier):
        return None
    await view_as(db, person)
    start = next((w for w in earlier if w.soort == UITLEG), None)
    if start is None:
        # Only to who will notice something of it.
        waiting = await stel_samen(db, person, now=now)
        return (UITLEG, uitleg_tekst(), []) if waiting else None

    weeks = (_maandag(now) - _maandag(start.verstuurd_op)).days // 7
    maximum, recent = _ruimte(weeks)
    asked = {
        UUID(lead_id)
        for w in earlier
        if w.soort == OVERZICHT and w.verstuurd_op > now - _NIET_OPNIEUW
        for lead_id in w.leads
    }
    bericht = await stel_samen(
        db,
        person,
        now=now,
        maximum=maximum,
        sinds=now - recent if recent else None,
        overslaan=asked,
    )
    if not bericht:
        return None
    today = now.astimezone(_AMSTERDAM).date()
    return OVERZICHT, overzicht_tekst(bericht, today), bericht.lead_ids


async def verstuur_ronde(now: datetime | None = None) -> int | None:
    """Send what is due.  ``None`` when it is off, else how many went out."""
    now = now or datetime.now(UTC)
    async with async_session() as db:
        mm = MattermostService(db)
        try:
            if not (await mm.is_enabled() and await staat_aan(db)):
                return None
            # Mattermost not there: try again in a quarter of an hour.
            if not is_moment(now) or not await mm.get_bot_user_id():
                return 0
        finally:
            await mm.close()
        today = now.astimezone(_AMSTERDAM).date()
        people = await _ontvangers(db, today)
        # The explanation stays: it says since when someone is in.
        await db.execute(
            delete(Weekbericht).where(
                Weekbericht.soort != UITLEG, Weekbericht.verstuurd_op < now - _BEWAREN
            )
        )
        await db.commit()

    sent = 0
    for person_id in people:
        try:
            sent += await _verstuur_aan(person_id, now)
        except Exception:
            logger.exception("Weekbericht aan %s mislukt", person_id)
    return sent


async def _verstuur_aan(person_id: UUID, now: datetime) -> bool:
    async with async_session() as db:
        person = await db.get(Person, person_id)
        found = await _bericht_voor(db, person, now) if person else None
        if found is None:
            return False
        kind, text, leads = found
        # Noted before it goes: a crash in between costs someone one message,
        # the other way around they would get it again and again.
        row = Weekbericht(
            person_id=person_id, soort=MISLUKT, leads=leads, verstuurd_op=now
        )
        db.add(row)
        await db.commit()
        mm = MattermostService(db)
        try:
            if not await mm.send_dm(person_id, text):
                return False
        finally:
            await mm.close()
        row.soort = kind
        await db.commit()
        return True


async def stuur_voorbeeld(db: AsyncSession, person: Person) -> bool:
    """What someone would get once it is at full size, sent to themselves."""
    now = datetime.now(UTC)
    bericht = await stel_samen(db, person, now=now)
    text = (
        overzicht_tekst(bericht, now.astimezone(_AMSTERDAM).date())
        if bericht
        else "Er wacht nu niets op jou. Je zou deze week dus geen bericht krijgen."
    )
    mm = MattermostService(db)
    try:
        return await mm.is_enabled() and await mm.send_dm(
            person.id, f"_Voorbeeld van het weekbericht_\n\n{text}"
        )
    finally:
        await mm.close()
