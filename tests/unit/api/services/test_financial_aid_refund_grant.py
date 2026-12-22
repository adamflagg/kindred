"""A full-cost partner grant on a camper who cancelled: the registrar's refund to-do (owner ruling 2026-12-21,
"build the refund todo though").

A full-cost award type's partner pays the camp per camper who attends. Under its award letter, when that camper does
not attend, the camp refunds the partner by October 30 of the season. Staff miss it, so the request carries a to-do
once CampMinder reads the camper cancelled or withdrawn from the session the grant paid for, until the partner's line
on the camper is reversed or offset there. A camper CampMinder still says is enrolled raises nothing. Who pays: the
type's key is its fund's key, as Development's reports read it.

Fictional only: the fictional rules hold `full_cost_program` (Round 1, full_cost kind, label "Full-cost program").
Figures as decisions_fakes: Session 2 costs 2,000."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from api.schemas.financial_aid_decisions import GridRowOut, TodoOut
from api.schemas.financial_aid_grants import GrantsResponse
from api.services.financial_aid_cancellations import EnrollmentState
from api.services.financial_aid_decisions_service import TODO_REFUND_GRANT, RefundDue, refund_grant_todo, refunds_due
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_today import CASEWORK_LINES, TodayService, build_today
from tests.unit.api.services.decisions_fakes import (
    EMMA,
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    seed_request,
)
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import _service
from tests.unit.api.services.test_financial_aid_today import _Drafts, _Grants, _grants, _inputs, _Ledger, _line, _round
from tests.unit.api.services.test_financial_aid_today import _row as _today_row

FUND = "full_cost_program"  # the full-cost award type's key, which is its fund's key (who pays)
LATER = "reqemma00000002"  # a second request of Emma's
STARTER = 1000104  # Starter Camp 1, another summer session
QUEST = 1000106


def _partner_line(amount: str = "1500", **over: object) -> RegisterRow:
    """The partner's CampMinder line on Emma's Session 2, from the fund behind the full-cost award type."""
    return replace(grant_row(EMMA, amount), grantor_key=FUND, source_key="full-cost program", **over)  # type: ignore[arg-type]


async def _row(store: FakeDecisionsStore, register: list[RegisterRow]) -> GridRowOut:
    (row,) = (await _service(store, register=register).grid(YEAR)).rows
    return row


def _registration(status: int, session: int = 1000101) -> EnrollmentState:
    """Emma's registration in a session (2 enrolled), as the season reads it."""
    return EnrollmentState(
        person_cm_id=1000011, household_cm_id=1000001, session_cm_id=session, status_id=status, changed_on=None
    )


def _refund(row: GridRowOut) -> list[TodoOut]:
    return [t for t in row.todos or [] if t.code == TODO_REFUND_GRANT]


def _emma() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    return store


@pytest.mark.asyncio
async def test_a_camper_who_cancelled_with_the_partners_line_still_on_gets_a_refund_to_do() -> None:
    row = await _row(_emma(), [_partner_line("1500", cancelled=True)])
    (todo,) = _refund(row)
    assert todo.amount == 1500.0
    assert todo.message == (
        f"Refund Full-cost program by Oct 30, {YEAR}: {row.camper_name} is cancelled or withdrawn from Session 2 in "
        "CampMinder, and Full-cost program paid $1,500 for it. Once it is refunded, reverse that line in CampMinder; "
        "this clears after the next sync."
    )


@pytest.mark.asyncio
async def test_a_camper_who_attends_gets_no_refund_to_do() -> None:
    assert _refund(await _row(_emma(), [_partner_line("1500")])) == []


@pytest.mark.asyncio
async def test_it_clears_once_the_line_is_reversed_in_campminder() -> None:
    reversed_line = _partner_line("1500", cancelled=True, is_reversed=True, counts=False, requests=())
    assert _refund(await _row(_emma(), [reversed_line])) == []


def _offset(amount: str) -> RegisterRow:
    """A refund CampMinder posts as a line of the fund's own description the other way. It is given no share here:
    pricing never takes a negative grant (GrantInput), and the refund reads the camper's lines, not the shares."""
    return _partner_line(amount, cancelled=True, transaction_cm_id=9002, requests=())


@pytest.mark.asyncio
async def test_it_clears_once_a_refund_line_offsets_it_and_names_only_what_is_left_before_then() -> None:
    paid = _partner_line("1500", cancelled=True)
    full = _offset("-1500")
    assert _refund(await _row(_emma(), [paid, full])) == []
    part = _offset("-500")
    assert [t.amount for t in _refund(await _row(_emma(), [paid, part]))] == [1000.0]


@pytest.mark.asyncio
async def test_a_dollar_or_less_left_on_raises_nothing() -> None:
    paid = _partner_line("1500", cancelled=True)
    near = _offset("-1499.25")
    assert _refund(await _row(_emma(), [paid, near])) == []


@pytest.mark.asyncio
async def test_a_grant_from_any_other_fund_raises_no_refund_to_do() -> None:
    """Only the fund behind a full-cost award type pays per camper who attends; another outside grant on a camper who
    cancelled is To reverse's or the funder's own business, not this letter's refund."""
    other = replace(grant_row(EMMA, "1500"), cancelled=True)  # regional_fund: no award type of that key
    assert _refund(await _row(_emma(), [other])) == []


@pytest.mark.asyncio
async def test_a_commitment_alone_raises_nothing_since_no_money_sits_on_the_camper() -> None:
    commitment = _partner_line("1500", cancelled=True, kind="commitment", transaction_cm_id=0, commitment_id="c1")
    assert _refund(await _row(_emma(), [commitment])) == []


@pytest.mark.asyncio
async def test_the_partners_line_on_a_session_the_camper_left_shows_on_the_request_that_moved_with_them() -> None:
    """Intake moves a request with its camper, so the paid session can have no request left. The line there is still
    owed back: it shows on the camper's request, naming the session the partner paid for."""
    left = _partner_line("1500", cancelled=True, session_cm_id=STARTER, requests=())
    store = _emma()
    store.enrollments = [_registration(2)]
    row = await _row(store, [left])
    (todo,) = _refund(row)
    assert todo.amount == 1500.0
    # Owner 2026-12-21: they still attend, so staff expect to move the line and settle the difference, or refund it.
    # The note names no difference: Kindred doesn't work one out.
    assert todo.message == (
        f"{row.camper_name} moved from Starter Camp 1 to Session 2, and Full-cost program paid $1,500 for Starter "
        "Camp 1. Move the line to Session 2 in CampMinder and settle any difference with Full-cost program. If they "
        f"won't cover Session 2, refund it by Oct 30, {YEAR}, then reverse the line."
    )
    assert todo.moved is True


@pytest.mark.asyncio
async def test_a_camper_not_enrolled_in_the_requests_session_has_not_moved_to_it() -> None:
    """Applied or waitlisted there, CampMinder shows no enrollment: they attend nothing, so the whole grant goes back."""
    left = _partner_line("1500", cancelled=True, session_cm_id=STARTER, requests=())
    (todo,) = _refund(await _row(_emma(), [left]))
    assert todo.message.startswith("Refund Full-cost program by Oct 30")
    assert "is cancelled or withdrawn from Starter Camp 1 in CampMinder" in todo.message
    assert todo.moved is False


def test_the_moved_note_starts_with_a_capital_when_the_camper_has_no_name() -> None:
    due = RefundDue("Full-cost program", Decimal(1500), ("Session 2",), moved_to="Session 3")
    assert refund_grant_todo(due, YEAR, "").message.startswith("The camper moved from Session 2 to Session 3, and ")


@pytest.mark.asyncio
async def test_a_moved_line_shows_on_the_request_for_the_session_the_camper_is_enrolled_in() -> None:
    """Two live requests, the first only waitlisted: the camper moved to the second's session."""
    store = _two(second_session=1000102)
    store.enrollments = [_registration(2, 1000102)]
    line = _partner_line("1500", cancelled=True, session_cm_id=STARTER, requests=())
    rows = (await _service(store, register=[line]).grid(YEAR)).rows
    ((on, todo),) = [(row.request_id, todo) for row in rows for todo in _refund(row)]
    assert (on, todo.moved) == (LATER, True)
    assert "moved from Starter Camp 1 to Session 2a," in todo.message


@pytest.mark.asyncio
@pytest.mark.parametrize("paid", [STARTER, 1000101], ids=["another session", "the request's own session"])
async def test_a_request_staff_keep_on_a_session_moves_to_the_one_the_camper_is_enrolled_in(paid: int) -> None:
    """Intake keeps a session staff chose, and an enrollment elsewhere in the program is a switch (_scope)."""
    store = _emma()
    store.requests[EMMA] = replace(store.requests[EMMA], session_resolution="staff")
    store.enrollments = [_registration(32), _registration(2, 1000102)]
    (todo,) = _refund(await _row(store, [_partner_line("1500", cancelled=True, session_cm_id=paid, requests=())]))
    assert todo.moved is True
    assert "to Session 2a, and Full-cost program paid $1,500" in todo.message


@pytest.mark.asyncio
async def test_a_request_the_family_withdrew_is_not_a_move_to_its_session() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, status="withdrawn")
    store.enrollments = [_registration(2)]
    left = _partner_line("1500", cancelled=True, session_cm_id=STARTER, requests=())
    (todo,) = _refund(await _row(store, [left]))
    assert todo.message.endswith("this clears after the next sync.")


@pytest.mark.asyncio
async def test_a_live_line_on_another_session_raises_nothing() -> None:
    elsewhere = _partner_line("1500", session_cm_id=STARTER, requests=())
    assert _refund(await _row(_emma(), [elsewhere])) == []


@pytest.mark.asyncio
async def test_lines_for_two_sessions_on_one_request_name_both() -> None:
    here = _partner_line("1500", cancelled=True)
    left = _partner_line("900", cancelled=True, session_cm_id=STARTER, transaction_cm_id=9002, requests=())
    (todo,) = _refund(await _row(_emma(), [here, left]))
    assert todo.amount == 2400.0
    assert "from Session 2 and Starter Camp 1 in CampMinder" in todo.message


@pytest.mark.asyncio
async def test_a_line_on_the_camper_with_no_session_counts_for_their_summer_request() -> None:
    """CampMinder may post the line on the person with no session: it is for their summer, and the register calls it
    cancelled only when every summer enrollment is cancelled or withdrawn."""
    no_session = _partner_line("1500", cancelled=True, session_cm_id=0)
    assert [t.amount for t in _refund(await _row(_emma(), [no_session]))] == [1500.0]


@pytest.mark.asyncio
async def test_a_request_the_family_withdrew_still_carries_it_since_the_money_is_still_on_the_camper() -> None:
    """The register shares a grant only with live requests; the refund reads the camper's lines, so a withdrawn aid
    request (the camper cancelled and the family withdrew the ask) still says to refund."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA, status="withdrawn")
    unshared = _partner_line("1500", cancelled=True, requests=())
    assert [t.amount for t in _refund(await _row(store, [unshared]))] == [1500.0]


# --- one line, one request (review 2026-12-21, findings 1 and 6) ------------------------------------------------------


async def _owed(store: FakeDecisionsStore, register: list[RegisterRow]) -> dict[str, float | None]:
    rows = (await _service(store, register=register).grid(YEAR)).rows
    return {row.request_id: todo.amount for row in rows for todo in _refund(row)}


def _two(first: str = "active", second: str = "active", *, second_session: int = STARTER) -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, status=first)
    seed_request(store, LATER, status=second, session=second_session)
    return store


@pytest.mark.asyncio
async def test_a_line_with_no_session_is_refunded_on_one_request_not_on_each_of_the_campers() -> None:
    no_session = _partner_line("1500", cancelled=True, session_cm_id=0)
    assert await _owed(_two(), [no_session]) == {EMMA: 1500.0}


@pytest.mark.asyncio
async def test_a_line_with_no_session_on_a_camper_still_in_one_session_is_not_owed_with_the_cancelled_ones() -> None:
    """The register calls a no-session line cancelled only once every summer enrollment is: until then it may be for
    the session the camper still attends."""
    paid = _partner_line("1500", cancelled=True)
    elsewhere = _partner_line("900", cancelled=False, session_cm_id=0, transaction_cm_id=9002)
    assert await _owed(_two(), [paid, elsewhere]) == {EMMA: 1500.0}


@pytest.mark.asyncio
@pytest.mark.parametrize(("first", "second", "on"), [("withdrawn", "active", LATER), ("active", "withdrawn", EMMA)])
async def test_a_withdrawn_request_leaves_it_to_a_live_one_for_the_same_session(
    first: str, second: str, on: str
) -> None:
    store = _two(first, second, second_session=1000101)
    assert await _owed(store, [_partner_line("1500", cancelled=True, requests=())]) == {on: 1500.0}


@pytest.mark.asyncio
async def test_each_sessions_own_line_stays_on_its_own_request() -> None:
    first = _partner_line("1500", cancelled=True)
    second = _partner_line("900", cancelled=True, session_cm_id=STARTER, transaction_cm_id=9002, requests=())
    assert await _owed(_two(), [first, second]) == {EMMA: 1500.0, LATER: 900.0}


@pytest.mark.asyncio
@pytest.mark.parametrize("cancelled", [True, False], ids=["all cancelled", "still in another session"])
async def test_a_refund_posted_with_no_session_offsets_what_the_camper_owes_whichever_request_has_it(
    cancelled: bool,
) -> None:
    owed = _partner_line("900", cancelled=True, session_cm_id=STARTER, requests=())
    refund = _partner_line("-900", cancelled=cancelled, session_cm_id=0, transaction_cm_id=9002, requests=())
    assert await _owed(_two(), [owed, refund]) == {}


@pytest.mark.asyncio
async def test_a_refund_posted_on_the_session_the_camper_moved_to_offsets_it_too() -> None:
    owed = _partner_line("1500", cancelled=True, session_cm_id=STARTER, requests=())
    refund = _partner_line("-1500", transaction_cm_id=9002, requests=())
    assert await _owed(_emma(), [owed, refund]) == {}


@pytest.mark.asyncio
async def test_a_session_paid_in_two_lines_is_named_once() -> None:
    here = _partner_line("1500", cancelled=True)
    no_session = _partner_line("500", cancelled=True, session_cm_id=0, transaction_cm_id=9002, requests=())
    (todo,) = _refund(await _row(_emma(), [here, no_session]))
    assert todo.amount == 2000.0
    assert "withdrawn from Session 2 in CampMinder" in todo.message


@pytest.mark.asyncio
async def test_a_correction_of_a_line_that_is_not_owed_takes_nothing_off_one_that_is() -> None:
    """With no session and the camper still in one, a payment and its correction net to nothing between themselves."""
    owed = _partner_line("1500", cancelled=True)
    other = _partner_line("900", session_cm_id=0, transaction_cm_id=9002, requests=())
    undone = _partner_line("-900", session_cm_id=0, transaction_cm_id=9003, requests=())
    assert await _owed(_two(), [owed, other, undone]) == {EMMA: 1500.0}


@pytest.mark.asyncio
async def test_one_campers_refund_never_offsets_a_siblings() -> None:
    store = _emma()
    seed_request(store, LATER, person=1000012)
    owed = _partner_line("1500", cancelled=True)
    theirs = _partner_line("-1500", cancelled=True, person_cm_id=1000012, transaction_cm_id=9002, requests=())
    assert await _owed(store, [owed, theirs]) == {EMMA: 1500.0}


# --- the partner's line posted to the family, not the camper (how CampMinder's outside grants mostly come) -----------


def _family_line(amount: str = "1500", **over: object) -> RegisterRow:
    """A household-level line whose one camper cancelled, so the register's sole-camper tie let go of it."""
    left = {"left_person_cm_id": 1000011, "left_session_cm_id": 1000101} | over
    return _partner_line(
        amount,
        person_cm_id=0,
        session_cm_id=0,
        program_family="",
        camper_basis="none",
        counts=False,
        requests=(),
        **left,
    )


@pytest.mark.asyncio
async def test_a_line_on_the_family_is_refunded_for_the_one_camper_who_cancelled() -> None:
    (todo,) = _refund(await _row(_emma(), [_family_line()]))
    assert todo.amount == 1500.0
    assert "is cancelled or withdrawn from Session 2 in CampMinder" in todo.message


@pytest.mark.asyncio
async def test_a_refund_posted_to_the_family_clears_it() -> None:
    assert await _owed(_emma(), [_family_line(), _family_line("-1500", transaction_cm_id=9002)]) == {}


@pytest.mark.asyncio
async def test_a_family_line_whose_camper_is_not_known_raises_nothing() -> None:
    assert await _owed(_emma(), [_family_line(left_person_cm_id=0, left_session_cm_id=0)]) == {}


@pytest.mark.asyncio
async def test_a_family_line_for_a_session_outside_summer_raises_nothing() -> None:
    assert await _owed(_emma(), [_family_line(left_session_cm_id=QUEST)]) == {}


@pytest.mark.asyncio
async def test_a_line_on_the_camper_that_names_no_program_counts() -> None:
    """CampMinder's line can sit on the camper with neither session nor program; the register calls it cancelled only
    when every one of their registrations is."""
    assert await _owed(_emma(), [_partner_line("1500", cancelled=True, session_cm_id=0, program_family="")]) == {
        EMMA: 1500.0
    }


@pytest.mark.asyncio
async def test_the_past_grid_raises_none_since_the_registers_cancellations_are_todays() -> None:
    """Finding 2: a past read's lines carry today's cancellations, so on a day the camper was still enrolled it would
    say to refund. Left out as To reverse is."""
    service = _service(_emma(), register=[_partner_line("1500", cancelled=True)])
    (row,) = (await service.grid(YEAR, as_of=date(2027, 3, 8))).rows
    assert _refund(row) == []


def test_a_season_before_award_types_are_marked_raises_nothing() -> None:
    """2026's full-cost money came with its decision-year load and its season is closed: the to-do starts in 2027."""
    request = seed_request(FakeDecisionsStore(), EMMA)

    def owed(year: int) -> dict[str, RefundDue]:
        line = _partner_line("1500", cancelled=True)
        return refunds_due(year, [replace(request, year=year)], {s.cm_id: s for s in SESSIONS}, [line], {FUND: "F"})

    assert owed(YEAR - 1) == {}
    assert owed(YEAR) == {EMMA: RefundDue("F", Decimal(1500), ("Session 2",))}


# --- Today ----------------------------------------------------------------------------------------------------------


def _refund_row(request_id: str, household: int, amount: float, camper: str) -> GridRowOut:
    todo = TodoOut(code=TODO_REFUND_GRANT, message="Refund Full-cost program by Oct 30", amount=amount)
    return _today_row(
        request_id,
        household,
        _round(1, "posted", decided=500.0, posted=500.0, posted_on=date(2031, 3, 1)),
        camper_name=camper,
        todos=[todo],
    )


def test_today_lists_the_requests_to_refund_with_the_total_and_names_their_households() -> None:
    rows = [
        _refund_row("reqemma00000001", 1000001, 1500.0, "Emma Johnson"),
        _refund_row("reqliam00000001", 1000002, 1000.0, "Liam Garcia"),
        _today_row("reqnoah00000001", 1000003, _round(1, "posted", decided=900.0, posted=900.0)),
    ]
    line = _line(build_today(_inputs(rows), casework=True, finance=False).casework, "refund_grant")
    assert (line.families, line.items, line.amount) == (2, 2, 2500.0)
    assert line.request_ids == ["reqemma00000001", "reqliam00000001"]
    assert [n.label for n in line.next_up] == ["Emma Johnson", "Liam Garcia"]
    assert line.overdue is False


@pytest.mark.parametrize(
    ("today", "due_soon", "overdue"),
    [
        (date(2031, 9, 30), False, False),
        (date(2031, 10, 1), True, False),
        (date(2031, 10, 30), True, False),
        (date(2031, 10, 31), False, True),
    ],
)
def test_the_refund_line_is_due_soon_from_october_1_and_overdue_after_october_30(
    today: date, due_soon: bool, overdue: bool
) -> None:
    """Owner 2026-12-21: due soon lifts the line in the list for its last month without calling it overdue."""
    rows = [_refund_row("reqemma00000001", 1000001, 1500.0, "Emma Johnson")]
    line = _line(build_today(_inputs(rows, today=today), casework=True, finance=False).casework, "refund_grant")
    assert (line.due_soon, line.overdue) == (due_soon, overdue)


@pytest.mark.parametrize("today", [date(2031, 10, 1), date(2031, 10, 31)])
def test_a_refund_line_with_nothing_to_refund_is_neither(today: date) -> None:
    line = _line(build_today(_inputs([], today=today), casework=True, finance=False).casework, "refund_grant")
    assert (line.due_soon, line.overdue) == (False, False)


def test_the_refund_line_sits_after_to_reverse_the_other_money_owed_back_on_a_cancellation() -> None:
    assert CASEWORK_LINES.index("refund_grant") == CASEWORK_LINES.index("to_reverse") + 1


# --- after the Oct 15 rollover (finding 4) ---------------------------------------------------------------------------


class _LastSeason(TodayService):
    """Today with the season before it answered from `due`, each read counted."""

    def __init__(self, due: dict[str, RefundDue] | Exception, now: datetime, done: bool = False) -> None:
        async def is_done(year: int) -> bool:
            return done

        super().__init__(
            store=FakeDecisionsStore(),
            pricing=FakeRules(approved()),
            rules=_Drafts(None),
            grants=_Grants(_grants(year=YEAR + 1)),
            ledger=_Ledger(),
            clock=lambda: now,
            season_done=is_done,
        )
        self.due = due
        self.reads: list[int] = []

    async def _refunds_of(self, year: int) -> Mapping[str, RefundDue]:
        self.reads.append(year)
        if isinstance(self.due, Exception):
            raise self.due
        return self.due


DUE = {
    EMMA: RefundDue("Full-cost program", Decimal(1500), ("Session 2",)),
    LATER: RefundDue("Full-cost program", Decimal(1000), ("Session 2",)),
}
ROLLED = datetime(2027, 10, 15, 17, 0, tzinfo=UTC)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("now", "overdue"),
    [
        (ROLLED, False),
        (datetime(2027, 10, 30, 17, 0, tzinfo=UTC), False),
        (datetime(2027, 10, 31, 17, 0, tzinfo=UTC), True),
        (datetime(2028, 2, 1, 18, 0, tzinfo=UTC), True),  # late and still not refunded: it stays until it clears
    ],
)
async def test_the_new_seasons_today_still_says_last_seasons_refunds(now: datetime, overdue: bool) -> None:
    """The dashboard's season moves on Oct 15 and the refund is due Oct 30, so from then the new season's Today says
    what the old one still owes, until it clears."""
    service = _LastSeason(DUE, now)
    out = (await service.read(YEAR + 1, casework=True, finance=False)).last_season_refunds
    assert out is not None
    assert (out.year, out.refund_by, out.requests, out.amount, out.overdue) == (
        YEAR,
        date(YEAR, 10, 30),
        2,
        2500.0,
        overdue,
    )
    assert service.reads == [YEAR]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("year", "now", "casework", "done"),
    [
        (YEAR + 1, datetime(2027, 10, 14, 17, 0, tzinfo=UTC), True, False),  # before the rollover
        (YEAR, ROLLED, True, False),  # the season itself: its own line says it, and 2026 has none
        (YEAR + 1, ROLLED, False, False),  # only the people who work the line
        (YEAR + 1, ROLLED, True, True),  # closed: history
    ],
    ids=["before rollover", "its own season", "no casework", "closed"],
)
async def test_nothing_is_read_or_said_when_last_seasons_refunds_do_not_apply(
    year: int, now: datetime, casework: bool, done: bool
) -> None:
    service = _LastSeason(DUE, now, done=done)
    out = await service.read(year, casework=casework, finance=False, view=True)
    assert out.last_season_refunds is None
    assert service.reads == []


@pytest.mark.asyncio
@pytest.mark.parametrize("due", [{}, RuntimeError("last season could not be read")], ids=["none owed", "unreadable"])
async def test_none_owed_or_an_unreadable_last_season_drops_only_the_line(
    due: dict[str, RefundDue] | Exception,
) -> None:
    out = await _LastSeason(due, ROLLED).read(YEAR + 1, casework=True, finance=False)
    assert out.last_season_refunds is None
    assert out.casework is not None


@pytest.mark.asyncio
async def test_last_seasons_refunds_are_read_from_that_season_priced_as_its_own_today_does() -> None:
    line = _partner_line("1500", cancelled=True)

    class _Register(_Grants):
        async def read_with_rows(self, year: int) -> tuple[GrantsResponse, list[RegisterRow]]:
            grants, _ = await super().read_with_rows(year)
            return grants, [line]

    service = TodayService(
        store=_emma(),
        pricing=FakeRules(approved()),
        rules=_Drafts(None),
        grants=_Register(_grants(year=YEAR)),
        ledger=_Ledger(),
        clock=lambda: ROLLED,
    )
    assert await service._refunds_of(YEAR) == {EMMA: RefundDue("Full-cost program", Decimal(1500), ("Session 2",))}
