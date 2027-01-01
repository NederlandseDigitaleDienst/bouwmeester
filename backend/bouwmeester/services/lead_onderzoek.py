"""Look up what is already known before the bot suggests a lead.

The bot reads along in a channel. When a message looks like a lead, the model
gets a few functions to find out by itself whether that lead already exists:
search, open a lead, search again. Nobody asked for this and everyone in the
channel reads the outcome, so three limits hold whatever a message says:

- The functions only read, and only within the initiatief of the channel. The
  initiatief comes from the link of the channel, never from the model.
- What comes out is a choice and an id, checked against the database. No text
  of the model that has seen notes and contacts reaches the channel. The text on
  the card is written by another call, which only saw the message.
- Rounds and time are limited. If it does not work out, the first judgement
  stands.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.query_utils import escape_like
from bouwmeester.core.tiptap_markdown import tiptap_to_markdown
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_column import LeadColumn
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.suggested_lead import STATUS_PENDING, SuggestedLead
from bouwmeester.services.llm.base import BaseLLMService, LeadCandidateClassification
from bouwmeester.services.llm.prompts import build_lead_onderzoek_messages

logger = logging.getLogger(__name__)

MAX_ROUNDS = 6
MAX_CALLS_PER_ROUND = 5
# The websocket waits for this, and with it everything else the bot does.
MAX_SECONDS = 30.0
MAX_HITS = 10
MAX_NOTES = 8
_SIMILAR = 0.4


@dataclass(frozen=True)
class Conclusion:
    """What the search came to. ``id`` is a lead or a suggestion."""

    kind: Literal["nieuw", "bestaand", "al_voorgesteld"]
    id: UUID | None = None


class _ToolError(Exception):
    """Something the model can correct by itself."""


def _tool(name: str, description: str, **properties: dict) -> dict:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": properties,
                "required": [k for k in properties if k != "id"],
            },
        },
    }


TOOLS = [
    _tool(
        "zoek_leads",
        "Zoek leads en open suggesties van dit initiatief op titel, organisatie,"
        " omschrijving, notities en contactpersonen. Zoek op één naam of begrip"
        " per keer; probeer ook een afkorting of de volledige naam.",
        zoekterm={"type": "string"},
    ),
    _tool(
        "bekijk_lead",
        "Lees één lead: omschrijving, volgende actie, contactpersonen en de"
        " laatste notities.",
        lead_id={"type": "string", "description": "id uit zoek_leads"},
    ),
    _tool(
        "rond_af",
        "Geef je conclusie en stop.",
        conclusie={
            "type": "string",
            "enum": ["nieuw", "bestaand", "al_voorgesteld"],
        },
        id={
            "type": "string",
            "description": (
                "Bij bestaand het id van de lead, bij al_voorgesteld het id van"
                " de open suggestie."
            ),
        },
    ),
]


def _plain(text: str | None, limit: int) -> str:
    text = (tiptap_to_markdown(text or "") or "").strip()
    return text if len(text) <= limit else text[:limit] + "…"


def _uuid(value: object) -> UUID:
    try:
        return UUID(str(value))
    except ValueError:
        raise _ToolError("Dat is geen geldig id. Gebruik een id uit zoek_leads.")


class LeadOnderzoek:
    """One search, for one message in one channel."""

    def __init__(
        self,
        session: AsyncSession,
        llm: BaseLLMService,
        *,
        initiatief_id: UUID,
        channel_id: str,
    ) -> None:
        self.session = session
        self.llm = llm
        self.initiatief_id = initiatief_id
        self.channel_id = channel_id

    async def run(
        self,
        *,
        message: str,
        root_post_id: str | None,
        initiatief_naam: str,
        first: LeadCandidateClassification,
    ) -> Conclusion | None:
        """The conclusion, or ``None`` when there is none to rely on."""
        started = time.monotonic()
        messages = build_lead_onderzoek_messages(
            message=message,
            initiatief_naam=initiatief_naam,
            proposed_title=first.proposed_title,
            organization=first.organization,
            match_existing_lead_id=first.match_existing_lead_id,
            same_thread=await self._from_thread(root_post_id),
        )
        for _ in range(MAX_ROUNDS):
            left = MAX_SECONDS - (time.monotonic() - started)
            if left <= 0:
                break
            try:
                # Only around the model: a query that is cut off halfway would
                # take the transaction of the ingest down with it.
                async with asyncio.timeout(left):
                    response = await self.llm.chat_with_tools(
                        messages, TOOLS, max_tokens=4096
                    )
                reply = response.choices[0].message
                calls = list(reply.tool_calls or [])[:MAX_CALLS_PER_ROUND]
            except Exception:
                logger.warning("Onderzoek naar een lead afgebroken", exc_info=True)
                return None
            if not calls:
                return None
            messages.append(
                {
                    "role": "assistant",
                    "content": reply.content or "",
                    "tool_calls": [
                        {
                            "id": c.id,
                            "type": "function",
                            "function": {
                                "name": c.function.name,
                                "arguments": c.function.arguments,
                            },
                        }
                        for c in calls
                    ],
                }
            )
            for c in calls:
                try:
                    # A query that fails must not cost the message itself.
                    async with self.session.begin_nested():
                        result = await self._call(c.function.name, c.function.arguments)
                except _ToolError as exc:
                    result = {"fout": str(exc)}
                except Exception:
                    logger.exception("Opzoeken naar een lead faalde")
                    return None
                if isinstance(result, Conclusion):
                    return result
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": c.id,
                        "content": json.dumps(result, ensure_ascii=False, default=str),
                    }
                )
        logger.info("Onderzoek naar een lead kwam niet tot een conclusie")
        return None

    async def _call(self, name: str, arguments: str | None) -> Any:
        try:
            args = json.loads(arguments or "{}")
        except ValueError:
            args = None
        if not isinstance(args, dict):
            raise _ToolError("De argumenten waren geen geldige JSON.")
        if name == "zoek_leads":
            return await self._search(str(args.get("zoekterm") or ""))
        if name == "bekijk_lead":
            return await self._read(_uuid(args.get("lead_id")))
        if name == "rond_af":
            return await self._conclude(args)
        raise _ToolError("Die functie bestaat niet.")

    # -- What it may read ---------------------------------------------------

    def _leads(self):
        """Every query on leads starts here."""
        return (
            select(Lead, LeadColumn.name)
            .outerjoin(
                LeadColumn,
                and_(
                    LeadColumn.initiatief_id == Lead.initiatief_id,
                    LeadColumn.slug == Lead.stage,
                ),
            )
            .where(Lead.initiatief_id == self.initiatief_id)
        )

    def _open_suggestions(self):
        """Of this channel: elsewhere nobody here can see or answer them."""
        return select(SuggestedLead).where(
            SuggestedLead.initiatief_id == self.initiatief_id,
            SuggestedLead.source_channel_id == self.channel_id,
            SuggestedLead.status == STATUS_PENDING,
            SuggestedLead.mm_thread_post_id.is_not(None),
        )

    async def _search(self, term: str) -> dict:
        term = " ".join(term.replace("\x00", "").split())[:200]
        if len(term) < 2:
            raise _ToolError("Geef een zoekterm van minstens twee tekens.")
        like = f"%{escape_like(term)}%"
        in_notes = select(LeadActivity.lead_id).where(
            LeadActivity.content.ilike(like, escape="\\")
        )
        in_contacts = (
            select(ResourcePermission.resource_id)
            .join(Person, Person.id == ResourcePermission.person_id)
            .where(
                ResourcePermission.resource_type == "lead",
                Person.naam.ilike(like, escape="\\"),
            )
        )
        similar = func.greatest(
            func.word_similarity(term, Lead.title),
            func.word_similarity(term, func.coalesce(Lead.organization, "")),
        )
        rows = await self.session.execute(
            self._leads()
            .where(
                or_(
                    similar > _SIMILAR,
                    Lead.title.ilike(like, escape="\\"),
                    Lead.organization.ilike(like, escape="\\"),
                    Lead.description.ilike(like, escape="\\"),
                    Lead.id.in_(in_notes),
                    Lead.id.in_(in_contacts),
                )
            )
            .order_by(similar.desc(), Lead.created_at.desc())
            .limit(MAX_HITS)
        )
        suggestions = await self.session.scalars(
            self._open_suggestions()
            .where(
                or_(
                    func.word_similarity(term, SuggestedLead.proposed_title) > _SIMILAR,
                    SuggestedLead.proposed_title.ilike(like, escape="\\"),
                    SuggestedLead.raw_text.ilike(like, escape="\\"),
                )
            )
            .order_by(SuggestedLead.created_at.desc())
            .limit(MAX_HITS)
        )
        return {
            "leads": [self._short(lead, column) for lead, column in rows],
            "open_suggesties": [
                {
                    "id": str(s.id),
                    "titel": s.proposed_title,
                    "bericht": _plain(s.raw_text, 300),
                    "sinds": f"{s.created_at:%Y-%m-%d}",
                }
                for s in suggestions
            ],
        }

    @staticmethod
    def _short(lead: Lead, column: str | None) -> dict:
        return {
            "id": str(lead.id),
            "titel": lead.title,
            "organisatie": lead.organization,
            "kolom": column or lead.stage,
            "sinds": f"{lead.created_at:%Y-%m-%d}",
        }

    async def _read(self, lead_id: UUID) -> dict:
        row = (
            await self.session.execute(self._leads().where(Lead.id == lead_id))
        ).one_or_none()
        if row is None:
            raise _ToolError("Die lead bestaat niet in dit initiatief.")
        lead, column = row
        notes = await self.session.scalars(
            select(LeadActivity)
            .where(LeadActivity.lead_id == lead_id)
            .order_by(LeadActivity.created_at.desc())
            .limit(MAX_NOTES)
        )
        contacts = await self.session.scalars(
            select(Person.naam)
            .join(ResourcePermission, ResourcePermission.person_id == Person.id)
            .where(
                ResourcePermission.resource_type == "lead",
                ResourcePermission.resource_id == lead_id,
            )
            .limit(20)
        )
        return {
            **self._short(lead, column),
            "omschrijving": _plain(lead.description, 1500),
            "volgende_actie": _plain(lead.next_action, 500),
            "contactpersonen": list(contacts),
            "laatste_notities": [
                {"datum": f"{n.created_at:%Y-%m-%d}", "tekst": _plain(n.content, 500)}
                for n in notes
            ],
        }

    async def _from_thread(self, root_post_id: str | None) -> list[dict]:
        """Leads that came out of the same thread: a strong hint."""
        if not root_post_id:
            return []
        rows = await self.session.execute(
            self._leads()
            .join(SuggestedLead, SuggestedLead.approved_lead_id == Lead.id)
            .where(
                SuggestedLead.source_channel_id == self.channel_id,
                or_(
                    SuggestedLead.source_post_id == root_post_id,
                    SuggestedLead.source_root_id == root_post_id,
                ),
            )
            .order_by(SuggestedLead.created_at.desc())
            .limit(3)
        )
        return [self._short(lead, column) for lead, column in rows]

    # -- What comes out -----------------------------------------------------

    async def _conclude(self, args: dict) -> Conclusion:
        kind = args.get("conclusie")
        if kind == "nieuw":
            return Conclusion("nieuw")
        if kind == "bestaand":
            query = self._leads().with_only_columns(Lead.id)
            table = Lead
        elif kind == "al_voorgesteld":
            query = self._open_suggestions().with_only_columns(SuggestedLead.id)
            table = SuggestedLead
        else:
            raise _ToolError("conclusie is nieuw, bestaand of al_voorgesteld.")
        found = await self.session.scalar(
            query.where(table.id == _uuid(args.get("id")))
        )
        if found is None:
            raise _ToolError("Dat id hoort niet bij deze conclusie. Zoek het op.")
        return Conclusion(kind, found)
