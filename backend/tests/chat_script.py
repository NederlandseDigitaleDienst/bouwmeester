"""Talk to the assistant with a language model that follows a script."""

import json
from types import SimpleNamespace
from typing import Any

from bouwmeester.api.routes import chat as chat_routes
from tests.factories import client_as


class NoCardError(AssertionError):
    """The assistant refused the change before anyone could confirm it."""


def call(name: str, **args: Any) -> SimpleNamespace:
    """One tool call by the model."""
    return SimpleNamespace(name=name, arguments=json.dumps(args))


class ScriptedLLM:
    """Gives the scripted answers in order, and keeps what it was sent.

    An answer is a text, or a list of tool calls.  Without tools on offer a
    model can only write, so then it does, and the script waits.
    """

    def __init__(self, *script: str | list[SimpleNamespace]) -> None:
        self.script = list(script)
        self.sent: list[list[dict]] = []
        self._calls = 0

    async def chat_with_tools(self, messages, tools, max_tokens=0):
        self.sent.append(json.loads(json.dumps(messages)))
        turn = self.script.pop(0) if tools and self.script else "Klaar."
        calls = None
        if not isinstance(turn, str):
            calls = []
            for function in turn:
                self._calls += 1
                calls.append(SimpleNamespace(id=f"c{self._calls}", function=function))
        message = SimpleNamespace(
            content=turn if isinstance(turn, str) else "", tool_calls=calls
        )
        choice = SimpleNamespace(message=message, finish_reason="stop")
        return SimpleNamespace(choices=[choice])

    def results(self) -> list[str]:
        """The tool answers in the conversation as the model last saw it."""
        return [m["content"] for m in self.sent[-1] if m["role"] == "tool"]


def use_llm(monkeypatch, llm: ScriptedLLM) -> ScriptedLLM:
    async def _service(*_args):
        return llm

    monkeypatch.setattr(chat_routes, "get_llm_service_for", _service)
    return llm


async def chat_doet(
    db, monkeypatch, person, functie: str, parameters: dict, body: Any = None
) -> dict:
    """Let the assistant change something as *person*, and confirm the card."""
    args = {"functie": functie, "parameters": parameters}
    if body is not None:
        args["body"] = body
    llm = use_llm(monkeypatch, ScriptedLLM([call("voer_uit", **args)]))
    async with client_as(db, person) as client:
        response = await client.post("/api/chat", json={"message": "Doe dit"})
        assert response.status_code == 200, response.text
        answer = response.json()
        cards = answer["message"]["pending_actions"]
        if not cards:
            raise NoCardError(llm.results()[-1])
        response = await client.post(
            "/api/chat/confirm",
            json={
                "conversation_id": answer["conversation_id"],
                "action_id": cards[0]["action_id"],
                "approved": True,
            },
        )
        assert response.status_code == 200, response.text
        return response.json()["message"]["actions"][0]
