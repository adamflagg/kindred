"""A priced season as every finance report reads it (Reports back end, Part A; clean spec §5.6, §9.2; D72, D80,
D129, D131): `report_requests` turns the decisions service's Season into bunking.financial_aid.reports.facts'
ReportRequests. No I/O: the reports service loads the change log and the corrections it needs.

Which requests are RECEIVED (D72): every intake request except a refused duplicate, and except a withdrawn request
that an edited answer replaced (intake withdraws the old key and creates a new one, bunking.financial_aid.received's
`edit_predecessors`): that is one application, counted once, at its first date. A withdrawn request nothing replaced
(the family removed the answer) was still received. `report_requests` also emits one request that is NOT received: a
CONFIRMED duplicate holding a posted award (owner ruling, queue 4), with `counts_as_received` False, so its money is
counted and it is no application.

Where each field comes from:
  standing      cancelled when the season lists a cancellation (10b-2; on a past read the season lists the ones made by
                that day, whether CampMinder's or Kindred's, so a request cancelled on or before `as_of` IS cancelled
                then and one cancelled after is not), or withdrawn while holding a posted award (owner (a), RULED
                2026-10-02: a forgotten reversal, read as a cancellation), or a CONFIRMED duplicate while holding a
                posted award (owner ruling, queue 4: the same, on its own "Duplicate" line; it is still not received,
                so it counts in no Apps/Asked figure); live (active, unmatched) and not
                cancelled; otherwise closed (a pending duplicate, a withdrawn answer with no posted award). Inclusion comes from status alone: there
                is no Include override (owner ruling, ⚠5 option c).
  program       the priced program, else the rules program the request's session belongs to (a request that is
                not live is not priced, so its program comes from its session).
  rounds        each round that exists (Round 1 always): the priced view where there is one (a live request's
                every round; a request that is not live keeps only its posted rounds), else the round's own state.
  ask           the view's (Round 1: the request's ask as corrected); else Round 1's corrected ask, or the state's.
                None on a request that is only the camp's match (owner 234): nobody asked.
  locked        a posted round that counts toward the budget: the amount its lock stored.
  tier          a posted round's tier at its lock (its snapshot, D43), else the request's final tier (now, or as
                priced on a past read); None when neither is known (a past read that 3c-2 can't price for the date,
                named in its gaps).
  grants        the counting outside grants on the request (the budget's below-the-line money, D125, D143).
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from decimal import Decimal
from typing import Final

from api.services.financial_aid_calc_inputs import effective_ask, rules_program_key
from api.services.financial_aid_decisions_service import Season
from api.services.financial_aid_grants_register import outside_grants_by_request
from api.services.financial_aid_intake_types import (
    ORIGIN_MATCH,
    STATUS_ACTIVE,
    STATUS_DUPLICATE,
    STATUS_UNMATCHED,
    STATUS_WITHDRAWN,
    CorrectionRecord,
    RequestRecord,
    request_origin,
)
from bunking.financial_aid.decisions import PricedRequest, RoundState, RoundView, round_exists, session_cost
from bunking.financial_aid.decisions.budget import counted_part
from bunking.financial_aid.money import ZERO
from bunking.financial_aid.received import edit_predecessors
from bunking.financial_aid.reports.facts import REPORT_ROUNDS, AsksBasis, ReportRequest, RoundFacts, Standing
from bunking.financial_aid.reports.statistics import DUPLICATE_REASON, WITHDRAWN_REASON
from bunking.financial_aid.rules import AidRules
from bunking.financial_aid.scenarios.results import round1_table, round2_table

_LIVE = frozenset({STATUS_ACTIVE, STATUS_UNMATCHED})


def received_ids(requests: Mapping[str, RequestRecord]) -> frozenset[str]:
    """D72's received requests: not a refused duplicate, and not a withdrawn answer an edit replaced."""
    replaced: set[str] = set()
    for request_id, before in edit_predecessors(requests.values()).items():
        if requests[request_id].status != STATUS_WITHDRAWN:
            replaced |= before
    return frozenset(rid for rid, r in requests.items() if r.status != STATUS_DUPLICATE and rid not in replaced)


def _standing(request: RequestRecord, cancelled: bool, rounds: Sequence[RoundFacts] = ()) -> Standing:
    # Owner (a) (RULED 2026-10-02): a posted award on a WITHDRAWN request is a forgotten reversal, so it reads exactly
    # as a cancelled request does (same standing, money and recipients-who-cancelled line), whether or not the money
    # was since reversed: the cancelled path reads the lock, not the net Posted. A withdrawn request with no posted
    # award stays "closed". A CONFIRMED duplicate holding a posted award reads the same way (owner ruling, queue 4,
    # RULED), on its own "Duplicate" line; a pending duplicate (`duplicate_pending`) stays "closed".
    holds_award = any(r.locked is not None for r in rounds)
    if cancelled or (request.status in (STATUS_WITHDRAWN, STATUS_DUPLICATE) and holds_award):
        return "cancelled"
    return "live" if request.status in _LIVE else "closed"


def _snapshot_tier(state: RoundState | None) -> int | None:
    snapshot = state.snapshot if state is not None and state.snapshot is not None else {}
    result = snapshot.get("result")
    tier = result.get("final_tier") if isinstance(result, Mapping) else None
    return tier if isinstance(tier, int) else None


def _program(
    request: RequestRecord, priced: PricedRequest | None, season: Season, document: AidRules | None
) -> str | None:
    if priced is not None and priced.program_key is not None:
        return priced.program_key
    if document is None or request.session_cm_id <= 0:
        return None
    return rules_program_key(request, season.sessions, document)


def _r1_ask(request: RequestRecord, corrections: Sequence[CorrectionRecord]) -> Decimal | None:
    ask = effective_ask(request, corrections)
    return Decimal(ask.effective) if ask.effective != "" else None


def _split(view: RoundView | None, amount: Decimal | None) -> tuple[Decimal | None, Decimal | None]:
    """A round's amount as the budget splits it (`budget.counted_part`): (the camp's part, the part below the line).
    None stays None."""
    if view is None or amount is None:
        return None, None
    return counted_part(view, amount)


def _round(
    n: int,
    view: RoundView | None,
    state: RoundState | None,
    *,
    r1_ask: Decimal | None,
    tier_now: int | None,
    home_pool: str | None,
) -> RoundFacts:
    posted = view is not None and view.status == "posted"
    waiting = view is not None and view.status == "needs_offer"
    # Wholly outside the budget (D121): a type that doesn't count, unless it is full cost after camp aid, whose camp
    # award counts as usual and whose own remainder alone sits below the line (owner 10-06). Any part below the line
    # is the outside funder's money (owner A1). The split is the budget's own (budget.counted_part).
    below = view is not None and not view.counts_toward_budget
    outside = below and view is not None and not view.extra_outside
    # N10: a converted Round 1 is not posted, but its match lock is CampMinder-posted money and always counts: it is the
    # round's `locked` (so Awarded and Development keep it, wholly the camp's), and the regular part still open is what
    # is decided.
    kept = view.match_posted if view is not None and not posted and not outside else ZERO
    counts = (posted or kept > 0) and not outside
    locked_in, locked_out = (
        (kept, ZERO) if kept > 0 else _split(view, view.locked if posted and view is not None else None)
    )
    decided_in, decided_out = _split(view, view.decided if waiting and view is not None else None)
    if kept > 0:
        decided_in = max((decided_in or ZERO) - kept, ZERO)
    if view is not None and view.status == "held" and view.match_in_campminder > 0:
        # A cancelled session's Round 1 whose match alone CampMinder holds: committed and not yet Posted, as the budget
        # counts it (`budget._tally_round`).
        waiting = True
        decided_in, decided_out = _split(view, view.match_in_campminder)
    ask: Decimal | None
    if view is not None:
        ask = view.ask
    else:
        ask = r1_ask if n == 1 else (state.ask if state is not None else None)
    tier = _snapshot_tier(state) if posted else None
    # Owner (c) (RULED 2026-10-02): a round outside the budget (D121's outside funder's full-cost type) is never
    # awarded here (`locked` None) and, decided but not yet offered, is never decided money either (the budget puts
    # it below the line, never in Needs an offer); its ask stays in `ask` (the asked column) but `outside_budget`
    # takes it out of % of ask's denominator, before posting as after. The predicate is the budget's own: the round
    # view's `counts_toward_budget`.
    return RoundFacts(
        round=n,
        ask=ask,
        locked=locked_in if counts else None,
        clawed_back=bool(view is not None and view.clawed_back),
        decided=decided_in if waiting and not outside else None,
        accepted=bool(view is not None and posted and view.accepted),
        # A converted Round 1 is not ticked Posted, but its match lock is posted money (`kept`): it is dated by that
        # lock's CampMinder day, so Development's `awarded_since` never reads it as long-standing (owner, 2026-12-17).
        posted_on=(
            None if state is None else state.posted_on if posted else (state.match_lock_on if kept > 0 else None)
        ),
        tier=tier if tier is not None else tier_now,
        pool=view.pool if view is not None and view.pool is not None else home_pool,
        outside_budget=outside,
        # Owner A1 carried through (RULED 2026-10-02): an outside-budget round's money is the outside funder's, kept
        # apart so "% of ask incl. grants" counts it as grants while the camp's columns never do.
        outside_posted=locked_out if posted and below else None,
        outside_decided=decided_out if waiting and below else None,
        outside_funder=view.decision_type if view is not None and below else None,
        # N5: Round 1's match is inside its Posted lock (the lock's plus a late match ticked Posted), wholly in the
        # camp's part. A converted Round 1's match lock counts as its `locked` (`kept`); a round outside the budget carries
        # none, so the match is never more than `posted`.
        match=min(view.match, locked_in or ZERO) if counts and view is not None and n == 1 else ZERO,
        match_fund=view.match_fund if counts and view is not None and n == 1 and view.match > 0 else "",
        match_lock_only=kept > 0,
    )


def _cost(request_id: str, priced: PricedRequest | None, season: Season, document: AidRules | None) -> Decimal | None:
    """The request's session cost (Rule M). A request priced as not live (cancelled, withdrawn, a duplicate) has none
    from pricing, so it comes from the cost-only path (owner A4, 2026-10-09), which Development reads too."""
    cost = session_cost(priced, document)
    return cost if cost is not None else season.cost_only.get(request_id)


def report_requests(
    season: Season,
    *,
    received: Mapping[str, datetime | None],
    corrections: Sequence[CorrectionRecord],
    keep: Collection[str] | None = None,
    document: AidRules | None = None,
) -> tuple[ReportRequest, ...]:
    """Every received request of `season` (D72), as reports read it, plus each confirmed duplicate holding a posted
    award (`counts_as_received` False, owner ruling, queue 4). `received` holds each request's first-recorded moment
    (bunking.financial_aid.received; empty before the first season it means anything); `keep`, when given, is a
    reporting control's request set (D138): only those requests (received ones, so a duplicate is never kept).
    `document`, when given, is the rules the caller's groups come from: Development's borrowed groups (#53) for a
    season with no approved rules of its own, so an unpriced request finds its pool in those same groups. Else the
    season's own rules."""
    if document is None:
        document = season.rules.document if season.rules is not None else None
    grants = outside_grants_by_request(season.register)
    out: list[ReportRequest] = []
    received_set = received_ids(season.requests)
    # A confirmed duplicate is not received (D72), but its posted award is counted (owner ruling, queue 4): it gets a
    # row too, without counting as an application, and only when it holds a lock.
    duplicates = {rid for rid, r in season.requests.items() if r.status == STATUS_DUPLICATE}
    for request_id in sorted(received_set | duplicates):
        if keep is not None and request_id not in keep:
            continue
        request = season.requests[request_id]
        # No Include override exists (owner ruling, ⚠5 option c): a request is in or out by its status alone, and a
        # legacy `include_override` correction row is never read (owner item 53 is moot).
        priced = season.priced.get(request_id)
        states = season.rounds.get(request_id, {})
        program = _program(request, priced, season, document)
        profile = document.programs.get(program) if document is not None and program is not None else None
        home_pool = (priced.pool if priced is not None else None) or (
            profile.budget_pool if profile is not None else None
        )
        tier_now = priced.result.final_tier if priced is not None and priced.result is not None else None
        if tier_now is None:
            # A cancelled request prices as not live (no result): its tier comes from pricing it live (tier only).
            tier_now = season.live_tiers.get(request_id)
        r1_ask = _r1_ask(request, corrections)
        match_only = request_origin(request.program_option_key) == ORIGIN_MATCH
        rounds: list[RoundFacts] = []
        for n in REPORT_ROUNDS:
            view = priced.view(n) if priced is not None else None
            state = states.get(n)
            if n > 1 and view is None and (state is None or not round_exists(state)):
                continue
            rounds.append(_round(n, view, state, r1_ask=r1_ask, tier_now=tier_now, home_pool=home_pool))
        if match_only:
            # Intake stores the match as the request's ask, but nobody asked for anything (owner 234).
            rounds = [replace(r, ask=None) for r in rounds]
        cancellation = season.cancellations.get(request_id)
        # Standing reads the lock before a past read blanks it: owner (a)'s withdrawn recipient is one whether or not
        # its money was since reversed, so a clawback the read can't replay never makes it "closed".
        is_duplicate = request_id in duplicates
        if is_duplicate and not any(r.locked is not None for r in rounds):
            continue  # a confirmed duplicate with no posted award is not in the reports at all
        standing = _standing(request, cancellation is not None, rounds)
        if request_id in season.posted_unknown and standing == "live":
            # A past read can't replay its clawback: like the grid, its money leaves awarded. Only a live request's
            # lock is awarded money; a cancelled one's recipients line reads the lock, clawed back since or not.
            rounds = [replace(r, locked=None) for r in rounds]
        cancel_reason: str | None = cancellation.reason if cancellation is not None else None
        if cancel_reason is None and standing == "cancelled" and request.status == STATUS_WITHDRAWN:
            cancel_reason = WITHDRAWN_REASON  # a withdrawal is named, never read as a missing reason
        elif cancel_reason is None and standing == "cancelled" and is_duplicate:
            cancel_reason = DUPLICATE_REASON  # likewise a confirmed duplicate
        out.append(
            ReportRequest(
                request_id=request_id,
                household_cm_id=request.household_cm_id,
                person_cm_id=request.person_cm_id,
                program_key=program,
                session_cm_id=request.session_cm_id,
                pool=home_pool,
                table=round1_table(document, program) if document is not None else "",
                round2_table=round2_table(document, program) if document is not None else "",
                standing=standing,
                cancel_reason=cancel_reason,
                received_at=received.get(request_id),
                rounds=tuple(rounds),
                grants=grants.get(request_id, ZERO),
                counts_as_received=not is_duplicate,
                cost=_cost(request_id, priced, season, document),
                match_only=match_only,
            )
        )
    return tuple(out)


ASKS_NOW_REASON: Final = (
    "{count} of these requests' Round 1 asks on {day} can't be rebuilt (their change history doesn't reach that "
    "day), so every ask in this figure is as it stands now"
)


@dataclass(frozen=True)
class FrozenAsks:
    """D155: Round 1 asks as they stood at the end of `day` (camp time) for the requests a received-through figure
    keeps. "as_of_cutoff": `asks` holds each kept request's Round 1 ask that day; a request missing from it keeps the
    read's own ask (the read is already on that day). "now": at least one kept request's ask that day can't be
    rebuilt, so the whole figure keeps asks as they stand now; `unrebuilt` says which, `reason` why."""

    day: date
    basis: AsksBasis
    asks: Mapping[str, Decimal | None] = field(default_factory=dict)
    unrebuilt: frozenset[str] = frozenset()
    reason: str | None = None


def _standing_then(
    request_id: str, then: Mapping[str, RequestRecord], predecessors: Mapping[str, frozenset[str]]
) -> str | None:
    """The request that stood for `request_id` on the day: itself, else its one predecessor (an answer the family
    edited since, edit_predecessors) that wasn't withdrawn by then; None when neither, or several."""
    if request_id in then:
        return request_id
    standing = sorted(
        p for p in predecessors.get(request_id, frozenset()) if p in then and then[p].status != STATUS_WITHDRAWN
    )
    return standing[0] if len(standing) == 1 else None


def frozen_round1_asks(
    live: Season, then: Season, corrections_then: Sequence[CorrectionRecord], kept: Collection[str], day: date
) -> FrozenAsks:
    """Each kept request's Round 1 ask at the end of `day`, from `then` (3c-2's past_season for that day) and the
    corrections recorded by then; "now" for the whole figure when any one can't be rebuilt (D155)."""
    predecessors = edit_predecessors(live.requests.values())
    asks: dict[str, Decimal | None] = {}
    unrebuilt: set[str] = set()
    for request_id in sorted(kept):
        then_id = _standing_then(request_id, then.requests, predecessors)
        if then_id is None or then_id in then.unrebuilt:
            unrebuilt.add(request_id)
            continue
        asks[request_id] = _r1_ask(then.requests[then_id], corrections_then)
    if unrebuilt:
        reason = ASKS_NOW_REASON.format(count=len(unrebuilt), day=day.isoformat())
        return FrozenAsks(day, "now", unrebuilt=frozenset(unrebuilt), reason=reason)
    return FrozenAsks(day, "as_of_cutoff", asks=asks)


def with_frozen_asks(requests: Iterable[ReportRequest], frozen: FrozenAsks) -> tuple[ReportRequest, ...]:
    """Each request with its Round 1 ask as `frozen` holds it; unchanged on "now" (D155: the figure falls back whole)
    or when the request isn't in it. Round 2 and 3 asks are excluded from the snapshot (owner 49, RULED 2026-10-02: Round 1 only), so this never
    touches them."""
    if frozen.basis == "now":
        return tuple(requests)
    out: list[ReportRequest] = []
    for request in requests:
        if request.request_id not in frozen.asks:
            out.append(request)
            continue
        ask = frozen.asks[request.request_id]
        out.append(replace(request, rounds=tuple(replace(f, ask=ask) if f.round == 1 else f for f in request.rounds)))
    return tuple(out)
