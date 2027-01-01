"""Reading the large XML exports of organisaties.overheid.nl.

The namespace carries a version number (``.../export/2.6.13``) that changes
without notice, so elements are found by their local name.
"""

from __future__ import annotations

import io
from collections.abc import Iterator
from xml.etree.ElementTree import Element

from defusedxml.ElementTree import iterparse

from bouwmeester.services.syncs.base import SuspiciousResultError


def local_name(tag: str) -> str:
    return tag.rpartition("}")[2]


def attribute(element: Element, name: str) -> str | None:
    for key, value in element.attrib.items():
        if local_name(key) == name:
            return value.strip() or None
    return None


def descendants(element: Element, name: str) -> Iterator[Element]:
    return (e for e in element.iter() if local_name(e.tag) == name)


def path_text(element: Element, *path: str) -> str | None:
    """The text at *path*, taking the first match at every step."""
    current = element
    for name in path:
        found = next((e for e in current if local_name(e.tag) == name), None)
        if found is None:
            return None
        current = found
    return (current.text or "").strip() or None


def organisations(content: bytes) -> Iterator[Element]:
    """Every ``organisatie`` of an export, one at a time.

    The export is tens of megabytes; what has been read is thrown away again.
    """
    try:
        for _, element in iterparse(io.BytesIO(content), events=("end",)):
            if local_name(element.tag) == "organisatie":
                yield element
                element.clear()
    except SyntaxError as exc:  # ParseError is a SyntaxError
        raise SuspiciousResultError(
            "Het bestand van de bron is niet te lezen, mogelijk is het afgebroken."
        ) from exc
