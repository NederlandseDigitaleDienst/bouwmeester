"""Handlers for Mattermost slash commands and interactive button actions."""

import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from functools import partial
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.authority import require_can_change_channel
from bouwmeester.core.initiatief_context import build_initiatief_context
from bouwmeester.core.permissions import build_permission_context
from bouwmeester.core.personal_api_key import could_log_in_now
from bouwmeester.core.query_utils import escape_like
from bouwmeester.core.visibility import view_as
from bouwmeester.models.casus import Casus
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_CASUS,
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
)
from bouwmeester.models.person import Person
from bouwmeester.models.suggested_lead import SuggestedLead
from bouwmeester.models.task import OPEN_TASK_STATUSES, Task
from bouwmeester.repositories.mattermost_channel_link import (
    SCOPES,
    SWITCHES,
    MattermostChannelLinkRepository,
    scope_name,
    scope_of,
)
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.repositories.parlementair_abonnement import (
    ParlementairAbonnementRepository,
)
from bouwmeester.repositories.search import SearchRepository
from bouwmeester.services.casus_kanaal_service import log_casuskanaal
from bouwmeester.services.mattermost_assistent import wie_mag
from bouwmeester.services.mattermost_utils import escape_mattermost_md as _escape_md
from bouwmeester.services.mattermost_utils import lead_link
from bouwmeester.utils.app_links import app_url, node_path, task_path

logger = logging.getLogger(__name__)


_NOT_YOURS = "Dit kanaal hangt aan een {} in Bouwmeester waar je geen toegang toe hebt."
# As on the screen where these are set.
_SWITCH_NAMES = {
    "auto_note_enabled": "Berichten als notities",
    "suggest_leads_enabled": "Leads voorstellen",
    "standup_enabled": "Volg als stand-up",
    "parlementaire_alerts_enabled": "Kamerstukken",
    "nieuws_alerts_enabled": "Nieuws",
    "bekendmakingen_alerts_enabled": "Bekendmakingen",
    "casus_updates_enabled": "Voortgang",
}

# Why a reaction under a suggested lead did nothing.
_NOT_LINKED = (
    "Ik heb niets gedaan met je reactie op de voorgestelde lead: je "
    "Mattermost-account is nog niet gekoppeld aan Bouwmeester. Koppel het in "
    "Bouwmeester bij Instellingen en reageer dan opnieuw."
)
_NO_ACCESS = (
    "Ik heb niets gedaan met je reactie op de voorgestelde lead: je hebt in "
    "Bouwmeester geen toegang tot dit initiatief."
)
_REFUSALS = (_NOT_LINKED, _NO_ACCESS)


# Commands that say something to who is not linked yet.
_FOR_EVERYONE = ("help", "kanaal")
_NO_CHANNEL = "Ik kan dit kanaal niet bepalen vanuit het commando."


@dataclass
class _Vraag:
    """A command: who gave it, where, and the words behind it."""

    person: Person | None
    args: str
    channel_id: str | None
    channel_name: str | None
    team_id: str | None


class MattermostSlashService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = MattermostUserRepository(session)

    async def handle_command(
        self,
        mattermost_user_id: str,
        command_text: str,
        *,
        channel_id: str | None = None,
        channel_name: str | None = None,
        team_id: str | None = None,
    ) -> dict:
        """Route a /bouwmeester slash command to the right handler."""
        command, _, args = command_text.strip().partition(" ")
        handlers = {
            "taken": self._handle_taken,
            "zoek": self._handle_zoek,
            "status": self._handle_status,
            "help": self._handle_help,
            "koppel": self._handle_koppel,
            "ontkoppel": self._handle_ontkoppel,
            "kanaal": self._handle_kanaal_status,
            "volg": self._handle_volg,
            "ontvolg": self._handle_ontvolg,
            "volgt": self._handle_volgt,
        }
        command = command.lower() if command.lower() in handlers else "help"

        # Mattermost only tells which account typed this. From here on the
        # session sees what the person behind that account may see, so no
        # handler has to filter for itself.
        person, refusal = await wie_mag(self.session, mattermost_user_id)
        if person is None and command not in _FOR_EVERYONE:
            return _ephemeral(refusal)
        await view_as(self.session, person)
        return await handlers[command](
            _Vraag(person, args.strip(), channel_id, channel_name, team_id)
        )

    async def _handle_taken(self, vraag: _Vraag) -> dict:
        """List the user's open tasks, optionally filtered by deadline."""
        today = date.today()

        stmt = (
            select(Task)
            .where(
                Task.assignee_id == vraag.person.id,
                Task.status.in_(OPEN_TASK_STATUSES),
            )
            .options(selectinload(Task.node))
            .order_by(Task.deadline.asc().nulls_last())
        )
        # Apply deadline filter.
        filter_arg = vraag.args.lower()
        if filter_arg == "vandaag":
            stmt = stmt.where(Task.deadline <= today)
        elif filter_arg == "week":
            stmt = stmt.where(Task.deadline <= today + timedelta(days=7))
        # "alles" = no deadline filter

        result = await self.session.execute(stmt)
        tasks = result.scalars().all()

        if not tasks:
            return _ephemeral("Geen open taken gevonden.")

        lines = [f"**Jouw taken** ({len(tasks)}):\n"]
        for t in tasks[:20]:
            deadline_str = (
                t.deadline.strftime("%d-%m") if t.deadline else "geen deadline"
            )
            status_icon = (
                ":red_circle:"
                if t.deadline and t.deadline < today
                else ":large_blue_circle:"
            )
            node_name = _escape_md(t.node.title) if t.node else ""
            link = app_url(task_path(t.id))
            lines.append(
                f"{status_icon} [{_escape_md(t.title)}]({link}) — {deadline_str}"
                + (f" ({node_name})" if node_name else "")
            )

        if len(tasks) > 20:
            lines.append(f"\n_...en {len(tasks) - 20} meer_")

        return _ephemeral("\n".join(lines))

    async def _handle_zoek(self, vraag: _Vraag) -> dict:
        """Full-text search in the corpus."""
        if not vraag.args:
            return _ephemeral("Gebruik: `/bouwmeester zoek <zoekterm>`")

        search_repo = SearchRepository(self.session)
        results = await search_repo.full_text_search(
            query=vraag.args, result_types=["corpus_node"], limit=10
        )

        if not results:
            return _ephemeral(
                f"Geen resultaten gevonden voor '{_escape_md(vraag.args)}'."
            )

        lines = [f"**Zoekresultaten** voor '{_escape_md(vraag.args)}':\n"]
        for r in results:
            url = app_url(r["url"])
            subtitle = f" ({_escape_md(r['subtitle'])})" if r.get("subtitle") else ""
            lines.append(f"- [{_escape_md(r['title'])}]({url}){subtitle}")

        return _ephemeral("\n".join(lines))

    async def _handle_status(self, vraag: _Vraag) -> dict:
        """Show status of a dossier (open/total task counts)."""
        if not vraag.args:
            return _ephemeral("Gebruik: `/bouwmeester status <dossiernaam>`")

        # Find dossier by title search.
        escaped_args = escape_like(vraag.args)
        stmt = (
            select(CorpusNode)
            .where(
                CorpusNode.node_type == "dossier",
                CorpusNode.title.ilike(f"%{escaped_args}%", escape="\\"),
            )
            .limit(1)
        )
        result = await self.session.execute(stmt)
        dossier = result.scalar_one_or_none()

        if not dossier:
            return _ephemeral(f"Geen dossier gevonden met '{_escape_md(vraag.args)}'.")

        # Count tasks for this dossier.
        task_stats = await self.session.execute(
            select(
                func.count(Task.id).label("total"),
                func.count(Task.id)
                .filter(Task.status.in_(OPEN_TASK_STATUSES))
                .label("open"),
            ).where(Task.node_id == dossier.id)
        )
        row = task_stats.one()

        link = app_url(node_path(dossier.id))

        return _ephemeral(
            f"**[{_escape_md(dossier.title)}]({link})**\n"
            f"- Open taken: {row.open}\n"
            f"- Totaal taken: {row.total}\n"
        )

    async def _handle_help(self, vraag: _Vraag) -> dict:
        """Show available commands."""
        return _ephemeral(
            "**Bouwmeester commando's:**\n"
            "- `/bouwmeester taken [vandaag|week|alles]` — Jouw open taken\n"
            "- `/bouwmeester zoek <term>` — Zoek in het beleid\n"
            "- `/bouwmeester status <dossier>` — Status van een dossier\n"
            "- `/bouwmeester koppel initiatief <slug-of-naam>` — "
            "koppel dit kanaal aan een initiatief\n"
            "- `/bouwmeester koppel lead <id-of-titel>` — "
            "koppel dit kanaal aan een lead\n"
            "- `/bouwmeester ontkoppel` — verwijder de kanaal-koppeling\n"
            "- `/bouwmeester kanaal` — toon de huidige koppeling\n"
            "- `/bouwmeester volg <zoekterm>` — "
            "volg een term in kamerstukken, nieuws en bekendmakingen\n"
            "- `/bouwmeester ontvolg <zoekterm>` — "
            "verwijder de term (inclusief telling)\n"
            "- `/bouwmeester volgt` — welke termen dit initiatief volgt\n"
            "- `/bouwmeester help` — Dit overzicht\n\n"
            "Je kunt mij ook gewoon een privébericht sturen met je vraag.\n"
        )

    # ---------------------------------------------------------------------
    # Kanaal-koppelen
    # ---------------------------------------------------------------------

    async def _handle_koppel(self, vraag: _Vraag) -> dict:
        """Koppel het kanaal waarin het commando staat aan initiatief/lead."""
        if not vraag.channel_id or not vraag.channel_name:
            return _ephemeral(_NO_CHANNEL)
        kind, _, query = vraag.args.partition(" ")
        kind, query = kind.lower(), query.strip()
        if kind not in (SCOPE_INITIATIEF, SCOPE_LEAD) or not query:
            return _ephemeral(
                "Gebruik: `/bouwmeester koppel initiatief <slug-of-naam>` of "
                "`/bouwmeester koppel lead <id-of-titel>`."
            )
        repo = MattermostChannelLinkRepository(self.session)
        if await repo.get_by_channel_id(vraag.channel_id) is not None:
            return _ephemeral(
                "Dit kanaal is al gekoppeld. Gebruik `/bouwmeester ontkoppel` "
                "om de bestaande koppeling te verwijderen."
            )
        thing = await self._lookup(kind, query)
        if thing is None:
            return _ephemeral(
                f"Geen {kind} gevonden voor '{_escape_md(query)}' (of geen toegang)."
            )
        if refusal := await self._may_not_change(vraag.person, kind, thing.id):
            return _ephemeral(refusal)
        # Zelfde regel als in de API (_require_lead_open): een lead met casus
        # krijgt geen eigen kanaal meer, zijn kanaal is meegegaan naar de casus.
        if kind == SCOPE_LEAD and await self.session.scalar(
            select(Casus.id).where(Casus.lead_id == thing.id).limit(1)
        ):
            return _ephemeral(
                "Uit deze lead is een casus gestart. Koppel het kanaal in "
                "Bouwmeester aan de casus."
            )
        await repo.create(
            channel_id=vraag.channel_id,
            channel_name=vraag.channel_name,
            channel_display_name=vraag.channel_name,
            team_id=vraag.team_id,
            scope_type=kind,
            scope_id=thing.id,
            created_by_id=vraag.person.id,
        )
        what = {
            SCOPE_INITIATIEF: "Nieuwe berichten worden voortaan voorgesteld als lead.",
            SCOPE_LEAD: "Berichten in dit kanaal worden notities op de lead.",
        }[kind]
        name = _escape_md(scope_name(thing))
        return _ephemeral(f":link: Kanaal gekoppeld aan {kind} **{name}**. {what}")

    async def _handle_ontkoppel(self, vraag: _Vraag) -> dict:
        if not vraag.channel_id:
            return _ephemeral(_NO_CHANNEL)
        repo = MattermostChannelLinkRepository(self.session)
        link = await repo.get_by_channel_id(vraag.channel_id)
        if link is None:
            return _ephemeral("Dit kanaal is niet gekoppeld.")
        if refusal := await self._may_not_change(
            vraag.person, link.scope_type, link.scope_id
        ):
            return _ephemeral(refusal)
        if link.scope_type == SCOPE_CASUS:
            await log_casuskanaal(
                self.session,
                vraag.person,
                "casus.kanaal_ontkoppeld",
                link,
                via="mattermost",
            )
        await repo.delete(link)
        return _ephemeral(":wastebasket: Koppeling verwijderd.")

    async def _may_not_change(
        self, person: Person, scope_type: str, scope_id: UUID
    ) -> str | None:
        """The rule of the API, as what to say when it refuses."""
        perm_ctx = await build_permission_context(self.session, person)
        try:
            await require_can_change_channel(
                self.session, perm_ctx, person, scope_type, scope_id
            )
        except HTTPException as exc:
            if exc.status_code == status.HTTP_404_NOT_FOUND:
                return _NOT_YOURS.format(scope_type)
            return f"{exc.detail}."
        return None

    async def _handle_kanaal_status(self, vraag: _Vraag) -> dict:
        if not vraag.channel_id:
            return _ephemeral(_NO_CHANNEL)
        link = await MattermostChannelLinkRepository(self.session).get_by_channel_id(
            vraag.channel_id
        )
        if link is None:
            return _ephemeral(
                "Dit kanaal is niet gekoppeld. Gebruik "
                "`/bouwmeester koppel initiatief|lead <…>` om te koppelen."
            )
        # In Mattermost kan iedereen een open kanaal in, dus de naam is alleen
        # voor wie dit in Bouwmeester ook ziet.
        thing = vraag.person and await scope_of(
            self.session, link.scope_type, link.scope_id
        )
        if thing is None:
            return _ephemeral(_NOT_YOURS.format(link.scope_type))
        switches = " · ".join(
            f"{_SWITCH_NAMES[name]}: {'aan' if getattr(link, name) else 'uit'}"
            for name in SWITCHES[link.scope_type]
        )
        return _ephemeral(
            f":link: Gekoppeld aan {link.scope_type} "
            f"**{_escape_md(scope_name(thing))}**. {switches}"
        )

    async def _resolve_abonnement_scope(self, vraag: _Vraag, *, change: bool):
        """Namens welk initiatief of welke lead dit kanaal zoektermen beheert.

        Geeft (koppeling, naam, foutmelding). De scope komt uit de
        kanaalkoppeling, zodat een zoekterm bij het initiatief hoort en niet
        bij het kanaal: kanalen worden ontkoppeld, initiatieven niet.
        """
        if not vraag.channel_id:
            return None, "", _NO_CHANNEL
        link = await MattermostChannelLinkRepository(self.session).get_by_channel_id(
            vraag.channel_id
        )
        if link is None:
            return (
                None,
                "",
                "Dit kanaal is nog niet gekoppeld. Gebruik eerst "
                "`/bouwmeester koppel initiatief <naam>`; de zoektermen "
                "horen bij het initiatief, niet bij het kanaal.",
            )
        if link.scope_type == SCOPE_CASUS:
            return (
                None,
                "",
                "Dit kanaal hangt aan een casus. Zoektermen horen bij een "
                "initiatief; volg ze in het kanaal van het initiatief.",
            )
        # In het kanaal zitten is niet hetzelfde als het initiatief mogen zien.
        thing = await scope_of(self.session, link.scope_type, link.scope_id)
        if thing is None:
            return None, "", _NOT_YOURS.format(link.scope_type)
        if change and (
            refusal := await self._may_not_change(
                vraag.person, link.scope_type, link.scope_id
            )
        ):
            return None, "", refusal
        return link, scope_name(thing), ""

    async def _handle_volg(self, vraag: _Vraag) -> dict:
        """Voeg een zoekterm toe aan het initiatief achter dit kanaal."""
        link, naam, fout = await self._resolve_abonnement_scope(vraag, change=True)
        if fout:
            return _ephemeral(fout)

        term = vraag.args.strip().strip('"').strip()
        if not term:
            return _ephemeral(
                "Gebruik: `/bouwmeester volg <zoekterm>`, bijvoorbeeld "
                "`/bouwmeester volg Nederlandse Digitale Dienst`."
            )
        if len(term) < 3:
            return _ephemeral(
                "Een zoekterm van minder dan drie tekens levert te veel ruis op."
            )

        repo = ParlementairAbonnementRepository(self.session)
        bestaand = await repo.get_by_term(link.scope_type, link.scope_id, term)
        if bestaand is not None:
            if not bestaand.actief:
                bestaand.actief = True
                await self.session.commit()
                return _ephemeral(f":mag: **{_escape_md(bestaand.term)}** weer actief.")
            return _ephemeral(f"**{_escape_md(bestaand.term)}** wordt al gevolgd.")

        abonnement = await repo.create(
            scope_type=link.scope_type,
            scope_id=link.scope_id,
            term=term,
            # Meerdere woorden worden als frase gezocht. Een ongequote
            # meerwoordsterm OR't de woorden en levert willekeurige
            # treffers op; dat is bijna nooit de bedoeling.
            is_frase=True,
            created_by_id=vraag.person.id,
        )
        await self.session.commit()

        return _ephemeral(
            f":mag: **{_escape_md(abonnement.term)}** wordt nu gevolgd voor "
            f"**{_escape_md(naam)}**. Nieuwe kamerstukken, nieuws en "
            "bekendmakingen met deze term verschijnen in dit kanaal. Bestaande "
            "stukken van voor nu worden niet opnieuw gemeld."
        )

    async def _handle_ontvolg(self, vraag: _Vraag) -> dict:
        link, naam, fout = await self._resolve_abonnement_scope(vraag, change=True)
        if fout:
            return _ephemeral(fout)

        term = vraag.args.strip().strip('"').strip()
        if not term:
            return _ephemeral("Gebruik: `/bouwmeester ontvolg <zoekterm>`.")

        repo = ParlementairAbonnementRepository(self.session)
        abonnement = await repo.get_by_term(link.scope_type, link.scope_id, term)
        if abonnement is None:
            return _ephemeral(
                f"**{_escape_md(term)}** wordt niet gevolgd. "
                "`/bouwmeester volgt` toont wat er wel staat."
            )
        bewaard = abonnement.term
        await repo.delete(abonnement)
        await self.session.commit()
        return _ephemeral(
            f":wastebasket: **{_escape_md(bewaard)}** verwijderd, inclusief "
            "de telling. Wil je hem alleen tijdelijk stilzetten, gebruik "
            "dan de pauzeknop op de initiatief-pagina."
        )

    async def _handle_volgt(self, vraag: _Vraag) -> dict:
        """Toon de zoektermen van dit initiatief, met wat ze opleveren."""
        link, naam, fout = await self._resolve_abonnement_scope(vraag, change=False)
        if fout:
            return _ephemeral(fout)

        repo = ParlementairAbonnementRepository(self.session)
        abonnementen = await repo.list_for_scope(link.scope_type, link.scope_id)

        if not abonnementen:
            return _ephemeral(
                f"**{_escape_md(naam)}** volgt nog geen zoektermen. "
                "Voeg er een toe met `/bouwmeester volg <zoekterm>`."
            )

        tellingen = await repo.telling_per_abonnement(link.scope_type, link.scope_id)
        regels = [f"**Zoektermen voor {_escape_md(naam)}**", ""]
        regels.append("| Term | Treffers | Weggeklikt | Laatste |")
        regels.append("|---|---:|---:|---|")
        for a in abonnementen:
            laatste = (
                a.laatste_treffer_op.strftime("%d-%m-%Y")
                if a.laatste_treffer_op
                else "—"
            )
            term = _escape_md(a.term)
            if not a.actief:
                term = f"~~{term}~~"
            regels.append(
                f"| {term} | {tellingen.get(a.id, 0)} | "
                f"{a.weggeklikt_totaal} | {laatste} |"
            )
        regels.append("")
        regels.append(
            "_Een term die niets oplevert is niet per se fout; een term die "
            "vaak wordt weggeklikt is te breed._"
        )
        return _ephemeral("\n".join(regels))

    async def _lookup(self, kind: str, query: str) -> Initiatief | Lead | None:
        """An initiatief by slug or name, a lead by id or title."""
        model, field = SCOPES[kind]
        like = getattr(model, field).ilike(f"%{escape_like(query)}%", escape="\\")
        if kind == SCOPE_INITIATIEF:
            match = or_(Initiatief.slug == query, like)
        else:
            try:
                match = Lead.id == UUID(query)
            except ValueError:
                match = like
        return await self.session.scalar(select(model).where(match).limit(1))

    # ---------------------------------------------------------------------------
    # Reaction-driven actions on suggested-lead bot-replies
    # ---------------------------------------------------------------------------

    async def handle_action(
        self, mattermost_user_id: str, action: str, context: dict
    ) -> dict:
        """Handle a reaction-triggered action on a suggested-lead bot-reply.

        Returns ``{"ephemeral_text": "..."}`` voor in-line feedback. Sinds
        we van interactive buttons naar emoji-reactions zijn geswitcht
        wordt deze method alleen nog vanuit
        ``MattermostWebsocketService._dispatch_reaction_added`` aangeroepen,
        en is de keyset beperkt tot suggested-lead approvals.
        """
        result = await self._run_action(mattermost_user_id, action, context)
        if (text := result.get("ephemeral_text")) in _REFUSALS:
            await self._tell_privately(mattermost_user_id, text)
        return result

    async def _tell_privately(self, mattermost_user_id: str, text: str) -> None:
        """A reaction gets no answer of its own, so a refusal goes in a direct
        message: otherwise the check mark seems to have worked."""
        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            if not await service.is_enabled():
                return
            channel_id = await service.dm_channel(mattermost_user_id)
            if channel_id:
                await service.send_channel_message(channel_id, text)
        except Exception:
            logger.exception("Kon de weigering niet in een privébericht melden")
        finally:
            await service.close()

    async def _run_action(
        self, mattermost_user_id: str, action: str, context: dict
    ) -> dict:
        handlers = {
            "create_lead_from_suggestion": self._create_lead,
            "link_lead_to_suggestion": self._link_lead,
            "update_lead_from_suggestion": partial(
                self._link_lead, set_next_action=True
            ),
            "reject_suggestion": self._reject,
        }
        if action not in handlers:
            return _action_msg("Onbekende actie.")
        mapping = await self.repo.get_by_mattermost_user_id(mattermost_user_id)
        if mapping is None:
            return _action_msg(_NOT_LINKED)
        suggested = await self._lock_suggestion(context)
        if isinstance(suggested, dict):
            return suggested
        if suggested.status != "pending":
            return _action_msg("Deze suggestie is al verwerkt.")
        if not await self._has_initiatief_access(
            mapping.person_id, suggested.initiatief_id
        ):
            return _action_msg(_NO_ACCESS)
        return await handlers[action](mapping.person_id, suggested)

    # ------------------------------------------------------------------
    # Suggested-lead approval
    # ------------------------------------------------------------------

    async def _create_lead(self, person_id: UUID, suggested: SuggestedLead) -> dict:
        """Make the lead of a card."""

        await self._add_later_replies(suggested)
        fields = suggested.proposed_fields or {}
        day = fields.get("next_action_date")
        lead = Lead(
            title=suggested.proposed_title or "Nieuwe lead vanuit Mattermost",
            description="\n\n".join(
                filter(
                    None,
                    (
                        suggested.proposed_description,
                        f"Contactpersoon: {fields['contact']}"
                        if fields.get("contact")
                        else None,
                    ),
                )
            )
            or None,
            initiatief_id=suggested.initiatief_id,
            stage="inbox",
            organization=fields.get("organization"),
            next_action=fields.get("next_action"),
            next_action_date=date.fromisoformat(day) if day else None,
            raw_intake_text=suggested.raw_text,
            brought_by_id=person_id,
        )
        self.session.add(lead)
        await self.session.flush()
        await self.session.refresh(lead)

        # Eerste activiteit: het oorspronkelijke MM-bericht.
        self._add_note(lead, person_id, suggested)

        self._mark_reviewed(suggested, person_id, status="approved_new")
        suggested.approved_lead_id = lead.id
        await self.session.flush()
        missed = await self._attach_files(lead.id, fields)

        await self._update_thread_post(
            suggested,
            text=f":white_check_mark: Lead aangemaakt: {_bold_link(lead)}{missed}",
            color="#22C55E",
        )
        return _action_msg("Lead aangemaakt in Bouwmeester.")

    async def _link_lead(
        self,
        person_id: UUID,
        suggested: SuggestedLead,
        *,
        set_next_action: bool = False,
    ) -> dict:
        """Put the message of a card on the lead it was recognized as.

        Met ``set_next_action`` komt ook de volgende actie van het kaartje op
        de lead, behalve als iemand die intussen al wijzigde."""
        if suggested.match_existing_lead_id is None:
            return _action_msg(
                "Geen kandidaat-lead bekend. Maak een nieuwe lead aan of negeer."
            )

        lead = await self.session.get(Lead, suggested.match_existing_lead_id)
        if lead is None:
            return _action_msg("De gekoppelde lead bestaat niet meer.")
        # Verifieer dat de lead nog bij hetzelfde initiatief hoort — voorkomt
        # cross-initiatief-leak via een geknoeide context of LLM-suggestie.
        if lead.initiatief_id != suggested.initiatief_id:
            return _action_msg("Lead hoort niet bij dit initiatief.")
        await self._add_later_replies(suggested)

        self._add_note(lead, person_id, suggested)

        outcome = ""
        fields = suggested.proposed_fields or {}
        if set_next_action and fields.get("next_action"):
            outcome = await self._set_next_action(lead, fields, person_id)

        self._mark_reviewed(suggested, person_id, status="approved_linked")
        suggested.approved_lead_id = lead.id
        await self.session.flush()
        missed = await self._attach_files(lead.id, fields)

        await self._update_thread_post(
            suggested,
            text=f":link: Gekoppeld aan lead {_bold_link(lead)}{outcome}{missed}",
            color="#3B82F6",
        )
        return _action_msg("Bericht gekoppeld als notitie aan de lead.")

    def _add_note(self, lead: Lead, person_id: UUID, suggested: SuggestedLead) -> None:
        self.session.add(
            LeadActivity(
                lead_id=lead.id,
                author_id=person_id,
                content=suggested.raw_text or "",
                activity_type="note",
                metadata_={
                    "source": "mattermost",
                    "mm_post_id": suggested.source_post_id,
                    "mm_channel_id": suggested.source_channel_id,
                },
            )
        )

    async def _add_later_replies(self, suggested) -> None:
        """What was said in the thread since the card: often the context."""
        from bouwmeester.services.mattermost_ingest_service import (
            MattermostIngestService,
        )
        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            if not await service.is_enabled():
                return
            bot_user_id, _ = await service.get_bot_identity()
            source = await service.get_post(suggested.source_post_id)
        except Exception:
            logger.warning("Kon de draad van een voorstel niet ophalen", exc_info=True)
            return
        finally:
            await service.close()
        since = (source or {}).get("create_at")
        if not bot_user_id or not since:
            return
        later = await MattermostIngestService(
            self.session, bot_user_id=bot_user_id
        )._thread_transcript(
            suggested.source_root_id or suggested.source_post_id, {}, after=since
        )
        if later:
            suggested.raw_text = (
                f"{suggested.raw_text or ''}\n\nLater in de draad:\n\n{later}"
            )[:50_000]

    async def _attach_files(self, lead_id: UUID, fields: dict) -> str:
        """Hang de bestanden bij het bericht aan de lead; zegt wat niet meekwam."""
        from bouwmeester.models.lead_attachment import LeadAttachment
        from bouwmeester.services.mattermost_ingest_service import (
            MattermostIngestService,
        )
        from bouwmeester.services.mattermost_service import MattermostService

        post_ids = fields.get("file_posts") or []
        if not post_ids:
            return ""
        expected = 0
        refs: list[str] = []
        complete = True
        service = MattermostService(self.session)
        try:
            for post_id in post_ids:
                try:
                    post = await service.get_post(post_id)
                except Exception:
                    logger.warning("Kon bericht %s niet ophalen", post_id)
                    post = None
                if post is None:
                    complete = False
                    continue
                ids = post.get("file_ids") or []
                expected += len(ids)
                refs += [f"{post_id}:{file_id}" for file_id in ids]
                await MattermostIngestService(self.session)._ingest_post_files(
                    lead_id=lead_id, post=post, post_id=post_id
                )
        finally:
            await service.close()
        attached = await self.session.scalar(
            select(func.count(LeadAttachment.id)).where(
                LeadAttachment.lead_id == lead_id, LeadAttachment.source_ref.in_(refs)
            )
        )
        if complete and attached == expected:
            return ""
        return "\n_Niet elk bestand kon mee als bijlage._"

    async def _set_next_action(self, lead: Lead, fields: dict, person_id: UUID) -> str:
        """Zet de volgende actie van het kaartje op de lead; zegt wat het werd."""
        from bouwmeester.services.activity_service import log_activity
        from bouwmeester.services.mattermost_ingest_service import current_next_action

        await self.session.refresh(lead, with_for_update=True)
        if current_next_action(lead) != fields.get("was"):
            return (
                ". De volgende actie is intussen door iemand anders gewijzigd en "
                "heb ik zo gelaten."
            )
        day = fields.get("next_action_date")
        lead.next_action = fields["next_action"]
        lead.next_action_date = date.fromisoformat(day) if day else None
        await self.session.flush()
        await log_activity(
            self.session,
            await self.session.get(Person, person_id),
            None,
            "lead.updated",
            details={"lead_id": str(lead.id), "title": lead.title},
        )
        return ", met de volgende actie erbij"

    async def _reject(self, person_id: UUID, suggested: SuggestedLead) -> dict:
        self._mark_reviewed(suggested, person_id, status="rejected")
        await self.session.flush()

        await self._update_thread_post(
            suggested,
            text=":no_entry_sign: Suggestie genegeerd.",
            color="#94A3B8",
        )
        return _action_msg("Suggestie genegeerd.")

    @staticmethod
    def _mark_reviewed(suggested, person_id: UUID, *, status: str) -> None:
        suggested.status = status
        suggested.review_source = "mattermost"
        suggested.reviewed_by_id = person_id
        suggested.reviewed_at = datetime.now(UTC)

    async def _lock_suggestion(self, context: dict):
        """Lock-and-load: voorkomt dat twee gelijktijdige knop-clicks tegelijk
        twee Lead-records aanmaken. ``with_for_update`` blokkeert tot de
        andere transactie commit/rollback doet, en daarna leest de tweede
        de bijgewerkte status (pending → approved_*) en valt netjes om in
        "Deze suggestie is al verwerkt."""
        sid_str = context.get("suggested_lead_id")
        if not sid_str:
            return _action_msg("Geen suggestie-id meegegeven.")
        try:
            sid = UUID(sid_str)
        except (ValueError, AttributeError):
            return _action_msg("Ongeldig suggestie-id.")
        stmt = select(SuggestedLead).where(SuggestedLead.id == sid).with_for_update()
        suggested = (await self.session.execute(stmt)).scalar_one_or_none()
        if suggested is None:
            return _action_msg("Suggestie niet gevonden.")
        return suggested

    async def _has_initiatief_access(
        self, person_id: UUID, initiatief_id: UUID
    ) -> bool:
        person = await self.session.get(Person, person_id)
        if not could_log_in_now(person):
            return False
        ctx = await build_initiatief_context(self.session, person)
        return ctx.is_admin or initiatief_id in ctx.visible_initiatief_ids

    async def _update_thread_post(self, suggested, *, text: str, color: str) -> None:
        if not suggested.mm_thread_post_id:
            return
        from bouwmeester.services.mattermost_service import MattermostService

        service = MattermostService(self.session)
        try:
            if not await service.is_enabled():
                return
            ok = await service.update_post(
                suggested.mm_thread_post_id,
                text,
                props={
                    "attachments": [
                        {
                            "color": color,
                            "text": text,
                            "footer": "Bouwmeester · suggestie verwerkt",
                        }
                    ]
                },
            )
            if not ok:
                logger.warning(
                    "Update van thread-post %s gaf geen success terug",
                    suggested.mm_thread_post_id,
                )
        finally:
            await service.close()


def _ephemeral(text: str) -> dict:
    """Slash-command response — alleen zichtbaar voor de uitvoerder.

    Mattermost interpreteert ``response_type: ephemeral`` voor
    slash-commando's. Voor button-action responses verwacht MM een ander
    veld (``ephemeral_text``); gebruik daarvoor :func:`_action_msg`.
    """
    return {"response_type": "ephemeral", "text": text}


def _bold_link(lead: Lead) -> str:
    return f"**{lead_link(lead.id, lead.title)}**"


def _action_msg(text: str) -> dict:
    """Interactive button action response — alleen zichtbaar voor de klikker."""
    return {"ephemeral_text": text}
