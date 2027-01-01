"""Velocity and forecast read the camp day (velocity's partial week, forecast's week-relative point), so their
cached responses are keyed by it. Since the sync notify stopped clearing metrics_cache on jobs that write no metrics table,
a sync no longer clears them at the 9 a.m. camp-day boundary by accident."""

from datetime import date
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

from api.dependencies import metrics_cache
from bunking.auth_middleware import AuthUser


def _user() -> AuthUser:
    return AuthUser(username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=True)


async def _velocity(metrics: Any) -> Any:
    return await metrics.get_velocity(
        year=2027,
        compare_years=None,
        session_cm_id=None,
        session_types=None,
        split_by_gender=False,
        gender_basis="field",
        metric="enrollment",
        duration=None,
        whole_types=None,
        user=_user(),
    )


async def _forecast(metrics: Any, opening: str | None = None, day_offset: int | None = None) -> Any:
    return await metrics.get_forecast(
        year=2027,
        session_types=None,
        session_cm_id=None,
        day_offset=day_offset,
        opening=opening,
        duration=None,
        whole_types=None,
        user=_user(),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("read", "service", "method"),
    [
        (_velocity, "VelocityService", "get_velocity"),
        (_forecast, "ForecastService", "calculate_forecast"),
    ],
)
async def test_a_new_camp_day_is_a_new_cache_entry_computed_for_that_day(read: Any, service: str, method: str) -> None:
    from api.routers import metrics

    metrics_cache.invalidate_all()
    days = iter([date(2027, 2, 9), date(2027, 2, 9), date(2027, 2, 10)])
    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.get_camp_today", side_effect=lambda: next(days)),
        patch(f"api.routers.metrics.{service}") as svc_cls,
    ):
        svc = MagicMock()
        setattr(svc, method, AsyncMock(side_effect=lambda *a, **kw: MagicMock()))
        svc_cls.return_value = svc
        await read(metrics)
        await read(metrics)  # same camp day: served from the cache
        await read(metrics)  # the next camp day: computed again
    calls = getattr(svc, method).await_args_list
    assert [c.kwargs["today"] for c in calls] == [date(2027, 2, 9), date(2027, 2, 10)]
    metrics_cache.invalidate_all()


@pytest.mark.asyncio
async def test_forecasts_day_one_of_each_opening_is_its_own_cache_entry() -> None:
    from api.routers import metrics

    metrics_cache.invalidate_all()
    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.get_camp_today", return_value=date(2027, 2, 9)),
        patch("api.routers.metrics.ForecastService") as svc_cls,
    ):
        svc_cls.return_value.calculate_forecast = AsyncMock(side_effect=lambda **kw: kw["opening"])
        read = [await _forecast(metrics, opening) for opening in (None, "priority", "early", "early")]
        calls = svc_cls.return_value.calculate_forecast.await_count
    assert read == [None, "priority", "early", "early"]
    assert calls == 3
    metrics_cache.invalidate_all()


@pytest.mark.asyncio
async def test_forecast_reads_a_day_or_an_opening_never_both() -> None:
    from api.routers import metrics

    with pytest.raises(HTTPException) as refused:
        await _forecast(metrics, opening="early", day_offset=6)
    assert refused.value.status_code == 422


async def _programs(metrics: Any, opening: str | None = None, day_offset: int | None = None) -> Any:
    return await metrics.get_forecast_programs(year=2027, day_offset=day_offset, opening=opening, user=_user())


@pytest.mark.asyncio
async def test_forecasts_programs_add_to_the_summer_forecast_the_page_already_read() -> None:
    """The page asks for both: summer is worked out once, for the whole of summer and on the same day."""
    from api.routers import metrics

    metrics_cache.invalidate_all()
    summer = MagicMock()
    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.get_camp_today", return_value=date(2027, 2, 9)),
        patch("api.routers.metrics.ForecastService") as forecast,
        patch("api.routers.metrics.ForecastProgramsService") as programs,
    ):
        forecast.return_value.calculate_forecast = AsyncMock(return_value=summer)
        programs.return_value.calculate_programs = AsyncMock(side_effect=lambda *a, **kw: MagicMock())
        await metrics.get_forecast(
            year=2027,
            session_types="main,embedded,ag,quest,scit,tli",
            session_cm_id=None,
            day_offset=20,
            opening=None,
            duration=None,
            whole_types=None,
            user=_user(),
        )
        first = await _programs(metrics, day_offset=20)
        assert await _programs(metrics, day_offset=20) is first
        await _programs(metrics, day_offset=27)

        summers = [c.kwargs for c in forecast.return_value.calculate_forecast.await_args_list]
        asked = [c.kwargs for c in programs.return_value.calculate_programs.await_args_list]
    assert [(s["day_offset"], s["session_types"]) for s in summers] == [
        (day, ["main", "embedded", "ag", "quest", "scit", "tli"]) for day in (20, 27)
    ]
    assert [(a["day_offset"], a["summer"], a["today"]) for a in asked] == [
        (day, summer, date(2027, 2, 9)) for day in (20, 27)
    ]
    metrics_cache.invalidate_all()


@pytest.mark.asyncio
async def test_forecasts_programs_read_a_day_or_an_opening_never_both() -> None:
    from api.routers import metrics

    with pytest.raises(HTTPException) as refused:
        await _programs(metrics, opening="early", day_offset=6)
    assert refused.value.status_code == 422
