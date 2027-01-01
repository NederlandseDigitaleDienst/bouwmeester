"""What went wrong when FCC could not be read, in words for the person who
has to solve it.

Never the address, the key or what FCC sent: the text goes to the screen.
"""

import httpx


class FccUnreadableError(Exception):
    """FCC answered, or did not, but the projects could not be read."""

    def __init__(self, reden: str) -> None:
        super().__init__(reden)
        self.reden = reden


def _status_reason(status: int) -> str:
    if status in (401, 403):
        return (
            f"FCC weigert de toegang (code {status}). Waarschijnlijk is de "
            "API-sleutel verlopen of ingetrokken."
        )
    if status == 404:
        return (
            "FCC kent het ingestelde adres of de naam van de projectenlijst niet "
            "(code 404)."
        )
    if status == 429:
        return "FCC krijgt te veel verzoeken (code 429). Probeer het later opnieuw."
    if status >= 500:
        return f"FCC heeft zelf een storing (code {status})."
    return f"FCC wijst het verzoek af (code {status})."


def describe_fcc_error(exc: Exception) -> str:
    """Why reading FCC failed, in one or two sentences."""
    match exc:
        case FccUnreadableError():
            return exc.reden
        case httpx.HTTPStatusError():
            return _status_reason(exc.response.status_code)
        case httpx.TimeoutException():
            return "FCC antwoordt niet op tijd."
        case httpx.ConnectError():
            return "Bouwmeester krijgt geen verbinding met FCC."
        case httpx.UnsupportedProtocol() | httpx.InvalidURL():
            return "Het ingestelde adres van FCC is ongeldig."
        case httpx.HTTPError():
            return "De verbinding met FCC werd verbroken."
        case _:
            return f"Het antwoord van FCC is niet te lezen ({type(exc).__name__})."
