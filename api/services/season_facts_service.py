"""Season facts service (#3236): read the aid deadline, and write it until Round 1 posts."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import date
from decimal import Decimal
from typing import Protocol

from api.schemas.season_facts import SeasonFactsOut, SessionPriceOut
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice


class SeasonLockedError(Exception):
    def __init__(self, year: int) -> None:
        super().__init__(f"Round 1 has posted for {year}; its prices and aid deadline are locked")
        self.year = year


class PriceValidationError(ValueError):
    """The price rows are refused (the router answers 422); nothing was written."""


def _dollars(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


def _check(prices: Sequence[SessionPrice], known: set[int]) -> None:
    seen: set[int] = set()
    for row in prices:
        if row.cm_id in seen:
            raise PriceValidationError(f"Session {row.cm_id} appears twice")
        seen.add(row.cm_id)
        if row.cm_id not in known:
            raise PriceValidationError(f"Session {row.cm_id} has no row this year")
        for value in (row.price, row.family_rate_standard, row.family_rate_infant):
            if value is not None and not (value.is_finite() and value > 0):
                raise PriceValidationError(f"A price is above 0, or blank (session {row.cm_id})")
        if (row.family_rate_standard is None) != (row.family_rate_infant is None):
            raise PriceValidationError(f"Session {row.cm_id}: a Family Camp rate needs both values, or neither")


class _Repository(Protocol):
    async def fetch(self, year: int) -> SeasonFacts: ...

    async def round_one_posted(self, year: int) -> bool: ...

    async def write_deadline(self, year: int, day: date | None) -> None: ...

    async def fetch_prices(self, year: int) -> list[SessionPrice]: ...

    async def write_prices(self, year: int, prices: Sequence[SessionPrice]) -> None: ...


class SeasonFactsService:
    def __init__(self, repository: _Repository, invalidate: Callable[[], object] | None = None) -> None:
        """`invalidate` clears every server cache that reads camp_sessions; the router passes the real one."""
        self._repo = repository
        self._invalidate = invalidate

    async def read(self, year: int) -> SeasonFactsOut:
        facts = await self._repo.fetch(year)
        prices = sorted(await self._repo.fetch_prices(year), key=lambda p: p.cm_id)
        return SeasonFactsOut(
            year=year,
            application_deadline=facts.application_deadline,
            locked=await self._repo.round_one_posted(year),
            prices=[
                SessionPriceOut(
                    cm_id=p.cm_id,
                    price=_dollars(p.price),
                    family_rate_standard=_dollars(p.family_rate_standard),
                    family_rate_infant=_dollars(p.family_rate_infant),
                )
                for p in prices
            ],
        )

    async def set_deadline(self, year: int, day: date | None) -> SeasonFactsOut:
        if await self._repo.round_one_posted(year):
            raise SeasonLockedError(year)
        await self._repo.write_deadline(year, day)
        return await self.read(year)

    async def set_prices(self, year: int, prices: Sequence[SessionPrice]) -> SeasonFactsOut:
        """All or nothing: refuse a locked season, then every bad row, before writing any. Only the rows named change."""
        if await self._repo.round_one_posted(year):
            raise SeasonLockedError(year)
        _check(prices, {p.cm_id for p in await self._repo.fetch_prices(year)})
        await self._repo.write_prices(year, prices)
        if self._invalidate is not None:
            self._invalidate()
        return await self.read(year)
