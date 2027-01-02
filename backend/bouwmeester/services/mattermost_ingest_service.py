"""Verwerking van Mattermost-posts in gekoppelde kanalen.

Per binnenkomend ``posted``-event:
- skip bot-eigen berichten en niet-gekoppelde kanalen
- match auteur via bestaande ``mattermost_user``-link
- voor lead-scope met ``auto_note_enabled``: maak ``LeadActivity`` (note),
  haal doc-links op naar ``LeadAttachment(soort=link)`` en download
  native Mattermost file-uploads naar ``LeadAttachment(soort=file)``
- voor initiatief-scope met ``suggest_leads_enabled``: nog niet — komt in
  PR3 (hier alleen ``mattermost_post_link``-record)
- altijd: schrijf ``mattermost_post_link`` zodat de post niet opnieuw
  wordt verwerkt

Een expliciete ``@bouwmeester``-vermelding is een menselijk signaal en krijgt
aparte behandeling: de ruis-classificatie wordt overgeslagen (iemand zegt al
dat dit relevant is) en de bot bevestigt kort in de thread wat hij ermee
heeft gedaan. In een ongekoppeld kanaal legt hij uit dat hij niet meeleest —
anders is "niets zien gebeuren" niet te onderscheiden van "de bot is stuk".
"""

from __future__ import annotations

import logging
import re
import time
from collections import OrderedDict
from datetime import date, datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError, PendingRollbackError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.database import async_session
from bouwmeester.core.storage import (
    ALLOWED_CONTENT_TYPES,
    MAX_UPLOAD_SIZE,
    store_upload,
    verify_content_type,
)
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_attachment import LeadAttachment
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_CASUS,
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
    MattermostChannelLink,
)
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.models.suggested_lead import (
    STATUS_PENDING,
    SuggestedLead,
)
from bouwmeester.repositories.mattermost_channel_link import (
    MattermostChannelLinkRepository,
)
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.services.lead_onderzoek import LeadOnderzoek
from bouwmeester.services.mattermost_bestanden import GelezenBestanden, read_files
from bouwmeester.services.mattermost_doc_link_extractor import (
    derive_attachment_label,
    extract_doc_links,
)
from bouwmeester.services.mattermost_mention_renderer import (
    render_mattermost_message_to_markdown,
)
from bouwmeester.services.mattermost_utils import escape_mattermost_prose
from bouwmeester.services.mention_helper import sync_and_notify_mentions
from bouwmeester.services.standup_service import (
    NIETS_GEVONDEN,
    VOORGELEGD,
    StandupService,
)
from bouwmeester.utils.dutch_time import AMSTERDAM

if TYPE_CHECKING:
    from bouwmeester.services.mattermost_assistent import Plek

logger = logging.getLogger(__name__)


# Hoe lang we in een ongekoppeld kanaal zwijgen na een uitleg-reply. Zonder
# deze rem zou elke "@bouwmeester?" in een druk kanaal een nieuwe bot-post
# opleveren. Eén uitleg per kanaal per uur is genoeg om het misverstand weg
# te nemen zonder het kanaal vol te zetten.
_UNLINKED_HINT_COOLDOWN_SECONDS = 3600
# Kortere cooldown na een mislukte poging: snel genoeg om een tijdelijke
# storing te overleven, lang genoeg om niet te hameren op een kanaal waar
# de bot structureel niet mag posten.
_UNLINKED_HINT_RETRY_SECONDS = 300
_UNLINKED_HINT_CACHE_CAP = 256

# channel_id -> monotonic timestamp van de laatste uitleg-reply. In-process:
# de worker is een singleton (zie WorkerLock), en na een herstart één extra
# uitleg posten is onschuldig. Een DB-tabel hiervoor zou zwaarder zijn dan
# het probleem.
_unlinked_hint_sent_at: OrderedDict[str, float] = OrderedDict()


def _zonder_adressen(text: str) -> str:
    """Tekst van anderen: Mattermost haalt adressen erin uit zichzelf op."""
    from bouwmeester.services.mattermost_assistent import voor_mattermost

    return voor_mattermost(text)


def _kanaaltekst(text: str) -> str:
    """Hetzelfde, en zonder opmaak of @-vermelding die het kanaal oproept."""
    return _zonder_adressen(escape_mattermost_prose(text))


#: Uitkomsten waarbij wie de bot aanspreekt het zelf mag beslissen.
_OFFER_ANYWAY = ("no_lead", "llm_unreadable", "no_readable_file")
MIN_OFFER_CHARS = 40

_WHY_UNSURE = {
    "llm_unreadable": (
        ":warning: Ik kreeg van het taalmodel geen bruikbaar antwoord. Ik weet dus "
        "niet of dit een lead is."
    ),
    "no_readable_file": (
        ":warning: Ik kon een bestand in deze draad niet lezen. Ik weet dus niet of "
        "dit een lead is. Plak de tekst eronder en spreek me opnieuw aan, of maak "
        "de lead nu alvast."
    ),
}


def _zonder_aanhef(text: str) -> str:
    """Zonder "[naam]: " van de draad en zonder vermeldingen."""
    text = re.sub(r"^\[[^\]\n]*\]:? ?", "", text, flags=re.M)
    return re.sub(r"(?<!\w)@[\w.-]+", "", text).strip(" \n\t,:;")


def _voorlopige_titel(text: str) -> str:
    """De eerste regel die iets zegt, als het model geen titel gaf."""
    lines = [" ".join(line.split()) for line in _zonder_aanhef(text).splitlines()]
    line = next((x for x in lines if len(x) >= 12), next(filter(None, lines), ""))
    line = line.removeprefix("Onderwerp: ")
    if len(line) > 80:
        line = line[:80].rsplit(" ", 1)[0] + "…"
    return line or "Nieuwe lead vanuit Mattermost"


def _met_bestanden(message: str, file_text: str) -> str:
    return "\n\n".join(part for part in (message.strip(), file_text) if part)


def current_next_action(lead: Lead) -> list[str | None]:
    """De volgende actie zoals hij nu is, om later te zien of hij veranderde."""
    day = lead.next_action_date
    return [lead.next_action or None, day.isoformat() if day else None]


def _claim_unlinked_hint(channel_id: str) -> bool:
    """True als we nú een uitleg mogen posten in dit kanaal (en claimt 'm)."""
    now = time.monotonic()
    last = _unlinked_hint_sent_at.get(channel_id)
    if last is not None and (now - last) < _UNLINKED_HINT_COOLDOWN_SECONDS:
        return False
    _unlinked_hint_sent_at[channel_id] = now
    _unlinked_hint_sent_at.move_to_end(channel_id)
    while len(_unlinked_hint_sent_at) > _UNLINKED_HINT_CACHE_CAP:
        _unlinked_hint_sent_at.popitem(last=False)
    return True


def _backoff_unlinked_hint(channel_id: str) -> None:
    """Zet de claim terug op een korte cooldown na een mislukte poging.

    Niet volledig vrijgeven: in een kanaal waar de bot permanent niet mag
    posten (403) zou elke mention anders een nieuwe API-call en een volledige
    stacktrace in de logs opleveren.
    """
    _unlinked_hint_sent_at[channel_id] = (
        time.monotonic()
        - _UNLINKED_HINT_COOLDOWN_SECONDS
        + _UNLINKED_HINT_RETRY_SECONDS
    )


# (post_id, edit_at) van bewerkingen die al verwerkt zijn. Mattermost stuurt
# ``post_edited`` ook bij pinnen en losmaken; ``edit_at`` blijft dan gelijk,
# en zonder deze rem kost elke pin een LLM-call.
_EDIT_CACHE_CAP = 512
_seen_edits: OrderedDict[tuple[str, int], None] = OrderedDict()


def _claim_edit(post_id: str, edit_at: int) -> bool:
    """True als deze bewerking nog niet verwerkt is (en claimt 'm)."""
    key = (post_id, edit_at)
    if key in _seen_edits:
        return False
    _seen_edits[key] = None
    while len(_seen_edits) > _EDIT_CACHE_CAP:
        _seen_edits.popitem(last=False)
    return True


def message_mentions_bot(message: str, bot_username: str | None) -> bool:
    """True als ``message`` de bot expliciet aanspreekt met ``@username``.

    Bewust alleen een echte mention van de bot-username: ``@channel``,
    ``@here`` en het los voorkomende woord "bouwmeester" tellen niet. Anders
    zou elk bericht dat over het product gaat de bot laten reageren.
    """
    if not bot_username or not message:
        return False
    # Rechts mag geen langere username volgen. `\b` alleen is niet genoeg,
    # want `.`, `-` en `_` zijn geldige username-tekens maar tellen voor
    # `\b` als grens — dan zou `@bouwmeester-test` ook matchen.
    #
    # `.` en `-` sluiten we alleen uit als er een woordteken achteraan komt,
    # anders zou een mention aan het eind van een zin ("leg dit vast
    # @bouwmeester.") niet matchen. Dat is juist het natuurlijkste geval, en
    # een Mattermost-username mag sowieso niet op een punt eindigen.
    pattern = rf"(?<![\w@])@{re.escape(bot_username)}(?![\w]|[.\-]\w)"
    return re.search(pattern, message, re.IGNORECASE) is not None


# Selectie van bestaande leads die meegaan in de LLM-prompt voor
# duplicate-detection. We nemen een unie van twee groepen, dedupliceren op
# id en cappen op MAX_LEADS_FOR_LLM:
#   1. de N nieuwste leads (vangt kwesties op die nog actief gespeeld worden)
#   2. de M leads waarvan titel/organisatie het meest lijkt op het
#      bericht via pg_trgm word_similarity (vangt oude leads waarvan de
#      naam expliciet genoemd wordt)
RECENT_LEADS_FOR_LLM = 25
SIMILAR_LEADS_FOR_LLM = 50
SIMILAR_LEAD_THRESHOLD = 0.3
MAX_LEADS_FOR_LLM = 60

# Fallback labels voor de 7 default-stages. De echte naam komt sinds
# per-initiatief lead_columns uit `lead_column.name`; deze map dient
# alleen als reservering wanneer de stage-slug niet (meer) als kolom
# bestaat (orphan-data, oude rij).
_DEFAULT_STAGE_LABELS = {
    "inbox": "Inbox",
    "verkennen": "Verkennen",
    "eerste_gesprek": "Eerste gesprek",
    "interne_check": "Interne check",
    "follow_up": "Follow-up",
    "in_the_pocket": "In the pocket",
    "koelkast": "Koelkast",
}


async def handle_dm_post(post: dict, *, bot_user_id: str | None = None) -> bool:
    """Verwerk een DM naar de bot: zoek link-code, koppel account.

    Draait in een eigen ``async_session`` zodat fouten in
    ``MattermostLinkPoller`` (bijvoorbeeld een ``IntegrityError`` op een
    race-conditie bij ``create_mapping``) niet doorslaan naar de session
    waar de caller in zit. Bij een crash is alleen deze ene DM verloren.

    Skip bot-eigen DMs als ``bot_user_id`` bekend is — anti
    feedback-loop voor bevestigingsreplies van de bot zelf. Bot-skips
    tellen als ``True`` (niets te doen, geslaagd).

    Returns ``True`` als de post zonder fouten is doorgelopen, ``False``
    als er een exception was. De caller gebruikt dit om te beslissen
    of de post in een dedup-cache mag — een mislukte DM moet bij
    recovery opnieuw kunnen worden geprobeerd.
    """
    if bot_user_id and post.get("user_id") == bot_user_id:
        return True

    from bouwmeester.services import mattermost_assistent as assistent
    from bouwmeester.services.mattermost_link_poller import (
        MattermostLinkPoller,
        has_link_code,
    )
    from bouwmeester.services.mattermost_service import MattermostService

    # Without knowing who the bot is, its own answers would be questions too.
    # A post with a type is a notice of Mattermost itself.
    message = post.get("message") or ""
    if (
        bot_user_id
        and post.get("user_id")
        and not post.get("type")
        and not has_link_code(message)
    ):
        assistent.op_de_achtergrond(
            assistent.beantwoord(
                post["user_id"],
                message,
                create_at=int(post.get("create_at") or 0),
                channel_id=post.get("channel_id"),
                has_files=bool(post.get("file_ids")),
            )
        )
        return True

    async with async_session() as dm_session:
        mm_service = MattermostService(dm_session)
        try:
            poller = MattermostLinkPoller(dm_session, mm_service=mm_service)
            try:
                await poller.process_posts([post])
                await dm_session.commit()
                return True
            except Exception:
                await dm_session.rollback()
                logger.exception("DM-handling faalde voor post %s", post.get("id"))
                return False
        finally:
            await mm_service.close()


class MattermostIngestService:
    """Stateless verwerking — instantieer per session, gooi daarna weg."""

    def __init__(
        self,
        session: AsyncSession,
        *,
        bot_user_id: str | None = None,
        bot_username: str | None = None,
        mm_base_url: str | None = None,
    ):
        self.session = session
        self.bot_user_id = bot_user_id
        self.bot_username = bot_username
        self.mm_base_url = mm_base_url.rstrip("/") if mm_base_url else None
        # Waarom de LLM de laatste post afwees; de mention-bevestiging noemt
        # het, zodat "geen lead" geen zwarte doos is.
        self._no_lead_reasoning: str | None = None
        # De tekst die is beoordeeld, voor het voorstel om er toch een te maken.
        self._judged: tuple[str, GelezenBestanden] | None = None

    async def ingest_post(
        self,
        post: dict,
        *,
        channel_type: str | None = None,
        reply_to_mentions: bool = True,
        reprocess: bool = False,
    ) -> None:
        """Verwerk één Mattermost-post.

        De caller is verantwoordelijk voor commit/rollback van de session.

        ``channel_type`` komt uit de ``data.channel_type`` van het Mattermost
        ``posted``-event: ``"D"`` = 1-op-1 DM (link-code-pad),
        ``"G"`` = group-DM (genegeerd, consistent met legacy poller-gedrag),
        andere waardes (``"O"`` open, ``"P"`` private) of ``None`` vallen
        door naar de channel-link-flow.
        """
        post_id = post.get("id")
        channel_id = post.get("channel_id")
        if not post_id or not channel_id:
            return

        mm_user_id = post.get("user_id") or None
        root_id = post.get("root_id") or None

        # Skip bot's eigen posts (anti feedback-loop).
        if self.bot_user_id and mm_user_id == self.bot_user_id:
            return

        if channel_type == "D":
            await handle_dm_post(post, bot_user_id=self.bot_user_id)
            return
        if channel_type == "G":
            return

        message = post.get("message") or ""
        # Zonder bekende bot-user-id kunnen we eigen posts niet herkennen
        # (zie de skip hierboven). Dan geen replies plaatsen: de bot zou
        # zijn eigen bevestigingen als gebruikersberichten inlezen.
        mentions_bot = bool(self.bot_user_id) and message_mentions_bot(
            message, self.bot_username
        )

        link_repo = MattermostChannelLinkRepository(self.session)
        channel_link = await link_repo.get_by_channel_id(channel_id)
        if channel_link is None or channel_link.disabled_at is not None:
            if reprocess:
                # Het kanaal is ontkoppeld sinds de post geparkeerd werd.
                # Markeren en uit de wachtrij halen, anders blijft hij elke
                # ronde terugkomen voor een classificatie die niet meer kan.
                await self._mark_reprocess_outcome(post_id, "channel_unlinked")
                return
            # Normaal zwijgen we in een ongekoppeld kanaal. Maar wie de bot
            # direct aanspreekt en niets terugkrijgt, concludeert dat hij
            # stuk is — dat is precies hoe een werkende bot voor dood werd
            # versleten. Eén korte uitleg neemt dat misverstand weg.
            if mentions_bot:
                if await self._vraag_aan_assistent(post):
                    return
                await self._handle_unlinked_mention(
                    post_id=post_id,
                    channel_id=channel_id,
                    root_id=root_id,
                    mm_user_id=mm_user_id,
                )
            return

        # Idempotency-check vóór insert vermijdt een IntegrityError-rollback
        # die in een ge-savepointe testtransactie de hele session sloopt.
        existing_stmt = select(MattermostPostLink).where(
            MattermostPostLink.post_id == post_id
        )
        existing = (await self.session.execute(existing_stmt)).scalar_one_or_none()
        if existing is not None and not reprocess:
            return

        # Auteur-match via mattermost_user (alleen via expliciete koppeling).
        person_id: UUID | None = None
        if mm_user_id:
            mm_repo = MattermostUserRepository(self.session)
            mapping = await mm_repo.get_by_mattermost_user_id(mm_user_id)
            if mapping is not None:
                person_id = mapping.person_id

        if existing is not None:
            # Herverwerking: de bestaande rij blijft staan en houdt daarmee
            # de claim op deze post vast. Hem eerst verwijderen zou het gat
            # openen dat de insert-first-claim hieronder juist dichtzet, en
            # bij een vroege return verderop zou de post helemaal uit de
            # administratie verdwijnen.
            record = existing
            record.scope_type = channel_link.scope_type
            record.scope_id = channel_link.scope_id
            record.person_id = person_id
        else:
            # Claim de post NU, vóór de LLM-call en eventuele bot-reply naar
            # Mattermost. Twee overlappende workers (bv. tijdens een
            # deploy-overlap) kunnen de pre-check-SELECT hierboven allebei
            # passeren vóórdat een van beiden commit; zonder deze insert-
            # first-claim zouden beiden de LLM aanroepen en allebei een
            # zichtbare suggestie-post naar Mattermost sturen, en pas de
            # állerlaatste insert zou de unique constraint raken — te laat om
            # de dubbele Mattermost-post nog te voorkomen.
            record = MattermostPostLink(
                post_id=post_id,
                channel_id=channel_id,
                root_id=root_id,
                scope_type=channel_link.scope_type,
                scope_id=channel_link.scope_id,
                mm_user_id=mm_user_id,
                person_id=person_id,
            )
            self.session.add(record)
            try:
                async with self.session.begin_nested():
                    await self.session.flush()
            except (IntegrityError, PendingRollbackError):
                # Race-condition op unique post_id — andere worker was sneller.
                # Bij een conflict tegen een nog-niet-gecommitte rij van de
                # andere worker (i.p.v. een al-gecommitte rij) blokkeert onze
                # INSERT eerst op de rij-lock en faalt pas zodra de andere
                # transactie commit; dat laat de *outer* transactie hier
                # poisoned achter (niet alleen het savepoint), dus zonder
                # expliciete rollback zou de volgende `session.commit()` bij
                # de caller alsnog een PendingRollbackError geven.
                await self.session.rollback()
                return

        lead_activity_id: UUID | None = None
        suggested_lead_id: UUID | None = None
        asked_assistant = False
        skipped_reason: str | None = None

        # Wie de bot noemt, of verder praat in een draad waar hij al meedoet,
        # praat met de assistent. Een oude post opnieuw lezen beantwoordt niets.
        if (
            reply_to_mentions
            and not reprocess
            and await self._naar_assistent(
                post, channel_link, mentions_bot, channel_type
            )
        ):
            skipped_reason = "assistant"
        # Een stand-up gaat in een privébericht terug naar de schrijver, niet als
        # kaartje in het kanaal. Alleen als er niets over een bekende lead in
        # staat, mag 'Leads voorstellen' er nog naar kijken, als dat aanstaat.
        elif (
            channel_link.scope_type == SCOPE_INITIATIEF
            and channel_link.standup_enabled
            and not mentions_bot
        ):
            skipped_reason = await StandupService(self.session).leg_voor(
                post, channel_link, self._collect_lead_candidates_for_llm
            )

        if skipped_reason not in (None, NIETS_GEVONDEN):
            pass
        elif (
            channel_link.scope_type == SCOPE_LEAD
            and channel_link.auto_note_enabled
            and (message.strip() or post.get("file_ids"))
        ):
            # Een mention is een expliciet menselijk signaal: dan hoeft de
            # ruis-classificatie niet meer te raden of dit relevant is.
            if (
                message.strip()
                and not mentions_bot
                and not post.get("file_ids")
                and await self._is_noise(message)
            ):
                skipped_reason = "noise"
            else:
                lead_activity_id = await self._create_auto_note(
                    lead_id=channel_link.scope_id,
                    post=post,
                    message=message,
                    author_person_id=person_id,
                    mm_user_id=mm_user_id,
                    post_id=post_id,
                    channel_id=channel_id,
                )
        elif (
            channel_link.scope_type == SCOPE_INITIATIEF
            and channel_link.suggest_leads_enabled
            and (message.strip() or post.get("file_ids"))
        ):
            # Wie de bot in een thread aanspreekt ("zie je deze niet?") wijst
            # naar de thread, niet naar zijn eigen vraag. Alleen dat ene
            # bericht beoordelen levert gegarandeerd "geen lead" op.
            text_for_llm = message
            file_posts = [post] if post.get("file_ids") else []
            if mentions_bot and root_id:
                text_for_llm = await self._thread_transcript(root_id, post) or message
                file_posts = await self._thread_posts_with_files(root_id, post)
            suggested_lead_id, suggest_reason = await self._create_suggested_lead(
                channel_link_initiatief_id=channel_link.scope_id,
                channel_display_name=channel_link.channel_display_name,
                channel_id=channel_id,
                post=post,
                message=text_for_llm,
                explicit_request=mentions_bot,
                file_posts=file_posts,
            )
            if suggested_lead_id is None:
                skipped_reason = suggest_reason
                if mentions_bot and suggest_reason in _OFFER_ANYWAY:
                    if (
                        suggest_reason == "no_lead"
                        and reply_to_mentions
                        and await self._vraag_aan_assistent(post)
                    ):
                        asked_assistant = True
                    else:
                        suggested_lead_id = await self._offer_anyway(
                            channel_link, post, file_posts, suggest_reason
                        )
        elif channel_link.scope_type == SCOPE_LEAD and not message.strip():
            # Joins, leaves, system-events — nuttig om vast te leggen
            # zodat we de post niet opnieuw zien, maar geen note van maken.
            skipped_reason = "no_link"

        record.lead_activity_id = lead_activity_id
        record.suggested_lead_id = suggested_lead_id
        record.skipped_reason = skipped_reason
        await self.session.flush()

        # Wie de bot expliciet aanspreekt hoort te zien dát er iets gebeurd
        # is. Bij een lead-suggestie post ``_create_suggested_lead`` al een
        # eigen reply met knoppen — die niet dubbelen.
        if (
            mentions_bot
            and suggested_lead_id is None
            and reply_to_mentions
            and skipped_reason != "assistant"
            and not asked_assistant
        ):
            nothing_done = lead_activity_id is None and skipped_reason not in (
                "llm_unavailable",
                "llm_not_configured",
                "stale_initiatief",
                "already_suggested",
                "no_readable_file",
                "no_lead",
                "llm_unreadable",
            )
            if not (
                nothing_done and await self._vraag_aan_assistent(post, channel_link)
            ):
                await self._reply_mention_ack(
                    channel_id=channel_id,
                    root_post_id=root_id or post_id,
                    channel_link=channel_link,
                    lead_activity_id=lead_activity_id,
                    skipped_reason=skipped_reason,
                )

        # Eén regel per verwerkte post in production logs zodat we
        # kunnen zien waarom een note wel/niet ontstaat zonder DB-query.
        outcome = (
            f"note={lead_activity_id}"
            if lead_activity_id
            else f"suggested={suggested_lead_id}"
            if suggested_lead_id
            else f"skipped={skipped_reason or 'none'}"
        )
        logger.info(
            "Ingest %s scope=%s/%s %s",
            post_id,
            channel_link.scope_type,
            channel_link.scope_id,
            outcome,
        )

        # Bump last_seen_post_at zodat recovery na reconnect klopt.
        create_at = post.get("create_at")
        if isinstance(create_at, int):
            await link_repo.update_last_seen(channel_link, create_at)

    async def ingest_edit(self, post: dict) -> None:
        """Verwerk een bewerkte post (``post_edited``).

        Mensen posten vaak eerst kort en plakken de inhoud er daarna in. Zonder
        dit zag de bot alleen die eerste versie. Per uitkomst van de eerste
        ronde:

        * afgewezen (``no_lead`` of ``noise``): opnieuw beoordelen met de
          nieuwe tekst, zonder nieuwe mention-bevestiging;
        * stand-up waaruit iets is voorgelegd: opnieuw lezen, het privébericht
          past zich aan;
        * open lead-suggestie: de intake-tekst bijwerken, zodat goedkeuren de
          laatste versie gebruikt;
        * notitie bij een lead: de notitie bijwerken, zolang het kanaal nog
          notities maakt.

        Een post die we nooit gezien hebben blijft liggen: een bewerking is
        geen reden om oude berichten alsnog op te pikken. De caller doet
        commit/rollback.
        """
        post_id = post.get("id")
        edit_at = post.get("edit_at")
        message = (post.get("message") or "").strip()
        if not post_id or not isinstance(edit_at, int) or edit_at <= 0:
            return  # Pin, losmaken of andere metadata, geen tekstwijziging.
        if self.bot_user_id and post.get("user_id") == self.bot_user_id:
            return
        if not message or not _claim_edit(post_id, edit_at):
            return

        record = (
            await self.session.execute(
                select(MattermostPostLink).where(MattermostPostLink.post_id == post_id)
            )
        ).scalar_one_or_none()
        if record is None:
            return

        if record.suggested_lead_id is None and record.skipped_reason in (
            "no_lead",
            "noise",
            "llm_unreadable",
            VOORGELEGD,
        ):
            logger.info("Bewerkte post %s opnieuw beoordelen", post_id)
            await self.ingest_post(post, reply_to_mentions=False, reprocess=True)
            return

        if record.suggested_lead_id is not None:
            suggested = await self.session.get(SuggestedLead, record.suggested_lead_id)
            if suggested is not None and suggested.status == STATUS_PENDING:
                suggested.raw_text = _met_bestanden(
                    post.get("message") or "",
                    (suggested.proposed_fields or {}).get("file_text") or "",
                )
                await self.session.flush()
            return

        if record.lead_activity_id is not None:
            # Notes switched off for this channel holds for an edit as well.
            link = await MattermostChannelLinkRepository(
                self.session
            ).get_by_channel_id(record.channel_id)
            if (
                link is None
                or link.disabled_at is not None
                or not link.auto_note_enabled
            ):
                return
            activity = await self.session.get(LeadActivity, record.lead_activity_id)
            if activity is None:
                return
            raw = post.get("message") or ""
            summary = await self._maybe_summarize(raw)
            prefix = ""
            if record.person_id is None and record.mm_user_id:
                prefix = f"_(via mm:@{record.mm_user_id})_  \n"
            plain_content = prefix + (summary or raw)
            rendered, _ = await render_mattermost_message_to_markdown(
                self.session, plain_content
            )
            activity.content = rendered or plain_content
            metadata = dict(activity.metadata_ or {})
            metadata["mm_edit_at"] = edit_at
            if summary:
                metadata["mm_original"] = raw
            else:
                metadata.pop("mm_original", None)
            activity.metadata_ = metadata
            await self.session.flush()

    async def _handle_unlinked_mention(
        self,
        *,
        post_id: str,
        channel_id: str,
        root_id: str | None,
        mm_user_id: str | None,
    ) -> None:
        """Reageer één keer per kanaal-tijdvenster op een mention zonder
        koppeling, en log 'm zodat je in de logs ziet dat mensen de bot in
        ongekoppelde kanalen aanspreken."""
        logger.info(
            "Mention in ongekoppeld kanaal: channel=%s post=%s user=%s",
            channel_id,
            post_id,
            mm_user_id,
        )
        if not _claim_unlinked_hint(channel_id):
            return
        sent = await self._reply_not_linked(
            channel_id=channel_id, root_post_id=root_id or post_id
        )
        if not sent:
            # Niets geplaatst (Mattermost uit of API-fout). De volledige
            # claim vasthouden zou een uur zwijgen zonder dat er ooit een
            # uitleg verscheen; 'm helemaal vrijgeven zou in een kanaal waar
            # de bot structureel niet mág posten elke mention opnieuw laten
            # proberen. Dus een korte cooldown: een tijdelijke storing is zo
            # weer over, een permanente 403 floodt de logs niet vol.
            _backoff_unlinked_hint(channel_id)

    async def _wil_antwoord(self, post: dict) -> str | None:
        """De tekst van een mention die de assistent mag beantwoorden.

        None als er niets gevraagd is, de assistent uitstaat of de afzender
        geen gekoppeld account heeft.
        """
        from bouwmeester.services import mattermost_assistent as assistent

        user_id = post.get("user_id")
        text = re.sub(
            rf"@{re.escape(self.bot_username or '')}\b",
            "",
            post.get("message") or "",
            flags=re.I,
        ).strip()
        if (
            not user_id
            or not text.strip(" \n:,.!?")
            or not await assistent.staat_aan(self.session)
        ):
            return None
        mapping = await MattermostUserRepository(
            self.session
        ).get_by_mattermost_user_id(user_id)
        return text if mapping is not None else None

    async def _naar_assistent(
        self,
        post: dict,
        channel_link: MattermostChannelLink,
        mentions_bot: bool,
        channel_type: str | None,
    ) -> bool:
        """Geef een bericht aan de bot die zelf handelt (``kanaal_agent``).

        In een kanaal van een initiatief of lead antwoordt die in de draad; in
        een casuskanaal gaat het antwoord naar een privébericht. False als de
        assistent uitstaat, de afzender geen gekoppeld account heeft, of niemand
        de bot aanspreekt: dan gebeurt wat er zonder hem ook gebeurt.
        """
        from bouwmeester.services import mattermost_assistent as assistent

        user_id, root_id = post.get("user_id"), post.get("root_id") or None
        if not self.bot_user_id or not user_id:
            return False
        if channel_link.scope_type not in (SCOPE_INITIATIEF, SCOPE_LEAD):
            return mentions_bot and await self._vraag_aan_assistent(post, channel_link)
        if not mentions_bot and not (
            root_id and await assistent.doet_mee(self.session, root_id)
        ):
            return False
        if not await assistent.staat_aan(self.session):
            return False
        mapping = await MattermostUserRepository(
            self.session
        ).get_by_mattermost_user_id(user_id)
        if mapping is None:
            return False

        async def anders() -> None:
            async with async_session() as session:
                ingest = MattermostIngestService(
                    session,
                    bot_user_id=self.bot_user_id,
                    bot_username=self.bot_username,
                    mm_base_url=self.mm_base_url,
                )
                await ingest.ingest_post(
                    post, channel_type=channel_type, reprocess=True
                )
                await session.commit()

        assistent.op_de_achtergrond(
            assistent.in_kanaal(
                post,
                self._plek(post, channel_link),
                aangesproken=mentions_bot,
                anders=anders,
            )
        )
        return True

    def _plek(self, post: dict, channel_link: MattermostChannelLink | None) -> Plek:
        from bouwmeester.services.mattermost_assistent import Plek

        return Plek(
            post_id=post["id"],
            root_id=post.get("root_id") or None,
            create_at=int(post.get("create_at") or 0),
            bot_user_id=self.bot_user_id,
            scope_type=channel_link.scope_type if channel_link else None,
            scope_id=channel_link.scope_id if channel_link else None,
        )

    async def _vraag_aan_assistent(
        self, post: dict, channel_link: MattermostChannelLink | None = None
    ) -> bool:
        """Beantwoord een mention waar verder niets mee gebeurt als vraag.

        Het antwoord gaat naar een privébericht: de anderen in het kanaal mogen
        misschien minder zien. False als de assistent uitstaat of de afzender
        geen gekoppeld account heeft; dan volgt de gewone uitleg.
        """
        from bouwmeester.services import mattermost_assistent as assistent
        from bouwmeester.services.mattermost_service import MattermostService

        text = await self._wil_antwoord(post)
        if text is None:
            return False
        assistent.op_de_achtergrond(
            assistent.beantwoord(
                post["user_id"],
                text,
                create_at=0,
                has_files=bool(post.get("file_ids")),
                plek=self._plek(post, channel_link),
            )
        )
        service = MattermostService(self.session)
        try:
            await service.reply_to_post(
                post["channel_id"],
                post.get("root_id") or post["id"],
                "Ik stuur je het antwoord in een privébericht.",
            )
        except Exception:
            logger.exception("Kon het privébericht niet aankondigen")
        finally:
            await service.close()
        return True

    async def _mark_reprocess_outcome(self, post_id: str, reason: str) -> None:
        """Zet ``skipped_reason`` op een post die niet herverwerkt kon worden.

        De wachtrij selecteert op ``llm_unavailable``; een andere waarde
        haalt de post er dus uit. Zonder dit zou een post waarvan het kanaal
        is ontkoppeld elke ronde terugkomen.
        """
        row = (
            await self.session.execute(
                select(MattermostPostLink).where(MattermostPostLink.post_id == post_id)
            )
        ).scalar_one_or_none()
        if row is not None:
            row.skipped_reason = reason
            await self.session.flush()

    async def reprocess_one(self, post: dict) -> bool:
        """Herverwerk één eerder geparkeerde post. True als er een lead uitkwam.

        Geen mention-bevestiging: bij een lange storing zou elke ronde
        opnieuw ":eyes: Gezien" in de thread posten. De gebruiker heeft die
        bevestiging al gehad toen het bericht binnenkwam; wat hij nog mist is
        de suggestie, en die komt via ``_post_suggestion_reply`` wel door.
        """
        await self.ingest_post(post, reply_to_mentions=False, reprocess=True)
        row = (
            await self.session.execute(
                select(MattermostPostLink).where(
                    MattermostPostLink.post_id == post["id"]
                )
            )
        ).scalar_one_or_none()
        return row is not None and row.suggested_lead_id is not None

    async def _reply_not_linked(self, *, channel_id: str, root_post_id: str) -> bool:
        """Leg in een ongekoppeld kanaal uit dat we niet meelezen.

        Returns ``True`` als de uitleg daadwerkelijk geplaatst is. Fouten
        zijn niet fataal — een gemiste uitleg mag nooit de ingest van andere
        posts breken.
        """
        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            if not await service.is_enabled():
                return False
            data = await service.reply_to_post(
                channel_id,
                root_post_id,
                ":wave: Ik lees in dit kanaal niet mee, dus ik pik hier niets "
                "op.\n\nKoppel het kanaal met `/bouwmeester koppel initiatief "
                "<naam>` of `/bouwmeester koppel lead <titel>`, dan neem ik "
                "berichten voortaan mee. Met `/bouwmeester kanaal` zie je de "
                "huidige koppeling.",
            )
            # reply_to_post swallowt HTTP-fouten en geeft dan None terug.
            return data is not None
        except Exception:
            logger.exception(
                "Kon uitleg-reply in ongekoppeld kanaal %s niet plaatsen",
                channel_id,
            )
            return False
        finally:
            await service.close()

    async def _reply_mention_ack(
        self,
        *,
        channel_id: str,
        root_post_id: str,
        channel_link,
        lead_activity_id: UUID | None,
        skipped_reason: str | None,
    ) -> None:
        """Bevestig kort wat er met een mention is gebeurd.

        Zonder dit is "niets zien gebeuren" niet te onderscheiden van "de
        bot is stuk", en dat is precies de verwarring die we willen weghalen.
        """
        from bouwmeester.services.mattermost_service import MattermostService

        if lead_activity_id is not None:
            text = ":memo: Genoteerd bij deze lead in Bouwmeester."
        elif channel_link.scope_type == SCOPE_CASUS:
            # Een casus leest niet mee; zonder deze regel kreeg je hier
            # "Gezien, niets mee gedaan" en bleef de vraag waarom.
            text = (
                ":information_source: Dit kanaal hangt aan een casus in "
                "Bouwmeester. Van berichten hier maak ik geen notities. Staat "
                "bij de casus de voortgang aan, dan zet ik die hier neer."
            )
        elif (
            channel_link.scope_type == SCOPE_LEAD and not channel_link.auto_note_enabled
        ):
            text = (
                ":information_source: Ik lees dit kanaal wel mee, maar "
                "automatische notities staan uit. Zet ze aan bij de lead in "
                "Bouwmeester, onder Mattermost."
            )
        elif (
            channel_link.scope_type == SCOPE_INITIATIEF
            and not channel_link.suggest_leads_enabled
        ):
            text = (
                ":information_source: Ik lees dit kanaal wel mee, maar "
                "lead-suggesties staan uit. Zet ze aan bij het initiatief in "
                "Bouwmeester, bij Instellingen onder Mattermost."
            )
        elif skipped_reason == "llm_unavailable":
            text = (
                ":warning: Ik kon dit even niet beoordelen — de taalmodel-"
                "dienst is nu niet bereikbaar. Ik probeer het vanzelf "
                "opnieuw zodra hij er weer is."
            )
        elif skipped_reason == "llm_not_configured":
            text = (
                ":warning: Ik kon dit niet beoordelen — er is geen "
                "taalmodel-dienst ingesteld. Dit vraagt om een beheerder, "
                "opnieuw sturen helpt niet."
            )
        elif skipped_reason == "no_lead":
            why = (
                f" ({_kanaaltekst(self._no_lead_reasoning)})"
                if self._no_lead_reasoning
                else ""
            )
            text = (
                f":mag: Gezien, maar ik zie hier geen nieuwe lead in{why}. "
                "Maak hem handmatig aan in Bouwmeester als dat wel zo is."
            )
        elif skipped_reason == "llm_unreadable":
            text = (
                ":warning: Ik kreeg van het taalmodel geen bruikbaar antwoord. Ik "
                "weet dus niet of hier een lead in zit. Spreek me nog een keer aan "
                "om het opnieuw te proberen."
            )
        elif skipped_reason == "no_readable_file":
            text = (
                ":warning: Ik kon in dit bestand geen tekst lezen. Zet de "
                "belangrijkste regels erbij in een bericht, of voeg het toe bij "
                "Nieuwe lead in Bouwmeester."
            )
        elif skipped_reason == "already_suggested":
            text = (
                ":mag: Hiervoor staat in dit kanaal al een suggestie open. "
                "Reageer daarop om de lead aan te maken of te koppelen."
            )
        elif skipped_reason == "stale_initiatief":
            text = (
                ":warning: Dit kanaal is gekoppeld aan een initiatief dat "
                "niet meer bestaat. Koppel het opnieuw met "
                "`/bouwmeester koppel initiatief <naam>`."
            )
        else:
            text = ":eyes: Gezien. Ik heb hier verder niets mee gedaan."

        service = MattermostService(self.session)
        try:
            if not await service.is_enabled():
                return
            await service.reply_to_post(channel_id, root_post_id, text)
        except Exception:
            logger.exception(
                "Kon mention-bevestiging in kanaal %s niet plaatsen", channel_id
            )
        finally:
            await service.close()

    async def _is_noise(self, message: str) -> bool:
        """Vraag VLAM of dit een triviaal/ack-bericht is.

        Korte heuristiek vooraf: berichten van < 4 chars of alleen emoji's
        zijn sowieso ruis — daar verspillen we geen LLM-call aan.
        """
        stripped = message.strip()
        if len(stripped) < 4:
            return True
        from bouwmeester.services.llm import DataSensitivity
        from bouwmeester.services.llm.factory import get_llm_service_for

        llm = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, self.session)
        if llm is None:
            return False
        return await llm.is_mattermost_noise(stripped)

    async def _maybe_summarize(self, message: str) -> str | None:
        """Vat lange berichten samen via VLAM. Returns None als niet
        gesummariseerd is."""
        if len(message) <= 600:
            return None
        from bouwmeester.services.llm import DataSensitivity
        from bouwmeester.services.llm.factory import get_llm_service_for

        llm = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, self.session)
        if llm is None:
            return None
        summary = await llm.summarize_mattermost_message(message)
        return summary or None

    async def _create_auto_note(
        self,
        *,
        lead_id: UUID,
        post: dict,
        message: str,
        author_person_id: UUID | None,
        mm_user_id: str | None,
        post_id: str,
        channel_id: str,
    ) -> UUID:
        """Schrijf een LeadActivity en eventuele doc-link-attachments."""
        permalink = self._build_permalink(channel_id, post_id)
        summary = await self._maybe_summarize(message) if message.strip() else None
        body = summary or message
        prefix = ""
        if author_person_id is None and mm_user_id:
            prefix = f"_(via mm:@{mm_user_id})_  \n"
        if not body.strip():
            names = [
                f.get("name") for f in (post.get("metadata") or {}).get("files") or []
            ]
            body = (
                f"Bestand gedeeld: {', '.join(filter(None, names)) or 'zie bijlagen'}"
            )
        plain_content = prefix + body

        # Probeer @username-vermeldingen om te zetten naar markdown-mentions
        # zodat het frontend ze als klikbare badge rendert. Als geen enkele
        # username aan een Person gekoppeld is, vallen we terug op platte
        # tekst (bestaand gedrag).
        rendered_markdown, mentioned_ids = await render_mattermost_message_to_markdown(
            self.session, plain_content
        )
        content = rendered_markdown or plain_content

        metadata = {
            "source": "mattermost",
            "mm_post_id": post_id,
            "mm_channel_id": channel_id,
            "mm_user_id": mm_user_id,
            "mm_root_id": post.get("root_id") or None,
            "mm_create_at": post.get("create_at"),
            "mm_permalink": permalink,
        }
        if summary:
            metadata["mm_original"] = message

        activity = LeadActivity(
            lead_id=lead_id,
            author_id=author_person_id,
            content=content,
            activity_type="note",
            metadata_=metadata,
        )
        self.session.add(activity)
        await self.session.flush()
        await self.session.refresh(activity)

        # Sync mentions + notify gementionde personen. Geen-op als content
        # geen TipTap-JSON is (sync_mentions parsed dan een lege lijst).
        if mentioned_ids:
            lead = await self.session.get(Lead, lead_id)
            lead_title = lead.title if lead is not None else "Mattermost-bericht"
            await sync_and_notify_mentions(
                self.session,
                "lead_activity",
                activity.id,
                content,
                lead_title,
                sender_id=author_person_id,
                source_lead_id=lead_id,
                exclude_person_id=author_person_id,
            )

        for link in extract_doc_links(message):
            url = link["url"]
            label = derive_attachment_label(url)
            attachment = LeadAttachment(
                lead_id=lead_id,
                soort="link",
                url=url,
                bestandsnaam=label,
                source="mattermost",
                source_ref=post_id,
            )
            # Naïef dedupe binnen één lead: niet twee keer dezelfde URL.
            existing = await self.session.execute(
                select(LeadAttachment.id).where(
                    LeadAttachment.lead_id == lead_id,
                    LeadAttachment.url == url,
                )
            )
            if existing.scalar_one_or_none() is None:
                self.session.add(attachment)

        await self._ingest_post_files(lead_id=lead_id, post=post, post_id=post_id)
        await self.session.flush()
        return activity.id

    async def _ingest_post_files(
        self,
        *,
        lead_id: UUID,
        post: dict,
        post_id: str,
    ) -> None:
        """Download native Mattermost file-uploads naar ``LeadAttachment``.

        Mattermost stuurt ``file_ids`` mee in ``posted``-events; de rijkere
        ``metadata.files`` is niet altijd aanwezig maar bevat naam + mime
        + size zodat we per-file één API-call kunnen besparen. Per file:

        - haal info op (uit ``metadata.files`` of via ``get_file_info``)
        - check tegen ``ALLOWED_CONTENT_TYPES``
        - download met ``MAX_UPLOAD_SIZE`` cap
        - magic-byte verificatie
        - schrijf naar disk via bestaand storage-pad
        - dedupe op ``(lead_id, source='mattermost', source_ref)`` waarbij
          ``source_ref = "{post_id}:{file_id}"``

        Per-file ``try/except`` zodat één rotte file de andere files en
        de note zelf niet sloopt.
        """
        file_ids = post.get("file_ids") or []
        if not file_ids:
            return

        # metadata.files (indien aanwezig) heeft naam/mime/size — dat
        # bespaart een get_file_info-call per bestand.
        meta_by_id: dict[str, dict] = {}
        for f in (post.get("metadata") or {}).get("files") or []:
            fid = f.get("id")
            if fid:
                meta_by_id[fid] = f

        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            for file_id in file_ids:
                try:
                    await self._ingest_one_file(
                        service=service,
                        lead_id=lead_id,
                        post_id=post_id,
                        file_id=file_id,
                        meta=meta_by_id.get(file_id),
                    )
                except ValueError:
                    # Mattermost niet (volledig) geconfigureerd, bv. geen
                    # bot-token. Niet zinvol om de loop af te maken; alle
                    # volgende files zouden dezelfde error geven.
                    logger.warning(
                        "Mattermost niet geconfigureerd, sla %d file(s) over",
                        len(file_ids),
                    )
                    return
                except Exception:
                    logger.exception(
                        "Kon Mattermost-file %s voor lead %s niet ingesten",
                        file_id,
                        lead_id,
                    )
        finally:
            await service.close()

    async def _ingest_one_file(
        self,
        *,
        service,
        lead_id: UUID,
        post_id: str,
        file_id: str,
        meta: dict | None,
    ) -> None:
        """Verwerk één file_id. Helper van ``_ingest_post_files`` zodat de
        try/except-loop daar leesbaar blijft."""
        source_ref = f"{post_id}:{file_id}"

        # Dedupe vooraf — voorkomt overbodige download bij replay.
        existing = await self.session.execute(
            select(LeadAttachment.id).where(
                LeadAttachment.lead_id == lead_id,
                LeadAttachment.source == "mattermost",
                LeadAttachment.source_ref == source_ref,
            )
        )
        if existing.scalar_one_or_none() is not None:
            return

        info = meta or await service.get_file_info(file_id)
        if not info:
            logger.warning("Geen file-info voor %s, skip", file_id)
            return

        claimed_ct = (info.get("mime_type") or "application/octet-stream").lower()
        if claimed_ct not in ALLOWED_CONTENT_TYPES:
            logger.info(
                "Mattermost-file %s heeft niet-toegestaan type %s, skip",
                file_id,
                claimed_ct,
            )
            return

        content = await service.download_file(file_id, max_bytes=MAX_UPLOAD_SIZE)
        if content is None:
            return

        if not verify_content_type(content, claimed_ct):
            logger.info(
                "Mattermost-file %s magic bytes komen niet overeen met %s, skip",
                file_id,
                claimed_ct,
            )
            return

        original_name = info.get("name") or f"bijlage-{file_id}"
        filename, relative_path = await store_upload(
            content,
            original_name,
            prefix="leads",
            item_id=lead_id,
            content_type=claimed_ct,
        )
        # store_upload geeft het pad zonder prefix; lead_attachment.pad houdt
        # "leads/" erin.
        relative_path = f"leads/{relative_path}"

        attachment = LeadAttachment(
            lead_id=lead_id,
            soort="file",
            bestandsnaam=filename,
            content_type=claimed_ct,
            bestandsgrootte=len(content),
            pad=relative_path,
            source="mattermost",
            source_ref=source_ref,
        )
        self.session.add(attachment)
        await self.session.flush()

    async def _create_suggested_lead(
        self,
        *,
        channel_link_initiatief_id: UUID,
        channel_display_name: str,
        channel_id: str,
        post: dict,
        message: str,
        explicit_request: bool = False,
        file_posts: list[dict] | None = None,
    ) -> tuple[UUID | None, str | None]:
        """Vraag VLAM of dit een lead is en maak — bij ja — een SuggestedLead
        plus een bot-reply met approval-knoppen in de thread.

        Returns ``(uuid_of_None, reason)`` met ``reason`` ∈
        ``"llm_unavailable" | "no_lead" | "already_suggested" |
        "stale_initiatief" | None``.
        ``reason`` wordt door de caller in ``MattermostPostLink.skipped_reason``
        bewaard, zodat we onderscheid kunnen maken tussen "VLAM was tijdelijk
        offline" (reprocessable) en "echt geen lead" (definitief)."""
        from bouwmeester.services.llm import DataSensitivity
        from bouwmeester.services.llm.factory import get_llm_service_for

        llm = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, self.session)
        if llm is None:
            # Niet hetzelfde als een storing: er is geen provider opgebouwd,
            # dus er gaat geen enkele netwerkcall uit. Dat onderscheid staat
            # ook in de reply en in skipped_reason, anders is "onbereikbaar"
            # en "niet geconfigureerd" van buitenaf niet uit elkaar te halen.
            logger.warning(
                "Geen CONFIDENTIAL-LLM opgebouwd — sla suggested-lead over. "
                "Zie de LLM-providers-regel bij worker-start voor de reden."
            )
            return None, "llm_not_configured"

        initiatief = await self.session.get(Initiatief, channel_link_initiatief_id)
        if initiatief is None:
            logger.warning(
                "Initiatief %s voor kanaal-koppeling bestaat niet (meer)",
                channel_link_initiatief_id,
            )
            return None, "stale_initiatief"

        files = await read_files(self.session, llm, file_posts or [])
        if not message.strip() and not files.text:
            return None, "llm_unavailable" if files.unreachable else "no_readable_file"
        message = _met_bestanden(message, files.text)
        self._judged = (message, files)

        rows = await self._collect_lead_candidates_for_llm(
            channel_link_initiatief_id, message
        )
        recent = [
            {
                "id": str(row.id),
                "title": row.title,
                "organization": row.organization,
                "stage": row.stage,
            }
            for row in rows
        ]

        create_at = post.get("create_at")
        sent_at = (
            datetime.fromtimestamp(create_at / 1000, AMSTERDAM)
            if isinstance(create_at, int) and create_at > 0
            else datetime.now(AMSTERDAM)
        )
        result = await llm.classify_mattermost_lead_candidate(
            message=message,
            initiatief_naam=initiatief.naam,
            channel_display_name=channel_display_name,
            recent_leads=recent,
            explicit_request=explicit_request,
            message_date=sent_at.date(),
        )
        if result.failed:
            # Onbereikbare of stukke LLM is geen oordeel. Als "no_lead"
            # afdoen zou de post definitief afgeschreven zijn en de
            # gebruiker te horen krijgen dat er niets in zit, terwijl er
            # niemand gekeken heeft.
            return None, "llm_unavailable"
        if result.unreadable:
            await self._log_unreadable(result.unreadable, recovered=result.judged)
        if not result.judged:
            return None, "llm_unreadable"
        if not result.is_lead and files.unreachable:
            # Het antwoord kan in het bestand staan; straks nog een keer.
            return None, "llm_unavailable"
        if not result.is_lead and files.missed:
            return None, "no_readable_file"
        if not result.is_lead:
            reasoning = (result.reasoning or "").strip().rstrip(".")
            self._no_lead_reasoning = reasoning or None
            return None, "no_lead"

        await self._withdraw_unsure(channel_id, post)

        # Pas nu zoekt het model zelf verder: de meeste berichten zijn geen
        # lead, en daar is dit niet voor nodig. Zonder conclusie geldt het
        # eerste oordeel, met alleen een id dat het model ook te zien kreeg.
        conclusion = await LeadOnderzoek(
            self.session,
            llm,
            initiatief_id=channel_link_initiatief_id,
            channel_id=channel_id,
        ).run(
            message=message,
            root_post_id=post.get("root_id") or None,
            initiatief_naam=initiatief.naam,
            first=result,
        )
        if conclusion is None:
            match_lead_uuid = next(
                (r.id for r in rows if str(r.id) == result.match_existing_lead_id),
                None,
            )
        elif conclusion.kind == "al_voorgesteld":
            return None, "already_suggested"
        else:
            match_lead_uuid = conclusion.id

        fields: dict = {
            "organization": result.organization,
            "contact": ", ".join(
                filter(None, (result.contact_name, result.contact_email))
            ),
            "file_posts": [p["id"] for p in file_posts or []],
            "file_text": files.text,
            "next_action": result.next_action,
            "next_action_date": (
                result.next_action_date.isoformat()
                if result.next_action and result.next_action_date
                else None
            ),
        }
        matched_lead: dict | None = None
        if match_lead_uuid is not None:
            lead = await self.session.get(Lead, match_lead_uuid)
            if lead is None:
                match_lead_uuid = None
            else:
                fields["was"] = current_next_action(lead)
                matched_lead = {
                    "title": lead.title,
                    "stage": lead.stage,
                    "stage_label": await self._resolve_stage_label(
                        channel_link_initiatief_id, lead.stage
                    ),
                    "has_next_action": bool(lead.next_action),
                }

        suggested = SuggestedLead(
            source_type="mattermost",
            source_post_id=post["id"],
            source_channel_id=channel_id,
            source_root_id=post.get("root_id") or None,
            initiatief_id=channel_link_initiatief_id,
            proposed_title=" ".join(result.proposed_title.split())[:500]
            or "Nieuwe lead vanuit Mattermost",
            proposed_description=result.proposed_description or None,
            raw_text=message,
            confidence=result.confidence,
            reasoning=result.reasoning or None,
            proposed_fields=fields,
            match_existing_lead_id=match_lead_uuid,
            status=STATUS_PENDING,
        )
        self.session.add(suggested)
        await self.session.flush()
        await self.session.refresh(suggested)

        # Post de bot-reply met knoppen — fout daar is niet fataal voor het
        # SuggestedLead-record. Als er geen MattermostService is (test) doen
        # we niets.
        try:
            await self._post_suggestion_reply(
                channel_id=channel_id,
                root_post_id=post.get("root_id") or post["id"],
                suggested=suggested,
                initiatief=initiatief,
                matched_lead=matched_lead,
            )
        except Exception:
            logger.exception(
                "Kon bot-reply voor suggested lead %s niet plaatsen", suggested.id
            )

        return suggested.id, None

    async def _log_unreadable(self, reason: str, *, recovered: bool) -> None:
        """Count it in the audit log: why, and whether asking again helped."""
        from bouwmeester.services.activity_service import log_activity

        await log_activity(
            self.session,
            None,
            None,
            "llm.antwoord_onleesbaar",
            details={
                "functie": "lead_beoordelen",
                "reden": reason,
                "hersteld": recovered,
            },
        )

    async def _open_unsure(self, channel_id: str, post: dict) -> list[SuggestedLead]:
        """Open voorstellen zonder oordeel in de draad van dit bericht."""
        root = post.get("root_id") or post["id"]
        rows = await self.session.scalars(
            select(SuggestedLead).where(
                SuggestedLead.source_channel_id == channel_id,
                SuggestedLead.status == STATUS_PENDING,
                or_(
                    SuggestedLead.source_post_id == root,
                    SuggestedLead.source_root_id == root,
                ),
            )
        )
        return [row for row in rows if (row.proposed_fields or {}).get("unsure")]

    async def _withdraw_unsure(self, channel_id: str, post: dict) -> None:
        """Haal ze weg als er een nieuw oordeel is: één kaartje per draad."""
        from bouwmeester.services.mattermost_service import MattermostService

        for old in await self._open_unsure(channel_id, post):
            if old.mm_thread_post_id:
                service = MattermostService(self.session)
                try:
                    await service.delete_post(old.mm_thread_post_id)
                except Exception:
                    logger.warning("Kon oud voorstel niet weghalen", exc_info=True)
                finally:
                    await service.close()
            await self.session.delete(old)
        await self.session.flush()

    async def _offer_anyway(
        self,
        channel_link,
        post: dict,
        file_posts: list[dict],
        reason: str,
    ) -> UUID | None:
        """Wie de bot aanspreekt, bedoelt meestal een lead. Ziet het model die
        niet, of kwam het niet tot een oordeel, dan beslist de mens: één vinkje
        maakt er een lead van met de tekst van het bericht."""
        if self._judged is None:
            return None
        text, files = self._judged
        initiatief = await self.session.get(Initiatief, channel_link.scope_id)
        # "@bouwmeester bedankt!" is geen lead in wording.
        if initiatief is None or (
            len(_zonder_aanhef(text)) < MIN_OFFER_CHARS and not file_posts
        ):
            return None
        await self._withdraw_unsure(post["channel_id"], post)
        suggested = SuggestedLead(
            source_type="mattermost",
            source_post_id=post["id"],
            source_channel_id=post["channel_id"],
            source_root_id=post.get("root_id") or None,
            initiatief_id=initiatief.id,
            proposed_title=_voorlopige_titel(text),
            proposed_description=text[:5000],
            raw_text=text,
            proposed_fields={
                "unsure": reason,
                "why": self._no_lead_reasoning if reason == "no_lead" else None,
                "file_posts": [p["id"] for p in file_posts],
                "file_text": files.text,
            },
            status=STATUS_PENDING,
        )
        self.session.add(suggested)
        await self.session.flush()
        await self.session.refresh(suggested)
        try:
            await self._post_suggestion_reply(
                channel_id=post["channel_id"],
                root_post_id=post.get("root_id") or post["id"],
                suggested=suggested,
                initiatief=initiatief,
                matched_lead=None,
            )
        except Exception:
            logger.exception("Kon voorstel %s niet plaatsen", suggested.id)
        return suggested.id

    async def _thread_posts_with_files(self, root_id: str, post: dict) -> list[dict]:
        """De berichten met bestanden in de thread, tot en met ``post``.

        Iemand plaatst een schermafbeelding, een collega vraagt eronder of de
        bot dit ziet.
        """
        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            posts = await service.get_post_thread(root_id)
        except Exception:
            logger.warning("Kon thread %s niet ophalen", root_id, exc_info=True)
            posts = []
        finally:
            await service.close()
        cutoff = post.get("create_at") or 0
        found = [
            p
            for p in posts
            if p.get("file_ids")
            and not (self.bot_user_id and p.get("user_id") == self.bot_user_id)
            and not (cutoff and (p.get("create_at") or 0) > cutoff)
        ]
        return found or ([post] if post.get("file_ids") else [])

    async def _thread_transcript(
        self, root_id: str, post: dict, *, after: int = 0
    ) -> str | None:
        """De thread tot en met ``post`` als leesbare tekst voor de LLM.

        Bot-posts vallen weg (eigen bevestigingen zijn geen inhoud), net als
        posts ná ``post``. Per post de Mattermost-username, zodat de LLM kan
        zien wie extern is en wie collega. ``None`` als de thread niet op te
        halen is; de caller valt dan terug op het losse bericht.
        """
        from bouwmeester.services.mattermost_service import MattermostService
        from bouwmeester.services.mattermost_thread import thread_text

        service = MattermostService(self.session)
        try:
            return await thread_text(
                service,
                root_id,
                after=after,
                until=post.get("create_at") or 0,
                bot_user_id=self.bot_user_id,
            )
        except Exception:
            logger.exception("Kon thread %s niet ophalen voor classificatie", root_id)
            return None
        finally:
            await service.close()

    async def _collect_lead_candidates_for_llm(
        self, initiatief_id: UUID, message: str
    ) -> list:
        """Selecteer bestaande leads die mogelijk relevant zijn voor de
        LLM-duplicate-check.

        Twee groepen, gededupliceerd op id en gecapped:

        1. ``RECENT_LEADS_FOR_LLM`` nieuwste leads voor dit initiatief
           (recency, vangt actieve kwesties zonder expliciete naam in
           het bericht).
        2. ``SIMILAR_LEADS_FOR_LLM`` leads die het meest lijken op het
           bericht via ``pg_trgm.word_similarity`` op titel of
           organisatie (vangt oude leads waarvan de naam expliciet
           genoemd wordt; bv. "HHNK" matcht een lead "HHNK
           (Hoogheemraadschap...)" ook al staat die niet in de top-25).

        Recente leads krijgen voorrang in de dedup zodat hun ``stage``
        consistent is. ``SIMILAR_LEAD_THRESHOLD`` is een ruime default;
        ``word_similarity`` retourneert 0..1 en 0.3 vangt afkortingen +
        kleine spelvariaties zonder te veel ruis.
        """
        recent_stmt = (
            select(Lead.id, Lead.title, Lead.organization, Lead.stage)
            .where(Lead.initiatief_id == initiatief_id)
            .order_by(Lead.created_at.desc())
            .limit(RECENT_LEADS_FOR_LLM)
        )
        recent_rows = (await self.session.execute(recent_stmt)).all()

        # Pre-filter ruwweg op een ondergrens om geen full-table-scan op te
        # eten in initiatieven met veel leads. word_similarity is symmetrisch:
        # we zoeken leads waar TITEL of ORG voorkomt als "woord" in MESSAGE.
        title_sim = func.word_similarity(Lead.title, message)
        org_sim = func.word_similarity(Lead.organization, message)
        max_sim = func.greatest(title_sim, func.coalesce(org_sim, 0.0))
        similar_stmt = (
            select(Lead.id, Lead.title, Lead.organization, Lead.stage)
            .where(
                Lead.initiatief_id == initiatief_id,
                or_(
                    title_sim > SIMILAR_LEAD_THRESHOLD,
                    org_sim > SIMILAR_LEAD_THRESHOLD,
                ),
            )
            .order_by(max_sim.desc())
            .limit(SIMILAR_LEADS_FOR_LLM)
        )
        similar_rows = (await self.session.execute(similar_stmt)).all()

        merged: dict = {}
        for row in recent_rows:
            merged[row.id] = row
        for row in similar_rows:
            merged.setdefault(row.id, row)
        return list(merged.values())[:MAX_LEADS_FOR_LLM]

    async def _resolve_stage_label(
        self, initiatief_id: UUID | None, stage: str | None
    ) -> str:
        """Vertaal een stage-slug naar de zichtbare kolomnaam.

        Sinds per-initiatief lead_columns kunnen eigenaren stages
        hernoemen; we lezen de naam direct uit ``lead_column``. Voor
        orphan-leads (geen initiatief) of slugs die niet langer als
        kolom bestaan vallen we terug op de 7-default-labels — anders
        krijgt de bot-reply de raw slug te zien.
        """
        if not stage:
            return ""
        if initiatief_id is not None:
            from sqlalchemy import select

            from bouwmeester.models.lead_column import LeadColumn

            stmt = select(LeadColumn.name).where(
                LeadColumn.initiatief_id == initiatief_id,
                LeadColumn.slug == stage,
            )
            name = (await self.session.execute(stmt)).scalar_one_or_none()
            if name:
                return name
        return _DEFAULT_STAGE_LABELS.get(stage, stage)

    async def _post_suggestion_reply(
        self,
        *,
        channel_id: str,
        root_post_id: str,
        suggested: SuggestedLead,
        initiatief: Initiatief,
        matched_lead: dict | None,
    ) -> None:
        """Plaats een bot-reply met emoji-reactions als trigger.

        We gebruiken bewust geen interactive message-attachment-buttons:
        Mattermost stuurt voor button-clicks geen authenticatie-token mee
        in de webhook, en de digilab-installatie levert sowieso geen POSTs
        naar onze publieke endpoint. Reactions komen via dezelfde
        websocket binnen die we al gebruiken voor het meelezen, en zijn
        daarmee robuust tegen die platformbeperkingen.

        Bij ``matched_lead`` (titel + stage van een door de LLM herkende
        bestaande lead) gebruiken we andere copy en zetten we :link: als
        eerste/aanbevolen actie boven :white_check_mark:.
        """
        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            if not await service.is_enabled():
                return

            pct = int((suggested.confidence or 0) * 100)
            # Titels en voorstellen komen uit berichten van anderen.
            naam = _kanaaltekst(initiatief.naam)
            fields = suggested.proposed_fields or {}
            facts = ""
            if matched_lead is None and fields.get("organization"):
                facts += f"_Organisatie:_ {_kanaaltekst(fields['organization'])}\n"
            if matched_lead is None and fields.get("contact"):
                facts += f"_Contact:_ {_kanaaltekst(fields['contact'])}\n"
            if action := fields.get("next_action"):
                facts += f"_Volgende actie:_ {_kanaaltekst(action)}"
                if day := fields.get("next_action_date"):
                    facts += f" (voor {date.fromisoformat(day):%d-%m-%Y})"
                facts += "\n"

            if unsure := fields.get("unsure"):
                why = f" ({_kanaaltekst(fields['why'])})" if fields.get("why") else ""
                text = (
                    _WHY_UNSURE.get(unsure)
                    or f":mag: Ik zie hier zelf geen lead in{why}."
                ) + (
                    "\n\n_Reageer met:_\n"
                    ":white_check_mark: om er toch een lead van te maken, met de "
                    "tekst van deze berichten\n"
                    ":x: als het geen lead is"
                )
                attachment = None
            elif matched_lead is not None:
                stage_label = matched_lead.get("stage_label") or ""
                update_option = ""
                if action:
                    replaces = (
                        "; dat vervangt de huidige volgende actie"
                        if matched_lead.get("has_next_action")
                        else ""
                    )
                    update_option = (
                        ":pencil2: om het te koppelen en ook de volgende actie "
                        f"op de lead te zetten{replaces}\n"
                    )
                text = (
                    f":link: Dit lijkt te gaan over een bestaande lead voor "
                    f"**{naam}**: **{_kanaaltekst(matched_lead['title'])}**"
                    f"{f' ({_kanaaltekst(stage_label)})' if stage_label else ''}.\n"
                    f"{facts}"
                    f"_Vertrouwen:_ {pct}%\n\n"
                    "_Reageer met:_\n"
                    ":link: om dit bericht aan die lead te koppelen "
                    "_(aanbevolen)_\n"
                    f"{update_option}"
                    ":white_check_mark: om tóch een nieuwe lead aan te maken\n"
                    ":x: om de suggestie te negeren"
                )
                attachment = {
                    "color": "#3B82F6",
                    "title": _zonder_adressen(matched_lead["title"]),
                    "text": (
                        f"Bestaande lead in stage _{_kanaaltekst(stage_label)}_. "
                        if stage_label
                        else ""
                    )
                    + "Bij koppelen wordt dit Mattermost-bericht als notitie "
                    "aan de lead toegevoegd.",
                    "footer": "Bouwmeester · bestaande lead herkend",
                }
            else:
                text = (
                    f":dart: Nieuwe lead voor **{naam}**?\n"
                    f"_Voorstel:_ {_kanaaltekst(suggested.proposed_title)}\n"
                    f"{facts}"
                    f"_Vertrouwen:_ {pct}%\n\n"
                    "_Reageer met:_\n"
                    ":white_check_mark: om de lead aan te maken\n"
                    ":x: om de suggestie te negeren"
                )
                attachment = {
                    "color": "#3B82F6",
                    "title": _zonder_adressen(suggested.proposed_title),
                    "text": _kanaaltekst(suggested.proposed_description or ""),
                    "footer": "Bouwmeester · suggestie vanuit Mattermost",
                }

            data = await service.reply_to_post(
                channel_id,
                root_post_id,
                text,
                props={"attachments": [attachment]} if attachment else None,
            )
            mm_thread_post_id = (data or {}).get("id")
            if not mm_thread_post_id:
                return
            suggested.mm_thread_post_id = mm_thread_post_id
            await self.session.flush()

            # Plaats bot-reactions als clickable affordance. Bij een match
            # komt :link: eerst (aanbevolen actie), anders alleen :check: + :x:.
            # Failures zijn niet fataal; de gebruiker kan zelf reacties plaatsen.
            if matched_lead is not None:
                await service.add_reaction(mm_thread_post_id, "link")
                if action:
                    await service.add_reaction(mm_thread_post_id, "pencil2")
                await service.add_reaction(mm_thread_post_id, "white_check_mark")
            else:
                await service.add_reaction(mm_thread_post_id, "white_check_mark")
            await service.add_reaction(mm_thread_post_id, "x")
        finally:
            await service.close()

    def _build_permalink(self, channel_id: str, post_id: str) -> str | None:
        """Best-effort permalink: ``{mm_base}/_redirect/pl/{post_id}``.

        Mattermost ondersteunt een teamonafhankelijke redirect-URL voor
        post-permalinks. Dat scheelt ons het opzoeken van de team-naam.
        Zonder bekende base-URL geven we ``None`` terug.
        """
        if not self.mm_base_url:
            return None
        return f"{self.mm_base_url}/_redirect/pl/{post_id}"


#: Posts per ronde. Ruim boven het realistische berichttempo op
#: initiatief-kanalen, dus de wachtrij loopt leeg na een storing.
RETRY_BATCH_SIZE = 50

#: Redenen die een herkansing verdienen zodra de LLM er weer is. Een
#: onbereikbare dienst en een niet-geconfigureerde dienst zijn allebei
#: oplosbaar zonder dat het bericht verandert; ``no_lead`` niet, want daar
#: heeft de LLM wél een oordeel over gegeven.
_RETRYABLE_REASONS = ("llm_unavailable", "llm_not_configured")


async def retry_llm_unavailable(
    *, max_posts: int = RETRY_BATCH_SIZE
) -> tuple[int, int]:
    """Bied posts opnieuw aan die de LLM eerder niet kon beoordelen.

    Bij een VLAM-storing kwam ``classify_mattermost_lead_candidate`` niet
    door, en werd de post weggeschreven met
    ``skipped_reason="llm_unavailable"``. Zonder herverwerking is zo'n
    bericht definitief verloren: ``ingest_post`` slaat elke post over die al
    een ``mattermost_post_link`` heeft.

    **Elke post krijgt een eigen sessie en commit.** Dat is geen detail:
    ``ingest_post`` doet bij een insert-race een volledige
    ``session.rollback()``, en met één gedeelde transactie zou die ene
    botsing ook alle geslaagde herverwerkingen van deze ronde terugdraaien —
    inclusief ``SuggestedLead``-rijen waarvan de bot-reply al in Mattermost
    staat. Die replies zijn niet terug te draaien, dus je houdt goedkeur-
    knoppen over zonder rij erachter.

    Returns ``(aantal_opnieuw_verwerkt, aantal_leads)``.
    """
    from bouwmeester.services.llm import DataSensitivity
    from bouwmeester.services.llm.factory import get_llm_service_for
    from bouwmeester.services.mattermost_service import (
        MattermostService,
        PostNotFoundError,
    )

    async with async_session() as session:
        # Geen provider opgebouwd: niets te proberen, de wachtrij blijft
        # staan tot een beheerder de configuratie rechtzet. Let op: dit zegt
        # alleen iets over de configuratie, niet over bereikbaarheid. Ligt
        # VLAM eruit terwijl hij wél geconfigureerd is, dan komen de posts
        # gewoon opnieuw als ``llm_unavailable`` terug en wachten ze op de
        # volgende ronde.
        if await get_llm_service_for(DataSensitivity.CONFIDENTIAL, session) is None:
            return 0, 0

        stmt = (
            select(MattermostPostLink.post_id, MattermostPostLink.scope_id)
            .where(MattermostPostLink.skipped_reason.in_(_RETRYABLE_REASONS))
            .order_by(MattermostPostLink.created_at)
            .limit(max_posts)
        )
        pending = [(row[0], row[1]) for row in (await session.execute(stmt)).all()]

    if not pending:
        return 0, 0

    processed = 0
    leads = 0
    for post_id, scope_id in pending:
        async with async_session() as session:
            service = MattermostService(session)
            try:
                if not await service.is_enabled():
                    return processed, leads
                try:
                    post = await service.get_post(post_id)
                except PostNotFoundError:
                    # Alleen een 404 is definitief. Een time-out of 5xx laat
                    # de post in de wachtrij staan voor de volgende ronde —
                    # anders schrijft één Mattermost-hik een hele batch
                    # echte leads af als "verwijderd".
                    ingest = MattermostIngestService(session)
                    await ingest._mark_reprocess_outcome(post_id, "post_gone")
                    await session.commit()
                    continue
                if post is None:
                    continue  # Tijdelijke fout: volgende ronde opnieuw.

                ingest = MattermostIngestService(session)
                # Scope-wissel sinds het parkeren (ontkoppeld en opnieuw
                # gekoppeld aan iets anders): niet alsnog door de
                # notitie-flow duwen, dat maakt weken oude berichten aan op
                # een scope waar ze nooit voor bedoeld waren.
                link_repo = MattermostChannelLinkRepository(session)
                current = await link_repo.get_by_channel_id(
                    post.get("channel_id") or ""
                )
                if current is not None and current.scope_id != scope_id:
                    await ingest._mark_reprocess_outcome(post_id, "scope_changed")
                    await session.commit()
                    continue

                got_lead = await ingest.reprocess_one(post)
                await session.commit()
                processed += 1
                if got_lead:
                    leads += 1
            except Exception:
                await session.rollback()
                logger.exception("Herverwerking van post %s faalde", post_id)
            finally:
                await service.close()

    if processed:
        logger.info(
            "Herverwerkt na LLM-storing: %d posts, %d nieuwe lead-suggesties",
            processed,
            leads,
        )
    return processed, leads
