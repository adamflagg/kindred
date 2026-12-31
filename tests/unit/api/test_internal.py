"""Tests for internal service-to-service endpoints."""

from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from api.main import create_app
from api.services.geo_service import TownsAbroadDone
from tests.unit.api.conftest import INTERNAL_HEADERS


@pytest.fixture
def app():
    return create_app()


@pytest_asyncio.fixture
async def client(app):
    """Shared async HTTP client for internal endpoint tests."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test", headers=INTERNAL_HEADERS) as c:
        yield c


class TestGeoNormalize:
    """Tests for POST /api/internal/geo-normalize."""

    @pytest.mark.asyncio
    async def test_normalize_cities(self, client):
        """Should normalize city values using fuzzy matching."""
        response = await client.post(
            "/api/internal/geo-normalize",
            json={
                "category": "city",
                "values": [
                    {"value": "San Francisco", "state": "CA", "country": "US"},
                ],
            },
        )
        assert response.status_code == 200
        data = response.json()
        assert "San Francisco" in data
        assert "canonical" in data["San Francisco"]
        assert "confidence" in data["San Francisco"]

    @pytest.mark.asyncio
    async def test_normalize_empty_values(self, client):
        """Should return empty dict for empty values list."""
        response = await client.post(
            "/api/internal/geo-normalize",
            json={"category": "city", "values": []},
        )
        assert response.status_code == 200
        assert response.json() == {}

    @pytest.mark.asyncio
    async def test_normalize_invalid_category(self, client):
        """Should reject invalid category."""
        response = await client.post(
            "/api/internal/geo-normalize",
            json={"category": "invalid", "values": []},
        )
        assert response.status_code == 422

    @pytest.mark.asyncio
    async def test_a_group_keeps_the_name_it_is_sent_with(self, client):
        response = await client.post(
            "/api/internal/geo-normalize",
            json={
                "category": "school",
                "values": [{"value": "Quillfeather Academy", "state": "CA", "country": "US"}],
                "names": [{"name": "The Quillfeather Academy School", "kind": "last_season", "country": "US"}],
            },
        )
        assert response.status_code == 200
        assert response.json()["Quillfeather Academy"]["canonical"] == "The Quillfeather Academy School"


class TestCongregationsNear:
    """Tests for POST /api/internal/congregations-near."""

    @pytest.mark.asyncio
    async def test_names_only_the_answers_that_change(self, client):
        """A shared name is the one near the family; the town the list means already is left out of the reply."""
        answer = {"value": "Temple Isaiah", "name": "Temple Isaiah"}
        towns = ["Los Angeles, CA", "Reno, NV", "Lafayette, CA", ""]
        response = await client.post(
            "/api/internal/congregations-near", json={"answers": [{**answer, "town": town} for town in towns]}
        )
        assert response.status_code == 200
        assert response.json() == {
            "joins": [
                {"value": "Temple Isaiah", "town": "Los Angeles, CA", "name": "Temple Isaiah Los Angeles"},
                {"value": "Temple Isaiah", "town": "Reno, NV", "name": "Temple Isaiah (Reno, NV)"},
            ]
        }

    @pytest.mark.asyncio
    async def test_nothing_to_check(self, client):
        response = await client.post("/api/internal/congregations-near", json={"answers": []})
        assert response.status_code == 200
        assert response.json() == {"joins": []}


class TestTownsAbroad:
    """Tests for POST /api/internal/towns-abroad."""

    @pytest.mark.asyncio
    async def test_says_what_the_lookup_did(self, client):
        done = TownsAbroadDone(asked=3, found=1, no_answer=1, waiting=4)
        with patch("api.routers.internal.GeoService.find_towns_abroad", AsyncMock(return_value=done)) as lookup:
            response = await client.post("/api/internal/towns-abroad", params={"year": 2026})
        lookup.assert_awaited_once_with(2026)
        assert response.status_code == 200
        assert response.json() == {"asked": 3, "found": 1, "no_answer": 1, "waiting": 4}


class TestSchoolLevels:
    """Tests for POST /api/internal/school-levels."""

    @pytest.mark.asyncio
    async def test_names_only_the_answers_that_join(self, client):
        """One school near one town is joined; the same answer from elsewhere is left out of the reply."""
        response = await client.post(
            "/api/internal/school-levels",
            json={
                "answers": [
                    {"value": "Rosa Parks", "name": "Rosa Parks", "town": "Sacramento, CA"},
                    {"value": "Rosa Parks", "name": "Rosa Parks", "town": "Seattle, WA"},
                    {"value": "Rosa Parks", "name": "Rosa Parks", "town": ""},
                ]
            },
        )
        assert response.status_code == 200
        assert response.json() == {
            "joins": [{"value": "Rosa Parks", "town": "Sacramento, CA", "name": "Rosa Parks Elementary"}]
        }

    @pytest.mark.asyncio
    async def test_nothing_to_join(self, client):
        response = await client.post("/api/internal/school-levels", json={"answers": []})
        assert response.status_code == 200
        assert response.json() == {"joins": []}


class TestProcessRequests:
    """Tests for POST /api/internal/process-requests."""

    @pytest.mark.asyncio
    async def test_process_requests_returns_stats(self, client):
        """Should call process_bunk_requests and return stats."""
        mock_result = {
            "success": True,
            "statistics": {"requests_created": 5, "phase2_ambiguous": 1},
            "already_processed": 10,
        }

        with patch("api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "all"},
            )
            assert response.status_code == 200
            data = response.json()
            assert data["success"] is True
            assert data["created"] == 5
            assert data["skipped"] == 1
            assert data["already_processed"] == 10

    @pytest.mark.asyncio
    async def test_process_requests_counts_existing_as_skipped_and_failed_saves_as_errors(self, client):
        """PROC-REQ-SILENT-400: 21 already-existing requests are skipped, 2 failed saves are errors."""
        mock_result = {
            "success": True,
            "statistics": {
                "requests_created": 3,
                "phase2_ambiguous": 1,
                "requests_skipped_existing": 21,
                "requests_save_failed": 2,
            },
            "already_processed": 0,
        }

        with patch("api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2026, "session": "all"},
            )
            assert response.status_code == 200
            data = response.json()
            assert data["created"] == 3
            assert data["skipped"] == 22
            assert data["errors"] == 2

    @pytest.mark.asyncio
    async def test_process_requests_defaults(self, client):
        """Should use sensible defaults for optional fields."""
        mock_result = {
            "success": True,
            "statistics": {"requests_created": 0, "phase2_ambiguous": 0},
            "already_processed": 0,
        }

        with patch(
            "api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result
        ) as mock_fn:
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "all"},
            )
            assert response.status_code == 200
            # Verify defaults were passed
            call_kwargs = mock_fn.call_args[1]
            assert call_kwargs["clear_existing"] is False
            assert call_kwargs["source_fields"] is None
            assert call_kwargs["limit"] == 0
            assert call_kwargs["force"] is False

    @pytest.mark.asyncio
    async def test_process_requests_forwards_force(self, client):
        """Should pass force=True from HTTP body to run_process_requests."""
        mock_result = {
            "success": True,
            "statistics": {"requests_created": 3, "phase2_ambiguous": 0},
            "already_processed": 0,
        }

        with patch(
            "api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result
        ) as mock_fn:
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "1", "force": True},
            )
            assert response.status_code == 200
            call_kwargs = mock_fn.call_args[1]
            assert call_kwargs["force"] is True

    @pytest.mark.asyncio
    async def test_process_requests_failure_returns_500(self, client):
        """Should return 500 with error details on failure."""
        with patch(
            "api.routers.internal.run_process_requests",
            new_callable=AsyncMock,
            side_effect=ValueError("PocketBase auth failed"),
        ):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "all"},
            )
            assert response.status_code == 500
            data = response.json()
            assert data["success"] is False
            assert "PocketBase auth failed" in data["error"]

    @pytest.mark.asyncio
    async def test_process_requests_includes_warnings_on_parse_failures(self, client):
        """Should include warnings list with parse failure details when phase1_failed > 0."""
        mock_result = {
            "success": True,
            "statistics": {
                "requests_created": 0,
                "phase2_ambiguous": 0,
                "phase1_parsed": 0,
                "phase1_failed": 15,
                "phase1_successful": 0,
                "phase1_first_error": "Unsupported parameter: reasoning.effort",
            },
            "already_processed": 0,
        }

        with patch("api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "all"},
            )
            assert response.status_code == 200
            data = response.json()
            assert len(data["warnings"]) == 1
            assert "15/15 AI parse requests failed" in data["warnings"][0]
            assert data["phase1_failed"] == 15
            assert data["errors"] == 0  # binary: success=True → errors=0

    @pytest.mark.asyncio
    async def test_process_requests_passes_on_run_warnings(self, client):
        """A warning the run raised itself, such as a model nearing shutdown, reaches the sync."""
        mock_result = {
            "success": True,
            "statistics": {"requests_created": 0, "phase1_failed": 0, "phase1_successful": 0},
            "already_processed": 0,
            "warnings": ["AI model gpt-6-luna shuts down on 2027-01-20"],
        }

        with patch("api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2026, "session": "all"},
            )
            assert response.status_code == 200
            assert response.json()["warnings"] == ["AI model gpt-6-luna shuts down on 2027-01-20"]

    @pytest.mark.asyncio
    async def test_process_requests_no_warnings_on_success(self, client):
        """Should return empty warnings list when no phase1 failures occurred."""
        mock_result = {
            "success": True,
            "statistics": {
                "requests_created": 10,
                "phase2_ambiguous": 0,
                "phase1_parsed": 10,
                "phase1_failed": 0,
                "phase1_successful": 10,
                "phase1_first_error": None,
            },
            "already_processed": 0,
        }

        with patch("api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "all"},
            )
            assert response.status_code == 200
            data = response.json()
            assert data["warnings"] == []
            assert data["phase1_failed"] == 0

    @pytest.mark.asyncio
    async def test_process_requests_partial_failure_warning(self, client):
        """Should report partial failures with correct counts in warning message."""
        mock_result = {
            "success": True,
            "statistics": {
                "requests_created": 8,
                "phase2_ambiguous": 0,
                "phase1_parsed": 10,
                "phase1_failed": 5,
                "phase1_successful": 10,
                "phase1_first_error": "Rate limit exceeded",
            },
            "already_processed": 0,
        }

        with patch("api.routers.internal.run_process_requests", new_callable=AsyncMock, return_value=mock_result):
            response = await client.post(
                "/api/internal/process-requests",
                json={"year": 2025, "session": "all"},
            )
            assert response.status_code == 200
            data = response.json()
            assert len(data["warnings"]) == 1
            assert "5/15 AI parse requests failed" in data["warnings"][0]
