"""Handlers for Mattermost slash commands and interactive button actions."""

import logging
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.config import get_settings
from bouwmeester.core.initiatief_context import build_initiatief_context
from bouwmeester.core.personal_api_key import could_log_in_now
from bouwmeester.core.query_utils import escape_like
from bouwmeester.core.visibility import view_as
from bouwmeester.core.whitelist import refresh_whitelist_cache
from bouwmeester.models.casus import Casus
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_CASUS,
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
)
from bouwmeester.models.person import Person
from bouwmeester.models.task import Task
from bouwmeester.repositories.mattermost_channel_link import (
    MattermostChannelLinkRepository,
)
from bouwmeester.repositories.mattermost_user import MattermostUserRepository
from bouwmeester.repositories.parlementair_abonnement import (
    ParlementairAbonnementRepository,
)
from bouwmeester.repositories.search import SearchRepository
from bouwmeester.repositories.task import apply_casus_filter
from bouwmeester.services.mattermost_utils import escape_mattermost_md as _escape_md

logger = logging.getLogger(__name__)


_ONLY_VIEWING = "Je mag dit alleen bekijken in Bouwmeester, niet wijzigen."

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


@dataclass
class _ChannelCtx:
    channel_id: str | None
    channel_name: str | None
    team_id: str | None


class MattermostSlashService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = MattermostUserRepository(session)

    async def _resolve_person_id(self, mattermost_user_id: str) -> UUID | None:
        """Resolve a Mattermost user ID to a Bouwmeester person ID."""
        mapping = await self.repo.get_by_mattermost_user_id(mattermost_user_id)
        return mapping.person_id if mapping else None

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
        parts = command_text.split(maxsplit=1)
        subcommand = parts[0].lower() if parts else "help"
        args = parts[1].strip() if len(parts) > 1 else ""

        ch_ctx = _ChannelCtx(channel_id, channel_name, team_id)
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

        # Mattermost only tells which account typed this. From here on the
        # session sees what the person behind that account may see.
        person_id = await self._resolve_person_id(mattermost_user_id)
        person = await self.session.get(Person, person_id) if person_id else None
        if person is not None:
            # A linked account outlives the right to use the app. Read the
            # whitelist as it is now: this process may hold an old copy.
            await refresh_whitelist_cache(self.session)
            if not could_log_in_now(person):
                return _ephemeral(
                    "Je hebt nu geen toegang tot Bouwmeester, of je hebt er een "
                    "tijd niet ingelogd. Log eerst in op Bouwmeester."
                )
        await view_as(self.session, person)

        handler = handlers.get(subcommand, self._handle_help)
        return await handler(mattermost_user_id, args, ch_ctx)

    async def _handle_taken(
        self, mattermost_user_id: str, args: str, _ch: _ChannelCtx
    ) -> dict:
        """List the user's open tasks, optionally filtered by deadline."""
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _ephemeral(
                "Je Mattermost-account is niet gekoppeld aan Bouwmeester. "
                "Ga naar Instellingen in Bouwmeester om te koppelen."
            )

        today = date.today()

        stmt = (
            select(Task)
            .where(
                Task.assignee_id == person_id,
                Task.status.in_(["open", "in_progress"]),
            )
            .options(selectinload(Task.node))
            .order_by(Task.deadline.asc().nulls_last())
        )
        # Casustaken alleen binnen de zichtbare initiatieven, zoals /tasks/my:
        # wie uit een initiatief is gehaald, ziet zijn casustaken ook hier niet.
        person = await self.session.get(Person, person_id)
        init_ctx = await build_initiatief_context(self.session, person)
        stmt = apply_casus_filter(stmt, init_ctx)

        # Apply deadline filter.
        filter_arg = args.lower() if args else "alles"
        if filter_arg == "vandaag":
            stmt = stmt.where(Task.deadline <= today)
        elif filter_arg == "week":
            stmt = stmt.where(Task.deadline <= today + timedelta(days=7))
        # "alles" = no deadline filter

        result = await self.session.execute(stmt)
        tasks = result.scalars().all()

        if not tasks:
            return _ephemeral("Geen open taken gevonden.")

        frontend_url = get_settings().FRONTEND_URL.rstrip("/")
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
            link = f"{frontend_url}/tasks?task={t.id}"
            lines.append(
                f"{status_icon} [{_escape_md(t.title)}]({link}) — {deadline_str}"
                + (f" ({node_name})" if node_name else "")
            )

        if len(tasks) > 20:
            lines.append(f"\n_...en {len(tasks) - 20} meer_")

        return _ephemeral("\n".join(lines))

    async def _handle_zoek(
        self, mattermost_user_id: str, args: str, _ch: _ChannelCtx
    ) -> dict:
        """Full-text search in the corpus."""
        if not args:
            return _ephemeral("Gebruik: `/bouwmeester zoek <zoekterm>`")

        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _ephemeral(
                "Je account is niet gekoppeld. Ga naar Instellingen in Bouwmeester."
            )

        search_repo = SearchRepository(self.session)
        results = await search_repo.full_text_search(
            query=args, result_types=["corpus_node"], limit=10
        )

        if not results:
            return _ephemeral(f"Geen resultaten gevonden voor '{_escape_md(args)}'.")

        frontend_url = get_settings().FRONTEND_URL.rstrip("/")
        lines = [f"**Zoekresultaten** voor '{_escape_md(args)}':\n"]
        for r in results:
            url = f"{frontend_url}{r['url']}"
            subtitle = f" ({_escape_md(r['subtitle'])})" if r.get("subtitle") else ""
            lines.append(f"- [{_escape_md(r['title'])}]({url}){subtitle}")

        return _ephemeral("\n".join(lines))

    async def _handle_status(
        self, mattermost_user_id: str, args: str, _ch: _ChannelCtx
    ) -> dict:
        """Show status of a dossier (open/total task counts)."""
        if not args:
            return _ephemeral("Gebruik: `/bouwmeester status <dossiernaam>`")

        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _ephemeral(
                "Je account is niet gekoppeld. Ga naar Instellingen in Bouwmeester."
            )

        # Find dossier by title search.
        escaped_args = escape_like(args)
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
            return _ephemeral(f"Geen dossier gevonden met '{_escape_md(args)}'.")

        # Count tasks for this dossier.
        from sqlalchemy import func

        task_stats = await self.session.execute(
            select(
                func.count(Task.id).label("total"),
                func.count(Task.id)
                .filter(Task.status.in_(["open", "in_progress"]))
                .label("open"),
            ).where(Task.node_id == dossier.id)
        )
        row = task_stats.one()

        frontend_url = get_settings().FRONTEND_URL.rstrip("/")
        link = f"{frontend_url}/nodes/{dossier.id}"

        return _ephemeral(
            f"**[{_escape_md(dossier.title)}]({link})**\n"
            f"- Open taken: {row.open}\n"
            f"- Totaal taken: {row.total}\n"
        )

    async def _handle_help(
        self, mattermost_user_id: str, args: str, _ch: _ChannelCtx
    ) -> dict:
        """Show available commands."""
        return _ephemeral(
            "**Bouwmeester commando's:**\n"
            "- `/bouwmeester taken [vandaag|week|alles]` — Jouw open taken\n"
            "- `/bouwmeester zoek <term>` — Zoek in het corpus\n"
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
            "Staat de assistent aan, dan kun je mij ook gewoon een privébericht "
            "sturen met je vraag.\n"
        )

    # ---------------------------------------------------------------------
    # Kanaal-koppelen
    # ---------------------------------------------------------------------

    async def _handle_koppel(
        self, mattermost_user_id: str, args: str, ch: _ChannelCtx
    ) -> dict:
        """Koppel het kanaal waarin het commando staat aan initiatief/lead."""
        if not ch.channel_id or not ch.channel_name:
            return _ephemeral("Ik kan dit kanaal niet bepalen vanuit het commando.")
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _ephemeral(
                "Je Mattermost-account is niet gekoppeld aan Bouwmeester. "
                "Ga naar Instellingen om te koppelen."
            )

        parts = args.split(maxsplit=1)
        if len(parts) < 2:
            return _ephemeral(
                "Gebruik: `/bouwmeester koppel initiatief <slug-of-naam>` of "
                "`/bouwmeester koppel lead <id-of-titel>`."
            )
        kind = parts[0].lower()
        query = parts[1].strip()
        if kind not in ("initiatief", "lead"):
            return _ephemeral("Eerste argument moet `initiatief` of `lead` zijn.")

        link_repo = MattermostChannelLinkRepository(self.session)
        existing = await link_repo.get_by_channel_id(ch.channel_id)
        if existing is not None:
            return _ephemeral(
                "Dit kanaal is al gekoppeld. Gebruik `/bouwmeester ontkoppel` "
                "om de bestaande koppeling te verwijderen."
            )

        if kind == "initiatief":
            target = await self._lookup_initiatief(query, person_id)
            if target is None:
                return _ephemeral(
                    f"Geen initiatief gevonden voor '{_escape_md(query)}' "
                    "(of geen toegang)."
                )
            if not await self._may_change(person_id, SCOPE_INITIATIEF, target.id):
                return _ephemeral(_ONLY_VIEWING)
            await link_repo.create(
                channel_id=ch.channel_id,
                channel_name=ch.channel_name,
                channel_display_name=ch.channel_name,
                team_id=ch.team_id,
                scope_type=SCOPE_INITIATIEF,
                scope_id=target.id,
                auto_note_enabled=False,
                suggest_leads_enabled=True,
                created_by_id=person_id,
            )
            return _ephemeral(
                f":link: Kanaal gekoppeld aan **{_escape_md(target.naam)}**. "
                "Nieuwe berichten worden voortaan voorgesteld als lead."
            )

        target_lead = await self._lookup_lead(query, person_id)
        if target_lead is None:
            return _ephemeral(
                f"Geen lead gevonden voor '{_escape_md(query)}' (of geen toegang)."
            )
        # Zelfde regel als in de API (_require_lead_open): een lead met casus
        # krijgt geen eigen kanaal meer, zijn kanaal is meegegaan naar de casus.
        heeft_casus = (
            await self.session.execute(
                select(Casus.id).where(Casus.lead_id == target_lead.id).limit(1)
            )
        ).first()
        if heeft_casus is not None:
            return _ephemeral(
                "Uit deze lead is een casus gestart. Koppel het kanaal in "
                "Bouwmeester aan de casus."
            )
        await link_repo.create(
            channel_id=ch.channel_id,
            channel_name=ch.channel_name,
            channel_display_name=ch.channel_name,
            team_id=ch.team_id,
            scope_type=SCOPE_LEAD,
            scope_id=target_lead.id,
            auto_note_enabled=True,
            suggest_leads_enabled=False,
            created_by_id=person_id,
        )
        return _ephemeral(
            f":link: Kanaal gekoppeld aan lead **{_escape_md(target_lead.title)}**. "
            "Berichten in dit kanaal worden notities op de lead."
        )

    async def _handle_ontkoppel(
        self, mattermost_user_id: str, args: str, ch: _ChannelCtx
    ) -> dict:
        if not ch.channel_id:
            return _ephemeral("Ik kan dit kanaal niet bepalen.")
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _ephemeral("Je account is niet gekoppeld.")

        link_repo = MattermostChannelLinkRepository(self.session)
        link = await link_repo.get_by_channel_id(ch.channel_id)
        if link is None:
            return _ephemeral("Dit kanaal is niet gekoppeld.")
        if link.scope_type == SCOPE_CASUS and not await self._mag_casuskanaal_beheren(
            link.scope_id, person_id
        ):
            return _ephemeral(
                "Het kanaal van een casus ontkoppelt een bijdrager of eigenaar "
                "van het initiatief, of de trekker."
            )
        if link.scope_type != SCOPE_CASUS and not await self._may_change(
            person_id, link.scope_type, link.scope_id
        ):
            return _ephemeral(_ONLY_VIEWING)
        if link.scope_type == SCOPE_CASUS:
            from bouwmeester.services.activity_service import log_activity

            await log_activity(
                self.session,
                None,
                person_id,
                "casus.kanaal_ontkoppeld",
                details={
                    "casus_id": str(link.scope_id),
                    "channel_id": link.channel_id,
                    "kanaal": link.channel_display_name,
                    "via": "mattermost",
                },
            )
        await link_repo.delete(link)
        return _ephemeral(":wastebasket: Koppeling verwijderd.")

    async def _may_change(
        self, person_id: UUID, scope_type: str, scope_id: UUID
    ) -> bool:
        """The rule of the API: on an initiatief a viewer changes nothing, a
        lead is for everyone who sees it (which the caller checked)."""
        if scope_type != SCOPE_INITIATIEF:
            return True
        from fastapi import HTTPException

        from bouwmeester.core.authority import require_can_change_initiatief_work
        from bouwmeester.core.permissions import build_permission_context

        person = await self.session.get(Person, person_id)
        if person is None:
            return False
        perm_ctx = await build_permission_context(self.session, person)
        try:
            await require_can_change_initiatief_work(
                self.session, perm_ctx, person, scope_id
            )
        except HTTPException:
            return False
        return True

    async def _mag_casuskanaal_beheren(self, casus_id: UUID, person_id: UUID) -> bool:
        """Zelfde regel als in de API: het initiatief zien, en de casus mogen
        wijzigen (bijdrager, eigenaar of trekker)."""
        from fastapi import HTTPException

        from bouwmeester.core.authority import require_can_change_casus
        from bouwmeester.core.initiatief_context import build_initiatief_context
        from bouwmeester.core.permissions import build_permission_context
        from bouwmeester.models.person import Person

        casus = await self.session.get(Casus, casus_id)
        person = await self.session.get(Person, person_id)
        if casus is None or person is None:
            return False
        perm_ctx = await build_permission_context(self.session, person)
        ctx = await build_initiatief_context(self.session, person, perm_ctx=perm_ctx)
        if (
            not ctx.is_admin
            and casus.initiatief_id is not None
            and casus.initiatief_id not in ctx.visible_initiatief_ids
        ):
            return False
        try:
            await require_can_change_casus(self.session, perm_ctx, person, casus)
        except HTTPException:
            return False
        return True

    async def _handle_kanaal_status(
        self, mattermost_user_id: str, args: str, ch: _ChannelCtx
    ) -> dict:
        if not ch.channel_id:
            return _ephemeral("Ik kan dit kanaal niet bepalen.")
        link_repo = MattermostChannelLinkRepository(self.session)
        link = await link_repo.get_by_channel_id(ch.channel_id)
        if link is None:
            return _ephemeral(
                "Dit kanaal is niet gekoppeld. Gebruik "
                "`/bouwmeester koppel initiatief|lead <…>` om te koppelen."
            )
        if link.scope_type == SCOPE_INITIATIEF:
            init = await self.session.get(Initiatief, link.scope_id)
            if init is None:
                return _ephemeral(
                    "Dit kanaal hangt aan een initiatief in Bouwmeester waar je "
                    "geen toegang toe hebt."
                )
            naam = init.naam
            return _ephemeral(
                f":link: Gekoppeld aan initiatief **{_escape_md(naam)}**. "
                f"Auto-note: {'aan' if link.auto_note_enabled else 'uit'} · "
                f"Suggesties: {'aan' if link.suggest_leads_enabled else 'uit'} · "
                f"Stand-up volgen: {'aan' if link.standup_enabled else 'uit'}"
            )
        if link.scope_type == SCOPE_CASUS:
            # Een casus is vertrouwelijker dan een lead: alleen wie hem in
            # Bouwmeester mag zien, krijgt de titel. In Mattermost kan
            # iedereen een open kanaal joinen, en een lead-kanaal dat
            # meeverhuisde kan open zijn.
            person_id = await self._resolve_person_id(mattermost_user_id)
            if not person_id or not await self._mag_scope_zien(link, person_id):
                return _ephemeral(
                    "Dit kanaal hangt aan een casus in Bouwmeester waar je "
                    "geen toegang toe hebt."
                )
            casus = await self.session.get(Casus, link.scope_id)
            titel = casus.title if casus else str(link.scope_id)
            return _ephemeral(
                f":link: Gekoppeld aan casus **{_escape_md(titel)}**. "
                f"Voortgang: {'aan' if link.casus_updates_enabled else 'uit'}"
            )
        lead = await self.session.get(Lead, link.scope_id)
        if lead is None:
            return _ephemeral(
                "Dit kanaal hangt aan een lead in Bouwmeester waar je geen "
                "toegang toe hebt."
            )
        titel = lead.title
        return _ephemeral(
            f":link: Gekoppeld aan lead **{_escape_md(titel)}**. "
            f"Auto-note: {'aan' if link.auto_note_enabled else 'uit'} · "
            f"Suggesties: {'aan' if link.suggest_leads_enabled else 'uit'}"
        )

    async def _resolve_abonnement_scope(
        self, mattermost_user_id: str, ch: _ChannelCtx
    ) -> tuple[UUID | None, object, str]:
        """Bepaal namens welk initiatief/lead dit kanaal abonnementen beheert.

        Geeft (person_id, link, foutmelding) terug; bij een fout is `link`
        None en draagt de string de reden. De scope komt uit de bestaande
        kanaalkoppeling, zodat een abonnement bij het initiatief hoort en
        niet bij het kanaal: kanalen worden ontkoppeld, initiatieven niet.
        """
        if not ch.channel_id:
            return None, None, "Ik kan dit kanaal niet bepalen vanuit het commando."
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return (
                None,
                None,
                "Je Mattermost-account is niet gekoppeld aan Bouwmeester. "
                "Ga naar Instellingen om te koppelen.",
            )
        link_repo = MattermostChannelLinkRepository(self.session)
        link = await link_repo.get_by_channel_id(ch.channel_id)
        if link is None:
            return (
                person_id,
                None,
                "Dit kanaal is nog niet gekoppeld. Gebruik eerst "
                "`/bouwmeester koppel initiatief <naam>`; de zoektermen "
                "horen bij het initiatief, niet bij het kanaal.",
            )
        # Een casuskanaal krijgt alleen de voortgang van de casus. Zonder
        # deze regel kwam er een abonnement op de casus, en behandelden de
        # checks hieronder hem als lead.
        if link.scope_type == SCOPE_CASUS:
            return (
                person_id,
                None,
                "Dit kanaal hangt aan een casus. Zoektermen horen bij een "
                "initiatief; volg ze in het kanaal van het initiatief.",
            )

        # Toegang tot het kanaal is niet hetzelfde als toegang tot het
        # initiatief: in Mattermost kan iedereen een open kanaal joinen,
        # terwijl het initiatief in Bouwmeester op een beperkte kring kan
        # staan. Zonder deze check zou `volgt` de zoektermen en tellingen
        # van zo'n dossier prijsgeven, en `ontvolg` ze stil kunnen
        # weghalen. `koppel` doet deze check al via `_lookup_initiatief`.
        if not await self._mag_scope_zien(link, person_id):
            return (
                person_id,
                None,
                "Dit kanaal is gekoppeld aan een initiatief waar je geen "
                "toegang toe hebt.",
            )
        return person_id, link, ""

    async def _mag_scope_zien(self, link, person_id: UUID) -> bool:
        """Mag deze persoon het initiatief/de lead achter dit kanaal zien?"""
        from bouwmeester.core.initiatief_context import build_initiatief_context
        from bouwmeester.models.person import Person

        person = await self.session.get(Person, person_id)
        if person is None:
            return False
        ctx = await build_initiatief_context(self.session, person)
        if ctx.is_admin:
            return True

        if link.scope_type == SCOPE_INITIATIEF:
            return link.scope_id in ctx.visible_initiatief_ids

        if link.scope_type == SCOPE_CASUS:
            casus = await self.session.get(Casus, link.scope_id)
            if casus is None:
                return False
            return (
                casus.initiatief_id is None
                or casus.initiatief_id in ctx.visible_initiatief_ids
            )

        # Een lead erft de zichtbaarheid van zijn initiatief; een lead
        # zonder initiatief is voor iedereen zichtbaar, net als in
        # `_lookup_lead`.
        lead = await self.session.get(Lead, link.scope_id)
        if lead is None:
            return False
        return (
            lead.initiatief_id is None
            or lead.initiatief_id in ctx.visible_initiatief_ids
        )

    async def _scope_naam(self, link) -> str:
        if link.scope_type == SCOPE_INITIATIEF:
            init = await self.session.get(Initiatief, link.scope_id)
            return init.naam if init else str(link.scope_id)
        lead = await self.session.get(Lead, link.scope_id)
        return lead.title if lead else str(link.scope_id)

    async def _handle_volg(
        self, mattermost_user_id: str, args: str, ch: _ChannelCtx
    ) -> dict:
        """Voeg een zoekterm toe aan het initiatief achter dit kanaal."""
        person_id, link, fout = await self._resolve_abonnement_scope(
            mattermost_user_id, ch
        )
        if fout:
            return _ephemeral(fout)
        if not await self._may_change(person_id, link.scope_type, link.scope_id):
            return _ephemeral(_ONLY_VIEWING)

        term = args.strip().strip('"').strip()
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
            created_by_id=person_id,
        )
        await self.session.commit()

        naam = await self._scope_naam(link)
        return _ephemeral(
            f":mag: **{_escape_md(abonnement.term)}** wordt nu gevolgd voor "
            f"**{_escape_md(naam)}**. Nieuwe kamerstukken, nieuws en "
            "bekendmakingen met deze term verschijnen in dit kanaal. Bestaande "
            "stukken van voor nu worden niet opnieuw gemeld."
        )

    async def _handle_ontvolg(
        self, mattermost_user_id: str, args: str, ch: _ChannelCtx
    ) -> dict:
        person_id, link, fout = await self._resolve_abonnement_scope(
            mattermost_user_id, ch
        )
        if fout:
            return _ephemeral(fout)
        if not await self._may_change(person_id, link.scope_type, link.scope_id):
            return _ephemeral(_ONLY_VIEWING)

        term = args.strip().strip('"').strip()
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

    async def _handle_volgt(
        self, mattermost_user_id: str, args: str, ch: _ChannelCtx
    ) -> dict:
        """Toon de zoektermen van dit initiatief, met wat ze opleveren."""
        person_id, link, fout = await self._resolve_abonnement_scope(
            mattermost_user_id, ch
        )
        if fout:
            return _ephemeral(fout)

        repo = ParlementairAbonnementRepository(self.session)
        abonnementen = await repo.list_for_scope(link.scope_type, link.scope_id)
        naam = await self._scope_naam(link)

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

    async def _lookup_initiatief(
        self, query: str, person_id: UUID
    ) -> Initiatief | None:
        """Zoek initiatief op slug of naam, gerespecteerd door visibility."""
        from bouwmeester.core.initiatief_context import build_initiatief_context
        from bouwmeester.models.person import Person

        person = await self.session.get(Person, person_id)
        if person is None:
            return None
        ctx = await build_initiatief_context(self.session, person)
        if not ctx.is_admin and not ctx.visible_initiatief_ids:
            return None

        escaped = escape_like(query)
        stmt = select(Initiatief).where(
            or_(
                Initiatief.slug == query,
                Initiatief.naam.ilike(f"%{escaped}%", escape="\\"),
            )
        )
        if not ctx.is_admin:
            stmt = stmt.where(Initiatief.id.in_(ctx.visible_initiatief_ids))
        stmt = stmt.limit(1)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def _lookup_lead(self, query: str, person_id: UUID) -> Lead | None:
        """Zoek lead op id of titel; respecteer initiatief-visibility."""
        # Probeer eerst exact UUID-match.
        try:
            lead_uuid = UUID(query)
        except ValueError:
            lead_uuid = None

        from bouwmeester.core.initiatief_context import build_initiatief_context
        from bouwmeester.models.person import Person

        person = await self.session.get(Person, person_id)
        if person is None:
            return None
        ctx = await build_initiatief_context(self.session, person)

        if lead_uuid is not None:
            lead = await self.session.get(Lead, lead_uuid)
            if lead is None:
                return None
            if ctx.is_admin:
                return lead
            if (
                lead.initiatief_id is None
                or lead.initiatief_id in ctx.visible_initiatief_ids
            ):
                return lead
            return None

        escaped = escape_like(query)
        stmt = select(Lead).where(
            Lead.title.ilike(f"%{escaped}%", escape="\\"),
        )
        if not ctx.is_admin:
            stmt = stmt.where(
                or_(
                    Lead.initiatief_id.is_(None),
                    Lead.initiatief_id.in_(ctx.visible_initiatief_ids),
                )
            )
        stmt = stmt.limit(1)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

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
        if action == "create_lead_from_suggestion":
            return await self._action_create_lead_from_suggestion(
                mattermost_user_id, context
            )
        if action == "link_lead_to_suggestion":
            return await self._action_link_lead_to_suggestion(
                mattermost_user_id, context
            )
        if action == "update_lead_from_suggestion":
            return await self._action_link_lead_to_suggestion(
                mattermost_user_id, context, set_next_action=True
            )
        if action == "reject_suggestion":
            return await self._action_reject_suggestion(mattermost_user_id, context)
        return {"ephemeral_text": "Onbekende actie."}

    # ------------------------------------------------------------------
    # Suggested-lead approval
    # ------------------------------------------------------------------

    async def _action_create_lead_from_suggestion(
        self, mattermost_user_id: str, context: dict
    ) -> dict:
        """Klik 'Maak lead aan' onder een MM-suggestie."""
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _action_msg(_NOT_LINKED)

        suggested = await self._lock_suggestion(context)
        if isinstance(suggested, dict):
            return suggested
        if suggested.status != "pending":
            return _action_msg("Deze suggestie is al verwerkt.")
        if not await self._has_initiatief_access(person_id, suggested.initiatief_id):
            return _action_msg(_NO_ACCESS)

        from bouwmeester.models.lead import Lead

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
        from bouwmeester.models.lead_activity import LeadActivity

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

        self._mark_reviewed(suggested, person_id, status="approved_new")
        suggested.approved_lead_id = lead.id
        await self.session.flush()
        missed = await self._attach_files(lead.id, fields)

        await self._update_thread_post(
            suggested,
            text=f":white_check_mark: Lead aangemaakt: {_lead_link(lead)}{missed}",
            color="#22C55E",
        )
        return _action_msg("Lead aangemaakt in Bouwmeester.")

    async def _action_link_lead_to_suggestion(
        self, mattermost_user_id: str, context: dict, *, set_next_action: bool = False
    ) -> dict:
        """Klik 'Koppel aan bestaande lead' — gebruikt match_existing_lead_id
        van de suggestie. (Een echte multi-keuze-dialog houden we voor later.)

        Met ``set_next_action`` komt ook de volgende actie van het kaartje op
        de lead, behalve als iemand die intussen al wijzigde."""
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _action_msg(_NOT_LINKED)

        suggested = await self._lock_suggestion(context)
        if isinstance(suggested, dict):
            return suggested
        if suggested.status != "pending":
            return _action_msg("Deze suggestie is al verwerkt.")
        if not await self._has_initiatief_access(person_id, suggested.initiatief_id):
            return _action_msg(_NO_ACCESS)
        if suggested.match_existing_lead_id is None:
            return _action_msg(
                "Geen kandidaat-lead bekend. Maak een nieuwe lead aan of negeer."
            )

        from bouwmeester.models.lead import Lead
        from bouwmeester.models.lead_activity import LeadActivity

        lead = await self.session.get(Lead, suggested.match_existing_lead_id)
        if lead is None:
            return _action_msg("De gekoppelde lead bestaat niet meer.")
        # Verifieer dat de lead nog bij hetzelfde initiatief hoort — voorkomt
        # cross-initiatief-leak via een geknoeide context of LLM-suggestie.
        if lead.initiatief_id != suggested.initiatief_id:
            return _action_msg("Lead hoort niet bij dit initiatief.")
        await self._add_later_replies(suggested)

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
            text=f":link: Gekoppeld aan lead {_lead_link(lead)}{outcome}{missed}",
            color="#3B82F6",
        )
        return _action_msg("Bericht gekoppeld als notitie aan de lead.")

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
        from sqlalchemy import func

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

    async def _action_reject_suggestion(
        self, mattermost_user_id: str, context: dict
    ) -> dict:
        person_id = await self._resolve_person_id(mattermost_user_id)
        if not person_id:
            return _action_msg(_NOT_LINKED)
        suggested = await self._lock_suggestion(context)
        if isinstance(suggested, dict):
            return suggested
        if suggested.status != "pending":
            return _action_msg("Deze suggestie is al verwerkt.")
        if not await self._has_initiatief_access(person_id, suggested.initiatief_id):
            return _action_msg(_NO_ACCESS)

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
        from datetime import UTC, datetime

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
        from bouwmeester.models.suggested_lead import SuggestedLead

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
        from bouwmeester.core.initiatief_context import build_initiatief_context
        from bouwmeester.models.person import Person

        person = await self.session.get(Person, person_id)
        if person is None or not person.is_active:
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


def _lead_link(lead: Lead) -> str:
    base = get_settings().FRONTEND_URL.rstrip("/")
    return f"**[{_escape_md(lead.title)}]({base}/leads?lead={lead.id})**"


def _action_msg(text: str) -> dict:
    """Interactive button action response — alleen zichtbaar voor de klikker."""
    return {"ephemeral_text": text}
