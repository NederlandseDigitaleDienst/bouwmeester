"""`next_action_filter=due`: the leads on the Inbox that ask for something now."""

import uuid
from datetime import date, timedelta

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_column import LeadColumn
from bouwmeester.repositories.lead import LeadRepository
from tests.factories import make_person


async def test_due_is_overdue_and_the_week_ahead_of_active_leads(db_session):
    person = await make_person(db_session, "Eigenaar")
    initiatief = Initiatief(naam="Actie", slug=f"actie-{uuid.uuid4().hex[:6]}")
    db_session.add(initiatief)
    await db_session.flush()
    db_session.add(
        LeadColumn(
            initiatief_id=initiatief.id,
            slug="klaar",
            label="Klaar",
            is_active_stage=False,
        )
    )
    today = date.today()
    for title, days, stage in [
        ("te laat", -30, "verkennen"),
        ("vandaag", 0, "verkennen"),
        ("over een week", 7, "verkennen"),
        ("later", 8, "verkennen"),
        ("gesloten", -1, "klaar"),
    ]:
        db_session.add(
            Lead(
                title=title,
                stage=stage,
                initiatief_id=initiatief.id,
                assignee_id=person.id,
                next_action_date=today + timedelta(days=days),
            )
        )
    await db_session.flush()

    async def titles(value: str) -> set[str]:
        leads = await LeadRepository(db_session).get_all(
            assignee_id=person.id, next_action_filter=value
        )
        return {lead.title for lead in leads}

    assert await titles("due") == {"te laat", "vandaag", "over een week"}
    assert await titles("overdue") == {"te laat"}
