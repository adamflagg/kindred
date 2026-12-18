"""A season facts source for tests: each year's aid application deadline, and the years asked for."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date

from bunking.financial_aid.rules.season_facts import SeasonFacts


class FakeFacts:
    """`fetch(year)` answers `deadlines[year]` (no entry: no deadline) and records the year."""

    def __init__(self, deadlines: Mapping[int, date | None] | None = None) -> None:
        self.deadlines: dict[int, date | None] = dict(deadlines or {})
        self.calls: list[int] = []

    async def fetch(self, year: int) -> SeasonFacts:
        self.calls.append(year)
        return SeasonFacts(year=year, application_deadline=self.deadlines.get(year))
