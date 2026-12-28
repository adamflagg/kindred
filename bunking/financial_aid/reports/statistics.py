"""Reports › Statistics (finance's Statistics tab; clean spec §9.2, §9.7 RPT-5, RPT-9, RPT-10, RPT-22, RPT-23; D72,
D80, D106, D129–D131). Pure: no I/O.

One row per income tier of the season's rules, then a "no tier" row when any request has none, then the totals.
The chips are an award table (None: All award tables, RPT-10) and a round (None: All rounds).

  population      Round 1 and All rounds: every received request in the table (D72; cancelled included, D131).
                  Round 2 and Round 3: those with that round's ask (or its lock).
  tier            the round's tier (at its lock, else the request's now; All rounds: Round 1's).
  apps            the population; `cancelled` counts the cancelled ones among them, the line beside apps (D131).
  asked           the population's capped asks on the chip's round(s) (owner A1/A2, 2026-10-09; facts.capped_ask):
                  All rounds is Development's need at most the priced session cost; a round chip is that round's
                  ask at most the cost less the awards posted before it, so the chips need not add up to All
                  rounds. No cost known: as typed. `asks` counts the requests with one, and the average ask divides
                  by it; `requests_capped` counts those whose need is above the cost (is_capped, every chip);
                  `asked_as_typed` is the asks as keyed, for the CSV and Copy (A3). `live_asked` and
                  `live_full_asked` (the % of ask denominators) are on the same capped basis (A5).
  amount          awarded (D80, Posted net of clawback, the camp's own money) on live requests; on the
                  "posted_and_decided" basis (D130) plus decided and not yet offered, broken out as `decided`.
  awarded         Posted alone (D80), on either basis: on "posted" it is `amount`; on "posted_and_decided" it is
                  `amount` − `decided` (slice 4 ask 2).
  awarded_count   live requests whose AWARDED (Posted) money is above $0, on either basis; the average award is
                  awarded ÷ this count (D80, labelled with its population: O-930-16), never decided money (D130:
                  decided is never called awarded). `decided_count` counts the requests with decided money apart.
  % of ask        amount ÷ the capped asks (as `asked`, owner A5 2026-10-09) of the LIVE requests (a cancelled
                  request's ask leaves with its award), as they stand today; a round outside the budget (D121's
                  full-cost outside funder) is never awarded, so its ask leaves the denominator too (owner (c),
                  RULED 2026-10-02; `asked` keeps it). On the
                  "posted_and_decided" basis amount is Posted + Decided and the column reads
                  PCT_OF_ASK_DECIDED_LABEL (owner (b), RULED 2026-10-02).
  grants          the live requests' counting outside grants plus each outside-budget round's own money (Posted,
                  + Decided on the decided basis): "grants means anything that isn't internal camp money" (owner A1,
                  RULED 2026-10-02).
  % with grants   (amount + grants) ÷ the live requests' FULL capped asks (A5), outside-budget rounds kept: an
                  outside funder counts as grants, so its ask stays in the denominator beside its money (owner,
                  RULED 2026-10-02). The sheet's "% of Ask Granted in Total". Round 1 and All rounds only: a grant
                  belongs to the request, not a round.
  fee %           Round 1 and All rounds: the chip table's Round 1 % for the tier. Round 2: the Round 2 table the
                  chip table's programs use, when they use one (its total %, a rules value). Round 3 and the All
                  chip: None (the screen reads "varies").

Every % is to one decimal place and every average to the cent; a 0 denominator gives None, never 0 (§9.7).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Final, Literal

from bunking.financial_aid.money import ZERO
from bunking.financial_aid.reports.committee import RowKind
from bunking.financial_aid.reports.facts import (
    REPORT_ROUNDS,
    ReportRequest,
    average,
    capped_ask,
    in_round,
    in_table,
    is_application,
    is_capped,
)
from bunking.financial_aid.rules import AidRules, round1_table, round2_table
from bunking.financial_aid.rules.lookup import Round2TableNotListedError
from bunking.financial_aid.scenarios.committee import fee_pct, pct, round2_max_pct

Basis = Literal["posted", "posted_and_decided"]
RoundChip = Literal[1, 2, 3] | None
StatisticsCount = Literal["apps", "cancelled", "asks", "awarded", "decided"]
TierAppealsCount = Literal["round1_apps", "appeals"]  # RPT-9's two counts
OutcomeKind = Literal["accepted", "appealed", "waiting"]


def counts_in(request: ReportRequest, rounds: tuple[int, ...], *, with_decided: bool) -> frozenset[StatisticsCount]:
    """The Statistics counts a request in a row's population is in: the one definition the row's counts and the
    requests behind them share (slice 4 ask 1).

      apps       every received request (D72; cancelled included, D131); a posted confirmed duplicate is not received,
                 and the camp's match alone is no application (owner 234)
      cancelled  its standing is cancelled; not the camp's match alone, which is no applicant (owner 234)
      asks       it has an ask on the chip's round(s)
      awarded    awarded (Posted) money above $0 on those rounds (D80, D157); 0 on a request that isn't live (D129)
      decided    decided money not yet offered above $0, on the decided basis only (D130)"""
    found: set[StatisticsCount] = {"apps"} if is_application(request) else set()
    if request.standing == "cancelled" and not request.match_only:
        found.add("cancelled")
    if is_application(request) and request.asked(rounds) is not None:
        found.add("asks")
    posted = request.awarded(rounds)
    if posted > 0:
        found.add("awarded")
    if with_decided and request.awarded(rounds, decided=True) - posted > 0:
        found.add("decided")
    return frozenset(found)


def outcome_kinds(request: ReportRequest) -> frozenset[OutcomeKind]:
    """RPT-23's outcomes a request is in, none when it isn't live (a cancelled family is no longer waiting): accepted
    (Round 1 posted and accepted), appealed (a Round 2 ask), waiting (Round 1 posted, not accepted, no Round 2 ask).
    A Round 1 holding only the camp's match CampMinder posted (a match-only request's, or one a form took over) is not
    waiting: the family has had no offer to answer. One definition for the counts and the requests behind them (slice 4
    asks 1 and 8)."""
    if not request.live:
        return frozenset()
    first, second = request.round(1), request.round(2)
    offered = first is not None and first.posted is not None and not (first.match_lock_only or request.match_only)
    accepted = first is not None and first.posted is not None and first.accepted
    found: set[OutcomeKind] = set()
    if accepted:
        found.add("accepted")
    if second is not None and second.ask is not None:
        found.add("appealed")
    elif offered and not accepted:
        found.add("waiting")
    return frozenset(found)


def _cancelled_row(request: ReportRequest, n: int) -> tuple[str, str | None, Decimal] | None:
    """The RPT-22 row a cancelled request's round `n` sits in (its reason and the lock's pool) and what that lock
    posted; None when it sits in none (not cancelled, or round `n` never posted)."""
    if request.standing != "cancelled":
        return None
    facts = request.round(n)
    if facts is None or facts.locked is None:
        return None
    return request.cancel_reason or NO_REASON, facts.pool, facts.locked


# A cancellation with no reason recorded. D164 (owner 2026-10-14) makes the reason required, but 2026's carry none,
# and a CampMinder withdrawal has none until staff give it, so the line stays.
NO_REASON: Final = "not_recorded"
# A withdrawn request that holds a posted award counts as a cancellation (owner (a), RULED 2026-10-02); it has no
# cancel reason, so it gets its own line rather than reading as missing data.
WITHDRAWN_REASON: Final = "withdrawn_in_kindred"
# A CONFIRMED duplicate that holds a posted award counts the same way (owner ruling, queue 4, RULED), on its own line.
# A pending duplicate does not.
DUPLICATE_REASON: Final = "duplicate_in_kindred"


PCT_OF_ASK_LABEL: Final = "% of ask"
PCT_OF_ASK_DECIDED_LABEL: Final = "% of ask (posted + decided)"
# Slice 4 ask 4: "% of ask incl. grants" names its decided numerator the same way (owner B4a (b)).
PCT_WITH_GRANTS_LABEL: Final = "% of ask incl. grants"
PCT_WITH_GRANTS_DECIDED_LABEL: Final = "% of ask incl. grants (posted + decided)"


@dataclass(frozen=True)
class StatisticsRow:
    tier: int | None  # None: the "no tier" row, or the totals
    income_from: Decimal | None
    income_to: Decimal | None
    fee_pct: Decimal | None
    apps: int
    cancelled: int
    asked: Decimal
    asks: int
    average_ask: Decimal | None
    amount: Decimal
    decided: Decimal
    awarded: Decimal  # Posted alone (D80), net of clawback, live requests, on either basis: amount − decided
    awarded_count: int
    decided_count: int
    average_award: Decimal | None
    live_asked: Decimal
    pct_of_ask: Decimal | None
    grants: Decimal | None
    pct_of_ask_with_grants: Decimal | None
    requests_capped: int = 0  # Rule M: requests whose need is above their session's cost (the All-rounds basis)
    asked_as_typed: Decimal = ZERO  # A3: the asks as keyed, summed, uncapped (the CSV and Copy's raw column)


@dataclass(frozen=True)
class CancelledRow:
    """Aid recipients who cancelled (D131, RPT-22): requests with a posted award on `round` later cancelled, by
    reason, pool and round. `posted` is what the lock posted, clawed back since or not: they were recipients."""

    reason: str
    pool: str | None
    round: int
    requests: int
    posted: Decimal


@dataclass(frozen=True)
class TierAppealsRow:
    """RPT-9, per tier: Round 1 apps and fee %, appeals (the Round 2 count), the Round 2 max % (a rules value, not
    an outcome), Round 3 awarded, and the appeal rate (Kindred-derived: appeals ÷ Round 1 apps)."""

    tier: int | None
    income_from: Decimal | None
    income_to: Decimal | None
    round1_apps: int
    round1_fee_pct: Decimal | None
    appeals: int
    round2_max_pct: Decimal | None
    round3_awarded: Decimal
    appeal_rate: Decimal | None


@dataclass(frozen=True)
class OutcomeRow:
    """RPT-23, the March committee's outcomes for one pool (None: all pools): accepted, appealed and waiting for
    a response (posted Round 1, not accepted, no Round 2 ask), on live requests."""

    pool: str | None
    accepted: int
    accepted_amount: Decimal
    appealed: int
    appealed_asked: Decimal
    waiting: int
    kind: RowKind = "pool"  # "pool", "no_pool" (requests with no home pool) or "headline" (every live request)


@dataclass(frozen=True)
class StatisticsTable:
    rows: tuple[StatisticsRow, ...]
    total: StatisticsRow
    recipients_cancelled: tuple[CancelledRow, ...]


def _rounds(round_: RoundChip) -> tuple[int, ...]:
    return REPORT_ROUNDS if round_ is None else (round_,)


def _tier(request: ReportRequest, round_: RoundChip) -> int | None:
    facts = request.round(round_ or 1)
    if facts is not None and facts.tier is not None:
        return facts.tier
    return None if round_ in (None, 1) else _tier(request, 1)


def _bands(document: AidRules | None) -> dict[int, tuple[Decimal, Decimal | None]]:
    if document is None:
        return {}
    return {n: (band.lower, band.upper) for n, band in enumerate(document.tiers.bands, start=1)}


def _round2_tables(document: AidRules, table: str) -> set[str]:
    out: set[str] = set()
    for key, program in document.programs.items():
        if (round1_table(document, program) or "") != table:
            continue
        try:
            out.add(round2_table(document, key) or "")
        except Round2TableNotListedError:
            continue
    return out - {""}


def _fee(document: AidRules | None, table: str | None, round_: RoundChip, tier: int | None) -> Decimal | None:
    if document is None or table is None or tier is None or round_ == 3:
        return None
    if round_ == 2:
        tables = _round2_tables(document, table)
        return round2_max_pct(document, next(iter(tables)), tier) if len(tables) == 1 else None
    return fee_pct(document, table, tier)


def _row(
    requests: Sequence[ReportRequest],
    *,
    tier: int | None,
    band: tuple[Decimal, Decimal | None] | None,
    fee: Decimal | None,
    round_: RoundChip,
    basis: Basis,
) -> StatisticsRow:
    rounds = _rounds(round_)
    with_decided = basis == "posted_and_decided"
    asked = asked_as_typed = live_asked = live_full_asked = amount = decided = awarded = ZERO
    asks = awarded_count = decided_count = cancelled = capped = 0
    grants = request_grants = ZERO
    for request in requests:
        found = counts_in(request, rounds, with_decided=with_decided)
        asks += "asks" in found
        cancelled += "cancelled" in found
        awarded_count += "awarded" in found
        decided_count += "decided" in found
        # Owner A1/A2 (2026-10-09): every Asked figure is the capped ask (All rounds: Development's need; a round
        # chip: its ask, at most the cost less the awards posted before it), cancelled requests too (A4).
        ask = capped_ask(request, round_)  # bound every pass: the live branch below reads it too
        if is_application(request) and ask is not None:
            asked += ask
            asked_as_typed += request.asked(rounds) or ZERO  # A3: the CSV and Copy's "Asked (as typed)"
            capped += is_capped(request)  # the footnote's count, on the All-rounds basis whatever the chip (A1)
        if not request.live:
            continue
        # A5 (owner-approved number-meaning change): % of ask's denominators are on the same capped basis.
        if ask is not None:
            live_full_asked += ask
        if (in_budget := capped_ask(request, round_, in_budget=True)) is not None:
            live_asked += in_budget
        money = request.awarded(rounds, decided=with_decided)
        posted = request.awarded(rounds)
        amount += money
        awarded += posted
        decided += money - posted
        # An outside-budget round's own money is an outside funder's: grants, never the camp's amount (owner A1).
        grants += request.grants + request.outside_funded(rounds, decided=with_decided)
        request_grants += request.grants  # Q9's denominator: the grants outside any funder-paid round
    shows_grants = round_ in (None, 1)
    # Owner (b) (RULED 2026-10-02): pct_of_ask and "% with grants" divide Posted (+ Decided, on the decided basis) by
    # the live requests' asks, so a request still waiting on an offer sits in the denominator at $0; the decided
    # basis's column says so (PCT_OF_ASK_DECIDED_LABEL). The asks differ: pct_of_ask divides by the in-budget asks
    # (`live_asked`), "% with grants" adds its grants to the numerator and divides by the full asks, outside-funded
    # rounds kept (`live_full_asked`; owner, RULED 2026-10-02). Owner Q9 (2026-10-10, a number-meaning change): each
    # request-level grant joins that denominator too, so a grant larger than the ask does not push the share past it.
    # A funder-paid round's money does not: its ask is already in `live_full_asked`, and counting it again would dilute
    # a fully funded request to 50% (coordinator, 2026-10-10).
    return StatisticsRow(
        tier=tier,
        income_from=band[0] if band is not None else None,
        income_to=band[1] if band is not None else None,
        fee_pct=fee,
        apps=sum(1 for r in requests if is_application(r)),
        cancelled=cancelled,
        asked=asked,
        asked_as_typed=asked_as_typed,
        asks=asks,
        average_ask=average(asked, asks),
        amount=amount,
        decided=decided,
        awarded=awarded,
        awarded_count=awarded_count,
        decided_count=decided_count,
        average_award=average(awarded, awarded_count),
        live_asked=live_asked,
        pct_of_ask=pct(amount, live_asked),
        grants=grants if shows_grants else None,
        pct_of_ask_with_grants=pct(amount + grants, live_full_asked + request_grants) if shows_grants else None,
        requests_capped=capped,
    )


def _population(requests: Iterable[ReportRequest], table: str | None, round_: RoundChip) -> list[ReportRequest]:
    return [r for r in in_table(requests, table) if in_round(r, round_)]


def statistics(
    requests: Iterable[ReportRequest],
    document: AidRules | None,
    *,
    table: str | None,
    round_: RoundChip,
    basis: Basis = "posted",
) -> StatisticsTable:
    population = _population(requests, table, round_)
    by_tier: dict[int | None, list[ReportRequest]] = defaultdict(list)
    for request in population:
        by_tier[_tier(request, round_)].append(request)
    bands = _bands(document)
    tiers: list[int | None] = [*sorted(bands.keys() | {t for t in by_tier if t is not None})]
    if None in by_tier:
        tiers.append(None)
    rows = tuple(
        _row(
            by_tier.get(tier, []),
            tier=tier,
            band=bands.get(tier) if tier is not None else None,
            fee=_fee(document, table, round_, tier),
            round_=round_,
            basis=basis,
        )
        for tier in tiers
    )
    total = _row(population, tier=None, band=None, fee=None, round_=round_, basis=basis)
    return StatisticsTable(rows, total, recipients_cancelled(population, round_))


def recipients_cancelled(requests: Iterable[ReportRequest], round_: RoundChip = None) -> tuple[CancelledRow, ...]:
    """D131: requests with a posted award (D80) later cancelled, by cancel reason, pool and round."""
    tally: dict[tuple[str, str | None, int], tuple[int, Decimal]] = {}
    for request in requests:
        for n in _rounds(round_):
            if (found := _cancelled_row(request, n)) is None:
                continue
            reason, pool, locked = found
            key = (reason, pool, n)
            count, money = tally.get(key, (0, ZERO))
            tally[key] = (count + 1, money + locked)
    return tuple(
        CancelledRow(reason, pool, n, count, money)
        for (reason, pool, n), (count, money) in sorted(
            tally.items(), key=lambda kv: (kv[0][0], kv[0][1] or "", kv[0][2])
        )
    )


def _tier_appeals_population(requests: Iterable[ReportRequest], table: str | None) -> list[ReportRequest]:
    return [r for r in in_table(requests, table) if is_application(r)]


def tier_appeals(
    requests: Iterable[ReportRequest], document: AidRules | None, *, table: str | None
) -> tuple[TierAppealsRow, ...]:
    """RPT-9: each tier's Round 1 apps beside its appeals, then a "no tier" row when any, then the totals (tier None,
    no band)."""
    population = _tier_appeals_population(requests, table)
    round1: dict[int | None, list[ReportRequest]] = defaultdict(list)
    round2: dict[int | None, int] = defaultdict(int)
    round3: dict[int | None, Decimal] = defaultdict(lambda: ZERO)
    for request in population:
        round1[_tier(request, 1)].append(request)
        # Owner ruling (RULED 2026-10-02, appeals and cancellations): a cancelled request's Round 2 ask counts as an appeal,
        # because the rate divides by applications, which include cancellations (D131). RPT-23 leaves them out.
        if in_round(request, 2):
            round2[_tier(request, 2)] += 1
        round3[_tier(request, 3)] += request.awarded((3,))
    bands = _bands(document)
    tiers: list[int | None] = [*sorted(bands.keys() | {t for t in (*round1, *round2) if t is not None})]
    if None in round1 or None in round2:
        tiers.append(None)

    def row(tier: int | None, apps: int, appealed: int, r3: Decimal, *, total: bool = False) -> TierAppealsRow:
        band = bands.get(tier) if tier is not None and not total else None
        return TierAppealsRow(
            tier=None if total else tier,
            income_from=band[0] if band is not None else None,
            income_to=band[1] if band is not None else None,
            round1_apps=apps,
            round1_fee_pct=None if total else _fee(document, table, 1, tier),
            appeals=appealed,
            round2_max_pct=None if total else _fee(document, table, 2, tier),
            round3_awarded=r3,
            appeal_rate=pct(Decimal(appealed), Decimal(apps)),
        )

    rows = [row(tier, len(round1.get(tier, [])), round2.get(tier, 0), round3.get(tier, ZERO)) for tier in tiers]
    rows.append(row(None, len(population), sum(round2.values()), sum(round3.values(), ZERO), total=True))
    return tuple(rows)


def outcomes(requests: Iterable[ReportRequest]) -> tuple[OutcomeRow, ...]:
    """RPT-23 per home pool, then the requests with no pool (kind no_pool), then every request (kind headline):
    accepted (Round 1 posted and accepted: count and the posted amount), appealed (a Round 2 ask: count and the asks),
    waiting (Round 1 posted, not accepted, no Round 2 ask). Live requests only: a cancelled family is no longer
    waiting."""
    pools: dict[str | None, list[ReportRequest]] = defaultdict(list)
    every: list[ReportRequest] = []
    for request in requests:
        if request.live:
            pools[request.pool].append(request)
            every.append(request)

    def row(pool: str | None, members: Sequence[ReportRequest], kind: RowKind) -> OutcomeRow:
        accepted = appealed = waiting = 0
        accepted_amount = appealed_asked = ZERO
        for request in members:
            found = outcome_kinds(request)
            first = request.round(1)
            if "accepted" in found and first is not None and first.posted is not None:
                accepted += 1
                accepted_amount += first.posted
            if "appealed" in found and (ask := capped_ask(request, 2)) is not None:
                appealed += 1
                appealed_asked += ask  # A1: the Round 2 chip's capped ask
            waiting += "waiting" in found
        return OutcomeRow(pool, accepted, accepted_amount, appealed, appealed_asked, waiting, kind)

    ordered = sorted(pools, key=lambda p: (p is None, p or ""))
    return (
        *(row(pool, pools[pool], "pool" if pool is not None else "no_pool") for pool in ordered),
        row(None, every, "headline"),
    )


# --- the requests behind a count (slice 4 asks 1 and 8; D20) ------------------------------------------------


def tier_members(
    requests: Iterable[ReportRequest],
    *,
    table: str | None,
    round_: RoundChip,
    basis: Basis,
    tier: int | None,
    total: bool,
    count: StatisticsCount,
) -> tuple[str, ...]:
    """The requests behind one count of one Statistics row: a tier's row (`tier` None: the "no tier" row), or the
    totals (`total`, whatever `tier` says), over the population `statistics` counts. Sorted."""
    rounds = _rounds(round_)
    with_decided = basis == "posted_and_decided"
    return tuple(
        sorted(
            r.request_id
            for r in _population(requests, table, round_)
            if (total or _tier(r, round_) == tier) and count in counts_in(r, rounds, with_decided=with_decided)
        )
    )


def cancelled_members(
    requests: Iterable[ReportRequest],
    *,
    table: str | None,
    round_: RoundChip,
    reason: str,
    pool: str | None,
    posted_round: int,
) -> tuple[str, ...]:
    """The requests behind one RPT-22 row (reason, lock pool, round), over the chips' population. Sorted."""
    if posted_round not in _rounds(round_):
        return ()
    return tuple(
        sorted(
            r.request_id
            for r in _population(requests, table, round_)
            if (found := _cancelled_row(r, posted_round)) is not None and found[:2] == (reason, pool)
        )
    )


def outcome_members(
    requests: Iterable[ReportRequest], *, kind: RowKind, pool: str | None, outcome: OutcomeKind
) -> tuple[str, ...]:
    """The requests behind one RPT-23 count: a pool's row (`kind` "pool"), the requests with no home pool
    ("no_pool"), or every request ("headline"). Sorted."""

    def in_row(request: ReportRequest) -> bool:
        if kind == "headline":
            return True
        if kind == "no_pool":
            return request.pool is None
        return kind == "pool" and pool is not None and request.pool == pool

    return tuple(sorted(r.request_id for r in requests if in_row(r) and outcome in outcome_kinds(r)))


def tier_appeals_members(
    requests: Iterable[ReportRequest], *, table: str | None, tier: int | None, total: bool, count: TierAppealsCount
) -> tuple[str, ...]:
    """The requests behind one RPT-9 count: a tier's Round 1 apps (priced at that tier in Round 1) or appeals (a
    Round 2 ask, at its Round 2 tier; `tier` None: the "no tier" row), or the totals (`total`, whatever `tier` says).
    The same population and tiers as `tier_appeals`, which ignores the round chip. Sorted."""
    round_: Literal[1, 2] = 1 if count == "round1_apps" else 2
    return tuple(
        sorted(
            r.request_id
            for r in _tier_appeals_population(requests, table)
            if (count == "round1_apps" or in_round(r, 2)) and (total or _tier(r, round_) == tier)
        )
    )
