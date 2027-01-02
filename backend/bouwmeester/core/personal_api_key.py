"""Personal API keys: a program reads as the person who made the key.

The key stands for a person, so everything a request finds goes through the
rules of ``core/visibility.py`` like when they are logged in.  What a key may do
is decided here and enforced in ``AuthRequiredMiddleware``, before any route:

- Only ``GET``, and only the paths in ``READABLE``.  A new route is closed to
  keys until someone adds it here.  Left out on purpose: files and exports,
  photos (consent is for colleagues), messages, amounts, rights, admin and the
  list of keys.  About itself a key only tells until when it works.
- Only as long as its person could log in now (``could_log_in_now``).
- The database transaction is read-only (``core.auth._person_from_personal_key``),
  so a route that writes while reading fails instead.
"""

import re
import secrets
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.api_key import hash_api_key
from bouwmeester.core.config import is_dev_mode
from bouwmeester.core.whitelist import is_email_allowed
from bouwmeester.models.person import Person
from bouwmeester.models.personal_api_key import PersonalApiKey

# Not ``bm_``: that one belongs to agents, who may write.
PREFIX = "bmp_"
VALID_FOR = timedelta(days=90)
MAX_KEYS = 10
# Leaving the ministry shows at the login and not here.  So what works without
# logging in only works for who did so lately.
LOGIN_WITHIN = timedelta(days=30)
_TOUCH_EVERY = timedelta(minutes=1)

# Where the middleware leaves the person of a valid key, and which key it was.
PERSON_KEY = "_personal_key_person_id"
KEY_ID_KEY = "_personal_key_id"

READABLE = (
    "auth/me",
    "api-keys/current",
    # Initiatieven, leads and casussen
    "initiatieven",
    "initiatieven/{id}",
    "initiatieven/by-eenheid/{eenheid_id}",
    "initiatieven/{id}/personen",
    "initiatieven/{initiatief_id}/personen/{person_id}/werk",
    "initiatieven/{initiatief_id}/updates",
    "initiatieven/{initiatief_id}/cirkel",
    "initiatieven/{initiatief_id}/rollen",
    "initiatieven/{initiatief_id}/columns",
    "initiatieven/{initiatief_id}/casussoorten",
    "initiatieven/{initiatief_id}/vragen",
    "initiatieven/{initiatief_id}/vragen/{issue_id}/verslag",
    "initiatieven/{initiatief_id}/debatten",
    "initiatieven/{initiatief_id}/abonnementen",
    "initiatieven/{initiatief_id}/onderwerpen",
    "initiatieven/{initiatief_id}/stukken",
    "leads",
    "leads/metrics",
    "leads/timeline",
    "leads/{lead_id}",
    "leads/{lead_id}/activities",
    "leads/{lead_id}/tags",
    "leads/{lead_id}/github-links",
    "leads/{lead_id}/updates",
    "casussen",
    "casussen/backlog",
    "casussen/{casus_id}",
    "casussen/{casus_id}/issues",
    "casussen/{casus_id}/issues/{issue_id}/verslag",
    # Tasks
    "tasks",
    "tasks/my",
    "tasks/inbox",
    "tasks/unassigned",
    "tasks/work-types",
    "tasks/eenheid-overview",
    "tasks/{id}",
    "tasks/{id}/subtasks",
    "tasks/{task_id}/comments",
    "tasks/{task_id}/attachments",
    # Corpus
    "nodes",
    "nodes/{id}",
    "nodes/{id}/neighbors",
    "nodes/{id}/graph",
    "nodes/{id}/tasks",
    "nodes/{id}/stakeholders",
    "nodes/{id}/tags",
    "nodes/{id}/bron-detail",
    "nodes/{id}/parlementair-item",
    "edges",
    "edges/{id}",
    "edge-types",
    "tags",
    "tags/tree",
    "tags/search",
    "tags/{tag_id}",
    "search",
    # Kamerstukken, news and debates
    "parlementair/stukken",
    "parlementair/imports",
    "parlementair/imports/{import_id}",
    "debatten/aankomend",
    "debatten/gevolgd",
    # People and the organisation
    "people",
    "people/search",
    "people/{id}",
    "people/{id}/summary",
    "people/{id}/organisaties",
    "organisatie",
    "organisatie/search",
    "organisatie/tree-children",
    "organisatie/{id}",
    "organisatie/{id}/personen",
    "samenwerkingsverbanden",
    "samenwerkingsverbanden/by-person/{person_id}",
    "samenwerkingsverbanden/{id}",
    "samenwerkingsverbanden/{id}/leden",
)

_UUID = r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"


def only_these_paths(paths: Iterable[str]) -> re.Pattern[str]:
    """A pattern for exactly these routes, to use with ``fullmatch``.

    Every parameter is an id.  Matching only that keeps a later route such as
    ``people/export`` from slipping through as ``people/{id}``.
    """
    routes = "|".join(re.sub(r"\{\w+\}", _UUID, path) for path in paths)
    return re.compile(f"/api/(?:{routes})")


_READABLE = only_these_paths(READABLE)


def may_read(method: str, path: str) -> bool:
    """Whether a personal key opens this request at all."""
    return method == "GET" and _READABLE.fullmatch(path) is not None


def generate_key() -> str:
    return PREFIX + secrets.token_hex(32)


def is_personal_key(token: str) -> bool:
    return token.startswith(PREFIX)


def login_needed_before(person: Person) -> datetime | None:
    """When a key stops unless its person logs in to the app again."""
    seen = person.last_seen_at
    return seen + LOGIN_WITHIN if seen is not None else None


def could_log_in_now(person: Person | None) -> bool:
    """Someone with an account that still works, who used it lately."""
    if person is None or not person.is_active or person.is_agent:
        return False
    until = login_needed_before(person)
    return bool(
        person.oidc_email
        and is_email_allowed(person.oidc_email)
        and until is not None
        and until >= datetime.now(UTC)
    )


async def look_up_key(db: AsyncSession, token: str) -> tuple[UUID, UUID] | None:
    """The ids of a key and its person, or ``None`` if it does not work (any more).

    Notes the use of the key, at most once a minute; the caller commits.
    """
    now = datetime.now(UTC)
    row = (
        await db.execute(
            select(PersonalApiKey.id, Person)
            .join(Person, Person.id == PersonalApiKey.person_id)
            .where(
                PersonalApiKey.key_hash == hash_api_key(token),
                PersonalApiKey.expires_at > now,
            )
        )
    ).one_or_none()
    if row is None:
        return None
    key_id, person = row
    # Local development has no login to look at.
    if is_dev_mode():
        if not person.is_active or person.is_agent:
            return None
    elif not could_log_in_now(person):
        return None
    await db.execute(
        update(PersonalApiKey)
        .where(
            PersonalApiKey.id == key_id,
            or_(
                PersonalApiKey.last_used_at.is_(None),
                PersonalApiKey.last_used_at < now - _TOUCH_EVERY,
            ),
        )
        .values(last_used_at=now)
    )
    return key_id, person.id
