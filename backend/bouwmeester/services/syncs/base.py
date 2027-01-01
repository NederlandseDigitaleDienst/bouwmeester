"""What a sync source is.

A source has two halves.  ``fetch`` reads the outside world and changes
nothing; ``apply`` writes what was read and never commits.  The runner stands
between them: it looks at what came back before anything is written, and at
what was written before it is committed.  So a source does not have to guard
itself against an empty page or half a list, and cannot forget to.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncSession

DAILY = timedelta(days=1)
WEEKLY = timedelta(days=7)


class SuspiciousResultError(Exception):
    """What came back cannot be right.  Nothing is written, an admin is told.

    The text is shown in Beheer, so it is in Dutch and says what was seen.
    """


@dataclass
class SyncOutcome:
    """What ``apply`` did, in numbers the runner can judge."""

    added: int = 0
    changed: int = 0
    ended: int = 0
    # How many rows of this source there were before, to weigh ``added`` by.
    existing: int = 0
    warnings: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class SyncSource:
    """One outside source.  Texts are shown in Beheer, so they are in Dutch."""

    bron: str
    naam: str
    # Where the app uses it, in one sentence.
    gebruik: str
    fetch: Callable[[AsyncSession], Awaitable[Any]]
    apply: Callable[[AsyncSession, Any, uuid.UUID], Awaitable[SyncOutcome]]
    # Counts what the app has from this source now, and what that is called.
    in_use: Select[tuple[int]]
    in_use_label: str
    # How many records a fetch gave.  ``None``: this source has no size.
    size: Callable[[Any], int | None] = len
    # ``None``: only when someone asks for it.
    every: timedelta | None = None
    # Fewer records than this means the source is broken, never that it is so.
    min_size: int = 1
    # Less than this part of the last good run is suspicious.
    min_share_of_last: float = 0.7
    # Ending more than this part of the records is suspicious...
    max_ended_share: float = 0.1
    # ...and so is adding more than this part of what was there.
    max_added_share: float | None = None
    # A handful is always fine, whatever the shares say.
    always_fine: int = 5
    timeout: timedelta = timedelta(minutes=10)


def check_size(
    source: SyncSource, size: int | None, last_size: int | None, *, forced: bool
) -> None:
    """Stop before anything is written when too little came back."""
    if size is None:
        return
    if size < source.min_size:
        # Not even for someone who insists: this is not a list, it is a fault.
        raise SuspiciousResultError(
            f"De bron gaf {size} regels, minstens {source.min_size} verwacht. "
            "Waarschijnlijk is de bron anders opgebouwd of stuk."
        )
    if last_size and not forced and size < last_size * source.min_share_of_last:
        raise SuspiciousResultError(
            f"De bron gaf {size} regels, de vorige keer waren het er {last_size}."
        )


def check_outcome(
    source: SyncSource, size: int | None, outcome: SyncOutcome, *, forced: bool
) -> None:
    """Stop before the commit when a run would change suspiciously much."""
    if forced:
        return
    of_all = max(size or 0, outcome.existing)
    if outcome.ended > max(source.always_fine, of_all * source.max_ended_share):
        raise SuspiciousResultError(
            f"Deze keer zouden er {outcome.ended} van de {of_all} worden beëindigd."
        )
    if (
        source.max_added_share is not None
        and outcome.existing
        and outcome.added
        > max(source.always_fine, outcome.existing * source.max_added_share)
    ):
        raise SuspiciousResultError(
            f"Deze keer zouden er {outcome.added} bij komen, "
            f"naast de {outcome.existing} die er zijn."
        )
