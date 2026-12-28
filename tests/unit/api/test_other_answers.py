"""Synagogue answers that are a sentence about the family: one row, "Other answers", without metrics.geo (ruling 219)."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi import FastAPI

from api.routers import geo, metrics
from api.schemas.geo import PlaceCoords
from api.schemas.metrics import (
    NewVsReturning,
    RegistrationMetricsResponse,
    RetentionBySynagogue,
    RetentionMetricsResponse,
    RetentionTrendsResponse,
    SynagogueBreakdown,
    SynagogueEnrollment,
    YearEnrollment,
)
from api.services.geo_service import GeoService
from api.services.metrics_cache import MetricsCache
from api.services.other_answers import settled_names
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import ALL_PERMISSIONS, Permission

CASES = json.loads((Path(__file__).parents[2] / "fixtures" / "family_answer_cases.json").read_text())
SENTENCE = "We belong to Quillfeather Shul"
SENTENCE_2 = "Pilar attends Quillfeather Shul"
APPROVED = "Our Oakdale Shul"
NAMED = "Congregation Quillfeather"


def _save(override_type: str = "canonical", canonical_name: str = APPROVED, **fields: Any) -> Any:
    empty = {"raw_value": "", "merged_into": "", "nominatim_status": "", "lat": 0, "lng": 0, "category": "congregation"}
    return SimpleNamespace(
        **{**empty, "override_type": override_type, "canonical_name": canonical_name, "year": 2026} | fields
    )


@pytest.mark.parametrize("case", CASES["settled"], ids=lambda c: c["case"])
def test_which_names_are_settled_on_geo_data(case: dict[str, Any]) -> None:
    rows = [_save(**{k: "Our Shul" if v == "ANSWER" else v for k, v in row.items()}) for row in case["rows"]]
    assert ("Our Shul" in settled_names(case["season"], rows)) is case["settled"]


# ---------------------------------------------------------------------------- the pages


class Pages:
    def __init__(self, app: FastAPI, cache: MetricsCache, saves: list[Any], reads: MagicMock) -> None:
        self.app, self.cache, self.saves, self.reads = app, cache, saves, reads

    async def get(self, path: str, *permissions: str, admin: bool = False) -> httpx.Response:
        user = AuthUser("reader", email="reader@example.com", display_name="R", groups=[], is_admin=admin)
        user.permissions = set(permissions)
        self.app.dependency_overrides[get_current_user] = lambda: user
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test") as http:
            response = await http.get(path)
        assert response.status_code == 200, response.text
        return response


@pytest.fixture
def pages(monkeypatch: pytest.MonkeyPatch) -> Pages:
    saves = [_save()]
    pb = MagicMock()
    pb.collection.return_value.get_full_list.side_effect = lambda **_: list(saves)
    cache = MetricsCache()
    monkeypatch.setattr(metrics, "metrics_cache", cache)
    monkeypatch.setattr(metrics, "pb", pb)
    monkeypatch.setattr(geo, "pb", pb)
    monkeypatch.setattr(metrics, "_create_repository", MagicMock())
    app = FastAPI()
    app.include_router(metrics.router)
    app.include_router(geo.router)
    return Pages(app, cache, saves, pb.collection)


def _computes(monkeypatch: pytest.MonkeyPatch, service: str, method: str, result: object) -> AsyncMock:
    compute = AsyncMock(return_value=result)
    monkeypatch.setattr(metrics, service, MagicMock(return_value=MagicMock(**{method: compute})))
    return compute


def _registration() -> RegistrationMetricsResponse:
    rows = [(NAMED, 3), (SENTENCE, 2), (APPROVED, 2), (SENTENCE_2, 1)]
    return RegistrationMetricsResponse(
        year=2026,
        total_enrolled=16,
        total_waitlisted=0,
        total_cancelled=0,
        by_gender=[],
        by_grade=[],
        by_session=[],
        by_years_at_camp=[],
        new_vs_returning=NewVsReturning(new_count=0, returning_count=0, new_percentage=0, returning_percentage=0),
        by_synagogue=[SynagogueBreakdown(synagogue=n, count=c, percentage=c / 16 * 100) for n, c in rows],
    )


def _retention() -> RetentionMetricsResponse:
    rows = [(NAMED, 4, 3), (SENTENCE, 3, 0), (APPROVED, 2, 2), (SENTENCE_2, 1, 1)]
    return RetentionMetricsResponse(
        base_year=2026,
        compare_year=2027,
        base_year_total=10,
        returned_count=6,
        overall_retention_rate=0.6,
        by_gender=[],
        by_grade=[],
        by_session=[],
        by_years_at_camp=[],
        by_synagogue=[
            RetentionBySynagogue(synagogue=n, base_count=b, returned_count=r, retention_rate=r / b) for n, b, r in rows
        ],
    )


def _trends() -> RetentionTrendsResponse:
    def year(season: int, *rows: tuple[str, int]) -> YearEnrollment:
        return YearEnrollment(
            year=season,
            total=9,
            by_gender=[],
            by_grade=[],
            by_synagogue=[SynagogueEnrollment(synagogue=n, count=c) for n, c in rows],
        )

    return RetentionTrendsResponse(
        years=[],
        enrollment_by_year=[
            year(2023, (SENTENCE, 4), (NAMED, 2), (APPROVED, 1)),
            year(2026, (SENTENCE_2, 1), (APPROVED, 1), (SENTENCE, 1)),
        ],
    )


PAGES: dict[str, tuple[str, str, Callable[[], object]]] = {
    "/api/metrics/registration?year=2026": ("RegistrationService", "calculate_registration", _registration),
    "/api/metrics/retention?base_year=2026&compare_year=2027": ("RetentionService", "calculate_retention", _retention),
    "/api/metrics/retention-trends?current_year=2026": (
        "RetentionTrendsService",
        "calculate_retention_trends",
        _trends,
    ),
}


@pytest.mark.asyncio
class TestThePages:
    async def test_geographic_without_the_permission(self, pages: Pages, monkeypatch: pytest.MonkeyPatch) -> None:
        _computes(monkeypatch, "RegistrationService", "calculate_registration", _registration())
        rows = (await pages.get("/api/metrics/registration?year=2026")).json()["by_synagogue"]
        assert rows == [
            {"synagogue": NAMED, "count": 3, "percentage": 18.75},
            {"synagogue": APPROVED, "count": 2, "percentage": 12.5},
            {"synagogue": "Other answers", "count": 3, "percentage": 18.75},
        ]

    async def test_retention_without_the_permission(self, pages: Pages, monkeypatch: pytest.MonkeyPatch) -> None:
        _computes(monkeypatch, "RetentionService", "calculate_retention", _retention())
        rows = (await pages.get("/api/metrics/retention?base_year=2026&compare_year=2027")).json()["by_synagogue"]
        assert [r["synagogue"] for r in rows] == [NAMED, APPROVED, "Other answers"]
        assert rows[-1] == {
            "synagogue": "Other answers",
            "base_count": 4,
            "returned_count": 1,
            "retention_rate": 0.25,
        }

    async def test_trends_reads_each_season_by_its_own_saves(
        self, pages: Pages, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The name was approved for 2026, which counts from 2025 on: in 2023 it was still only a sentence."""
        _computes(monkeypatch, "RetentionTrendsService", "calculate_retention_trends", _trends())
        years = (await pages.get("/api/metrics/retention-trends?current_year=2026")).json()["enrollment_by_year"]
        assert [y["by_synagogue"] for y in years] == [
            [{"synagogue": NAMED, "count": 2}, {"synagogue": "Other answers", "count": 5}],
            [{"synagogue": APPROVED, "count": 1}, {"synagogue": "Other answers", "count": 2}],
        ]

    @pytest.mark.parametrize("path", PAGES)
    async def test_a_reader_never_gets_the_other_kind_of_answer_from_the_cache(
        self, pages: Pages, monkeypatch: pytest.MonkeyPatch, path: str
    ) -> None:
        service, method, build = PAGES[path]
        compute = _computes(monkeypatch, service, method, build())
        everything_else = [p for p in ALL_PERMISSIONS if p != Permission.METRICS_GEO]
        for _ in range(2):
            for permissions, admin, words in [((), False, False), (everything_else, False, False)] + [
                ((Permission.METRICS_GEO,), False, True),
                ((), True, True),
            ]:
                text = (await pages.get(path, *permissions, admin=admin)).text
                assert (SENTENCE in text) is words
                assert (SENTENCE_2 in text) is words
                assert ("Other answers" in text) is not words
        assert compute.await_count == 1

    async def test_no_sentence_means_no_row_and_no_read(self, pages: Pages, monkeypatch: pytest.MonkeyPatch) -> None:
        result = _registration()
        result.by_synagogue = result.by_synagogue[:1]
        _computes(monkeypatch, "RegistrationService", "calculate_registration", result)
        rows = (await pages.get("/api/metrics/registration?year=2026")).json()["by_synagogue"]
        assert [r["synagogue"] for r in rows] == [NAMED]
        pages.reads.assert_not_called()

    async def test_a_looked_up_spot_does_not_name_a_sentence(
        self, pages: Pages, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Auto-fill can find a spot for a sentence, and the map's spots are open to everyone."""
        spots = [
            PlaceCoords(category=c, name=n, lat=1, lng=2)
            for c, n in [("congregation", SENTENCE), ("congregation", APPROVED), ("school", SENTENCE)]
        ]
        monkeypatch.setattr(GeoService, "place_coords", AsyncMock(return_value=spots))
        path = "/api/geo/place-coords?year=2026"
        assert [(p["category"], p["name"]) for p in (await pages.get(path)).json()] == [
            ("congregation", APPROVED),
            ("school", SENTENCE),
        ]
        assert len((await pages.get(path, Permission.METRICS_GEO)).json()) == 3
