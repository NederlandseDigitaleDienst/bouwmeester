"""VLAM (Dutch government sovereign LLM) provider — OpenAI-compatible API.

Capabilities: PUBLIC + INTERNAL + CONFIDENTIAL (sovereign, government-operated).
"""

import base64
import logging
from typing import Any

from openai import AsyncOpenAI

from bouwmeester.services.llm.base import (
    BaseLLMService,
    DataSensitivity,
    ProviderCapabilities,
)

logger = logging.getLogger(__name__)

#: A model that thinks first spends its budget on that too. With room for the
#: answer alone, it is cut off before the answer starts. Only what is used counts.
MIN_TOKENS = 4096


def answer_text(response: Any) -> str:
    """The text of an answer. Logs why it is empty or cut off, not the text."""
    choice = response.choices[0]
    text = choice.message.content or ""
    finish = getattr(choice, "finish_reason", None)
    if not text.strip() or finish == "length":
        usage = getattr(response, "usage", None)
        logger.warning(
            "VLAM-antwoord %s: finish_reason=%s, %s tokens, denktekst=%s",
            "afgekapt" if text.strip() else "leeg",
            finish,
            getattr(usage, "completion_tokens", "?"),
            bool(getattr(choice.message, "reasoning_content", None)),
        )
    return text


class VlamLLMService(BaseLLMService):
    """VLAM via OpenAI-compatible API.

    Government-operated, so all data sensitivity levels are permitted.
    """

    capabilities = ProviderCapabilities(
        allowed_data={
            DataSensitivity.PUBLIC,
            DataSensitivity.INTERNAL,
            DataSensitivity.CONFIDENTIAL,
        },
    )

    def __init__(self, api_key: str, base_url: str, model: str) -> None:
        self._client = AsyncOpenAI(api_key=api_key, base_url=base_url)
        self._model = model

    async def _complete(self, prompt: str, max_tokens: int = 1024) -> str:
        response = await self._client.chat.completions.create(
            model=self._model,
            max_tokens=max(max_tokens, MIN_TOKENS),
            messages=[{"role": "user", "content": prompt}],
        )
        return answer_text(response)

    async def read_image(self, content: bytes, content_type: str) -> str:
        """The text in an image, such as a screenshot of a mail; empty if none."""
        from bouwmeester.services.llm.prompts import READ_IMAGE_PROMPT

        data = base64.b64encode(content).decode("ascii")
        url = f"data:{content_type};base64,{data}"
        # The caller reads a channel message by message: do not hold it up.
        response = await self._client.with_options(
            timeout=30, max_retries=0
        ).chat.completions.create(
            model=self._model,
            max_tokens=MIN_TOKENS,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": READ_IMAGE_PROMPT},
                        {"type": "image_url", "image_url": {"url": url}},
                    ],
                }
            ],
        )
        text = answer_text(response).strip()
        return "" if text.strip(" .") == "GEEN_TEKST" else text

    async def chat_with_tools(
        self,
        messages: list[dict],
        tools: list[dict],
        max_tokens: int = 2048,
    ) -> Any:
        """Multi-turn chat with OpenAI-compatible function calling."""
        kwargs: dict = {
            "model": self._model,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        if tools:
            kwargs["tools"] = tools
            kwargs["tool_choice"] = "auto"
        return await self._client.chat.completions.create(**kwargs)
