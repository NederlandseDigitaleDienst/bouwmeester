"""Three rows with long names in every table, for the check on squeezed text.

``frontend/e2e/squeezed.spec.ts`` looks for text that came out one letter per
line. It only finds that where there is something to show, and the ordinary seed
leaves many windows empty. This builds on ``tests/secret_world.py``, so a new
table is filled by itself.

Only for a throwaway database: ``uv run python scripts/seed_long_names.py``.
"""

import asyncio
import itertools
import sys
from pathlib import Path
from typing import Any

import sqlalchemy as sa

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from bouwmeester.core.config import get_settings
from bouwmeester.core.database import engine
from tests import secret_world as world

NAMES = [
    "Verantwoordingsrapportage gegevensuitwisseling",
    "Programma Digitale Overheid en Informatiesamenleving",
    "Regelrecht uitvoerbaarheidstoets omgevingswetgeving",
    "Afstemming met de Autoriteit Persoonsgegevens over grondslagen",
]

# Codes the screen knows. secret_world only needs something that can be stored.
CODES: dict[str, dict[str, Any]] = {
    "activity": {"event_type": "task.updated"},
    "beleidsoptie": {"status": "verkennend"},
    "bron": {"type": "rapport"},
    "debat_sessie": {"tijdlijn_status": "klaar"},
    "doel": {"type": "politiek"},
    "dossier": {"fase": "beleidsvorming", "prioriteit": "hoog"},
    "effect": {"type": "outcome"},
    "initiatief_member": {"rol": "contributor"},
    "instrument": {"type": "wetgeving"},
    "lead_activity": {"activity_type": "note"},
    "lead_contact": {"rol": "contactpersoon"},
    "mattermost_lidmaatschap": {"scope_type": "eenheid"},
    "notification": {"type": "direct_message"},
    "org_plaat": {"soort": "gedateerd"},
    "parlementair_item": {"type": "kamervraag", "status": "imported"},
    "persoon_samenwerkingsverband": {"rol": "lid"},
    "politieke_input": {"type": "motie", "status": "open"},
    "samenwerkingsverband": {"type": "programma"},
}

_numbers = itertools.count()


def _long_text(column: sa.Column) -> str:
    """Text of the length people really use, told apart by a number."""
    number, name = next(_numbers), column.name
    if name == "content_type":
        text = "application/pdf"
    elif "email" in name:
        text = f"alexandra.vandenbroekhuizen{number}@voorbeeld.example"
    elif "slug" in name or name in {"id", "key"}:
        text = f"voorbeeld-{number}"
    elif "url" in name:
        text = f"https://voorbeeld.example/digitale-overheid/documenten/{number}"
    elif "kleur" in name or "color" in name:
        text = "lintblauw"
    elif column.table.name == "person" and name == "naam":
        text = f"Alexandra van den Broekhuizen-Timmermans {number}"
    else:
        text = f"{NAMES[number % len(NAMES)]} {number}"
    length = column.type.length
    if length and len(text) > length:
        # Keep the number: a column with unique values may be a short one.
        text = f"{text[: length - len(str(number))]}{number}"
    return text


async def main() -> None:
    if not get_settings().DEV_NO_AUTH:
        raise SystemExit("Alleen voor een lokale database (DEV_NO_AUTH=1).")

    made_up = world._value

    def value(table: sa.Table, column: sa.Column, *rest: Any) -> Any:
        if isinstance(column.type, sa.String):
            return _long_text(column)
        return made_up(table, column, *rest)

    world._value = value
    for table, codes in CODES.items():
        world._VALUES.setdefault(table, {}).update(codes)
    # A login key has to be unique, and nothing on screen shows one.
    world._SKIP.add("webauthn_credential")

    async with engine.begin() as conn:
        for _ in range(3):
            await world.build_secret_world(conn, set())
        initiatief = world.Base.metadata.tables["initiatief"]
        await conn.execute(
            initiatief.update().values(
                casussen_enabled=True,
                funnel_enabled=True,
                public_page_enabled=True,
                rollen_enabled=True,
            )
        )
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
