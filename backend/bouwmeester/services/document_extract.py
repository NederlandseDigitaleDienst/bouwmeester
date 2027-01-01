"""Text extraction from uploaded documents (PDF, Word, ODT, TXT, mail)."""

import logging
import resource
import subprocess
import sys
from pathlib import Path

logger = logging.getLogger(__name__)

# Truncate extracted text to stay within LLM token limits.
MAX_EXTRACTED_CHARS = 15_000

# A small file can unpack to gigabytes (Word and ODT are zip files, a PDF has
# compressed streams).  Reading it happens in a process of its own with these
# limits, so that such a file costs its own text and not the application.
MAX_EXTRACT_SECONDS = 20
MAX_EXTRACT_BYTES = 768 * 1024 * 1024

# MIME types that are images (handled as vision content, not text extraction).
EML_CONTENT_TYPE = "message/rfc822"
MSG_CONTENT_TYPE = "application/vnd.ms-outlook"
PPTX_CONTENT_TYPE = (
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
)
IMAGE_CONTENT_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}

#: A slide is a few kilobytes of text; more than this is no slide.
MAX_SLIDE_BYTES = 5_000_000


def extract_text(
    path: Path, content_type: str, max_chars: int = MAX_EXTRACTED_CHARS
) -> str | None:
    """Extract text from a document file. Returns None for images.

    `max_chars` overrides the default cap. Parliamentary documents can run
    to hundreds of thousands of characters and mention a search term
    halfway through, so the caller that searches within the text needs the
    whole thing; it does its own trimming around the match.
    """
    if content_type in IMAGE_CONTENT_TYPES:
        return None
    command = [sys.executable, "-m", __name__, str(path), content_type, str(max_chars)]
    try:
        done = subprocess.run(
            command, capture_output=True, timeout=MAX_EXTRACT_SECONDS * 2, check=True
        )
    except (subprocess.SubprocessError, OSError) as exc:
        logger.warning("No text from %s (%s): %s", path, content_type, exc)
        return None
    return done.stdout.decode("utf-8", errors="replace") or None


def _read(path: Path, content_type: str, max_chars: int) -> str | None:
    try:
        if content_type == "application/pdf":
            return _extract_pdf(path, max_chars)
        docx_type = (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        if content_type == docx_type:
            return _extract_docx(path, max_chars)
        if content_type == "application/msword":
            # Old binary .doc format — python-docx only handles .docx
            logger.info("Skipping text extraction for legacy .doc file: %s", path)
            return None
        if content_type == "application/vnd.oasis.opendocument.text":
            return _extract_odt(path, max_chars)
        if content_type == "text/plain":
            return _extract_txt(path, max_chars)
        if content_type == EML_CONTENT_TYPE:
            return _extract_eml(path, max_chars)
        if content_type == MSG_CONTENT_TYPE:
            return _extract_msg(path, max_chars)
        if content_type == PPTX_CONTENT_TYPE:
            return _extract_pptx(path, max_chars)
    except Exception:
        logger.exception("Failed to extract text from %s (%s)", path, content_type)
        return None

    return None


def extract_text_from_bytes(
    data: bytes, content_type: str, max_chars: int = MAX_EXTRACTED_CHARS
) -> str | None:
    """`extract_text` for content in memory, such as a file from object storage.

    The extractors read from a path, so the bytes go through a temporary file
    that is removed again afterwards. Blocking: run it in a thread.
    """
    if content_type in IMAGE_CONTENT_TYPES:
        return None

    from tempfile import NamedTemporaryFile

    with NamedTemporaryFile(delete=False) as tmp:
        tmp.write(data)
        tmp_path = Path(tmp.name)
    try:
        return extract_text(tmp_path, content_type, max_chars)
    finally:
        tmp_path.unlink(missing_ok=True)


def _extract_pdf(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    from pdfminer.high_level import extract_text as pdf_extract

    text = pdf_extract(str(path))
    return _truncate(text, max_chars)


def _extract_docx(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    from docx import Document

    doc = Document(str(path))
    text = "\n".join(_docx_lines(doc))
    return _truncate(text, max_chars)


def _docx_lines(container) -> list[str]:  # type: ignore[no-untyped-def]
    """The text of a Word document in reading order, tables included.

    `doc.paragraphs` gives the loose paragraphs only and leaves out
    everything that stands in a table. A "Lijst van vragen" of the Tweede
    Kamer is a table from the first question to the last: of one such
    document of October 2026 this gave 1,407 characters, the cover page,
    where the search of the source had found six followed terms in the
    questions. The model then judged a cover page, scored it 5 out of
    100, and the document was never alerted.

    A row becomes one line, its cells apart with " | ". A cell that is
    merged over several columns comes by once. A table in a cell is read
    the same way.
    """
    from docx.table import Table

    lines: list[str] = []
    for block in container.iter_inner_content():
        if isinstance(block, Table):
            for row in block.rows:
                cells: list[str] = []
                seen: set[int] = set()
                for cell in row.cells:
                    # A merged cell is given once per column it spans.
                    if id(cell._tc) in seen:
                        continue
                    seen.add(id(cell._tc))
                    text = " ".join(_docx_lines(cell))
                    if text:
                        cells.append(text)
                if cells:
                    lines.append(" | ".join(cells))
        elif block.text.strip():
            lines.append(block.text.strip())
    return lines


def _extract_pptx(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    """The text on the slides, in order; python-pptx is not worth it for this."""
    import re
    from zipfile import ZipFile

    from lxml import etree

    # No entities or addresses: the file comes from outside.
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    a = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    lines: list[str] = []
    with ZipFile(path) as zipped:
        found = [
            (int(m[1]), info)
            for info in zipped.infolist()
            if (m := re.fullmatch(r"ppt/slides/slide(\d+)\.xml", info.filename))
        ]
        for number, info in sorted(found, key=lambda f: f[0]):
            if info.file_size > MAX_SLIDE_BYTES:
                continue
            slide = etree.fromstring(zipped.read(info), parser)
            lines.append(f"Dia {number}")
            for paragraph in slide.iter(f"{a}p"):
                text = "".join(t.text or "" for t in paragraph.iter(f"{a}t"))
                if text.strip():
                    lines.append(text.strip())
            if sum(map(len, lines)) > max_chars:
                break
    return _truncate("\n".join(lines), max_chars)


def _extract_odt(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    from odf.opendocument import load
    from odf.text import P

    doc = load(str(path))
    paragraphs = []
    for p in doc.getElementsByType(P):
        text = ""
        for node in p.childNodes:
            if hasattr(node, "data"):
                text += node.data
            elif hasattr(node, "__str__"):
                text += str(node)
        if text.strip():
            paragraphs.append(text)
    return _truncate("\n".join(paragraphs), max_chars)


def _extract_txt(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    content = path.read_text(encoding="utf-8", errors="replace")
    return _truncate(content, max_chars)


def _mail_text(
    subject: str | None, sender: str | None, sent: str | None, body: str
) -> str:
    head = [("Onderwerp", subject), ("Van", sender), ("Datum", sent)]
    lines = [f"{label}: {value}" for label, value in head if value]
    return "\n".join([*lines, "", body.strip()])


def _html_text(html: str) -> str:
    """The readable text of an HTML mail, one line per block."""
    import re
    from html.parser import HTMLParser

    blocks = {"br", "p", "div", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6"}

    class Reader(HTMLParser):
        def __init__(self) -> None:
            super().__init__()
            self.parts: list[str] = []
            self.hidden = 0

        def handle_starttag(self, tag, attrs):  # type: ignore[no-untyped-def]
            if tag in ("style", "script"):
                self.hidden += 1
            elif tag == "br":
                self.parts.append("\n")

        def handle_endtag(self, tag):  # type: ignore[no-untyped-def]
            if tag in ("style", "script"):
                self.hidden = max(0, self.hidden - 1)
            elif tag in blocks:
                self.parts.append("\n")
            elif tag in ("td", "th"):
                self.parts.append(" ")

        def handle_data(self, data):  # type: ignore[no-untyped-def]
            if not self.hidden:
                self.parts.append(re.sub(r"\s+", " ", data))

    reader = Reader()
    reader.feed(html)
    lines = [line.strip() for line in "".join(reader.parts).split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def _extract_eml(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    from email import message_from_bytes, policy

    mail = message_from_bytes(path.read_bytes(), policy=policy.default)
    part = mail.get_body(preferencelist=("plain", "html"))
    body = part.get_content() if part is not None else ""
    if part is not None and part.get_content_subtype() == "html":
        body = _html_text(body)
    return _truncate(
        _mail_text(mail["subject"], mail["from"], mail["date"], body), max_chars
    )


def _extract_msg(path: Path, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    """The text of a mail as Outlook saves it: an OLE file, a stream per property."""
    import olefile

    with olefile.OleFileIO(str(path)) as ole:

        def prop(tag: str) -> str:
            for kind, encoding in (("001F", "utf-16-le"), ("001E", "cp1252")):
                name = f"__substg1.0_{tag}{kind}"
                if ole.exists(name):
                    data = ole.openstream(name).read()
                    return data.decode(encoding, errors="replace").strip("\0 ")
            return ""

        body = prop("1000")
        if not body and ole.exists("__substg1.0_10130102"):
            html = ole.openstream("__substg1.0_10130102").read()
            body = _html_text(html.decode("utf-8", errors="replace"))
        name, address = prop("0C1A"), prop("5D01") or prop("0C1F")
        # An address inside Exchange is a path that says nothing to anyone.
        if "@" not in address:
            address = ""
        sender = f"{name} <{address}>" if name and address else name or address
        return _truncate(_mail_text(prop("0037"), sender, None, body), max_chars)


def _truncate(text: str, max_chars: int = MAX_EXTRACTED_CHARS) -> str | None:
    text = text.strip()
    if not text:
        return None
    if len(text) > max_chars:
        return text[:max_chars] + "\n\n[... tekst afgekapt ...]"
    return text


if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_CPU, (MAX_EXTRACT_SECONDS, MAX_EXTRACT_SECONDS))
    resource.setrlimit(resource.RLIMIT_AS, (MAX_EXTRACT_BYTES, MAX_EXTRACT_BYTES))
    found = _read(Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]))
    sys.stdout.buffer.write((found or "").encode("utf-8", errors="replace"))
