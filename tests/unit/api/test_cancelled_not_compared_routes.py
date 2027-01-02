"""The addresses Analytics asks when two seasons stand side by side and one of them cancelled a session: ``beside`` on
what the page reads, and the facts of its note (test_cancelled_not_compared.py has the figures themselves)."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.dependencies import metrics_cache
from api.routers import metrics
from api.services.metrics_sql_repository import MetricsSQLRepository
from bunking.auth_middleware import AuthUser, get_current_user
from tests.unit.api.cancelled_seasons import FIRST, OVER, TASTE, seasons


@pytest.fixture(scope="module")
def ask() -> Iterator[Any]:
    conn = seasons()
    app = FastAPI()
    app.include_router(metrics.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=True
    )
    client = TestClient(app)

    def get(route: str, **query: Any) -> Any:
        answer = client.get(f"/api/metrics/{route}", params=query)
        assert answer.status_code == 200, answer.text
        return answer.json()

    metrics_cache.invalidate_all()
    with (
        patch("api.routers.metrics._create_repository", lambda: MetricsSQLRepository(conn=conn)),
        patch("api.routers.metrics.get_camp_today", return_value=OVER),
    ):
        yield get
    metrics_cache.invalidate_all()
    conn.close()


@pytest.mark.parametrize(
    ("route", "field", "alone", "beside"),
    [
        ("registration", "total_enrolled", 1100, 1000),
        ("waitlist", "total_waitlisted", 9, 6),
        ("cancellations", "total_cancelled", 12, 8),
    ],
)
def test_a_season_beside_another_is_an_answer_of_its_own(
    ask: Any, route: str, field: str, alone: int, beside: int
) -> None:
    """Asked both ways in turn: with the season left out of the cache key, the second answer is the first one's."""
    for _ in range(2):
        assert ask(route, year=2025)[field] == alone
        assert ask(route, year=2025, beside=2024)[field] == beside


def test_the_list_behind_a_figure_reads_the_same_sessions(ask: Any) -> None:
    grade: dict[str, Any] = {"year": 2025, "breakdown_type": "grade", "breakdown_value": "5"}
    assert len(ask("drilldown", **grade)) == 1100
    assert len(ask("drilldown", **grade, beside=2024)) == 1000


def _named(sessions: list[dict[str, Any]]) -> list[tuple[int, str]]:
    return [(s["cm_id"], s["name"]) for s in sessions]


TASTE_OF_CAMP = [(TASTE, "Taste of Camp")]


@pytest.mark.parametrize(
    ("year", "compare_year", "this_year", "prior"),
    [
        pytest.param(2025, 2024, TASTE_OF_CAMP, [], id="cancelled last year"),
        pytest.param(2024, 2023, [], TASTE_OF_CAMP, id="cancelled this year"),
        pytest.param(2025, 2023, [], [], id="cancelled in neither"),
    ],
)
def test_the_note_of_two_seasons(
    ask: Any, year: int, compare_year: int, this_year: list[tuple[int, str]], prior: list[tuple[int, str]]
) -> None:
    told = ask("not-compared", year=year, compare_year=compare_year)
    assert (_named(told["this_year"]), _named(told["prior"])) == (this_year, prior)
    assert (told["cancelled_seasons"], told["nothing_left"]) == ([], False)


@pytest.mark.parametrize(
    ("view", "named", "nothing_left"),
    [
        pytest.param({"session_cm_id": [TASTE]}, TASTE_OF_CAMP, True, id="the cancelled one alone"),
        pytest.param({"session_cm_id": [TASTE, FIRST]}, TASTE_OF_CAMP, False, id="it and another"),
        pytest.param({"session_cm_id": [FIRST]}, [], False, id="another alone"),
        pytest.param({"duration": ["1-week"]}, TASTE_OF_CAMP, True, id="its length"),
        pytest.param({"duration": ["1-week", "3-week"]}, TASTE_OF_CAMP, False, id="two lengths"),
        pytest.param({"session_types": "main"}, [], False, id="other types"),
        pytest.param({"session_cm_id": [FIRST], "whole_types": "embedded"}, TASTE_OF_CAMP, False, id="with its group"),
    ],
)
def test_the_note_reads_only_what_the_page_shows(
    ask: Any, view: dict[str, Any], named: list[tuple[int, str]], nothing_left: bool
) -> None:
    told = ask("not-compared", year=2025, compare_year=2024, **view)
    assert (_named(told["this_year"]), told["nothing_left"]) == (named, nothing_left)
