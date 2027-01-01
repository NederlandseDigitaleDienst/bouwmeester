"""A channel, a few colleagues and a Mattermost that only exists in memory.

Everything between the message and the answer is the real code; only Mattermost
itself is not there, and the database is whatever session it gets.
"""

from __future__ import annotations

import json
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from unittest.mock import patch

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.app import create_app
from bouwmeester.core.database import VIEWER_KEY, get_db
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_attachment import LeadAttachment
from bouwmeester.models.lead_column import LeadColumn
from bouwmeester.models.mattermost_channel_link import MattermostChannelLink
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.person import Person
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.services import mattermost_assistent as assistent
from bouwmeester.services.mattermost_ingest_service import MattermostIngestService

from .gesprekken import Gesprek, Zeg, bestand

BOT = "bot".ljust(26, "0")
_MODULES = (
    "mattermost_assistent",
    "mattermost_websocket_service",
    "mattermost_ingest_service",
)


def nieuw_id() -> str:
    return uuid.uuid4().hex[:26]


class NepMattermost:
    """Posts, reactions and files, as Mattermost would show them now."""

    def __init__(self) -> None:
        self.posts: dict[str, dict] = {}
        self.files: dict[str, tuple[dict, bytes]] = {}
        self.names: dict[str, str] = {}
        self.reactions: set[tuple[str, str]] = set()
        self.log: list[str] = []
        # Everyone in the channel; None is "could not be fetched".
        self.members: set[str] | None = None
        self._clock = int(datetime.now(UTC).timestamp() * 1000)

    def __call__(self, _session=None) -> NepMattermost:
        return self

    def put(self, user: str, channel: str, text: str, root: str | None = None, **more):
        self._clock += 1000
        post = {
            "id": nieuw_id(),
            "user_id": user,
            "channel_id": channel,
            "message": text,
            "root_id": root or "",
            "create_at": self._clock,
            **more,
        }
        self.posts[post["id"]] = post
        return post

    def said(self, channel: str) -> list[str]:
        return [
            p["message"]
            for p in self.posts.values()
            if p["user_id"] == BOT and p["channel_id"] == channel
        ]

    async def is_enabled(self):
        return True

    async def dm_channel(self, user_id):
        return f"dm-{user_id}"[:26]

    async def send_channel_message(self, channel_id, text, props=None, root_id=None):
        self.log.append("post")
        return self.put(BOT, channel_id, text, root_id)["id"]

    async def reply_to_post(self, channel_id, root_id, message, *, props=None):
        return {
            "id": await self.send_channel_message(channel_id, message, None, root_id)
        }

    async def update_post(self, post_id, message, props=None):
        self.log.append("update")
        self.posts[post_id]["message"] = message
        return True

    async def add_reaction(self, post_id, emoji_name):
        self.log.append(f"+{emoji_name}")
        self.reactions.add((post_id, emoji_name))
        return True

    async def remove_reaction(self, post_id, emoji_name):
        self.log.append(f"-{emoji_name}")
        self.reactions.discard((post_id, emoji_name))
        return True

    async def typing(self, channel_id, root_id=None):
        self.log.append("typing")

    async def channel_member_ids(self, _channel_id):
        return None if self.members is None else set(self.members)

    async def get_post(self, post_id):
        return self.posts.get(post_id)

    async def get_post_thread(self, post_id):
        return [
            p for p in self.posts.values() if post_id in (p["id"], p.get("root_id"))
        ]

    async def get_username(self, user_id):
        return self.names.get(user_id, "onbekend")

    async def get_file_info(self, file_id):
        return self.files[file_id][0]

    async def download_file(self, file_id, *, max_bytes):
        return self.files[file_id][1]

    async def close(self):
        pass


@dataclass
class Collega:
    person: Person
    account: str


class Wereld:
    """One channel for leads, with Robin and Noor in it."""

    def __init__(self, db: AsyncSession, mm: NepMattermost, work: list) -> None:
        self.db = db
        self.mm = mm
        self._work = work
        self.channel = nieuw_id()
        self.collegas: dict[str, Collega] = {}

    async def bouw(self) -> None:
        self.initiatief = Initiatief(naam="Regels als code")
        self.db.add(self.initiatief)
        await self.db.flush()
        known = await self.db.scalar(
            select(LeadColumn.id).where(LeadColumn.initiatief_id == self.initiatief.id)
        )
        if known is None:
            for i, (slug, name) in enumerate(
                (("inbox", "Inbox"), ("verkennen", "Verkennen"))
            ):
                self.db.add(
                    LeadColumn(
                        initiatief_id=self.initiatief.id,
                        slug=slug,
                        name=name,
                        sort_order=i,
                    )
                )
        self.link = MattermostChannelLink(
            channel_id=self.channel,
            channel_name="leads",
            channel_display_name="Leads",
            scope_type="initiatief",
            scope_id=self.initiatief.id,
            auto_note_enabled=True,
            suggest_leads_enabled=True,
        )
        self.db.add(self.link)
        for name in ("Robin Voorbeeldsma", "Noor Testers"):
            await self.collega(name, "contributor")
        await self.db.commit()

    async def collega(self, naam: str, rol: str | None = None) -> Collega:
        person = Person(
            naam=naam,
            oidc_email=f"{uuid.uuid4().hex}@example.nl",
            last_seen_at=datetime.now(UTC),
        )
        self.db.add(person)
        await self.db.flush()
        account, short = nieuw_id(), naam.split()[0].lower()
        self.db.add(
            MattermostUser(
                person_id=person.id,
                mattermost_user_id=account,
                mattermost_username=short,
            )
        )
        if rol:
            self.db.add(
                ResourcePermission(
                    resource_type="initiatief",
                    resource_id=self.initiatief.id,
                    person_id=person.id,
                    rol=rol,
                )
            )
        await self.db.commit()
        self.mm.names[account] = short
        self.collegas[short] = Collega(person, account)
        return self.collegas[short]

    async def zeg(self, zeg: Zeg, root: str | None = None) -> dict:
        more = {}
        if zeg.bestand:
            kind, content = bestand(zeg.bestand)
            info = {"id": nieuw_id(), "name": zeg.bestand, "mime_type": kind}
            self.mm.files[info["id"]] = (info | {"size": len(content)}, content)
            more = {"file_ids": [info["id"]], "metadata": {"files": [info]}}
        post = self.mm.put(
            self.collegas[zeg.wie].account, self.channel, zeg.tekst, root, **more
        )
        await MattermostIngestService(
            self.db, bot_user_id=BOT, bot_username="bouwmeester"
        ).ingest_post(post, channel_type="P")
        await self.db.commit()
        await self.werk()
        return post

    async def werk(self) -> None:
        while self._work:
            await self._work.pop(0)

    async def leads(self) -> list[Lead]:
        return list(
            await self.db.scalars(
                select(Lead)
                .where(Lead.initiatief_id == self.initiatief.id)
                .order_by(Lead.created_at)
                .execution_options(populate_existing=True)
            )
        )

    async def speel(self, gesprek: Gesprek, voor_elk=None) -> list[str]:
        """Play a conversation. Returns what was not as it should be."""
        if gesprek.bestaand:
            self.db.add(Lead(initiatief_id=self.initiatief.id, **gesprek.bestaand))
            await self.db.commit()
        wrong: list[str] = []
        root = None
        for zeg in gesprek.berichten:
            if voor_elk:
                voor_elk(zeg)
            before = len(self.mm.said(self.channel))
            post = await self.zeg(zeg, root)
            root = root or post["id"]
            spoke = len(self.mm.said(self.channel)) > before
            if spoke and zeg.stil:
                wrong.append(f"zei iets na: {zeg.tekst!r}")
        return wrong + await self._beoordeel(gesprek)

    async def _beoordeel(self, g: Gesprek) -> list[str]:
        wrong = []
        leads = await self.leads()
        if len(leads) != g.leads:
            wrong.append(f"{len(leads)} leads en niet {g.leads}")
        said = "\n".join(self.mm.said(self.channel))
        if leads:
            lead = leads[-1]
            fields = (lead.title, lead.organization, lead.description, lead.next_action)
            text = "\n".join(filter(None, fields)).casefold()
            wrong += [
                f"mist op de lead: {w}"
                for w in g.op_de_lead
                if w.casefold() not in text
            ]
            wrong += [
                f"staat op de lead: {w}"
                for w in g.niet_op_de_lead
                if w.casefold() in text
            ]
            # Making a lead leaves a note of its own.
            notes = await self._aantal(
                LeadActivity,
                LeadActivity.lead_id == lead.id,
                LeadActivity.activity_type == "note",
                LeadActivity.content != "Lead aangemaakt",
            )
            if g.notities is not None and notes != g.notities:
                wrong.append(f"{notes} notities en niet {g.notities}")
            files = await self._aantal(
                LeadAttachment, LeadAttachment.lead_id == lead.id
            )
            if files != g.bestanden:
                wrong.append(f"{files} bestanden en niet {g.bestanden}")
        wrong += [
            f"antwoord noemt niet: {w}"
            for w in g.antwoord_noemt
            if w.casefold() not in said.casefold()
        ]
        wrong += [
            f"antwoord zegt: {w}"
            for w in g.antwoord_niet
            if w.casefold() in said.casefold()
        ]
        private = any(c.startswith("dm-") for c in self._kanalen_van_de_bot())
        if private != g.prive:
            wrong.append("wel" if private else "geen privébericht")
        return wrong

    def _kanalen_van_de_bot(self) -> set[str]:
        return {p["channel_id"] for p in self.mm.posts.values() if p["user_id"] == BOT}

    async def _aantal(self, model, *where) -> int:
        rows = await self.db.scalars(select(model.id).where(*where))
        return len(rows.all())


@contextmanager
def nep_mattermost(db: AsyncSession, llm):
    """The worker on session *db*, with *llm* as its model."""
    mm, work = NepMattermost(), []

    class Session:
        async def __aenter__(self):
            return db

        async def __aexit__(self, *_):
            db.info.pop(VIEWER_KEY, None)

    async def _db():
        viewer = db.info.pop(VIEWER_KEY, None)
        from bouwmeester.core.database import request_session

        request_session(db)
        try:
            yield db
            await db.commit()
        finally:
            db.info.pop(VIEWER_KEY, None)
            if viewer is not None:
                db.info[VIEWER_KEY] = viewer

    async def _llm(*_args, **_kwargs):
        return llm

    app = create_app()
    app.dependency_overrides[get_db] = _db
    services = "bouwmeester.services"
    patches = [
        *(patch(f"{services}.{m}.async_session", Session) for m in _MODULES),
        patch.object(assistent, "MattermostService", mm),
        patch(f"{services}.mattermost_service.MattermostService", mm),
        patch.object(assistent, "get_llm_service_for", _llm),
        patch(f"{services}.llm.factory.get_llm_service_for", _llm),
        patch(f"{services}.llm.get_llm_service_for", _llm),
        patch.object(assistent, "_app", app),
        patch.object(assistent, "_vragen", {}),
        patch.object(assistent, "_gelezen", type(assistent._gelezen)()),
        patch.object(assistent, "op_de_achtergrond", work.append),
    ]
    for p in patches:
        p.start()
    try:
        yield mm, work
    finally:
        for p in patches:
            p.stop()
        for left in work:
            left.close()


def als_json(value) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)
