"""The bot in a channel: who mentions it talks to one agent that acts.

It reads the whole thread with its files, looks up what is known, and does what
is asked as the person who asks: same routes, same rights, same notifications.
It knows few functions on purpose. They are the ones a thread about a lead
needs, which keeps a round short and leaves the model little to get wrong.

Three limits are kept here and not by the prompt:

- Everyone in the channel reads the answer. So the functions only return what
  belongs to the initiatief of the channel *and* is visible to who asks. The
  contents of a lead (notes, contacts) come along only when everyone in the
  channel is known and may see that initiatief. Anything else goes to the
  assistant in a direct message (``vraag_prive``).
- What it does can be undone, and is done at once. Every change says so under
  the answer, with a link; what undoes it is kept in ``MattermostAntwoord``.
  What carries a warning (access, publishing, sending, deleting) is refused.
- The lines about what was done are written here, from what the route answered.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.config import get_settings
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_column import LeadColumn
from bouwmeester.models.mattermost_antwoord import MattermostAntwoord
from bouwmeester.models.person import Person
from bouwmeester.repositories.initiatief import InitiatiefRepository
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.services.chat_api import ChatApi, FunctieError
from bouwmeester.services.lead_onderzoek import LeadOnderzoek, ToolError
from bouwmeester.services.llm.base import BaseLLMService
from bouwmeester.services.llm.prompts import build_kanaal_agent_prompt
from bouwmeester.services.llm.tool_calls import Call, NoAnswerError, ask, loads
from bouwmeester.services.mattermost_utils import escape_mattermost_md

logger = logging.getLogger(__name__)

_AMSTERDAM = ZoneInfo("Europe/Amsterdam")
MAX_ROUNDS = 8
MAX_CALLS_PER_ROUND = 5
# Until this long after the last change by the bot, a lead counts as its own.
_ZELF_GEWIJZIGD = timedelta(seconds=60)
_CONTACT = re.compile(r"^Contactpersoon: .*$", re.M)
_BEWEERT = re.compile(
    r"\b(aangemaakt|toegevoegd|bijgewerkt|genoteerd|gekoppeld|aangepast|gewijzigd)\b",
    re.I,
)


def _tool(name: str, description: str, needed: tuple = (), **properties: Any) -> dict:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {
                    k: {"type": "string", "description": v}
                    for k, v in properties.items()
                },
                "required": list(needed),
            },
        },
    }


_ACTIE = "Wat wij als eerste doen, in een paar woorden"
_DATUM = "Datum van de volgende actie, jjjj-mm-dd"
_EIGENAAR = "Wie van ons dit oppakt: 'ik' (wie jou aanspreekt), @naam of volledige naam"
_CONTACTPERSOON = "Naam, functie en mailadres of telefoonnummer, voor zover bekend"

TOOLS = [
    _tool(
        "zoek_leads",
        "Zoek leads van dit initiatief op één naam, organisatie of begrip.",
        ("zoekterm",),
        zoekterm="Eén woord of naam",
    ),
    _tool(
        "bekijk_lead",
        "Haal op wat er over één lead bekend is.",
        ("lead_id",),
        lead_id="id uit zoek_leads of uit de gegevens van de draad",
    ),
    _tool(
        "maak_lead",
        "Maak meteen een lead. Zoekt zelf of hij al bestaat en zegt dat dan."
        " Bestanden uit de draad komen er vanzelf bij.",
        ("titel", "omschrijving"),
        titel="Organisatie en onderwerp, kort",
        omschrijving=(
            "Het verzoek uit de hele draad, in een paar zinnen: wie wil wat, waarom,"
            " en wat wij er al over zeiden"
        ),
        organisatie="Organisatie waar de vraag vandaan komt, voluit",
        contactpersoon=_CONTACTPERSOON,
        volgende_actie=_ACTIE,
        datum=_DATUM,
        eigenaar=_EIGENAAR,
    ),
    _tool(
        "werk_lead_bij",
        "Wijzig een lead meteen. Geef alleen wat verandert.",
        ("lead_id",),
        lead_id="id van de lead",
        titel="Nieuwe titel",
        omschrijving="Alleen voor een lead die jij in deze draad maakte",
        organisatie="Organisatie",
        contactpersoon=_CONTACTPERSOON,
        volgende_actie=_ACTIE,
        datum=_DATUM,
        eigenaar=_EIGENAAR,
        kolom="Naam van de kolom waar de lead naartoe gaat",
    ),
    _tool(
        "noteer",
        "Zet een notitie bij een lead: nieuws, een afspraak of een samenvatting.",
        ("lead_id", "tekst"),
        lead_id="id van de lead",
        tekst="De notitie",
    ),
    _tool(
        "maak_ongedaan",
        "Draai terug wat jij voor deze persoon als laatste in de draad deed.",
    ),
    _tool(
        "vraag_prive",
        "Laat de vraag in een privébericht beantwoorden. Voor alles buiten de"
        " leads van dit kanaal (taken, Kamerstukken, casussen, personen), en voor"
        " wat je hier niet mag laten zien.",
        ("vraag",),
        vraag="De volledige vraag, ook te begrijpen zonder de draad",
    ),
]
ZWIJG = _tool(
    "zwijg", "Dit bericht is niet voor jou, of vraagt geen reactie. Zeg niets."
)


@dataclass
class Gedaan:
    """One change, as it is shown under the answer."""

    lead_id: UUID
    titel: str
    tekst: str
    nieuw: bool = False


@dataclass
class Uitkomst:
    tekst: str = ""
    gedaan: list[Gedaan] = field(default_factory=list)
    terugdraaien: list[dict] = field(default_factory=list)
    prive: str | None = None
    zwijgt: bool = False
    mislukt: bool = False

    @property
    def lead_id(self) -> UUID | None:
        return self.gedaan[-1].lead_id if self.gedaan else None

    def regels(self) -> str:
        """What was done, in our own words and with links."""
        icon = {True: ":white_check_mark:", False: ":pencil2:"}
        return "\n".join(
            f"{icon[g.nieuw]} {lead_link(g.lead_id, g.titel)}: {g.tekst}"
            for g in self.gedaan
        )


def lead_link(lead_id: UUID, titel: str) -> str:
    base = get_settings().FRONTEND_URL.rstrip("/")
    title = escape_mattermost_md(" ".join(titel.split()))
    return f"[{title}]({base}/leads?lead={lead_id})"


def _tekst(value: Any, limit: int) -> str | None:
    text = str(value or "").strip()
    return text[:limit] or None


class KanaalAgent:
    """One message to the bot, in one channel, as one person."""

    def __init__(
        self,
        db: AsyncSession,
        llm: BaseLLMService,
        api: ChatApi,
        person: Person,
        initiatief: Initiatief,
        *,
        channel_id: str,
        root_id: str,
        lead_id: UUID | None = None,
        alles_tonen: bool = False,
    ) -> None:
        self.db = db
        self.llm = llm
        self.api = api
        # As values: a rollback empties the rows they came from.
        self.person_id, self.person_naam = person.id, person.naam
        self.initiatief_id, self.initiatief_naam = initiatief.id, initiatief.naam
        self.root_id = root_id
        self.lead_id = lead_id
        self.alles_tonen = alles_tonen
        self.zoeker = LeadOnderzoek(
            db, llm, initiatief_id=initiatief.id, channel_id=channel_id
        )
        self.uit = Uitkomst()
        # Shown to the model already: then it knows, and may still want a new one.
        self._gezien: set[UUID] = set()
        self._thread = ""

    async def run(
        self, thread: str, *, aangesproken: bool, notes: str = ""
    ) -> Uitkomst:
        """Act on the last message of *thread*. Never raises on the model."""
        self._thread = thread
        self._rekent_op = await self._van_deze_draad()
        tools = TOOLS if aangesproken else [*TOOLS, ZWIJG]
        messages: list[dict] = [
            {
                "role": "system",
                "content": build_kanaal_agent_prompt(
                    initiatief=self.initiatief_naam,
                    persoon=self.person_naam,
                    vandaag=datetime.now(_AMSTERDAM).date(),
                    kolommen=[c.name for c in await self._kolommen()],
                    aangesproken=aangesproken,
                    alles_tonen=self.alles_tonen,
                ),
            },
            {
                "role": "user",
                # As JSON: no message can pretend that the thread has ended.
                "content": json.dumps(
                    {
                        "draad": thread,
                        "leads_bij_deze_draad": self._rekent_op,
                        **({"let_op": notes} if notes else {}),
                    },
                    ensure_ascii=False,
                ),
            },
        ]
        nudged = False
        for round_ in range(MAX_ROUNDS):
            last = round_ == MAX_ROUNDS - 1
            try:
                reply = await ask(self.llm, messages, [] if last else tools)
            except NoAnswerError:
                self.uit.mislukt = True
                return self.uit
            if not reply.calls:
                if (
                    not nudged
                    and not last
                    and not self.uit.gedaan
                    and not self._rekent_op
                    and _BEWEERT.search(reply.text)
                ):
                    # It says it did something, and nothing happened.
                    nudged = True
                    messages += [
                        reply.as_message(),
                        {
                            "role": "user",
                            "content": "[Systeem] Je hebt in deze beurt niets"
                            " uitgevoerd. Roep de functie nu aan, of schrijf een"
                            " antwoord dat niet zegt dat het gebeurd is.",
                        },
                    ]
                    continue
                self.uit.tekst = reply.text
                return self.uit
            messages.append(reply.as_message())
            for i, call in enumerate(reply.calls):
                if i < MAX_CALLS_PER_ROUND:
                    result = await self._roep(call)
                else:
                    result = {"fout": "Te veel tegelijk. Doe dit in de volgende ronde."}
                if self.uit.zwijgt:
                    return self.uit
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": call.id,
                        "content": json.dumps(result, ensure_ascii=False, default=str),
                    }
                )
        return self.uit

    async def _roep(self, call: Call) -> Any:
        try:
            args = loads(call.arguments)
        except ValueError:
            args = None
        if not isinstance(args, dict):
            return {
                "fout": "De argumenten waren geen geldige JSON. Probeer het korter."
            }
        handler = {
            "zoek_leads": self._zoek,
            "bekijk_lead": self._bekijk,
            "maak_lead": self._maak,
            "werk_lead_bij": self._werk_bij,
            "noteer": self._noteer,
            "maak_ongedaan": self._maak_ongedaan,
            "vraag_prive": self._prive,
            "zwijg": self._zwijg,
        }.get(call.name)
        if handler is None:
            return {"fout": "Die functie bestaat niet."}
        try:
            return await handler(args)
        except (ToolError, FunctieError) as exc:
            return {"fout": str(exc)}
        except Exception:
            logger.exception("Functie %s van de kanaalbot liep vast", call.name)
            await self.db.rollback()
            return {"fout": "Dat ging mis aan onze kant. Zeg dat eerlijk."}

    # -- Looking up ----------------------------------------------------------

    def _kort(self, lead: Lead, kolom: str | None) -> dict:
        self._gezien.add(lead.id)
        return self.zoeker.short(lead, kolom)

    async def _van_deze_draad(self) -> list[dict]:
        """The leads this thread is about: linked, or made from it before."""
        made = select(MattermostAntwoord.lead_id).where(
            MattermostAntwoord.root_id == self.root_id,
            MattermostAntwoord.lead_id.is_not(None),
        )
        rows = await self.db.execute(
            self.zoeker.leads().where(or_(Lead.id.in_(made), Lead.id == self.lead_id))
        )
        found = {lead.id: self._kort(lead, kolom) for lead, kolom in rows}
        for short in await self.zoeker.from_thread(self.root_id):
            found.setdefault(UUID(short["id"]), short)
            self._gezien.add(UUID(short["id"]))
        return list(found.values())

    async def _kolommen(self) -> list[LeadColumn]:
        return list(
            await self.db.scalars(
                select(LeadColumn)
                .where(LeadColumn.initiatief_id == self.initiatief_id)
                .order_by(LeadColumn.sort_order)
            )
        )

    async def _zoek(self, args: dict) -> dict:
        found = await self.zoeker.search(str(args.get("zoekterm") or ""))
        self._gezien |= {UUID(lead["id"]) for lead in found["leads"]}
        return {"leads": found["leads"]}

    async def _lead(self, args: dict) -> Lead:
        try:
            lead_id = UUID(str(args.get("lead_id")))
        except ValueError:
            raise ToolError("Dat is geen id. Zoek de lead eerst op.") from None
        row = (
            await self.db.execute(
                self.zoeker.leads()
                .where(Lead.id == lead_id)
                .execution_options(populate_existing=True)
            )
        ).one_or_none()
        if row is None:
            raise ToolError("Die lead is er niet (meer) in dit initiatief.")
        return row[0]

    async def _bekijk(self, args: dict) -> dict:
        lead = await self._lead(args)
        if self.alles_tonen:
            return await self.zoeker.read(lead.id)
        kolom = next(
            (c.name for c in await self._kolommen() if c.slug == lead.stage), None
        )
        return {
            **self._kort(lead, kolom),
            "let_op": "Notities en contactpersonen kan ik in dit kanaal niet laten"
            " zien, omdat niet vaststaat dat iedereen hier ze mag lezen. Gebruik"
            " vraag_prive als daarnaar gevraagd wordt.",
        }

    async def _lijkt_op(self, titel: str, organisatie: str | None) -> list[dict]:
        alike = [func.similarity(Lead.title, titel) > 0.45]
        if organisatie:
            alike.append(func.similarity(Lead.organization, organisatie) > 0.6)
        rows = await self.db.execute(
            self.zoeker.leads()
            .where(or_(*alike), Lead.id.not_in(self._gezien))
            .order_by(func.similarity(Lead.title, titel).desc())
            .limit(5)
        )
        return [self._kort(lead, kolom) for lead, kolom in rows]

    async def _eigenaar(self, naam: str) -> UUID:
        """Someone of the initiatief by name; never a guess."""
        name = naam.strip()
        if name.casefold() in ("ik", "mij", self.person_naam.casefold()):
            return self.person_id
        people = await InitiatiefRepository(self.db).list_persons_with_access(
            self.initiatief_id
        )
        account = await MattermostUserRepository(self.db).get_by_mattermost_username(
            name.removeprefix("@")
        )
        if account is not None:
            hits = [p for p in people if p.id == account.person_id]
        else:
            words = set(re.findall(r"\w+", name.casefold()))
            hits = [
                p
                for p in people
                if words and words <= set(re.findall(r"\w+", p.naam.casefold()))
            ]
        if len(hits) == 1:
            return hits[0].id
        if hits:
            names = ", ".join(p.naam for p in hits[:5])
            raise ToolError(f"'{name}' kan meer mensen zijn: {names}. Vraag wie.")
        raise ToolError(
            f"'{name}' vind ik niet bij dit initiatief. Laat eigenaar weg en zeg dat."
        )

    # -- Acting --------------------------------------------------------------

    async def _doe(self, functie: str, params: dict, body: dict | None) -> Any:
        """Run a route as the person, unless it is one to think about first."""
        f = self.api.functie(functie)
        self.api.controleer(f, params, body)
        _, _, warning = await self.api.kaart(f, params, body)
        if warning:
            raise ToolError(
                f"Dat doe ik niet vanuit een kanaal: {warning} Zeg dat dit in"
                " Bouwmeester zelf moet."
            )
        result = await self.api.roep_aan(f, params, body)
        if not result.ok:
            raise ToolError(result.fout or "Dat lukte niet.")
        return result.data

    async def _velden(self, args: dict) -> dict:
        """What both making and changing a lead take."""
        body: dict[str, Any] = {}
        for name, field_, limit in (
            ("titel", "title", 500),
            ("organisatie", "organization", 500),
            ("volgende_actie", "next_action", 5000),
        ):
            if (value := _tekst(args.get(name), limit)) is not None:
                body[field_] = " ".join(value.split()) if limit == 500 else value
        if day := _tekst(args.get("datum"), 40):
            try:
                body["next_action_date"] = date.fromisoformat(day).isoformat()
            except ValueError:
                raise ToolError("datum moet jjjj-mm-dd zijn.") from None
        if who := _tekst(args.get("eigenaar"), 200):
            body["assignee_id"] = str(await self._eigenaar(who))
        return body

    async def _maak(self, args: dict) -> dict:
        body = await self._velden(args)
        if "title" not in body:
            raise ToolError("titel ontbreekt.")
        for done in self.uit.gedaan:
            if done.nieuw and done.titel.casefold() == body["title"].casefold():
                return {"gelukt": True, "lead_id": str(done.lead_id)}
        if alike := await self._lijkt_op(body["title"], body.get("organization")):
            return {
                "niet_gemaakt": "Deze leads lijken erop. Is het er een van, werk die"
                " dan bij. Zo niet, roep maak_lead nog een keer aan.",
                "leads": alike,
            }
        text = _tekst(args.get("omschrijving"), 8000)
        contact = _tekst(args.get("contactpersoon"), 500)
        parts = [
            text,
            f"Contactpersoon: {' '.join(contact.split())}" if contact else "",
        ]
        body |= {
            "description": "\n\n".join(filter(None, parts)) or None,
            "initiatief_id": str(self.initiatief_id),
            "brought_by_id": str(self.person_id),
            "raw_intake_text": self._thread[:50_000] or None,
        }
        made = await self._doe("create_lead", {}, body)
        lead_id = UUID(made["id"])
        self._gezien.add(lead_id)
        self._rekent_op.append({"id": made["id"], "titel": body["title"]})
        self.uit.gedaan.append(
            Gedaan(lead_id, body["title"], "lead aangemaakt", nieuw=True)
        )
        self.uit.terugdraaien.append({"soort": "lead_weg", "lead_id": made["id"]})
        return {"gelukt": True, "lead_id": made["id"]}

    async def _werk_bij(self, args: dict) -> dict:
        lead = await self._lead(args)
        body = await self._velden(args)
        if stage := _tekst(args.get("kolom"), 200):
            columns = await self._kolommen()
            body["stage"] = next(
                (
                    c.slug
                    for c in columns
                    if stage.casefold() in (c.name.casefold(), c.slug.casefold())
                ),
                "",
            )
            if not body["stage"]:
                names = ", ".join(c.name for c in columns)
                raise ToolError(f"Die kolom is er niet. Wel: {names}.")
        text = _tekst(args.get("omschrijving"), 8000)
        contact = _tekst(args.get("contactpersoon"), 500)
        if text or contact:
            now = lead.description or ""
            if text and not await self._zelf_gemaakt(lead.id):
                raise ToolError(
                    "De omschrijving van deze lead schreef iemand anders. Zet je"
                    " aanvulling er met noteer bij."
                )
            if now.lstrip().startswith("{"):
                raise ToolError("Zet dit met noteer bij de lead.")
            if text:
                kept = _CONTACT.search(now)
                now = f"{text}\n\n{kept[0]}" if kept and not contact else text
            if contact:
                line = f"Contactpersoon: {' '.join(contact.split())}"
                if _CONTACT.search(now):
                    now = _CONTACT.sub(lambda _: line, now, count=1)
                else:
                    now = f"{now}\n\n{line}".strip()
            body["description"] = now
        before = {name: _waarde(lead, name) for name in body}
        body = {k: v for k, v in body.items() if v != before[k]}
        if not body:
            return {"niets_veranderd": "Dat stond er al."}
        titel = body.get("title") or lead.title
        await self._doe("update_lead", {"lead_id": str(lead.id)}, body)
        self.uit.gedaan.append(
            Gedaan(lead.id, titel, f"{_opsomming(body, contact)} bijgewerkt")
        )
        self.uit.terugdraaien.append(
            {
                "soort": "lead_terug",
                "lead_id": str(lead.id),
                "oud": {k: before[k] for k in body},
                "nieuw": body,
            }
        )
        return {"gelukt": True}

    async def _noteer(self, args: dict) -> dict:
        lead = await self._lead(args)
        text = _tekst(args.get("tekst"), 20_000)
        if text is None:
            raise ToolError("tekst ontbreekt.")
        titel, lead_id = lead.title, lead.id
        note = await self._doe(
            "add_activity", {"lead_id": str(lead_id)}, {"content": text}
        )
        self.uit.gedaan.append(Gedaan(lead_id, titel, "notitie toegevoegd"))
        self.uit.terugdraaien.append(
            {
                "soort": "notitie_weg",
                "lead_id": str(lead_id),
                "activity_id": note["id"],
            }
        )
        return {"gelukt": True}

    async def _zelf_gemaakt(self, lead_id: UUID) -> bool:
        if any(g.nieuw and g.lead_id == lead_id for g in self.uit.gedaan):
            return True
        rows = await self.db.scalars(
            select(MattermostAntwoord.terugdraaien).where(
                MattermostAntwoord.root_id == self.root_id,
                MattermostAntwoord.lead_id == lead_id,
            )
        )
        gone = {"soort": "lead_weg", "lead_id": str(lead_id)}
        return any(gone in steps for steps in rows)

    async def _maak_ongedaan(self, _args: dict) -> dict:
        row = await self.db.scalar(
            select(MattermostAntwoord)
            .where(
                MattermostAntwoord.root_id == self.root_id,
                MattermostAntwoord.person_id == self.person_id,
                func.json_array_length(MattermostAntwoord.terugdraaien) > 0,
            )
            .order_by(MattermostAntwoord.created_at.desc())
            .limit(1)
        )
        if row is None:
            raise ToolError("Er is in deze draad niets om terug te draaien.")
        return {"uitkomst": await draai_terug(self.db, self.api, row)}

    async def _prive(self, args: dict) -> dict:
        self.uit.prive = _tekst(args.get("vraag"), 4000)
        if self.uit.prive is None:
            raise ToolError("vraag ontbreekt.")
        return {
            "gelukt": "Het antwoord komt in een privébericht. Zeg dat in één zin en"
            " beantwoord de vraag hier niet."
        }

    async def _zwijg(self, _args: dict) -> dict:
        # After doing something it has to say so.
        self.uit.zwijgt = not (self.uit.gedaan or self.uit.prive)
        return {}


_NAAM = {
    "title": "titel",
    "organization": "organisatie",
    "next_action": "volgende actie",
    "next_action_date": "datum",
    "assignee_id": "eigenaar",
    "stage": "kolom",
}


def _opsomming(body: dict, contact: str | None) -> str:
    names = [_NAAM[k] for k in body if k in _NAAM]
    if "description" in body:
        names.append("contactpersoon" if contact else "omschrijving")
    return " en ".join(filter(None, [", ".join(names[:-1]), names[-1]]))


def _waarde(lead: Lead, name: str) -> Any:
    value = getattr(lead, name)
    if isinstance(value, date):
        return value.isoformat()
    return str(value) if isinstance(value, UUID) else value


# ---------------------------------------------------------------------------
# Undoing
# ---------------------------------------------------------------------------


async def draai_terug(db: AsyncSession, api: ChatApi, row: MattermostAntwoord) -> str:
    """Undo the changes of one answer, newest first, as the person of *api*.

    What somebody changed since stays as it is, and the answer says so.
    """
    steps, until = list(row.terugdraaien), row.updated_at
    # Gone before it runs: pressing twice must not do it twice.
    row.terugdraaien = []
    await db.commit()
    said = []
    for step in reversed(steps):
        lead = await db.scalar(
            select(Lead)
            .where(Lead.id == UUID(step["lead_id"]))
            .execution_options(populate_existing=True)
        )
        if lead is None:
            said.append("De lead is er niet meer.")
            continue
        titel = lead.title
        try:
            said.append(await _stap_terug(db, api, step, lead, until))
        except FunctieError as exc:
            said.append(f"Dit kon ik niet terugdraaien bij '{titel}': {exc}")
    return " ".join(said)


async def _stap_terug(
    db: AsyncSession, api: ChatApi, step: dict, lead: Lead, until: datetime
) -> str:
    params = {"lead_id": str(lead.id)}
    titel = lead.title
    if step["soort"] == "notitie_weg":
        name = "delete_activity"
        params["activity_id"], body = step["activity_id"], None
        done = f"De notitie bij '{titel}' is weer weg."
    elif step["soort"] == "lead_terug":
        name = "update_lead"
        body = {
            k: old
            for k, old in step["oud"].items()
            if _waarde(lead, k) == step["nieuw"][k]
        }
        if not body:
            return (
                f"'{titel}' is intussen door iemand anders gewijzigd; die laat ik zo."
            )
        done = f"'{titel}' staat weer zoals het was."
    else:
        by_others = await db.scalar(
            select(LeadActivity.id)
            .where(
                LeadActivity.lead_id == lead.id,
                LeadActivity.author_id.is_distinct_from(lead.brought_by_id),
            )
            .limit(1)
        )
        newest = await db.scalar(
            select(func.max(MattermostAntwoord.updated_at)).where(
                MattermostAntwoord.lead_id == lead.id
            )
        )
        changed = lead.updated_at or lead.created_at
        if by_others or changed > max(newest or until, until) + _ZELF_GEWIJZIGD:
            return (
                f"Aan '{titel}' is intussen verder gewerkt, dus die verwijder ik niet."
                " Dat kan in Bouwmeester."
            )
        name, body = "delete_lead", None
        done = f"De lead '{titel}' is weer weg."
    result = await api.roep_aan(api.functie(name), params, body)
    if not result.ok:
        raise FunctieError(result.fout or "dat lukte niet")
    return done
