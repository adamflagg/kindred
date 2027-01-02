"""The rules the aid reads price with, filled from the season's facts (#3236).

The season's own deadline and session prices (#3048) live in the season record, not in the versioned aid rules.
Every path that hands an `AidRules` on for pricing, reports, what-ifs or history is built with a `SeasonFactsRules`
over its rules store: each version it answers has `with_season_facts` written over its document.

Never inside the rules service's own comparisons: the Rules tab's draft diff, approval's section comparisons and
`lock_writes` compare STORED documents, and a hydrated one would show changes nobody made. Validation reads the season
facts through the rules service's own `facts` source, not through this wrapper. Locks pass through untouched.
"""

from __future__ import annotations

from collections.abc import Collection
from datetime import datetime
from typing import TYPE_CHECKING

from api.services.financial_aid_rules_service import RulesVersion, SeasonFactsSource
from bunking.financial_aid.rules.season_facts import SeasonFacts, with_season_facts

if TYPE_CHECKING:  # annotations only: the decisions service's imports reach the intake repository, which builds one
    from api.services.financial_aid_decisions_service import PricingRules
    from api.services.financial_aid_development_service import DevelopmentRules
    from bunking.financial_aid.change_log import AidWrite
    from bunking.financial_aid.rules import SectionName

__all__ = ["SeasonFactsDevelopmentRules", "SeasonFactsRules", "SeasonFactsSource", "hydrated"]


def hydrated(version: RulesVersion, facts: SeasonFacts) -> RulesVersion:
    """`version` with the season's facts written over its document; every other field as read."""
    return version.model_copy(update={"document": with_season_facts(version.document, facts)})


class SeasonFactsRules:
    """PricingRules whose every answered version carries the season's facts: one facts read per call."""

    def __init__(self, inner: PricingRules, facts: SeasonFactsSource) -> None:
        self._inner = inner
        self._facts = facts

    async def _one(self, year: int, found: RulesVersion | None) -> RulesVersion | None:
        return None if found is None else hydrated(found, await self._facts.fetch(year))

    async def latest_approved(self, year: int, sections: Collection[SectionName]) -> RulesVersion | None:
        return await self._one(year, await self._inner.latest_approved(year, sections))

    async def approved_as_of(self, year: int, sections: Collection[SectionName], at: datetime) -> RulesVersion | None:
        found = await self._inner.approved_as_of(year, sections, at)
        return None if found is None else hydrated(found, (await self._facts.fetch(year)).as_of(at))

    async def approved_as_of_each(
        self, year: int, sections: Collection[SectionName], ats: Collection[datetime]
    ) -> tuple[dict[datetime, RulesVersion | None], frozenset[datetime]]:
        found, unknown = await self._inner.approved_as_of_each(year, sections, ats)
        if not any(version is not None for version in found.values()):
            return found, unknown
        facts = await self._facts.fetch(year)
        return {at: hydrated(v, facts.as_of(at)) if v is not None else None for at, v in found.items()}, unknown

    async def lock_writes(
        self, year: int, version: int, sections: Collection[SectionName]
    ) -> tuple[list[AidWrite], list[SectionName]]:
        return await self._inner.lock_writes(year, version, sections)

    async def unlock_writes(self, year: int, sections: Collection[SectionName]) -> list[AidWrite]:
        return await self._inner.unlock_writes(year, sections)


class SeasonFactsDevelopmentRules(SeasonFactsRules):
    """Development's rules: pricing's, hydrated, plus the season's first approved budget, read raw (the Budget row
    reads only the budget section, which the season facts never fill)."""

    def __init__(self, inner: DevelopmentRules, facts: SeasonFactsSource) -> None:
        super().__init__(inner, facts)
        self._development = inner

    async def first_approved(self, year: int, sections: Collection[SectionName]) -> RulesVersion | None:
        return await self._development.first_approved(year, sections)
