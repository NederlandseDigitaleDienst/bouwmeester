"""Shared financial calculation utilities."""

from decimal import Decimal
from typing import Any

from sqlalchemy import case


def calculate_uitnutting(
    budget: Decimal,
    gerealiseerd: Decimal,
) -> float | None:
    """Calculate utilization percentage from budget and realized spending.

    Returns None if budget is zero or negative.
    """
    if budget and budget > 0:
        return float(gerealiseerd / budget * 100)
    return None


def telt_mee(bedrag: Any, status: Any) -> Any:
    """SQL: a budget as it counts in a total.

    The budget of a cancelled opdracht is free again and does not count. What
    was already spent on it does, so never use this for gerealiseerd.
    """
    return case((status == "geannuleerd", 0), else_=bedrag)
