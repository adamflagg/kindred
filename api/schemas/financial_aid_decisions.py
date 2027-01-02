"""Campership decisions (sub-project 10a): the Requests grid, Rounds & budget and the Remaining line
(reads), and each round's asks and decisions (writes). Spec §5.1–§5.3, §6.1, §7.1–§7.3.

Money is aid dollars, positive, rounded to cents (Decimal half-up, then float for JSON), as in the
ledger and grants reads. None is "nothing there"; 0 is a real zero (D74). The basis words are
decided and posted (D20, D59). No field here is named "awarded", which is finance's report label
for Posted, or "Total Awards Granted", which is development's all-money figure (§5.6, D80, D87).
A test pins it.

A past date (?as_of=, 3c) shows the season by the end of that day: every figure it can't rebuild
exactly is None and is named in not_rebuilt; as_of is None on the live read. Two axes (owner ruling
2026-09-30): `campminder`, the default, counts a Posted tick from its CampMinder post day, as Money's
ledger ?as_of cuts on post date; `recorded` shows what Kindred had recorded by then (the audit view).
Facts with no CampMinder date cut on when Kindred recorded them on both axes.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, StringConstraints, model_validator

from api.schemas.financial_aid_intake import IssueOut, RequestOriginOut
from api.services.camp_calendar import CAMP_TZ
from bunking.financial_aid.calculator.result import TraceStep


def today() -> date:
    """Today on camp time. A module function, so a test can pin it."""
    return datetime.now(CAMP_TZ).date()


def _not_future(value: date) -> date:
    if value > today():
        raise ValueError("can't be a future date")
    return value


# A day something happened outside Kindred (the family asked; the registrar posted): never after today.
_PastDay = Annotated[date, AfterValidator(_not_future)]


# The as-of axis (owner ruling 2026-09-30): campminder cuts a Posted tick on its CampMinder post day;
# recorded cuts every fact on when Kindred recorded it. A response names the axis it used; None is live.
AsOfAxis = Literal["campminder", "recorded"]


RoundStatusOut = Literal["posted", "held", "pending_approval", "refused", "not_decided", "needs_offer", "not_rebuilt"]


class NotRebuiltOut(BaseModel):
    """A figure a past-date read leaves empty, and why; `requests` names the requests that cause it
    when it is theirs. Never approximated (3c plan Decision 1)."""

    figure: str
    reason: str
    requests: list[str] = Field(default_factory=list)


class LateMatchOut(BaseModel):
    """A match recorded after Round 1 was posted: `needs_offer` until staff tick it Posted on its own, then `posted`
    (with the day). `amount` is the match still owed a tick, or the one ticked."""

    amount: float
    status: Literal["needs_offer", "posted"]
    posted_on: date | None = None
    fund_name: str
    # CampMinder already holds the match in full and tonight's tick posts it (C1's rule, for a late match): it is
    # waiting on the family at once and is not Needs an offer's, since offering it again risks posting it twice.
    cm_pending: bool = False


class RoundOut(BaseModel):
    """One round of a request. On a clawed-back round (D54) `posted` still carries the locked amount and
    `accepted` stays True, as the record of what was ticked, but the budget counts that money nowhere:
    never sum `rounds[].posted` for a total. Use the row's `total_posted` or the budget's figures."""

    round: int
    status: RoundStatusOut
    ask: float | None
    asked_on: date | None
    # The words keyed with the standing ask, so correcting it shows them (owner 2026-12-26): Round 2's note, Round 3's
    # statement of need. None on Round 1 (its ask is intake's) and when none was keyed.
    ask_note: str | None = None
    decided: float | None
    posted: float | None
    posted_on: date | None
    accepted: bool
    pending_approval: float | None
    # UB-3020-0 / OD-27: on a posted round Undo Posted could undo, what its amount works out to on today's rules once
    # the tick is gone (the undo form's "Undoing returns Round N to today's $X"). None on an unposted round, one whose
    # undo is refused (Accepted ticked, a later round posted, a loaded read-only round), one that would price to
    # nothing, a past read, and a done season's (its undo is refused).
    undo_to: float | None = None
    counts_toward_budget: bool
    # A9 (spec §12.2): the round's money below the line (a named fund's, outside the budget) and the fund's label.
    # None when the whole round counts. `counts_toward_budget` stays as it was (a split round reads True there).
    outside_budget: float | None = None
    outside_label: str | None = None
    rules_version: int | None
    # "tick" (registrar), "ledger" (automatic tick, D78) or "placement" (To place, D81); None while unposted
    lock_source: str | None = None
    clawed_back: bool = False  # CampMinder reversed its money: it counts nowhere (D54)
    # Its words (ROUND_STATUS_LABELS; read 3): the screens keep no map of their own (§6.1, D21). Set on every row the
    # server builds.
    status_label: str = ""
    # The CM ✓ cell reads "pending", and `cm_pending_message` is the opened row's detail line. Two cases, both set
    # only on the live read from the first ticked season:
    # - C1 (D162, owner 10-03): CampMinder covers this unposted round in full and nothing blocks tonight's overnight
    #   tick, so it waits on the family at once (status_label "Posted"). `status` and `posted` still follow the tick
    #   (needs_offer, None) until tonight, as do the posted money totals.
    # - V1 (owner 10-03): a posted round whose hand tick awaits tonight's sync (the request's confirmation reads
    #   awaiting_sync). It is no Not reconciled exception until a sync runs and fails to confirm it.
    # None on a past read, which rebuilds neither (GRID_GAPS).
    cm_pending: bool | None = False
    cm_pending_message: str | None = None
    # Round 1 only: the camp's match inside `decided` and `posted`, and the fund's name. None on every other round and
    # when Round 1 carries no match.
    match: float | None = None
    match_fund_name: str | None = None
    # Round 1 only: the match staff recorded and its fund's name, whether or not its money is inside this Round 1 (a
    # late match, or a held Round 1 that prices none). None when none is recorded.
    match_recorded: float | None = None
    match_recorded_fund_name: str | None = None
    # Round 1 only: the recorded match's fund KEY (None when none is recorded). The match form finds the standing fund
    # by it, never by display name, so a match can still be removed once its fund stops being a match fund.
    match_fund_key: str | None = None
    # A match recorded after Round 1's lock, and where it stands. None when there is none.
    late_match: LateMatchOut | None = None
    # Round 1 only, not posted: the part of its match CampMinder already holds, which is never offered or sent again
    # (only the regular part is). `match_posted`: a converted Round 1's match lock (N10), Posted money and in
    # `total_posted`, and `match_posted_on` the day CampMinder posted it (None when no lock is held).
    # `match_in_campminder`: a match CampMinder posted before Round 1's offer, no lock holding it yet.
    match_posted: float = 0.0
    match_posted_on: date | None = None
    match_in_campminder: float = 0.0


class ReleasedHoldOut(BaseModel):
    """A check's hold released with a note (follow-up 3b; main spec §10.5): it no longer stops the
    award. Listed so the household page can show it and put it back."""

    code: str
    note: str
    released_at: datetime
    released_by: str


ConfirmationStatusOut = Literal["awaiting_sync", "confirmed", "short", "over", "not_in_campminder", "reversed"]


class ShareConfirmationOut(BaseModel):
    """One payer share against its own household's lines (main spec §11)."""

    household_cm_id: int
    expected: float
    in_campminder: float
    status: ConfirmationStatusOut


class ConfirmationOut(BaseModel):
    """Beside every Posted figure (D59): awaiting tonight's sync · ✓ confirmed (on) · CampMinder shows
    in_campminder, short or over by gap · not in CampMinder · reversed (on). Net-total reconciliation of
    the camp-aid lines placed on the request against its locked total (main spec §11), which counts a C1 pending
    round at what tonight's tick locks, so the night before the tick it can exceed Posted (owner 10-03). family_unplaced
    is the family's camp aid no single request takes yet (D81). reconciled: off Requests › Not reconciled's
    direction (a), which a hand tick awaiting tonight's sync is too (V1, owner 10-03: status stays awaiting_sync)."""

    status: ConfirmationStatusOut
    locked: float
    in_campminder: float
    gap: float
    on: date | None
    reconciled: bool
    family_unplaced: float
    shares: list[ShareConfirmationOut]


# D162: why CampMinder holds money for a round that has no Posted tick (Requests › Not reconciled, direction b).
# api.services.financial_aid_reconciliation.UntickedCode; a test pins them equal, and the labels to these.
UntickedReasonOut = Literal[
    "withheld",
    "short_posting",
    "shares_short",
    "family_level",
    "on_hold",
    "awaiting_approval",
    "finance_declined",
    "not_decided",
    "undone",
    "decided_zero",
]


class UntickedMoneyOut(BaseModel):
    """One round CampMinder holds money for with no Posted tick, and why (D162; app spec §6.2): the overnight tick
    stopped there (short posting, family-level money, a round on hold, awaiting approval, declined by finance or not
    decided, unmarked by hand, payer shares not covering it, a round decided at $0), or D152 withheld it (changed
    after posting). A round CampMinder covers in full that tonight's tick posts is none of these (C1:
    RoundOut.cm_pending). `label` is the pill (UNTICKED_LABELS, one map with Today's breakdown, D21); `message` is
    read beside it. `mark_posted`: a hand tick ("Mark posted", POST
    /decisions/{year}/posted) is the way through and would be taken for this round alone (H3: only the request's
    first unposted round); family-level money is placed in Money › To place instead, and a round not decided yet has
    nothing to lock. A round here is never in Needs an offer (Q1)."""

    round: int
    code: UntickedReasonOut
    message: str
    mark_posted: bool
    label: str
    # A late match's own reason (Round 1 posted, its match recorded after): Mark posted is the match's own tick
    # (PostedRow.match), at the late match's amount.
    match: bool = False


# The ten cancel reasons (D141's nine and "the camp cancelled the session";
# api.services.financial_aid_cancellations.CancelReason; a test pins them equal).
CancelReasonOut = Literal[
    "aid_not_enough",
    "medical",
    "schedule",
    "not_ready",
    "did_not_want_to_appeal",
    "not_financially_related",
    "early_cancel",
    "session_cancelled",
    "another_reason",
    "not_known",
]


class CancellationOut(BaseModel):
    """A cancelled request (D101): by CampMinder (the enrollment; `on` is its cancellation day) or in
    Kindred (the registrar; `on` is the day it was recorded). reason None = none given yet (D164: from 2027 the row
    carries "Cancelled: give a reason" until it is)."""

    by: Literal["campminder", "kindred"]
    on: date | None
    reason: CancelReasonOut | None
    note: str


class TodoOut(BaseModel):
    """A to-do on the row: neither a hold nor a Note ("Cancelled: give a reason", D101 as amended by D164; "lower the
    award by $X", owner ruling 2026-12-16)."""

    code: str
    message: str
    amount: float | None = None  # the to-do's own figure: what to lower the posted award by; None when it has none
    moved: bool = False  # refund_grant: the camper switched sessions and still attends, so the line moves with them


# The Requests views a row belongs to (spec §6.2; D21: the server decides queue membership). Today's
# counts (§6.4) count these same memberships. Order is the views' order; api.services.financial_aid_queues.
QueueOut = Literal[
    "needs_offer",
    "holds",
    "pending_approval",
    "waiting_on_family",
    "appeals",
    "not_reconciled",
    "to_reverse",
    "session_not_settled",
    "duplicates",
    # D164 (owner 2026-10-14): a cancellation with no reason, until staff give one (the row's to-do).
    "cancel_reason",
]


class GridShareOut(BaseModel):
    """One payer of a split request, on its grid row (§6.2: Needs an offer has one row per payer share; ⚠39, owner
    ruling 2026-10-01). Its whole-dollar part of the request's decided total (`decided`: the household's new total
    once the open rounds post, ⚠40), of the posted total, and of the rounds that need an offer (`needs_offer`: what
    is posted to this household when they are ticked). None while the request has no such money, or its shares
    don't add up to 100%."""

    household_cm_id: int
    family_name: str
    share_pct: float
    decided: float | None
    posted: float | None
    needs_offer: float | None


class SessionCandidateOut(BaseModel):
    """A session intake found for an unmatched request (Session not settled, §6.2; read 4), named from the season's
    sessions, or "Session <id>" when the season lacks it."""

    session_cm_id: int
    name: str


class CostOverrideOut(BaseModel):
    """A staff cost override (D22): the cost the request is priced at, its reason code from the season's
    cost.override_reasons, the note and who. The calculator's cost step reads it (calculator/cost.py)."""

    amount: float
    reason_code: str
    note: str
    actor: str
    at: datetime | None = None  # when it was set: the correction row's created (spec §10.5)


RowStageCode = Literal[
    "posted",
    "held",
    "pending_approval",
    "refused",
    "not_decided",
    "needs_offer",
    "not_rebuilt",
    "accepted",
    "cancelled",
    # CLOSED-SEASONS-DONE (CSD-1): a request still waiting when its season closed (financial_aid_queues.close_row).
    "closed",
]


class RowStageOut(BaseModel):
    """A request's grid Stage, derived on the server so the Requests grid and the household page read one source
    (ROUND_STATUS_LABELS words; a C1 round reads Posted)."""

    round: int | None  # the latest round's number; None when Cancelled
    code: RowStageCode
    label: str  # the whole column text: "Cancelled" or "R{n} · {words}"


class AwardTypeOut(BaseModel):
    """A request's marked full-cost award type (CS-5), from the season's rules plus the mark's receipt. The label and the
    extra are the rules' data, never a literal. `outside_grants` is what the calculator netted out of the cost,
    `extra_in_award` the part of the type's extra amount that sits in Round 1 (the award above what the family owed
    after the grant), and `family_pays` what the family still owes after the camp award without that extra, floored at 0
    (None when the request has no cost or no decided Round 1)."""

    key: str
    label: str
    kind: str
    extra_amount: float
    allows_appeal: bool = False
    counts_toward_budget: bool = True
    marked_by: str = ""
    marked_at: datetime | None = None
    note: str = ""
    outside_grants: float = 0.0
    extra_in_award: float = 0.0
    family_pays: float | None = None


class GridRowOut(BaseModel):
    request_id: str
    household_cm_id: int
    family_name: str
    person_cm_id: int
    camper_name: str
    session_cm_id: int
    session_name: str
    session_type: str = ""  # camp_sessions.session_type of the row's session (main, quest, family, ...); "" for none
    # ux3 taxonomy: the program family of the row's session type (PROGRAM_FAMILY_BY_SESSION_TYPE: summer, quest, teen,
    # bmitzvah, family_camp, adult_weekend, family_school; "other" for none) and the one shared word for it, "" when
    # unnamed. The Requests Program picker groups by these under the pool; the frontend holds no copy of the map.
    program_family: str = "other"
    program_family_label: str = ""
    # The household's label as Money and Grants name it (household_labels): filled for a household-level row (no
    # camper), "" for a camper row. household_label_tiebreak is "" unless another household-level row on the grid
    # reads the same. With no label read, a household row falls back to family_name.
    household_label: str = ""
    household_label_tiebreak: str = ""
    program_key: str | None
    pool: str | None
    request_status: str | None
    tier: int | None
    cost: float | None
    rounds: list[RoundOut]
    # Decided includes a clawed-back round: a declined offer was still decided (owner ruling 2026-09-30).
    # total_posted, and the budget's Posted and Remaining, drop it (D54).
    total_decided: float | None
    total_posted: float | None
    holds: list[IssueOut]
    released_holds: list[ReleasedHoldOut]
    notes: list[IssueOut] | None
    confirmation: ConfirmationOut | None = None
    # D162: Not reconciled's direction (b), from the first ticked season. None on a past read (not_rebuilt names it).
    unticked: list[UntickedMoneyOut] | None = Field(default_factory=list)
    # Sub-project 10b-2. On a past read, as of the day (Decision 11); a registration whose status changed since
    # reads by today's status (not_rebuilt's cancellation).
    cancellation: CancellationOut | None = None
    # Cancelled (or its session is), withdrawn or duplicate, with camp aid still live in CampMinder.
    to_reverse: bool | None = False
    reverse_amount: float | None = None  # how much of it is live there, Posted or not; None when not to_reverse
    todos: list[TodoOut] | None = Field(default_factory=list)
    # Slice 1: the views the row is in. None on a past read: membership reads figures a past date leaves empty.
    queues: list[QueueOut] | None = Field(default_factory=list)
    # ⚠39 (owner ruling 2026-10-01): how many households pay the request (1 with no share row), and each payer's part
    # when two or more do ([] for one payer, as the editor preview's shares). On a past read payer_count is None
    # (and payer_shares []) for a request whose payer shares couldn't be replayed for that date.
    payer_count: int | None = 1
    payer_shares: list[GridShareOut] = Field(default_factory=list)
    # Read 3: why the request's Round 2 ask (an appeal) can't be keyed now, in key_ask's own words; None when it can;
    # a past read names it in not_rebuilt.
    appeal_refusal: str | None = None
    cost_override: CostOverrideOut | None = None
    # The price the rules give with the override removed, and how (spec §10.5): Set Cost…'s "instead of $X" and the
    # set line's "without it". None when the rules can't price the request.
    rules_cost: float | None = None
    rules_cost_from: Literal["catalog", "per_person"] | None = None
    # D77/D129: live and not cancelled (derived; staff have no override on it). None on a past read: it reads the
    # cancellation, which a past date doesn't rebuild (not_rebuilt names it).
    included: bool | None = None
    session_candidates: list[SessionCandidateOut] = Field(default_factory=list)  # read 4: an unmatched request's
    # Read 2 (§6.2 Needs an offer): the description to post the program's aid under, from the rules; None: none named.
    campminder_description: str | None = None
    # Who submitted the aid form (the parent or guardian's name, from the form's contact fields); None when it can't
    # be named, e.g. the household's forms name two different people. The grid is to link it to the household page.
    requested_by: str | None = None
    # The Stage column's value (RowStageOut). None only when the row has no rounds.
    stage: RowStageOut | None = None
    # CLOSED-SEASONS-DONE (financial_aid_queues.close_row): the row is a done season's, shown as history. Every screen
    # that words what a row needs (Needs attention, its groups, the opened line, the household card) draws nothing.
    closed: bool = False
    # A match-only request (spec A v2, R-e): made by the ledger's match job for a camper CampMinder posted the camp's
    # match for with no request. Nobody offers it or waits on the family for it (Review Focus 3).
    match_only: bool = False
    # N12: an approved outside One Happy Camper grant AND a recorded camp match: the match is priced and the grant's
    # offset is left out of what is still open (never both offset), and staff reverse one of the two.
    ohc_both: bool = False
    # N12: Round 1 was posted before the match was recorded, with that grant already taken off in its lock.
    ohc_grant_in_lock: bool = False
    # CS-5: the full-cost award type the request is marked with (None: normal tables).
    award_type: AwardTypeOut | None = None
    # Who or what made the request, for the mark by its session (financial_aid_addition_view.origin_view); None for one
    # the aid form made. A past read shows the additions as they stood that day.
    came_from: RequestOriginOut | None = None


class RequestsGridResponse(BaseModel):
    year: int
    rules_version: int | None
    rows: list[GridRowOut]
    as_of: date | None = None  # None: live. Else the past date shown (end of that day, camp time).
    as_of_axis: AsOfAxis | None = None  # the axis a past read cut on; None: live
    not_rebuilt: list[NotRebuiltOut] = Field(default_factory=list)
    # year >= FIRST_TICKED_SEASON (SP10b Decision 9): the frontend hides CM ✓ when False. A property of the season, so
    # a past read of a ticked season is True too, though its rows carry no confirmation (not_rebuilt says why).
    ticked_season: bool
    # CLOSED-SEASONS-DONE (aid_season_state): the season is done, so its rows read as history (close_row) and the
    # screens offer no working click. The server refuses writes to it (409).
    season_done: bool = False
    # False: a season through 2025 with no request in Kindred (every one before 2025; owner 286, RULED 2026-12-28), so
    # an empty list is unknown, never 0. Always True from 2026 on.
    requests_recorded: bool = True


class CountOut(BaseModel):
    families: int
    requests: int


class UnconfirmedOut(BaseModel):
    """Owner ruling ⚠10 (2026-10-02): the part of this cell's Posted CampMinder's live camp aid doesn't cover yet,
    filled oldest round first, per payer share. The amber line: "count not yet confirmed · amount"."""

    count: int  # requests (a total cell counts each request once)
    families: int
    amount: float


class _CellBase(BaseModel):
    posted: float | None  # None: a past read whose posted money can't be replayed exactly
    accepted: float | None
    needs_offer: float | None
    pending_approval: float | None
    needs_offer_count: CountOut | None = None  # None with its figure: a past read masks both together
    pending_approval_count: CountOut | None = None
    unconfirmed: UnconfirmedOut | None = None  # None: no ledger read (a past date), or before 2027
    # Posted + Needs an offer + Pending approval (§5.3 note 12). None where a past read masks any of them.
    committed: float | None = None


class CellOut(_CellBase):
    """A pool's or the season's figures: its Allocated and Remaining from the approved rules."""

    allocated: float | None
    remaining: float | None


class RoundCellOut(_CellBase):
    """A round: what it committed. No Allocated or Remaining (§8.1: Remaining per pool, never per round)."""

    round: int


class AidOnNoRequestOut(BaseModel):
    """D170: CampMinder's camp aid that matches no request, and the families it is on. Shown, never counted."""

    amount: float
    families: int


class BelowTheLineOut(BaseModel):
    held: CountOut | None
    held_asked: float | None
    outside_grants: float | None
    outside_budget: float | None
    outside_budget_posted: float | None
    # Decision 13: the requests the outside grants offset (masked with outside_grants on a past date).
    outside_grants_requests: CountOut | None = None
    # D170: the CampMinder aid on no request in this scope (2026 and every season from 2027); None before 2026 and on a past date.
    campminder_aid_off_requests: AidOnNoRequestOut | None = None


class ForwardDemandOut(BaseModel):
    round2_asks: CountOut | None
    round2_asked: float | None
    round2_computed: float | None
    round1_unmet: float | None
    round1_unmet_requests: CountOut | None = None
    round2_held: CountOut | None = None
    round2_held_asked: float | None = None
    round1_held: CountOut | None = None
    round1_held_asked: float | None = None


class DecisionTypeLineOut(BaseModel):
    """Main spec §12.1: one line per named decision type, in or out of the budget, and one for rounds with none.
    The lines add up to the pool's Posted + Needs an offer + Pending approval (in) and outside the budget (out)."""

    key: str | None
    label: str
    counts_toward_budget: bool
    amount: float | None  # None: a past date where a gap masks the pool, or posted money can't be replayed
    posted: float | None
    own: float | None
    requests: CountOut | None


class PoolBudgetOut(BaseModel):
    pool: str
    label: str
    rounds: list[RoundCellOut]
    total: CellOut
    below: BelowTheLineOut
    demand: ForwardDemandOut
    decision_types: list[DecisionTypeLineOut] = Field(default_factory=list)
    share_pct: float | None = None  # the pool's % of the approved total (§5.3 note 11)


class RoundCountsOut(BaseModel):
    round: int
    needs_offer: CountOut | None
    posted: CountOut | None
    accepted: CountOut | None
    held: CountOut | None
    pending_approval: CountOut | None
    awaiting_sync: CountOut | None = None
    not_reconciled: CountOut | None = None


class BudgetResponse(BaseModel):
    year: int
    rules_version: int | None
    pools: list[PoolBudgetOut]
    total: PoolBudgetOut
    strip: list[RoundCountsOut]
    outside_grants_off_requests: float | None
    # False: the season's awards were never recorded by request (through 2025), so what was given is null, never $0.
    awards_recorded: bool = True
    as_of: date | None = None  # None: live. Else the past date shown (end of that day, camp time).
    as_of_axis: AsOfAxis | None = None  # the axis a past read cut on; None: live
    not_rebuilt: list[NotRebuiltOut] = Field(default_factory=list)


class RemainingPoolOut(BaseModel):
    pool: str
    label: str
    remaining: float | None


class RemainingResponse(BaseModel):
    year: int
    pools: list[RemainingPoolOut]
    total: float | None
    as_of: date | None = None  # None: live. Else the past date shown (end of that day, camp time).
    as_of_axis: AsOfAxis | None = None  # the axis a past read cut on; None: live
    not_rebuilt: list[NotRebuiltOut] = Field(default_factory=list)


_Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
_Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
_Statement = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]
_Amount = Annotated[Decimal, Field(ge=0, le=1_000_000, decimal_places=2)]
_RequestId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]{15}$")]
_DecisionType = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]*$", max_length=64)]
_HoldCode = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]*$", max_length=64)]


class AskIn(BaseModel):
    """A family's ask for Round 2 (an appeal) or Round 3, keyed when it arrives (D91, D82). Round 3's
    statement of need is required (D22); an appeal's note is optional ("Family emailed (date)")."""

    round: Literal[2, 3]
    amount: _Amount
    asked_on: _PastDay
    statement_of_need: _Statement = ""
    note: _Note = ""

    @model_validator(mode="after")
    def _only_round_3_states_its_need(self) -> AskIn:
        if self.round == 3 and not self.statement_of_need:
            raise ValueError("a Round 3 ask needs its statement of need")
        if self.round == 2 and self.statement_of_need:
            raise ValueError("only a Round 3 ask carries a statement of need")
        return self


class Round3AmountIn(BaseModel):
    """A Round 3 amount. Above the season's registrar limit, the registrar's waits for finance (D79)."""

    amount: _Amount
    note: _Note = ""


class Round3ApprovalIn(BaseModel):
    """Finance's answer to a pending Round 3 amount. `amount` is the pending amount finance was shown: a re-key since
    then is refused (409), so an approval or refusal never lands on an amount finance did not read."""

    approve: bool
    amount: _Amount
    note: _Reason


class RoundRef(BaseModel):
    request_id: _RequestId
    round: Literal[1, 2, 3]


class PostedRow(RoundRef):
    """`amount` is the decided amount the person confirmed; it must still be the decided amount (Decision 9)."""

    amount: _Amount
    # A late match ticked Posted on its own (Round 1 only): `amount` is the match still owed a tick.
    match: bool = False


class PostedIn(BaseModel):
    rows: list[PostedRow] = Field(min_length=1, max_length=900)
    posted_on: _PastDay | None = None  # the day it was posted in CampMinder; default today, camp time


class UnpostIn(RoundRef):
    reason: _Reason
    # Undo a late match's Posted tick (Round 1 only), leaving Round 1's own tick standing.
    match: bool = False


class MatchIn(BaseModel):
    """Record the camp's match on a request's Round 1: the match fund's key, the amount (0 removes it) and a note
    (required, main spec §14.4). The fund is data: a camp-side fund that is not by request this season."""

    fund_key: str = Field(min_length=1, max_length=64)
    amount: _Amount
    note: _Reason


class AwardTypeIn(BaseModel):
    """Mark a 2027+ summer request with a full-cost award type from the season's rules, or take the mark off (CS-5).
    `type_key` is a key of the approved rules' awards.decision_types; None is "Normal tables" (the mark removed). The
    note is required either way (main spec §14.4)."""

    type_key: _DecisionType | None = None
    note: _Reason


class AwardTypePreviewIn(BaseModel):
    """The award type the editor is on while staff pick it; None: Normal tables."""

    type_key: _DecisionType | None = None


class AwardTypePreviewOut(BaseModel):
    """Round 1 priced as it stands and as the type would price it (the real pricing path; nothing is written). `label`
    and `extra_amount` are the picked type's, from the rules; `cost` and `outside_grants` are the request's, as the
    calculator reads them (None when the request cannot be priced)."""

    round1_before: float | None
    round1_after: float | None
    label: str | None = None
    extra_amount: float | None = None
    cost: float | None = None
    outside_grants: float = 0.0
    allows_appeal: bool | None = None
    counts_toward_budget: bool | None = None


class HoldReleaseIn(BaseModel):
    """Release a check's hold with a note (released=True), or put it back (released=False) (main spec
    §10.5; follow-up 3b). The note is required both ways (app spec §4.6; main spec §14.4)."""

    code: _HoldCode
    released: bool
    note: _Reason


_ReasonCode = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]*$", max_length=48)]


class CostOverrideIn(BaseModel):
    """A cost override (D22): the cost to price the request at, a reason code from the season's cost.override_reasons
    and a note (required, main spec §14.4). amount None clears the override, and then takes no code. The code is at
    most 48 characters so "<code>:<amount>" fits the corrections table's 64."""

    amount: _Amount | None
    reason_code: _ReasonCode | None = None
    note: _Reason

    @model_validator(mode="after")
    def _code_with_amount(self) -> CostOverrideIn:
        if self.amount is not None and self.reason_code is None:
            raise ValueError("a cost override needs its reason code")
        if self.amount is None and self.reason_code is not None:
            raise ValueError("clearing a cost override takes no reason code")
        return self


class ManualHoldIn(BaseModel):
    """Put the request on hold by hand (held=True, "Put on hold…", app spec §6.3), or lift it
    (held=False). The note is the hold's reason when placing it and why when lifting it; required."""

    held: bool
    note: _Reason


class CancellationIn(BaseModel):
    """D101 as amended by D141. cancelled=true records a reason from the fixed list; it cancels the
    request in Kindred when CampMinder hasn't cancelled the enrollment. "another_reason" needs a note.
    cancelled=false reopens a request cancelled in Kindred and needs a note saying why (main spec §14.4)."""

    cancelled: bool
    reason: CancelReasonOut | None = None
    note: _Note = ""

    @model_validator(mode="after")
    def _d141(self) -> CancellationIn:
        if self.cancelled and self.reason is None:
            raise ValueError("a cancellation needs its reason")
        if self.cancelled and self.reason == "another_reason" and not self.note:
            raise ValueError('"another reason" needs a note')
        if not self.cancelled and self.reason is not None:
            raise ValueError("reopening takes no reason")
        if not self.cancelled and not self.note:
            raise ValueError("reopening needs a note saying why")
        return self


class PreviewIn(BaseModel):
    """What the request editor is typing (D22): a Round 2 ask (the award is computed) or a Round 3 amount.
    Priced as the write would price it; never written or logged."""

    round: Literal[2, 3]
    amount: _Amount


class PreviewShareOut(BaseModel):
    """One payer's whole-dollar part of the request's decided total once the typed amount stands (§6.3)."""

    household_cm_id: int
    pct: float
    amount: float


class EditorPreviewOut(BaseModel):
    """The editor's line while typing (§4.6): the round's computed award (None: held, or nothing computable),
    the calculator's trace (the receipt sentence's source), the round's state once it stands (None: it doesn't
    move) and its display words, the recomputed payer shares (none for one payer), and whether it would wait for
    finance (D79): `pending_approval` is False when nothing would change; read the row's own state for a round
    already pending. `total_decided` is the request's total decided after the edit, defined as the grid row's
    (every round, a clawed-back one included): the figure the row will carry once the edit is saved."""

    award: float | None
    trace: list[TraceStep]
    stage_after: RoundStatusOut | None
    stage_after_label: str | None  # its words (ROUND_STATUS_LABELS), so the screen keeps no map of its own
    shares: list[PreviewShareOut]
    pending_approval: bool
    total_decided: float | None = None


class AcceptedIn(BaseModel):
    rows: list[RoundRef] = Field(min_length=1, max_length=900)
    accepted: bool


class ChangedRowOut(BaseModel):
    request_id: str
    round: int
    confirmed: float
    decided_now: float | None


class DecisionWriteOut(BaseModel):
    """What a write did. A write that changed nothing wrote nothing: operation_id is then ""."""

    year: int
    written: int
    unchanged: int
    operation_id: str
    total_locked: float | None = None
    pending_approval: bool = False
    # A write that went through but moves figures its author may not expect (a cost override on a request with a
    # posted round); the screen shows it beside the save.
    warning: str | None = None
    sections_not_locked: list[str] = Field(default_factory=list)


class LedgerTicksOut(BaseModel):
    """What the ledger's automatic Posted tick did for one season (D78). The Go ledger sync reads it.
    `skipped` says why nothing was considered (a season before ticks began, no approved rules)."""

    year: int
    ticked: int
    operation_id: str
    total_locked: float | None = None
    sections_not_locked: list[str] = Field(default_factory=list)
    skipped: str = ""
    # The match job (spec A v2): matches CampMinder posted first recorded on a request, and match-only requests made.
    matches_recorded: int = 0
    match_requests_created: int = 0
    # The matches the job planned but could not write (its one batch was refused): the next night plans them again.
    match_writes_failed: int = 0
    # G7-04 (c): unposted Accepted rounds the run unchecked because CampMinder no longer holds money for them.
    unaccepted: int = 0
    # Owner answer to Q1 (2026-12-16): requests whose posted award the run lowered to what CampMinder holds, because
    # the registrar lowered it there by the amount the over-cost to-do named.
    lowered: int = 0
