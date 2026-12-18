"""Season facts: the season's own dates, supplied from the season record rather than the versioned rules.

``with_season_facts`` fills a stored ``AidRules`` with these facts. The facts replace the document's
values wholesale (never merge), so a blank fact blanks the document's value.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from bunking.financial_aid.rules.schema import AidRules


@dataclass(frozen=True)
class SeasonFacts:
    year: int
    application_deadline: date | None


@dataclass(frozen=True)
class SessionPrice:
    """One session's three prices; None is "no price entered" (stored as 0, which is never a price)."""

    cm_id: int
    price: Decimal | None
    family_rate_standard: Decimal | None
    family_rate_infant: Decimal | None


def with_season_facts(rules: AidRules, facts: SeasonFacts) -> AidRules:
    """A copy of ``rules`` with the season's facts written over the document's values; no other section moves."""
    milestones = rules.milestones.model_copy(update={"application_deadline": facts.application_deadline})
    return rules.model_copy(update={"milestones": milestones})
