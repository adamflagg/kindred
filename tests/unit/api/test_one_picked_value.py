"""What is picked on an Analytics page is one value (``Picked``), from the address to the sessions it counts.

Every Analytics route reads its address into one ``Picked`` and hands that over; no service takes a session, a length or
the season of a pick in a way of its own. What a pick counts is worked out in ``season_pairing`` alone.
"""

import inspect
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api.dependencies import metrics_cache
from api.routers import geo, metrics, session_availability
from api.services.cancellation_service import CancellationService
from api.services.day1_service import Day1Service
from api.services.drilldown_service import DrilldownService
from api.services.forecast_service import ForecastService
from api.services.geo_service import GeoService
from api.services.historical_service import HistoricalService
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from api.services.season_pairing import picked_in_its_season, scope_across_seasons
from api.services.session_availability_service import SessionAvailabilityService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import Picked
from api.utils.validators import read_picked
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.session_lineage import LineageRow, SessionLineages

METRICS = "/api/metrics"
GEO = "/api/geo"

# Each answer that takes a pick: its address, what the address needs besides the pick, and who works it out
ANSWERS: list[tuple[str, dict[str, Any], type, str]] = [
    (f"{METRICS}/retention", {"base_year": 2026, "compare_year": 2027}, RetentionService, "calculate_retention"),
    (f"{METRICS}/registration", {"year": 2027}, RegistrationService, "calculate_registration"),
    (f"{METRICS}/historical", {"years": "2026,2027"}, HistoricalService, "calculate_historical_trends"),
    (f"{METRICS}/retention-trends", {"current_year": 2027}, RetentionTrendsService, "calculate_retention_trends"),
    (f"{METRICS}/waitlist", {"year": 2027}, WaitlistService, "calculate_waitlist"),
    (f"{METRICS}/cancellations", {"year": 2027}, CancellationService, "calculate_cancellations"),
    (
        f"{METRICS}/drilldown",
        {"year": 2027, "breakdown_type": "city", "breakdown_value": "Ambervale"},
        DrilldownService,
        "get_attendees_for_breakdown",
    ),
    (f"{METRICS}/velocity", {"year": 2027}, VelocityService, "get_velocity"),
    (f"{METRICS}/forecast", {"year": 2027}, ForecastService, "calculate_forecast"),
    (f"{METRICS}/today/sessions", {"year": 2027}, TodayService, "session_fill"),
    (f"{METRICS}/today/recent", {"year": 2027}, TodayService, "recent_signups"),
    (f"{METRICS}/registration/day1", {"year": 2027}, Day1Service, "get_day1"),
    (f"{METRICS}/session-availability", {"year": 2027}, SessionAvailabilityService, "calculate_availability"),
    (f"{GEO}/gaps", {"category": "city", "year": 2027}, GeoService, "get_gaps"),
    (f"{GEO}/canonicals", {"category": "city", "year": 2027}, GeoService, "search_canonicals"),
    (f"{GEO}/canonicals/Ambervale/sources", {"category": "city", "year": 2027}, GeoService, "get_sources"),
]
IDS = [path.removeprefix("/api/").removeprefix("metrics/") for path, *_ in ANSWERS]
SIGNATURES = {path: inspect.signature(getattr(service, method)) for path, _needs, service, method in ANSWERS}
TAKES_ALL_PARTS = {f"{METRICS}/registration", f"{METRICS}/drilldown"}
TAKES_PICKED_IN = TAKES_ALL_PARTS | {f"{METRICS}/{page}" for page in ("retention", "waitlist", "cancellations")}


class _AskedError(Exception):
    """Ends a request once the service was asked: what it was asked is all these tests read."""


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    app = FastAPI()
    for router in (metrics.router, session_availability.router, geo.router):
        app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser("staff", "test@example.com", "Staff", [], True)
    for module in (metrics, session_availability):
        monkeypatch.setattr(module, "_create_repository", object)
    metrics_cache.invalidate_all()
    return TestClient(app)


@pytest.fixture
def asked(monkeypatch: pytest.MonkeyPatch, client: TestClient) -> Callable[..., dict[str, Any]]:
    """What a service is asked, by argument name, when its address is opened."""

    def ask(answer: tuple[str, dict[str, Any], type, str], **pick: Any) -> dict[str, Any]:
        path, needs, service, method = answer
        seen: dict[str, Any] = {}

        async def stand_in(*args: Any, **kwargs: Any) -> None:
            seen.update(SIGNATURES[path].bind(*args, **kwargs).arguments)
            raise _AskedError

        monkeypatch.setattr(service, method, stand_in)
        with pytest.raises(_AskedError):
            client.get(path, params={**needs, **pick})
        return seen

    return ask


@pytest.mark.parametrize("answer", ANSWERS, ids=IDS)
def test_every_answer_gets_what_is_picked_as_one_value(
    answer: tuple[str, dict[str, Any], type, str], asked: Callable[..., dict[str, Any]]
) -> None:
    assert asked(answer).get("picked") == Picked()
    assert asked(answer, session_cm_id=1002)["picked"] == Picked(sessions=1002)
    assert asked(answer, duration="3-week")["picked"] == Picked(lengths="3-week")
    if answer[0] in TAKES_PICKED_IN:
        assert asked(answer, session_cm_id=1002, picked_in=2025)["picked"] == Picked(1002, picked_in=2025)
    if answer[0] in TAKES_ALL_PARTS:
        assert asked(answer, session_cm_id=1002, all_parts=True)["picked"] == Picked(1002, all_parts=True)


@pytest.mark.parametrize("answer", ANSWERS, ids=IDS)
def test_no_answer_takes_part_of_a_pick_beside_it(answer: tuple[str, dict[str, Any], type, str]) -> None:
    takes = SIGNATURES[answer[0]].parameters
    assert "picked" in takes
    assert not {"session_cm_id", "duration", "whole_types", "picked_in", "all_parts"} & takes.keys()


@pytest.mark.parametrize("answer", ANSWERS, ids=IDS)
def test_a_session_and_a_length_together_are_still_refused(
    answer: tuple[str, dict[str, Any], type, str], client: TestClient
) -> None:
    path, needs, _service, _method = answer
    assert client.get(path, params={**needs, "session_cm_id": 1002, "duration": "3-week"}).status_code == 422


def test_a_session_and_a_length_together_are_no_pick() -> None:
    with pytest.raises(HTTPException) as refused:
        read_picked([1002], ["3-week"], None)
    assert refused.value.status_code == 422


def test_a_pick_keeps_the_season_it_was_made_in() -> None:
    assert Picked(1002).made_in(2027) == Picked(1002, picked_in=2027)
    assert Picked(1002, picked_in=2025).made_in(2027) == Picked(1002, picked_in=2025)
    # A length, or nothing, is the same in every season
    assert Picked(lengths="3-week").made_in(2027) == Picked(lengths="3-week")

    assert Picked(1002, picked_in=2027).from_another_season(2026)
    assert not Picked(1002, picked_in=2027).from_another_season(2027)
    assert not Picked(1002).from_another_season(2026)
    assert not Picked(lengths="3-week", picked_in=2027).from_another_season(2026)


# ---------------------------------------------------------------------------
# What a pick counts. 2026: Second (1002) with a cabin (1902) and, inside its dates, Second A (1012), which 2027 does not
# run. 2027: Second is renamed (1022) and runs in two parts (1022 and 1023), each three weeks. Trial (1050) is a
# duplicate row: no lineage reaches it.
# ---------------------------------------------------------------------------


def _session(cm_id: int, kind: str, start: str, end: str, parent: int = 0) -> Any:
    return SimpleNamespace(
        cm_id=cm_id, name=str(cm_id), session_type=kind, start_date=start, end_date=end, parent_id=parent, retired_at=""
    )


SEASONS: dict[int, dict[int, Any]] = {
    2026: {
        1001: _session(1001, "main", "2026-06-07", "2026-06-13"),
        1002: _session(1002, "main", "2026-06-15", "2026-07-04"),
        1902: _session(1902, "ag", "2026-06-15", "2026-07-04", parent=1002),
        1012: _session(1012, "embedded", "2026-06-15", "2026-06-20"),
    },
    2027: {
        1001: _session(1001, "main", "2027-06-06", "2027-06-12"),
        1022: _session(1022, "main", "2027-06-14", "2027-07-03"),
        1922: _session(1922, "ag", "2027-06-14", "2027-07-03", parent=1022),
        1023: _session(1023, "main", "2027-07-05", "2027-07-24"),
        1050: _session(1050, "main", "2027-06-14", "2027-07-03"),
        1950: _session(1950, "ag", "2027-06-14", "2027-07-03", parent=1050),
    },
}
CAMP = ["main", "embedded", "ag"]


def _lineages() -> SessionLineages:
    def row(year: int, cm_id: int, role: Any) -> LineageRow:
        return LineageRow(year=year, session_cm_id=cm_id, lineage_key="SECOND", role=role)

    rows = [row(2026, 1002, "member"), row(2027, 1022, "part"), row(2027, 1023, "part"), row(2027, 1050, "duplicate")]
    sessions = [
        SimpleNamespace(year=year, cm_id=s.cm_id, name=s.name, session_type=s.session_type)
        for year, season in SEASONS.items()
        for s in season.values()
    ]
    return SessionLineages(rows, sessions)


def _scope(year: int, picked: Picked) -> set[int]:
    return scope_across_seasons(SEASONS, year, CAMP, picked, _lineages())[0]


def test_nothing_picked_counts_every_session_and_a_length_its_own() -> None:
    assert scope_across_seasons(SEASONS, 2027, CAMP, Picked(), None) == (set(SEASONS[2027]), None)
    assert scope_across_seasons(SEASONS, 2027, CAMP, Picked(lengths="1-week"), None) == ({1001}, None)


def test_a_session_counts_every_part_in_its_own_season_and_what_was_added_to_it_in_another() -> None:
    pick = Picked(1022, picked_in=2027)
    assert _scope(2027, pick) == {1022, 1922, 1023}
    scope, compared = scope_across_seasons(SEASONS, 2026, CAMP, pick, _lineages())
    assert scope == {1002, 1902, 1012}
    assert compared is not None
    assert compared.added_in == (1012,)


def test_a_pick_with_no_season_is_read_in_the_season_asked_for() -> None:
    assert _scope(2026, Picked(1002)) == {1002, 1902}


def test_the_picked_session_itself_counts_even_where_no_lineage_reaches_it() -> None:
    lineages, season = _lineages(), SEASONS[2027]
    assert picked_in_its_season(season, 2027, CAMP, Picked()) is None
    # Alone, then with every part of its program
    assert picked_in_its_season(season, 2027, CAMP, Picked(1022)) == {1022, 1922}
    assert picked_in_its_season(season, 2027, CAMP, Picked(1022), lineages) == {1022, 1922, 1023}
    # A duplicate row's own campers are still its own, though by lineage it counts nothing
    assert picked_in_its_season(season, 2027, CAMP, Picked(1050), lineages) == {1050, 1950}
    assert _scope(2027, Picked(1050)) == set()
