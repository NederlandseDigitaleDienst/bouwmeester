"""Updates for leads, out of the messages in a stand-up channel.

A team links a channel to its initiatief and says: follow this as a stand-up.
Whoever writes a message there gets one direct message with what it says about
the leads of that initiatief, and records it with one reaction.

- Nothing is posted in the channel, however many leads a message is about.
- Only the writer is asked, and only the writer can answer. They have to be able
  to use Bouwmeester now and to see the initiatief; at the answer that is
  checked again, per lead.
- The text goes to a provider that may have confidential data (VLAM) or nowhere.
  Without one the message waits, see ``retry_llm_unavailable``.
- A stand-up that is edited is read again. What is still open in the direct
  message follows the new text; what was answered stays answered.
- Some stand-up bots post the answers themselves. Then the writer is the one
  person the heading of the message names. Without such a name it stays unread.
"""

from __future__ import annotations

import logging
import re
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from bouwmeester.core.initiatief_context import build_initiatief_context
from bouwmeester.core.visibility import seen_by
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.mattermost_channel_link import MattermostChannelLink
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.person import Person
from bouwmeester.models.standup_voorstel import StandupVoorstel
from bouwmeester.services.llm.base import StandupUpdate
from bouwmeester.services.mattermost_utils import escape_mattermost_prose

logger = logging.getLogger(__name__)

_AMSTERDAM = ZoneInfo("Europe/Amsterdam")

ALLES, NIETS = "white_check_mark", "x"
NUMMERS = ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine")
REACTIES = frozenset((ALLES, NIETS, *NUMMERS))
# After this a lead has moved on and the message is no longer news.
GELDIG = timedelta(days=7)
# How often someone hears that they have to link their account or log in.
HINT_NA = timedelta(days=90)

# What ``MattermostPostLink.skipped_reason`` says about a stand-up message.
VOORGELEGD = "standup_voorstel"
NIETS_GEVONDEN = "no_lead"
GEEN_SCHRIJVER = "standup_no_writer"
NIET_GEKOPPELD = "standup_not_linked"
NIET_INGELOGD = "standup_no_login"
GEEN_TOEGANG = "standup_no_access"
NIET_VERSTUURD = "standup_not_sent"

_MENTION = re.compile(r"(?<![\w@])@([a-z0-9][a-z0-9._-]*)", re.I)
_GROEPEN = {"all", "channel", "here"}


def is_van_een_bot(post: dict) -> bool:
    """Mattermost marks what a bot account or a webhook posts."""
    props = post.get("props") or {}
    return any(
        str(props.get(k)).lower() == "true" for k in ("from_bot", "from_webhook")
    )


def _bijlagen(post: dict) -> list[dict]:
    found = (post.get("props") or {}).get("attachments")
    return [a for a in found if isinstance(a, dict)] if isinstance(found, list) else []


def volledige_tekst(post: dict) -> str:
    """The text with its attachments: many bots put the answers there."""
    parts = [post.get("message")]
    for a in _bijlagen(post):
        parts += [a.get(k) for k in ("pretext", "author_name", "title", "text")]
        for f in a.get("fields") or []:
            if isinstance(f, dict):
                parts.append(f"{f.get('title') or ''}: {f.get('value') or ''}")
    return "\n".join(p.strip() for p in parts if isinstance(p, str) and p.strip())


def namen_in_de_kop(post: dict) -> set[str]:
    """Usernames in the heading of a message that a bot posted for someone.

    Only the heading: further down a name is a colleague who is talked about.
    """
    heading = (post.get("message") or "").strip().split("\n", 1)[0]
    for a in _bijlagen(post):
        for key in ("pretext", "author_name", "title"):
            if isinstance(a.get(key), str):
                heading += "\n" + a[key]
    names = {n.rstrip("._-").lower() for n in _MENTION.findall(heading)}
    return names - _GROEPEN


def _veilig(text: str) -> str:
    """Text of others: no addresses Mattermost fetches, no markup or mention."""
    from bouwmeester.services.mattermost_assistent import voor_mattermost

    return voor_mattermost(escape_mattermost_prose(" ".join(text.split())))


def _lead_link(regel: dict) -> str:
    from bouwmeester.services.mattermost_assistent import voor_mattermost
    from bouwmeester.services.mattermost_utils import escape_mattermost_md

    # Brackets would end the link early, so they go.
    title = re.sub(r"[\[\]]", "", " ".join(regel["titel"].split()))
    title = voor_mattermost(escape_mattermost_md(title))
    return voor_mattermost(f"[{title}](bm://lead/{regel['lead_id']})")


def _actie(action: str | None, day: str | None) -> str:
    text = _veilig(action or "")
    return f"{text} (voor {date.fromisoformat(day):%d-%m-%Y})" if day else text


def kaarttekst(intro: str, regels: list[dict]) -> str:
    """The direct message as it should be now."""
    open_ = [r for r in regels if not r.get("uitkomst")]
    parts = [intro]
    for number, r in enumerate(regels, 1):
        lines = [f"**{number}.** {_lead_link(r)}", f"> {_veilig(r['tekst'])}"]
        if r.get("uitkomst"):
            lines.append(r["uitkomst"])
        elif r.get("next_action"):
            new = _actie(r["next_action"], r.get("next_action_date"))
            lines.append(f"Volgende actie wordt: {new}")
            old, old_day = r["was"]
            if old:
                lines.append(f"_Dat vervangt:_ {_actie(old, old_day)}")
        parts.append("\n".join(lines))
    if open_:
        if len(regels) == 1:
            how = ":white_check_mark: om dit bij de lead vast te leggen"
        else:
            how = (
                ":white_check_mark: om alles vast te leggen, of een cijfer voor"
                " alleen die lead"
            )
        parts.append(f"_Reageer met_ {how}, :x: om het niet te doen.")
    return "\n\n".join(parts)


def _intro(channel: str, initiatief: str) -> str:
    return (
        f"Uit je stand-up in **{_veilig(channel)}** haal ik dit voor de leads van"
        f" **{_veilig(initiatief)}**."
    )


class StandupService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # -- From a message to a proposal ----------------------------------------

    async def leg_voor(
        self, post: dict, link: MattermostChannelLink, candidates: Any
    ) -> str:
        """Ask the writer what to record. Returns what came of it.

        ``candidates(initiatief_id, text)`` gives the leads to choose from.
        """
        from bouwmeester.services.llm import DataSensitivity
        from bouwmeester.services.llm.factory import get_llm_service_for
        from bouwmeester.services.mattermost_service import MattermostService

        # Joins, renames and other notices of Mattermost itself.
        if str(post.get("type") or "").startswith("system_"):
            return NIETS_GEVONDEN
        text = volledige_tekst(post)
        if not text:
            return NIETS_GEVONDEN

        account = await self._schrijver(post)
        if account is None:
            return GEEN_SCHRIJVER
        mm = MattermostService(self.session)
        try:
            person, reason = await self._wie(account, link)
            if person is None:
                # A record of a relayed message has the account of the bot, so
                # it cannot tell whether this person was told before.
                if not is_van_een_bot(post):
                    await self._hint(mm, account, reason, link)
                return reason
            initiatief = await self.session.get(Initiatief, link.scope_id)
            if initiatief is None:
                return "stale_initiatief"
            rows = await candidates(link.scope_id, text)
            earlier = await self._eerder(post["id"], person)
            if not rows and not earlier:
                return NIETS_GEVONDEN

            llm = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, self.session)
            if llm is None:
                return "llm_not_configured"
            created = post.get("create_at")
            sent = (
                datetime.fromtimestamp(created / 1000, _AMSTERDAM)
                if isinstance(created, int) and created > 0
                else datetime.now(_AMSTERDAM)
            )
            updates = await llm.extract_standup_updates(
                message=text,
                initiatief_naam=initiatief.naam,
                leads=[{"titel": r.title, "organisatie": r.organization} for r in rows],
                message_date=sent.date(),
            )
            if updates is None:
                return "llm_unavailable"
            answered = {
                r["lead_id"] for v in earlier for r in v.regels if r.get("uitkomst")
            }
            regels = [
                r
                for r in await self._regels(updates, [r.id for r in rows])
                if r["lead_id"] not in answered
            ]
            intro = _intro(link.channel_display_name, initiatief.naam)
            open_ = next(
                (v for v in earlier if any(not r.get("uitkomst") for r in v.regels)),
                None,
            )
            if open_ is not None:
                return await self._herzie(mm, open_, intro, regels)
            if not regels:
                return VOORGELEGD if earlier else NIETS_GEVONDEN
            return await self._verstuur(mm, person, account, post, link, intro, regels)
        finally:
            await mm.close()

    async def _eerder(self, post_id: str, person: Person) -> list[StandupVoorstel]:
        """What was proposed from this message before it was edited."""
        found = await self.session.scalars(
            select(StandupVoorstel)
            .where(
                StandupVoorstel.source_post_id == post_id,
                StandupVoorstel.person_id == person.id,
                StandupVoorstel.created_at > datetime.now(UTC) - GELDIG,
            )
            .with_for_update()
        )
        return list(found)

    async def _herzie(
        self, mm, voorstel: StandupVoorstel, intro: str, regels: list[dict]
    ) -> str:
        """Bring the open message in line with the edited stand-up.

        In the same message: a correction is no reason to notify someone again.
        """
        before = len(voorstel.regels)
        kept = [r for r in voorstel.regels if r.get("uitkomst")]
        voorstel.regels = [*kept, *regels][: len(NUMMERS)]
        await self.session.flush()
        if not voorstel.regels:
            await self.session.delete(voorstel)
            await mm.update_post(
                voorstel.mm_post_id,
                "Je hebt je stand-up gewijzigd. Er staat nu niets meer in voor een"
                " lead die ik ken.",
            )
            return NIETS_GEVONDEN
        await mm.update_post(
            voorstel.mm_post_id,
            kaarttekst(f"{intro} _Bijgewerkt na je wijziging._", voorstel.regels),
        )
        # Numbers that are there already stay; one too many does nothing.
        have = before if before > 1 else 0
        want = len(voorstel.regels) if len(voorstel.regels) > 1 else 0
        for emoji in NUMMERS[have:want]:
            await mm.add_reaction(voorstel.mm_post_id, emoji)
        return VOORGELEGD

    async def _schrijver(self, post: dict) -> str | None:
        """The Mattermost account of who wrote this, or ``None``."""
        if not is_van_een_bot(post):
            return post.get("user_id") or None
        names = namen_in_de_kop(post)
        if len(names) != 1:
            return None
        accounts = (
            await self.session.scalars(
                select(MattermostUser.mattermost_user_id).where(
                    func.lower(MattermostUser.mattermost_username) == names.pop()
                )
            )
        ).all()
        return accounts[0] if len(accounts) == 1 else None

    async def _wie(
        self, account: str, link: MattermostChannelLink
    ) -> tuple[Person | None, str]:
        from bouwmeester.repositories.mattermost_user import MattermostUserRepository
        from bouwmeester.services.mattermost_assistent import wie_mag

        person, _ = await wie_mag(self.session, account)
        if person is None:
            known = await MattermostUserRepository(
                self.session
            ).get_by_mattermost_user_id(account)
            return None, NIET_INGELOGD if known else NIET_GEKOPPELD
        ctx = await build_initiatief_context(self.session, person)
        if not ctx.is_admin and link.scope_id not in ctx.visible_initiatief_ids:
            return None, GEEN_TOEGANG
        return person, ""

    async def _hint(
        self, mm, account: str, reason: str, link: MattermostChannelLink
    ) -> None:
        """Say once why nothing comes, or it looks as if the bot is broken."""
        if reason == NIET_GEKOPPELD:
            what = (
                "Ik weet alleen nog niet wie je bent. Koppel je account bij"
                " Instellingen in Bouwmeester, dan doe ik dat ook voor jou."
            )
        elif reason == NIET_INGELOGD:
            what = "Log daarvoor eerst (weer) in bij Bouwmeester zelf."
        else:
            return
        before = await self.session.scalar(
            select(MattermostPostLink.id)
            .where(
                MattermostPostLink.mm_user_id == account,
                MattermostPostLink.skipped_reason == reason,
                MattermostPostLink.created_at > datetime.now(UTC) - HINT_NA,
            )
            .limit(1)
        )
        if before is not None:
            return
        channel = await mm.dm_channel(account)
        if channel:
            await mm.send_channel_message(
                channel,
                f"Ik volg de stand-ups in **{_veilig(link.channel_display_name)}** en"
                " stel de schrijver updates voor leads voor. "
                f"{what} Dit bericht stuur ik niet elke keer.",
            )

    async def _regels(
        self, updates: list[StandupUpdate], lead_ids: list[UUID]
    ) -> list[dict]:
        from bouwmeester.services.mattermost_ingest_service import current_next_action

        regels: dict[str, dict] = {}
        for u in updates:
            # The model answers with a number from the list, nothing else counts.
            if not 1 <= u.lead <= len(lead_ids):
                continue
            lead = await self.session.get(Lead, lead_ids[u.lead - 1])
            if lead is None:
                continue
            key = str(lead.id)
            if key in regels:
                regels[key]["tekst"] += f" {u.tekst}"
                continue
            if len(regels) == len(NUMMERS):
                break
            was = current_next_action(lead)
            action = u.next_action
            day = u.next_action_date.isoformat() if u.next_action_date else None
            if [action, day] == was:
                action = None
            regels[key] = {
                "lead_id": key,
                "titel": lead.title,
                "tekst": u.tekst,
                "next_action": action,
                "next_action_date": day if action else None,
                "was": was,
            }
        return list(regels.values())

    async def _verstuur(
        self,
        mm,
        person: Person,
        account: str,
        post: dict,
        link: MattermostChannelLink,
        intro: str,
        regels: list[dict],
    ) -> str:
        channel = await mm.dm_channel(account)
        post_id = channel and await mm.send_channel_message(
            channel, kaarttekst(intro, regels)
        )
        if not post_id:
            return NIET_VERSTUURD
        await self.session.execute(
            delete(StandupVoorstel).where(
                StandupVoorstel.created_at < datetime.now(UTC) - GELDIG
            )
        )
        self.session.add(
            StandupVoorstel(
                person_id=person.id,
                mm_post_id=post_id,
                source_post_id=post["id"],
                source_channel_id=link.channel_id,
                regels=regels,
            )
        )
        await self.session.flush()
        numbers = NUMMERS[: len(regels)] if len(regels) > 1 else ()
        for emoji in (ALLES, *numbers, NIETS):
            await mm.add_reaction(post_id, emoji)
        return VOORGELEGD

    # -- From a reaction to the lead -----------------------------------------

    async def reageer(self, post_id: str, emoji: str, account: str) -> bool:
        """Handle a reaction. False when it is not under a proposal.

        Commits before it changes the direct message, so that the message
        never says something is recorded that is not.
        """
        if emoji not in REACTIES:
            return False
        voorstel = await self.session.scalar(
            select(StandupVoorstel)
            .where(StandupVoorstel.mm_post_id == post_id)
            .with_for_update()
        )
        if voorstel is None:
            return False

        from bouwmeester.services.mattermost_assistent import wie_mag
        from bouwmeester.services.mattermost_service import MattermostService

        mm = MattermostService(self.session)
        try:
            person, reason = await wie_mag(self.session, account)
            if person is None or person.id != voorstel.person_id:
                if reason and (channel := await mm.dm_channel(account)):
                    await mm.send_channel_message(channel, reason)
                return True
            if voorstel.created_at < datetime.now(UTC) - GELDIG:
                await self.session.delete(voorstel)
                await self.session.commit()
                await mm.update_post(
                    post_id, "Dit voorstel is verlopen. Er is niets vastgelegd."
                )
                return True

            regels = voorstel.regels
            chosen = range(len(regels))
            if emoji in NUMMERS:
                chosen = [i for i in chosen if i == NUMMERS.index(emoji)]
            chosen = [i for i in chosen if not regels[i].get("uitkomst")]
            if not chosen:
                return True
            for i in chosen:
                regels[i]["uitkomst"] = (
                    "_Niet vastgelegd._"
                    if emoji == NIETS
                    else await self._leg_vast(voorstel, regels[i], person)
                )
            text = kaarttekst("Uit je stand-up:", regels)
            # Kept when all is answered: an edit must not ask it again.
            flag_modified(voorstel, "regels")
            await self.session.commit()
            await mm.update_post(post_id, text)
            return True
        finally:
            await mm.close()

    async def _leg_vast(
        self, voorstel: StandupVoorstel, regel: dict, person: Person
    ) -> str:
        from bouwmeester.services.mattermost_slash_service import (
            MattermostSlashService,
        )

        lead_id = UUID(regel["lead_id"])
        lead = None
        # Since the proposal the lead or the rights can have changed.
        if await seen_by(self.session, person.id, [(Lead, lead_id)]):
            lead = await self.session.get(Lead, lead_id)
        if lead is None:
            return (
                ":warning: Niet vastgelegd: deze lead is weg, of je hebt er geen"
                " toegang meer toe."
            )
        self.session.add(
            LeadActivity(
                lead_id=lead.id,
                author_id=person.id,
                content=regel["tekst"],
                activity_type="note",
                metadata_={
                    "source": "mattermost",
                    "mm_post_id": voorstel.source_post_id,
                    "mm_channel_id": voorstel.source_channel_id,
                    "standup": True,
                },
            )
        )
        await self.session.flush()
        outcome = ""
        if regel.get("next_action"):
            outcome = await MattermostSlashService(self.session)._set_next_action(
                lead, regel, person.id
            )
        return f":white_check_mark: Vastgelegd{outcome.rstrip('.')}."
