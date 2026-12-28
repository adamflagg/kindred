"""Per-round state from the aid_decisions history (campership sub-project 10a; spec §5.1–5.2,
§7.1; D41–D43, D50–D52, D79, D91).

aid_decisions is append-only (pocketbase/pb_migrations/1500000211_aid_decisions.js). Each row is
one dated event on one request's round. A round's state is the fold of its events in the order
they were recorded, so its state on any past date is the fold of the events recorded by then
(D63): pass `as_of`. Nothing here judges whether an event was allowed: the write service refuses
what may not happen before it writes.

Round 1's ask is not here. It is aid_requests.ask (intake), with its dated corrections. Round 2
and Round 3 asks are keyed when the family asks, before anything is decided (D91, D82).
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Final, Literal, get_args

from bunking.financial_aid.rules.schema import AidRules

EventKind = Literal[
    "ask",
    "award",
    "approve",
    "refuse",
    "post",
    "unpost",
    "accept",
    "unaccept",
    "match",
    "match_post",
    "match_unpost",
    "lower",
    "unmark",
]
EVENT_KINDS: Final[tuple[EventKind, ...]] = get_args(EventKind)
ROUNDS: Final[tuple[int, ...]] = (1, 2, 3)
Approval = Literal["not_needed", "pending", "approved", "refused"]
# The lock_source of a round the 2026 decision-year load wrote (D67; scripts/financial_aid/load_2026_decisions.py):
# reproduced from the repaired sheet, never ticked in Kindred. Read-only; its receipt says where it came from.
REPRODUCED: Final = "reproduced"
# The same load's "CampMinder only" Round 1 (owner, 2026-10-07): a request the sheet has no row for, posted at
# CampMinder's money. Read-only like REPRODUCED, and never labelled as reproduced from the sheet.
FROM_CAMPMINDER: Final = "campminder_only"
LOADED: Final = frozenset({REPRODUCED, FROM_CAMPMINDER})
# PR 3 (owner Q5-A, 2026-10-15): the Round 1 Add a Request… records, in the operation that makes the request, at the
# camp aid CampMinder already posted on that family x session with no request. An ordinary posted round, NOT read-only
# (not in LOADED): Undo Posted works on it.
ADDED_AT_CAMPMINDER: Final = "campminder_added"


# On a Posted tick's snapshot: the instant whose price it locked, when that is not the tick's own. A person's tick of a
# withheld round locks its posting-day price (D152), so a grant known after that day was not in it.
PRICED_AS_OF: Final = "priced_as_of"


@dataclass(frozen=True)
class DecisionEvent:
    """One aid_decisions row. `created` is when Kindred recorded it; `effective_on` is the day it
    happened outside Kindred (the family asked; the award was posted in CampMinder)."""

    id: str
    request_id: str
    round: int
    kind: EventKind
    created: datetime
    amount: Decimal | None = None
    effective_on: date | None = None
    statement_of_need: str = ""
    decision_type: str = ""
    needs_approval: bool = False
    lock_source: str = ""
    rules_version: int | None = None
    snapshot: Mapping[str, Any] | None = None
    note: str = ""
    actor: str = ""


@dataclass(frozen=True)
class RoundState:
    """One round of one request, as its events leave it.

    `award` is a staff-decided Round 3 amount and `approval` its finance approval (D79).
    `discretionary` is a named discretionary amount (`discretionary_type`), finance's own.
    `locked_amount` is what the Posted tick locked (D52); it is None while the round is not
    posted.
    """

    round: int
    ask: Decimal | None = None
    asked_on: date | None = None
    statement_of_need: str = ""
    ask_note: str = ""  # the standing ask's note (Round 2's; a Round 3 ask carries its statement of need instead)
    award: Decimal | None = None
    approval: Approval = "not_needed"
    discretionary: Decimal | None = None
    discretionary_type: str = ""
    # CS-5's receipt of a marked award type: who marked it, when (recorded) and the note. "" / None when none.
    discretionary_by: str = ""
    discretionary_at: datetime | None = None
    discretionary_note: str = ""
    posted: bool = False
    locked_amount: Decimal | None = None
    locked_at: datetime | None = None
    posted_on: date | None = None
    lock_source: str = ""
    rules_version: int | None = None
    snapshot: Mapping[str, Any] | None = None
    accepted: bool = False
    accepted_at: datetime | None = None
    # Slice 1's receipt label (§4.7): who ticked Posted (the actor of the standing post), and who decided a
    # staff-decided Round 3 amount (whoever keyed it, or finance once it approved it). "" when none.
    posted_by: str = ""
    decided_by: str = ""
    # The camp's match is part of Round 1 (Round 1 = regular aid + match); other rounds never carry one.
    # `match_recorded_at` is the recorded instant of the standing `match` event, so a later task can tell a
    # match Round 1 priced from one recorded after it was decided. `match_in_lock` is the match the standing
    # Posted tick locked (its snapshot's "match"; 0 when absent, so every older post reads as before).
    match: Decimal | None = None
    match_fund: str = ""
    match_recorded_at: datetime | None = None
    match_in_lock: Decimal = Decimal(0)
    # N10: the CampMinder posting day of a converted Round 1's match lock (its `post`'s effective_on), the day D54's
    # clawback counts reversals from. Read only while `match_in_lock` holds that lock and Round 1 is not posted.
    match_lock_on: date | None = None
    # A match recorded after Round 1 posted is ticked Posted on its own (`match_post`); its amount is added to
    # `locked_amount` and taken back off by `match_unpost`.
    late_match_posted: bool = False
    late_match_locked: Decimal = Decimal(0)
    late_match_posted_on: date | None = None
    late_match_lock_source: str = ""
    late_match_locked_at: datetime | None = None  # when its tick was recorded, as `locked_at` is the round's
    # Owner answer to Q1 (2026-12-16): how much the standing lock was lowered for the cost (`lower` events since its
    # post): CampMinder held the award lower by the amount the over-cost to-do named, so Posted follows it. 0 when none.
    lowered: Decimal = Decimal(0)


# The late-match fields as they stand when none is posted: a (re-)post, an unpost and a match_unpost all return here.
_NO_LATE_MATCH: Final[dict[str, Any]] = {
    "late_match_posted": False,
    "late_match_locked": Decimal(0),
    "late_match_posted_on": None,
    "late_match_lock_source": "",
    "late_match_locked_at": None,
}


def decided_at(state: RoundState) -> datetime | None:
    """The instant the round's lock was priced on, which decides the grants it counted: a withheld round's posting day
    (its snapshot's PRICED_AS_OF), else when its tick was recorded. None while not posted."""
    priced_as_of = (state.snapshot or {}).get(PRICED_AS_OF)
    return datetime.fromisoformat(priced_as_of) if priced_as_of else state.locked_at


def _lock_match(snapshot: Mapping[str, Any] | None) -> Decimal:
    """The match a Posted tick's snapshot says it locked: 0 when the snapshot or its "match" is absent or falsy."""
    held = None if snapshot is None else snapshot.get("match")
    return Decimal(str(held)) if held else Decimal(0)


def _match_fund(snapshot: Mapping[str, Any] | None) -> str:
    return "" if snapshot is None else str(snapshot.get("fund", ""))


# N10: the Posted snapshot of a match lock a form's request takes over from a match-only request. Its regular part was
# never offered, so the fold keeps the lock as Round 1's match lock (`match_in_lock`) and does NOT post Round 1: every
# reader of `posted` (the grant offsets' decided time, an appeal's refusal, past reads, Form intake) sees Round 1 still
# open, and it prices and is offered whole (regular + match) until its next Posted tick replaces this lock.
REGULAR_OPEN: Final = "regular_open"


def _converted_lock(state: RoundState, event: DecisionEvent) -> bool:
    return state.round == 1 and bool((event.snapshot or {}).get(REGULAR_OPEN))


def offers_nothing(event: DecisionEvent) -> bool:
    """A Round 1 `post` that offers the family nothing: the camp's match CampMinder posted on its own, on a match-only
    request (nothing priced it and all of it is the match, as `only_a_match` reads the round) or moved to the form's
    request that took it over (REGULAR_OPEN). It is money the family has, and no offer staff made. A priced Round 1
    the match covers whole is an offer, and so is a late match's own tick (`match_post`)."""
    if event.kind != "post" or event.round != 1:
        return False
    snapshot, match = event.snapshot or {}, _lock_match(event.snapshot)
    return bool(snapshot.get(REGULAR_OPEN)) or (snapshot.get("result") is None and match > 0 and event.amount == match)


def only_a_match(state: RoundState) -> bool:
    """A posted Round 1 recorded from CampMinder's match line alone: all of it is the camp's match, and nothing priced
    it, so it is no offer to the family (owner, 2026-12-23). A round staff offered keeps its pricing result, so it is
    the camp's own even when the match covers all of it."""
    priced = (state.snapshot or {}).get("result") is not None
    return not priced and state.match_in_lock > 0 and state.locked_amount == state.match_in_lock


def late_match_due(state: RoundState) -> Decimal:
    """The recorded match still owed a Posted tick: Round 1 is posted, its lock held no match, and no
    `match_post` stands. 0 otherwise."""
    if not state.posted or state.match is None or state.match_in_lock != 0 or state.late_match_posted:
        return Decimal(0)
    return state.match


def _apply_match_event(state: RoundState, event: DecisionEvent) -> RoundState:
    """`match`, `match_post`, `match_unpost`: Round 1 only. On any other round they change nothing."""
    if state.round != 1:
        return state
    if event.kind == "match":
        if not event.amount:  # amount 0 removes the match
            return replace(state, match=None, match_fund="", match_recorded_at=None)
        return replace(
            state, match=event.amount, match_fund=_match_fund(event.snapshot), match_recorded_at=event.created
        )
    if not state.posted:  # a late match ticks and unticks only on a posted Round 1
        return state
    if event.kind == "match_post":
        amount = event.amount or Decimal(0)
        return replace(
            state,
            locked_amount=(state.locked_amount or Decimal(0))
            - state.late_match_locked
            + amount,  # replaces, never stacks
            late_match_posted=True,
            late_match_locked=amount,
            late_match_posted_on=event.effective_on,
            late_match_lock_source=event.lock_source,
            late_match_locked_at=event.created,
        )
    return replace(state, locked_amount=(state.locked_amount or Decimal(0)) - state.late_match_locked, **_NO_LATE_MATCH)


def _lowered(state: RoundState, event: DecisionEvent) -> RoundState:
    """`lower` (owner answer to Q1, 2026-12-16): the posted round's lock comes down to `amount`, what CampMinder holds
    for it after the registrar lowered the award for the cost. Everything else the post recorded stands: its decision
    time (`decided_at`, which decides which grants Round 1 counted), day, receipt, source, ticker and the family's
    acceptance. A round not posted has no lock to lower."""
    if not state.posted or state.locked_amount is None or event.amount is None:
        return state
    return replace(state, locked_amount=event.amount, lowered=state.lowered + state.locked_amount - event.amount)


def _unmarked(state: RoundState) -> RoundState:
    """`unmark` (CS-5): the round's named award type is taken off, with the amount and the receipt that came with it.
    A posted round keeps what its lock recorded: the type is part of the posted money, so it never changes here."""
    if state.posted or not state.discretionary_type:
        return state
    return replace(
        state,
        discretionary=None,
        discretionary_type="",
        discretionary_by="",
        discretionary_at=None,
        discretionary_note="",
    )


def apply_event(state: RoundState, event: DecisionEvent) -> RoundState:
    kind = event.kind
    if kind == "ask":
        return replace(
            state,
            ask=event.amount,
            asked_on=event.effective_on,
            statement_of_need=event.statement_of_need,
            ask_note=event.note,
        )
    if kind == "award" and event.decision_type:
        # CS-5: like `unmark`, a mark never changes a posted round (the type is part of the posted money).
        if state.posted:
            return state
        return replace(
            state,
            discretionary=event.amount,
            discretionary_type=event.decision_type,
            discretionary_by=event.actor,
            discretionary_at=event.created,
            discretionary_note=event.note,
        )
    if kind == "unmark":
        return _unmarked(state)
    if kind == "award":
        return replace(
            state,
            award=event.amount,
            approval="pending" if event.needs_approval else "not_needed",
            decided_by=event.actor,
        )
    if kind == "approve":
        return replace(state, approval="approved", decided_by=event.actor)
    if kind == "refuse":
        return replace(state, approval="refused")
    if kind == "post" and _converted_lock(state, event):
        return replace(
            state, match_in_lock=_lock_match(event.snapshot), match_lock_on=event.effective_on, **_NO_LATE_MATCH
        )
    if kind == "post":
        return replace(
            state,
            posted=True,
            locked_amount=event.amount,
            locked_at=event.created,
            posted_on=event.effective_on,
            lock_source=event.lock_source,
            rules_version=event.rules_version,
            snapshot=event.snapshot,
            posted_by=event.actor,
            match_in_lock=_lock_match(event.snapshot) if state.round == 1 else Decimal(0),  # Round 1 only
            lowered=Decimal(0),
            **_NO_LATE_MATCH,
        )
    if kind == "unpost":
        return replace(
            state,
            posted=False,
            locked_amount=None,
            locked_at=None,
            posted_on=None,
            lock_source="",
            rules_version=None,
            snapshot=None,
            accepted=False,
            accepted_at=None,
            posted_by="",
            match_in_lock=Decimal(0),
            lowered=Decimal(0),
            **_NO_LATE_MATCH,
        )
    if kind == "lower":
        return _lowered(state, event)
    if kind in ("match", "match_post", "match_unpost"):
        return _apply_match_event(state, event)
    if kind == "accept":
        return replace(state, accepted=True, accepted_at=event.created)
    if kind == "unaccept":
        return replace(state, accepted=False, accepted_at=None)
    raise ValueError(f"unknown aid_decisions event {kind!r}")


def _order(event: DecisionEvent) -> tuple[datetime, str]:
    return event.created, event.id


_TICKS: Final = frozenset({"post", "match_post", "lower"})  # a lowering counts from its CampMinder day too
_UNDOES: Final = frozenset({"unpost", "match_unpost"})


def _latest_undo(
    last_undo: Mapping[tuple[str, int, bool], tuple[datetime, str]], tick: DecisionEvent
) -> tuple[datetime, str] | None:
    """The latest undo that cancels `tick`: an `unpost` undoes a Posted tick and also a late match posted
    on that round (it clears it); a `match_unpost` undoes only a late match."""
    own = last_undo.get((tick.request_id, tick.round, tick.kind == "match_post"))
    if tick.kind != "match_post":  # a post, or a lowering of its lock: the round's unpost undoes either
        return own
    unpost = last_undo.get((tick.request_id, tick.round, False))
    return max(own, unpost) if own is not None and unpost is not None else own or unpost


def _standing_backdated_posts(events: Sequence[DecisionEvent], as_of: datetime, posted_by: date) -> set[str]:
    """The ids of the Posted ticks recorded after `as_of` whose CampMinder post day is on or before
    `posted_by`, and that still stand now: no undo of the same round was recorded after them.

    Ruling (owner batch 2026-09-30) on the undo of a back-dated tick: the undo applies whenever it was
    recorded, up to now, not only by the cut. A back-dated tick is recorded after the cut, so its undo
    is too; cutting undos at the cut would count every mistaken back-dated tick. A tick a person later
    undid was a mistake, so a back-dated one never counts on the CampMinder axis. (A tick recorded by
    the cut keeps the recorded fold: it and any undo recorded by the cut apply as they did then.)

    Ruling (fix round 1): a standing back-dated `post` applied on top of a round already posted by the
    cut resets Accepted. The new tick supersedes the earlier offer; the family's acceptance of the old
    amount doesn't carry over (fold_rounds applies it). Only a `post` does: a back-dated `match_post`
    deliberately never resets it, because the late match is extra money on top of an accepted offer,
    not a new offer. A `match_post` is undone by a later `match_unpost`, or by a later `unpost` of the
    round (which clears the late match with the lock)."""
    last_undo: dict[tuple[str, int, bool], tuple[datetime, str]] = {}
    for e in events:
        if e.kind in _UNDOES:
            key = (e.request_id, e.round, e.kind == "match_unpost")
            last_undo[key] = max(last_undo.get(key, _order(e)), _order(e))
    out: set[str] = set()
    for e in events:
        if e.kind not in _TICKS or e.created <= as_of or e.effective_on is None or e.effective_on > posted_by:
            continue
        undo = _latest_undo(last_undo, e)
        if undo is None or undo < _order(e):
            out.add(e.id)
    return out


def fold_rounds(
    events: Iterable[DecisionEvent], *, as_of: datetime | None = None, posted_by: date | None = None
) -> dict[str, dict[int, RoundState]]:
    """request id -> round -> state, from the events recorded up to `as_of` (every event when None).
    Events apply in the order they were recorded; the record id breaks a tie in the same instant.

    `posted_by` is the CampMinder axis's day (owner ruling 2026-09-30; None: the recorded axis). It adds
    to the recorded cut each Posted tick recorded after `as_of` that CampMinder posted by that day and
    that still stands (_standing_backdated_posts). Every other event, the accept and unaccept ticks
    included, has no CampMinder date and keeps the recorded cut on both axes. A tick's post day is never
    after the day Kindred recorded it (PostedIn.posted_on refuses a future day, and the row is written
    that same day), so a tick recorded by the cut was posted by then too: the CampMinder axis only ADDS
    back-dated ticks to what the recorded axis shows, and never drops one."""
    listed = list(events)
    extra = (
        _standing_backdated_posts(listed, as_of, posted_by) if as_of is not None and posted_by is not None else set()
    )
    out: dict[str, dict[int, RoundState]] = {}
    kept = (e for e in listed if as_of is None or e.created <= as_of or e.id in extra)
    for event in sorted(kept, key=_order):
        rounds = out.setdefault(event.request_id, {})
        state = rounds.get(event.round, RoundState(round=event.round))
        applied = apply_event(state, event)
        if event.id in extra and event.kind == "post" and state.posted:  # a re-tick supersedes the accepted offer
            applied = replace(applied, accepted=False, accepted_at=None)
        rounds[event.round] = applied
    return out


def needs_finance(amount: Decimal, rules: AidRules) -> bool:
    """Whether a Round 3 amount keyed by the registrar waits for finance (D22, D79): above the
    season's registrar limit, or any amount while the season sets none."""
    limit = rules.round3.registrar_limit
    return limit is None or amount > limit
