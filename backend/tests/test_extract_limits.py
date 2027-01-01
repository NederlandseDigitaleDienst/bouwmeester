"""A small file that unpacks to something huge costs its text, nothing more."""

import io
import resource
import time

import pytest

from bouwmeester.services import document_extract
from bouwmeester.services.document_extract import extract_text_from_bytes

ODT = "application/vnd.oasis.opendocument.text"


def _odt(paragraphs: int) -> bytes:
    import zipfile

    from odf.opendocument import OpenDocumentText

    empty, out = io.BytesIO(), io.BytesIO()
    OpenDocumentText().write(empty)
    body = b"<office:text>" + b"<text:p>a</text:p>" * paragraphs + b"</office:text>"
    with (
        zipfile.ZipFile(empty) as source,
        zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target,
    ):
        for name in source.namelist():
            content = source.read(name)
            target.writestr(name, content.replace(b"<office:text/>", body))
    return out.getvalue()


def test_an_ordinary_file_is_read():
    assert extract_text_from_bytes(_odt(3), ODT) == "a\na\na"
    assert extract_text_from_bytes("één".encode(), "text/plain") == "één"


def test_a_file_that_explodes_gives_no_text(monkeypatch: pytest.MonkeyPatch):
    bomb = _odt(2_000_000)
    assert len(bomb) < 100_000
    before, start = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss, time.monotonic()
    assert extract_text_from_bytes(bomb, ODT) is None
    used = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - before
    assert used < 200 * 1024
    assert time.monotonic() - start < document_extract.MAX_EXTRACT_SECONDS * 2 + 5
