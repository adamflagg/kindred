"""Data-quality checks the calculator can see (spec section 10.5).

Severity and thresholds are rules settings. A check never changes the award or
the result's status: "hold" tells sub-project 10 not to finalize until staff
look; "warn" only informs. `award_above_cost` is not a setting: it always runs
and always holds (spec section 2 item 19). Checks that need data the calculator does not have
(an unmatched session, stage vs enrollment, a household's applications
disagreeing on income) are evaluated where that data is (sub-projects 5, 10).

Messages name the check and the threshold, never the family's own figures.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Final

from bunking.financial_aid.calculator.grants import grants_known_at_offer
from bunking.financial_aid.calculator.income import IncomeResult, household_income
from bunking.financial_aid.calculator.inputs import ApplicationInputs, IncomeOverride, RequestInputs
from bunking.financial_aid.calculator.result import CalcIssue
from bunking.financial_aid.calculator.tiers import income_tier as tier_of
from bunking.financial_aid.money import ZERO, whole_dollars
from bunking.financial_aid.rules.schema import AidRules, DecisionType, ProgramProfile, QualityCheck, QualityCheckKey

FULL_COST_SHARE_MISSING: Final = "full_cost_share_missing"


def run_quality_checks(
    application: ApplicationInputs,
    request: RequestInputs,
    rules: AidRules,
    program: ProgramProfile,
    income: IncomeResult,
    *,
    income_tier: int | None,
    cost: Decimal | None,
    cost_missing: str | None,
    total: Decimal | None,
    r1: Decimal | None,
    later_rounds: Decimal,
    extra_amount: Decimal,
) -> list[CalcIssue]:
    checks = rules.quality_checks.checks
    issues: list[CalcIssue] = []

    def active(key: QualityCheckKey) -> QualityCheck | None:
        check = checks.get(key)
        return check if check is not None and check.enabled else None

    def fire(key: QualityCheckKey, check: QualityCheck, message: str) -> None:
        issues.append(CalcIssue(code=key, severity=check.severity, message=message, step="quality"))

    if (check := active("ask_above_cost")) and cost is not None and request.ask is not None and request.ask > cost:
        fire("ask_above_cost", check, "The ask is above the cost")
    adjusted = income.adjusted_income
    if (
        (check := active("income_above"))
        and check.threshold is not None
        and adjusted is not None
        and adjusted > check.threshold
    ):
        fire("income_above", check, f"Adjusted income is above {whole_dollars(check.threshold)}")
    largest_expense = max(income.medical_excess, income.education_excess, income.dependent_reduction)
    if (check := active("expense_above")) and check.threshold is not None and largest_expense > check.threshold:
        fire("expense_above", check, f"A counted expense or reduction is above {whole_dollars(check.threshold)}")
    if (check := active("multiple_grants")) and len(request.grants_applicable) > 1:
        fire("multiple_grants", check, "More than one outside grant")
    # Absent gross figures are unknown, not 0: a household with only a staff override or only
    # a confirmed prior-year figure has no gross figure to call a placeholder, so the check
    # is silent rather than comparing an invented 0 to the threshold.
    reported_grosses = [g for g in (application.prior_year_gross, application.current_year_gross) if g is not None]
    if reported_grosses:
        reported = max(reported_grosses)
        if (check := active("placeholder_income")) and check.threshold is not None and reported <= check.threshold:
            fire(
                "placeholder_income",
                check,
                f"Reported income is at or below {whole_dollars(check.threshold)}; it may be a placeholder",
            )
    # Always on and always a hold, whatever the season lists. A full_cost decision type's named
    # extra_amount is a deliberate lever (Round 1 = cost - grants + extra, by design), so it
    # raises the bar rather than tripping the check itself.
    if (
        cost is not None
        and total is not None
        and total + grants_known_at_offer(request, appeal_paid=later_rounds > 0) > cost + extra_amount
    ):
        issues.append(
            CalcIssue(
                code="award_above_cost",
                severity="hold",
                message="Aid plus the outside grants known at the offer is above the cost",
                step="quality",
            )
        )
    if (
        (check := active("appeal_above_ask"))
        and request.appeal_amount is not None
        and request.ask is not None
        and r1 is not None
        and request.appeal_amount > request.ask - r1
    ):
        fire("appeal_above_ask", check, "The appeal is above what is left of the original ask")
    if (
        (check := active("implausible_dependents"))
        and check.threshold is not None
        and application.dependents is not None
        and application.dependents > check.threshold
    ):
        fire("implausible_dependents", check, f"More than {check.threshold} dependents")
    if (check := active("family_cost_missing")) and program.cost_source == "per_person" and cost is None:
        # The real cause from cost.py's `_per_person` (owner 12-08, PA-3322-5): no headcount, or no price for the session.
        cause = cost_missing or "enter the family-camp number of people"
        fire("family_cost_missing", check, cause[:1].upper() + cause[1:])
    if (
        (check := active("py_confirm_tier_change"))
        and income_tier is not None
        and application.prior_year_confirmed is not None
        and application.income_override is None
    ):
        confirmed = application.model_copy(update={"income_override": IncomeOverride(mode="confirmed_prior_year")})
        confirmed_income = household_income(confirmed, rules).adjusted_income
        # Silent when the confirmed figure cannot be priced (a needed figure is absent):
        # there is no tier to compare, and the missing figure is reported elsewhere.
        if confirmed_income is not None and tier_of(confirmed_income, rules) != income_tier:
            fire("py_confirm_tier_change", check, "Last year's income would change the tier")
    return issues


def full_cost_share_check(request: RequestInputs, decision: DecisionType | None, grants: Decimal) -> CalcIssue | None:
    """CS-5 (owner D2 = a, "hold the offer"): a request marked with a full-cost award type pays the cost less the
    partner's grant on the camper, so with no counted outside grant on it the award would read as the whole cost. It
    holds until that grant is on the camper (a commitment or a live outside line), or a person releases it with a note.
    Always on, like `award_above_cost`: not a rules setting. A posted Round 1 is never held (its money is locked)."""
    if decision is None or decision.kind != "full_cost" or grants > ZERO or request.r1_locked is not None:
        return None
    return CalcIssue(
        code=FULL_COST_SHARE_MISSING,
        severity="hold",
        message=(
            f"{decision.label} is the full cost less the partner's grant on the camper, and no grant is on the camper: "
            "enter that grant (a commitment on the camper), or Release… with a note"
        ),
        step="quality",
    )


def award_to_lower(*, posted: Decimal, grants: Decimal, cost: Decimal | None, extra_amount: Decimal = ZERO) -> Decimal:
    """How much to lower a posted award by (owner ruling 2026-12-16): "We never take back an award, with one exception:
    a family never gets more than camp costs from all sources together. If a grant arrives after our offer and would
    push the total past the cost, we lower our award by just the extra."

    `posted` is the camp's posted aid (every posted round, the match included) and `grants` every outside grant that
    counts on the request, whenever it arrived. The bar is award_above_cost's: the cost plus a full_cost decision
    type's named extra. Only the part above it, and never more than the posted award: the award goes to $0 at most,
    never below. 0 when nothing is over, nothing is posted, or the cost is unknown. Kindred only names the amount; the
    registrar lowers it in CampMinder."""
    if cost is None:
        return ZERO
    over = posted + grants - (cost + extra_amount)
    return max(ZERO, min(over, posted))


# Owner answer to Q1 (2026-12-16), "Automatic drop recognition": the registrar's lowering counts when CampMinder's drop
# is the amount the to-do named within this much, either way. A smaller excess is not worth a to-do either.
LOWER_TOLERANCE: Final = Decimal(1)


def cost_lowering(
    *, locked: Decimal, held: Decimal, grants: Decimal, cost: Decimal | None, extra_amount: Decimal = ZERO
) -> Decimal | None:
    """The drop Kindred takes as the registrar's lowering for the cost (owner answer to Q1, 2026-12-16), or None.

    `locked` is the request's Posted (its locked total), `held` what CampMinder holds on it after a sync. The to-do
    named `award_to_lower(posted=locked, ...)`; when CampMinder holds the award lower by that much, within
    LOWER_TOLERANCE, Kindred accepts CampMinder's amount as Posted. Any other drop, or a drop with no to-do behind it,
    is not recognised: it stays in Not reconciled for a person."""
    named = award_to_lower(posted=locked, grants=grants, cost=cost, extra_amount=extra_amount)
    drop = locked - held
    # The to-do shows only past LOWER_TOLERANCE, so a smaller excess had none behind it. A drop within a dollar of a
    # larger one is always a drop: no separate check that CampMinder holds less.
    if named <= LOWER_TOLERANCE or abs(drop - named) > LOWER_TOLERANCE:
        return None
    return drop
