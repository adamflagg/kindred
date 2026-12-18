"""What the calculator returns: the award, every intermediate figure, and the trace.

The application screen renders `trace` directly (it replaces the sheet's "read
across the row"): each step has a label, its inputs, its value, and which limit
bound it -- "ask", "table", "minimum", "cap", "full_cost", and so on.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from bunking.financial_aid.rules.schema import SectionName

from .bound_sections import bound_section

TraceValue = Decimal | int | str | bool | None
IssueSeverity = Literal["error", "needs_input", "hold", "warn"]
# What waits behind CS-30's grant_not_attached hold: an outside grant line, the camp's match line, or both.
IssueCause = Literal["outside", "match"]
CalcStatus = Literal["ok", "needs_input", "error"]


class TraceStep(BaseModel):
    model_config = ConfigDict(frozen=True)

    key: str
    label: str
    value: TraceValue = None
    inputs: dict[str, TraceValue] = Field(default_factory=dict)
    bound: str | None = None
    note: str | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def section(self) -> SectionName | None:
        """The rules section whose setting bound this step (D76), derived from `key` and `bound`; None when none did.
        Derived on every read: a dumped trace carries it (a lock snapshot stores one), but validation ignores the
        stored value, so a stored trace reads back with today's mapping, and a retrace re-derives it."""
        return bound_section(self.key, self.bound)


class CalcIssue(BaseModel):
    """error / needs_input set the result's status; hold / warn come from the quality checks, and the
    engine's own session_not_running hold (calculator/engine.py)."""

    model_config = ConfigDict(frozen=True)

    code: str
    severity: IssueSeverity
    message: str
    step: str | None = None
    causes: tuple[IssueCause, ...] = ()  # only grant_not_attached names any: where each waiting line is placed


class CalcResult(BaseModel):
    """One request's award.

    Every figure is None until the step that computes it has run: a result that
    stops early (an unknown program, missing income, a rules error) leaves the later
    figures None, never 0. A figure that WAS evaluated and came to nothing is 0.

    `status` says whether the award could be computed: "error", "needs_input" or
    "ok". It does not summarise the data-quality checks. An "ok" result can still
    carry a `hold` issue, which means "do not finalize until staff look" -- so a
    caller must check `issues` for severity "hold" as well as `status`.
    """

    model_config = ConfigDict(frozen=True)

    status: CalcStatus
    adjusted_income: Decimal | None
    income_tier: int | None
    equity_shift: int | None
    final_tier: int | None
    cost: Decimal | None
    grants_offset: Decimal | None
    r1_potential: Decimal | None
    r1: Decimal | None
    r1_bound: str | None
    # The camp's match paid in Round 1 beside the regular `r1`: None when Round 1 did not compute, the match
    # (0 when there is none) whenever it did, above the income ceiling included. `total` counts it.
    r1_match: Decimal | None
    r2_cap: Decimal | None
    r2: Decimal | None
    r2_bound: str | None
    r3: Decimal | None
    r3_bound: str | None
    top_up: Decimal | None
    discretionary: Decimal
    total: Decimal | None
    trace: list[TraceStep]
    issues: list[CalcIssue]

    def step(self, key: str) -> TraceStep:
        for s in self.trace:
            if s.key == key:
                return s
        raise KeyError(key)

    def issue_codes(self) -> set[str]:
        return {i.code for i in self.issues}


def status_of(issues: list[CalcIssue]) -> CalcStatus:
    severities = {i.severity for i in issues}
    if "error" in severities:
        return "error"
    if "needs_input" in severities:
        return "needs_input"
    return "ok"
