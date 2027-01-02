"""Everything the app can do, as functions for the assistant.

The assistant does not get its own version of the app.  A function here *is* a
route of the API: it runs inside this process, as the person who is chatting,
through the same rights, validation, notifications and visibility rules as the
screens.  So a new route is a new function without anyone writing one, and what
someone may not see or do in the app, the assistant may not either.

What the assistant does not get stands in ``UITGEZONDERD``, with the reason.
``tests/test_chat_api.py`` fails when a route has neither a subject nor a reason.
"""

import asyncio
import json
import logging
import re
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.asyncexitstack import AsyncExitStackMiddleware
from fastapi.routing import APIRoute
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.auth import ACTING_PERSON_KEY
from bouwmeester.core.database import Base
from bouwmeester.models.chat_attachment import ChatAttachment
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_column import LeadColumn
from bouwmeester.repositories.lead import LeadRepository
from bouwmeester.schema.chat import ChatActionDetail
from bouwmeester.services import chat_labels
from bouwmeester.services.document_extract import extract_text_from_bytes

logger = logging.getLogger(__name__)

# What one answer of a function may take up in the conversation.
MAX_ANTWOORD = 12_000

# Subject -> (what it is about, the paths that belong to it). The first match
# wins, so a narrow subject stands before the wide one that also fits.
ONDERDELEN: dict[str, tuple[str, str]] = {
    "debatten": (
        "debatten van de Tweede Kamer, volgen en aankondigen",
        r"debatten|initiatieven/[^/]+/debatten",
    ),
    "zoektermen": (
        "zoektermen die een initiatief of lead volgt in nieuws, Kamerstukken en"
        " bekendmakingen, en de context daarvoor",
        r"initiatieven/[^/]+/(abonnementen|signaalcontext)|leads/[^/]+/abonnementen",
    ),
    "initiatief_beleid": (
        "aan welke onderwerpen uit Beleid een initiatief werkt, met het doel"
        " erachter, en de nieuwe Kamerstukken voor een initiatief met waarom",
        r"initiatieven/[^/]+/(onderwerpen|stukken)",
    ),
    "initiatief_rollen": (
        "cirkel, rollen, interesse, raakvlakken, focus en werk per persoon"
        " binnen een initiatief",
        r"initiatieven/[^/]+/(cirkel|rollen|raakvlakken|personen/)",
    ),
    "updates": (
        "updates van een initiatief en wat klaar is om te delen",
        r"initiatieven/[^/]+/(updates|vrijgegeven-vragen|klaar-om-te-delen)",
    ),
    "vragen": (
        "(onderzoeks)vragen en verslagen, van een casus of een initiatief",
        r"casussen/[^/]+/issues|initiatieven/[^/]+/vragen",
    ),
    "mattermost": (
        "kanalen en lidmaatschappen in Mattermost, bij initiatief, lead of casus",
        r".*mattermost|casussen/[^/]+/kanaalberichten",
    ),
    "casussen": (
        "casussen, hun team, fase, soorten en de backlog",
        r"casussen|initiatieven/[^/]+/casussoorten",
    ),
    "initiatieven": (
        "initiatieven, hun leden, instellingen, kolommen en publieke pagina",
        r"initiatieven|public/",
    ),
    "leads": (
        "leads, activiteiten, contacten, bijlagen en updates van een lead",
        r"leads",
    ),
    "taken": ("taken, subtaken, de inbox, opmerkingen en bijlagen", r"tasks"),
    "corpus": (
        "onderwerpen (nodes), verbindingen, tags, netwerk, zoeken, verwijzingen,"
        " import en export",
        r"(nodes|edges|edge-types|edge-schema-rules|graph|tags|mentions|search"
        r"|llm|import|export)(/|$)",
    ),
    "kamerstukken": (
        "Kamerstukken, nieuws en bekendmakingen, en de beoordeling daarvan",
        r"parlementair",
    ),
    "opdrachten": (
        "opdrachten en subsidies, bedragen, begrotingsjaar en FCC",
        r"opdrachten|fcc",
    ),
    "meldingen": (
        "meldingen, berichten aan collega's en het auditlog",
        r"notifications|activity",
    ),
    "personen": (
        "personen, contactgegevens, plaatsingen en het eigen account",
        r"people|auth/|webauthn/credentials",
    ),
    "organisatie": (
        "organisatie-eenheden, plaatsingsverzoeken, modules en delen",
        r"organisatie|organisatie-voorstellen|org-placements|eenheid-modules|sharing",
    ),
    "samenwerkingsverbanden": (
        "samenwerkingsverbanden en hun leden",
        r"samenwerkingsverbanden",
    ),
    "smoelenboek": ("kringen, smoelenboek en foto's", r"kringen|smoelenboek"),
    "orgplaat": ("orgplaten, hun versies en de namen erop", r"orgplaten"),
    "stakeholders": (
        "belang, houding en invloed van stakeholders",
        r"stakeholder-assessments",
    ),
    "rechten": (
        "rollen, rechten en wie toegang heeft tot wat",
        r"roles|resource-permissions",
    ),
    "beheer": (
        "toegangslijst, gebruikers, configuratie, bronnen ophalen en werkers",
        r"admin",
    ),
}

# Method (or *) and path pattern -> why the assistant does not get it.
UITGEZONDERD: tuple[tuple[str, str, str], ...] = (
    ("*", r"chat($|/)", "Dat is de assistent zelf."),
    (
        "*",
        r"auth/(login|callback|logout|status|request-access|access-request-status)",
        "In- en uitloggen gaat via de browser.",
    ),
    ("POST", r"auth/app-geopend", "Dat meldt de app zelf, op de telefoon."),
    (
        "*",
        r"webauthn/(register|authenticate)/",
        "Een passkey maak je op je eigen apparaat, bij Instellingen.",
    ),
    (
        "POST",
        r"organisatie-voorstellen(/|$)",
        "Een voorstel dient de agent in; beslissen kan alleen met het hele overzicht"
        " erbij, bij Beheer > Te beoordelen.",
    ),
    ("*", r"health/", "Alleen voor het platform."),
    ("GET", r"skill\.md$", "Uitleg voor programma's van buiten."),
    (
        "*",
        r"mattermost/(slash|verify-link|link-code)$",
        "Koppelen met Mattermost gaat met een geheime code, bij Instellingen.",
    ),
    (
        "*",
        r"people/[^/]+/rotate-api-key$",
        "Een sleutel hoort niet in een gesprek; dat kan bij Personen.",
    ),
    (
        "*",
        r"(admin/)?api-keys(/|$)",
        "Een sleutel hoort niet in een gesprek; dat kan bij Instellingen of Beheer.",
    ),
    (
        "PATCH",
        r"admin/config/",
        "Hier staan sleutels en adressen van koppelingen; dat kan bij Beheer.",
    ),
    (
        "*",
        r"admin/database/(export|import|reset)$",
        "De hele database ophalen, vervangen of wissen kan alleen bij Beheer.",
    ),
    (
        "PUT",
        r"smoelenboek/mijn/foto(/toestemming)?$",
        "Toestemming voor je foto geef je zelf, op de tekst in het smoelenboek.",
    ),
)

# A POST that only computes an answer. It runs without asking, like a GET.
_LEEST_MET_POST = {
    "gap_analysis",
    "kompas_guidance",
    "suggereer_zoektermen",
    "suggest_tags",
}

# The routes people need most often; the model gets these as tools of their own.
VAAK_GEBRUIKT = (
    "create_node",
    "update_node",
    "create_edge",
    "create_task",
    "update_task",
    "add_tag_to_node",
    "add_node_stakeholder",
    "create_lead",
    "update_lead",
    "move_lead",
    "add_activity",
)

_GEHEIM = re.compile(r"api_key|password|wachtwoord|secret|access_token|refresh_token")
# What the chat can open in a window, by the last fixed part of the path.
ENTITEIT_VAN_SEGMENT = {"tasks": "task", "nodes": "node", "leads": "lead"}


class FunctieError(ValueError):
    """The call cannot be made like this. The text tells the model why."""


def _pad(route_path: str) -> str:
    return route_path.removeprefix("/api/")


def _segment(path: str) -> str:
    """The last part of a path that is not a parameter."""
    return [p for p in _pad(path).split("/") if "{" not in p][-1]


def waarom_niet(method: str, path: str) -> str | None:
    """The reason this route is not for the assistant, or ``None``."""
    for m, pattern, reason in UITGEZONDERD:
        if m in ("*", method) and re.match(pattern, _pad(path)):
            return reason
    return None


def onderdeel_van(path: str) -> str | None:
    for key, (_, pattern) in ONDERDELEN.items():
        if re.match(pattern, _pad(path)):
            return key
    return None


@dataclass(frozen=True)
class Functie:
    """One route, as the assistant sees it."""

    name: str
    method: str
    path: str
    onderdeel: str
    doet: str
    route: APIRoute
    path_params: dict[str, dict]
    query_params: dict[str, dict]
    verplichte_query: frozenset[str]
    body: dict | None  # JSON schema with every reference written out
    multipart: bool

    @property
    def leest(self) -> bool:
        return self.method == "GET" or self.route.name in _LEEST_MET_POST

    @property
    def segment(self) -> str:
        return _segment(self.path)

    @property
    def handeling(self) -> str | None:
        return chat_labels.handeling(self.route.name, self.method, self.segment)

    @property
    def body_velden(self) -> dict[str, dict]:
        return (self.body or {}).get("properties", {})

    @property
    def body_verplicht(self) -> set[str]:
        return set((self.body or {}).get("required", []))

    def parameters_schema(self) -> dict:
        """The arguments as a tool of its own takes them."""
        params = {**self.path_params, **self.query_params}
        properties: dict[str, dict] = {}
        required = []
        if params:
            properties["parameters"] = {
                "type": "object",
                "properties": params,
                "required": [*self.path_params, *sorted(self.verplichte_query)],
            }
            if self.path_params or self.verplichte_query:
                required.append("parameters")
        if self.body is not None:
            properties["body"] = self.body
            required.append("body")
        return {"type": "object", "properties": properties, "required": required}

    def beschrijving(self) -> dict:
        """Everything needed to call it, short enough for a conversation."""
        out: dict[str, Any] = {
            "functie": self.name,
            "doet": self.doet,
            "soort": "lezen" if self.leest else "wijzigen",
        }
        if self.path_params or self.query_params:
            out["parameters"] = {
                name: _type_tekst(schema, name in required)
                for group, required in (
                    (self.path_params, set(self.path_params)),
                    (self.query_params, self.verplichte_query),
                )
                for name, schema in group.items()
            }
        if self.body is not None:
            out["body"] = _type_tekst(self.body, False)
        return out


def _uitschrijven(schema: Any, defs: dict, seen: tuple[str, ...] = ()) -> Any:
    """A schema without references and without what only fills up the prompt."""
    if isinstance(schema, list):
        return [_uitschrijven(s, defs, seen) for s in schema]
    if not isinstance(schema, dict):
        return schema
    if ref := schema.get("$ref"):
        name = ref.rsplit("/", 1)[-1]
        if name in seen:
            return {"type": "object"}
        rest = {k: v for k, v in schema.items() if k in ("description", "default")}
        return {**_uitschrijven(defs[name], defs, (*seen, name)), **rest}
    options = schema.get("anyOf")
    if options:
        real = [o for o in options if o.get("type") != "null"]
        if len(real) == 1:
            rest = {k: v for k, v in schema.items() if k in ("description", "default")}
            return {**_uitschrijven(real[0], defs, seen), **rest}
    out = {}
    for key, value in schema.items():
        if key in ("title", "examples", "example") and not isinstance(value, dict):
            continue
        if key == "properties":
            out[key] = {k: _uitschrijven(v, defs, seen) for k, v in value.items()}
        else:
            out[key] = _uitschrijven(value, defs, seen)
    return out


def _is_bestand(schema: dict) -> bool:
    items = schema.get("items") or {}
    return any(
        s.get("format") == "binary" or "contentMediaType" in s for s in (schema, items)
    )


def _type_tekst(schema: dict, required: bool) -> Any:
    """``{"title": "tekst, verplicht", "status": "open|done"}``."""
    if "properties" in schema:
        needed = schema.get("required", [])
        return {
            name: _type_tekst(s, name in needed)
            for name, s in schema["properties"].items()
        }
    if _is_bestand(schema):
        text = "attachment_id van een bijlage uit dit gesprek"
    elif "enum" in schema:
        text = "|".join(str(v) for v in schema["enum"])
    elif schema.get("type") == "array":
        inner = _type_tekst(schema.get("items") or {}, False)
        if not isinstance(inner, str):
            return [inner]
        text = f"lijst van {inner}"
    elif "anyOf" in schema:
        text = " of ".join(
            t if isinstance(t, str) else "object"
            for t in (_type_tekst(s, False) for s in schema["anyOf"])
        )
    else:
        kind = schema.get("format") or schema.get("type") or "vrij"
        text = {
            "string": "tekst",
            "integer": "getal",
            "number": "getal",
            "boolean": "ja/nee (true/false)",
            "date": "datum JJJJ-MM-DD",
            "uuid": "id",
        }.get(kind, kind)
    if required:
        text += ", verplicht"
    if description := schema.get("description"):
        text += f" ({' '.join(description.split())[:160]})"
    return text


def bouw_functies(app: FastAPI) -> dict[str, Functie]:
    """Every route the assistant gets, by name. Built once per application."""
    if (known := getattr(app.state, "chat_functies", None)) is not None:
        return known
    spec = app.openapi()
    defs = spec.get("components", {}).get("schemas", {})

    routes = [
        (r, next(iter(r.methods)))
        for r in app.routes
        if isinstance(r, APIRoute) and r.include_in_schema
    ]
    routes = [(r, m) for r, m in routes if waarom_niet(m, r.path) is None]
    counts: dict[str, int] = {}
    for route, _ in routes:
        counts[route.name] = counts.get(route.name, 0) + 1

    functies: dict[str, Functie] = {}
    for route, method in routes:
        name = route.name
        if counts[name] > 1:
            name += "_" + _pad(route.path).split("/")[0].replace("-", "_")
        operation = spec["paths"][route.path][method.lower()]
        params = {
            p["name"]: (p, _uitschrijven(p.get("schema", {}), defs))
            for p in operation.get("parameters", [])
            if p["in"] in ("path", "query")
        }
        content = (operation.get("requestBody") or {}).get("content") or {}
        media = next(iter(content), None)
        first_line = (operation.get("description") or "").split("\n\n")[0]
        functies[name] = Functie(
            name=name,
            method=method,
            path=route.path,
            onderdeel=onderdeel_van(route.path) or "",
            doet=" ".join(first_line.split())
            or chat_labels.handeling(route.name, method, _segment(route.path))
            or operation.get("summary", name),
            route=route,
            path_params={n: s for n, (p, s) in params.items() if p["in"] == "path"},
            query_params={n: s for n, (p, s) in params.items() if p["in"] == "query"},
            verplichte_query=frozenset(
                n
                for n, (p, _) in params.items()
                if p["in"] == "query" and p.get("required")
            ),
            body=_uitschrijven(content[media]["schema"], defs) if media else None,
            multipart=media == "multipart/form-data",
        )
    app.state.chat_functies = functies
    return functies


# ---------------------------------------------------------------------------
# What the model gets to read
# ---------------------------------------------------------------------------


def _opgeschoond(value: Any) -> Any:
    """Without empty fields, and without secrets."""
    if isinstance(value, dict):
        return {
            k: "[verborgen]" if _GEHEIM.search(k) and v else _opgeschoond(v)
            for k, v in value.items()
            if v is not None and v != [] and v != {}
        }
    if isinstance(value, list):
        return [_opgeschoond(v) for v in value]
    return value


def _kort(value: Any, max_tekst: int) -> Any:
    if isinstance(value, dict):
        return {k: _kort(v, max_tekst) for k, v in value.items()}
    if isinstance(value, list):
        return [_kort(v, max_tekst) for v in value]
    if isinstance(value, str) and len(value) > max_tekst:
        return value[:max_tekst] + "…"
    return value


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def _bladzijde(items: list, bevat: str | None, vanaf: int, ruimte: int) -> dict:
    """The part of a list that fits, and where the next part starts."""
    if bevat:
        needle = bevat.casefold()
        items = [i for i in items if needle in _json(i).casefold()]
    page: list = []
    used = 0
    for item in items[vanaf:]:
        size = len(_json(item))
        if used + size > ruimte:
            if page:
                break
            item = _kort(item, 500)
            size = len(_json(item))
            if size > ruimte:
                item = _json(item)[:ruimte] + "… (afgekapt)"
        page.append(item)
        used += size
    out: dict[str, Any] = {"totaal": len(items), "vanaf": vanaf, "items": page}
    if vanaf + len(page) < len(items):
        out["volgende"] = vanaf + len(page)
        out["let_op"] = (
            "Dit is niet alles. Vraag de rest met vanaf, of zoek gerichter met"
            " bevat of een filter."
        )
    return out


def toonbaar(data: Any, bevat: str | None = None, vanaf: int = 0) -> str:
    """An answer as text for the model. What is left out is always said."""
    data = _opgeschoond(data)
    if isinstance(data, list):
        return _json(_bladzijde(data, bevat, vanaf, MAX_ANTWOORD))
    if not isinstance(data, dict):
        return _json(data)[:MAX_ANTWOORD]
    lists = {k: v for k, v in data.items() if isinstance(v, list)}
    if lists and (bevat or vanaf or len(_json(data)) > MAX_ANTWOORD):
        # Give the lists what the other fields leave, each an equal part.
        rest = _kort({k: v for k, v in data.items() if k not in lists}, 1500)
        room = max(MAX_ANTWOORD - len(_json(rest)), 2000) // len(lists)
        data = {
            **rest,
            **{k: _bladzijde(v, bevat, vanaf, room) for k, v in lists.items()},
        }
    text = _json(data)
    if len(text) > MAX_ANTWOORD:
        text = _json(_kort(data, 500))
    if len(text) > MAX_ANTWOORD:
        text = text[:MAX_ANTWOORD] + "… (afgekapt, dit is niet alles)"
    return text


def _foutmelding(status: int, data: Any) -> str:
    detail = data.get("detail") if isinstance(data, dict) else None
    if isinstance(detail, list):  # validation errors
        detail = "; ".join(
            f"{'.'.join(str(p) for p in e.get('loc', [])[1:])}: {e.get('msg')}"
            for e in detail
            if isinstance(e, dict)
        )
    elif detail is not None and not isinstance(detail, str):
        detail = _json(detail)
    if detail:
        return detail[:1500]
    if status == 404:
        return "Niet gevonden, of je mag het niet zien."
    return f"Dat lukte niet (code {status})."


# ---------------------------------------------------------------------------
# Calling
# ---------------------------------------------------------------------------

# What the call takes over from the request of the person who chats. The
# contexts cached on ``state`` are left behind: a confirmed change may have
# altered someone's rights since.
_VAN_HET_VERZOEK = (
    "app",
    "client",
    "server",
    "scheme",
    "root_path",
    "session",
    "starlette.exception_handlers",
    "_auth_validated",
    "_api_key_person_id",
    ACTING_PERSON_KEY,
)


@dataclass
class Uitkomst:
    ok: bool
    status: int
    data: Any = None
    fout: str | None = None


class ChatApi:
    """The functions, called as the person behind one request."""

    def __init__(self, request: Request, db: AsyncSession, person_id: UUID | None):
        self._scope = request.scope
        self._db = db
        self._person_id = person_id
        self.functies = bouw_functies(request.app)

    # -- describing ----------------------------------------------------------

    def functie(self, name: str) -> Functie:
        if (f := self.functies.get(name)) is not None:
            return f
        close = [n for n in self.functies if name and (name in n or n in name)][:8]
        raise FunctieError(
            f"Functie '{name}' bestaat niet."
            + (f" Bedoel je: {', '.join(close)}?" if close else "")
            + " Zoek de naam op met zoek_functies."
        )

    def lijst(self, onderdeel: str) -> str:
        if onderdeel not in ONDERDELEN:
            raise FunctieError(f"Kies een onderdeel uit: {', '.join(ONDERDELEN)}")
        found = [f for f in self.functies.values() if f.onderdeel == onderdeel]
        return _json(
            {
                kind: [
                    f"{f.name}({', '.join(_nodig(f))}): {f.doet[:140]}"
                    for f in found
                    if f.leest is reads
                ]
                for kind, reads in (("lezen", True), ("wijzigen", False))
            }
        )

    # -- checking ------------------------------------------------------------

    def controleer(self, f: Functie, parameters: dict, body: Any) -> None:
        """Refuse what cannot work, before anyone is asked to confirm it.

        FastAPI ignores a parameter it does not know. A filter with a typo would
        then return everything, and a field with one would change nothing.
        """
        known = {**f.path_params, **f.query_params}
        if unknown := set(parameters) - set(known):
            raise FunctieError(
                f"{f.name} kent de parameters {sorted(unknown)} niet."
                f" Wel: {sorted(known)}."
            )
        needed = set(f.path_params) | f.verplichte_query
        if missing := {n for n in needed if parameters.get(n) in (None, "")}:
            raise FunctieError(f"{f.name} mist de parameters {sorted(missing)}.")
        for name in f.path_params:
            value = parameters[name]
            if f.path_params[name].get("format") == "uuid":
                _uuid(value, name)
            elif not re.fullmatch(r"[\w.@+-]+", str(value)) or set(str(value)) <= {"."}:
                raise FunctieError(f"'{value}' kan geen {name} zijn.")

        if f.body is None:
            if body:
                raise FunctieError(f"{f.name} heeft geen body.")
            return
        if not f.body_velden:
            # A list or a free object: the route itself is the judge.
            return
        if not isinstance(body, dict):
            raise FunctieError(f"body van {f.name} moet een object zijn.")
        if unknown := set(body) - set(f.body_velden):
            raise FunctieError(
                f"{f.name} kent de velden {sorted(unknown)} niet."
                f" Wel: {sorted(f.body_velden)}."
            )
        if missing := f.body_verplicht - set(body):
            raise FunctieError(f"{f.name} mist de velden {sorted(missing)}.")
        if body.get("is_agent") and f.route.name in ("create_person", "update_person"):
            raise FunctieError(
                "Een agent krijgt een sleutel, en die hoort niet in een gesprek."
                " Dat kan bij Personen."
            )
        if not f.multipart and f.route.body_field is not None:
            _, errors = f.route.body_field.validate(body, loc=("body",))
            if errors:
                raise FunctieError(_foutmelding(422, {"detail": errors}))

    # -- calling -------------------------------------------------------------

    async def roep_aan(self, f: Functie, parameters: dict, body: Any) -> Uitkomst:
        """Run the route as this person, and give what it answers."""
        self.controleer(f, parameters, body)
        path = f.path
        for name in f.path_params:
            path = path.replace(f"{{{name}}}", str(parameters[name]))
        kwargs: dict[str, Any] = {
            "params": {
                k: v
                for k, v in parameters.items()
                if k in f.query_params and v is not None
            }
        }
        if f.multipart:
            kwargs["data"], kwargs["files"] = await self._formulier(f, body)
        elif f.body is not None:
            kwargs["json"] = body

        # The route works in a transaction of its own. Let go of ours first, so
        # that it sees what we wrote and does not wait for a row we hold.
        await self._db.commit()
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=self._binnendoor),
                base_url="http://binnendoor",
                timeout=None,
            ) as client:
                response = await client.request(f.method, path, **kwargs)
        except Exception:
            logger.exception("Functie %s van de assistent liep vast", f.name)
            return Uitkomst(False, 500, fout="Er ging iets mis bij het uitvoeren.")

        data = await _inhoud(response, path, kwargs["params"], f)
        if response.is_success:
            return Uitkomst(True, response.status_code, data)
        return Uitkomst(
            False,
            response.status_code,
            fout=_foutmelding(response.status_code, data),
        )

    async def _binnendoor(self, scope: dict, receive: Any, send: Any) -> None:
        """Hand the call to the router, past the middleware.

        That already did its work for the request we are in: who this is, the
        whitelist, the CSRF token. Passing it again would load the session a
        second time, and the last one to save would win.
        """
        outer = self._scope
        headers = [
            (k, v) for k, v in outer["headers"] if k in (b"cookie", b"authorization")
        ]
        inner = {
            **scope,
            **{k: outer[k] for k in _VAN_HET_VERZOEK if k in outer},
            "headers": [*scope["headers"], *headers],
            "state": {},
        }
        # FastAPI closes files and dependencies in this layer, below the others.
        await AsyncExitStackMiddleware(outer["app"].router)(inner, receive, send)

    async def _formulier(self, f: Functie, body: dict) -> tuple[dict, list]:
        """The body as a form, with attachments from the chat as its files."""
        from bouwmeester.core.storage import chat_key, read_blob

        data: dict[str, Any] = {}
        files = []
        for name, value in (body or {}).items():
            if value is None:
                continue
            if not _is_bestand(f.body_velden[name]):
                if isinstance(value, bool):
                    value = "true" if value else "false"
                data[name] = value
                continue
            for attachment_id in value if isinstance(value, list) else [value]:
                att = await self._bijlage(_uuid(attachment_id, name))
                content = await read_blob(chat_key(att.pad)) if att else None
                if att is None or content is None:
                    raise FunctieError("Die bijlage staat niet in dit gesprek.")
                files.append((name, (att.bestandsnaam, content, att.content_type)))
        # Without files httpx would send a plain form; the route reads both.
        return data, files

    async def _bijlage(self, attachment_id: UUID) -> ChatAttachment | None:
        owner = ChatAttachment.person_id
        return await self._db.scalar(
            select(ChatAttachment).where(
                ChatAttachment.id == attachment_id,
                owner == self._person_id
                if self._person_id is not None
                else owner.is_(None),
            )
        )

    # -- the card to confirm -------------------------------------------------

    async def kaart(
        self, f: Functie, parameters: dict, body: Any
    ) -> tuple[str, list[ChatActionDetail], str | None]:
        """What a change will do: title, the values by name, and a warning."""
        details = []
        values = body if isinstance(body, dict) else {}
        rows = [(n, v, {}) for n, v in parameters.items()]
        rows += [(n, v, f.body_velden.get(n, {})) for n, v in values.items()]
        if body and not values:
            rows.append(("body", body, {}))
        for name, value, schema in rows:
            if name in ("id", f"{f.segment.rstrip('s')}_id"):
                label = chat_labels.ONDERWERPEN.get(f.segment, "Onderwerp")
            elif name == "body":
                label = "Gegevens"
            else:
                label = chat_labels.veldnaam(name)
            if _is_bestand(schema):
                ids = value if isinstance(value, list) else [value]
                found = [await self._bijlage(_uuid(i, name)) for i in ids]
                if None in found:
                    raise FunctieError("Die bijlage staat niet in dit gesprek.")
                shown = ", ".join(a.bestandsnaam for a in found if a)
            else:
                shown = await self._leesbaar(value)
            details.append(ChatActionDetail(label=label, waarde=shown))
        if f.route.name == "create_lead":
            details += await self._lijkt_op(values)
        warning = chat_labels.waarschuwing(
            f.route.name, f.method, {**parameters, **values}
        )
        if warning is None and await self._komt_op_publieke_pagina(parameters, values):
            warning = chat_labels.OP_PUBLIEKE_PAGINA
        return f.handeling or f.name, details, warning

    async def _lijkt_op(self, values: dict) -> list[ChatActionDetail]:
        """What is there already, so that nobody agrees to a second one."""
        title = str(values.get("title") or "")
        repo = LeadRepository(self._db)
        leads = await repo.find_similar(
            title, str(values.get("organization") or "") or None, limit=3
        )
        found = [f"lead {lead.title}" for lead in leads]
        found += [
            f"initiatief {i.naam}"
            for i in await repo.find_similar_initiatieven(title)
            if str(i.id) != str(values.get("initiatief_id"))
        ]
        if not found:
            return []
        return [ChatActionDetail(label="Lijkt op", waarde="; ".join(found))]

    async def _komt_op_publieke_pagina(self, parameters: dict, values: dict) -> bool:
        """Does this move a lead marked as public to a column that is shown?"""
        stage = values.get("stage")
        ids = values.get("lead_ids") or [parameters.get("lead_id")]
        if not stage or not any(ids):
            return False
        found = await self._db.scalar(
            select(Lead.id)
            .join(LeadColumn, LeadColumn.initiatief_id == Lead.initiatief_id)
            .where(
                Lead.id.in_([_uuid(i, "lead_id") for i in ids if i]),
                Lead.public_visible.is_(True),
                LeadColumn.slug == stage,
                LeadColumn.is_public_visible.is_(True),
            )
            .limit(1)
        )
        return found is not None

    async def _leesbaar(self, value: Any) -> str:
        if value is None or value == "":
            return "leeg"
        if isinstance(value, bool):
            return "ja" if value else "nee"
        if isinstance(value, list):
            shown = [await self._leesbaar(v) for v in value[:20]]
            if len(value) > 20:
                shown.append(f"en nog {len(value) - 20}")
            return ", ".join(shown) or "leeg"
        if isinstance(value, dict):
            return "; ".join(
                f"{chat_labels.veldnaam(str(k))}: {await self._leesbaar(v)}"
                for k, v in value.items()
            )
        text = str(value)
        if day := re.fullmatch(r"(\d{4})-(\d\d)-(\d\d)", text):
            return "-".join(reversed(day.groups()))
        try:
            row_id = UUID(text)
        except ValueError:
            return text if len(text) <= 2000 else text[:2000] + "… (ingekort)"
        return await self._naam_van(row_id) or "onbekend onderdeel"

    async def _naam_van(self, row_id: UUID, depth: int = 0) -> str | None:
        """The name of a row this person may see, whatever table it is in."""
        for model, column in _modellen_met_naam():
            name = await self._db.scalar(select(column).where(model.id == row_id))
            if name:
                return str(name)
        if depth:
            return None
        # A placement, a member, a link: named after what it ties together.
        for model in _koppelmodellen():
            row = await self._db.scalar(select(model).where(model.id == row_id))
            if row is None:
                continue
            columns = sa_inspect(model).column_attrs
            parts = []
            for attr in columns:
                value = getattr(row, attr.key)
                if attr.key == "id" or value is None:
                    continue
                if isinstance(value, UUID):
                    parts.append(await self._naam_van(value, depth + 1))
                elif attr.key in _ZEGT_IETS:
                    parts.append(str(value)[:120])
            return ", ".join(p for p in parts if p) or None
        return None


_NAAMVELDEN = ("naam", "title", "titel", "name", "label_nl", "bestandsnaam", "term")
_ZEGT_IETS = {
    "rol",
    "role_id",
    "email",
    "phone_number",
    "content",
    "url",
    "omschrijving",
}


def _modellen() -> list[type]:
    return [
        m.class_
        for m in Base.registry.mappers
        if "id" in m.columns
        and getattr(m.columns["id"].type, "python_type", None) is UUID
    ]


def _naamveld(model: type) -> Any:
    keys = sa_inspect(model).column_attrs.keys()
    return next((getattr(model, n) for n in _NAAMVELDEN if n in keys), None)


def _modellen_met_naam() -> list[tuple[type, Any]]:
    return [(m, c) for m in _modellen() if (c := _naamveld(m)) is not None]


def _koppelmodellen() -> list[type]:
    return [m for m in _modellen() if _naamveld(m) is None]


def _nodig(f: Functie) -> list[str]:
    return [*f.path_params, *sorted(f.verplichte_query), *sorted(f.body_verplicht)]


def _uuid(value: Any, name: str) -> UUID:
    try:
        return UUID(str(value))
    except ValueError:
        raise FunctieError(
            f"{name} moet een id zijn dat je hebt opgezocht, niet '{value}'."
        ) from None


async def _inhoud(response: httpx.Response, path: str, params: dict, f: Functie) -> Any:
    """What the route sent: data, or a file with its text and a link to it."""
    content_type = response.headers.get("content-type", "").split(";")[0]
    disposition = response.headers.get("content-disposition", "")
    if content_type == "application/json" and "attachment" not in disposition:
        return response.json() if response.content else None
    if not response.content:
        return "Gelukt."
    if f.method != "GET":
        return response.text[:MAX_ANTWOORD]
    query = f"?{httpx.QueryParams(params)}" if params else ""
    out: dict[str, Any] = {"downloadlink": f"bm://bestand{path}{query}"}
    if content_type.startswith("text/") or content_type in (
        "application/json",
        "application/xml",
        "message/rfc822",
    ):
        text: str | None = response.text
    elif content_type.startswith("image/"):
        text = None
    else:
        # A download is often sent as a plain stream of bytes: its name tells.
        kind = _soort_bestand(content_type, disposition)
        text = await asyncio.to_thread(extract_text_from_bytes, response.content, kind)
    if text:
        out["inhoud"] = text[: MAX_ANTWOORD - 1000]
        if len(text) > MAX_ANTWOORD - 1000:
            out["let_op"] = "De inhoud is afgekapt; dit is niet alles."
    else:
        out["let_op"] = "De inhoud is hier niet te lezen; geef de link."
    return out


def _soort_bestand(content_type: str, disposition: str) -> str:
    import mimetypes

    name = re.search(r"filename\*?=(?:UTF-8'')?\"?([^\";]+)", disposition)
    guessed = mimetypes.guess_type(name.group(1))[0] if name else None
    return guessed or content_type
