"""The season's facts, read and written as config rows (#3236).

The aid application deadline is a `config` row beside the three registration dates: category `registration`,
subcategory the year, value "YYYY-MM-DD". It is written as the superuser client; PocketBase's rules refuse every
other writer, so the API is the only path. This repository never checks the lock (the service does), so a
carry-over script can write a locked season on purpose.
"""

from __future__ import annotations

import asyncio
from datetime import date
from typing import Any, Final

from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from bunking.financial_aid.decisions.rounds import fold_rounds
from bunking.financial_aid.rules.season_facts import SeasonFacts

DEADLINE_KEY: Final = "aid_application_deadline"
_CATEGORY: Final = "registration"


def _filter(year: int) -> str:
    return (
        f'category = "{pb_escape(_CATEGORY)}" && subcategory = "{pb_escape(str(year))}" '
        f'&& config_key = "{pb_escape(DEADLINE_KEY)}"'
    )


class SeasonFactsCorruptError(Exception):
    """The stored deadline is not a YYYY-MM-DD string. Never read as "no deadline": that would price against nothing."""

    def __init__(self, year: int, raw: object) -> None:
        super().__init__(
            f"The {DEADLINE_KEY} stored for {year} is {raw!r}, not a YYYY-MM-DD date; fix or delete the config row"
        )
        self.year = year
        self.raw = raw


class SeasonFactsRepository:
    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def _rows(self, year: int) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection("config").get_full_list, query_params={"filter": _filter(year)}
        )
        return rows

    async def fetch(self, year: int) -> SeasonFacts:
        """The season's facts; no row, or a blank value, is no deadline."""
        rows = await self._rows(year)
        value = getattr(rows[0], "value", None) if rows else None
        if not value:
            return SeasonFacts(year=year, application_deadline=None)
        try:
            if not isinstance(value, str):
                raise TypeError(type(value).__name__)
            return SeasonFacts(year=year, application_deadline=date.fromisoformat(value))
        except (TypeError, ValueError) as exc:
            raise SeasonFactsCorruptError(year, value) from exc

    async def round_one_posted(self, year: int) -> bool:
        """Whether some request of the season has Round 1 posted, as the season's decision events fold (an
        undone post does not count)."""
        rounds = fold_rounds(await FinancialAidDecisionsRepository(self.pb).fetch_round_one_posting_events(year))
        return any(states.get(1) is not None and states[1].posted for states in rounds.values())

    async def write_deadline(self, year: int, day: date | None) -> None:
        """Set the deadline, or delete its row when `day` is None."""
        rows = await self._rows(year)
        collection = self.pb.collection("config")
        if day is None:
            for row in rows:
                await asyncio.to_thread(collection.delete, row.id)
            return
        payload = {
            "category": _CATEGORY,
            "subcategory": str(year),
            "config_key": DEADLINE_KEY,
            "value": day.isoformat(),
            "metadata": {
                "business_category": _CATEGORY,
                "component_type": "date",
                "friendly_name": "Aid Application Deadline",
                "source": "default_config",
            },
            "description": "Last day a family may apply for aid",
        }
        if rows:
            await asyncio.to_thread(collection.update, rows[0].id, payload)
        else:
            await asyncio.to_thread(collection.create, payload)
