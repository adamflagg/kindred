"""Tests for MetricsRepository - written first (TDD).

These tests define the expected behavior for the data access layer that
isolates PocketBase interactions for testability.
"""

from dataclasses import dataclass
from typing import Any
from unittest.mock import MagicMock

import pytest


@dataclass
class MockRecord:
    """Mock PocketBase record for testing."""

    id: str
    cm_id: int
    person_id: int | None = None
    year: int | None = None
    gender: str | None = None
    grade: int | None = None
    session_type: str | None = None
    status: str | None = None
    status_id: int | None = None
    expand: dict[str, Any] | None = None


class TestMetricsRepositoryFetchAttendees:
    """Tests for fetch_attendees method."""

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_year_filter(self) -> None:
        """fetch_attendees filters by year correctly."""
        from api.services.metrics_repository import MetricsRepository

        # Mock PocketBase client
        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = [
            MockRecord(id="1", cm_id=100, person_id=1, year=2025),
            MockRecord(id="2", cm_id=101, person_id=2, year=2025),
        ]

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_attendees(2025)

        # Verify correct filter was used
        mock_pb.collection.assert_called_with("attendees")
        call_args = mock_collection.get_full_list.call_args
        assert "filter" in call_args.kwargs.get("query_params", {})
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert "year = 2025" in filter_str
        assert "is_active" not in filter_str
        assert "status_id = 2" in filter_str

        # Verify results
        assert len(result) == 2

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_status_filter(self) -> None:
        """fetch_attendees filters by status correctly."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees(2025, status_filter="waitlisted")

        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert 'status = "waitlisted"' in filter_str
        assert "year = 2025" in filter_str

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_multiple_statuses(self) -> None:
        """fetch_attendees handles multiple status filter correctly."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees(2025, status_filter=["enrolled", "waitlisted"])

        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert 'status = "enrolled"' in filter_str
        assert 'status = "waitlisted"' in filter_str
        assert "||" in filter_str

    @pytest.mark.asyncio
    async def test_fetch_attendees_includes_session_expand(self) -> None:
        """fetch_attendees includes session expansion."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees(2025)

        call_args = mock_collection.get_full_list.call_args
        assert "expand" in call_args.kwargs.get("query_params", {})
        assert call_args.kwargs["query_params"]["expand"] == "session"


class TestMetricsRepositoryFetchPersons:
    """Tests for fetch_persons method."""

    @pytest.mark.asyncio
    async def test_fetch_persons_returns_dict_by_cm_id(self) -> None:
        """fetch_persons returns dict indexed by cm_id."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = [
            MockRecord(id="1", cm_id=100, person_id=100, gender="M"),
            MockRecord(id="2", cm_id=200, person_id=200, gender="F"),
        ]

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_persons(2025)

        # Verify dict structure
        assert isinstance(result, dict)
        assert 100 in result
        assert 200 in result
        assert result[100].gender == "M"
        assert result[200].gender == "F"

    @pytest.mark.asyncio
    async def test_fetch_persons_uses_int_keys(self) -> None:
        """fetch_persons uses int keys, not float."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        # Simulate PocketBase returning float-like values
        record = MockRecord(id="1", cm_id=100, person_id=100)
        mock_collection.get_full_list.return_value = [record]

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_persons(2025)

        # Keys should be int
        for key in result:
            assert isinstance(key, int)

    @pytest.mark.asyncio
    async def test_fetch_persons_filters_by_year(self) -> None:
        """fetch_persons filters by year."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_persons(2025)

        # The campers, and the households that say which country they live in
        assert {call.args for call in mock_pb.collection.call_args_list} == {("persons",), ("households",)}
        for call in mock_collection.get_full_list.call_args_list:
            assert "year = 2025" in call.kwargs["query_params"]["filter"]


class TestMetricsRepositoryFetchSessions:
    """Tests for fetch_sessions method."""

    @pytest.mark.asyncio
    async def test_fetch_sessions_returns_dict_by_cm_id(self) -> None:
        """fetch_sessions returns dict indexed by cm_id."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = [
            MockRecord(id="1", cm_id=1000, person_id=None, session_type="main"),
            MockRecord(id="2", cm_id=2000, person_id=None, session_type="embedded"),
        ]

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_sessions(2025)

        assert isinstance(result, dict)
        assert 1000 in result
        assert 2000 in result
        assert result[1000].session_type == "main"

    @pytest.mark.asyncio
    async def test_fetch_sessions_with_type_filter(self) -> None:
        """fetch_sessions filters by session types."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_sessions(2025, session_types=["main", "embedded"])

        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert "year = 2025" in filter_str
        assert 'session_type = "main"' in filter_str
        assert 'session_type = "embedded"' in filter_str

    @pytest.mark.asyncio
    async def test_fetch_sessions_uses_camp_sessions_collection(self) -> None:
        """fetch_sessions uses camp_sessions collection."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_sessions(2025)

        mock_pb.collection.assert_called_with("camp_sessions")


class TestMetricsRepositoryFetchSummerHistory:
    """Tests for fetch_summer_enrollment_history method."""

    @pytest.mark.asyncio
    async def test_fetch_summer_history_empty_person_ids(self) -> None:
        """fetch_summer_enrollment_history returns empty for no person_ids."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        repo = MetricsRepository(mock_pb)

        result = await repo.fetch_summer_enrollment_history(set(), 2025)

        assert result == []
        # Should not call PocketBase at all
        mock_pb.collection.assert_not_called()

    @pytest.mark.asyncio
    async def test_fetch_summer_history_batches_large_sets(self) -> None:
        """fetch_summer_enrollment_history batches queries for large sets."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        # Create 150 person IDs - should be split into 2 batches
        person_ids = set(range(1, 151))
        await repo.fetch_summer_enrollment_history(person_ids, 2025)

        # Should have called get_full_list twice (batches of 100)
        assert mock_collection.get_full_list.call_count == 2

    @pytest.mark.asyncio
    async def test_fetch_summer_history_includes_session_expand(self) -> None:
        """fetch_summer_enrollment_history includes session expand."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_summer_enrollment_history({1, 2, 3}, 2025)

        call_args = mock_collection.get_full_list.call_args
        assert call_args.kwargs["query_params"]["expand"] == "session"


class TestMetricsRepositoryFetchAttendeesWithPersons:
    """Tests for fetch_attendees_with_persons method (geographic demographics)."""

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_persons_includes_expand(self) -> None:
        """fetch_attendees_with_persons includes person expansion."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees_with_persons(2025)

        mock_pb.collection.assert_called_with("attendees")
        call_args = mock_collection.get_full_list.call_args
        expand = call_args.kwargs["query_params"]["expand"]
        assert "person" in expand

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_persons_filters_by_year(self) -> None:
        """fetch_attendees_with_persons filters by year."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees_with_persons(2025)

        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert "year = 2025" in filter_str

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_persons_default_enrolled_filter(self) -> None:
        """fetch_attendees_with_persons defaults to enrolled status."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees_with_persons(2025)

        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert "is_active" not in filter_str
        assert "status_id = 2" in filter_str

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_persons_with_session_types(self) -> None:
        """fetch_attendees_with_persons filters by session types."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_attendees_with_persons(2025, session_types=["main", "embedded"])

        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        # Session type filter should be applied via session expand
        assert "year = 2025" in filter_str

    @pytest.mark.asyncio
    async def test_fetch_attendees_with_persons_returns_records(self) -> None:
        """fetch_attendees_with_persons returns list of attendee records."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection

        # Create mock record with expand
        mock_record = MockRecord(id="1", cm_id=100, person_id=500)
        mock_record.expand = {"person": MockRecord(id="p1", cm_id=500, person_id=500)}
        mock_collection.get_full_list.return_value = [mock_record]

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_attendees_with_persons(2025)

        assert isinstance(result, list)
        assert len(result) == 1


class TestMetricsRepositoryFetchAvailabilityConfig:
    """Tests for fetch_availability_config (moved off the router/service reach-through)."""

    @pytest.mark.asyncio
    async def test_filters_by_category_and_year(self) -> None:
        """fetch_availability_config filters on category=session_availability and the year."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        repo = MetricsRepository(mock_pb)
        await repo.fetch_availability_config(2025)

        mock_pb.collection.assert_called_with("config")
        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args.kwargs["query_params"]["filter"]
        assert 'category = "session_availability"' in filter_str
        assert 'subcategory = "2025"' in filter_str

    @pytest.mark.asyncio
    async def test_returns_records(self) -> None:
        """fetch_availability_config returns whatever PocketBase hands back."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = [
            MockRecord(id="cfg1", cm_id=0),
        ]

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_availability_config(2025)

        assert len(result) == 1

    @pytest.mark.asyncio
    async def test_returns_empty_list_on_error(self) -> None:
        """A PocketBase error is swallowed — matches the pre-move inline behavior."""
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.side_effect = Exception("boom")

        repo = MetricsRepository(mock_pb)
        result = await repo.fetch_availability_config(2025)

        assert result == []


class TestMetricsRepositorySessionTypeEscaping:
    """``session_types`` comes from the metrics query string, so it is escaped."""

    @pytest.mark.asyncio
    async def test_a_quoted_session_type_cannot_widen_the_filter(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        await MetricsRepository(mock_pb).fetch_sessions(2025, ["main", 'x" || year != "0'])

        filter_str = mock_collection.get_full_list.call_args[1]["query_params"]["filter"]
        assert filter_str == '(year = 2025) && (session_type = "main" || session_type = "x\\" || year != \\"0")'


class TestMetricsRepositoryFetchRegistrationDates:
    """A failed read is not an empty config: a caller that must tell them apart asks for strict."""

    @pytest.mark.asyncio
    async def test_a_failed_read_reads_as_no_dates_by_default(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_pb.collection.return_value.get_full_list.side_effect = RuntimeError("PocketBase is down")

        assert await MetricsRepository(mock_pb).fetch_registration_dates(2025) == {}

    @pytest.mark.asyncio
    async def test_a_strict_read_raises_the_failure(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_pb.collection.return_value.get_full_list.side_effect = RuntimeError("PocketBase is down")

        with pytest.raises(RuntimeError):
            await MetricsRepository(mock_pb).fetch_registration_dates(2025, strict=True)

    @pytest.mark.asyncio
    async def test_registration_dates_ignore_other_keys(self) -> None:
        from types import SimpleNamespace

        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_pb.collection.return_value.get_full_list.return_value = [
            SimpleNamespace(config_key="priority_reg_date", value="2027-01-05"),
            SimpleNamespace(config_key="aid_application_deadline", value="2027-03-01"),
        ]

        assert await MetricsRepository(mock_pb).fetch_registration_dates(2027) == {"priority_reg_date": "2027-01-05"}

    @pytest.mark.asyncio
    async def test_a_strict_read_of_no_config_is_still_empty(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_pb.collection.return_value.get_full_list.return_value = []

        assert await MetricsRepository(mock_pb).fetch_registration_dates(2025, strict=True) == {}


class TestMetricsRepositorySessionLineages:
    """The two session lineage reads (session lineages PR1): the whole table, and every scope session of every year."""

    @pytest.mark.asyncio
    async def test_the_lineage_rows_read_the_whole_session_lineages_collection(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        records = [MockRecord(id="1", cm_id=0), MockRecord(id="2", cm_id=0)]
        mock_collection.get_full_list.return_value = records

        result = await MetricsRepository(mock_pb).fetch_session_lineage_rows()

        mock_pb.collection.assert_called_once_with("session_lineages")
        assert result == records
        assert "filter" not in mock_collection.get_full_list.call_args.kwargs.get("query_params", {})

    @pytest.mark.asyncio
    async def test_the_lineage_sessions_filter_to_scope_types_in_every_year(self) -> None:
        from api.services.metrics_repository import MetricsRepository
        from bunking.session_lineage import SCOPE_TYPES

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        await MetricsRepository(mock_pb).fetch_lineage_sessions()

        mock_pb.collection.assert_called_once_with("camp_sessions")
        params = mock_collection.get_full_list.call_args.kwargs["query_params"]
        filter_str = params["filter"]
        for session_type in SCOPE_TYPES:
            assert f'session_type = "{session_type}"' in filter_str
        for left_out in ("ag", "family_adult", "hebrew", "school", "other"):
            assert f'session_type = "{left_out}"' not in filter_str
        assert "year" not in filter_str  # every season: inheritance walks back through all of them
        assert "retired_at" not in filter_str  # retired rows come back marked; the resolver drops them

    @pytest.mark.asyncio
    async def test_the_lineage_sessions_ask_for_the_fields_the_resolver_reads(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_collection = MagicMock()
        mock_pb.collection.return_value = mock_collection
        mock_collection.get_full_list.return_value = []

        await MetricsRepository(mock_pb).fetch_lineage_sessions()

        fields = set(mock_collection.get_full_list.call_args.kwargs["query_params"]["fields"].split(","))
        assert fields == {"year", "cm_id", "name", "session_type", "start_date", "end_date", "retired_at"}

    @pytest.mark.asyncio
    async def test_the_lineage_sessions_are_the_records_the_collection_returns(self) -> None:
        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        records = [MockRecord(id="1", cm_id=9100001, year=2025, session_type="main")]
        mock_pb.collection.return_value.get_full_list.return_value = records

        assert await MetricsRepository(mock_pb).fetch_lineage_sessions() == records


class TestFetchSessionPricesAgInheritsParent:
    """An AG session's fee is its parent's (owner, 2026-12-18), so the forecast's AG revenue uses the parent's."""

    @pytest.mark.asyncio
    async def test_an_ag_session_takes_its_parents_price(self) -> None:
        from decimal import Decimal
        from types import SimpleNamespace

        from api.services.metrics_repository import MetricsRepository

        mock_pb = MagicMock()
        mock_pb.collection.return_value.get_full_list.return_value = [
            SimpleNamespace(cm_id=1001, price=4200, session_type="main", parent_id=0),
            SimpleNamespace(cm_id=1101, price=999, session_type="ag", parent_id=1001),
            SimpleNamespace(cm_id=1102, price=999, session_type="ag", parent_id=0),
            SimpleNamespace(cm_id=1002, price=0, session_type="main", parent_id=0),
            SimpleNamespace(cm_id=1103, price=0, session_type="ag", parent_id=1002),
        ]
        prices = await MetricsRepository(mock_pb).fetch_session_prices(2027)
        assert prices == {1001: Decimal(4200), 1101: Decimal(4200)}
        fields = mock_pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]["fields"]
        assert {"cm_id", "price", "session_type", "parent_id"} <= set(fields.split(","))

    @pytest.mark.asyncio
    async def test_an_adult_reg_takes_its_weekends_fee(self) -> None:
        """Owner, 2026-12-23. One with no live weekend keeps its own."""
        from decimal import Decimal
        from types import SimpleNamespace

        from api.services.metrics_repository import MetricsRepository

        def row(
            cm_id: int, session_type: str, parent_id: int = 0, price: int = 0, std: int = 0, retired: str = ""
        ) -> Any:
            return SimpleNamespace(
                cm_id=cm_id,
                session_type=session_type,
                parent_id=parent_id,
                price=price,
                family_rate_standard=std,
                retired_at=retired,
            )

        mock_pb = MagicMock()
        mock_pb.collection.return_value.get_full_list.return_value = [
            row(4001, "family", std=320),
            row(4002, "family"),
            row(4003, "family", std=340, retired="2027-01-05 00:00:00.000Z"),
            row(4101, "family_adult", 4001, price=300),
            row(4102, "family_adult", 4002, price=300),
            row(4103, "family_adult", 4003, price=300),
        ]
        prices = await MetricsRepository(mock_pb).fetch_session_prices(2027)
        assert prices == {4101: Decimal(320), 4103: Decimal(300)}
        fields = mock_pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]["fields"]
        assert {"family_rate_standard", "retired_at"} <= set(fields.split(","))
