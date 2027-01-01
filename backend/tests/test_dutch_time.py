"""Dutch time, and addresses of pages in the app."""

from datetime import UTC, datetime

from bouwmeester.core.config import get_settings
from bouwmeester.utils.app_links import app_url, lead_path, safe_app_url
from bouwmeester.utils.dutch_time import hhmm


def test_hhmm_is_the_time_in_the_netherlands():
    assert hhmm(datetime(2027, 1, 1, 23, 30, tzinfo=UTC)) == "00:30"
    assert hhmm(datetime(2026, 7, 1, 12, 0, tzinfo=UTC)) == "14:00"


def test_app_url_copes_with_a_slash_at_the_end(monkeypatch):
    monkeypatch.setattr(get_settings(), "FRONTEND_URL", "https://app.test/")
    assert app_url(lead_path("x")) == "https://app.test/leads?lead=x"
    assert safe_app_url("/c/a") == "https://app.test/c/a"


def test_safe_app_url_gives_no_link_without_a_web_address(monkeypatch):
    monkeypatch.setattr(get_settings(), "FRONTEND_URL", "javascript:alert(1)")
    assert safe_app_url("/c/a") is None
