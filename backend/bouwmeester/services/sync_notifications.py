"""Helpers om sync-events naar super_admins te broadcasten als notification.

Wordt gebruikt door TOOI-sync (sanity-skip), reconciliation-aanmaak en
andere sync-services die super_admin-aandacht nodig hebben.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.notification import Notification
from bouwmeester.models.role import PersonRole
from bouwmeester.schema.notification import NotificationCreate, NotificationType
from bouwmeester.services.notification_service import NotificationService

log = logging.getLogger(__name__)


async def _super_admin_person_ids(session: AsyncSession) -> list:
    """Pak alle super_admin person_ids op basis van role_id='super_admin'."""
    rows = (
        (
            await session.execute(
                select(PersonRole.person_id).where(
                    PersonRole.role_id == "super_admin",
                    PersonRole.active_on(date.today()),
                )
            )
        )
        .scalars()
        .all()
    )
    return list({pid for pid in rows if pid})


async def notify_super_admins(
    session: AsyncSession,
    *,
    title: str,
    message: str,
    type_: NotificationType = NotificationType.sync_alert,
    bundel: bool = False,
) -> int:
    """Stuur een notificatie naar alle super_admins.

    Met *bundel* komt de tekst in de melding van dit type die er al is, als die
    ongelezen is of van het afgelopen etmaal: bronnen draaien na elkaar, en samen
    zijn ze één bericht. De tekst moet dan wel over alles gaan.

    Returns het aantal super_admins dat bericht kreeg.
    """
    person_ids = await _super_admin_person_ids(session)
    if not person_ids:
        log.warning("Geen super_admins gevonden voor sync-alert: %s", title)
        return 0

    svc = NotificationService(session)
    n = 0
    for pid in person_ids:
        n += 1
        if bundel and (eerder := await _recente(session, pid, type_)) is not None:
            eerder.title, eerder.message = title, message
            eerder.is_read = False
            eerder.created_at = datetime.now(UTC)
            continue
        await svc.send(
            NotificationCreate(
                person_id=pid,
                type=type_,
                title=title,
                message=message,
            )
        )
    await session.flush()
    return n


OPGELOST = "Opgelost: een latere ronde lukte weer. Je hoeft niets te doen."


async def resolve_sync_alerts(session: AsyncSession, naam: str) -> None:
    """Een bron doet het weer: wat erover gemeld was, vraagt niets meer.

    De meldingen blijven te vinden bij de eerdere, met een tekst die nog klopt.
    De titels beginnen met "Ophalen" en eindigen op de naam van de bron, zie
    ``tell_admins`` in ``syncs/runner.py``.
    """
    await session.execute(
        update(Notification)
        .where(
            Notification.type == NotificationType.sync_alert,
            Notification.title.startswith("Ophalen "),
            Notification.title.endswith(f": {naam}", autoescape=True),
            Notification.message.is_distinct_from(OPGELOST),
        )
        .values(message=OPGELOST, is_read=True)
        .execution_options(synchronize_session="fetch")
    )


async def _recente(
    session: AsyncSession, person_id: uuid.UUID, type_: NotificationType
) -> Notification | None:
    return await session.scalar(
        select(Notification)
        .where(
            Notification.person_id == person_id,
            Notification.type == type_,
            or_(
                ~Notification.is_read,
                Notification.created_at > datetime.now(UTC) - timedelta(days=1),
            ),
        )
        .order_by(Notification.created_at.desc())
        .limit(1)
    )
