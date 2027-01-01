"""VLAM (Dutch government sovereign LLM) provider — OpenAI-compatible API.

Capabilities: PUBLIC + INTERNAL + CONFIDENTIAL (sovereign, government-operated).
"""

import base64
from typing import Any

from openai import AsyncOpenAI

from bouwmeester.services.llm.base import (
    BaseLLMService,
    DataSensitivity,
    ProviderCapabilities,
)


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
            max_tokens=max_tokens,
            messages=[{"role": "user", "content": prompt}],
        )
        return response.choices[0].message.content or ""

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
            max_tokens=2048,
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
        text = (response.choices[0].message.content or "").strip()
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
