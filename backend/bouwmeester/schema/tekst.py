"""Cleaning of text fields that more than one schema has."""


def strip_or_none(value: str | None) -> str | None:
    """Without spaces around it; empty means nothing. For ``field_validator``."""
    return (value.strip() or None) if isinstance(value, str) else value
