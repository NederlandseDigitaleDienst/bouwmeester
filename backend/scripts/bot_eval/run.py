"""Let the real model hold the made-up conversations, and say what went wrong.

    uv run python -m scripts.bot_eval.run            # all, once
    uv run python -m scripts.bot_eval.run -n 3 mail  # three times, by name

Needs VLAM_API_KEY, VLAM_BASE_URL and VLAM_MODEL_ID, and a migrated local database.
Everything happens in a transaction that is rolled back. Only made-up text goes
to the model, and nothing goes to Mattermost.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
import time
from collections import Counter

from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from bouwmeester.core.config import get_settings
from bouwmeester.core.database import connect_args
from bouwmeester.services.llm import DataSensitivity, get_llm_service_for

from .gesprekken import GESPREKKEN, Gesprek
from .wereld import BOT, Wereld, nep_mattermost


async def een_keer(gesprek: Gesprek, llm, engine) -> tuple[list[str], str, float]:
    """Problems, the thread as it ended, and the slowest answer in seconds."""
    async with engine.connect() as conn:
        outer = await conn.begin()
        db = AsyncSession(
            bind=conn,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            with nep_mattermost(db, llm) as (mm, work):
                wereld = Wereld(db, mm, work)
                await wereld.bouw()
                times = [time.monotonic()]
                wrong = await wereld.speel(
                    gesprek, lambda _: times.append(time.monotonic())
                )
                times.append(time.monotonic())
                slowest = max(b - a for a, b in zip(times[1:], times[2:], strict=False))
                thread = "\n".join(
                    f"    {'bot' if p['user_id'] == BOT else mm.names[p['user_id']]}:"
                    f" {p['message']}"
                    for p in mm.posts.values()
                )
                return wrong, thread, slowest
        finally:
            await db.close()
            await outer.rollback()


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("naam", nargs="?", default="", help="deel van de naam")
    parser.add_argument("-n", type=int, default=1, help="hoe vaak elk gesprek")
    parser.add_argument("-v", action="store_true", help="toon elk gesprek")
    args = parser.parse_args()

    settings = get_settings()
    logging.basicConfig(level=logging.ERROR)
    engine = create_async_engine(
        settings.DATABASE_URL, poolclass=NullPool, connect_args=connect_args
    )
    async with AsyncSession(engine) as db:
        llm = await get_llm_service_for(DataSensitivity.CONFIDENTIAL, db)
    if llm is None:
        print("VLAM is niet ingesteld: zet VLAM_API_KEY en de rest.", file=sys.stderr)
        return 2
    chosen = [g for g in GESPREKKEN if args.naam in g.naam]
    good: Counter[str] = Counter()
    for gesprek in chosen:
        for _ in range(args.n):
            wrong, thread, slowest = await een_keer(gesprek, llm, engine)
            good[gesprek.naam] += not wrong
            print(f"{'goed' if not wrong else 'FOUT'}  {gesprek.naam}  {slowest:.0f}s")
            for problem in wrong:
                print(f"  - {problem}")
            if wrong or args.v:
                print(thread)
    await engine.dispose()
    total = len(chosen) * args.n
    print(f"\n{getattr(llm, '_model', 'model')}: {good.total()} van {total} goed")
    return 0 if good.total() == total else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
