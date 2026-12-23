"""An ask counts from the day its registration was submitted, in West Coast days (owner, 2026-12-22).

"The aid amount should keep the [time] it was submitted/applied." A family can save a registration half-finished, amount
included, and submit it days later: CampMinder dates the amount when it was typed and the registration when it was
submitted. "My original point stands - pacific": the ask's day is its day in California, as the registration's already is.
"""

from __future__ import annotations

import pytest

from api.services.financial_aid_intake_types import ADDITION_SOURCE_REGISTRATION_ASK, AdditionRecord
from api.services.financial_aid_registration_ask import (
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskResult,
    ask_changes,
    registration_ask_additions,
)
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_registration_ask import (
    EMMA,
    JOHNSON,
    QUEST,
    SEASON_SESSIONS,
    SESSION_2,
    TASTE_1,
    _request,
    summer,
)


def _registered(
    session: int, day: str, *, seen: str = "", finished: str | None = None, status: int = 2
) -> AttendeeDates:
    """Submitted on `day` and approved ten days later, so only the registration day can match; `seen` is when the
    hourly sync first saw the registration. One first seen before `day` sat half-finished until then, unless `finished`
    says otherwise ("" for a registration that never did)."""
    approved = f"{day[:8]}{int(day[8:]) + 10:02d} 19:00:00.000Z"
    if finished is None:
        finished = f"{day} 21:00:00.000Z" if seen and seen[:10] < day else ""
    return AttendeeDates(
        EMMA, JOHNSON, session, status, f"{day} 00:00:00.000Z", approved, first_seen=seen, finished=finished
    )


def _run(
    *registrations: AttendeeDates, typed: str, covered: int = 0, then: tuple[float, str] | None = None
) -> RegistrationAskResult:
    """`then`: a later amount the family entered over the $900."""
    history = [AskHistoryRow(EMMA, 900.0, typed, created="0001")]
    if then is not None:
        history.append(AskHistoryRow(EMMA, *then, created="0002"))
    return registration_ask_additions(
        YEAR,
        fa_rows=[summer(EMMA, JOHNSON, "Not sure yet")],
        sessions=SEASON_SESSIONS,
        attendees=registrations,
        history=history,
        additions=[],
        requests=[_request(EMMA, covered, "active")] if covered else [],
    )


SEEN = "2026-11-11 17:00:00.000Z"  # 9:00 AM on the 11th in California


def test_an_amount_typed_while_the_registration_was_half_finished_is_that_registrations() -> None:
    found = _run(_registered(SESSION_2, "2026-11-15", seen=SEEN), typed="2026-11-11T18:20:00.000+00:00")
    (addition,) = found.additions
    assert (addition.session_cm_id, addition.ask) == (SESSION_2, 900.0)
    assert addition.reason == (
        "CampMinder registration ask $900, typed 2026-11-11 and submitted 2026-11-15 with this session's registration"
    )


def test_an_amount_typed_in_the_hour_before_the_sync_saw_the_registration_counts() -> None:
    assert _run(_registered(SESSION_2, "2026-11-15", seen=SEEN), typed="2026-11-11T16:02:00.000+00:00").additions
    early = _run(_registered(SESSION_2, "2026-11-15", seen=SEEN), typed="2026-11-11T15:30:00.000+00:00")
    assert not early.additions
    assert [(f.session_cm_id, f.predates) for f in early.unattributed] == [(SESSION_2, True)]


def test_a_registration_first_seen_after_it_was_submitted_reads_its_day_alone() -> None:
    late = _registered(SESSION_2, "2026-11-15", seen="2026-11-15 20:00:00.000Z")
    assert not _run(late, typed="2026-11-11T18:20:00.000+00:00").additions
    unknown = _registered(SESSION_2, "2026-11-15")
    assert not _run(unknown, typed="2026-11-11T18:20:00.000+00:00").additions


def test_a_registration_re_dated_by_a_bulk_approval_never_sat_half_finished() -> None:
    """Sent in on the 11th and approved in bulk on the 15th, which wrote over its day: an amount typed on the 13th was
    not typed on a half-finished form."""
    re_dated = _registered(SESSION_2, "2026-11-15", seen=SEEN, finished="")
    found = _run(re_dated, typed="2026-11-13T18:20:00.000+00:00")
    assert not found.additions
    assert [f.session_cm_id for f in found.unattributed] == [SESSION_2]


def test_an_amount_typed_after_a_half_finished_registration_was_sent_in_reads_its_day_alone() -> None:
    """Half-finished on the 11th, sent in on the 12th, then re-dated to the 20th: an amount typed on the 16th is late."""
    row = _registered(SESSION_2, "2026-11-20", seen=SEEN, finished="2026-11-12 21:00:00.000Z")
    assert _run(row, typed="2026-11-11T18:20:00.000+00:00").additions
    assert not _run(row, typed="2026-11-16T18:20:00.000+00:00").additions


def test_an_amount_dated_with_an_empty_date_matches_nothing() -> None:
    """CampMinder's empty date, year 1, has no Pacific day: it must not stop the whole season's run."""
    found = _run(_registered(SESSION_2, "2026-11-15"), typed="0001-01-01T00:00:00")
    assert (found.additions, found.ambiguous, found.unattributed) == ((), (), ())


@pytest.mark.parametrize("status", [2, 32, 512])
def test_a_changed_amount_is_shown_though_another_registration_sat_half_finished(status: int) -> None:
    """The change is shown, never applied, so a doubt shows it: hiding it would leave staff on the old amount."""
    request = AdditionRecord(
        id="add000000000001",
        year=YEAR,
        household_cm_id=JOHNSON,
        person_cm_id=EMMA,
        program_key="summer",
        session_cm_id=SESSION_2,
        ask=900.0,
        source=ADDITION_SOURCE_REGISTRATION_ASK,
        reason="",
        actor="",
    )
    history = [
        AskHistoryRow(EMMA, 900.0, "2026-10-01T18:00:00.000+00:00"),
        AskHistoryRow(EMMA, 600.0, "2026-11-12T18:20:00.000+00:00"),
    ]
    quest = _registered(QUEST, "2026-11-15", seen=SEEN, status=status)
    change = ask_changes([request], history, [_registered(SESSION_2, "2026-10-01"), quest])[request.id]
    assert (change.amount, change.changed_on) == (600.0, "2026-11-12")


def test_an_amount_typed_at_another_registration_while_this_one_sat_half_finished_is_still_a_guess() -> None:
    """Session 2 sat half-finished while Quest, which a request already covers, was submitted: it could be either's."""
    quest = _registered(QUEST, "2026-11-12", seen="2026-11-12 18:00:00.000Z")
    session_2 = _registered(SESSION_2, "2026-11-15", seen=SEEN)
    found = _run(quest, session_2, typed="2026-11-12T18:20:00.000+00:00", covered=QUEST)
    assert not found.additions
    assert [f.session_cm_id for f in found.ambiguous] == [SESSION_2]


def test_an_amount_cleared_before_the_registration_was_submitted_was_never_submitted() -> None:
    """The family typed $900, set it to $0 two days later, then submitted: they asked for nothing. The $900 was typed on
    this registration, so Form intake does not say it was for another session (`predates`)."""
    session_2 = _registered(SESSION_2, "2026-11-15", seen=SEEN)
    found = _run(session_2, typed="2026-11-11T18:20:00.000+00:00", then=(0.0, "2026-11-13T18:20:00.000+00:00"))
    assert not found.additions
    assert [(f.session_cm_id, f.predates) for f in found.unattributed] == [(SESSION_2, False)]


def test_an_amount_replaced_at_another_registration_before_this_one_was_submitted_makes_no_request() -> None:
    """$900 typed on the half-finished Session 2, then $1,200 the day Quest was submitted: the $1,200 could be either's,
    and the $900 was no longer the amount when Session 2 was submitted."""
    quest = _registered(QUEST, "2026-11-13", seen="2026-11-13 18:00:00.000Z")
    session_2 = _registered(SESSION_2, "2026-11-15", seen=SEEN)
    later = (1200.0, "2026-11-13T18:20:00.000+00:00")
    found = _run(quest, session_2, typed="2026-11-11T18:20:00.000+00:00", covered=QUEST, then=later)
    assert not found.additions
    assert [(f.session_cm_id, f.amount) for f in found.ambiguous] == [(SESSION_2, 1200.0)]


def test_the_last_amount_typed_while_it_was_half_finished_is_the_one_submitted() -> None:
    session_2 = _registered(SESSION_2, "2026-11-15", seen=SEEN)
    later = (1200.0, "2026-11-13T18:20:00.000+00:00")
    (addition,) = _run(session_2, typed="2026-11-11T18:20:00.000+00:00", then=later).additions
    assert addition.ask == 1200.0


def test_an_amount_changed_after_the_registration_was_submitted_leaves_what_was_submitted() -> None:
    session_2 = _registered(SESSION_2, "2026-11-15", seen=SEEN)
    later = (0.0, "2026-11-20T18:20:00.000+00:00")
    (addition,) = _run(session_2, typed="2026-11-11T18:20:00.000+00:00", then=later).additions
    assert addition.ask == 900.0


def test_the_asks_day_is_its_day_in_california() -> None:
    evening = "2026-11-14T05:57:00.000+00:00"  # 9:57 PM on the 13th
    assert _run(_registered(TASTE_1, "2026-11-12"), typed=evening).additions
    assert _run(_registered(TASTE_1, "2026-11-14"), typed=evening).additions
    two_days_on = _run(_registered(TASTE_1, "2026-11-15"), typed=evening)
    assert not two_days_on.additions
    assert [f.predates for f in two_days_on.unattributed] == [True]


def test_an_amount_typed_at_a_submitted_registration_keeps_its_plain_reason() -> None:
    (addition,) = _run(
        _registered(SESSION_2, "2026-11-12", seen="2026-11-12 18:00:00.000Z"), typed="2026-11-12T18:20:00.000+00:00"
    ).additions
    assert addition.reason == "CampMinder registration ask $900, typed 2026-11-12 at this session's registration"
