"""Chat orchestration service — manages tool-calling conversations with VLAM."""

import asyncio
import base64
import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from openai import APIError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

from bouwmeester.models.chat_attachment import ChatAttachment
from bouwmeester.models.chat_conversation import ChatConversation
from bouwmeester.schema.chat import (
    ChatAction,
    ChatAttachmentResponse,
    ChatMessage,
    PendingAction,
)
from bouwmeester.services.chat_api import (
    ENTITEIT_VAN_SEGMENT,
    ONDERDELEN,
    VAAK_GEBRUIKT,
    ChatApi,
    Functie,
    FunctieError,
    toonbaar,
)
from bouwmeester.services.document_extract import (
    IMAGE_CONTENT_TYPES,
    extract_text_from_bytes,
)
from bouwmeester.services.llm.base import BaseLLMService
from bouwmeester.services.llm.prompts import (
    CHAT_SYSTEM_PROMPT,
    build_chat_context_message,
)
from bouwmeester.services.llm.tool_calls import MAX_TOKENS, Call, loads, read_reply

if TYPE_CHECKING:
    from bouwmeester.core.initiatief_context import InitiatiefContext
    from bouwmeester.core.org_context import OrgContext
    from bouwmeester.core.permissions import PermissionContext
    from bouwmeester.models.person import Person

logger = logging.getLogger(__name__)


def _bedrag(waarde: Decimal | None) -> str | None:
    """Zero is an amount too; only an empty one is None."""
    return None if waarde is None else str(waarde)


class _SafeEncoder(json.JSONEncoder):
    """JSON encoder that handles UUID, date/datetime, and Decimal objects."""

    def default(self, o: object) -> object:
        if isinstance(o, UUID):
            return str(o)
        if isinstance(o, datetime):
            return o.isoformat()
        if isinstance(o, date):
            return o.isoformat()
        if isinstance(o, Decimal):
            return str(o)
        return super().default(o)


def _safe_dumps(obj: object, **kwargs: object) -> str:
    """json.dumps with safe UUID/date/Decimal serialization."""
    kwargs.setdefault("ensure_ascii", False)
    return json.dumps(obj, cls=_SafeEncoder, **kwargs)


# How often the assistant may call tools before it has to come back to the
# person. High enough for real work, there to stop one that goes in circles.
_MAX_RONDES = 40

# How long one request keeps going. After this the browser asks for the rest,
# so that a long piece of work does not run into a timeout along the way and
# the person sees what it is doing.
_MAX_SECONDEN_PER_VERZOEK = 8.0

# What one call to the LLM may hold, in characters (about 45,000 tokens), and
# what is left of an older tool answer when it has to be shorter.
_MAX_TEKENS_VOOR_LLM = 160_000
_KORT_TOOLANTWOORD = 1_500


async def _build_attachment_refs(
    attachments: list[ChatAttachment],
) -> list[dict]:
    """Build lightweight refs for storing in conversation history (no base64).

    Documents are read from the bijlagen store once, here, and their text is
    kept in the ref, so later turns do not have to extract it again.
    """
    from bouwmeester.core.storage import chat_key, read_blob

    refs = []
    for att in attachments:
        if att.content_type in IMAGE_CONTENT_TYPES:
            refs.append(
                {
                    "type": "image_ref",
                    "attachment_id": str(att.id),
                    "content_type": att.content_type,
                    "pad": att.pad,
                    "bestandsnaam": att.bestandsnaam,
                }
            )
        else:
            # Store extracted text inline so we don't need to re-extract
            data = await read_blob(chat_key(att.pad))
            extracted = (
                await asyncio.to_thread(extract_text_from_bytes, data, att.content_type)
                if data is not None
                else None
            )
            refs.append(
                {
                    "type": "document_ref",
                    "attachment_id": str(att.id),
                    "bestandsnaam": att.bestandsnaam,
                    "extracted_text": extracted or "",
                }
            )
    return refs


async def _reconstruct_content_from_refs(
    text: str | None,
    refs: list[dict],
) -> str | list[dict]:
    """Reconstruct LLM content array from stored refs.

    Uses the ``pad`` field stored in image refs to fetch the image from the
    bijlagen store.
    """
    from bouwmeester.core.storage import chat_key, read_blob

    if not refs:
        return text or ""

    names = "".join(
        f"\n[Bijlage: {r.get('bestandsnaam', 'bestand')},"
        f" attachment_id: {r.get('attachment_id')}]"
        for r in refs
    )
    parts: list[dict] = [{"type": "text", "text": (text or "") + names}]
    has_image = False

    for ref in refs:
        if ref.get("type") == "image_ref":
            content_type = ref.get("content_type", "image/png")
            pad = ref.get("pad")
            if pad:
                data = await read_blob(chat_key(pad))
                if data is None:
                    logger.warning("Could not read image file: %s", pad)
                    continue
                b64 = base64.b64encode(data).decode("ascii")
                parts.append(
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:{content_type};base64,{b64}",
                        },
                    }
                )
                has_image = True
        elif ref.get("type") == "document_ref":
            extracted = ref.get("extracted_text", "")
            if extracted:
                name = ref.get("bestandsnaam", "document")
                parts.append(
                    {
                        "type": "text",
                        "text": (
                            f"\n\n--- Inhoud van {name} (bijlage) ---\n{extracted}"
                        ),
                    }
                )

    if not has_image:
        return "".join(p["text"] for p in parts if p["type"] == "text")

    return parts


# Our own notes on a message; the model does not get these keys.
_EIGEN_VELDEN = {"attachment_refs", "intern"}


async def _prepare_llm_messages(messages: list[dict]) -> list[dict]:
    """Prepare messages for the LLM by reconstructing attachment refs.

    Replaces ``attachment_refs`` in *all* user messages with actual content
    (base64 images / extracted text).  Strips the ``attachment_refs`` key so
    the LLM never sees it.
    """
    out: list[dict] = []
    for msg in messages:
        refs = msg.get("attachment_refs")
        if refs:
            copy = {k: v for k, v in msg.items() if k not in _EIGEN_VELDEN}
            copy["content"] = await _reconstruct_content_from_refs(
                msg.get("content"), refs
            )
            out.append(copy)
        else:
            out.append({k: v for k, v in msg.items() if k not in _EIGEN_VELDEN})
    return out


# ---------------------------------------------------------------------------
# Tool definitions (OpenAI function-calling format)
# ---------------------------------------------------------------------------

_OOK_AFGEROND = {
    "ook_afgerond": {
        "type": "boolean",
        "description": "Ook afgeronde en geannuleerde taken (standaard niet)",
    }
}

_READ_TOOLS: dict[str, dict] = {
    "search_nodes": {
        "type": "function",
        "function": {
            "name": "search_nodes",
            "description": (
                "Zoek in het beleidscorpus op"
                " trefwoorden. Geeft nodes terug"
                " met titel, type en ID."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Zoekterm(en)"},
                    "node_type": {
                        "type": "string",
                        "description": (
                            "Optioneel filter op node-type"
                            " (bijv. dossier, doel,"
                            " instrument)"
                        ),
                    },
                },
                "required": ["query"],
            },
        },
    },
    "get_node": {
        "type": "function",
        "function": {
            "name": "get_node",
            "description": (
                "Haal details op van een specifieke"
                " node (titel, beschrijving,"
                " type, status)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "node_id": {"type": "string", "description": "UUID van de node"},
                },
                "required": ["node_id"],
            },
        },
    },
    "get_node_neighbors": {
        "type": "function",
        "function": {
            "name": "get_node_neighbors",
            "description": (
                "Haal de directe buren (verbonden nodes via relaties) op van een node."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "node_id": {"type": "string", "description": "UUID van de node"},
                },
                "required": ["node_id"],
            },
        },
    },
    "get_tasks_for_node": {
        "type": "function",
        "function": {
            "name": "get_tasks_for_node",
            "description": (
                "Haal de open taken bij een node op, vroegste deadline eerst."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "node_id": {"type": "string", "description": "UUID van de node"},
                    **_OOK_AFGEROND,
                },
                "required": ["node_id"],
            },
        },
    },
    "get_tasks_for_person": {
        "type": "function",
        "function": {
            "name": "get_tasks_for_person",
            "description": (
                "Haal de open taken van een persoon op, vroegste deadline eerst."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "person_id": {
                        "type": "string",
                        "description": "UUID van de persoon",
                    },
                    **_OOK_AFGEROND,
                },
                "required": ["person_id"],
            },
        },
    },
    "get_overdue_tasks": {
        "type": "function",
        "function": {
            "name": "get_overdue_tasks",
            "description": (
                "Haal alle verlopen taken op"
                " (deadline verstreken, nog niet afgerond)."
                " Optioneel gefilterd op persoon."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "assignee_id": {
                        "type": "string",
                        "description": (
                            "UUID van de persoon (optioneel,"
                            " laat leeg voor alle verlopen taken)"
                        ),
                    },
                },
            },
        },
    },
    "list_tags": {
        "type": "function",
        "function": {
            "name": "list_tags",
            "description": "Toon alle beschikbare tags in het systeem.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    "list_edge_types": {
        "type": "function",
        "function": {
            "name": "list_edge_types",
            "description": "Toon alle beschikbare relatie-types.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    "search_people": {
        "type": "function",
        "function": {
            "name": "search_people",
            "description": "Zoek personen op naam.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Naam of deel van naam"},
                },
                "required": ["query"],
            },
        },
    },
    "search_organisatie": {
        "type": "function",
        "function": {
            "name": "search_organisatie",
            "description": (
                "Zoek organisatie-eenheden op naam"
                " (ministerie, DG, directie, afdeling, team)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Naam of deel van naam",
                    },
                },
                "required": ["query"],
            },
        },
    },
    "get_organisatie": {
        "type": "function",
        "function": {
            "name": "get_organisatie",
            "description": (
                "Haal details op van een organisatie-eenheid"
                " (naam, type, manager, medewerkers)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "organisatie_id": {
                        "type": "string",
                        "description": "UUID van de organisatie-eenheid",
                    },
                },
                "required": ["organisatie_id"],
            },
        },
    },
    "get_person_summary": {
        "type": "function",
        "function": {
            "name": "get_person_summary",
            "description": (
                "Haal een samenvatting op van een persoon:"
                " naam, organisatie, taken, en betrokken nodes."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "person_id": {
                        "type": "string",
                        "description": "UUID van de persoon",
                    },
                },
                "required": ["person_id"],
            },
        },
    },
    "find_path": {
        "type": "function",
        "function": {
            "name": "find_path",
            "description": (
                "Vind het kortste pad via relaties tussen twee nodes"
                " in het beleidsgrafiek."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "from_node_id": {
                        "type": "string",
                        "description": "UUID van de start-node",
                    },
                    "to_node_id": {
                        "type": "string",
                        "description": "UUID van de eind-node",
                    },
                },
                "required": ["from_node_id", "to_node_id"],
            },
        },
    },
    "find_similar_nodes": {
        "type": "function",
        "function": {
            "name": "find_similar_nodes",
            "description": (
                "Vind nodes met vergelijkbare titels"
                " (handig om duplicaten te ontdekken)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Titel om op te zoeken",
                    },
                    "description": {
                        "type": "string",
                        "description": "Optionele beschrijving voor betere matching",
                    },
                },
                "required": ["title"],
            },
        },
    },
    "list_opdrachten": {
        "type": "function",
        "function": {
            "name": "list_opdrachten",
            "description": (
                "Zoek opdrachten/subsidies. Optioneel"
                " gefilterd op begrotingsjaar, status, of type. Voor een"
                " totaalbedrag: get_opdrachten_summary met lees, tel niet zelf op."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "begrotingsjaar": {
                        "type": "integer",
                        "description": "Begrotingsjaar (bijv. 2025)",
                    },
                    "status": {
                        "type": "string",
                        "description": (
                            "Status: concept, actief,"
                            " afgerond, verantwoord,"
                            " geannuleerd"
                        ),
                    },
                    "type": {
                        "type": "string",
                        "description": "Type: opdracht of subsidie",
                    },
                },
            },
        },
    },
    "get_opdracht": {
        "type": "function",
        "function": {
            "name": "get_opdracht",
            "description": (
                "Haal details op van een opdracht/subsidie"
                " (titel, budget, status, verantwoordelijke)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "opdracht_id": {
                        "type": "string",
                        "description": "UUID van de opdracht",
                    },
                },
                "required": ["opdracht_id"],
            },
        },
    },
    "get_recent_activity": {
        "type": "function",
        "function": {
            "name": "get_recent_activity",
            "description": (
                "Bekijk recente activiteiten/wijzigingen in het systeem (audit log)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "limit": {
                        "type": "integer",
                        "description": "Aantal resultaten (standaard 10, max 20)",
                    },
                },
            },
        },
    },
    "list_parlementair": {
        "type": "function",
        "function": {
            "name": "list_parlementair",
            "description": (
                "Zoek parlementaire items: moties, kamervragen, toezeggingen,"
                " amendementen. Nieuwste eerst, met datum en deadline. Van één"
                " initiatief of lead: gebruik list_stukken met lees."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "search": {
                        "type": "string",
                        "description": "Zoekterm in titel/onderwerp",
                    },
                    "item_type": {
                        "type": "string",
                        "description": (
                            "Type: motie, kamervraag,"
                            " toezegging, amendement,"
                            " commissiedebat"
                        ),
                    },
                    "status": {
                        "type": "string",
                        "description": (
                            "Verwerking in Bouwmeester: pending (nog te"
                            " beoordelen), imported of rejected. Zegt niet of"
                            " een vraag al beantwoord is."
                        ),
                    },
                },
            },
        },
    },
    "search_leads": {
        "type": "function",
        "function": {
            "name": "search_leads",
            "description": (
                "Zoek leads in de sales funnel."
                " Gebruik 'query' om op naam/organisatie te zoeken,"
                " of filter op stage, toegewezen persoon,"
                " of volgende-actie status."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": (
                            "Zoekterm op titel, organisatie of naam van het"
                            " initiatief (optioneel). Gaat voor de andere filters."
                        ),
                    },
                    "stage": {
                        "type": "string",
                        "description": (
                            "Filter op stage: inbox, verkennen,"
                            " eerste_gesprek, interne_check,"
                            " follow_up, in_the_pocket, koelkast"
                        ),
                    },
                    "assignee_id": {
                        "type": "string",
                        "description": ("UUID van de toegewezen persoon (optioneel)"),
                    },
                    "next_action_filter": {
                        "type": "string",
                        "description": (
                            "Filter op volgende actie: overdue, today, this_week"
                        ),
                    },
                },
            },
        },
    },
    "get_lead": {
        "type": "function",
        "function": {
            "name": "get_lead",
            "description": (
                "Haal details op van een specifieke lead"
                " (titel, organisatie, stage, contacten,"
                " activiteiten, volgende actie)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "lead_id": {
                        "type": "string",
                        "description": "UUID van de lead",
                    },
                },
                "required": ["lead_id"],
            },
        },
    },
    "get_lead_metrics": {
        "type": "function",
        "function": {
            "name": "get_lead_metrics",
            "description": (
                "Haal funnel-metrics op: totaal aantal leads,"
                " aantal per stage, en aantal vervallen leads."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
}

# Everything the app can do (services/chat_api.py), next to the quick lookups
# above. Four tools instead of four hundred: the model first looks at what a
# subject offers, then calls it.
_FUNCTIE_ARGUMENTEN: dict[str, dict] = {
    "functie": {"type": "string", "description": "Naam uit zoek_functies"},
    "parameters": {
        "type": "object",
        "description": "Waarden voor de parameters van de functie",
    },
}

_APP_TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "denk_na",
            "description": (
                "Schrijf je plan of tussenstand op voordat je verder gaat: wat"
                " weet je al, wat ontbreekt nog, welke stap volgt. De gebruiker"
                " ziet dit niet."
            ),
            "parameters": {
                "type": "object",
                "properties": {"gedachte": {"type": "string"}},
                "required": ["gedachte"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "zoek_functies",
            "description": (
                "Toon alles wat Bouwmeester kan binnen een onderdeel, om te lezen"
                " en om te wijzigen. Onderdelen:\n"
                + "\n".join(f"- {k}: {about}" for k, (about, _) in ONDERDELEN.items())
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "onderdeel": {"type": "string", "enum": list(ONDERDELEN)}
                },
                "required": ["onderdeel"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "beschrijf_functies",
            "description": (
                "Toon van een of meer functies alle parameters en velden, met"
                " wat erin mag."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "functies": {"type": "array", "items": {"type": "string"}}
                },
                "required": ["functies"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "lees",
            "description": (
                "Voer een functie uit die leest. Geeft precies wat de gebruiker"
                " zelf op het scherm mag zien."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    **_FUNCTIE_ARGUMENTEN,
                    "body": {
                        "type": "object",
                        "description": "Alleen als de functie een body heeft",
                    },
                    "bevat": {
                        "type": "string",
                        "description": "Toon alleen rijen waarin deze tekst staat",
                    },
                    "vanaf": {
                        "type": "integer",
                        "description": "Begin bij deze rij, voor een lange lijst",
                    },
                },
                "required": ["functie"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "voer_uit",
            "description": (
                "Voer een functie uit die iets wijzigt. De gebruiker krijgt een"
                " kaart om te bevestigen; daarna krijg jij het resultaat."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    **_FUNCTIE_ARGUMENTEN,
                    "body": {
                        "description": "Velden van de functie (beschrijf_functies)",
                        "type": "object",
                    },
                },
                "required": ["functie"],
            },
        },
    },
]


def _alle_tools(api: ChatApi) -> list[dict]:
    """The tools for one conversation: lookups, all functions, common changes."""
    common = []
    for name in VAAK_GEBRUIKT:
        f = api.functie(name)
        common.append(
            {
                "type": "function",
                "function": {
                    "name": f.name,
                    "description": f"{f.handeling}. {f.doet}"[:300],
                    "parameters": f.parameters_schema(),
                },
            }
        )
    return [*_READ_TOOLS.values(), *_APP_TOOLS, *common]


def _stap(tool_name: str, args: dict, api: ChatApi) -> str:
    """What the assistant is doing, for whoever is waiting."""
    onderdeel = args.get("onderdeel")
    if f := api.functies.get(str(args.get("functie"))):
        onderdeel = f.onderdeel
    if onderdeel in ONDERDELEN:
        return f"Kijkt bij {str(onderdeel).replace('_', ' ')}..."
    return "Denkt na..." if tool_name == "denk_na" else "Zoekt in Bouwmeester..."


# ---------------------------------------------------------------------------
# Tool execution helpers
# ---------------------------------------------------------------------------


_PER_KEER = 500
_MAX_RIJEN = 40


async def _alles(fetch: Callable[[int, int], Awaitable[list[Any]]]) -> list[Any]:
    """Every row of a repository method that gives a page at a time."""
    rows: list[Any] = []
    while True:
        page = await fetch(len(rows), _PER_KEER)
        rows += page
        if len(page) < _PER_KEER:
            return rows


def _lijst(key: str, items: list[Any], totaal: int, **extra: Any) -> str:
    """A list for the model that says how much there is, not how much it shows."""
    out: dict[str, Any] = {"totaal": totaal, "getoond": len(items), **extra}
    if len(items) < totaal:
        out["let_op"] = (
            f"Dit is niet alles: {len(items)} van de {totaal}. Zoek gerichter of"
            " haal de rest op met lees."
        )
    return _safe_dumps({**out, key: items})


def _treffers(key: str, items: list[dict], limit: int) -> str:
    """The best matches of a search that stops at *limit*."""
    out: dict[str, Any] = {"getoond": len(items)}
    if len(items) >= limit:
        out["let_op"] = f"Alleen de {limit} beste treffers; er kunnen er meer zijn."
    return _safe_dumps({**out, key: items})


def _takenlijst(tasks: list[Any], args: dict) -> str:
    """Tasks with the open ones first, by deadline."""
    open_tasks = [t for t in tasks if t.status not in ("done", "cancelled")]
    closed = len(tasks) - len(open_tasks)
    shown = tasks if args.get("ook_afgerond") else open_tasks
    shown = sorted(
        shown,
        key=lambda t: (
            t.status in ("done", "cancelled"),
            t.deadline or date.max,
            t.title,
        ),
    )
    return _lijst(
        "tasks",
        [_task_to_dict(t) for t in shown[:_MAX_RIJEN]],
        len(shown),
        aantal_open=len(open_tasks),
        aantal_afgerond_of_geannuleerd=closed,
    )


def _task_to_dict(task: object) -> dict:
    """Convert a Task ORM object to a serializable dict."""
    return {
        "id": str(task.id),
        "title": task.title,
        "status": task.status,
        "priority": getattr(task, "priority", None),
        "deadline": str(task.deadline) if task.deadline else None,
        "assignee": task.assignee.naam if getattr(task, "assignee", None) else None,
        "assignee_id": str(task.assignee_id) if task.assignee_id else None,
        "node_id": str(task.node_id) if task.node_id else None,
    }


async def _execute_read_tool(
    tool_name: str,
    args: dict,
    db: AsyncSession,
    *,
    person_id: UUID | None = None,
) -> str:
    """Execute a read-only tool and return a JSON string result."""
    try:
        if tool_name == "search_nodes":
            from bouwmeester.repositories.search import SearchRepository

            repo = SearchRepository(db)
            query = args.get("query", "")
            node_type = args.get("node_type")
            results = await repo.full_text_search(
                query,
                result_types=["corpus_node"],
                # The type is filtered below, so look further for one.
                limit=200 if node_type else 10,
                org_ctx=await _build_chat_org_context(db, person_id),
            )
            if node_type:
                results = [r for r in results if r.get("subtitle") == node_type]
            items = [
                {
                    "id": r.get("id"),
                    "title": r.get("title"),
                    "type": r.get("subtitle"),
                    "score": round(r.get("score", 0), 2),
                }
                for r in results[:10]
            ]
            return _treffers("results", items, 10)

        elif tool_name == "get_node":
            from bouwmeester.repositories.corpus_node import CorpusNodeRepository

            repo = CorpusNodeRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            node = await repo.get(UUID(args["node_id"]), org_ctx=org_ctx)
            if not node:
                return _safe_dumps({"error": "Node niet gevonden"})
            return _safe_dumps(
                {
                    "id": str(node.id),
                    "title": node.title,
                    "node_type": node.node_type,
                    "description": (node.description or "")[:500],
                    "status": node.status,
                },
            )

        elif tool_name == "get_node_neighbors":
            from bouwmeester.repositories.corpus_node import CorpusNodeRepository

            repo = CorpusNodeRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            data = await repo.get_neighbors(UUID(args["node_id"]), org_ctx=org_ctx)
            if not data.get("node"):
                return _safe_dumps({"error": "Node niet gevonden"})
            neighbors = [
                {
                    "node_id": str(n["node"].id),
                    "title": n["node"].title,
                    "node_type": n["node"].node_type,
                    "edge_type": n["edge"].edge_type_id,
                }
                for n in data.get("neighbors", [])
            ]
            return _safe_dumps({"neighbors": neighbors, "count": len(neighbors)})

        elif tool_name == "get_tasks_for_node":
            from bouwmeester.repositories.task import TaskRepository

            repo = TaskRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            init_ctx = await _build_chat_initiatief_context(db, person_id)
            node_id = UUID(args["node_id"])
            tasks = await _alles(
                lambda skip, limit: repo.get_by_node(
                    node_id, skip, limit, org_ctx=org_ctx, init_ctx=init_ctx
                )
            )
            return _takenlijst(tasks, args)

        elif tool_name == "get_tasks_for_person":
            from bouwmeester.repositories.task import TaskRepository

            repo = TaskRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            init_ctx = await _build_chat_initiatief_context(db, person_id)
            assignee = UUID(args["person_id"])
            tasks = await _alles(
                lambda skip, limit: repo.get_by_assignee(
                    assignee, skip, limit, org_ctx=org_ctx, init_ctx=init_ctx
                )
            )
            return _takenlijst(tasks, args)

        elif tool_name == "get_overdue_tasks":
            from bouwmeester.repositories.task import TaskRepository

            repo = TaskRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            init_ctx = await _build_chat_initiatief_context(db, person_id)
            assignee_id = UUID(args["assignee_id"]) if args.get("assignee_id") else None
            tasks = await repo.get_overdue(
                assignee_id=assignee_id, org_ctx=org_ctx, init_ctx=init_ctx
            )
            items = [_task_to_dict(t) for t in tasks[:_MAX_RIJEN]]
            return _lijst("tasks", items, len(tasks))

        elif tool_name == "list_tags":
            from bouwmeester.repositories.tag import TagRepository

            repo = TagRepository(db)
            tags = await repo.get_all()
            tag_names = [t.name for t in tags[:100]]
            return _lijst("tags", tag_names, len(tags))

        elif tool_name == "list_edge_types":
            from bouwmeester.repositories.edge_type import EdgeTypeRepository

            repo = EdgeTypeRepository(db)
            types = await repo.get_all()
            type_ids = [t.id for t in types]
            return _safe_dumps({"edge_types": type_ids})

        elif tool_name == "search_people":
            from bouwmeester.repositories.person import PersonRepository

            repo = PersonRepository(db)
            people = await repo.search(args.get("query", ""), limit=10)
            items = [{"id": str(p.id), "naam": p.naam} for p in people]
            return _treffers("results", items, 10)

        elif tool_name == "search_organisatie":
            from bouwmeester.repositories.organisatie_eenheid import (
                OrganisatieEenheidRepository,
            )

            repo = OrganisatieEenheidRepository(db)
            units = await repo.search(args.get("query", ""), limit=10)
            items = [
                {
                    "id": str(u.id),
                    "naam": u.naam,
                    "type": u.type,
                }
                for u in units
            ]
            return _treffers("results", items, 10)

        elif tool_name == "get_organisatie":
            from bouwmeester.repositories.organisatie_eenheid import (
                OrganisatieEenheidRepository,
            )

            repo = OrganisatieEenheidRepository(db)
            unit = await repo.get(UUID(args["organisatie_id"]))
            if not unit:
                return _safe_dumps({"error": "Organisatie-eenheid niet gevonden"})
            personen = await repo.get_personen(unit.id)
            manager = await repo.get_unit_manager(unit.id)
            return _safe_dumps(
                {
                    "id": str(unit.id),
                    "naam": unit.naam,
                    "type": unit.type,
                    "manager": manager.naam if manager else None,
                    "manager_id": str(manager.id) if manager else None,
                    "parent_id": str(unit.parent_id) if unit.parent_id else None,
                    "medewerkers": [
                        {"id": str(p.id), "naam": p.naam} for p in personen[:20]
                    ],
                    "aantal_medewerkers": len(personen),
                },
            )

        elif tool_name == "get_person_summary":
            from sqlalchemy import select as sa_select

            from bouwmeester.models.person_organisatie import (
                PersonOrganisatieEenheid,
            )
            from bouwmeester.repositories.person import PersonRepository
            from bouwmeester.repositories.task import TaskRepository

            person_repo = PersonRepository(db)
            person = await person_repo.get(UUID(args["person_id"]))
            if not person:
                return _safe_dumps({"error": "Persoon niet gevonden"})

            task_repo = TaskRepository(db)
            init_ctx = await _build_chat_initiatief_context(db, person_id)
            org_ctx = await _build_chat_org_context(db, person_id)
            tasks = await _alles(
                lambda skip, limit: task_repo.get_by_assignee(
                    person.id, skip, limit, org_ctx=org_ctx, init_ctx=init_ctx
                )
            )
            open_tasks = sorted(
                (t for t in tasks if t.status not in ("done", "cancelled")),
                key=lambda t: (t.deadline or date.max, t.title),
            )

            # Where they work now, and who employs them if that is not there.
            plaatsingen = (
                await db.scalars(
                    sa_select(PersonOrganisatieEenheid)
                    .options(
                        selectinload(PersonOrganisatieEenheid.organisatie_eenheid),
                        selectinload(PersonOrganisatieEenheid.werkgever),
                    )
                    .where(
                        PersonOrganisatieEenheid.person_id == person.id,
                        PersonOrganisatieEenheid.listed_on(date.today()),
                    )
                    .order_by(PersonOrganisatieEenheid.start_datum.desc())
                )
            ).all()
            org_unit = plaatsingen[0].organisatie_eenheid if plaatsingen else None

            result = {
                "id": str(person.id),
                "naam": person.naam,
                "organisatie_eenheid": org_unit.naam if org_unit else None,
                "organisatie_eenheid_id": str(org_unit.id) if org_unit else None,
                "plaatsingen": [
                    {
                        "eenheid": p.organisatie_eenheid.naam,
                        "dienstverband": p.dienstverband,
                        "in_dienst_bij": p.werkgever.naam if p.werkgever else None,
                        "tot_en_met": p.eind_datum,
                    }
                    for p in plaatsingen
                ],
                "open_taken": [_task_to_dict(t) for t in open_tasks[:5]],
                "aantal_open_taken": len(open_tasks),
            }
            return _safe_dumps(result)

        elif tool_name == "find_path":
            from bouwmeester.repositories.graph import GraphRepository

            repo = GraphRepository(db)
            path = await repo.find_path(
                UUID(args["from_node_id"]),
                UUID(args["to_node_id"]),
                org_ctx=await _build_chat_org_context(db, person_id),
            )
            if not path:
                return _safe_dumps(
                    {"path": [], "message": "Geen pad gevonden tussen deze nodes"}
                )
            steps = [
                {
                    "node_id": str(step.get("node_id", "")),
                    "title": step.get("node_title", ""),
                    "node_type": step.get("node_type", ""),
                    "edge_type": step.get("edge_type_id"),
                }
                for step in path
            ]
            return _safe_dumps({"path": steps, "length": len(steps)})

        elif tool_name == "find_similar_nodes":
            from bouwmeester.repositories.search import SearchRepository

            repo = SearchRepository(db)
            results = await repo.find_similar_nodes(
                title=args["title"],
                description=args.get("description"),
                limit=5,
                org_ctx=await _build_chat_org_context(db, person_id),
            )
            items = [
                {
                    "id": str(r["id"]),
                    "title": r["title"],
                    "node_type": r["node_type"],
                    "similarity": r.get("similarity", 0),
                }
                for r in results
            ]
            return _treffers("results", items, 5)

        elif tool_name == "list_opdrachten":
            from bouwmeester.repositories.opdracht import OpdrachtRepository

            repo = OpdrachtRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            opdrachten = await _alles(
                lambda skip, limit: repo.get_all(
                    skip,
                    limit,
                    begrotingsjaar=args.get("begrotingsjaar"),
                    status=args.get("status"),
                    type=args.get("type"),
                    org_ctx=org_ctx,
                )
            )
            items = [
                {
                    "id": str(o.id),
                    "titel": o.titel,
                    "type": o.type,
                    "status": o.status,
                    "begrotingsjaar": o.begrotingsjaar,
                    "budget": _bedrag(o.budget),
                    "gerealiseerd": None
                    if o.gerealiseerd is None
                    else str(o.gerealiseerd),
                }
                for o in opdrachten[:_MAX_RIJEN]
            ]
            return _lijst("opdrachten", items, len(opdrachten))

        elif tool_name == "get_opdracht":
            from bouwmeester.repositories.opdracht import OpdrachtRepository

            repo = OpdrachtRepository(db)
            org_ctx = await _build_chat_org_context(db, person_id)
            opdracht_id = UUID(args["opdracht_id"])
            o = await repo.get(opdracht_id)
            if not o:
                return _safe_dumps({"error": "Opdracht niet gevonden"})
            # Respect org-context: hide opdrachten from invisible eenheden.
            if not org_ctx.is_admin and o.opdrachtgever_id is not None:
                visible = set(org_ctx.visible_eenheid_ids) | set(
                    org_ctx.shared_eenheid_ids
                )
                if o.opdrachtgever_id not in visible:
                    return _safe_dumps({"error": "Geen toegang tot deze opdracht"})
            return _safe_dumps(
                {
                    "id": str(o.id),
                    "titel": o.titel,
                    "type": o.type,
                    "status": o.status,
                    "begrotingsjaar": o.begrotingsjaar,
                    "budget": _bedrag(o.budget),
                    "gerealiseerd": None
                    if o.gerealiseerd is None
                    else str(o.gerealiseerd),
                    "beschrijving": (o.beschrijving or "")[:300],
                    "verantwoordelijke": (
                        o.verantwoordelijke.naam
                        if getattr(o, "verantwoordelijke", None)
                        else None
                    ),
                    "verantwoordelijke_id": (
                        str(o.verantwoordelijke_id) if o.verantwoordelijke_id else None
                    ),
                    "instrument_id": str(o.instrument_id) if o.instrument_id else None,
                },
            )

        elif tool_name == "get_recent_activity":
            from bouwmeester.repositories.activity import ActivityRepository

            # Zelfde recht als /api/activity/feed: het log noemt titels van
            # alles, ook van casussen en hun onderzoeksvragen.
            access = await _chat_access(db, person_id)
            if not access.perm_ctx.has_permission("audit:read"):
                return _safe_dumps(
                    {"error": "Je hebt geen rechten om de activiteit te bekijken."}
                )

            repo = ActivityRepository(db)
            limit = min(int(args.get("limit", 10)), 20)
            activities = await repo.get_recent(limit=limit)
            items = [
                {
                    "event_type": a.event_type,
                    "actor": a.actor.naam if getattr(a, "actor", None) else None,
                    "node_id": str(a.node_id) if a.node_id else None,
                    "task_id": str(a.task_id) if a.task_id else None,
                    "details": a.details if a.details else None,
                    "timestamp": a.created_at.isoformat() if a.created_at else None,
                }
                for a in activities
            ]
            return _safe_dumps({"activities": items, "count": len(items)})

        elif tool_name == "list_parlementair":
            from bouwmeester.repositories.parlementair_item import (
                ParlementairItemRepository,
            )

            repo = ParlementairItemRepository(db)
            filters = {
                "search": args.get("search"),
                "item_types": [args["item_type"]] if args.get("item_type") else None,
                "status": args.get("status"),
            }
            items_raw = await repo.get_all(
                **filters, limit=_MAX_RIJEN, newest_first=True
            )
            items = [
                {
                    "id": str(pi.id),
                    "titel": pi.titel,
                    "type": pi.type,
                    "status": pi.status,
                    "onderwerp": (pi.onderwerp or "")[:200],
                    "datum": str(pi.datum) if pi.datum else None,
                    "deadline": str(pi.deadline) if pi.deadline else None,
                }
                for pi in items_raw
            ]
            return _lijst("items", items, await repo.count(**filters))

        elif tool_name == "search_leads":
            from bouwmeester.repositories.lead import LeadRepository
            from bouwmeester.schema.lead import LeadStage

            init_ctx = await _build_chat_initiatief_context(db, person_id)
            repo = LeadRepository(db)

            query = args.get("query")
            if query:
                leads = await _alles(
                    lambda skip, limit: repo.search(query, init_ctx, skip, limit)
                )
            else:
                stage = None
                if args.get("stage"):
                    try:
                        stage = LeadStage(args["stage"])
                    except ValueError:
                        pass
                assignee_id_val = (
                    UUID(args["assignee_id"]) if args.get("assignee_id") else None
                )
                leads = await _alles(
                    lambda skip, limit: repo.get_all(
                        skip,
                        limit,
                        stage=stage,
                        assignee_id=assignee_id_val,
                        next_action_filter=args.get("next_action_filter"),
                        init_ctx=init_ctx,
                    )
                )
            items = [
                {
                    "id": str(lead.id),
                    "title": lead.title,
                    "organization": lead.organization,
                    "initiatief": lead.initiatief.naam if lead.initiatief else None,
                    "stage": lead.stage,
                    "assignee": (lead.assignee.naam if lead.assignee else None),
                    "assignee_id": (
                        str(lead.assignee_id) if lead.assignee_id else None
                    ),
                    "next_action": lead.next_action,
                    "next_action_date": (
                        str(lead.next_action_date) if lead.next_action_date else None
                    ),
                    "tags": (
                        [lt.tag.name for lt in lead.lead_tags if lt.tag]
                        if lead.lead_tags
                        else []
                    ),
                    "created_at": lead.created_at.isoformat(),
                }
                for lead in leads[:_MAX_RIJEN]
            ]
            return _lijst("leads", items, len(leads))

        elif tool_name == "get_lead":
            from bouwmeester.repositories.lead import LeadRepository
            from bouwmeester.repositories.resource_permission import (
                ResourcePermissionRepository,
            )

            init_ctx = await _build_chat_initiatief_context(db, person_id)
            repo = LeadRepository(db)
            lead = await repo.get_detail(UUID(args["lead_id"]), init_ctx=init_ctx)
            if not lead:
                return _safe_dumps({"error": "Lead niet gevonden"})
            activities = [
                {
                    "id": str(a.id),
                    "content": a.content[:300],
                    "activity_type": a.activity_type,
                    "author": (a.author.naam if a.author else None),
                    "created_at": a.created_at.isoformat(),
                }
                for a in (lead.activities or [])[:10]
            ]
            permissions = ResourcePermissionRepository(db)
            contacts = [
                {
                    "person_naam": (c.person.naam if c.person else ""),
                    "person_id": str(c.person_id) if c.person_id else None,
                    "rol": c.rol,
                }
                for c in await permissions.list_for_resource("lead", lead.id)
            ]
            return _safe_dumps(
                {
                    "id": str(lead.id),
                    "title": lead.title,
                    "description": (lead.description or "")[:500],
                    "organization": lead.organization,
                    "stage": lead.stage,
                    "assignee": (lead.assignee.naam if lead.assignee else None),
                    "assignee_id": (
                        str(lead.assignee_id) if lead.assignee_id else None
                    ),
                    "next_action": lead.next_action,
                    "next_action_date": (
                        str(lead.next_action_date) if lead.next_action_date else None
                    ),
                    "tags": (
                        [lt.tag.name for lt in lead.lead_tags if lt.tag]
                        if lead.lead_tags
                        else []
                    ),
                    "contacts": contacts,
                    "activities": activities,
                    "created_at": lead.created_at.isoformat(),
                },
            )

        elif tool_name == "get_lead_metrics":
            from bouwmeester.repositories.lead import LeadRepository

            init_ctx = await _build_chat_initiatief_context(db, person_id)
            repo = LeadRepository(db)
            metrics = await repo.get_metrics(init_ctx=init_ctx)
            return _safe_dumps(metrics)

        return _safe_dumps({"error": f"Onbekende tool: {tool_name}"})
    except ValueError:
        return _safe_dumps({"error": "Ongeldig ID-formaat. Gebruik een geldig UUID."})
    except Exception:
        logger.exception("Error executing read tool %s", tool_name)
        return _safe_dumps(
            {"error": "Er is een fout opgetreden bij het ophalen van data."}
        )


async def _resolve_person_org_eenheid(
    db: AsyncSession, person_id: UUID | None
) -> UUID | None:
    """Find the active organisatie_eenheid_id for a person."""
    if not person_id:
        return None
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
    from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid

    stmt = (
        select(OrganisatieEenheid.id)
        .join(OrganisatieEenheid.plaatsingen)
        .where(
            PersonOrganisatieEenheid.person_id == person_id,
            PersonOrganisatieEenheid.listed_on(date.today()),
        )
        .limit(1)
    )
    result = await db.execute(stmt)
    row = result.scalar_one_or_none()
    return row if row else None


@dataclass
class _ChatAccess:
    """Who the chat acts for, with contexts built at most once per session."""

    person: "Person | None"
    perm_ctx: "PermissionContext"
    org_ctx: "OrgContext | None" = None
    init_ctx: "InitiatiefContext | None" = None


async def _chat_access(db: AsyncSession, person_id: UUID | None) -> _ChatAccess:
    """Resolve the chat user once per database session (one per request)."""
    from bouwmeester.core.permissions import (
        anonymous_permission_context,
        build_permission_context,
    )
    from bouwmeester.models.person import Person

    key = ("chat_access", person_id)
    access = db.info.get(key)
    if access is None:
        person = await db.get(Person, person_id) if person_id else None
        perm_ctx = (
            await build_permission_context(db, person)
            if person is not None
            else anonymous_permission_context()
        )
        access = db.info[key] = _ChatAccess(person=person, perm_ctx=perm_ctx)
    return access


async def _build_chat_org_context(
    db: AsyncSession, person_id: UUID | None
) -> "OrgContext":
    """OrgContext for the chat user (dev mode: everything, anonymous: nothing)."""
    from bouwmeester.core.org_context import build_org_context

    access = await _chat_access(db, person_id)
    if access.org_ctx is None:
        access.org_ctx = await build_org_context(
            db, access.person, perm_ctx=access.perm_ctx
        )
    return access.org_ctx


async def _build_chat_initiatief_context(
    db: AsyncSession, person_id: UUID | None
) -> "InitiatiefContext":
    """InitiatiefContext for the chat user (lead access), same rules."""
    from bouwmeester.core.initiatief_context import build_initiatief_context

    access = await _chat_access(db, person_id)
    if access.init_ctx is None:
        access.init_ctx = await build_initiatief_context(
            db, access.person, perm_ctx=access.perm_ctx
        )
    return access.init_ctx


# ---------------------------------------------------------------------------
# Main chat orchestration
# ---------------------------------------------------------------------------


_NOG_NIET_UITGEVOERD = {
    "status": "wacht_op_bevestiging",
    "message": (
        "Deze actie is NOG NIET uitgevoerd. De gebruiker ziet een kaart en moet"
        " eerst bevestigen. Daarna krijg je het resultaat en ga je verder."
    ),
}


def _als_kaart(action_id: str, info: dict) -> PendingAction:
    return PendingAction(
        action_id=action_id,
        tool_name=info["tool_name"],
        arguments=info.get("arguments", {}),
        # A card from before this version has no text of its own.
        description=info.get("description") or info["tool_name"],
        details=info.get("details") or [],
        waarschuwing=info.get("waarschuwing"),
    )


def _omvang(messages: list[dict]) -> int:
    return sum(
        len(m.get("content") or "") + len(str(m.get("tool_calls") or ""))
        for m in messages
    )


def _passend(messages: list[dict]) -> list[dict]:
    """The conversation as the model gets it, short enough for its window.

    Lookups for an earlier question shrink first, then the oldest questions go,
    and only then the oldest lookups for the question at hand.  It always cuts
    at a question: a tool answer without its call is refused by the API.
    """
    system, rest = messages[0], [dict(m) for m in messages[1:]]
    questions = [
        i for i, m in enumerate(rest) if m["role"] == "user" and not m.get("intern")
    ]
    current = questions[-1] if questions else 0
    for m in rest[:current]:
        if m["role"] == "tool" and len(m["content"]) > _KORT_TOOLANTWOORD:
            m["content"] = (
                m["content"][:_KORT_TOOLANTWOORD] + "… (ingekort, zoek zo nodig op)"
            )
    while len(questions) > 1 and _omvang(rest) > _MAX_TEKENS_VOOR_LLM:
        cut = questions[1]
        rest = rest[cut:]
        questions = [i - cut for i in questions[1:]]
    for m in rest:
        if _omvang(rest) <= _MAX_TEKENS_VOOR_LLM:
            break
        if m["role"] == "tool" and len(m["content"]) > _KORT_TOOLANTWOORD:
            m["content"] = m["content"][:_KORT_TOOLANTWOORD] + "… (ingekort)"
    return [system, *rest]


def _rondes_sinds_vraag(messages: list[dict]) -> int:
    """How often the model called tools since a person last did something."""
    count = 0
    for m in reversed(messages):
        if m["role"] == "user":
            break
        count += bool(m.get("tool_calls"))
    return count


def _is_bezig(messages: list[dict]) -> bool:
    """Whether the assistant still owes an answer (a page reload picks it up)."""
    return len(messages) > 1 and messages[-1]["role"] != "assistant"


def _beurt(messages: list[dict]) -> int:
    """Which question of the person this is. Cards belong to a question."""
    return sum(m["role"] == "user" and not m.get("intern") for m in messages)


class ChatService:
    """Orchestrates multi-turn chat with tool calling.

    Conversations are persisted in the ``chat_conversation`` table and
    scoped to the authenticated user (``person_id``).
    """

    def __init__(
        self,
        llm: BaseLLMService,
        db: AsyncSession,
        person_id: UUID | None = None,
        api: ChatApi | None = None,
        mattermost_channel_id: str | None = None,
    ) -> None:
        self._llm = llm
        self._db = db
        self._person_id = person_id
        # The rest of the app; not needed to only read a conversation back.
        self._api = api
        # Set when this is a direct message in Mattermost and not the app.
        self._mattermost_channel_id = mattermost_channel_id
        # After ``get_history``: whether an answer is still to come.
        self.bezig = False

    # -- DB helpers ----------------------------------------------------------

    async def _load_conversation(
        self, conversation_id: str, *, lock: bool = False
    ) -> ChatConversation | None:
        """Load a conversation owned by the current user."""
        stmt = select(ChatConversation).where(
            ChatConversation.id == UUID(conversation_id),
            ChatConversation.person_id == self._person_id,
        )
        if lock:
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        result = await self._db.execute(stmt)
        return result.scalar_one_or_none()

    async def _create_conversation(self) -> ChatConversation:
        """Create a new conversation for the current user."""
        conv = ChatConversation(
            messages=[{"role": "system", "content": CHAT_SYSTEM_PROMPT}],
            pending_actions={},
            person_id=self._person_id,
            mattermost_channel_id=self._mattermost_channel_id,
        )
        self._db.add(conv)
        await self._db.flush()
        return conv

    async def _save_conversation(self, conv: ChatConversation) -> None:
        """Persist conversation state to DB."""
        # Mark JSONB columns as modified so SQLAlchemy picks up in-place changes
        flag_modified(conv, "messages")
        flag_modified(conv, "pending_actions")
        await self._db.commit()

    async def _get_user_context(self) -> str | None:
        """Build context string about the current user (name, org, function)."""
        if not self._person_id:
            return None
        from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
        from bouwmeester.models.person import Person
        from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid

        result = await self._db.execute(
            select(Person).where(Person.id == self._person_id)
        )
        person = result.scalar_one_or_none()
        if not person:
            return None

        parts = [f"Ingelogde gebruiker: {person.naam} (ID: {self._person_id})"]
        if person.functie:
            parts.append(f"Functie: {person.functie}")

        # Current org unit + full hierarchy (walk up the tree)
        org_stmt = (
            select(OrganisatieEenheid)
            .join(OrganisatieEenheid.plaatsingen)
            .where(
                PersonOrganisatieEenheid.person_id == self._person_id,
                PersonOrganisatieEenheid.listed_on(date.today()),
            )
            .limit(1)
        )
        org_result = await self._db.execute(org_stmt)
        org_unit = org_result.scalar_one_or_none()
        if org_unit:
            # Walk up to build full hierarchy
            chain: list[tuple[str, str, str]] = []  # (naam, type, id)
            current = org_unit
            seen: set[str] = set()
            while current and str(current.id) not in seen:
                seen.add(str(current.id))
                chain.append((current.naam, current.type, str(current.id)))
                if current.parent_id:
                    parent_result = await self._db.execute(
                        select(OrganisatieEenheid).where(
                            OrganisatieEenheid.id == current.parent_id
                        )
                    )
                    current = parent_result.scalar_one_or_none()
                else:
                    break
            chain.reverse()  # top-down: ministerie → DG → directie → ...
            hierarchy = " > ".join(
                f"{naam} ({typ}, ID: {oid})" for naam, typ, oid in chain
            )
            parts.append(f"Organisatie: {hierarchy}")

        # Current date/time (Dutch day/month names)
        now = datetime.now()
        dagen = [
            "maandag",
            "dinsdag",
            "woensdag",
            "donderdag",
            "vrijdag",
            "zaterdag",
            "zondag",
        ]
        maanden = [
            "",
            "januari",
            "februari",
            "maart",
            "april",
            "mei",
            "juni",
            "juli",
            "augustus",
            "september",
            "oktober",
            "november",
            "december",
        ]
        dag = dagen[now.weekday()]
        maand = maanden[now.month]
        parts.append(
            f"Huidige datum en tijd: {dag} {now.day} {maand} {now.year},"
            f" {now.strftime('%H:%M')}"
        )

        return "\n".join(parts)

    # -- Public API ----------------------------------------------------------

    async def get_history(self, conversation_id: str) -> tuple[str, list[ChatMessage]]:
        """Load conversation history and return frontend-friendly messages.

        Filters out ``system`` and ``tool`` role messages and resolves
        attachment refs on user messages.  Returns ``(conversation_id, messages)``.
        Raises ``ValueError`` if the conversation is not found.
        """
        try:
            conv = await self._load_conversation(conversation_id)
        except ValueError:
            conv = None

        if conv is None:
            raise ValueError("Conversation not found")

        raw_messages: list[dict] = conv.messages
        pending_map: dict = conv.pending_actions or {}

        # Collect all attachment_ids referenced in user messages so we can
        # batch-query ChatAttachment metadata.
        all_att_ids: set[str] = set()
        for msg in raw_messages:
            if msg.get("role") != "user":
                continue
            for ref in msg.get("attachment_refs", []):
                att_id = ref.get("attachment_id")
                if att_id:
                    all_att_ids.add(att_id)

        # Batch load attachment metadata
        att_map: dict[str, ChatAttachmentResponse] = {}
        if all_att_ids:
            att_uuids = []
            for aid in all_att_ids:
                try:
                    att_uuids.append(UUID(aid))
                except ValueError:
                    continue
            if att_uuids:
                stmt = select(ChatAttachment).where(ChatAttachment.id.in_(att_uuids))
                result = await self._db.execute(stmt)
                for att in result.scalars():
                    att_map[str(att.id)] = ChatAttachmentResponse(
                        id=str(att.id),
                        bestandsnaam=att.bestandsnaam,
                        content_type=att.content_type,
                        bestandsgrootte=att.bestandsgrootte,
                    )

        out: list[ChatMessage] = []
        last_assistant_idx: int | None = None

        for msg in raw_messages:
            role = msg.get("role")
            if msg.get("intern"):
                continue
            if role == "user":
                # Resolve attachment refs to ChatAttachmentResponse objects
                attachments: list[ChatAttachmentResponse] = []
                for ref in msg.get("attachment_refs", []):
                    att_id = ref.get("attachment_id")
                    if att_id and att_id in att_map:
                        attachments.append(att_map[att_id])
                out.append(
                    ChatMessage(
                        role="user",
                        content=msg.get("content", ""),
                        attachments=attachments if attachments else [],
                    )
                )
            elif role == "assistant":
                content = msg.get("content", "")
                # Skip assistant messages that are just empty tool-call holders
                if not content and msg.get("tool_calls"):
                    continue
                out.append(
                    ChatMessage(
                        role="assistant",
                        content=content,
                    )
                )
                last_assistant_idx = len(out) - 1
            # Skip system, tool messages

        self.bezig = _is_bezig(raw_messages)

        # Attach pending actions to the last assistant message
        if pending_map and last_assistant_idx is not None:
            pending_list: list[PendingAction] = []
            for action_id, info in pending_map.items():
                pending_list.append(_als_kaart(action_id, info))
            if pending_list:
                last_msg = out[last_assistant_idx]
                out[last_assistant_idx] = ChatMessage(
                    role=last_msg.role,
                    content=last_msg.content,
                    actions=last_msg.actions,
                    pending_actions=pending_list,
                    attachments=last_msg.attachments,
                )

        return str(conv.id), out

    async def send_message(
        self,
        message: str,
        conversation_id: str | None = None,
        context: dict | None = None,
        attachment_ids: list[str] | None = None,
        surroundings: str | None = None,
    ) -> tuple[str, ChatMessage]:
        """Process a user message and return (conversation_id, response_message).

        ``surroundings`` says where the question was asked. It stays in the
        conversation for the questions after it; the person does not see it.
        """

        # Load or create conversation
        conv: ChatConversation | None = None
        if conversation_id:
            try:
                conv = await self._load_conversation(conversation_id)
            except ValueError:
                conv = None

        if conv is None:
            conv = await self._create_conversation()

        messages: list[dict] = conv.messages

        # Add context awareness
        context_msg = build_chat_context_message(context)
        user_ctx = await self._get_user_context()
        if user_ctx:
            context_msg = user_ctx + ("\n" + context_msg if context_msg else "")
        if context_msg:
            system_content = CHAT_SYSTEM_PROMPT + "\n\nHUIDIGE CONTEXT:\n" + context_msg
            messages[0] = {"role": "system", "content": system_content}

        # Load attachments if provided (scoped to current user)
        attachments: list[ChatAttachment] = []
        attachment_responses: list[ChatAttachmentResponse] = []
        if attachment_ids:
            for aid in attachment_ids:
                try:
                    att_uuid = UUID(aid)
                except ValueError:
                    logger.warning("Invalid attachment UUID: %s", aid)
                    continue
                stmt = select(ChatAttachment).where(ChatAttachment.id == att_uuid)
                if self._person_id:
                    stmt = stmt.where(
                        ChatAttachment.person_id.in_([self._person_id])
                        | ChatAttachment.person_id.is_(None)
                    )
                else:
                    stmt = stmt.where(ChatAttachment.person_id.is_(None))
                result = await self._db.execute(stmt)
                att = result.scalar_one_or_none()
                if att:
                    # Associate with conversation
                    if att.conversation_id is None:
                        att.conversation_id = conv.id
                    attachments.append(att)
                    attachment_responses.append(
                        ChatAttachmentResponse(
                            id=str(att.id),
                            bestandsnaam=att.bestandsnaam,
                            content_type=att.content_type,
                            bestandsgrootte=att.bestandsgrootte,
                        )
                    )

        # Store in history with lightweight refs (no base64)
        # Use asyncio.to_thread for blocking text extraction (#8)
        attachment_refs = (
            await _build_attachment_refs(attachments) if attachments else []
        )
        history_entry: dict = {"role": "user", "content": message}
        if attachment_refs:
            history_entry["attachment_refs"] = attachment_refs
        messages.append(history_entry)
        if surroundings:
            # After the question and not in the system prompt: others wrote part
            # of it, and it has to go when the question does (``_passend``).
            messages.append({"role": "user", "intern": True, "content": surroundings})

        # Keep the question, whatever happens to the answer.
        await self._save_conversation(conv)
        answer = await self._ga_door(conv)
        answer.attachments = attachment_responses
        return str(conv.id), answer

    async def continue_conversation(self, conversation_id: str) -> ChatMessage:
        """Go on where the previous request stopped."""
        conv = await self._load_conversation(conversation_id)
        if conv is None:
            raise ValueError("Conversation not found")
        if not _is_bezig(conv.messages):
            # Already answered, by another tab for example.
            return ChatMessage(
                role="assistant", content=conv.messages[-1].get("content", "")
            )
        return await self._ga_door(conv)

    # -- The loop ------------------------------------------------------------

    async def _vraag_model(self, messages: list[dict], tools: list[dict]) -> Any:
        """One call to the LLM with the conversation as it is now."""
        llm_messages = await _prepare_llm_messages(_passend(messages))
        try:
            return await self._llm.chat_with_tools(
                messages=llm_messages, tools=tools, max_tokens=MAX_TOKENS
            )
        except APIError:
            # Some models refuse images: try once more with only the text.
            if not any(isinstance(m.get("content"), list) for m in llm_messages):
                raise
            logger.warning("LLM call failed with attachments, retrying text-only")
            for m in llm_messages:
                if isinstance(m.get("content"), list):
                    m["content"] = "".join(
                        p["text"] for p in m["content"] if p.get("type") == "text"
                    )
            return await self._llm.chat_with_tools(
                messages=llm_messages, tools=tools, max_tokens=MAX_TOKENS
            )

    async def _ga_door(
        self, conv: ChatConversation, actions: list[ChatAction] | None = None
    ) -> ChatMessage:
        """Let the model call tools until it has an answer.

        It stops earlier when a change needs a yes from the person, or when
        this request has taken long enough; then the browser asks for the rest.
        """
        assert self._api is not None
        messages = conv.messages
        actions = actions or []
        tools = _alle_tools(self._api)
        started = time.monotonic()
        step = ""

        while True:
            if step and time.monotonic() - started > _MAX_SECONDEN_PER_VERZOEK:
                await self._save_conversation(conv)
                return ChatMessage(
                    role="assistant",
                    content="",
                    actions=actions,
                    verder=True,
                    stap=step,
                )
            last_round = _rondes_sinds_vraag(messages) >= _MAX_RONDES
            if last_round:
                messages.append(
                    {
                        "role": "user",
                        "intern": True,
                        "content": (
                            "[Systeem] Rond nu af zonder tools: vertel wat je"
                            " hebt gevonden of gedaan en wat er nog openstaat."
                        ),
                    }
                )
            # The LLM can take long: do not keep a transaction open for it.
            await self._save_conversation(conv)
            try:
                response = await self._vraag_model(
                    messages, [] if last_round else tools
                )
                reply = read_reply(response, [] if last_round else tools)
                if not (reply.calls or reply.text):
                    response = await self._vraag_model(
                        messages, [] if last_round else tools
                    )
                    reply = read_reply(response, [] if last_round else tools)
            except APIError:
                logger.exception("Het taalmodel gaf geen antwoord")
                return await self._antwoord(
                    conv,
                    "Het taalmodel gaf geen antwoord. Wat ik tot nu toe heb"
                    " opgezocht, is bewaard. Zeg 'ga door' om het opnieuw te"
                    " proberen.",
                    actions,
                )
            if not reply.calls:
                content = reply.text
                if content and reply.cut_off:
                    content += "\n\n(Dit antwoord is afgekapt.)"
                return await self._antwoord(
                    conv,
                    content
                    or "Ik kreeg geen leesbaar antwoord van het taalmodel. Probeer"
                    " het nog een keer.",
                    actions,
                )

            messages.append(reply.as_message())
            earlier = set(conv.pending_actions)
            for tc in reply.calls:
                step, result = await self._roep_tool(conv, tc)
                messages.append(
                    {"role": "tool", "tool_call_id": tc.id, "content": result}
                )
            if new := set(conv.pending_actions) - earlier:
                return await self._vraag_bevestiging(conv, actions, new)

    async def _roep_tool(self, conv: ChatConversation, tc: Call) -> tuple[str, str]:
        """Run one tool call; a change is put aside until the person agrees."""
        api = self._api
        assert api is not None
        name = tc.name
        try:
            args = loads(tc.arguments)
            if not isinstance(args, dict):
                raise ValueError
        except ValueError:
            logger.warning("Failed to parse tool arguments for %s", name)
            return "Denkt na...", _safe_dumps(
                {"error": "De argumenten waren geen geldige JSON. Probeer opnieuw."}
            )
        step = _stap(name, args, api)
        try:
            if name in _READ_TOOLS:
                return step, await _execute_read_tool(
                    name, args, self._db, person_id=self._person_id
                )
            if name == "denk_na":
                return step, "Genoteerd. Ga verder."
            if name == "zoek_functies":
                return step, api.lijst(str(args.get("onderdeel")))
            if name == "beschrijf_functies":
                names = args.get("functies") or []
                names = [names] if isinstance(names, str) else names
                return step, _safe_dumps(
                    [api.functie(str(n)).beschrijving() for n in names[:10]]
                )

            f = api.functie(
                str(args.get("functie")) if name in ("lees", "voer_uit") else name
            )
            params = args.get("parameters") or {}
            if not isinstance(params, dict):
                raise FunctieError("parameters moet een object zijn.")
            body = args.get("body")
            if body is None and f.body is not None:
                body = {}
            if f.leest:
                result = await api.roep_aan(f, params, body)
                if not result.ok:
                    return step, _safe_dumps({"error": result.fout})
                start = args.get("vanaf")
                return step, toonbaar(
                    result.data,
                    str(args["bevat"]) if args.get("bevat") else None,
                    max(start, 0) if isinstance(start, int) else 0,
                )
            await self._zet_klaar(conv, f, params, body, tc.id)
            return step, _safe_dumps(_NOG_NIET_UITGEVOERD)
        except FunctieError as exc:
            return step, _safe_dumps({"error": str(exc)})

    async def _zet_klaar(
        self,
        conv: ChatConversation,
        f: Functie,
        params: dict,
        body: Any,
        tool_call_id: str,
    ) -> None:
        """Keep a change, with the card that says what it does."""
        assert self._api is not None
        self._api.controleer(f, params, body)
        title, details, warning = await self._api.kaart(f, params, body)
        if warning and self._mattermost_channel_id:
            raise FunctieError(
                f"{title} kan niet vanuit Mattermost: {warning} Zeg dat dit in"
                " Bouwmeester zelf moet, en zoek geen omweg."
            )
        conv.pending_actions[str(uuid.uuid4())] = {
            "tool_name": f.name,
            "arguments": {"parameters": params, "body": body},
            "tool_call_id": tool_call_id,
            "description": title,
            "details": [d.model_dump() for d in details],
            "waarschuwing": warning,
            "beurt": _beurt(conv.messages),
        }

    async def _antwoord(
        self, conv: ChatConversation, content: str, actions: list[ChatAction]
    ) -> ChatMessage:
        conv.messages.append({"role": "assistant", "content": content})
        await self._save_conversation(conv)
        return ChatMessage(role="assistant", content=content, actions=actions)

    async def _vraag_bevestiging(
        self, conv: ChatConversation, actions: list[ChatAction], new: set[str]
    ) -> ChatMessage:
        """Put the changes in front of the person, with a word about them."""
        await self._save_conversation(conv)
        content = ""
        try:
            response = await self._vraag_model(conv.messages, [])
            content = read_reply(response, []).text
        except APIError:
            logger.warning("LLM summary failed for pending actions, using fallback")
        answer = await self._antwoord(
            conv, content or "Dit staat klaar om uit te voeren:", actions
        )
        answer.pending_actions = [
            _als_kaart(action_id, info)
            for action_id, info in conv.pending_actions.items()
            if action_id in new
        ]
        return answer

    async def confirm_action(
        self,
        conversation_id: str,
        action_id: str,
        approved: bool,
    ) -> ChatMessage:
        """Carry out a change, or not, and go on with the rest of the question."""
        assert self._api is not None
        try:
            conv = await self._load_conversation(conversation_id, lock=True)
        except ValueError:
            conv = None

        if not conv:
            return ChatMessage(
                role="assistant",
                content="Conversatie niet gevonden of verlopen.",
            )

        pending = conv.pending_actions.pop(action_id, None)
        if not pending:
            return ChatMessage(
                role="assistant",
                content="Actie niet gevonden of al verwerkt.",
            )
        # Gone before it runs: a second click must not do it twice.
        await self._save_conversation(conv)

        actions: list[ChatAction] = []
        title = pending.get("description") or pending["tool_name"]
        if details := pending.get("details"):
            title += f": {details[0]['waarde'][:80]}"
        if approved:
            action, outcome = await self._voer_uit(pending, title)
            actions.append(action)
        else:
            outcome = "Geannuleerd door de gebruiker. Niet uitgevoerd."

        # The answer belongs where the model asked for it, and only there: it can
        # hold text of others, which must not reach the model as our own words.
        for m in conv.messages:
            if m.get("tool_call_id") == pending.get("tool_call_id"):
                m["content"] = outcome
        conv.messages.append(
            {
                "role": "user",
                "intern": True,
                "content": (
                    "[Systeem] De gebruiker heeft de kaartjes beantwoord. De"
                    " uitkomst staat bij je functie-aanroep hierboven. Ga verder"
                    " met wat er van de vraag nog over is, of rond af."
                ),
            }
        )
        if any(
            other.get("beurt") == pending.get("beurt")
            for other in conv.pending_actions.values()
        ):
            # More cards to answer: go on after the last one.
            content = actions[0].description if actions else f"Geannuleerd: {title}."
            answer = await self._antwoord(conv, content, actions)
            if actions:
                answer.content = ""  # the card of the action says it already
            return answer
        return await self._ga_door(conv, actions)

    async def _voer_uit(self, pending: dict, title: str) -> tuple[ChatAction, str]:
        """Run a confirmed change. Returns what to show and what the model gets."""
        api = self._api
        assert api is not None
        name, args = pending["tool_name"], pending["arguments"]
        action = ChatAction(tool_name=name, description=title)
        try:
            f = api.functie(name)
            if set(args) - {"parameters", "body"}:
                raise FunctieError("Dit verzoek is verlopen. Stel je vraag opnieuw.")
            result = await api.roep_aan(f, args.get("parameters") or {}, args["body"])
        except (FunctieError, KeyError) as exc:
            action.gelukt, action.result_summary = False, str(exc)
            return action, f"Mislukt: {exc}"
        if not result.ok:
            action.gelukt, action.result_summary = False, result.fout or ""
            return action, f"Mislukt: {result.fout}"

        action.gelukt = True
        kind = ENTITEIT_VAN_SEGMENT.get(f.segment)
        if kind and f.method != "DELETE":
            row = result.data if isinstance(result.data, dict) else {}
            entity_id = row.get("id") if "{" not in f.path else None
            entity_id = entity_id or next(iter(args["parameters"].values()), None)
            action.entity_id = str(entity_id) if entity_id else None
            action.entity_type = kind
        return action, f"Uitgevoerd. {toonbaar(result.data)}"
