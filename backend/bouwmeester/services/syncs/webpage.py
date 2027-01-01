"""Reading a web page: only the part the page calls its content."""

from __future__ import annotations

import re

from lxml import html
from lxml.html import HtmlElement

_INVISIBLE_RE = re.compile("[\u00ad\u200b\u200c\u200d\u2060\ufeff]")


def page_root(page: str) -> HtmlElement | None:
    return html.document_fromstring(page) if page.strip() else None


def main_content(page: str) -> HtmlElement | None:
    """The ``<main>`` of a page, without menus, header and footer."""
    root = page_root(page)
    return root.find(".//main") if root is not None else None


def text_of(element: HtmlElement | None) -> str:
    """The text as one line, also where the source breaks it."""
    if element is None:
        return ""
    return clean(element.text_content())


def clean(text: str) -> str:
    """One line, without the invisible characters an editor leaves behind."""
    return " ".join(_INVISIBLE_RE.sub("", text).split())
