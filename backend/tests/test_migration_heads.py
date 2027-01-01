"""One alembic head: with two, ``alembic upgrade head`` fails and no backend starts."""

from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

BACKEND = Path(__file__).parents[1]


def test_there_is_one_head():
    config = Config()
    config.set_main_option(
        "script_location", str(BACKEND / "bouwmeester" / "migrations")
    )
    heads = ScriptDirectory.from_config(config).get_heads()
    assert len(heads) == 1, f"Point one at the other, or add a merge: {heads}"
