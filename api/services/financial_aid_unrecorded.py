"""A season whose awards were never recorded request by request (`Season.awards_recorded` False; owner 232, RULED
2026-12-27: "a dash and a link"): Statistics and Rounds & budget send null for what nobody recorded, because the $0
the sums come to is untrue. Year over year has those seasons' totals. What was recorded stays: who applied and asked
in Round 1, who cancelled, and the outside grants. A season with no request in Kindred at all (every one before 2025)
recorded none of the first three either (owner 267, RULED 2026-12-27): `requests` False
(`Season.requests_recorded`)."""

from __future__ import annotations

from typing import Any, Final

from api.schemas.financial_aid_decisions import (
    BudgetResponse,
    ForwardDemandOut,
    PoolBudgetOut,
    RemainingResponse,
)
from api.schemas.financial_aid_reports import (
    ProgramRowOut,
    ProgramsResponse,
    RoundBlockOut,
    StatisticsResponse,
    StatisticsRowOut,
)


def _nulls(*names: str) -> dict[str, Any]:
    return dict.fromkeys(names)


_ROW_AWARDS: Final = _nulls(
    "amount",
    "decided",
    "awarded",
    "awarded_count",
    "decided_count",
    "average_award",
    "pct_of_ask",
    "pct_of_ask_with_grants",
)
# Nothing of a season's requests was recorded: who applied, asked and cancelled is unknown too, never 0.
_ROW_REQUESTS: Final = _nulls(
    "apps", "cancelled", "asked", "asked_as_typed", "asks", "average_ask", "live_asked", "grants"
)
_LATER_ROUND: Final = _nulls("apps", "asked", "asked_as_typed", "asks", "average_ask", "live_asked")
_TIER_APPEALS: Final = _nulls("appeals", "round3_awarded", "appeal_rate")
_OUTCOME: Final = _nulls("accepted", "accepted_amount", "appealed", "appealed_asked", "waiting")
_BLOCK_AWARDS: Final = _nulls("awarded", "awarded_count", "average_award", "pct_awarded")
_CELL: Final = _nulls(
    "posted",
    "accepted",
    "needs_offer",
    "pending_approval",
    "needs_offer_count",
    "pending_approval_count",
    "unconfirmed",
    "committed",
)
_STRIP: Final = _nulls(
    "needs_offer", "posted", "accepted", "held", "pending_approval", "awaiting_sync", "not_reconciled"
)
# "held" too: a request whose decision was never recorded isn't waiting for one.
_BELOW: Final = _nulls("held", "held_asked", "outside_budget", "outside_budget_posted")
_BLANK_BLOCK: Final = _nulls(*RoundBlockOut.model_fields)
_BLANK_DEMAND: Final = _nulls(*ForwardDemandOut.model_fields)


def unrecorded_statistics(out: StatisticsResponse, *, requests: bool) -> StatisticsResponse:
    # Only Round 1's asks were recorded (the aid form's): who asked in Round 2 or 3 is unknown.
    blank = _ROW_AWARDS | (_LATER_ROUND if out.round in (2, 3) else {}) | ({} if requests else _ROW_REQUESTS)
    appeals = _TIER_APPEALS | ({} if requests else _nulls("round1_apps"))

    def row(r: StatisticsRowOut) -> StatisticsRowOut:
        return r.model_copy(update=blank)

    return out.model_copy(
        update={
            "rows": [row(r) for r in out.rows],
            "total": row(out.total),
            "tier_appeals": [r.model_copy(update=appeals) for r in out.tier_appeals],
            "cancelled_applicants": out.cancelled_applicants if requests else None,
            "outcomes": [r.model_copy(update=_OUTCOME) for r in out.outcomes],
            "awards_recorded": False,
        }
    )


def unrecorded_programs(out: ProgramsResponse, *, requests: bool) -> ProgramsResponse:
    round1 = _BLOCK_AWARDS if requests else _BLANK_BLOCK

    def row(r: ProgramRowOut) -> ProgramRowOut:
        return r.model_copy(
            update={
                "round1": r.round1.model_copy(update=round1),
                "round2": r.round2.model_copy(update=_BLANK_BLOCK),
                "round3": r.round3.model_copy(update=_BLANK_BLOCK),
                "total_awarded": None,
            }
        )

    return out.model_copy(
        update={
            "pools": [
                g.model_copy(update={"sessions": [row(s) for s in g.sessions], "subtotal": row(g.subtotal)})
                for g in out.pools
            ],
            "total": row(out.total),
            "awards_recorded": False,
        }
    )


def unrecorded_budget(out: BudgetResponse) -> BudgetResponse:
    def pool(p: PoolBudgetOut) -> PoolBudgetOut:
        return p.model_copy(
            update={
                "rounds": [cell.model_copy(update=_CELL) for cell in p.rounds],
                "total": p.total.model_copy(update=_CELL | {"remaining": None}),
                "below": p.below.model_copy(update=_BELOW),
                "demand": p.demand.model_copy(update=_BLANK_DEMAND),
                "decision_types": [],
            }
        )

    return out.model_copy(
        update={
            "pools": [pool(p) for p in out.pools],
            "total": pool(out.total),
            "strip": [line.model_copy(update=_STRIP) for line in out.strip],
            "awards_recorded": False,
        }
    )


def unrecorded_remaining(out: RemainingResponse) -> RemainingResponse:
    return out.model_copy(
        update={"pools": [p.model_copy(update={"remaining": None}) for p in out.pools], "total": None}
    )
