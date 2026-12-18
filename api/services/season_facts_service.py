"""Season facts service (#3236): read the aid deadline, and write it until Round 1 posts."""

from __future__ import annotations

from datetime import date
from typing import Protocol

from api.schemas.season_facts import SeasonFactsOut
from bunking.financial_aid.rules.season_facts import SeasonFacts


class SeasonLockedError(Exception):
    def __init__(self, year: int) -> None:
        super().__init__(f"Round 1 has posted for {year}; its prices and aid deadline are locked")
        self.year = year


class _Repository(Protocol):
    async def fetch(self, year: int) -> SeasonFacts: ...

    async def round_one_posted(self, year: int) -> bool: ...

    async def write_deadline(self, year: int, day: date | None) -> None: ...


class SeasonFactsService:
    def __init__(self, repository: _Repository) -> None:
        self._repo = repository

    async def read(self, year: int) -> SeasonFactsOut:
        facts = await self._repo.fetch(year)
        return SeasonFactsOut(
            year=year, application_deadline=facts.application_deadline, locked=await self._repo.round_one_posted(year)
        )

    async def set_deadline(self, year: int, day: date | None) -> SeasonFactsOut:
        if await self._repo.round_one_posted(year):
            raise SeasonLockedError(year)
        await self._repo.write_deadline(year, day)
        return await self.read(year)
