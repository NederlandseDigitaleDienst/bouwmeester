"""Reading a Dutch date from running text."""

from __future__ import annotations

import re
from datetime import date

_MAANDEN = {
    maand: nummer
    for nummer, maand in enumerate(
        (
            "januari februari maart april mei juni juli augustus september oktober "
            "november december"
        ).split(),
        start=1,
    )
}
_DAG_VAN_DEEL = {"begin": 1, "medio": 15, "half": 15, "eind": 28}
# A day ("1 mei 2026"), or about when ("half februari 2027").  The year may be
# left out, as people do in the news.
DATUM = (
    r"(?:(?P<dag>\d{1,2})|(?P<deel>begin|medio|half|eind))\s+"
    rf"(?P<maand>{'|'.join(_MAANDEN)})(?:\s+(?P<jaar>\d{{4}}))?\b"
)
_DATUM_RE = re.compile(DATUM, re.IGNORECASE)


def datum_van(gevonden: re.Match[str], na: date | None = None) -> date | None:
    """The date in a match of ``DATUM``.

    Without a year it is the first one after *na*; without that, unknown.
    """
    maand = _MAANDEN[gevonden["maand"].lower()]
    dag = int(gevonden["dag"] or _DAG_VAN_DEEL[gevonden["deel"].lower()])
    try:
        if gevonden["jaar"]:
            return date(int(gevonden["jaar"]), maand, dag)
        if na is None:
            return None
        dit_jaar = date(na.year, maand, dag)
        # Something of last week is news of this year, not of the next.
        return dit_jaar if (na - dit_jaar).days < 60 else date(na.year + 1, maand, dag)
    except ValueError:
        return None


def parse_datum(tekst: str, na: date | None = None) -> date | None:
    """The first date in *tekst*."""
    gevonden = _DATUM_RE.search(tekst)
    return datum_van(gevonden, na) if gevonden else None
