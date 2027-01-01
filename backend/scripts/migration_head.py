"""Write the id of the last migration to ``migrations/HEAD``.

Every new migration changes that one line.  Two pull requests that each add a
migration then conflict in git, so the second cannot be merged before someone
points its migration at the first.  Without the file both can be green and
together leave ``alembic upgrade head`` with two heads.

Run by ``just migration``; by hand with ``just migration-head``.
"""

import sys
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

MIGRATIONS = Path(__file__).parents[1] / "bouwmeester" / "migrations"
HEAD_FILE = MIGRATIONS / "HEAD"


def migration_heads() -> list[str]:
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS))
    return sorted(ScriptDirectory.from_config(config).get_heads())


def main() -> int:
    heads = migration_heads()
    if len(heads) != 1:
        print(
            f"More than one alembic head: {', '.join(heads)}. Set down_revision of "
            "the newest to the other one and run this again.",
            file=sys.stderr,
        )
        return 1
    HEAD_FILE.write_text(f"{heads[0]}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
