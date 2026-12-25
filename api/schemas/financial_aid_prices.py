"""Reports › Year over year, prices beside aid (kindred#3668): season totals only, never a camper, a family or an id."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel


class PricesRowOut(BaseModel):
    """One season. What each figure counts is bunking/financial_aid/reports/prices.py's header. None: not known."""

    year: int
    to_date: bool
    price_per_day: float | None
    price_change_pct: float | None  # against the season before
    fees: float | None
    aid: float | None
    aid_pct_of_fees: float | None
    aid_pct_of_recipient_fees: float | None
    pct_of_campers: float | None
    enrolled: int | None
    new: int | None
    waitlisted: int | None
    no_spot: int | None
    unpriced: list[str]  # the enrolled sessions with no price, by name: why the figures built on fees are blank


class PricesResponse(BaseModel):
    year: int
    figures_on: date
    rows: list[PricesRowOut]  # oldest first
