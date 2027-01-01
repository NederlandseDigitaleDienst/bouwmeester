"""Dutch local time, and the Dutch names of days and months.

Never ``strftime("%A %d %B")``: that follows the locale of the container,
which is C in production and gives English names.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

AMSTERDAM = ZoneInfo("Europe/Amsterdam")

WEEKDAGEN = (
    "maandag",
    "dinsdag",
    "woensdag",
    "donderdag",
    "vrijdag",
    "zaterdag",
    "zondag",
)
MAANDEN = (
    "januari",
    "februari",
    "maart",
    "april",
    "mei",
    "juni",
    "juli",
    "augustus",
    "september",
    "oktober",
    "november",
    "december",
)
MAANDEN_KORT = (
    "jan",
    "feb",
    "mrt",
    "apr",
    "mei",
    "jun",
    "jul",
    "aug",
    "sep",
    "okt",
    "nov",
    "dec",
)
# For in a regular expression.
MAAND_PATTERN = f"(?:{'|'.join(MAANDEN)})"


def hhmm(moment: datetime) -> str:
    """The time of day in the Netherlands: "16:30"."""
    return moment.astimezone(AMSTERDAM).strftime("%H:%M")


def read_moment(value: object) -> datetime | None:
    """A moment kept as ISO text, or ``None`` when it is none or has no zone."""
    if not isinstance(value, str):
        return None
    try:
        moment = datetime.fromisoformat(value)
    except ValueError:
        return None
    return moment if moment.tzinfo else None
