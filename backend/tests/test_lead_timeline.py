"""The timeline of an initiatief: a period is about the event, not the lead."""

import uuid
from datetime import UTC, datetime, timedelta

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.repositories.lead import LeadRepository


async def test_an_older_lead_shows_its_recent_activity(db_session):
    now = datetime.now(UTC)
    initiatief = Initiatief(naam="Tijdlijn", slug=f"tijdlijn-{uuid.uuid4().hex[:6]}")
    db_session.add(initiatief)
    await db_session.flush()
    lead = Lead(
        title="Oude lead",
        stage="verkennen",
        initiatief_id=initiatief.id,
        created_at=now - timedelta(days=90),
    )
    db_session.add(lead)
    await db_session.flush()
    for days, content in ((60, "toen"), (2, "nu")):
        db_session.add(
            LeadActivity(
                lead_id=lead.id,
                activity_type="note",
                content=content,
                created_at=now - timedelta(days=days),
            )
        )
    await db_session.flush()

    async def contents(**period):
        events = await LeadRepository(db_session).get_timeline(
            initiatief_id=initiatief.id, **period
        )
        return [
            "gemaakt" if e["event_type"] == "created" else e["content"] for e in events
        ]

    month_ago = (now - timedelta(days=30)).date()
    assert await contents(date_from=month_ago) == ["nu"]
    assert await contents(date_to=month_ago) == ["toen", "gemaakt"]
    assert await contents() == ["nu", "toen", "gemaakt"]
