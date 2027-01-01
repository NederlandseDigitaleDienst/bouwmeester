"""Fetch outside sources now, without the worker.

uv run python scripts/run_sync.py tooi kabinet
uv run python scripts/run_sync.py all
uv run python scripts/run_sync.py organogram --force   # process a held result
"""

import argparse
import asyncio
import logging

from bouwmeester.core.database import async_session
from bouwmeester.models.sync_run import OK
from bouwmeester.services.syncs.registry import SOURCES, SOURCES_BY_BRON
from bouwmeester.services.syncs.runner import execute_run, request_run


async def main(bronnen: list[str], *, forced: bool) -> int:
    failed = 0
    for source in SOURCES:
        if source.bron not in bronnen:
            continue
        async with async_session() as session:
            run = await request_run(session, source.bron, forced=forced)
            run = await execute_run(session, source, run)
        failed += run.status != OK
        print(
            f"{source.bron}: {run.status}, {run.size} regels, "
            f"+{run.added} ~{run.changed} -{run.ended} {run.message or ''}"
        )
        for line in (*run.warnings, *run.notes):
            print(f"  - {line}")
    return failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bron", nargs="+", choices=[*SOURCES_BY_BRON, "all"])
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    chosen = list(SOURCES_BY_BRON) if "all" in args.bron else args.bron
    raise SystemExit(asyncio.run(main(chosen, forced=args.force)))
