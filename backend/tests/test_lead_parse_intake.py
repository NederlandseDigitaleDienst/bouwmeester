"""What the intake of a lead sends to VLAM, and what it does when that fails."""

import io
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from docx import Document
from openai import BadRequestError

ANSWER = json.dumps({"title": "Gemeente Testdam", "suggested_tags": []})
PNG = ("files", ("logo.png", b"\x89PNG\r\n\x1a\n", "image/png"))


@pytest.fixture
def llm():
    create = AsyncMock(
        return_value=SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=ANSWER))]
        )
    )
    fake = SimpleNamespace(
        _model="test",
        _complete=AsyncMock(return_value=ANSWER),
        _client=SimpleNamespace(
            chat=SimpleNamespace(completions=SimpleNamespace(create=create))
        ),
        create=create,
    )
    with patch(
        "bouwmeester.services.llm.factory.get_llm_service_for",
        new=AsyncMock(return_value=fake),
    ):
        yield fake


def _refuses_images(llm):
    response = httpx.Response(400, request=httpx.Request("POST", "http://llm"))
    llm.create.side_effect = BadRequestError("no images", response=response, body=None)


async def test_reads_the_text_of_a_word_file(client, llm):
    doc = Document()
    doc.add_paragraph("Wij zoeken hulp bij de bijstand.")
    buffer = io.BytesIO()
    doc.save(buffer)
    kind = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    resp = await client.post(
        "/api/leads/parse-intake",
        files=[("files", ("vraag.docx", buffer.getvalue(), kind))],
    )
    assert resp.status_code == 200, resp.text
    prompt = llm._complete.await_args.args[0]
    assert "Wij zoeken hulp bij de bijstand." in prompt
    assert "PK\x03\x04" not in prompt


async def test_mail_with_a_logo_survives_a_model_without_images(client, llm):
    _refuses_images(llm)
    resp = await client.post(
        "/api/leads/parse-intake",
        data={"raw_text": "Past Regelrecht bij ons?"},
        files=[PNG],
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "Gemeente Testdam"
    assert "Past Regelrecht bij ons?" in llm._complete.await_args.args[0]


async def test_only_an_image_says_that_it_failed(client, llm):
    _refuses_images(llm)
    resp = await client.post("/api/leads/parse-intake", files=[PNG])
    assert resp.status_code == 500
    llm._complete.assert_not_awaited()
