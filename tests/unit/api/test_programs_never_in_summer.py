"""No weekend or Bay Area program is in a summer number (#3696, #2435): every summer page answers the same, to the
last field, whether or not the season has them. Forecast's two sections are the only place that shows them."""

from collections.abc import Awaitable, Callable
from datetime import timedelta
from decimal import Decimal
from typing import Any

import pytest

from api.services.cancellation_service import CancellationService
from api.services.day1_service import Day1Service
from api.services.forecast_programs import ForecastProgramsService
from api.services.forecast_service import ForecastService
from api.services.historical_service import HistoricalService
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import DEFAULT_SUMMER_SESSION_TYPES, DISPLAY_SESSION_TYPES
from tests.unit.api.conftest import wire_session_lineages
from tests.unit.api.test_enrolled_agreement import _season as summer_season
from tests.unit.api.test_enrolled_agreement import _served
from tests.unit.api.test_velocity_enrolled import LINEAGES, SESSIONS, STARTS, _app
from tests.unit.api.test_velocity_enrolled import _season as sessions_of

SUMMER = list(DISPLAY_SESSION_TYPES)
WEEKEND, ADULT_REG, GROWN_UPS, RETREAT, COHORT, CLASS = 4001, 4101, 5001, 6001, 7001, 8001
OUTSIDE = (
    # Two of them in the middle of summer, so no date rule alone can be what keeps them out
    (WEEKEND, "Family Camp 1", "family", "06-25", "06-28", None),
    (ADULT_REG, "Adult Reg: Family Camp 1", "family_adult", "06-25", "06-28", WEEKEND),
    (GROWN_UPS, "Autumn Adult Weekend", "adult", "10-14", "10-17", None),
    (RETREAT, "Teen Retreat", "teen", "07-05", "07-10", None),
    (COHORT, "B*Mitzvah Year 1", "bmitzvah", "08-28", "12-28", None),
    (CLASS, "Hebrew 1", "hebrew", "10-08", "12-03", None),
)


def _outsiders(year: int) -> list[Any]:
    """In each program: a summer camper (an adult on the Adult Reg), someone new, someone waiting and someone who left."""
    apps = []
    for i, (sid, *_rest) in enumerate(OUTSIDE):
        new = 100 + 10 * i
        apps += [
            _app(new + 3 if sid == ADULT_REG else 1, 0, 1, sid=sid, year=year),
            _app(new, 0, 1, sid=sid, year=year, gender="M"),
            _app(new + 1, 0, sid=sid, year=year, status_id=8),
            _app(new + 2, 0, 2, sid=sid, year=year, status_id=32),
        ]
    sessions = sessions_of(year, *OUTSIDE)
    for app in apps:
        app.expand["session"] = sessions[app.expand["session"].cm_id]
    return apps


def _repo(*, with_programs: bool) -> Any:
    records = {
        year: summer_season(year) + (_outsiders(year) if with_programs else []) for year in STARTS if year > 2025
    }
    repo = _served(records)
    seasons = {
        year: {**sessions, **(sessions_of(year, *OUTSIDE) if with_programs else {})}
        for year, sessions in SESSIONS.items()
    }
    repo.fetch_sessions.side_effect = lambda year, session_types=None: {
        sid: s for sid, s in seasons.get(year, {}).items() if session_types is None or s.session_type in session_types
    }
    repo.has_pre_anchor_enrollments.return_value = False
    repo.fetch_total_adults_answers.return_value = {}
    repo.fetch_additional_adults_answers.return_value = {}
    repo.fetch_family_camp_adult_names.return_value = {}
    repo.fetch_billed_infants.return_value = set()
    repo.fetch_family_rates.return_value = {}
    if with_programs:
        repo.fetch_budget_config.return_value = {sid: {"participant_goal": 50} for sid, *_rest in OUTSIDE} | {
            "type:hebrew": {"participant_goal": 50}
        }
        repo.fetch_session_prices.return_value = {sid: Decimal(700) for sid, *_rest in OUTSIDE}
    wire_session_lineages(repo, seasons, LINEAGES)
    return repo


TODAY = STARTS[2027] + timedelta(days=21)
Page = Callable[[Any, list[str]], Awaitable[Any]]
PAGES: dict[str, Page] = {
    "today": lambda repo, types: TodayService(repo).session_fill(2027, types, today=TODAY),
    "today_recent": lambda repo, types: TodayService(repo).recent_signups(2027, types, today=TODAY),
    "overview": lambda repo, types: RegistrationService(repo).calculate_registration(2027, types, today=TODAY),
    "overview_last_year": lambda repo, types: RegistrationService(repo).calculate_registration(
        2026, types, same_point_of=2027, today=TODAY
    ),
    "forecast": lambda repo, types: ForecastService(repo).calculate_forecast(2027, types, today=TODAY),
    "forecast_past_day": lambda repo, types: ForecastService(repo).calculate_forecast(
        2027, types, day_offset=5, today=TODAY
    ),
    "velocity": lambda repo, types: VelocityService(repo).get_velocity(
        2027, compare_years=[2026], session_types=types, today=TODAY
    ),
    "day1": lambda repo, types: Day1Service(repo).get_day1(2027, types),
    "waitlist": lambda repo, types: WaitlistService(repo).calculate_waitlist(2027, types),
    "cancellations": lambda repo, types: CancellationService(repo).calculate_cancellations(2027, types, today=TODAY),
    "retention": lambda repo, types: RetentionService(repo).calculate_retention(2026, 2027, types, today=TODAY),
    "retention_of_every_type": lambda repo, _: RetentionService(repo).calculate_retention(
        2026, 2027, None, today=TODAY
    ),
    "retention_trends": lambda repo, types: RetentionTrendsService(repo).calculate_retention_trends(
        2027, session_types=types, today=TODAY
    ),
    "trends_overview": lambda repo, types: HistoricalService(repo).calculate_historical_trends([2026, 2027], types),
}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "types", [SUMMER, list(DEFAULT_SUMMER_SESSION_TYPES)], ids=["the whole picker", "a request that names no types"]
)
@pytest.mark.parametrize("page", PAGES)
async def test_a_summer_page_is_the_same_with_and_without_them(page: str, types: list[str]) -> None:
    without, beside = [await PAGES[page](_repo(with_programs=there), types) for there in (False, True)]
    assert beside.model_dump() == without.model_dump()


@pytest.mark.asyncio
async def test_and_forecasts_two_sections_do_show_them() -> None:
    """The check above would pass on people no page can see."""
    repo = _repo(with_programs=True)
    summer = await ForecastService(repo).calculate_forecast(2027, SUMMER, today=TODAY)
    page = await ForecastProgramsService(repo).calculate_programs(2027, summer=summer, today=TODAY)
    # Two children and the two adults on their own; two in every other program
    assert {r.name: r.enrolled for r in [*page.weekend.rows, *page.bay_area.rows]} == {
        "Family Camp 1": 4,
        "Autumn Adult Weekend": 2,
        "Teen Retreat": 2,
        "B*Mitzvah Year 1": 2,
        "Hebrew": 2,
    }
    assert page.all_programs.enrolled == summer.grand_total.enrolled + 12
