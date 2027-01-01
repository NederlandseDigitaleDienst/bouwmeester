"""The assistant of the app, in a direct message with the Mattermost bot.

Same functions, same rights, same loop (``chat_service``).  What is different
here has to do with who is on the other side:

- Mattermost only tells which account typed something.  The person behind it is
  the one who linked that account, and has to be someone who could log in to the
  app today (``wie_mag``).
- An answer goes to a direct message and nowhere else, also when the question
  was asked in a channel: the others there may see less.
- A change waits for a check mark under its card, by the person who asked.  What
  changes access, publishes, sends or deletes is only possible in the app.
- Mattermost fetches a preview of every address in a message by itself.  A text
  that the model read could use that to send data out, so only addresses of the
  app and of the government stay addresses (``voor_mattermost``).

It runs in the worker, next to the websocket.  On as soon as Mattermost and a
language model for confidential data are set up, until an admin sets
``MATTERMOST_ASSISTENT_ENABLED`` to false.
"""

import asyncio
import logging
import re
import time
from collections import OrderedDict, deque
from collections.abc import Coroutine
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import FastAPI, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified
from starlette.middleware.exceptions import ExceptionMiddleware

from bouwmeester.core.auth import ACTING_PERSON_KEY
from bouwmeester.core.config import get_settings
from bouwmeester.core.database import async_session
from bouwmeester.core.personal_api_key import could_log_in_now
from bouwmeester.core.visibility import view_as
from bouwmeester.core.whitelist import refresh_whitelist_cache
from bouwmeester.models.app_config import AppConfig
from bouwmeester.models.chat_conversation import ChatConversation
from bouwmeester.models.person import Person
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.schema.chat import ChatMessage, PendingAction
from bouwmeester.services.chat_api import ChatApi, bouw_functies
from bouwmeester.services.chat_service import ChatService
from bouwmeester.services.llm import get_llm_service_for
from bouwmeester.services.llm.base import DataSensitivity
from bouwmeester.services.mattermost_service import MattermostService
from bouwmeester.services.mattermost_utils import escape_mattermost_prose

logger = logging.getLogger(__name__)

JA, NEE = "white_check_mark", "x"
# After this long without a message a new question starts a new conversation.
_NIEUW_NA = timedelta(hours=8)
# A card nobody answered. What it was about can have changed since.
_KAART_GELDIG = timedelta(hours=24)
_MAX_VRAGEN, _PER_SECONDEN = 20, 600
_MAX_TEGELIJK = 4
_MAX_BERICHT = 12_000

_NIET_GEKOPPELD = (
    "Ik weet nog niet wie je bent in Bouwmeester. Koppel je account bij"
    " Instellingen in Bouwmeester, dan kan ik je helpen."
)
_EERST_INLOGGEN = (
    "Log eerst (weer) in bij Bouwmeester zelf. Daarna kan ik je hier helpen."
)


# ---------------------------------------------------------------------------
# Text
# ---------------------------------------------------------------------------

_BETROUWBAAR = (
    "overheid.nl",
    "officielebekendmakingen.nl",
    "rijksoverheid.nl",
    "tweedekamer.nl",
    "eerstekamer.nl",
)
_MD_LINK = re.compile(r"!?\[([^\]\n]*)\]\(\s*<?([^\s)>]*)[^)\n]*\)")
_ADRES = re.compile(
    r"(?:[a-z][a-z0-9+.-]*:)?//[^\s)\]>\"'`|]*|www\.[^\s)\]>\"'`|]*", re.I
)
_REST_LINK = re.compile(r"\](\(|:)\s*<?([^\s)>]*)")


def _vertrouwd(url: str) -> bool:
    """An address that may stay one: Mattermost will fetch it by itself."""
    if re.search(r"[\\\x00-\x20]|&#", url):
        return False
    try:
        parts, own = urlsplit(url), urlsplit(get_settings().FRONTEND_URL)
        if parts.username is not None or parts.password is not None:
            return False
        if (parts.scheme, parts.netloc) == (own.scheme, own.netloc):
            return True
        host = parts.hostname or ""
        return (
            parts.scheme == "https"
            and parts.port in (None, 443)
            and any(host == h or host.endswith(f".{h}") for h in _BETROUWBAAR)
        )
    except ValueError:
        return False


def _in_de_app(dest: str) -> str | None:
    """The address in the app of a ``bm://`` link of the assistant."""
    base = get_settings().FRONTEND_URL.rstrip("/")
    if m := re.fullmatch(r"bm://(node|task|lead)/([0-9a-fA-F-]{36})", dest):
        path = {"node": "/nodes/", "task": "/tasks?task=", "lead": "/leads?lead="}
        return base + path[m[1]] + m[2]
    if m := re.fullmatch(r"bm://pagina(/(?!/)[\w\-./?=&%]*)", dest):
        return base + m[1]
    return None


def voor_mattermost(text: str) -> str:
    """An answer as Mattermost may show it, without addresses of strangers."""

    def link(m: re.Match) -> str:
        label, dest = m[1], m[2]
        own = _in_de_app(dest) or (dest if _vertrouwd(dest) else None)
        if own:
            return f"[{label}]({own})"
        return f"{label} ({dest})" if dest.startswith("http") else label

    def adres(m: re.Match) -> str:
        if _vertrouwd(m[0]):
            return m[0]
        return re.sub(r"^(?:[a-z][a-z0-9+.-]*:)?//|^www\.", "", m[0], flags=re.I)

    text = _MD_LINK.sub(link, text)
    # Taking something out can join what stood around it, so until it is still.
    while (cleaned := _ADRES.sub(adres, text)) != text:
        text = cleaned
    text = _REST_LINK.sub(
        lambda m: m[0] if _vertrouwd(m[2]) else m[0].replace("]", "] ", 1), text
    )
    return text.replace("![", "[")


def _stukken(text: str) -> list[str]:
    """A long text as several messages, cut between lines where possible."""
    parts = []
    while len(text) > _MAX_BERICHT:
        cut = text.rfind("\n", 1, _MAX_BERICHT)
        cut = cut if cut > 0 else _MAX_BERICHT
        parts.append(text[:cut])
        text = text[cut:].lstrip("\n")
    return [*parts, text]


def kaarttekst(card: PendingAction) -> str:
    """What a change will do: from the route and its values, as in the app."""
    lines = [f"**{escape_mattermost_prose(card.description)}**"]
    for d in card.details:
        value = voor_mattermost(escape_mattermost_prose(d.waarde))
        # Further lines as a quote, so that a value cannot pose as another field.
        value = value.replace("\n", "\n> ")
        lines.append(f"{escape_mattermost_prose(d.label)}: {value}")
    lines.append("\n:white_check_mark: om dit uit te voeren, :x: om het niet te doen.")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Who
# ---------------------------------------------------------------------------


async def staat_aan(db: AsyncSession) -> bool:
    """On by default, unless an admin turned it off or nothing can answer.

    Read from the database and not from the cached settings: those are empty
    when reading them fails, and that must not count as "nobody turned it off".
    """
    value = await db.scalar(
        select(AppConfig.value).where(AppConfig.key == "MATTERMOST_ASSISTENT_ENABLED")
    )
    if value is not None and value.strip().lower() not in ("true", "1"):
        return False
    return await get_llm_service_for(DataSensitivity.CONFIDENTIAL, db) is not None


async def wie_mag(
    db: AsyncSession, mattermost_user_id: str
) -> tuple[Person | None, str]:
    """The person behind an account, if they could use the app now."""
    mapping = await MattermostUserRepository(db).get_by_mattermost_user_id(
        mattermost_user_id
    )
    if mapping is None:
        return None, _NIET_GEKOPPELD
    person = await db.get(Person, mapping.person_id, populate_existing=True)
    # The worker has a whitelist of its own in memory; read it as it is now.
    await refresh_whitelist_cache(db)
    if not could_log_in_now(person):
        return None, _EERST_INLOGGEN
    return person, ""


_app: FastAPI | None = None
_app_lock = asyncio.Lock()


async def _de_app() -> FastAPI:
    """The routes, for this process. Made at the first question."""
    global _app  # noqa: PLW0603
    async with _app_lock:
        if _app is None:
            from bouwmeester.core.app import create_app

            app = create_app()
            await asyncio.to_thread(bouw_functies, app)
            _app = app
    return _app


def verzoek_van(app: FastAPI, person_id: UUID) -> Request:
    """A request as if *person_id* sent it, for the routes behind ``ChatApi``."""
    errors = ExceptionMiddleware(app.router, handlers=app.exception_handlers)
    return Request(
        {
            "type": "http",
            "app": app,
            "method": "POST",
            "path": "/api/chat",
            "headers": [],
            "query_string": b"",
            "client": ("mattermost", 0),
            "server": ("binnendoor", 80),
            "scheme": "http",
            "root_path": "",
            "session": {},
            "starlette.exception_handlers": (
                errors._exception_handlers,
                errors._status_handlers,
            ),
            "_auth_validated": True,
            ACTING_PERSON_KEY: person_id,
        }
    )


# ---------------------------------------------------------------------------
# Work next to the websocket
# ---------------------------------------------------------------------------

_taken: set[asyncio.Task] = set()
_tegelijk = asyncio.Semaphore(_MAX_TEGELIJK)
_sloten: OrderedDict[str, asyncio.Lock] = OrderedDict()
_vragen: dict[str, deque[float]] = {}


def _slot(mattermost_user_id: str) -> asyncio.Lock:
    """One thing at a time per person, in the order it came in."""
    lock = _sloten.setdefault(mattermost_user_id, asyncio.Lock())
    _sloten.move_to_end(mattermost_user_id)
    for key in list(_sloten):
        if len(_sloten) <= 1000:
            break
        if not _sloten[key].locked():
            del _sloten[key]
    return lock


def _te_veel(mattermost_user_id: str) -> bool:
    now = time.monotonic()
    times = _vragen.setdefault(mattermost_user_id, deque())
    while times and times[0] < now - _PER_SECONDEN:
        times.popleft()
    if len(times) >= _MAX_VRAGEN:
        return True
    times.append(now)
    return False


def op_de_achtergrond(work: Coroutine[Any, Any, None]) -> None:
    """An answer takes long; the websocket has to go on reading."""
    task = asyncio.create_task(work)
    _taken.add(task)
    task.add_done_callback(_taken.discard)


async def beantwoord(
    mattermost_user_id: str,
    message: str,
    *,
    create_at: int,
    channel_id: str | None = None,
    has_files: bool = False,
) -> None:
    """Answer a question in the direct message with who asked it.

    ``create_at`` keeps a direct message from being answered twice; 0 for a
    message in a channel, which the ingest already claims.
    """
    try:
        async with _slot(mattermost_user_id), _tegelijk:
            async with async_session() as db, async_session() as mm_db:
                mm = MattermostService(mm_db)
                try:
                    await _Gesprek(db, mm, mattermost_user_id).vraag(
                        message, create_at, channel_id, has_files
                    )
                finally:
                    await mm.close()
    except Exception:
        logger.exception("De assistent liep vast op een vraag uit Mattermost")


async def kaart_van(
    db: AsyncSession, mattermost_user_id: str, post_id: str
) -> tuple[ChatConversation, str] | None:
    """The open card in this post, only if it is one of this person."""
    mapping = await MattermostUserRepository(db).get_by_mattermost_user_id(
        mattermost_user_id
    )
    if mapping is None:
        return None
    found = await db.scalars(
        select(ChatConversation)
        .where(
            ChatConversation.person_id == mapping.person_id,
            ChatConversation.mattermost_channel_id.is_not(None),
        )
        .order_by(ChatConversation.updated_at.desc())
        .limit(10)
        .execution_options(populate_existing=True)
    )
    for conv in found:
        for action_id, info in (conv.pending_actions or {}).items():
            if info.get("mm_post_id") == post_id:
                return conv, action_id
    return None


async def reageer(mattermost_user_id: str, post_id: str, approved: bool) -> None:
    """A check mark or a cross under a card."""
    try:
        async with _slot(mattermost_user_id), _tegelijk:
            async with async_session() as db, async_session() as mm_db:
                mm = MattermostService(mm_db)
                try:
                    await _Gesprek(db, mm, mattermost_user_id).bevestig(
                        post_id, approved
                    )
                finally:
                    await mm.close()
    except Exception:
        logger.exception("De assistent liep vast op een bevestiging uit Mattermost")


class _Gesprek:
    """One question or confirmation, from the message to the last answer."""

    def __init__(
        self, db: AsyncSession, mm: MattermostService, mattermost_user_id: str
    ) -> None:
        self.db = db
        self.mm = mm
        self.user_id = mattermost_user_id
        self.channel_id = ""

    async def _zeg(self, text: str) -> str | None:
        post_id = None
        for part in _stukken(text):
            post_id = await self.mm.send_channel_message(self.channel_id, part)
        return post_id

    async def _dienst(self, person: Person) -> ChatService | None:
        llm = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, self.db)
        if llm is None:
            return None
        await view_as(self.db, person)
        api = ChatApi(verzoek_van(await _de_app(), person.id), self.db, person.id)
        return ChatService(
            llm,
            self.db,
            person_id=person.id,
            api=api,
            mattermost_channel_id=self.channel_id,
        )

    async def vraag(
        self, message: str, create_at: int, channel_id: str | None, has_files: bool
    ) -> None:
        if not await staat_aan(self.db):
            return
        self.channel_id = channel_id or await self.mm.dm_channel(self.user_id) or ""
        if not self.channel_id:
            return
        if _te_veel(self.user_id):
            await self._zeg("Dat zijn veel vragen achter elkaar. Probeer het straks.")
            return
        person, reason = await wie_mag(self.db, self.user_id)
        if person is None:
            await self._zeg(reason)
            return

        conv = await self.db.scalar(
            select(ChatConversation)
            .where(
                ChatConversation.person_id == person.id,
                ChatConversation.mattermost_channel_id == self.channel_id,
            )
            .order_by(ChatConversation.created_at.desc())
            .limit(1)
        )
        if conv is not None:
            if create_at:
                if create_at <= (conv.mattermost_seen_at or 0):
                    return  # Read again after a lost connection.
                conv.mattermost_seen_at = create_at
            if conv.updated_at < datetime.now(UTC) - _NIEUW_NA:
                conv = None
        fresh = re.fullmatch(r"\W*(nieuw|opnieuw|reset)( gesprek)?\W*", message, re.I)
        text = message.strip()
        if fresh or not text:
            # An empty conversation, so that the next question starts there.
            if fresh:
                service = await self._dienst(person)
                if service is not None:
                    new = await service._create_conversation()
                    new.mattermost_seen_at = create_at or None
                    # The newest one counts, also within one transaction.
                    new.created_at = datetime.now(UTC)
                await self.db.commit()
                await self._zeg("Prima, we beginnen opnieuw. Wat wil je weten?")
            elif has_files:
                await self._zeg(
                    "Bestanden lees ik hier niet. In Bouwmeester zelf kan dat wel."
                )
            return
        await self.db.commit()

        service = await self._dienst(person)
        if service is None:
            await self._zeg("Ik ben nu niet beschikbaar. Probeer het later nog eens.")
            return
        busy = await self._zeg(":hourglass_flowing_sand: Even kijken...")
        conv_id, answer = await service.send_message(
            text,
            str(conv.id) if conv else None,
            context={"mattermost": True},
        )
        if conv is None:
            made = await self.db.get(ChatConversation, UUID(conv_id))
            assert made is not None
            made.mattermost_seen_at = create_at or None
            await self.db.commit()
        await self._maak_af(service, conv_id, answer, busy)
        if has_files:
            await self._zeg("Het bestand bij je bericht heb ik niet gelezen.")

    async def bevestig(self, post_id: str, approved: bool) -> None:
        if not await staat_aan(self.db):
            return
        found = await kaart_van(self.db, self.user_id, post_id)
        if found is None:
            return
        conv, action_id = found
        self.channel_id = conv.mattermost_channel_id or ""
        person, reason = await wie_mag(self.db, self.user_id)
        if person is None:
            await self._zeg(reason)
            return
        posted = conv.pending_actions[action_id].get("mm_posted_at", 0)
        if posted < time.time() - _KAART_GELDIG.total_seconds():
            conv.pending_actions.pop(action_id)
            flag_modified(conv, "pending_actions")
            await self.db.commit()
            await self._zeg("Dit kaartje is verlopen. Stel je vraag opnieuw.")
            return
        service = await self._dienst(person)
        if service is None:
            await self._zeg("Ik ben nu niet beschikbaar. Probeer het later nog eens.")
            return
        conv_id = str(conv.id)
        answer = await service.confirm_action(conv_id, action_id, approved)
        await self._maak_af(service, conv_id, answer, None)

    async def _maak_af(
        self, service: ChatService, conv_id: str, answer: ChatMessage, busy: str | None
    ) -> None:
        """Go on until there is an answer, and show what happens on the way."""
        while True:
            for action in answer.actions:
                sign = ":white_check_mark:" if action.gelukt else ":warning:"
                line = f"{sign} {escape_mattermost_prose(action.description)}"
                if not action.gelukt:
                    line += f"\n{escape_mattermost_prose(action.result_summary)}"
                await self._zeg(voor_mattermost(line))
            if not answer.verder:
                break
            step = f":hourglass_flowing_sand: {escape_mattermost_prose(answer.stap)}"
            if busy:
                await self.mm.update_post(busy, step)
            else:
                busy = await self._zeg(step)
            answer = await service.continue_conversation(conv_id)

        if answer.content:
            first, *rest = _stukken(voor_mattermost(answer.content))
            if not (busy and await self.mm.update_post(busy, first)):
                await self._zeg(first)
            for part in rest:
                await self._zeg(part)
        await self._leg_voor(conv_id, answer.pending_actions)

    async def _leg_voor(self, conv_id: str, cards: list[PendingAction]) -> None:
        if not cards:
            return
        conv = await self.db.get(ChatConversation, UUID(conv_id))
        assert conv is not None
        for card in cards:
            post_id = await self._zeg(kaarttekst(card))
            if post_id is None:
                continue
            conv.pending_actions[card.action_id].update(
                mm_post_id=post_id, mm_posted_at=time.time()
            )
            flag_modified(conv, "pending_actions")
            await self.db.commit()
            for emoji in (JA, NEE):
                await self.mm.add_reaction(post_id, emoji)
