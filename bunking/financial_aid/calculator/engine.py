"""calculate(): one request's award under one season's rules (campership design section 8).

Pure: no I/O, no clock, no logging of amounts. The order is the 2026 sheet's,
because the 2026 rules document must reproduce it row for row:

  household income -> income tier -> equity shift -> final tier (per request)
  -> cost -> outside grants -> Round 1 potential -> minimum -> ask cap -> R1
  -> Round 2 cap -> R2 -> Round 3 -> total-aid cap -> named top-ups -> total

Each quirk the sheet had is a setting, never a branch on the year: the income
floor tested before the dependent reduction (income.floor_applies_after), the
minimum paid on top of grants (grants.minimum_after_grants), the Round 2 cap
that ignores grants (round2.cap_subtracts_grants), a legacy program's stored
tables (r1_table, round2.program_tables; a program by class reads its equity
class's).

An unknown -- a program not in the rules, a cost nobody set, an income below
the first band, an income figure the rules need that was not reported, a rules
draft naming a table, tier or equity class that is not there -- is an explicit
issue on the result, never a silent 0.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Final

from bunking.financial_aid.calculator.cost import CostResolution, resolve_cost
from bunking.financial_aid.calculator.grants import (
    grants_offset,
    grants_since_round1,
    incentive_adjustments,
    late_match_since_round1,
)
from bunking.financial_aid.calculator.income import describe_missing, household_income, nothing_reported
from bunking.financial_aid.calculator.inputs import ApplicationInputs, RequestInputs
from bunking.financial_aid.calculator.quality import run_quality_checks
from bunking.financial_aid.calculator.result import (
    CalcIssue,
    CalcResult,
    IssueSeverity,
    TraceStep,
    TraceValue,
    status_of,
)
from bunking.financial_aid.calculator.tiers import UnknownEquityClassError, equity_shift, final_tier, income_tier
from bunking.financial_aid.money import HUNDRED, ZERO, floor_dollars, pct_of, round_dollars
from bunking.financial_aid.rules.lookup import Round2TableNotListedError, resolved_table, round1_table, round2_table
from bunking.financial_aid.rules.schema import (
    AidRules,
    DecisionType,
    ProgramProfile,
    R1Percent,
    TierTable,
    TotalPercent,
)


@dataclass
class _Work:
    """Working state for one calculation, frozen into a CalcResult at the end."""

    trace: list[TraceStep] = field(default_factory=list)
    issues: list[CalcIssue] = field(default_factory=list)
    adjusted_income: Decimal | None = None
    income_tier: int | None = None
    equity_shift: int | None = None
    final_tier: int | None = None
    cost: Decimal | None = None
    grants_offset: Decimal | None = None
    # Grants Round 1 left out as late that count in the appeal and after it (owner ruling S5).
    grants_since_round1: Decimal = ZERO
    # A match recorded after Round 1, counted in the appeal exactly like grants_since_round1 (never in Round 1).
    late_match: Decimal = ZERO
    # The part of Round 1's match that OFFSETS like an outside grant: all of it in a program grants offset, else 0.
    # The minimum counts the whole match in every program (it is never paid on top of the match).
    match_offset: Decimal = ZERO
    r1_potential: Decimal | None = None
    r1: Decimal | None = None
    r1_bound: str | None = None
    r1_match: Decimal | None = None
    r2_cap: Decimal | None = None
    r2: Decimal | None = None
    r2_bound: str | None = None
    r3: Decimal | None = None
    r3_bound: str | None = None
    top_up: Decimal | None = None
    discretionary: Decimal = ZERO
    total: Decimal | None = None

    def step(
        self,
        key: str,
        label: str,
        value: TraceValue,
        *,
        inputs: dict[str, TraceValue] | None = None,
        bound: str | None = None,
        note: str | None = None,
    ) -> None:
        self.trace.append(TraceStep(key=key, label=label, value=value, inputs=inputs or {}, bound=bound, note=note))

    def retrace(self, key: str, value: Decimal, bound: str, *, before: Decimal | None) -> None:
        """Rewrite step `key` to the value a later limit cut it to, so the trace never disagrees with the result."""
        for i, existing in enumerate(self.trace):
            if existing.key == key:
                self.trace[i] = existing.model_copy(
                    update={
                        "value": value,
                        "bound": bound,
                        "inputs": {**existing.inputs, "before_total_cap": before},
                        "note": "Cut to fit the total-aid cap",
                    }
                )

    def issue(self, code: str, severity: IssueSeverity, message: str, step: str | None = None) -> None:
        self.issues.append(CalcIssue(code=code, severity=severity, message=message, step=step))

    def result(self) -> CalcResult:
        return CalcResult(
            status=status_of(self.issues),
            adjusted_income=self.adjusted_income,
            income_tier=self.income_tier,
            equity_shift=self.equity_shift,
            final_tier=self.final_tier,
            cost=self.cost,
            grants_offset=self.grants_offset,
            r1_potential=self.r1_potential,
            r1=self.r1,
            r1_bound=self.r1_bound,
            r1_match=self.r1_match,
            r2_cap=self.r2_cap,
            r2=self.r2,
            r2_bound=self.r2_bound,
            r3=self.r3,
            r3_bound=self.r3_bound,
            top_up=self.top_up,
            discretionary=self.discretionary,
            total=self.total,
            trace=list(self.trace),
            issues=list(self.issues),
        )


# True: the minimum is never paid on top of the camp's match (a $108 minimum with a $500 match gives $500).
# False: the minimum is paid on top, like an outside grant under minimum_after_grants ($608).
# Pending the aid director's answer: flip this one line (and the pinned tests in test_round1.py).
MINIMUM_COUNTS_THE_MATCH: Final = True


def _minimum_less_match(minimum: Decimal, match: Decimal) -> Decimal:
    """The minimum term after the match, per MINIMUM_COUNTS_THE_MATCH. The one place that decides it."""
    return minimum - match if MINIMUM_COUNTS_THE_MATCH else minimum


NOT_RUNNING_MESSAGE: Final = (
    "This session is not running this season: cancel the request or move it to a session that runs"
)


def session_not_running(rules: AidRules, session_cm_id: int | None, ag_parent_cm_id: int | None = None) -> bool:
    """Spec §7: the session, or an AG session's parent, is on this season's not-running list."""
    not_running = set(rules.cost.not_running_session_cm_ids)
    return session_cm_id in not_running or (ag_parent_cm_id is not None and ag_parent_cm_id in not_running)


def calculate(application: ApplicationInputs, request: RequestInputs, rules: AidRules) -> CalcResult:
    work = _Work(discretionary=request.discretionary_amount)
    income = household_income(application, rules)
    work.trace.extend(income.trace)
    work.adjusted_income = income.adjusted_income

    if session_not_running(rules, request.session_cm_id, request.ag_parent_cm_id):
        # First, so it is the reason staff read even when the program is unknown or closed (CodeRabbit on #3059).
        work.issue("session_not_running", "hold", NOT_RUNNING_MESSAGE, "cost")
    program = rules.programs.get(request.program_key)
    if program is None:
        work.issue(
            "unknown_program", "error", f"Program '{request.program_key}' is not in the {rules.year} rules", "program"
        )
        return work.result()
    if not program.open_to_aid:
        work.issue(
            "program_closed", "error", f"Program '{request.program_key}' is not open to aid in {rules.year}", "program"
        )
        return work.result()
    decision = _decision_type(work, request, rules)
    if request.decision_type is not None and decision is None:
        return work.result()
    adjusted_income = income.adjusted_income
    if adjusted_income is None:
        # An unreported figure is not an income of 0: pricing it would land on a lower tier
        # (all of them absent lands on tier 1, the most generous). A reported 0 is a real
        # answer and is priced normally. See income.py for which figures are "needed".
        if nothing_reported(application):
            message = "No income figure reported and no income override"
        else:
            plural = len(income.missing_figures) > 1
            message = (
                f"The {describe_missing(income.missing_figures)} income "
                f"{'figures are' if plural else 'figure is'} needed but "
                f"{'were' if plural else 'was'} not reported"
            )
        work.issue("income_missing", "needs_input", message, "adjusted_income")
        return work.result()

    tier = income_tier(adjusted_income, rules)
    if tier is None:
        work.issue(
            "income_below_first_band",
            "error",
            "Adjusted income is below the first income band, so it has no tier",
            "income_tier",
        )
        return work.result()
    work.income_tier = tier
    work.step("income_tier", "Income tier", tier, inputs={"adjusted_income": adjusted_income})
    try:
        shift, shift_step = equity_shift(application, request, program, rules)
    except UnknownEquityClassError as exc:
        # Ruling P2 extended (I2): a draft naming an equity class with no weights is a
        # rules error, never a silent shift of 0.
        work.issue(
            "rules_error",
            "error",
            f"Program '{request.program_key}' names equity class '{exc.equity_class}', "
            f"which has no weights in the {rules.year} rules",
            "equity_shift",
        )
        return work.result()
    work.trace.append(shift_step)
    work.equity_shift = shift
    final, tier_bound = final_tier(tier, shift, rules)
    work.final_tier = final
    work.step("final_tier", "Final tier", final, inputs={"income_tier": tier, "equity_shift": shift}, bound=tier_bound)

    cost = resolve_cost(request, rules)
    work.issues.extend(cost.issues)
    reduce_cost, reduce_award, incentive_issues = incentive_adjustments(request, rules)
    work.issues.extend(incentive_issues)
    work.cost = None if cost.amount is None else max(cost.amount - reduce_cost, ZERO)
    work.step(
        "cost",
        "Cost",
        work.cost,
        inputs={"source": cost.source, "resolved": cost.amount, "incentive_reduction": reduce_cost},
        note=cost.missing,
    )

    grants, grant_issues, grant_step = grants_offset(request, rules)
    work.issues.extend(grant_issues)
    work.trace.append(grant_step)
    work.grants_offset = grants
    work.grants_since_round1 = grants_since_round1(request, rules)
    work.late_match = late_match_since_round1(request, rules)
    work.match_offset = request.match_amount if request.program_key in rules.grants.offset_programs else ZERO

    ceiling = rules.tiers.income_ceiling
    above_ceiling = ceiling is not None and adjusted_income > ceiling
    _round1(work, request, rules, program, decision, cost, final, reduce_award, above_ceiling=above_ceiling)
    _lock(work, 1, request.r1_locked)
    _round2(work, request, rules, decision, final, above_ceiling=above_ceiling)
    _lock(work, 2, request.r2_locked)
    _round3(work, request, rules, decision, above_ceiling=above_ceiling)
    _lock(work, 3, request.r3_locked)
    _total_cap(work, rules, request)
    _top_up(work, request, decision, above_ceiling=above_ceiling)
    _discretionary(work, request, decision, above_ceiling=above_ceiling)
    _freeze_locked_extras(work, request)
    _total(work)
    work.issues.extend(
        run_quality_checks(
            application,
            request,
            rules,
            program,
            income,
            income_tier=tier,
            cost=work.cost,
            cost_missing=cost.missing,
            total=work.total,
            r1=work.r1,
            later_rounds=(work.r2 or ZERO) + (work.r3 or ZERO),
            extra_amount=decision.extra_amount if decision is not None else ZERO,
        )
    )
    return work.result()


def _decision_type(work: _Work, request: RequestInputs, rules: AidRules) -> DecisionType | None:
    if request.decision_type is None:
        return None
    decision = rules.awards.decision_types.get(request.decision_type)
    if decision is None:
        work.issue(
            "unknown_decision_type",
            "error",
            f"Decision type '{request.decision_type}' is not in the {rules.year} rules",
            "decision_type",
        )
    return decision


def _tier_value[V: (R1Percent, TotalPercent)](
    work: _Work, tables: Mapping[str, TierTable[V]], kind: str, table: str, tier: int, step: str
) -> V | None:
    """Table `table`'s value for `tier` (`kind` names the table for staff), or None with a rules_error issue.

    Scenarios run the engine against rules DRAFTS, which may name a table that is
    not there, lack a tier, or inherit too deeply. Only those lookup failures
    (KeyError, ValueError) become an issue; anything else is a bug and propagates.
    """
    try:
        return resolved_table(tables, table)[tier]
    except KeyError as exc:
        missing = exc.args[0] if exc.args else None
        if isinstance(missing, int):
            message = f"{kind} '{table}' (with what it inherits) has no tier {missing}; final tier is {tier}"
        else:
            message = f"{kind} '{missing}' does not exist (needed to resolve table '{table}')"
    except ValueError as exc:
        message = f"{kind} '{table}' cannot be resolved: {exc}"
    work.issue("rules_error", "error", message, step)
    return None


def _capitalised(text: str) -> str:
    """A cost-unknown cause (\"no tuition for session 1\") as the start of a sentence."""
    return text[:1].upper() + text[1:]


def _round1(
    work: _Work,
    request: RequestInputs,
    rules: AidRules,
    program: ProgramProfile,
    decision: DecisionType | None,
    cost: CostResolution,
    tier: int,
    reduce_award: Decimal,
    *,
    above_ceiling: bool,
) -> None:
    awards = rules.awards
    match = request.match_amount
    if above_ceiling:
        work.r1_potential, work.r1, work.r1_bound = ZERO, ZERO, "income_ceiling"
        work.step(
            "r1", "Round 1 award", ZERO, bound="income_ceiling", note="Adjusted income is above the income ceiling"
        )
        _record_match(work, match)  # the ceiling withholds regular aid only: the family still gets the match
        return
    table = round1_table(rules, program)
    if decision is not None and decision.kind == "full_cost":
        pct, source = HUNDRED, "full_cost"
    elif table is None and program.table_from_equity_class:
        # §8.5 (owner 10-06): by class, no class means no award table; it holds, never a silent minimum.
        work.r1_bound = "no_table"
        work.issue(
            "no_equity_class",
            "needs_input",
            f"Open to aid but no equity class, so no award table: its requests hold ({program.label})",
            "r1",
        )
        return
    elif table is None:
        if not awards.minimum_without_table:
            # Holds until finance names a table (owner ruling 2026-09-25), never a silent $0.
            work.r1_bound = "no_table"
            work.issue(
                "no_round1_table",
                "needs_input",
                f"Program '{request.program_key}' has no Round 1 table: finance names one",
                "r1",
            )
            return
        pct, source = ZERO, "no_table"
    else:
        row = _tier_value(work, rules.award_tables, "Award table", table, tier, "r1_pct")
        if row is None:
            return
        pct, source = row.r1_pct, "table"
    work.step("r1_pct", "Round 1 percentage", pct, inputs={"table": table, "tier": tier, "source": source})

    grants = work.grants_offset or ZERO  # set by the grants step, which always runs before Round 1
    if work.cost is None:
        if not awards.minimum_when_cost_unknown:
            work.issue(
                "cost_unknown", "needs_input", f"{_capitalised(cost.missing or '')}; Round 1 cannot be computed", "r1"
            )
            work.r1_bound = "cost_unknown"
            return
        work.issue("cost_unknown", "warn", f"{_capitalised(cost.missing or '')}; the minimum award was used", "r1")
        unmatched, bound = awards.minimum, "minimum"
        minimum = awards.minimum
        potential = max(_minimum_less_match(minimum, match), ZERO)  # see MINIMUM_COUNTS_THE_MATCH
    else:
        # `unmatched` is the potential without the match: what the "match" bound is measured against.
        before_minimum, unmatched, minimum = _potential(rules, pct, work.cost, grants, ZERO, ZERO)
        potential = _potential(
            rules, pct, work.cost, grants, work.match_offset, match, full_cost=source == "full_cost"
        )[1]
        bound = source
        if unmatched > before_minimum:
            bound = "grants_cover" if unmatched == ZERO else "minimum"
    work.r1_potential = potential
    potential_inputs: dict[str, TraceValue] = {
        "pct": pct,
        "cost": work.cost,
        "grants": grants,
        "minimum": minimum,
        "minimum_uncapped": awards.minimum,
    }
    if match:
        potential_inputs["match"] = match
    work.step(
        "r1_potential",
        "Round 1 potential",
        potential,
        inputs=potential_inputs,
        bound="match" if potential < unmatched else bound,
    )
    raw, unmatched_raw = potential, unmatched
    if awards.ask_cap:
        if request.ask is None:
            work.issue(
                "ask_missing",
                "needs_input",
                "Enter the ask: it caps Round 1 this season",
                "r1",
            )
            work.r1_bound = "ask_missing"
            return
        # The ask caps the regular part only (N1/N2): Round 1 is the regular part plus the match.
        raw = min(potential, request.ask)
        if request.ask < unmatched:
            unmatched_raw, bound = request.ask, "ask"
    r1 = round_dollars(raw)
    if r1 < round_dollars(unmatched_raw):
        bound = "match"  # the match took the place of regular aid Round 1 would otherwise pay
    note = None
    if reduce_award > 0:
        r1 = max(r1 - reduce_award, ZERO)
        note = f"Reduced by an incentive of {reduce_award}"
    work.r1, work.r1_bound = r1, bound
    work.step("r1", "Round 1 award", r1, inputs={"ask": request.ask, "potential": potential}, bound=bound, note=note)
    _record_match(work, match)


def _potential(
    rules: AidRules,
    pct: Decimal,
    cost: Decimal,
    grants: Decimal,
    offset: Decimal,
    match: Decimal,
    *,
    full_cost: bool = False,  # pragma: no mutate  # the only caller using the default passes match 0: no cap
) -> tuple[Decimal, Decimal, Decimal]:
    """Round 1's potential before the ask, for a known cost: (before the minimum, the potential, the minimum).

    The camp's match (N1/N2) is priced like an outside grant: `offset` (the match in a program grants offset, else 0)
    offsets beside `grants` under the season's offset_mode. Unlike a grant, while MINIMUM_COUNTS_THE_MATCH is
    True the minimum counts the whole `match` in every program: every minimum term is lowered by it (through
    `_minimum_less_match`), floored at 0, so the minimum is never paid on top of it.
    "Fully covered" reads outside grants only, and the minimum returned is the one before the match (the trace shows
    the match beside it). A match of 0 is the rule without one.

    A `full_cost` Round 1 in a program OUTSIDE the grants offset (`offset` 0 with a match) would pay the whole cost and
    then the match on top, so the regular part is capped at the cost less the match: regular plus match never passes
    the cost (owner, 2026-12-09). Inside the offset the match already lowers the regular part."""
    settings = rules.grants
    if settings.offset_mode == "dollar":
        before_minimum = pct_of(pct, cost) - grants - offset
    else:
        before_minimum = pct_of(pct, max(cost - grants - offset, ZERO))
    fully_covered = grants > 0 and grants >= cost
    minimum = rules.awards.minimum
    if fully_covered and not settings.minimum_when_fully_covered:
        potential = max(before_minimum, ZERO)
    elif settings.minimum_after_grants:
        if settings.minimum_capped_at_share:
            # D140: never more than the family still owes after counted grants.
            minimum = min(minimum, max(cost - grants, ZERO))
        potential = max(before_minimum, _minimum_less_match(minimum, match), ZERO)
    else:
        potential = max(before_minimum, _minimum_less_match(minimum - grants, match), ZERO)
    if full_cost and match > 0 and offset == ZERO:
        potential = min(potential, max(cost - match, ZERO))
    return before_minimum, potential, minimum


def _record_match(work: _Work, match: Decimal) -> None:
    """Round 1 computed, so its match is known: the match beside the regular part (0 when there is none)."""
    work.r1_match = match
    if match:
        work.step("r1_match", "Match", match)


def _round2(
    work: _Work,
    request: RequestInputs,
    rules: AidRules,
    decision: DecisionType | None,
    tier: int,
    *,
    above_ceiling: bool,
) -> None:
    appeal = request.appeal_amount
    if appeal is None:
        return
    if above_ceiling:
        work.r2, work.r2_bound = ZERO, "income_ceiling"
        work.step("r2", "Round 2 award", ZERO, inputs={"appeal": appeal}, bound="income_ceiling")
        return
    if decision is not None and not decision.allows_appeal:
        work.issue(
            "appeal_not_allowed",
            "warn",
            f"Decision type '{request.decision_type}' does not allow an appeal; Round 2 is 0",
            "r2",
        )
        work.r2, work.r2_bound = ZERO, "not_allowed"
        work.step("r2", "Round 2 award", ZERO, inputs={"appeal": appeal}, bound="not_allowed")
        return
    try:
        r2_table = round2_table(rules, request.program_key or "")
    except Round2TableNotListedError:
        work.issue(
            "rules_error",
            "error",
            f"Program '{request.program_key}' does not say which Round 2 table it uses in the {rules.year} rules",
            "r2_cap",
        )
        return
    if r2_table is None:
        program = rules.programs.get(request.program_key or "")
        if work.r1 is None and program is not None and program.table_from_equity_class:
            # By class with no equity class, Round 1 holds: never a $0 Round 2 (a legacy program replays as stored).
            work.r2_bound = "r1_unknown"
            return
        work.r2, work.r2_bound = ZERO, "no_table"
        work.step("r2", "Round 2 award", ZERO, inputs={"appeal": appeal}, bound="no_table", note="No Round 2 table")
        return
    if work.cost is None:
        work.issue("cost_unknown", "needs_input", "Cost is unknown; the Round 2 cap cannot be computed", "r2_cap")
        work.r2_bound = "cost_unknown"
        return
    if work.r1 is None:
        # Round 1 already failed and said why (a rules error, a missing ask); Round 2 is
        # built on it, so it is not computed either -- without blaming the cost.
        work.r2_bound = "r1_unknown"
        return
    row = _tier_value(work, rules.round2.tables, "Round 2 table", r2_table, tier, "r2_cap")
    if row is None:
        return
    total_pct = row.total_pct
    cap = pct_of(total_pct, work.cost) - work.r1  # the regular Round 1: the match is a grant here (N3)
    # A late match counts in the appeal exactly as a late grant does (D-LATEGRANT).
    late = work.grants_since_round1 + work.late_match
    if rules.round2.cap_subtracts_grants:
        # A late grant comes off the award once, after the cap, when late_grants_lower_appeal is on (below).
        late_after_cap = rules.round2.late_grants_lower_appeal
        cap -= (work.grants_offset or ZERO) + work.match_offset + (ZERO if late_after_cap else late)
    cap_bound = "cap"
    if rules.round2.cap_by_original_ask:
        if request.ask is None:
            work.issue(
                "ask_missing",
                "needs_input",
                "Enter the original ask: it caps Round 2 this season",
                "r2_cap",
            )
            work.r2_bound = "ask_missing"
            return
        if request.ask - work.r1 < cap:
            cap, cap_bound = request.ask - work.r1, "original_ask"
    work.r2_cap = cap
    cap_inputs: dict[str, TraceValue] = {
        "total_pct": total_pct,
        "cost": work.cost,
        "r1": work.r1,
        "grants_subtracted": rules.round2.cap_subtracts_grants,
        "grants_since_round1": work.grants_since_round1,
    }
    if work.late_match:
        cap_inputs["late_match"] = work.late_match
    work.step("r2_cap", "Round 2 cap", cap, inputs=cap_inputs, bound=cap_bound)
    raw, bound = (appeal, "appeal") if appeal <= cap else (cap, cap_bound)
    r2 = round_dollars(raw)
    if r2 < 0:
        work.issue(
            "r2_cap_negative", "warn", "Round 1 is already above the Round 2 cap; Round 2 is 0, not negative", "r2"
        )
        r2 = ZERO
    inputs: dict[str, Any] = {"appeal": appeal, "cap": cap}
    if rules.round2.late_grants_lower_appeal and late > ZERO and r2 > ZERO:
        inputs["late_grants"], inputs["before_late_grants"] = late, r2
        if work.late_match:
            inputs["late_match"] = work.late_match  # the part of late_grants that is the camp's match
        r2, bound = round_dollars(max(r2 - late, ZERO)), "late_grants"
    work.r2, work.r2_bound = r2, bound
    work.step("r2", "Round 2 award", r2, inputs=inputs, bound=bound)


def _round3(
    work: _Work,
    request: RequestInputs,
    rules: AidRules,
    decision: DecisionType | None,
    *,
    above_ceiling: bool,
) -> None:
    amount = request.round3_amount
    if amount is None:
        return
    settings = rules.round3
    if above_ceiling:
        work.r3, work.r3_bound = ZERO, "income_ceiling"
        work.step("r3", "Round 3 award", ZERO, inputs={"requested": amount}, bound="income_ceiling")
        return
    if decision is not None and not decision.allows_appeal:
        work.issue(
            "round3_not_allowed",
            "warn",
            f"Decision type '{request.decision_type}' does not allow an appeal; Round 3 is 0",
            "r3",
        )
        work.r3, work.r3_bound = ZERO, "not_allowed"
        work.step("r3", "Round 3 award", ZERO, inputs={"requested": amount}, bound="not_allowed")
        return
    missing = []
    if settings.require_round2 and not request.round2_decided:
        missing.append("a Round 2 decision")
    if settings.require_statement_of_need and not request.round3_statement_of_need:
        missing.append("a statement of need")
    if missing:
        work.issue("round3_not_eligible", "warn", "Round 3 needs " + " and ".join(missing), "r3")
        work.r3, work.r3_bound = ZERO, "not_eligible"
        work.step("r3", "Round 3 award", ZERO, inputs={"requested": amount}, bound="not_eligible")
        return
    raw, bound = amount, "request"
    if settings.max_amount is not None and settings.max_amount < raw:
        raw, bound = settings.max_amount, "max_amount"
    if settings.max_total_pct_of_cost is not None:
        if work.cost is None:
            work.issue("cost_unknown", "needs_input", "Cost is unknown; the Round 3 limit cannot be computed", "r3")
            work.r3_bound = "cost_unknown"
            return
        if work.r1 is None:
            work.r3_bound = "r1_unknown"  # Round 1 already said why
            return
        room = max(pct_of(settings.max_total_pct_of_cost, work.cost) - work.r1 - (work.r2 or ZERO), ZERO)
        if room < raw:
            raw, bound = room, "cap"
    work.r3 = floor_dollars(raw) if bound == "cap" else round_dollars(raw)
    work.r3_bound = bound
    work.step("r3", "Round 3 award", work.r3, inputs={"requested": amount}, bound=bound)


def _lock(work: _Work, n: int, locked: Decimal | None) -> None:
    """A posted round keeps the amount it locked at (D43, D52), and later rounds build on it. The
    amount worked out now stays in the trace, so the receipt shows both."""
    if locked is None:
        return
    worked_out: Decimal | None = getattr(work, f"r{n}")
    setattr(work, f"r{n}", locked)
    setattr(work, f"r{n}_bound", "locked")
    work.step(
        f"r{n}_locked",
        f"Round {n} as posted",
        locked,
        inputs={"worked_out": worked_out},
        bound="locked",
        note="Locked when it was posted; later rounds build on this amount",
    )


def _total_cap(work: _Work, rules: AidRules, request: RequestInputs) -> None:
    """Caps Round 2 then Round 3. Round 1, top-ups and discretionary money are never cut.
    A locked round is never cut (D43): the cap takes its room from the rounds still open."""
    cap = rules.round2.total_cap
    if cap is None or (work.r2 is None and work.r3 is None):
        return
    if work.cost is None:
        work.issue("cost_unknown", "needs_input", "Cost is unknown; the total-aid cap cannot be computed", "total_cap")
        return
    if work.r1 is None:
        return  # Round 1 already said why; there is nothing to cap against
    # The match counts as a grant here (N3): the one known at Round 1 beside grants_offset, a late one beside late grants.
    grants = (work.grants_offset or ZERO) + work.grants_since_round1 + work.match_offset + work.late_match
    limit = pct_of(cap.pct_of_cost, work.cost) - (grants if cap.include_grants else ZERO)
    r2_before, r3_before = work.r2, work.r3
    room = max(limit - work.r1, ZERO)
    if work.r2 is not None and work.r2 > room and request.r2_locked is None:
        work.r2, work.r2_bound = floor_dollars(room), "total_cap"
        work.retrace("r2", work.r2, "total_cap", before=r2_before)
    room = max(room - (work.r2 or ZERO), ZERO)
    if work.r3 is not None and work.r3 > room and request.r3_locked is None:
        work.r3, work.r3_bound = floor_dollars(room), "total_cap"
        work.retrace("r3", work.r3, "total_cap", before=r3_before)
    work.step(
        "total_cap",
        "Total-aid cap",
        limit,
        inputs={
            "pct_of_cost": cap.pct_of_cost,
            "include_grants": cap.include_grants,
            "r2_before": r2_before,
            "r2_after": work.r2,
            "r3_before": r3_before,
            "r3_after": work.r3,
        },
    )


def _top_up(work: _Work, request: RequestInputs, decision: DecisionType | None, *, above_ceiling: bool) -> None:
    if decision is None or decision.kind == "discretionary":
        work.top_up = ZERO  # evaluated: this request has no named top-up
        return
    if above_ceiling and not decision.ceiling_exempt:
        work.top_up = ZERO
        work.step(
            "top_up",
            f"Top-up: {decision.label}",
            ZERO,
            inputs={"kind": decision.kind},
            bound="income_ceiling",
            note="Adjusted income is above the income ceiling",
        )
        return
    note = None
    if decision.kind == "top_up":
        amount = decision.amount if decision.amount is not None else ZERO
    else:
        if work.cost is None:
            work.issue(
                "cost_unknown", "needs_input", "Cost is unknown; the full-cost top-up cannot be computed", "top_up"
            )
            return
        if work.r1 is None:
            return  # Round 1 already said why; the top-up is measured against it
        camp_award = work.r1 + (work.r2 or ZERO) + (work.r3 or ZERO)
        # The request's counted outside grants (full_cost nets out the same figure), and the camp's match, Round 1's
        # and a late one: money the family already has, so a full-cost type plus a match never passes the cost.
        # Round 1 itself is capped the same way: a full_cost regular part is the cost less the match (`_potential`).
        # Deliberately UNGATED (every program, the raw late match whenever recorded): never pass cost.
        grants = (work.grants_offset or ZERO) + request.match_amount + request.late_match
        if decision.kind == "full_cost_after_aid":
            # Owner 10-06 (a): what the camp award and the request's outside grants leave of the cost; never below $0;
            # no extra amount (the schema refuses one). Disagreement 4.
            amount = max(round_dollars(work.cost - camp_award - grants), ZERO)
            note = "Pays what the camp award and outside grants leave of the cost"
        else:
            target = work.cost - grants + decision.extra_amount
            amount = max(round_dollars(target - camp_award), ZERO)
            note = "Brings the total to the cost, less grants, plus the named extra"
    work.top_up = amount
    work.step("top_up", f"Top-up: {decision.label}", amount, inputs={"kind": decision.kind}, note=note)


def _discretionary(work: _Work, request: RequestInputs, decision: DecisionType | None, *, above_ceiling: bool) -> None:
    """Withholds a typed discretionary amount above the income ceiling, and says so. Money frozen by
    a lock is paid whatever the income says now, so it is never withheld or flagged."""
    typed = work.discretionary
    if typed == 0 or not above_ceiling or (decision is not None and decision.ceiling_exempt):
        return
    if request.locked_discretionary is not None:
        return
    work.discretionary = ZERO
    work.issue(
        "above_income_ceiling",
        "warn",
        "Adjusted income is above the income ceiling, so the typed discretionary amount was withheld",
        "discretionary",
    )
    work.step("discretionary", "Discretionary amount", ZERO, inputs={"withheld": typed}, bound="income_ceiling")


def _freeze_locked_extras(work: _Work, request: RequestInputs) -> None:
    """The decision type's top-up and discretionary money keep the amounts its posted round locked
    them at (D43), beside the round's locked base and outside the caps, as in 2026. What they work
    out to now stays in the trace."""
    if request.locked_top_up is not None:
        work.step(
            "top_up_locked",
            "Top-up as posted",
            request.locked_top_up,
            inputs={"worked_out": work.top_up},
            bound="locked",
            note="Locked when its round was posted",
        )
        work.top_up = request.locked_top_up
    if request.locked_discretionary is not None:
        work.step(
            "discretionary_locked",
            "Discretionary amount as posted",
            request.locked_discretionary,
            inputs={"worked_out": work.discretionary},
            bound="locked",
            note="Locked when its round was posted",
        )
        work.discretionary = request.locked_discretionary


def _total(work: _Work) -> None:
    # A rules_error already blanks r1 by returning before it is set (see _tier_value).
    # A Round 2/3 rules_error or a cost_unknown needs_input can strike after r1 is already
    # computed, so the total needs its own guard: neither an error nor an unresolved
    # needs_input ever produces a total, only r1/r2/r3 taken individually do.
    if work.r1 is None or work.top_up is None or status_of(work.issues) in ("error", "needs_input"):
        return
    # Round 1's match is in the total; a late match is not (pricing carries it beside the award, as late_match_due).
    match = work.r1_match or ZERO
    work.total = work.r1 + match + (work.r2 or ZERO) + (work.r3 or ZERO) + work.top_up + work.discretionary
    inputs: dict[str, TraceValue] = {
        "r1": work.r1,
        "r2": work.r2,
        "r3": work.r3,
        "top_up": work.top_up,
        "discretionary": work.discretionary,
    }
    if match:
        inputs["r1_match"] = match
    work.step("total", "Total award", work.total, inputs=inputs)
