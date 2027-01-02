"""A request's cancellation (campership sub-project 10b; clean spec §5.3, §5.6, §6.2, §6.3; main spec
§10.5 as amended; D54, D101 as amended by D141).

A request is CANCELLED when either:

  * CampMinder cancelled its enrollment: its camper (for a Family Camp request, its household) has a
    cancelled (32) or withdrawn (256) registration and no enrolled (2) one (the grants register's own
    rule, registrations_cancelled; applied and waitlisted keep nothing on), in the request's session
    when it has one, otherwise in any session of the request's program. The program rule matters
    because intake re-resolves every request from registration on every run and only an enrolled
    registration sets a session, so a cancelled camper's request turns unmatched (session 0) the
    night after. A session STAFF set is kept on every run (intake's _session_choice), so for one an
    enrolled registration anywhere in the program also means not cancelled (the camper switched), and
    a cancelled one there cancels it, as for an unmatched request. An Adult Reg registration is read as its
    Family Camp weekend's (counted_session), where its guest's request is: cancelling it cancels the
    request, and a guest who moved to it from the weekend is still enrolled. So a household's Family Camp
    request stands while an Adult Reg guest of theirs is still coming.
    The day is the latest cancelled row's enrollment_date, CampMinder's PostDate, which is the
    cancellation date (spec §6.2); or
  * the registrar cancelled it in Kindred (an aid_cancellations "cancel" with in_kindred): the family
    declined, or no longer wants aid, while the camper stays enrolled.

A cancelled request is not live (clean spec §5.3: "a cancellation before posting simply leaves Needs
an offer"; owner ruling 2026-09-30): its unposted rounds count nowhere, so it leaves Needs an offer
and Held, and the ledger never ticks it. Its posted rounds stay in Posted until CampMinder's reversal
posts (D54).

The reason is one of D141's nine, and every cancellation needs one (D164, owner 2026-10-14, amending
D163's "never chased"). A cancellation made in the dashboard can't be saved without it. One CampMinder
synced can't be stopped at the source, so it carries "Cancelled: give a reason" until staff give it
(Give a Reason… on the household page's cancelled request card): a to-do, never a hold or a Note (main
spec §10.5 as amended), with its own Requests view and Today line, whether or not aid was posted, from
the first season cancel reasons exist (2027, clean spec §5.6). The reports keep a cancellation with
none on its own "no reason recorded" line (2026's, and anything still unanswered). Only live requests
(active, unmatched) take a cancellation: a withdrawn or duplicate request already counts nowhere.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any, Final, Literal, get_args

from api.services.financial_aid_grants_register import (
    CANCELLED_STATUS_IDS,
    LIVE_REQUEST_STATUSES,
    registrations_cancelled,
)
from api.services.financial_aid_intake_types import RESOLUTION_STAFF, RequestRecord, SessionRow
from api.services.financial_aid_reconciliation import camp_date
from api.services.financial_aid_session_resolver import PROGRAM_SESSION_TYPES, counted_session

# D141 (owner, 2026-09-30): nine reasons, amending D101's three, and "the camp cancelled the session" (owner, 423).
# The order is the picker's.
CancelReason = Literal[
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
CANCEL_REASONS: Final[tuple[CancelReason, ...]] = get_args(CancelReason)
# Staff-facing, as clean spec §6.3 words them; the change log's reason. "aid not enough" is shown in
# full: it is the one Development counts (D101).
CANCEL_REASON_LABELS: Final[Mapping[CancelReason, str]] = {
    "aid_not_enough": "declined: aid not enough / financial constraints",
    "medical": "medical",
    "schedule": "schedule",
    "not_ready": "not ready",
    "did_not_want_to_appeal": "did not want to appeal",
    "not_financially_related": "not financially related",
    "early_cancel": "early cancel",
    "session_cancelled": "the camp cancelled the session",
    "another_reason": "another reason",
    "not_known": "not known",
}
# Fills itself in (`reason_now`).
SESSION_CANCELLED: Final[CancelReason] = "session_cancelled"
SESSION_RUNS_REFUSAL: Final = (
    "the session isn't marked as cancelled on Manage > Registration: pick another reason, or mark it there first"
)
TODO_CANCEL_REASON: Final = "cancel_reason_missing"
TODO_CANCEL_REASON_TEXT: Final = "Cancelled: give a reason"
# Clean spec §5.6: "Cancel reasons exist from 2027". An earlier season's cancellations still count
# (not live, To reverse); they carry no to-do, since no reason was ever recorded for them (D164 keeps
# them on the reports' "no reason recorded" line).
FIRST_REASONED_SEASON: Final = 2027


def parse_reason(value: Any) -> CancelReason | None:
    text = str(value or "")
    if not text:
        return None
    for reason in CANCEL_REASONS:
        if reason == text:
            return reason
    raise ValueError(f"{text!r} is not one of the cancel reasons")


@dataclass(frozen=True)
class CancelEvent:
    """One aid_cancellations row."""

    id: str
    request_id: str
    kind: Literal["cancel", "reopen"]
    created: datetime
    reason: CancelReason | None = None
    in_kindred: bool = False
    note: str = ""
    actor: str = ""


@dataclass(frozen=True)
class CancelState:
    in_kindred: bool = False
    reason: CancelReason | None = None
    note: str = ""
    at: datetime | None = None


def fold_cancellations(events: Iterable[CancelEvent], *, as_of: datetime | None = None) -> dict[str, CancelState]:
    """request id -> its state, from the events recorded up to `as_of` (every event when None). The
    latest wins; a reopen clears everything. The record id breaks a tie in the same instant."""
    out: dict[str, CancelState] = {}
    kept = (e for e in events if as_of is None or e.created <= as_of)
    for event in sorted(kept, key=lambda e: (e.created, e.id)):
        out[event.request_id] = (
            CancelState(event.in_kindred, event.reason, event.note, event.created)
            if event.kind == "cancel"
            else CancelState()
        )
    return out


@dataclass(frozen=True)
class EnrollmentState:
    """One attendees row: enrolled (2), cancelled (32) or withdrawn (256). changed_on is its
    enrollment_date: for a cancelled row, the day it was cancelled."""

    person_cm_id: int
    household_cm_id: int
    session_cm_id: int
    status_id: int
    changed_on: date | None


def _scope(
    request: RequestRecord, enrollments: Sequence[EnrollmentState], sessions: Mapping[int, SessionRow]
) -> list[EnrollmentState]:
    """The registrations that say whether CampMinder cancelled this request's enrollment."""
    if request.person_cm_id > 0:
        mine = [e for e in enrollments if e.person_cm_id == request.person_cm_id]
    else:
        mine = [e for e in enrollments if e.household_cm_id == request.household_cm_id]
    mine = [replace(e, session_cm_id=counted_session(e.session_cm_id, sessions)) for e in mine]
    program = PROGRAM_SESSION_TYPES.get(request.program_key, frozenset())
    in_program = [e for e in mine if e.session_cm_id in sessions and sessions[e.session_cm_id].session_type in program]
    in_session = [e for e in mine if e.session_cm_id == request.session_cm_id]
    if request.session_cm_id <= 0:
        return in_program
    if request.session_resolution == RESOLUTION_STAFF:
        # Intake keeps a staff session on every run, so the program counts both ways (final review,
        # ruled): an enrolment elsewhere in it is a switch, a cancellation elsewhere in it still cancels.
        return [*in_program, *(e for e in in_session if e not in in_program)]
    return in_session


def enrollment_cancelled(
    request: RequestRecord, enrollments: Sequence[EnrollmentState], sessions: Mapping[int, SessionRow]
) -> tuple[bool, date | None]:
    """Whether CampMinder cancelled this request's enrollment, and the day (None if unknown)."""
    scope = _scope(request, enrollments, sessions)
    if not registrations_cancelled(e.status_id for e in scope):
        return False, None
    days = [e.changed_on for e in scope if e.status_id in CANCELLED_STATUS_IDS and e.changed_on is not None]
    return True, max(days) if days else None


def first_cancelled_on(
    request: RequestRecord, enrollments: Sequence[EnrollmentState], sessions: Mapping[int, SessionRow]
) -> tuple[bool, date | None]:
    """Whether CampMinder cancelled this request's enrollment, and the EARLIEST cancelled registration's
    date (None when a cancelled one has none): a past read (3c-2) masks the request on any day by which
    the live read would already have seen a cancelled registration."""
    scope = _scope(request, enrollments, sessions)
    if not registrations_cancelled(e.status_id for e in scope):
        return False, None
    days = [e.changed_on for e in scope if e.status_id in CANCELLED_STATUS_IDS]
    return True, None if None in days else min(d for d in days if d is not None)


def cancelled_days(
    request: RequestRecord, enrollments: Sequence[EnrollmentState], sessions: Mapping[int, SessionRow]
) -> list[date | None]:
    """The date of each registration CampMinder cancelled for this request (None: undated), the registrations
    enrollment_cancelled and first_cancelled_on read."""
    return [e.changed_on for e in _scope(request, enrollments, sessions) if e.status_id in CANCELLED_STATUS_IDS]


@dataclass(frozen=True)
class Cancellation:
    by: Literal["campminder", "kindred"]
    on: date | None
    reason: CancelReason | None  # None: "Cancelled: give a reason" (D164), from FIRST_REASONED_SEASON
    note: str


def reason_now(given: CancelReason | None, *, session_cancelled: bool) -> CancelReason | None:
    """The reason staff gave, else "the camp cancelled the session" while the request's session is marked cancelled
    (owner, 423). Worked out on each read and never stored by itself, so it goes with the mark. Staff can save it too,
    with a note: that one reads only while the mark stands, or an unmarked session would keep a reason that is wrong."""
    if given is not None and given != SESSION_CANCELLED:
        return given
    return SESSION_CANCELLED if session_cancelled else None


def needs_reason(cancellation: Cancellation | None, year: int) -> bool:
    """D164: a cancelled request with no reason carries "Cancelled: give a reason" until one is given, from the
    first season cancel reasons exist (clean spec §5.6)."""
    return cancellation is not None and cancellation.reason is None and year >= FIRST_REASONED_SEASON


def _by_person_and_household(
    enrollments: Iterable[EnrollmentState],
) -> tuple[dict[int, list[EnrollmentState]], dict[int, list[EnrollmentState]]]:
    by_person: dict[int, list[EnrollmentState]] = defaultdict(list)
    by_household: dict[int, list[EnrollmentState]] = defaultdict(list)
    for e in enrollments:
        by_person[e.person_cm_id].append(e)
        by_household[e.household_cm_id].append(e)
    return by_person, by_household


def _rows(
    request: RequestRecord,
    by_person: Mapping[int, list[EnrollmentState]],
    by_household: Mapping[int, list[EnrollmentState]],
) -> list[EnrollmentState]:
    if request.person_cm_id > 0:
        return by_person.get(request.person_cm_id, [])
    return by_household.get(request.household_cm_id, [])


def cancellations_by_request(
    requests: Iterable[RequestRecord],
    events: Iterable[CancelEvent],
    enrollments: Iterable[EnrollmentState],
    sessions: Iterable[SessionRow],
) -> dict[str, Cancellation]:
    """Each cancelled live request's cancellation. CampMinder's comes first: once CampMinder has
    cancelled the enrollment, a Kindred cancellation only gave the reason."""
    states = fold_cancellations(events)
    by_person, by_household = _by_person_and_household(enrollments)
    by_id = {s.cm_id: s for s in sessions}
    out: dict[str, Cancellation] = {}
    for request in requests:
        if request.status not in LIVE_REQUEST_STATUSES:
            continue
        state = states.get(request.id, CancelState())
        cancelled, day = enrollment_cancelled(request, _rows(request, by_person, by_household), by_id)
        session = by_id.get(request.session_cm_id)
        reason = reason_now(state.reason, session_cancelled=session is not None and session.cancelled)
        if cancelled:
            # A family cancels once (owner 2026-10-01), so a recorded reason answers this cancellation
            # even if CampMinder later moves its date.
            out[request.id] = Cancellation("campminder", day, reason, state.note)
        elif state.in_kindred:
            out[request.id] = Cancellation(
                "kindred", camp_date(state.at) if state.at is not None else None, reason, state.note
            )
    return out
