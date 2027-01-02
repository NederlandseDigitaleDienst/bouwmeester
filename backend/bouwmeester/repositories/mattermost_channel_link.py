"""Repository voor MattermostChannelLink."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.visibility import unrestricted
from bouwmeester.models.casus import Casus
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.mattermost_channel_link import (
    SCOPE_CASUS,
    SCOPE_INITIATIEF,
    SCOPE_LEAD,
    MattermostChannelLink,
)

_ALERTS = (
    "parlementaire_alerts_enabled",
    "nieuws_alerts_enabled",
    "bekendmakingen_alerts_enabled",
)
# What a channel can do, per thing it hangs on. The first one is on when it is
# linked; the rest is a choice, so that nobody gets messages unasked.
SWITCHES: dict[str, tuple[str, ...]] = {
    SCOPE_INITIATIEF: ("suggest_leads_enabled", "standup_enabled", *_ALERTS),
    SCOPE_LEAD: ("auto_note_enabled", *_ALERTS),
    SCOPE_CASUS: ("casus_updates_enabled",),
}
ALL_SWITCHES = tuple(dict.fromkeys(s for names in SWITCHES.values() for s in names))

# The model behind a scope, and where its name stands.
SCOPES: dict[str, tuple[type, str]] = {
    SCOPE_INITIATIEF: (Initiatief, "naam"),
    SCOPE_LEAD: (Lead, "title"),
    SCOPE_CASUS: (Casus, "title"),
}


async def scope_of(
    session: AsyncSession, scope_type: str, scope_id: UUID
) -> Initiatief | Lead | Casus | None:
    """What a channel hangs on, or None for who may not see it.

    A query and not ``session.get``: that one answers from memory, past the
    visibility rules.
    """
    model, _ = SCOPES[scope_type]
    return await session.scalar(select(model).where(model.id == scope_id))


def scope_name(thing: Initiatief | Lead | Casus) -> str:
    return thing.naam if isinstance(thing, Initiatief) else thing.title


class MattermostChannelLinkRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get(self, link_id: UUID) -> MattermostChannelLink | None:
        stmt = select(MattermostChannelLink).where(MattermostChannelLink.id == link_id)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_by_channel_id(self, channel_id: str) -> MattermostChannelLink | None:
        stmt = select(MattermostChannelLink).where(
            MattermostChannelLink.channel_id == channel_id
        )
        # A channel has one link, also when it is to something the asker cannot
        # see.  Callers check the scope before they show anything of it.
        with unrestricted(self.session, "is dit kanaal al ergens aan gekoppeld"):
            result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def list_for_scope(
        self, scope_type: str, scope_id: UUID
    ) -> list[MattermostChannelLink]:
        stmt = (
            select(MattermostChannelLink)
            .where(
                MattermostChannelLink.scope_type == scope_type,
                MattermostChannelLink.scope_id == scope_id,
            )
            .order_by(MattermostChannelLink.created_at.desc())
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def create(
        self,
        *,
        channel_id: str,
        channel_name: str,
        channel_display_name: str,
        team_id: str | None,
        scope_type: str,
        scope_id: UUID,
        created_by_id: UUID | None,
        **switches: bool | None,
    ) -> MattermostChannelLink:
        """Link a channel; a switch that is not given keeps its default."""
        names = SWITCHES[scope_type]
        link = MattermostChannelLink(
            channel_id=channel_id,
            channel_name=channel_name,
            channel_display_name=channel_display_name,
            team_id=team_id,
            scope_type=scope_type,
            scope_id=scope_id,
            created_by_id=created_by_id,
            **{
                name: default if (value := switches.get(name)) is None else value
                for name, default in zip(names, [True] + [False] * len(names))
            },
        )
        self.session.add(link)
        await self.session.flush()
        await self.session.refresh(link)
        return link

    async def update_settings(
        self,
        link: MattermostChannelLink,
        *,
        reenable: bool | None = None,
        **switches: bool | None,
    ) -> MattermostChannelLink:
        for name, value in switches.items():
            if value is not None:
                setattr(link, name, value)
        if reenable:
            link.disabled_at = None
        await self.session.flush()
        await self.session.refresh(link)
        return link

    async def verhuis(
        self,
        *,
        van: tuple[str, UUID],
        naar: tuple[str, UUID],
        casus_updates_enabled: bool | None = None,
        van_de_lead: bool | None = None,
    ) -> list[MattermostChannelLink]:
        """Hang alle kanalen van één scope aan een andere.

        Voor een lead die een casus wordt. Geeft de verhuisde koppelingen
        terug. Terug als de casus weggaat: zie `casus_weg`.
        """
        links = await self.list_for_scope(*van)
        for link in links:
            link.scope_type, link.scope_id = naar
            if casus_updates_enabled is not None:
                link.casus_updates_enabled = casus_updates_enabled
            if van_de_lead is not None:
                link.van_de_lead = van_de_lead
        await self.session.flush()
        return links

    async def casus_weg(self, casus_id: UUID, lead_id: UUID) -> None:
        """De casus verdwijnt: kanalen van de lead terug, de rest ontkoppeld.

        Een kanaal dat het team zelf aan de casus hing, is vaak een
        privékanaal voor het casuswerk. Op de lead zou het weer meelezen
        onder de ruimere regels van een lead, en dat is nooit gekozen.
        """
        for link in await self.list_for_scope(SCOPE_CASUS, casus_id):
            if link.van_de_lead:
                link.scope_type, link.scope_id = SCOPE_LEAD, lead_id
                link.van_de_lead = False
                link.casus_updates_enabled = False
            else:
                await self.session.delete(link)
        await self.session.flush()

    async def update_last_seen(
        self, link: MattermostChannelLink, last_seen_post_at: int
    ) -> None:
        if link.last_seen_post_at is None or last_seen_post_at > link.last_seen_post_at:
            link.last_seen_post_at = last_seen_post_at
            await self.session.flush()

    async def delete(self, link: MattermostChannelLink) -> None:
        await self.session.delete(link)
        await self.session.flush()
