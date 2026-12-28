"""The campers behind a Cancellations card show the registration day the page itself counts from (question 254).

The page takes the day applied from ``CancellationService.applied_days``. Its lists, and so their CSV, showed CampMinder's
own date, which the bulk cancellations of 2020 and 2021 wrote over with the day camp cancelled.
"""

from collections import Counter
from datetime import date
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.metrics import DrilldownAttendee
from api.services.cancellation_service import CANCELLED_STATUSES, CancellationService
from api.services.drilldown_service import DrilldownService
from api.utils.session_metrics import Picked
from tests.unit.api.test_velocity_enrolled import AG, CAMP, S1, S2, SESSIONS, _app, _on, _repo

CANCELLED, WITHDRAWN = 32, 256
OLDER, LIVE = 2026, 2027  # in LIVE the sync was already running when registration opened

Days = dict[int, str | None]


def _seen(record: Any, day: int) -> Any:
    """The same record, first seen by the sync at noon on this day of its season."""
    record.created = f"{_on(day, record.year)} 20:00:00.000Z"
    return record


def _older_season() -> list[Any]:
    def app(pid: int, *days: int, **kind: Any) -> Any:
        return _app(pid, *days, year=OLDER, **kind)

    return [
        app(1, 190, 190, status_id=CANCELLED),  # the bulk cancellation wrote over the day applied; charged on day 10
        app(2, 20, 60, status_id=CANCELLED),  # a bulk approval wrote over it; the form says day 18
        app(3, 5, 40, status_id=WITHDRAWN),  # CampMinder's own date is right
        app(4, 190, 190, status_id=CANCELLED),  # left two sessions, charged for each on its own day
        app(4, 190, 190, sid=S2, status_id=CANCELLED),
        app(5, 190, 190, status_id=CANCELLED),  # left Session 1 and still comes to Session 2
        app(5, 3, sid=S2),
        app(6, 100, 120, sid=AG),  # withdrew and came back
        app(7, 30),  # never left: on no list here
    ]


OLDER_CHARGES = {(1, S1): 10, (4, S1): 40, (4, S2): 80, (5, S1): 3, (6, AG): 50, (7, S1): 2}
OLDER_FORMS = {2: [f"{_on(18, OLDER)} 20:00:00.000Z"]}
OLDER_DAYS: Days = {1: _on(10, OLDER), 2: _on(18, OLDER), 3: _on(5, OLDER), 4: _on(40, OLDER), 5: _on(3, OLDER)}


def _live_season() -> list[Any]:
    return [
        _seen(_app(1, 20, 60, status_id=CANCELLED), 18),  # the sync saw it two days before CampMinder's date
        _seen(_app(2, 2, 60, sid=S2, status_id=CANCELLED), 2),  # started on day 2, sent in on day 20
        _seen(_app(6, 9, 70), 9),  # withdrew and came back
        _seen(_app(7, 0), -5),
    ]


LIVE_SENT_IN = {(2, S2): f"{_on(20, LIVE)} 20:00:00.000Z"}
LIVE_DAYS: Days = {1: _on(18, LIVE), 2: _on(20, LIVE)}


def _served() -> AsyncMock:
    seasons = {OLDER: _older_season(), LIVE: _live_season()}
    for year, records in seasons.items():
        for record in records:  # a list also reads each session's name and type
            record.expand["session"] = SESSIONS[year][record.expand["session"].cm_id]
    repo = _repo(seasons, {OLDER: OLDER_CHARGES})
    before = {1: "enrolled", 2: "waitlisted", 3: "applied", 4: "incomplete", 5: "enrolled"}

    def change(record: Any, old: str) -> Any:
        return SimpleNamespace(
            person_id=record.person_id,
            old_status=old,
            new_status=record.status,
            detected_at="",
            expand=record.expand,
        )

    changes = {
        year: [change(r, before[r.person_id]) for r in records if r.status in CANCELLED_STATUSES]
        + [change(r, "withdrawn") for r in records if r.person_id == 6]
        for year, records in seasons.items()
    }
    repo.fetch_status_history.side_effect = lambda year, old_status=None, new_statuses=(): [
        c for c in changes[year] if old_status in (None, c.old_status) and c.new_status in new_statuses
    ]
    repo.fetch_application_times.side_effect = lambda year: OLDER_FORMS if year == OLDER else {}
    repo.fetch_sent_in_times.side_effect = lambda year: LIVE_SENT_IN if year == LIVE else {}
    repo.fetch_persons.return_value = {
        pid: SimpleNamespace(
            cm_id=pid,
            first_name="Pilar",
            last_name="Birdsong",
            grade=5,
            gender="F",
            gender_identity_name="",
            gender_identity_write_in="",
            years_at_camp=1,
        )
        for pid in range(1, 8)
    }
    repo.fetch_drilldown_households.return_value = {}
    return repo


async def _list(
    year: int, breakdown: str, value: str = "true", statuses: list[str] = CANCELLED_STATUSES, picked: Picked = Picked()
) -> list[DrilldownAttendee]:
    return await DrilldownService(_served()).get_attendees_for_breakdown(
        year, breakdown, value, session_types=CAMP, status_filter=statuses, picked=picked
    )


def _days(rows: list[DrilldownAttendee]) -> Days:
    return {row.person_id: row.effective_date for row in rows}


def _of(days: Days, *people: int) -> Days:
    return {pid: days[pid] for pid in people}


@pytest.mark.asyncio
class TestEveryListOfThePage:
    @pytest.mark.parametrize(
        ("year", "breakdown", "value", "expected"),
        [
            (OLDER, "cancellation_total", "all", OLDER_DAYS),
            (OLDER, "cancellation_total", str(S1), OLDER_DAYS),
            (OLDER, "cancellation_total", str(S2), {4: _on(80, OLDER)}),
            (OLDER, "cancellation_was_enrolled", "true", _of(OLDER_DAYS, 1, 5)),
            (OLDER, "cancellation_was_waitlisted", "true", _of(OLDER_DAYS, 2)),
            (OLDER, "cancellation_was_applied", "true", _of(OLDER_DAYS, 3)),
            (OLDER, "cancellation_other_prior", "true", _of(OLDER_DAYS, 4)),
            (OLDER, "cancellation_has_other_sessions", "true", _of(OLDER_DAYS, 5)),
            (OLDER, "cancellation_no_other_sessions", "true", _of(OLDER_DAYS, 1, 2, 3, 4)),
            (OLDER, "cancellation_re_enrolled", "true", {6: _on(50, OLDER)}),
            (OLDER, "grade", "5", OLDER_DAYS),
            (OLDER, "gender", "Girl/woman", OLDER_DAYS),
            (OLDER, "session", str(S2), {4: _on(80, OLDER)}),
            (LIVE, "cancellation_total", "all", LIVE_DAYS),
            (LIVE, "cancellation_total", str(S2), _of(LIVE_DAYS, 2)),
            (LIVE, "cancellation_no_other_sessions", "true", LIVE_DAYS),
            (LIVE, "grade", "5", LIVE_DAYS),
        ],
    )
    async def test_its_registered_day_is_the_pages(self, year: int, breakdown: str, value: str, expected: Days) -> None:
        assert _days(await _list(year, breakdown, value)) == expected

    @pytest.mark.parametrize("year", [OLDER, LIVE])
    @pytest.mark.parametrize("picked", [Picked(), Picked(S1), Picked(S2)])
    async def test_the_campers_add_up_to_the_card_and_to_its_registration_months(
        self, year: int, picked: Picked
    ) -> None:
        page = await CancellationService(_served()).calculate_cancellations(year, CAMP, picked)
        rows = await _list(year, "cancellation_total", "all", picked=picked)
        assert len(rows) == page.total_cancelled > 0
        months = Counter(date.fromisoformat(str(r.effective_date)).strftime("%b %Y") for r in rows)
        assert months == {m.month: m.count for m in page.by_registration_month}

    async def test_overviews_cancelled_card_opens_the_same_days(self) -> None:
        rows = await _list(OLDER, "cancellation_total", "all", ["cancelled"])
        assert _days(rows) == _of(OLDER_DAYS, 1, 2, 4, 5)

    @pytest.mark.parametrize("breakdown", ["cancellation_total", "grade"])
    async def test_each_session_of_a_camper_shows_its_own_day(self, breakdown: str) -> None:
        rows = await _list(OLDER, breakdown, "all" if breakdown == "cancellation_total" else "5")
        (both,) = [r for r in rows if r.person_id == 4]
        assert {s.session_cm_id: s.effective_date for s in both.sessions} == {S1: _on(40, OLDER), S2: _on(80, OLDER)}

    async def test_the_day_cancelled_does_not_move(self) -> None:
        rows = await _list(OLDER, "cancellation_total", "all")
        assert {r.person_id: r.enrollment_date for r in rows}[1] == f"{_on(190, OLDER)} 20:00:00.000Z"


@pytest.mark.asyncio
async def test_a_failed_read_of_the_charges_is_an_error_as_on_the_page() -> None:
    repo = _served()
    repo.fetch_first_charges.side_effect = RuntimeError("charges unavailable")
    with pytest.raises(RuntimeError, match="charges unavailable"):
        await DrilldownService(repo).get_attendees_for_breakdown(
            OLDER, "cancellation_total", "all", session_types=CAMP, status_filter=CANCELLED_STATUSES
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("breakdown", ["cancellation_was_applied", "cancellation_re_enrolled"])
async def test_a_list_with_nobody_on_it_needs_no_charges(breakdown: str) -> None:
    """Others in the season cancelled or are enrolled, but none of them is on this list."""
    repo = _served()
    repo.fetch_status_history.side_effect = lambda year, old_status=None, new_statuses=(): []
    repo.fetch_first_charges.side_effect = RuntimeError("charges unavailable")
    rows = await DrilldownService(repo).get_attendees_for_breakdown(
        OLDER, breakdown, "true", session_types=CAMP, status_filter=CANCELLED_STATUSES
    )
    assert rows == []


@pytest.mark.asyncio
async def test_a_list_of_enrolled_campers_from_another_page_is_as_it_was() -> None:
    assert _days(await _list(OLDER, "grade", "5", ["enrolled"])) == {
        5: _on(3, OLDER),
        6: _on(100, OLDER),
        7: _on(30, OLDER),
    }
