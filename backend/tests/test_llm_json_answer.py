"""An answer of a model with more, or less, around the JSON than was asked."""

import json
from types import SimpleNamespace

import pytest

from bouwmeester.services.llm.base import BaseLLMService
from bouwmeester.services.llm.json_answer import (
    LegeLLMResponsError,
    UnreadableAnswerError,
    read_json,
)
from bouwmeester.services.llm.vlam_service import MIN_TOKENS, VlamLLMService

YES = '{"is_lead": true, "proposed_title": "Testdam", "confidence": 0.9}'


@pytest.mark.parametrize(
    "text",
    [
        YES,
        f"<think>Is {{dit}} een lead? Ja.</think>\n{YES}",
        f"Ik denk na.</think>{YES}",
        f"Hier is mijn oordeel:\n{YES}\nLaat maar weten.",
        f"Zo:\n```json\n{YES}\n```\nklaar",
        f"```\n{YES}\n```",
        f'Voorbeeld: {{"a": 1}}. Mijn antwoord: {YES}',
        YES[:-1] + ",}",
    ],
)
def test_finds_the_json(text):
    assert read_json(text)["proposed_title"] == "Testdam"


def test_line_break_inside_a_text():
    assert read_json('{"a": "een\ntwee"}') == {"a": "een\ntwee"}


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        (YES[:40], "afgekapt"),
        ('{"is_lead": true, "extra": {"a": 1}, "proposed_ti', "afgekapt"),
        ("Dit is een lead van Kim Proef.", "geen_json"),
        ("{geen json}", "kapot"),
    ],
)
def test_names_what_is_wrong_without_the_text(text, reason):
    with pytest.raises(UnreadableAnswerError) as caught:
        read_json(text)
    assert caught.value.reason == reason
    assert "Kim" not in str(caught.value)


@pytest.mark.parametrize("text", ["", None, "<think>nog bezig met denken"])
def test_empty(text):
    with pytest.raises(LegeLLMResponsError):
        read_json(text)


class Scripted(BaseLLMService):
    def __init__(self, *answers):
        self.answers = list(answers)
        self.asked = []

    async def _complete(self, prompt: str, max_tokens: int = 1024) -> str:
        self.asked.append((prompt, max_tokens))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


async def _classify(llm):
    return await llm.classify_mattermost_lead_candidate(
        message="Kim Proef wil helpen",
        initiatief_naam="Proef",
        channel_display_name="Leads",
        recent_leads=[],
    )


async def test_asks_again_with_more_room():
    llm = Scripted(YES[:30], YES)
    result = await _classify(llm)
    assert result.is_lead and result.judged
    assert result.unreadable == "afgekapt"
    assert llm.asked[1][1] > llm.asked[0][1]


async def test_twice_unreadable_is_no_verdict_and_no_outage():
    for second in ("", json.dumps({"iets": "anders"}), RuntimeError("weg")):
        result = await _classify(Scripted("", second))
        assert not result.judged
        assert not result.failed
        assert not result.reasoning


async def test_outage_is_tried_later():
    result = await _classify(Scripted(RuntimeError("weg")))
    assert result.failed


async def test_vlam_leaves_room_to_think_and_logs_no_text(caplog):
    asked = {}

    async def create(**kwargs):
        asked.update(kwargs)
        message = SimpleNamespace(content="Kim Proef", reasoning_content="Kim")
        return SimpleNamespace(
            choices=[SimpleNamespace(message=message, finish_reason="length")],
            usage=SimpleNamespace(completion_tokens=4096),
        )

    llm = VlamLLMService("x", "http://vlam", "m")
    llm._client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=create))
    )
    await llm._complete("vraag", max_tokens=64)
    assert asked["max_tokens"] == MIN_TOKENS
    assert "finish_reason=length" in caplog.text
    assert "Kim" not in caplog.text
