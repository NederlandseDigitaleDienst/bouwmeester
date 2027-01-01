"""Reading what a model answers when it may call tools.

The model behind VLAM changes without us knowing. So this takes an answer as it
comes: with the calls in their own field or written out in the text, with or
without the thinking before it, cut off, or empty.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from openai import APIError, APIStatusError

from bouwmeester.services.llm.base import BaseLLMService

logger = logging.getLogger(__name__)

_THINK = re.compile(r"<think>.*?(?:</think>|\Z)", re.DOTALL)
# Thinking of which only the end came through.
_THINK_END = re.compile(r"\A.*?</think>", re.DOTALL)
_MARK = re.compile(r"\[TOOL_CALLS?\]|<tool_calls?>|<｜DSML｜[^>]*>", re.I)
_NAMED = re.compile(r"\s*([\w.-]+)\s*(?:\[ARGS\])?\s*(?=\{)")
# What a model that thinks needs before its answer starts.
MAX_TOKENS = 8192


class NoAnswerError(RuntimeError):
    """The model is away, or twice gave nothing to go on with."""


@dataclass(frozen=True)
class Call:
    id: str
    name: str
    arguments: str


@dataclass
class Reply:
    text: str = ""
    calls: list[Call] = field(default_factory=list)
    cut_off: bool = False
    reasoning: str | None = None

    def as_message(self) -> dict:
        """The turn of the assistant, for the next request."""
        message: dict[str, Any] = {"role": "assistant", "content": self.text}
        if self.calls:
            message["tool_calls"] = [
                {
                    "id": c.id,
                    "type": "function",
                    "function": {"name": c.name, "arguments": c.arguments},
                }
                for c in self.calls
            ]
        if self.reasoning:
            # DeepSeek refuses the next round of a tool call without it.
            message["reasoning_content"] = self.reasoning
        return message


def loads(text: str | None) -> Any:
    """JSON of a model: a real line break in a text and a last comma are fine."""
    text = text or "{}"
    try:
        return json.loads(text, strict=False)
    except ValueError:
        return json.loads(re.sub(r",\s*([}\]])", r"\1", text), strict=False)


def clean(text: str | None) -> str:
    """The answer without the thinking and without calls written as text."""
    text = _THINK.sub("", text or "")
    if "</think>" in text:
        text = _THINK_END.sub("", text)
    if mark := _MARK.search(text):
        text = text[: mark.start()]
    return text.strip()


def _call(name: Any, arguments: Any) -> Call | None:
    if not isinstance(name, str) or not name:
        return None
    if not isinstance(arguments, str):
        arguments = json.dumps(arguments or {}, ensure_ascii=False)
    # Nine letters and digits: some models accept no other id.
    return Call(uuid.uuid4().hex[:9], name, arguments)


def written_calls(text: str | None, names: set[str]) -> list[Call]:
    """Calls that a model wrote in its text because its server missed them.

    Only for tools that were on offer, and only when the answer starts with
    them: further on it can be a quote of something the model read.
    """
    text = _THINK.sub("", text or "").strip()
    if not _MARK.match(text):
        return []
    decoder = json.JSONDecoder(strict=False)
    found: list[Call] = []
    for mark in _MARK.finditer(text):
        rest = text[mark.end() :]
        named = _NAMED.match(rest)
        start = named.end() if named else len(rest) - len(rest.lstrip())
        try:
            value, _ = decoder.raw_decode(rest[start:])
        except ValueError:
            continue
        rows = (
            [{"name": named[1], "arguments": value}]
            if named
            else value
            if isinstance(value, list)
            else [value]
        )
        for row in rows:
            if isinstance(row, dict) and row.get("name") in names:
                if call := _call(
                    row["name"], row.get("arguments", row.get("parameters"))
                ):
                    found.append(call)
    return found


def read_reply(response: Any, tools: list[dict]) -> Reply:
    """One answer. Empty when there is nothing in it to use."""
    choices = getattr(response, "choices", None) or []
    if not choices:
        return Reply()
    message = choices[0].message
    calls = [
        Call(c.id, c.function.name, c.function.arguments or "{}")
        for c in getattr(message, "tool_calls", None) or []
    ]
    if not calls and tools:
        calls = written_calls(message.content, {t["function"]["name"] for t in tools})
    reasoning = getattr(message, "reasoning_content", None)
    return Reply(
        text=clean(message.content),
        calls=calls,
        cut_off=getattr(choices[0], "finish_reason", None) == "length",
        reasoning=reasoning if isinstance(reasoning, str) else None,
    )


async def ask(
    llm: BaseLLMService,
    messages: list[dict],
    tools: list[dict],
    *,
    seconds: float = 60.0,
) -> Reply:
    """One round, tried twice. Raises ``NoAnswerError`` and never an empty reply."""
    why = ""
    for _ in range(2):
        try:
            async with asyncio.timeout(seconds):
                response = await llm.chat_with_tools(
                    messages, tools, max_tokens=MAX_TOKENS
                )
        except APIStatusError as exc:
            why = f"HTTP {exc.status_code}"
            if exc.status_code < 500 and exc.status_code != 429:
                break  # The same question gets the same answer.
            continue
        except (APIError, TimeoutError) as exc:
            why = type(exc).__name__
            continue
        reply = read_reply(response, tools)
        if reply.calls or reply.text:
            return reply
        why = "afgekapt" if reply.cut_off else "leeg"
    logger.warning("Geen bruikbaar antwoord van het taalmodel: %s", why)
    raise NoAnswerError(why)
