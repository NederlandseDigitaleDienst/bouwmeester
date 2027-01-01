"""Recognising the same organisation in two sources that spell it differently."""

from __future__ import annotations

import re
import unicodedata

_VOORVOEGSEL_RE = re.compile(
    r"^(?:de|het|ministerie van|directoraat generaal|directeur generaal|dg|directie|"
    r"afdeling|agentschap|zbo|stichting|voor|van)\s+"
)


def naam_sleutel(naam: str) -> str:
    """Waaraan twee schrijfwijzen van dezelfde eenheid te herkennen zijn.

    'Directoraat-generaal Migratie (DGM)', 'DG Migratie' en 'migratie' zijn
    dezelfde, net als 'Regio’s' en 'regio's'.
    """
    sleutel = unicodedata.normalize("NFKD", naam.lower())
    sleutel = "".join(c for c in sleutel if not unicodedata.combining(c))
    sleutel = re.sub(r"\([^)]*\)", " ", sleutel).replace("&", " en ")
    sleutel = re.sub(r"['’‘`]", "", sleutel)
    sleutel = " ".join(re.sub(r"[^a-z0-9]+", " ", sleutel).split())
    while (korter := _VOORVOEGSEL_RE.sub("", sleutel)) != sleutel:
        sleutel = korter
    return sleutel
