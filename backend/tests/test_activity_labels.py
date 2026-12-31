"""Every logged event has a Dutch label in the audit log."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_every_logged_event_has_a_label():
    call = re.compile(
        r"(?:log_activity|activity_service\.log|_log\w*)\((?:[^()]|\([^()]*\))*?"
        r"\"([a-z_]+\.[a-z_]+)\"",
    )
    logged = set()
    for folder in ("api", "services", "core"):
        for path in (ROOT / "backend" / "bouwmeester" / folder).rglob("*.py"):
            logged |= set(call.findall(path.read_text()))
    assert len(logged) > 80

    types = (ROOT / "frontend" / "src" / "types" / "index.ts").read_text()
    start = types.index("EVENT_TYPE_LABELS")
    labels = set(re.findall(r"'([a-z_]+\.[a-z_]+)':", types[start:]))
    assert logged - labels == set()
