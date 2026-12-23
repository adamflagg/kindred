"""An ask counts from the day its registration was submitted, in West Coast days (owner, 2026-12-22).

"The aid amount should keep the [time] it was submitted/applied." A family can save a registration half-finished, amount
included, and submit it days later: CampMinder dates the amount when it was typed and the registration when it was
submitted. "My original point stands - pacific": the ask's day is its day in California, as the registration's already is.
"""

from __future__ import annotations

from api.services.financial_aid_registration_ask import (
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskResult,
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


def _registered(session: int, day: str, *, seen: str = "", status: int = 2) -> AttendeeDates:
    """Submitted on `day` and approved ten days later, so only the registration day can match; `seen` is when the
    hourly sync first saw the registration, half-finished or not."""
    approved = f"{day[:8]}{int(day[8:]) + 10:02d} 19:00:00.000Z"
    return AttendeeDates(EMMA, JOHNSON, session, status, f"{day} 00:00:00.000Z", approved, first_seen=seen)


def _run(*registrations: AttendeeDates, typed: str, covered: int = 0) -> RegistrationAskResult:
    return registration_ask_additions(
        YEAR,
        fa_rows=[summer(EMMA, JOHNSON, "Not sure yet")],
        sessions=SEASON_SESSIONS,
        attendees=registrations,
        history=[AskHistoryRow(EMMA, 900.0, typed)],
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


def test_an_amount_typed_at_another_registration_while_this_one_sat_half_finished_is_still_a_guess() -> None:
    """Session 2 sat half-finished while Quest, which a request already covers, was submitted: it could be either's."""
    quest = _registered(QUEST, "2026-11-12", seen="2026-11-12 18:00:00.000Z")
    session_2 = _registered(SESSION_2, "2026-11-15", seen=SEEN)
    found = _run(quest, session_2, typed="2026-11-12T18:20:00.000+00:00", covered=QUEST)
    assert not found.additions
    assert [f.session_cm_id for f in found.ambiguous] == [SESSION_2]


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
