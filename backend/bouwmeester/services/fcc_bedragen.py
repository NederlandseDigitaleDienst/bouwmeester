"""Amounts of an FCC project: reading them, and joining them with ours.

FCC leaves out a field that is empty, so a missing amount means "no amount" and
is something else than zero.
"""

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

# Our field -> the field in FCC. Both are about the "huidig jaar" of FCC.
FCC_BEDRAG_VELDEN = {
    "budget": "Budget_huidig_jaar_",
    "gerealiseerd": "Gerealiseerde_kosten_huidig_jaar_",
}

_CENT = Decimal("0.01")


def parse_bedrag(value: object) -> Decimal | None:
    """An amount in whole cents, None if there is none.

    Raises ValueError for something that is no amount, so that the project is
    reported instead of quietly keeping an old figure.
    """
    if value is None or value == "":
        return None
    try:
        bedrag = Decimal(str(value))
        if not bedrag.is_finite():
            raise ValueError
        return bedrag.quantize(_CENT, ROUND_HALF_UP)
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Ongeldig bedrag uit FCC") from exc


def fcc_bedragen(data: dict) -> dict[str, Decimal | None]:
    return {ons: parse_bedrag(data.get(fcc)) for ons, fcc in FCC_BEDRAG_VELDEN.items()}


def heeft_geld(data: dict) -> bool:
    return any(fcc_bedragen(data).values())


def met_bedragen_van(data: dict, oud: dict | None, velden: set[str]) -> dict:
    """``data`` with the amounts in ``velden`` as they were in ``oud``."""
    resultaat = dict(data)
    for veld in velden:
        sleutel = FCC_BEDRAG_VELDEN[veld]
        resultaat.pop(sleutel, None)
        if oud and sleutel in oud:
            resultaat[sleutel] = oud[sleutel]
    return resultaat


def voeg_samen(
    ons: Decimal | None, basis: Decimal | None, fcc: Decimal | None
) -> tuple[Decimal | None, bool]:
    """Which amount counts, and whether the two sides contradict each other.

    ``basis`` is what FCC said last time. If only one side changed since, that
    side wins. If both did, ours stays until someone chooses.
    """
    if ons == fcc or fcc == basis:
        return ons, False
    if ons == basis:
        return fcc, False
    return ons, True


def bedrag_wijzigingen(
    oud: dict[str, object], nieuw: dict[str, object]
) -> dict[str, list[str | None]]:
    """{field: [old, new]} of what differs, as text for a log."""

    def tekst(waarde: object) -> str | None:
        return None if waarde is None else str(waarde)

    return {
        veld: [tekst(oud.get(veld)), tekst(waarde)]
        for veld, waarde in nieuw.items()
        if oud.get(veld) != waarde
    }
