"""CS-5: marking a request with a full-cost award type from the season's rules.

The write is a Round 1 `award` event carrying `decision_type` (as the 2026 sheet load wrote it), and taking the mark off
is an `unmark` event. What may be marked, and when, lives here so the write and its preview refuse the same things."""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Final

from api.schemas.financial_aid_decisions import AwardTypeOut
from api.services.financial_aid_grants_register import program_family_for_session_type
from api.services.financial_aid_ledger_service import money
from bunking.financial_aid.decisions import PricedRequest, RoundState
from bunking.financial_aid.decisions.pricing import named_decision_key
from bunking.financial_aid.money import ZERO
from bunking.financial_aid.rules.schema import AidRules, DecisionType

# The first season staff mark an award type in Kindred: 2026's came from the decision-year sheet load.
FIRST_AWARD_TYPE_SEASON: Final = 2027
SUMMER: Final = "summer"


def markable_types(rules: AidRules) -> dict[str, DecisionType]:
    """The season's award types staff may mark a request with: Round 1, full-cost kind (their label is data)."""
    return {
        key: decision
        for key, decision in rules.awards.decision_types.items()
        if decision.round == 1 and decision.kind == "full_cost"
    }


def unknown_type_words(key: str, year: int) -> str:
    return f"'{key}' is not one of {year}'s award types (Round 1, full cost)"


def eligibility_refusal(year: int, session_type: str, rounds: Mapping[int, RoundState]) -> str | None:
    """Why a request cannot take or lose an award type, or None: a 2027+ summer request, with Round 1 not posted and no
    other round carrying a named type of its own."""
    if year < FIRST_AWARD_TYPE_SEASON:
        return f"An award type is marked from {FIRST_AWARD_TYPE_SEASON}; {year}'s came with its decision-year load"
    if program_family_for_session_type(session_type) != SUMMER:
        return "An award type is marked on summer requests only"
    round1 = rounds.get(1)
    if round1 is not None and round1.posted:
        return "Round 1 is posted: undo its Posted first, then change the award type"
    if any(state.discretionary_type for n, state in rounds.items() if n != 1):
        return "This request already carries another award type on a later round"
    return None


def award_type_out(
    rules: AidRules,
    rounds: Mapping[int, RoundState],
    priced: PricedRequest,
    decided: Decimal | None,
) -> AwardTypeOut | None:
    """The request's marked full-cost award type for its row, or None. `decided` is the request's decided total.

    A type of another kind (a top-up, a discretionary amount) is not an award type staff mark here, so it draws
    nothing. The label and the extra amount come from the rules, the receipt from the fold."""
    key = named_decision_key(rounds)
    decision = rules.awards.decision_types.get(key) if key is not None else None
    if key is None or decision is None or decision.kind != "full_cost":
        return None
    state = next((s for s in rounds.values() if s.discretionary_type == key), None)
    result = priced.result
    cost = result.cost if result is not None else None
    grants = next((Decimal(str(step.value)) for step in (result.trace if result else []) if step.key == "grants"), ZERO)
    extra = ZERO
    family_pays: Decimal | None = None
    if cost is not None and decided is not None:
        extra = min(decision.extra_amount, max(ZERO, decided - max(ZERO, cost - grants)))
        family_pays = max(ZERO, cost - (decided - extra) - grants)
    return AwardTypeOut(
        key=key,
        label=decision.label,
        kind=decision.kind,
        extra_amount=money(decision.extra_amount),
        allows_appeal=decision.allows_appeal,
        counts_toward_budget=decision.counts_toward_budget,
        marked_by=state.discretionary_by if state is not None else "",
        marked_at=state.discretionary_at if state is not None else None,
        note=state.discretionary_note if state is not None else "",
        outside_grants=money(grants),
        extra_in_award=money(extra),
        family_pays=money(family_pays) if family_pays is not None else None,
    )
