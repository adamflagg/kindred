"""The /registration/day1 route passes the session pick and duration to the service (#3208)."""

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.dependencies import metrics_cache
from api.utils.session_metrics import Picked
from bunking.auth_middleware import AuthUser


def _user() -> AuthUser:
    return AuthUser(username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=True)


@pytest.mark.asyncio
async def test_day1_route_forwards_session_cm_id_and_duration() -> None:
    from api.routers import metrics

    metrics_cache.invalidate_all()
    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.Day1Service") as svc_cls,
    ):
        svc = MagicMock()
        svc.get_day1 = AsyncMock(return_value=MagicMock())
        svc_cls.return_value = svc

        await metrics.get_day1(
            year=2026, session_types="main,ag", session_cm_id=[1000802], duration=None, whole_types=None, user=_user()
        )

    # The camp day the cache key holds is the one the service reads (test_metrics_day_keyed_cache.py).
    svc.get_day1.assert_awaited_once_with(2026, session_types=["main", "ag"], picked=Picked(1000802))


@pytest.mark.asyncio
async def test_day1_route_cache_key_distinguishes_session_and_duration() -> None:
    from api.routers import metrics

    metrics_cache.invalidate_all()
    calls: list[dict[str, Any]] = []

    async def fake_get_day1(year, **kw):
        calls.append(kw)
        return MagicMock()

    with (
        patch("api.routers.metrics._create_repository", return_value=object()),
        patch("api.routers.metrics.Day1Service") as svc_cls,
    ):
        svc_cls.return_value.get_day1 = fake_get_day1
        await metrics.get_day1(
            year=2026, session_types=None, session_cm_id=[1], duration=None, whole_types=None, user=_user()
        )
        await metrics.get_day1(
            year=2026, session_types=None, session_cm_id=[2], duration=None, whole_types=None, user=_user()
        )
        await metrics.get_day1(
            year=2026, session_types=None, session_cm_id=None, duration=["1-week"], whole_types=None, user=_user()
        )

    assert len(calls) == 3
