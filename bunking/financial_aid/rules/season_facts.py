"""Season facts: the season's own deadline and session prices, supplied from the season record rather than the
versioned rules (#3236, #3048).

``with_season_facts`` fills a stored ``AidRules`` with these facts. The facts replace the document's values
wholesale (never merge), so a blank fact blanks the document's value: a session the record leaves unpriced is
unpriced, whatever the document says. ``season_fact_fields`` is the one list of what the facts set; the rules
service's read-only view writes the same fields from it, so the two cannot drift. ``fees_used`` names the fees among
them, so figures stored with it can say which fees they were priced at.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from bunking.financial_aid.rules.schema import AidRules, FamilyRate, SectionName


@dataclass(frozen=True)
class SessionPrice:
    """One session's three prices; None is "no price entered" (stored as 0, which is never a price)."""

    cm_id: int
    price: Decimal | None
    family_rate_standard: Decimal | None
    family_rate_infant: Decimal | None


@dataclass(frozen=True)
class SeasonFacts:
    year: int
    application_deadline: date | None
    # Every camp_sessions row of the season by cm_id, retired ones included. Empty: no session is priced.
    prices: Mapping[int, SessionPrice] = field(default_factory=dict)


def season_fact_fields(facts: SeasonFacts) -> dict[SectionName, dict[str, Any]]:
    """Every rules field the season's facts set, by section, each replacing the document's value whole.

    Tuition is each session's price; a Family Camp rate row needs both rates (the endpoint refuses one alone).
    Every other cost field, `not_running_session_cm_ids` included, stays the document's."""
    prices = [facts.prices[cm_id] for cm_id in sorted(facts.prices)]
    return {
        "milestones": {"application_deadline": facts.application_deadline},
        "cost": {
            "tuition": {p.cm_id: p.price for p in prices if p.price is not None},
            "family_rates": [
                FamilyRate(session_cm_id=p.cm_id, standard=p.family_rate_standard, infant=p.family_rate_infant)
                for p in prices
                if p.family_rate_standard is not None and p.family_rate_infant is not None
            ],
        },
    }


def with_season_facts(rules: AidRules, facts: SeasonFacts) -> AidRules:
    """A copy of ``rules`` with the season's facts written over the document's values; no other field moves."""
    return rules.model_copy(
        update={
            name: getattr(rules, name).model_copy(update=fields) for name, fields in season_fact_fields(facts).items()
        }
    )


def fees_used(facts: SeasonFacts) -> str:
    """A short key for the fees ``facts`` prices with: the same fees always give the same key, any other fee another.
    Only what `with_season_facts` writes into the cost section counts, never the deadline, which prices nothing."""

    def plain(value: Any) -> str:
        if isinstance(value, Decimal):
            return format(value.normalize(), "f")  # 1000 and 1000.00 are one fee
        if isinstance(value, FamilyRate):
            return f"{value.session_cm_id}:{plain(value.standard)}:{plain(value.infant)}"
        raise TypeError(f"{type(value).__name__} is not a fee")

    cost = season_fact_fields(facts)["cost"]
    return hashlib.sha256(json.dumps(cost, sort_keys=True, default=plain).encode()).hexdigest()[:16]
