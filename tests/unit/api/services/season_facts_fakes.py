"""A season facts source for tests: each year's aid application deadline and session prices, and the years asked
for."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime

from bunking.financial_aid.rules.schema import AidRules
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice


def prices_of(rules: AidRules) -> dict[int, SessionPrice]:
    """The season record holding exactly the prices `rules` holds: its tuition, and its Family Camp rates (#3048)."""
    rates = {r.session_cm_id: r for r in rules.cost.family_rates}
    return {
        cm_id: SessionPrice(
            cm_id=cm_id,
            price=rules.cost.tuition.get(cm_id),
            family_rate_standard=rates[cm_id].standard if cm_id in rates else None,
            family_rate_infant=rates[cm_id].infant if cm_id in rates else None,
        )
        for cm_id in sorted({*rules.cost.tuition, *rates})
    }


class FakeFacts:
    """`fetch(year)` answers `deadlines[year]` (no entry: no deadline) and `prices[year]` (no entry: no session
    priced) and `cancelled[year]` (session to when it was marked), and records the year."""

    def __init__(
        self,
        deadlines: Mapping[int, date | None] | None = None,
        prices: Mapping[int, Mapping[int, SessionPrice]] | None = None,
        cancelled: Mapping[int, Mapping[int, datetime]] | None = None,
    ) -> None:
        self.deadlines: dict[int, date | None] = dict(deadlines or {})
        self.prices: dict[int, Mapping[int, SessionPrice]] = dict(prices or {})
        self.cancelled: dict[int, Mapping[int, datetime]] = dict(cancelled or {})
        self.calls: list[int] = []

    async def fetch(self, year: int) -> SeasonFacts:
        self.calls.append(year)
        return SeasonFacts(
            year=year,
            application_deadline=self.deadlines.get(year),
            prices=dict(self.prices.get(year, {})),
            cancelled=dict(self.cancelled.get(year, {})),
        )
