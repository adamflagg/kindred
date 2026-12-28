"""Today (clean spec §6.4; D24: one dense line per queue; D21: counts come from the same server query
as the lists). The casework lines count the queue memberships the Requests grid carries on each row
(financial_aid_queues), so "Open ›" shows exactly the rows counted. The grants lines read the grants
register's needs-attention groups; the finance lines read the same rows plus the rules draft and the
season's descriptions. Counts of work carry no basis word and no definition (D20).

To place (SP11): Money › To place's open lines, counted by To place's own code over the season Today priced.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Final, Protocol

from api.constants.collections import AID_REQUESTS
from api.schemas.financial_aid import UnclassifiedSource
from api.schemas.financial_aid_decisions import GridRowOut, QueueOut, RoundOut
from api.schemas.financial_aid_grants import (
    GrantRowOut,
    GrantsResponse,
)
from api.schemas.financial_aid_surfaces import (
    LastSeasonRefundsOut,
    SeasonClosingOut,
    TodayFlagsOut,
    TodayItemKind,
    TodayKey,
    TodayLineOut,
    TodayNextUpOut,
    TodayReasonOut,
    TodayResponse,
    TodayStagesOut,
    WeekFigureOut,
    WeekPointOut,
)
from api.services.aid_build_reads import build_scoped_reads
from api.services.aid_season_cache import AidSeasonCache
from api.services.aid_season_state import SeasonDoneRead, SeasonSetting, closes_on, closing_season, in_close_window
from api.services.camp_calendar import CAMP_TZ, SEASON_ROLLOVER_DAY, SEASON_ROLLOVER_MONTH
from api.services.financial_aid_award_type import FIRST_AWARD_TYPE_SEASON
from api.services.financial_aid_decisions_service import (
    FIRST_TICKED_SEASON,
    LOWERED_FOR_COST,
    TODO_LOWER_AWARD,
    TODO_REFUND_GRANT,
    DecisionsStore,
    FinancialAidDecisionsService,
    Names,
    PricingRules,
    RefundDue,
    Season,
    refund_by,
    refund_due_soon,
)
from api.services.financial_aid_form_intake import FormIntakeLook
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_grants_service import GrantsLoader, OneGrantsLoad
from api.services.financial_aid_household_page import HouseholdLabeler
from api.services.financial_aid_intake_service import never_true_labels
from api.services.financial_aid_intake_types import FLAG_AWAITING_RULES, FaRow
from api.services.financial_aid_ledger_service import NamedSource, money
from api.services.financial_aid_queues import (
    UNRECONCILED,
    UNTICKED_LABELS,
    close_row,
    offer_rounds,
    row_late_match_to_offer,
)
from api.services.financial_aid_raised_holds import RaisedHold, latest_posted_round
from api.services.financial_aid_reports_service import FIRST_RECEIVED_SEASON
from api.services.financial_aid_rules_service import (
    SECTIONS_NOT_APPROVED_ON_RULES_TAB,
    RulesNotFoundError,
    RulesVersion,
)
from api.services.financial_aid_to_place_service import NO_OPEN_LINES, OpenToPlace, ToPlaceCounts, open_to_place
from bunking.financial_aid.change_replay import LogRow
from bunking.financial_aid.decisions.holds import MANUAL_HOLD
from bunking.financial_aid.decisions.pricing import NO_APPROVED_RULES
from bunking.financial_aid.decisions.rounds import DecisionEvent, RoundState, decided_at
from bunking.financial_aid.received import edit_predecessors, received_dates
from bunking.financial_aid.rules.schema import AidRules
from bunking.logging_config import get_logger

logger = get_logger(__name__)

CASEWORK_LINES: Final[tuple[TodayKey, ...]] = (
    "needs_offer",
    "holds",
    "waiting_on_family",
    "not_reconciled",
    "to_reverse",
    "refund_grant",
    "session_not_settled",
    "form_intake",
    "duplicates",
    "cancel_reason",
    "to_place",
    "grants",
    "late_outside_grant",
    "lower_award",
    "late_match",
    "ohc_both",
)
FINANCE_LINES: Final[tuple[TodayKey, ...]] = (
    "pending_approval",
    "rules_sections",
    "sources",
    "intake",
    "equity_field_never_true",
)
DEVELOPMENT_LINES: Final[tuple[TodayKey, ...]] = ("needs_decision", "needs_group")
WAITING_TOO_LONG_DAYS: Final = 14  # §6.4: "how many over 14 days"
# Spec 2026-10-10 §5.2 (owner ruling 11, "fixed val"): a line past its threshold jumps to the top of Today. Code, not
# settings: a change is a small PR.
TODAY_OVERDUE_DAYS: Final[Mapping[TodayKey, int]] = {
    "needs_offer": 10,
    "waiting_on_family": WAITING_TOO_LONG_DAYS,
    "pending_approval": 3,
}
NEXT_UP_CAP: Final = 8  # enough households to fill a wide Next up cell; the client shows only whole chips (§5.5)


@dataclass(frozen=True)
class TodayInputs:
    year: int
    rows: Sequence[GridRowOut]
    grants: GrantsResponse
    register: Sequence[RegisterRow]  # the rows the season was priced with (OneGrantsLoad): each grant's recorded_at
    draft_sections: Sequence[str] | None  # the rules draft's sections not yet approved; None: no rules yet
    unclassified: Sequence[UnclassifiedSource]
    today: date
    never_true: Sequence[str] = ()  # weighted yes/no fields no applicant answered yes (finance only)
    never_true_labels: Mapping[str, str] = field(default_factory=dict)  # each such field's equity criterion label
    to_place: OpenToPlace | None = None  # casework: Money › To place's open lines; None: not read
    needs_group: Sequence[str] = ()  # finance: descriptions with a live line this season that need a group (D100)
    pending_since: Mapping[tuple[str, int], date] = field(
        default_factory=dict
    )  # finance: (request, round) -> the day its award was keyed for approval
    # Holds' clock (ruling V12, 2026-10-11): request -> the day staff placed its manual hold. A check the calculator
    # raises has no date of its own, so its household has no day count.
    hold_since: Mapping[str, date] = field(default_factory=dict)
    # Development's chips (audit D8): each description key -> the description as CampMinder writes it.
    descriptions: Mapping[str, str] = field(default_factory=dict)
    source_ids: Mapping[str, str] = field(default_factory=dict)  # each description key -> its aid_sources record id
    # Casework (PR 3): Requests › Form intake's Needs a look rows; None: not read.
    form_intake: FormIntakeLook | None = None
    # The season's rules `grants.offset_programs`; None: not read (every program counts). Only a late grant on one of
    # these can have lowered an award (the calculator's not_offset_program case).
    offset_programs: frozenset[str] | None = None
    # The season's aid application deadline; None: not set. Round 1's clock on Needs an offer starts no earlier.
    deadline: date | None = None
    # (request, round) -> the earlier day a posted round's price was locked at, where a person ticked it later
    # (priced_on): a grant known after that day is late, though the round's own Posted day is the tick's.
    priced_on: Mapping[tuple[str, int], date] = field(default_factory=dict)


def _families(rows: Iterable[GridRowOut]) -> int:
    return len({row.household_cm_id for row in rows})


def _reasons(pairs: Iterable[tuple[str, int]], labels: Mapping[str, str] | None = None) -> list[TodayReasonOut]:
    """(code, household) pairs, one per item, into reasons: largest first, then by code.
    `labels` names a code where it has a label (the never-true line, and Not reconciled's direction (b) reasons,
    D162); the rest stay None."""
    items: dict[str, int] = defaultdict(int)
    households: dict[str, set[int]] = defaultdict(set)
    for code, household in pairs:
        items[code] += 1
        households[code].add(household)
    return [
        TodayReasonOut(
            code=code,
            families=len(households[code]) if households[code] - {0} else None,
            items=n,
            label=(labels or {}).get(code),
        )
        for code, n in sorted(items.items(), key=lambda kv: (-kv[1], kv[0]))
    ]


def _line(
    key: TodayKey,
    rows: Sequence[GridRowOut],
    *,
    reasons: list[TodayReasonOut] | None = None,
    amount: float | None = None,
    oldest_days: int | None = None,
    over_14_days: int | None = None,
    largest_gap: float | None = None,
    listed: bool = False,
    overdue: bool = False,
    due_soon: bool = False,
    next_up: list[TodayNextUpOut] | None = None,
    walk_order: list[int] | None = None,
) -> TodayLineOut:
    """A line counting grid rows: families and requests. `listed` lines that are no Requests view name their
    request ids, so Open › shows exactly what was counted (D21; plan review I4)."""
    return TodayLineOut(
        key=key,
        families=_families(rows),
        items=len(rows),
        item_kind="requests",
        reasons=reasons or [],
        amount=amount,
        oldest_days=oldest_days,
        over_14_days=over_14_days,
        largest_gap=largest_gap,
        request_ids=[row.request_id for row in rows] if listed else [],
        overdue=overdue,
        due_soon=due_soon,
        overdue_after_days=TODAY_OVERDUE_DAYS.get(key),
        next_up=next_up or [],
        walk_order=walk_order or [],
    )


def _in(rows: Sequence[GridRowOut], queue: QueueOut) -> list[GridRowOut]:
    return [row for row in rows if row.queues and queue in row.queues]


Clock = Callable[[GridRowOut], tuple[date | None, RoundOut | None]]
"""A line's clock on one row: (when it started, the round that started it). The date is None when no round on the line
is dated (a C1 `cm_pending` round waiting on the family, a pending round with no keyed award); the round is still the
line's own when it has one."""


def _clocked(
    rounds: Iterable[RoundOut], when: Callable[[RoundOut], date | None]
) -> tuple[date | None, RoundOut | None]:
    """The round that sets a line's clock: its oldest dated round (ties by round), else its first undated one."""
    listed = list(rounds)
    dated = [(day, r) for r in listed if (day := when(r)) is not None]
    if dated:
        return min(dated, key=lambda pair: (pair[0], pair[1].round))
    return None, (listed[0] if listed else None)


def _waiting_clock(row: GridRowOut) -> tuple[date | None, RoundOut | None]:
    """Waiting on the family's clock: the oldest post among the rounds waiting (a C1 round waits too, undated)."""
    waiting = [r for r in row.rounds if (r.status == "posted" or r.cm_pending) and not r.accepted and not r.clawed_back]
    return _clocked(waiting, lambda r: r.posted_on if r.status == "posted" else None)


def _waiting_since(row: GridRowOut) -> date | None:
    return _waiting_clock(row)[0]


def waiting_overdue_on(row: GridRowOut) -> date | None:
    """The day Waiting on the family first counts `row` over WAITING_TOO_LONG_DAYS (`> 14`, so the 15th day after its
    clock's CampMinder post day). None when the row waits on no one (not in the queue: cancelled, on To reverse, every
    round accepted or clawed back) or its clock is undated. This week's overdue item reads the same day (final check
    S2), so the feed and the line never disagree."""
    if not row.queues or "waiting_on_family" not in row.queues:
        return None
    since = _waiting_since(row)
    return since + timedelta(days=WAITING_TOO_LONG_DAYS + 1) if since is not None else None


def with_round_one_asks(rows: Iterable[GridRowOut], season: Season, log: Sequence[LogRow]) -> list[GridRowOut]:
    """`rows` with each Round 1 dated by the day its request was received (received.received_dates, camp time). Only
    Rounds 2 and 3 are asked for by an event of their own: Round 1's ask is the request itself, so no round date says
    when. A request the log never saw created stays undated."""
    received = received_dates(season.requests.keys(), log, predecessors=edit_predecessors(season.requests.values()))

    def dated(row: GridRowOut) -> GridRowOut:
        at = received.get(row.request_id)
        if at is None:
            return row
        day = at.astimezone(CAMP_TZ).date()
        return row.model_copy(
            update={"rounds": [r.model_copy(update={"asked_on": day}) if r.round == 1 else r for r in row.rounds]}
        )

    return [dated(row) for row in rows]


def _asked_clock(deadline: date | None) -> Clock:
    """Needs an offer's clock: the oldest ask among the rounds the queue holds. Round 1's starts on the later of the
    season's aid deadline and the day the request was received (owner, 2026-12-23): Round 1 is offered after the
    deadline, so nothing waits on the camp before it. With no deadline set it starts the day the request came in."""

    def started(r: RoundOut) -> date | None:
        if r.round != 1 or r.asked_on is None or deadline is None:
            return r.asked_on
        return max(r.asked_on, deadline)

    return lambda row: _clocked(offer_rounds(row), started)


def _days_since(started: date | None, today: date) -> int | None:
    """Days on a line's clock; None when it has not started (undated, or Round 1's before the deadline)."""
    return (today - started).days if started is not None and started <= today else None


def _pending_clock(keyed: Mapping[tuple[str, int], date]) -> Clock:
    """Pending approval's clock: when the oldest of the row's pending rounds was keyed for approval."""

    def clock(row: GridRowOut) -> tuple[date | None, RoundOut | None]:
        pending = [r for r in row.rounds if r.status == "pending_approval"]
        return _clocked(pending, lambda r: keyed.get((row.request_id, r.round)))

    return clock


def _posted_clock(row: GridRowOut) -> tuple[date | None, RoundOut | None]:
    """Not reconciled's clock (ruling V12): the oldest post among its posted rounds. Money CampMinder holds with no
    Posted tick (D162) has no post, so such a row is undated."""
    posted = [r for r in row.rounds if r.status == "posted" and not r.clawed_back]
    return _clocked(posted, lambda r: r.posted_on)


def _cancelled_clock(row: GridRowOut) -> tuple[date | None, RoundOut | None]:
    """Cancelled: give a reason's clock (D164): the cancellation's own day, so the longest-unanswered comes first."""
    return (row.cancellation.on if row.cancellation is not None else None), _newest_round(row)


def hold_dates(season: Season, raised: Iterable[RaisedHold]) -> dict[str, date]:
    """Each request's hold clock (#3155): the earliest of the day staff placed its manual hold and the day each check
    hold it holds now was first raised (the raised-holds record). A request whose holds have no day yet (a check hold
    the record has not seen) is absent and so undated. A record of a code the request no longer holds is not read, and
    neither is one raised before the request's latest posted round (owner, 2026-12-17): the same check firing on a
    later round is a new hold, undated until the recorder writes its own row."""
    firing = {
        request_id: {i.code for i in priced.holds if i.code != MANUAL_HOLD}
        for request_id, priced in season.priced.items()
    }
    days: dict[str, list[date]] = defaultdict(list)
    for state_id, state in season.holds.items():
        if state.manual is not None:
            days[state_id].append(state.manual.placed_at.astimezone(CAMP_TZ).date())
    for hold in raised:
        if hold.code in firing.get(hold.request_id, ()) and hold.after_round == latest_posted_round(
            season.rounds.get(hold.request_id)
        ):
            days[hold.request_id].append(hold.day)
    return {request_id: min(found) for request_id, found in days.items()}


def _hold_clock(since: Mapping[str, date]) -> Clock:
    """Holds' clock (ruling V12): the day the row's holds were first placed or raised (hold_dates); a hold with no day
    yet is undated."""

    def clock(row: GridRowOut) -> tuple[date | None, RoundOut | None]:
        held = [r for r in row.rounds if r.status == "held"]
        return since.get(row.request_id), (held[-1] if held else None)

    return clock


def _first_ask(row: GridRowOut) -> date:
    """A line with no clock orders its households by the request's first ask (date.max when none is dated)."""
    return min((r.asked_on for r in row.rounds if r.asked_on is not None), default=date.max)


def _newest_round(row: GridRowOut) -> RoundOut | None:
    return max(row.rounds, key=lambda r: r.round) if row.rounds else None


def _grid_name(camper_name: str, household: str) -> str:
    """Owner ruling 18: a household is named as the Requests grid names it: the camper's full name for a camper
    request, the household's own label only for a household-level (Family Camp) request, which has no camper."""
    return camper_name or household


def _oldest_first(
    rows: Sequence[GridRowOut], clock: Clock | None
) -> list[tuple[date | None, RoundOut | None, GridRowOut]]:
    """Each household once, at its oldest request, oldest first: (its clock's start, the round to name, the request).
    On a clocked line the dated households come first, by their clock, and the undated after them; the same day is by
    first ask, then household id. The round is the one that set the clock. With no clock the order is the first ask and
    the round is the newest."""
    best: dict[int, tuple[tuple[bool, date, date], date | None, RoundOut | None, GridRowOut]] = {}
    for row in rows:
        when, rnd = clock(row) if clock is not None else (None, None)
        order = (when is None, when or date.max, _first_ask(row))
        held = best.get(row.household_cm_id)
        if held is None or order < held[0]:
            best[row.household_cm_id] = (order, when, rnd or _newest_round(row), row)
    ordered = sorted(best.values(), key=lambda entry: (entry[0], entry[3].household_cm_id))
    return [(when, rnd, row) for _, when, rnd, row in ordered]


def _walk_order(rows: Sequence[GridRowOut], clock: Clock) -> list[int]:
    """Every household on a walkable line, in Next up's order: what Start Queue Walk steps through."""
    return [row.household_cm_id for _, _, row in _oldest_first(rows, clock)]


def _next_up(rows: Sequence[GridRowOut], today: date, clock: Clock | None) -> list[TodayNextUpOut]:
    """The line's first NEXT_UP_CAP households, `_oldest_first`. `days` is None where the clock has not started."""
    out: list[TodayNextUpOut] = []
    for when, rnd, row in _oldest_first(rows, clock)[:NEXT_UP_CAP]:
        out.append(
            TodayNextUpOut(
                household_cm_id=row.household_cm_id,
                label=_grid_name(row.camper_name, row.household_label or row.family_name),
                tiebreak="" if row.camper_name else row.household_label_tiebreak,
                days=_days_since(when, today),
                camper_name=row.camper_name,
                session_name=row.session_name,
                session_type=row.session_type,
                round=rnd.round if rnd is not None else None,
                ask=rnd.ask if rnd is not None else None,
            )
        )
    return out


def _overdue(key: TodayKey, oldest_days: int | None) -> bool:
    limit = TODAY_OVERDUE_DAYS.get(key)
    return limit is not None and oldest_days is not None and oldest_days > limit


def _unreconciled(row: GridRowOut) -> set[str]:
    """Why a row is Not reconciled: (a) the request's state, or, when it is confirmed, its shares' (D59); and (b) why
    CampMinder's money for a round has no Posted tick (D162)."""
    unticked: set[str] = {u.code for u in row.unticked or []}
    c = row.confirmation
    if c is None:
        return unticked
    if c.status in UNRECONCILED:
        return {c.status} | unticked
    return {s.status for s in c.shares if s.status in UNRECONCILED} | unticked


DISAGREEING: Final = frozenset({"short", "over", "not_in_campminder"})


def _disagreements(row: GridRowOut) -> list[float]:
    """The dollar size of each disagreement on the row: the request's, else its shares'. Short, over and
    not_in_campminder (a lock CampMinder holds $0 against: its gap is the locked amount) count; awaiting_sync
    is not a disagreement (owner ruling 2026-10-01)."""
    c = row.confirmation
    if c is None:
        return []
    if c.status in DISAGREEING:
        return [abs(c.gap)]
    return [
        money(abs(Decimal(str(s.in_campminder)) - Decimal(str(s.expected))))
        for s in c.shares
        if s.status in DISAGREEING
    ]


def priced_on(rounds: Mapping[str, Mapping[int, RoundState]]) -> dict[tuple[str, int], date]:
    """The posted rounds locked at an earlier day's price (rounds.decided_at), and that day."""
    return {
        (request_id, n): priced_at.astimezone(CAMP_TZ).date()
        for request_id, states in rounds.items()
        for n, state in states.items()
        if (priced_at := decided_at(state)) is not None and priced_at != state.locked_at
    }


def _late_outside_grant(inputs: TodayInputs) -> list[GridRowOut]:
    """Main spec §10.3: a counted outside grant that became known (D116: the register row's recorded_at, a
    commitment's entry or the line's post, whichever came first) after a round of its request was posted, so the
    posted award was set without it (D43: never lowered; talk to the family). A grant with no date is skipped.

    Who pays (who-pays spec §6, §7): every outside grant lowers the award unless its fund pays last, so the check
    covers every outside grant that doesn't pay last (it once covered full-coverage funders only), on a request whose
    program the season's rules offset (grants.offset_programs): a late grant elsewhere lowers nothing. A fund that pays
    last (D143) pays after the award by design and is never late. The row's side and pays-last are its fund's terms
    this season (the register reads them by the rule).

    Owner ruling 2026-12-16: a late grant that takes the posted award past the cost does lower it, by the extra. Such a
    request carries the lower_award to-do and sits on Over the cost instead, so no request is on both lines."""
    by_id = {row.request_id: row for row in inputs.rows}
    late: dict[str, GridRowOut] = {}
    for grant in inputs.register:
        if (
            not grant.counts
            or grant.is_reversed
            or grant.side != "outside"
            or grant.pays_after_camp_aid
            or grant.recorded_at is None
        ):
            continue
        known = grant.recorded_at.astimezone(CAMP_TZ).date()
        for share in grant.requests:
            row = by_id.get(share.request_id)
            if row is not None and inputs.offset_programs is not None and row.program_key not in inputs.offset_programs:
                continue  # the calculator's not_offset_program: this program's award is never lowered by a grant
            if row is not None and any(t.code == TODO_LOWER_AWARD for t in row.todos or []):
                continue  # past the cost, so the award does come down: Over the cost lists it instead (one line each)
            if row is not None and any(n.code == LOWERED_FOR_COST for n in row.notes or []):
                continue  # already lowered for the cost in CampMinder: settled, nothing to talk to the family about
            if row is not None and any(
                r.status == "posted"
                and not r.clawed_back
                and (day := inputs.priced_on.get((row.request_id, r.round), r.posted_on)) is not None
                and day < known
                for r in row.rounds
            ):
                late[row.request_id] = row
    return [late[rid] for rid in sorted(late)]


def _lower_award_line(rows: Sequence[GridRowOut], today: date) -> TodayLineOut:
    """Owner ruling 2026-12-16: the requests whose posted award a later grant took past the cost, each to be lowered by
    just the extra in CampMinder (the row's `lower_award` to-do, which names it). Listed, since it is no Requests view;
    Next up names the households, whose request card says how much; `amount` is the line's total to lower. A row
    clears once the sync reads the lowered award."""
    todos = {row.request_id: todo for row in rows for todo in row.todos or [] if todo.code == TODO_LOWER_AWARD}
    listed = [row for row in rows if row.request_id in todos]
    total = sum((Decimal(str(t.amount)) for t in todos.values() if t.amount is not None), Decimal(0))
    return _line("lower_award", listed, amount=money(total), listed=True, next_up=_next_up(listed, today, None))


def _refund_grant_line(rows: Sequence[GridRowOut], year: int, today: date) -> TodayLineOut:
    """Owner ruling 2026-12-21: the requests whose camper cancelled while a full-cost partner's grant is still on them,
    each to be refunded to the partner by Oct 30 of the season (the row's `refund_grant` to-do, which names it).
    Listed, since it is no Requests view; `amount` is the line's total to refund. Due soon from Oct 1, overdue once
    the deadline has passed. A row clears once the sync reads the partner's line reversed or offset."""
    todos = {row.request_id: todo for row in rows for todo in row.todos or [] if todo.code == TODO_REFUND_GRANT}
    listed = [row for row in rows if row.request_id in todos]
    total = sum((Decimal(str(t.amount)) for t in todos.values() if t.amount is not None), Decimal(0))
    return _line(
        "refund_grant",
        listed,
        amount=money(total),
        listed=True,
        overdue=bool(listed) and today > refund_by(year),
        due_soon=bool(listed) and refund_due_soon(year, today),
        next_up=_next_up(listed, today, None),
    )


def _to_place_line(found: OpenToPlace | None) -> TodayLineOut:
    """§6.4's To place: Money › To place's open lines, exactly its open_count and open_total, and the households
    CampMinder posted them to. Lines left at family level or awaiting a reclassification are not counted (SP11).
    Before the first ticked season the line is empty and says why (`skipped`, SP11 Decision 12)."""
    found = found or NO_OPEN_LINES
    return TodayLineOut(
        key="to_place",
        families=found.households,
        items=found.lines,
        item_kind="lines",
        amount=money(found.total),
        skipped=found.skipped,
    )


def _form_intake_line(look: FormIntakeLook | None) -> TodayLineOut:
    """Spec 71 §2.4: "Form intake · N need a look", counted by Form intake's own rows (one per camper, or per household
    for a Family Camp request), with its look reasons and the first households in the page's own order. The client
    shows a line only while it is non-zero."""
    rows = look.rows if look is not None else ()
    households: dict[int, TodayNextUpOut] = {}
    for row in rows:
        if row.household_cm_id > 0 and row.household_cm_id not in households and len(households) < NEXT_UP_CAP:
            households[row.household_cm_id] = TodayNextUpOut(
                household_cm_id=row.household_cm_id,
                label=row.camper_name or row.household_label,
                tiebreak="" if row.camper_name else row.household_tiebreak,
                camper_name=row.camper_name,
            )
    # The adult aid Google Form (PR 2): each response to link is one more item, and a refused pull one more (no
    # household: the reasons count them with no families).
    to_link = look.to_link if look is not None else 0
    refused = look is not None and look.pull_refused
    extra = [("form_response_to_link", 0)] * to_link + ([("form_pull_refused", 0)] if refused else [])
    return TodayLineOut(
        key="form_intake",
        families=len({row.household_cm_id for row in rows}),
        items=len(rows) + len(extra),
        item_kind="campers",
        reasons=_reasons([*((reason, row.household_cm_id) for row in rows for reason in row.look_reasons), *extra]),
        next_up=list(households.values()),
    )


def _casework(inputs: TodayInputs) -> list[TodayLineOut]:
    rows = inputs.rows
    needs_offer = _in(rows, "needs_offer")
    holds = _in(rows, "holds")
    waiting = _in(rows, "waiting_on_family")
    since = [d for d in (_waiting_since(row) for row in waiting) if d is not None]
    asked_clock = _asked_clock(inputs.deadline)
    asked = [d for d in (asked_clock(row)[0] for row in needs_offer) if d is not None]
    offer_oldest = _days_since(min(asked), inputs.today) if asked else None
    waiting_oldest = (inputs.today - min(since)).days if since else None
    unreconciled = _in(rows, "not_reconciled")
    asks_reason = _in(rows, "cancel_reason")
    gaps = [gap for row in unreconciled for gap in _disagreements(row)]
    needs_camper = inputs.grants.needs_camper
    waiting_grants = inputs.grants.waiting
    grant_households = {n.grant.household_cm_id for n in needs_camper} | {
        w.grant.household_cm_id for w in waiting_grants
    }
    lines = {
        "needs_offer": _line(
            "needs_offer",
            needs_offer,
            reasons=_reasons(
                [(f"r{r.round}", row.household_cm_id) for row in needs_offer for r in offer_rounds(row)]
                + [
                    ("late_match", row.household_cm_id)
                    for row in needs_offer
                    if row_late_match_to_offer(row) is not None
                ]
            ),
            oldest_days=offer_oldest,
            overdue=_overdue("needs_offer", offer_oldest),
            next_up=_next_up(needs_offer, inputs.today, asked_clock),
            walk_order=_walk_order(needs_offer, asked_clock),
        ),
        "holds": _line(
            "holds",
            holds,
            reasons=_reasons((h.code, row.household_cm_id) for row in holds for h in row.holds),
            next_up=_next_up(holds, inputs.today, _hold_clock(inputs.hold_since)),
        ),
        "waiting_on_family": _line(
            "waiting_on_family",
            waiting,
            oldest_days=waiting_oldest,
            over_14_days=sum(
                1 for row in waiting if (day := waiting_overdue_on(row)) is not None and day <= inputs.today
            ),
            overdue=_overdue("waiting_on_family", waiting_oldest),
            next_up=_next_up(waiting, inputs.today, _waiting_clock),
            walk_order=_walk_order(waiting, _waiting_clock),
        ),
        "not_reconciled": _line(
            "not_reconciled",
            unreconciled,
            reasons=_reasons(
                ((code, row.household_cm_id) for row in unreconciled for code in _unreconciled(row)),
                {str(code): label for code, label in UNTICKED_LABELS.items()},
            ),
            # D150, unchanged by D162: the largest disagreement between a Posted figure and CampMinder. Direction (b)'s
            # money has no Posted figure to disagree with, so it adds no gap.
            largest_gap=max(gaps) if gaps else None,
            next_up=_next_up(unreconciled, inputs.today, _posted_clock),
        ),
        "to_reverse": _line("to_reverse", _in(rows, "to_reverse")),
        "refund_grant": _refund_grant_line(rows, inputs.year, inputs.today),
        "session_not_settled": _line("session_not_settled", _in(rows, "session_not_settled")),
        "form_intake": _form_intake_line(inputs.form_intake),
        "duplicates": _line("duplicates", _in(rows, "duplicates")),
        # D164 (owner 2026-10-14): a CampMinder withdrawal stays an open to-do until someone gives its reason.
        "cancel_reason": _line(
            "cancel_reason",
            asks_reason,
            next_up=_next_up(asks_reason, inputs.today, _cancelled_clock),
        ),
        "grants": TodayLineOut(
            key="grants",
            families=len(grant_households),
            items=len(needs_camper) + len(waiting_grants),
            item_kind="grants",
            reasons=_reasons(
                [("needs_camper", n.grant.household_cm_id) for n in needs_camper]
                + [(w.reason, w.grant.household_cm_id) for w in waiting_grants]
            ),
            next_up=_grant_next_up(inputs),
        ),
        "late_outside_grant": _line("late_outside_grant", _late_outside_grant(inputs), listed=True),
        "lower_award": _lower_award_line(rows, inputs.today),
        "late_match": _line(
            "late_match", [row for row in rows if row_late_match_to_offer(row) is not None], listed=True
        ),
        # N12: an outside One Happy Camper grant and the camp's match on one request; the match is priced and the grant's
        # offset is left out, so staff reverse one of the two.
        "ohc_both": _line("ohc_both", [row for row in rows if row.ohc_both], listed=True),
        "to_place": _to_place_line(inputs.to_place),
    }
    return [lines[key] for key in CASEWORK_LINES]


def _grant_next_up(inputs: TodayInputs) -> list[TodayNextUpOut]:
    """Grants needing attention's households (audit R12, spec §9.2): each once, at its oldest grant, oldest first. A
    grant that needs a camper is aged from the day it was recorded; a waiting commitment by its own days waiting."""
    best: dict[int, tuple[int, GrantRowOut]] = {}

    def seen(grant: GrantRowOut, days: int | None) -> None:
        if grant.household_cm_id <= 0:
            return
        age = days if days is not None else -1
        held = best.get(grant.household_cm_id)
        if held is None or age > held[0]:
            best[grant.household_cm_id] = (age, grant)

    for needs in inputs.grants.needs_camper:
        recorded = _iso_day(needs.grant.recorded_on)
        seen(needs.grant, (inputs.today - recorded).days if recorded is not None else None)
    for waiting in inputs.grants.waiting:
        seen(waiting.grant, waiting.days_waiting)
    ordered = sorted(best.items(), key=lambda kv: (-kv[1][0], kv[0]))[:NEXT_UP_CAP]
    return [
        TodayNextUpOut(
            household_cm_id=household,
            label=_grid_name(grant.camper_name, grant.family_name),
            days=age if age >= 0 else None,
            camper_name=grant.camper_name,
            session_name=grant.session_name,
            session_type=grant.session_type,
        )
        for household, (age, grant) in ordered
    ]


def _iso_day(text: str) -> date | None:
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _needs_decision(inputs: TodayInputs) -> dict[str, tuple[str, str]]:
    """The descriptions nobody has decided who pays (who-pays spec §6: "unclassified" becomes "needs a decision"), by
    key: (the description as CampMinder writes it, where it opens on Money › Funders). Grants › Needs attention's
    "unmapped" group and the ledger's unclassified read both list them; a description in both is one item."""
    out = {
        # a description aid_sources has no record of yet (source_id "") has no row to open: the decide view instead
        u.description_key: (u.description or u.description_key, f"row:{u.source_id}" if u.source_id else "show:decide")
        for u in inputs.grants.unmapped
    }
    for u in inputs.unclassified:
        out.setdefault(u.source_key, (u.description or u.source_key, "show:decide"))
    return out


def _sources_line(inputs: TodayInputs) -> TodayLineOut:
    """§6.4, §8.1: the descriptions finance must act on: those that need a decision on who pays, and outside sources
    that need a reporting group (D100). Items count each description once; a description with two reasons is under
    each (TodayLineOut: reasons need not sum to items)."""
    undecided = _needs_decision(inputs)
    return TodayLineOut(
        key="sources",
        families=None,
        items=len({*undecided, *inputs.needs_group}),
        item_kind="descriptions",
        reasons=_reasons([("needs_decision", 0) for _ in undecided] + [("needs_group", 0) for _ in inputs.needs_group]),
    )


def _finance(inputs: TodayInputs) -> list[TodayLineOut]:
    rows = inputs.rows
    pending = _in(rows, "pending_approval")
    pending_amount = sum(
        (Decimal(str(r.pending_approval)) for row in pending for r in row.rounds if r.pending_approval is not None),
        Decimal(0),
    )
    pending_clock = _pending_clock(inputs.pending_since)
    keyed = [d for d in (pending_clock(row)[0] for row in pending) if d is not None]
    pending_oldest = (inputs.today - min(keyed)).days if keyed else None
    intake_codes = (FLAG_AWAITING_RULES, NO_APPROVED_RULES)
    intake = [row for row in rows if any(h.code in intake_codes for h in row.holds)]
    sections = sorted(inputs.draft_sections or [])
    lines = {
        "pending_approval": _line(
            "pending_approval",
            pending,
            amount=money(pending_amount),
            oldest_days=pending_oldest,
            overdue=_overdue("pending_approval", pending_oldest),
            next_up=_next_up(pending, inputs.today, pending_clock),
            walk_order=_walk_order(pending, pending_clock),
        ),
        "rules_sections": TodayLineOut(
            key="rules_sections",
            families=None,
            items=len(sections),
            item_kind="sections",
            reasons=_reasons((name, 0) for name in sections),
        ),
        "sources": _sources_line(inputs),
        "intake": _line(
            "intake",
            intake,
            reasons=_reasons(
                (h.code, row.household_cm_id) for row in intake for h in row.holds if h.code in intake_codes
            ),
            listed=True,
        ),
        "equity_field_never_true": TodayLineOut(
            key="equity_field_never_true",
            families=None,
            items=len(inputs.never_true),
            item_kind="fields",
            reasons=_reasons(((f, 0) for f in inputs.never_true), inputs.never_true_labels),
        ),
    }
    return [lines[key] for key in FINANCE_LINES]


def _named(key: TodayKey, named: Iterable[tuple[str, str]], kind: TodayItemKind) -> TodayLineOut:
    """`named`: (name, where it opens in Money › Funders: "funder:<key>" or "row:<source id>"), each name once."""
    listed = sorted(dict(named).items(), key=lambda pair: pair[0].casefold())
    return TodayLineOut(
        key=key,
        families=None,
        items=len(listed),
        item_kind=kind,
        names=[name for name, _ in listed],
        links=[link for _, link in listed],
    )


def _development(inputs: TodayInputs) -> list[TodayLineOut]:
    """Spec 2026-10-10 §5.1/§7.3: funder upkeep, descriptions as CampMinder writes them (audit D8). Who-pays spec §6
    (PR 3): the lines nobody has decided who pays, and the outside funds' lines with no reporting group. Funders
    keep their contacts and eligibility outside the who-pays model (spec §5), so no line names a funder missing
    either."""
    lines = {
        "needs_decision": _named("needs_decision", _needs_decision(inputs).values(), "descriptions"),
        "needs_group": _named(
            "needs_group",
            (
                (inputs.descriptions.get(key, key), f"row:{inputs.source_ids[key]}" if key in inputs.source_ids else "")
                for key in inputs.needs_group
            ),
            "descriptions",
        ),
    }
    return [lines[key] for key in DEVELOPMENT_LINES]


def pending_since(events: Iterable[DecisionEvent]) -> dict[tuple[str, int], date]:
    """(request, round) -> the camp-time day of the latest award keyed for approval (D79's needs_approval)."""
    out: dict[tuple[str, int], datetime] = {}
    for e in events:
        if e.kind == "award" and e.needs_approval:
            key = (e.request_id, e.round)
            if key not in out or e.created > out[key]:
                out[key] = e.created
    return {key: when.astimezone(CAMP_TZ).date() for key, when in out.items()}


# The Requests stage strip's stages, in the strip's order (frontend requests/strip.ts: PIPELINE_STAGES, then
# EXCEPTION_BADGES; tests/fixtures/camperships_frontend_mirrors.json pins the two together).
STRIP_STAGES: Final[tuple[QueueOut, ...]] = (
    "pending_approval",
    "needs_offer",
    "not_reconciled",
    "waiting_on_family",
    "holds",
    "duplicates",
    "session_not_settled",
    "to_reverse",
    "cancel_reason",
)
# Ruling 17: the bar is five stages. Needs an offer, Pending approval and Waiting on the family are strip stages whose
# queues the segments mirror for requests moving through the normal stages; On hold reads the Stage column (latest round
# held), so the strip's Holds list can show more (it also lists holds raised after an offer). The other strip stages are
# flags that sit on top of any stage: chips with the strip's own count.
BAR_STAGES: Final[tuple[QueueOut, ...]] = ("needs_offer", "pending_approval", "waiting_on_family")
FLAG_STAGES: Final[tuple[QueueOut, ...]] = tuple(q for q in STRIP_STAGES if q not in (*BAR_STAGES, "holds"))
BAR_SEGMENTS: Final[tuple[str, ...]] = ("needs_offer", "pending_approval", "waiting_on_family", "on_hold", "accepted")
# Each live Stage code (row_stage) on its one segment. not_decided is a Round 3 ask with no amount keyed yet (Needs an
# offer); refused is finance refusing the Round 3 appeal, and the family keeps the grant it already accepted (Accepted).
_SEGMENT_OF_STAGE: Final[Mapping[str, str]] = {
    "needs_offer": "needs_offer",
    "not_decided": "needs_offer",
    "pending_approval": "pending_approval",
    "posted": "waiting_on_family",
    "held": "on_hold",
    "accepted": "accepted",
    "refused": "accepted",
}
_OFFERED: Final = frozenset({"pending_approval", "waiting_on_family", "accepted"})


def week_start(day: date) -> date:
    """Monday of the camp week `day` falls in (This week and the hero's "+n")."""
    return date.fromordinal(day.toordinal() - day.weekday())


def _stages(inputs: TodayInputs) -> TodayStagesOut:
    """The bar: each live request once, by its own Stage. The chips: each flag's queue membership, every row the strip
    counts for it (D21). A match-only request is on the chips alone: nobody offered the family anything, so it is in no
    list a segment opens (row_queues), and no request anyone closed in a done season."""
    segments: dict[str, int] = dict.fromkeys(BAR_SEGMENTS, 0)
    flags: dict[str, int] = dict.fromkeys(FLAG_STAGES, 0)
    households: set[int] = set()
    closed = 0
    for row in inputs.rows:
        for flag in FLAG_STAGES:
            flags[flag] += bool(row.queues and flag in row.queues)
        if row.match_only:
            continue
        if row.closed:
            # A done season (CSD-4): nothing is live. A request that keeps a finished word in the grid (Posted, Accepted,
            # Refused by finance) is still counted here, so it does not vanish from the bar; Cancelled stays out.
            closed += row.stage is not None and row.stage.code != "cancelled"
            continue
        segment = _SEGMENT_OF_STAGE.get(row.stage.code) if row.stage is not None else None
        if segment is None:  # cancelled, or no round yet: not live
            continue
        segments[segment] += 1
        households.add(row.household_cm_id)
    return TodayStagesOut(
        needs_offer=segments["needs_offer"],
        pending_approval=segments["pending_approval"],
        waiting_on_family=segments["waiting_on_family"],
        on_hold=segments["on_hold"],
        accepted=segments["accepted"],
        flags=TodayFlagsOut(
            not_reconciled=flags["not_reconciled"],
            duplicates=flags["duplicates"],
            session_not_settled=flags["session_not_settled"],
            to_reverse=flags["to_reverse"],
            cancel_reason=flags["cancel_reason"],
        ),
        families=len(households),
        live=sum(segments.values()),
        offered=sum(segments[s] for s in _OFFERED),
        closed=closed,
    )


def _posted_parts(rows: Iterable[GridRowOut]) -> Iterable[tuple[date | None, Decimal]]:
    """Each posted round's money as budget.py's `_tally_round` counts it in Posted, with its `posted_on`: nothing when
    clawed back (D54), and otherwise only its inside part, the round's amount less the money below the line
    (`outside_budget`, the grid's tag of counted_part's second half). A round not posted may hold a converted match
    lock (`match_posted`, N10): the budget counts it as Posted whatever the round waits on, so it is here too, on the
    day CampMinder posted the match. It is wholly the camp's, or wholly below the line on a type that doesn't count."""
    for row in rows:
        for r in row.rounds:
            if r.status == "posted" and not r.clawed_back:
                yield r.posted_on, Decimal(str(r.posted or 0)) - Decimal(str(r.outside_budget or 0))
            elif r.match_posted > 0 and r.counts_toward_budget:
                yield r.match_posted_on, Decimal(str(r.match_posted))


POSTS_UNDATED_TITLE: Final = (
    "This season's posts have no post dates, so what was posted in CampMinder can't be counted by week."
)


def posts_undated(inputs: TodayInputs) -> bool:
    """Owner ruling 20: the season has posted rounds (as the budget counts them) and not one carries a post date, as
    the 2026 reproduced load writes them. With some dated, an undated post still counts in the current week.
    A season before FIRST_TICKED_SEASON is always undated: its loader writes no post dates, so a hand tick carrying one
    must not flip the season to dated and count the whole loaded Posted in the current week."""
    days = [posted_on for posted_on, _ in _posted_parts(inputs.rows)]
    if inputs.year < FIRST_TICKED_SEASON:
        return bool(days)
    return bool(days) and all(day is None for day in days)


def _posted_by_week(inputs: TodayInputs) -> list[WeekPointOut]:
    """Committed by week: the budget's Posted (`_posted_parts`), week by week, dated by `posted_on`, accumulated, with
    empty weeks filled, from the first week with a post through the current one. A post with no `posted_on` counts in
    the current week, so the last point is always the budget's Posted. A season with no dated post has no series
    (ruling 20)."""
    if posts_undated(inputs):
        return []
    current = week_start(inputs.today)
    per_week: dict[date, Decimal] = defaultdict(Decimal)
    for posted_on, part in _posted_parts(inputs.rows):
        per_week[week_start(posted_on) if posted_on is not None else current] += part
    if not per_week:
        return []
    points: list[WeekPointOut] = []
    running = Decimal(0)
    cursor, last = min(per_week), max(max(per_week), current)
    while cursor <= last:
        running += per_week.get(cursor, Decimal(0))
        points.append(WeekPointOut(week_of=cursor, posted=float(running)))
        cursor += timedelta(days=7)
    return points


def _posted_this_week(inputs: TodayInputs) -> WeekFigureOut:
    """This week's "Posted in CM" (spec §7.2): the budget's Posted (`_posted_parts`) by `posted_on`, Monday through
    today against the same weekdays of last week, as the week read's windows run. An undated post counts this week, as
    `_posted_by_week` counts it in the current week, so the two never disagree. A season with no dated post has no
    figure (ruling 20): blank, its title saying why."""
    if posts_undated(inputs):
        return WeekFigureOut(
            key="posted_cm",
            label="Posted in CM",
            value=0,
            previous=0,
            unit="dollars",
            title=POSTS_UNDATED_TITLE,
            blank=True,
        )
    this_start = week_start(inputs.today)
    last_start = this_start - timedelta(days=7)
    last_end = last_start + (inputs.today - this_start)
    now = before = Decimal(0)
    for posted_on, part in _posted_parts(inputs.rows):
        if posted_on is None or this_start <= posted_on <= inputs.today:
            now += part
        elif last_start <= posted_on <= last_end:
            before += part
    return WeekFigureOut(
        key="posted_cm", label="Posted in CM", value=float(now), previous=float(before), unit="dollars"
    )


def _closed_inputs(inputs: TodayInputs) -> TodayInputs:
    """CLOSED-SEASONS-DONE (owner ruling NG-01): a done season's Today has nothing waiting. Its rows are already closed
    (close_row: no queue, no hold, Stage Closed); the lines that read something else are emptied too: Form intake, To
    place, grants needing attention, late outside grants, finance's rules sections, sources and never-true fields, and
    development's funder upkeep. Display only: the money figures (Committed by week, Posted in CM) read the same rows,
    whose money is untouched."""
    grants = inputs.grants.model_copy(update={"needs_camper": [], "waiting": [], "unmapped": []})
    return replace(
        inputs,
        grants=grants,
        register=(),
        draft_sections=None,
        unclassified=(),
        never_true=(),
        never_true_labels={},
        to_place=None,
        needs_group=(),
        form_intake=None,
    )


def season_closing(year: int, rows: Iterable[GridRowOut]) -> SeasonClosingOut | None:
    """Decide walk #50 (PA-3319-4; owner 12-08): the closing season's money rows still to reconcile, its requests in
    To reverse or Not reconciled, each once. None when there are none: the line says nothing then."""
    not_reconciled = to_reverse = either = 0
    for row in rows:
        queues = set(row.queues or ())
        not_reconciled += "not_reconciled" in queues
        to_reverse += "to_reverse" in queues
        either += bool(queues & {"not_reconciled", "to_reverse"})
    if either == 0:
        return None
    return SeasonClosingOut(
        year=year, closes_on=closes_on(year), rows=either, not_reconciled=not_reconciled, to_reverse=to_reverse
    )


def last_season_refunds(year: int, due: Mapping[str, RefundDue], today: date) -> LastSeasonRefundsOut | None:
    """What `year` still owes full-cost partners, for the next season's Today; None when it owes nothing."""
    if not due:
        return None
    return LastSeasonRefundsOut(
        year=year,
        refund_by=refund_by(year),
        requests=len(due),
        amount=money(sum((d.amount for d in due.values()), Decimal(0))),
        overdue=today > refund_by(year),
    )


def build_today(
    inputs: TodayInputs, *, casework: bool, finance: bool, development: bool = False, view: bool = False
) -> TodayResponse:
    """`view`: the caller holds financial_aid.view, so a view-only page still draws the registrar hero (spec §2, §9.3).
    A development-only caller gets no stages."""
    return TodayResponse(
        year=inputs.year,
        casework=_casework(inputs) if casework else None,
        finance=_finance(inputs) if finance else None,
        stages=_stages(inputs) if casework or finance or view else None,
        development=_development(inputs) if development else None,
        posted_by_week=_posted_by_week(inputs) if finance else None,
        posted_this_week=_posted_this_week(inputs) if finance else None,
        posts_undated=posts_undated(inputs) if finance else None,
    )


class RulesDrafts(Protocol):
    async def load(self, year: int, version: int | None = None) -> RulesVersion: ...


class LedgerReads(Protocol):
    async def unclassified_sources(self, year: int) -> list[UnclassifiedSource]: ...
    async def needs_group_descriptions(self, year: int) -> dict[str, NamedSource]: ...


async def _draft_sections(rules: RulesDrafts, year: int) -> list[str] | None:
    """The rules draft's sections awaiting approval (D39): the latest version's sections still in draft."""
    try:
        latest = await rules.load(year)
    except RulesNotFoundError:
        return None
    return [
        name
        for name, status in latest.section_status.items()
        if status.state == "draft" and name not in SECTIONS_NOT_APPROVED_ON_RULES_TAB
    ]


class IntakeWarningReads(Protocol):
    async def fetch_fa_rows(self, year: int) -> list[FaRow]: ...
    async def load_equity_rules(self, year: int) -> AidRules | None: ...


async def _never_true(intake: IntakeWarningReads, year: int) -> dict[str, str]:
    rows, rules = await asyncio.gather(intake.fetch_fa_rows(year), intake.load_equity_rules(year))
    return never_true_labels(rules, rows)


async def _no_fields() -> dict[str, str]:
    return {}


class TodayService:
    """Today's one aggregate read (D21): the live season priced once, with the grants register it was
    priced with (OneGrantsLoad; unless the season comes from the shared cache, which every register change clears),
    and only for finance the rules draft and the season's descriptions."""

    def __init__(
        self,
        *,
        store: DecisionsStore,
        pricing: PricingRules,
        rules: RulesDrafts,
        grants: GrantsLoader,
        ledger: LedgerReads,
        intake: IntakeWarningReads | None = None,
        to_place: ToPlaceCounts | None = None,
        form_intake: Callable[[int], Awaitable[FormIntakeLook]] | None = None,
        labels: HouseholdLabeler | None = None,
        clock: Callable[[], datetime] | None = None,
        season_cache: AidSeasonCache | None = None,
        season_done: SeasonDoneRead | None = None,
        season_setting: Callable[[], Awaitable[SeasonSetting]] | None = None,
    ) -> None:
        """`labels`: the household page's label helper (household_labels), naming every next-up household as the grid
        names a household-level row. None: the family name. `season_cache`: the live-season cache staff reads share
        (layer 2). `season_done` (CLOSED-SEASONS-DONE): a done season's Today has nothing waiting (`_closed_inputs`).
        `season_setting`: the dashboard's season and whether it is pinned, for the close warning (Decide walk #50);
        None: no warning, as `season_done=None` closes nothing."""
        self._season_cache = season_cache
        self._season_setting = season_setting
        self._season_done = season_done
        self._store = store
        self._pricing = pricing
        self._rules = rules
        self._grants = grants
        self._ledger = ledger
        self._intake = intake
        self._to_place = to_place
        self._form_intake = form_intake
        self._labels = labels
        self._clock: Callable[[], datetime] = clock or (lambda: datetime.now(UTC))

    async def read(
        self, year: int, *, casework: bool, finance: bool, development: bool = False, view: bool = False
    ) -> TodayResponse:
        if not (casework or finance or development or view):
            return TodayResponse(year=year, casework=None, finance=None)
        # One scope for the whole read (aid_build_reads; Today writes nothing): the grants register, the two
        # description reads and To place's line details all read who pays (who-pays spec §5a), so each who-pays table
        # (and each other shared read) is read once per Today, not once per reader. A season build opens its own.
        with build_scoped_reads():
            return await self._read(year, casework=casework, finance=finance, development=development, view=view)

    async def _read(self, year: int, *, casework: bool, finance: bool, development: bool, view: bool) -> TodayResponse:
        # A development-only caller gets funder upkeep alone: no family line and no hero stages, so the season is
        # never priced for it. View needs the season for the registrar hero (spec §2, §9.3).
        priced = casework or finance or view
        named = casework or finance  # the lines that name households (and their campers, for the drawer)
        shared = OneGrantsLoad(self._grants, year)
        decisions = FinancialAidDecisionsService(
            self._store,
            self._pricing,
            shared.register,
            clock=self._clock,
            season_cache=self._season_cache,
            season_done=self._season_done,
        )
        # asyncio.gather types six awaitables at most, so the events ride a task of their own.
        events_read = asyncio.ensure_future(self._store.fetch_decision_events(year) if finance else _no_events())
        done_read = asyncio.ensure_future(decisions.is_done(year))
        # season() must start BEFORE shared.read(): the season cache's stamp depends on that order.
        # (named_season is first in the gather.)
        (
            season,
            (grants, register),
            draft,
            (unclassified, named_sources),
            never_labels,
        ) = await asyncio.gather(
            decisions.named_season(year) if named else _season_only(decisions, year) if priced else _none(),
            shared.read(),
            _draft_sections(self._rules, year) if finance else _none(),
            _descriptions(self._ledger, year) if finance or development else _no_descriptions(),
            _never_true(self._intake, year) if finance and self._intake is not None else _no_fields(),
        )
        events = await events_read
        done = await done_read
        rows: list[GridRowOut] = []
        open_lines: OpenToPlace | None = None
        hold_since: dict[str, date] = {}
        if season is not None:
            live, names = season
            live = await decisions.with_unticked(live)
            rows = [decisions.row_of(live, names, request_id) for request_id in live.priced]
            if done:  # CLOSED-SEASONS-DONE: history, so every row-derived line and the bar count nothing
                rows = [close_row(row) for row in rows]
            elif named and year >= FIRST_RECEIVED_SEASON:  # before it, every request was recorded on its load day
                rows = with_round_one_asks(rows, live, await self._store.fetch_change_log(year, AID_REQUESTS))
            hold_since = hold_dates(live, await self._store.fetch_raised_holds(year) if casework else ())
            if casework and self._to_place is not None and not done:
                open_lines = await open_to_place(live, self._to_place)
        look = await self._form_intake(year) if casework and self._form_intake is not None and not done else None
        document = season[0].rules.document if season is not None and season[0].rules is not None else None
        inputs = TodayInputs(
            year=year,
            rows=rows,
            grants=grants,
            register=register,
            draft_sections=draft,
            unclassified=unclassified,
            today=self._clock().astimezone(CAMP_TZ).date(),
            never_true=tuple(never_labels),
            never_true_labels=never_labels,
            to_place=open_lines,
            needs_group=sorted(named_sources),
            pending_since=pending_since(events),
            hold_since=hold_since,
            descriptions={key: named.description for key, named in named_sources.items()},
            source_ids={key: named.source_id for key, named in named_sources.items()},
            form_intake=look,
            offset_programs=frozenset(document.grants.offset_programs) if document is not None else None,
            deadline=document.milestones.application_deadline if document is not None else None,
            priced_on=priced_on(season[0].rounds) if season is not None else {},
        )
        if done:
            inputs = _closed_inputs(inputs)
        out = build_today(inputs, casework=casework, finance=finance, development=development, view=view)
        # Decide walk #50: the people who work To reverse and Not reconciled hear, from Sept 15, that the prior season
        # closes on Oct 15, on its own Today and on the next season's (the two open seasons).
        closing = await self._closing_season(inputs.today, year) if casework else None
        warning = None
        if closing is not None and year in (closing, closing + 1):
            warning = await self._closing_warning(closing, rows if year == closing else None)
        refunds = await self._last_season_refunds(year - 1, inputs.today) if casework else None
        out = out.model_copy(
            update={
                "season_done": done,
                "awards_recorded": season is None or season[0].awards_recorded,
                "season_closing": warning,
                "last_season_refunds": refunds,
            }
        )
        return await self._labelled(year, out) if named else out

    async def _closing_season(self, today: date, year: int) -> int | None:
        """The season this Oct 15 closes, by the dashboard's season (aid_season_state.closing_season), never the bare
        calendar: a pinned season never says it closes. The status is read only when `year`'s Today could warn: in the
        window, and the closing season (today's year - 1, under the rule) or the next one."""
        if self._season_setting is None or not in_close_window(today) or year not in (today.year - 1, today.year):
            return None
        return closing_season(today, await self._season_setting())

    async def _closing_warning(self, year: int, rows: Sequence[GridRowOut] | None) -> SeasonClosingOut | None:
        """The closing season's warning, from `rows` when they are already read, else read here. A failure to read the
        closing season drops only the warning: the rest of Today never depends on it."""
        try:
            return season_closing(year, rows if rows is not None else await self._closing_rows(year))
        except Exception as exc:  # the warning is extra: Today still answers without it
            logger.warning(f"Today: {year}'s closing warning was skipped ({exc})")
            return None

    async def _last_season_refunds(self, year: int, today: date) -> LastSeasonRefundsOut | None:
        """The refunds the season before still owes, once the Oct 15 rollover has moved the dashboard past it: its Oct
        30 deadline is still to come, and its own Today is no longer the page staff open. Until none is owed, or it
        closes. A failure to read that season drops only this line, as the closing warning's does."""
        rolled = date(year, SEASON_ROLLOVER_MONTH, SEASON_ROLLOVER_DAY)
        if year < FIRST_AWARD_TYPE_SEASON or today < rolled:
            return None
        try:
            if self._season_done is not None and await self._season_done(year):
                return None
            return last_season_refunds(year, await self._refunds_of(year), today)
        except Exception as exc:  # the line is extra: Today still answers without it
            logger.warning(f"Today: {year}'s refunds were skipped ({exc})")
            return None

    async def _refunds_of(self, year: int) -> Mapping[str, RefundDue]:
        """`year`'s refunds due, from its own season (the shared cache's, when there is one)."""
        return (await self._season_decisions(year).season(year)).refunds

    def _season_decisions(self, year: int) -> FinancialAidDecisionsService:
        """The decisions service for another season's read, priced with that season's own grants register."""
        return FinancialAidDecisionsService(
            self._store,
            self._pricing,
            OneGrantsLoad(self._grants, year).register,
            clock=self._clock,
            season_cache=self._season_cache,
            season_done=self._season_done,
        )

    async def _closing_rows(self, year: int) -> list[GridRowOut]:
        """The closing season's rows as its Requests grid has them (queues included; no family name is needed), priced
        with that season's own grants register."""
        decisions = self._season_decisions(year)
        live, names = await _season_only(decisions, year)
        live = await decisions.with_unticked(live)
        return [decisions.row_of(live, names, request_id) for request_id in live.priced]

    async def _labelled(self, year: int, out: TodayResponse) -> TodayResponse:
        """Every household-level next-up chip named by its household label (audit R2, owner ruling 18: as the grid
        names a household-level row), the tie-break scoped to the household-level chips this response names. A camper
        chip keeps its camper's name. Without a labeler, or for a household the helper does not name, the chip keeps
        its family name."""
        lines = [*(out.casework or []), *(out.finance or [])]
        households = {n.household_cm_id for line in lines for n in line.next_up if not n.camper_name}
        if self._labels is None or not households:
            return out
        named = await self._labels(year, households)

        def relabel(section: list[TodayLineOut] | None) -> list[TodayLineOut] | None:
            if section is None:
                return None
            return [
                line.model_copy(
                    update={
                        "next_up": [
                            n.model_copy(update={"label": label.label or n.label, "tiebreak": label.tiebreak})
                            if not n.camper_name and (label := named.get(n.household_cm_id)) is not None
                            else n
                            for n in line.next_up
                        ]
                    }
                )
                for line in section
            ]

        return out.model_copy(update={"casework": relabel(out.casework), "finance": relabel(out.finance)})


async def _no_events() -> list[DecisionEvent]:
    return []


async def _none() -> None:
    return None


async def _descriptions(ledger: LedgerReads, year: int) -> tuple[list[UnclassifiedSource], dict[str, NamedSource]]:
    """Finance's two description reads: the unclassified ones, and those that need a group (D100), by key with the
    description as CampMinder writes it."""
    unclassified, needs_group = await asyncio.gather(
        ledger.unclassified_sources(year), ledger.needs_group_descriptions(year)
    )
    return unclassified, needs_group


async def _no_descriptions() -> tuple[list[UnclassifiedSource], dict[str, NamedSource]]:
    return [], {}


async def _season_only(decisions: FinancialAidDecisionsService, year: int) -> tuple[Season, Names]:
    """A view-only caller's season: the hero's stages need no family or camper name, so none is read."""
    return await decisions.season(year), ({}, {})
