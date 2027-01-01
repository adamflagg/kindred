"""Season facts: the season's own deadline, session prices and cancelled sessions, supplied from the season record
rather than the versioned rules (#3236, #3048; the cancelled ones: owner, 377).

``with_season_facts`` fills a stored ``AidRules`` with these facts. The facts replace the document's values
wholesale (never merge), so a blank fact blanks the document's value: a session the record leaves unpriced is
unpriced, whatever the document says. ``season_fact_fields`` is the one list of what the facts set; the rules
service's read-only view writes the same fields from it, so the two cannot drift. ``fees_used`` names the fees among
them, so figures stored with it can say which fees they were priced at.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import date, datetime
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
    # The sessions Manage > Registration marked cancelled (camp_sessions.cancelled_at), their AG and Adult Reg ones too, and
    # when.
    cancelled: Mapping[int, datetime] = field(default_factory=dict)

    def as_of(self, at: datetime) -> SeasonFacts:
        """The facts a past instant is priced with: a session marked cancelled after it still ran then. The deadline
        and the prices keep no history, so they are today's."""
        return replace(self, cancelled={cm_id: marked for cm_id, marked in self.cancelled.items() if marked <= at})


def season_fact_fields(facts: SeasonFacts) -> dict[SectionName, dict[str, Any]]:
    """Every rules field the season's facts set, by section, each replacing the document's value whole.

    Tuition is each session's price; a Family Camp rate row needs both rates (the endpoint refuses one alone).
    What does not run is what Registration marked cancelled: a version approved when the rules held their own list keeps
    it stored and nothing reads it. Every other cost field stays the document's."""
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
            "not_running_session_cm_ids": sorted(facts.cancelled),
        },
    }


def with_season_facts(rules: AidRules, facts: SeasonFacts) -> AidRules:
    """A copy of ``rules`` with the season's facts written over the document's values; no other field moves."""
    return rules.model_copy(
        update={
            name: getattr(rules, name).model_copy(update=fields) for name, fields in season_fact_fields(facts).items()
        }
    )


def _fee(amount: Decimal) -> str:
    return format(amount.normalize(), "f")  # 1000 and 1000.00 are one fee


def fees_used(facts: SeasonFacts) -> str:
    """The fees ``facts`` prices with, as one line of text to store beside the figures priced at them: the same fees
    always give the same line, any other fee another. Only what `with_season_facts` writes into the cost section
    counts, never the deadline, which prices nothing. A cancelled session's requests are held, so it counts too."""
    cost = season_fact_fields(facts)["cost"]
    tuition = [f"{cm_id}:{_fee(price)}" for cm_id, price in cost["tuition"].items()]
    rates = [f"{rate.session_cm_id}:{_fee(rate.standard)}/{_fee(rate.infant)}" for rate in cost["family_rates"]]
    cancelled = [str(cm_id) for cm_id in cost["not_running_session_cm_ids"]]
    return " ".join(["fees", *tuition, *rates, *(["cancelled", *cancelled] if cancelled else [])])
