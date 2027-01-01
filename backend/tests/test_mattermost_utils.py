"""Text of someone else in a message: readable, and harmless."""

import re

import pytest

from bouwmeester.models.notification import Notification
from bouwmeester.services.mattermost_service import MattermostService
from bouwmeester.services.mattermost_utils import (
    ZERO_WIDTH_SPACE,
    escape_mattermost_md,
    escape_mattermost_prose,
    without_mentions,
)


@pytest.mark.parametrize(
    "text",
    [
        "Iemand (jan_de.vries-x@voorbeeld.nl) vraagt toegang aan.",
        "Overheidsorganisaties (TOOI)",
        "Zie https://voorbeeld.nl/a_b/?uri=c_d#e_f",
    ],
)
def test_ordinary_text_gets_no_backslash(text):
    assert escape_mattermost_prose(text) == text
    assert without_mentions(text) == text


# How the server cuts a text in words before it looks for a mention.
def _mentions(text: str) -> set[str]:
    words = re.split(r"[^\w:.\-@]+", text)
    parts = {part for word in words for part in re.split(r"[.\-:]", word)}
    return {part for part in parts | set(words) if part.startswith("@") and part[1:]}


@pytest.mark.parametrize(
    "text",
    [
        "@channel",
        "\\@channel",
        "a.@channel",
        "-@all",
        "a@b.@channel.nl",
        "https://voorbeeld.nl/@channel",
        "https://voorbeeld.nl:@channel",
    ],
)
def test_nobody_is_called(text):
    assert _mentions(text)
    assert not _mentions(escape_mattermost_prose(text))
    assert not _mentions(without_mentions(text))


def test_no_markup_or_link_gets_through():
    assert escape_mattermost_prose("[a](http://x.nl)") == "\\[a\\](http://x.nl)"
    # A backslash of their own does not undo ours.
    assert escape_mattermost_prose("a\\](b)") == "a\\\\\\](b)"
    assert escape_mattermost_prose("**a** `b`") == "\\*\\*a\\*\\* \\`b\\`"
    assert "~~" not in escape_mattermost_prose("~~a~~")
    assert ZERO_WIDTH_SPACE in escape_mattermost_prose("~kanaal")


def test_in_the_text_of_a_link_a_parenthesis_ends_nothing():
    assert escape_mattermost_md("x](http://y.nl)") == "x\\]\\(http://y.nl\\)"


def test_a_notification_shows_what_it_says(monkeypatch):
    service = MattermostService(None)
    monkeypatch.setattr(service.settings, "FRONTEND_URL", "https://app.test")
    _, props = service.format_notification(
        Notification(
            type="access_request",
            title="Nieuw verzoek: A_B (team) @channel",
            message="A (a_b@voorbeeld.nl) vraagt toegang. @channel **nu**",
        )
    )
    [attachment] = props["attachments"]
    title = f"Nieuw verzoek: A_B (team) @{ZERO_WIDTH_SPACE}channel"
    assert attachment["title"] == attachment["fallback"] == title
    assert attachment["text"] == (
        f"A (a_b@voorbeeld.nl) vraagt toegang. "
        f"@{ZERO_WIDTH_SPACE}channel \\*\\*nu\\*\\*"
    )
