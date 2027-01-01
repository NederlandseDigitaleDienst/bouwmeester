"""Reading the JSON in an answer of a language model.

A model puts more around it than was asked for: its reasoning, a sentence
before it, a code block. And an answer can stop halfway, because a model that
thinks first spends the same budget on that.
"""

from __future__ import annotations

import json
import re

_THINK = re.compile(r"<think(?:ing)?>.*?(?:</think(?:ing)?>|\Z)", re.DOTALL)
_THINK_END = re.compile(r"\A.*</think(?:ing)?>", re.DOTALL)
_TRAILING_COMMA = re.compile(r",\s*([}\]])")
_FENCE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL)


class LegeLLMResponsError(ValueError):
    """Het model gaf niets terug.

    Een eigen fout, omdat `json.loads("")` anders `Expecting value: line 1
    column 1 (char 0)` oplevert. Die melding leest als kapotte JSON en
    wijst naar de parser, terwijl het probleem bij de provider ligt. In
    productie kostte dat verschil een middag zoeken (25 september 2026).

    Erft van ValueError, zodat bestaande `except Exception`-paden hem
    blijven vangen en een lege respons nog steeds zacht faalt.
    """

    reason = "leeg"


class UnreadableAnswerError(json.JSONDecodeError):
    """There is text, but no JSON in it. `reason` says what kind of trouble.

    The message never holds the answer itself: it goes to the log, and the
    answer can hold names.
    """

    def __init__(self, reason: str) -> None:
        super().__init__(f"geen leesbare JSON in het antwoord ({reason})", "", 0)
        self.reason = reason


def _loads(text: str) -> object:
    # strict=False: a line break inside a text is common and harmless.
    try:
        return json.loads(text, strict=False)
    except ValueError:
        return json.loads(_TRAILING_COMMA.sub(r"\1", text), strict=False)


def _closing(text: str, start: int) -> int | None:
    """Where the object that opens at `start` ends, or None if it never does."""
    depth, in_string, escaped = 0, False, False
    for i in range(start, len(text)):
        char = text[i]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return i + 1
    return None


def read_json(content: str | None) -> dict:
    """The JSON object in an answer, whatever stands around it."""
    text = _THINK_END.sub("", _THINK.sub("", content or "")).strip()
    if not text:
        raise LegeLLMResponsError(
            "het model gaf een lege respons terug (geen tekst om te lezen)"
        )
    for candidate in (text, *_FENCE.findall(text)):
        try:
            return _loads(candidate.strip())  # type: ignore[return-value]
        except ValueError:
            continue

    found: list[tuple[int, dict]] = []
    cut_off = False
    start = text.find("{")
    while start != -1:
        end = _closing(text, start)
        if end is None:
            # What is inside an object that never closes is only a part of it.
            cut_off = True
            break
        try:
            value = _loads(text[start:end])
            if isinstance(value, dict):
                found.append((end - start, value))
        except ValueError:
            pass
        start = text.find("{", end)
    if found:
        return max(found, key=lambda item: item[0])[1]
    if cut_off:
        raise UnreadableAnswerError("afgekapt")
    raise UnreadableAnswerError("kapot" if "{" in text else "geen_json")
