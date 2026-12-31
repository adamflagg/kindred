"""The Analytics Today routes (#3207 PR 8) pass the scope to the service and cache per camp day."""

from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.dependencies import metrics_cache
from api.utils.session_metrics import Picked
from bunking.auth_middleware import AuthUser
from bunking.camp_time import CAMP_TZ
from tests.unit.api.conftest import create_mock_attendee, create_mock_session


def _user() -> AuthUser:
    return AuthUser(username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=True)


@pytest.mark.asyncio
async def test_today_sessions_forwards_the_scope() -> None:
    from api.routers import metrics

    metrics_cache.invalidate_all()
    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.get_camp_today", return_value=date(2027, 2, 9)),
        patch("api.routers.metrics.TodayService") as svc_cls,
    ):
        svc = MagicMock()
        svc.session_fill = AsyncMock(return_value=MagicMock())
        svc_cls.return_value = svc
        await metrics.get_today_sessions(
            year=2027, session_types="main,ag", session_cm_id=[1000200], duration=None, whole_types=None, user=_user()
        )

    svc.session_fill.assert_awaited_once_with(2027, ["main", "ag"], picked=Picked(1000200), today=date(2027, 2, 9))


@pytest.mark.asyncio
async def test_today_recent_forwards_the_scope() -> None:
    from api.routers import metrics

    metrics_cache.invalidate_all()
    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.pacific_today", return_value=date(2027, 2, 9)),
        patch("api.routers.metrics.TodayService") as svc_cls,
    ):
        svc = MagicMock()
        svc.recent_signups = AsyncMock(return_value=MagicMock())
        svc_cls.return_value = svc
        await metrics.get_today_recent(
            year=2027, session_types=None, session_cm_id=None, duration=["2-week"], whole_types=None, user=_user()
        )

    svc.recent_signups.assert_awaited_once()
    args, kwargs = svc.recent_signups.await_args
    assert args[0] == 2027
    assert kwargs == {"picked": Picked(lengths="2-week"), "today": date(2027, 2, 9)}


@pytest.mark.asyncio
async def test_today_reads_are_cached_per_camp_day() -> None:
    """The same-point read and the 7-day window both move every camp day, so the day is in the key."""
    from api.routers import metrics

    metrics_cache.invalidate_all()
    calls: list[Any] = []

    async def fake_session_fill(year: int, *args: Any, **kwargs: Any) -> Any:
        calls.append(kwargs["today"])
        return MagicMock()

    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.TodayService") as svc_cls,
        patch("api.routers.metrics.get_camp_today") as today,
    ):
        svc_cls.return_value.session_fill = fake_session_fill
        today.return_value = date(2027, 2, 9)
        await metrics.get_today_sessions(
            year=2027, session_types=None, session_cm_id=None, duration=None, whole_types=None, user=_user()
        )
        await metrics.get_today_sessions(
            year=2027, session_types=None, session_cm_id=None, duration=None, whole_types=None, user=_user()
        )
        today.return_value = date(2027, 2, 10)
        await metrics.get_today_sessions(
            year=2027, session_types=None, session_cm_id=None, duration=None, whole_types=None, user=_user()
        )

    assert calls == [date(2027, 2, 9), date(2027, 2, 10)]


def _repo() -> MagicMock:
    """One camper enrolled Monday at 3 pm, one this morning (Tuesday) at 7 am, and one waitlisted at 7:30 am."""
    session = create_mock_session(1000200, "Session 2", year=2027)
    enrolled = [
        create_mock_attendee(
            pid,
            1000200,
            year=2027,
            gender="F",
            session=session,
            first_name=first,
            last_name=last,
            enrollment_date=at.astimezone(UTC).isoformat(),
        )
        for pid, first, last, at in (
            (1000001, "Quiana", "Voss", datetime(2027, 2, 8, 15, tzinfo=CAMP_TZ)),
            (1000003, "Bianca", "Quesada", datetime(2027, 2, 9, 7, tzinfo=CAMP_TZ)),
        )
    ]
    joined = MagicMock(
        person_id=1000004,
        old_status="applied",
        new_status="waitlisted",
        detected_at=datetime(2027, 2, 9, 7, 30, tzinfo=CAMP_TZ).astimezone(UTC).isoformat(),
        expand={"session": session},
    )
    repo = MagicMock()
    repo.fetch_sessions = AsyncMock(return_value={1000200: session})
    repo.fetch_attendees_with_persons = AsyncMock(
        side_effect=lambda year, status_filter: enrolled if status_filter == "enrolled" else []
    )
    repo.fetch_status_history = AsyncMock(return_value=[joined])
    return repo


@pytest.mark.asyncio
@pytest.mark.parametrize("clock", ["00:05", "08:10", "09:10", "23:50"])
async def test_newly_enrolled_calls_the_calendar_day_today_at_any_hour(clock: str) -> None:
    """A line's day is the calendar day in California, so "today" is too. The camp day (9 am to 9 am) is not used
    here: before 9 it called Monday's enrollments "today" and left this morning's out (bug 76)."""
    from api.routers import metrics

    now = datetime.fromisoformat(f"2027-02-09T{clock}").replace(tzinfo=CAMP_TZ).astimezone(UTC)
    camp_day = (now.astimezone(CAMP_TZ) - timedelta(hours=9)).date()
    metrics_cache.invalidate_all()
    with (
        patch("api.routers.metrics._create_repository", return_value=_repo()),
        patch("api.routers.metrics.get_camp_today", return_value=camp_day),
        patch("bunking.camp_time._utcnow", return_value=now),
    ):
        card = await metrics.get_today_recent(
            year=2027, session_types="main,ag", session_cm_id=None, duration=None, whole_types=None, user=_user()
        )
    metrics_cache.invalidate_all()

    assert (card.since, card.today) == ("2027-02-03", "2027-02-09")
    assert [(line.first_name, line.day == card.today) for line in card.lines] == [("Bianca", True), ("Quiana", False)]
    assert (card.enrollments, card.waitlist_joins) == (2, 1)
