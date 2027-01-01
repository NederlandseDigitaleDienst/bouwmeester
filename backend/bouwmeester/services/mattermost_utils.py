"""Shared utilities for the Mattermost integration."""

import re
from uuid import UUID

from bouwmeester.utils.app_links import app_url, lead_path

ZERO_WIDTH_SPACE = "\u200b"

# Characters with a meaning in Mattermost markdown.  The backslash is one: a
# text with "\\]" in it would otherwise undo the escaping of the bracket.
_MM_ESCAPE = str.maketrans({c: f"\\{c}" for c in "\\[]*_`#|"})
# An address of a page or a person stays as it is: the client turns it into a
# link by itself and shows a backslash in it.  No page address with an "@", and
# in a mail address a letter or digit before it: then it mentions nobody.
_ADDRESS = re.compile(
    r"(https?://[\w\-./?=&%:+;,~#]+"
    r"|(?<![\w.+\-@])[\w.+\-]*[^\W_]@[^\W_][\w\-]*(?:\.[^\W_][\w\-]*)+)"
)


def without_mentions(text: str) -> str:
    """*text* in which ``@name`` and ``~channel`` call nobody.

    A backslash does not do that: the server looks for mentions in the raw text
    and cuts it there, so the mention stays, and the client shows the backslash.
    Measured on Mattermost 9.5.14, 20 November 2026.
    """
    return "".join(
        part if i % 2 else re.sub(r"[@~]", rf"\g<0>{ZERO_WIDTH_SPACE}", part)
        for i, part in enumerate(_ADDRESS.split(text))
    )


def escape_mattermost_prose(text: str) -> str:
    """Running text of someone else, shown as it is."""
    return "".join(
        part if i % 2 else part.translate(_MM_ESCAPE)
        for i, part in enumerate(_ADDRESS.split(without_mentions(text)))
    )


def escape_mattermost_md(text: str) -> str:
    """The same for between ``[`` and ``]``, where a parenthesis can end a link."""
    return re.sub(r"[()]", r"\\\g<0>", escape_mattermost_prose(text))


def lead_link(lead_id: UUID, title: str) -> str:
    """A lead by its title, with the way to it in the app."""
    title = escape_mattermost_md(" ".join(title.split()))
    return f"[{title}]({app_url(lead_path(lead_id))})"
