"""Text extraction from uploaded documents (PDF, Word, ODT, TXT)."""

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
IMAGE_CONTENT_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}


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
