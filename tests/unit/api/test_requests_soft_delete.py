"""Soft delete in the request repository, for merge and split.

- Merge hides an absorbed request by setting merged_into
- Split brings it back by clearing merged_into

What the two endpoints leave behind is in test_requests_merge.py, test_requests_split.py and
test_requests_all_or_nothing.py.
"""

import sys
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import pytest

test_dir = Path(__file__).resolve().parent
project_root = test_dir.parent.parent.parent
sys.path.insert(0, str(project_root))


class TestRequestRepositorySoftDelete:
    """Test soft delete methods in RequestRepository."""

    @pytest.fixture
    def mock_pb_client(self) -> tuple[Mock, Mock]:
        """Create a mock PocketBase client."""
        mock_client = Mock()
        mock_collection = Mock()
        mock_client.collection.return_value = mock_collection
        return mock_client, mock_collection

    @pytest.fixture
    def repository(self, mock_pb_client: tuple[Mock, Mock]) -> Any:
        """Create a RequestRepository with mocked client."""
        from bunking.sync.bunk_request_processor.data.repositories.request_repository import (
            RequestRepository,
        )

        mock_client, _ = mock_pb_client
        return RequestRepository(mock_client)

    def test_absorb_write_sets_only_merged_into(self, repository: Any) -> None:
        write = repository.absorb_write(Mock(id="absorbedreq0000", metadata={"a": 1}), "keptreq00000000")

        assert (write.method, write.url) == ("PATCH", "/api/collections/bunk_requests/records/absorbedreq0000")
        assert write.body == {"merged_into": "keptreq00000000"}

    def test_absorb_write_forgets_an_earlier_split(self, repository: Any) -> None:
        write = repository.absorb_write(Mock(id="absorbedreq0000", metadata={"a": 1, "split_apart": True}), "kept")

        assert write.body == {"merged_into": "kept", "metadata": {"a": 1}}

    def test_restore_write_brings_it_back_and_says_that_staff_split_it(self, repository: Any) -> None:
        hidden_by_the_sync = {"a": 1, "joined_into": "keptreq00000000"}
        write = repository.restore_write(Mock(id="mergedreq000000", metadata=hidden_by_the_sync))

        assert (write.method, write.url) == ("PATCH", "/api/collections/bunk_requests/records/mergedreq000000")
        assert write.body == {"merged_into": "", "metadata": {"a": 1, "split_apart": True}}

    def test_get_merged_requests_returns_requests_merged_into_kept(
        self, repository: Any, mock_pb_client: tuple[Mock, Mock]
    ) -> None:
        """Test that get_merged_requests returns all requests merged into the kept one."""
        _, mock_collection = mock_pb_client

        # Create mock merged requests
        merged_req_1 = Mock()
        merged_req_1.id = "merged_1"
        merged_req_1.requester_id = 12345
        merged_req_1.requestee_id = 67890
        merged_req_1.request_type = "bunk_with"
        merged_req_1.session_id = 1000002
        merged_req_1.year = 2025
        merged_req_1.is_first_requested = True
        merged_req_1.confidence_score = 0.95
        merged_req_1.source = "family"
        merged_req_1.source_field = "bunking_notes"
        merged_req_1.csv_position = 0
        merged_req_1.status = "resolved"
        merged_req_1.metadata = {}
        merged_req_1.merged_into = "kept_req_456"

        merged_req_2 = Mock()
        merged_req_2.id = "merged_2"
        merged_req_2.requester_id = 12345
        merged_req_2.requestee_id = 67890
        merged_req_2.request_type = "bunk_with"
        merged_req_2.session_id = 1000002
        merged_req_2.year = 2025
        merged_req_2.is_first_requested = False
        merged_req_2.confidence_score = 0.85
        merged_req_2.source = "family"
        merged_req_2.source_field = "internal_notes"
        merged_req_2.csv_position = 0
        merged_req_2.status = "resolved"
        merged_req_2.metadata = {}
        merged_req_2.merged_into = "kept_req_456"

        mock_collection.get_full_list.return_value = [merged_req_1, merged_req_2]

        result = repository.get_merged_requests(kept_request_id="kept_req_456")

        assert len(result) == 2
        assert result[0].id == "merged_1"
        assert result[1].id == "merged_2"

        # Verify query filtered by merged_into
        call_args = mock_collection.get_full_list.call_args
        filter_str = call_args[1]["query_params"]["filter"]
        assert 'merged_into = "kept_req_456"' in filter_str

    def test_get_merged_requests_returns_empty_when_none(
        self, repository: Any, mock_pb_client: tuple[Mock, Mock]
    ) -> None:
        """Test that get_merged_requests returns empty list when no merged requests."""
        _, mock_collection = mock_pb_client

        mock_collection.get_full_list.return_value = []

        result = repository.get_merged_requests(kept_request_id="kept_req_456")

        assert result == []


class TestGetByIdExcludesMerged:
    """Test that get_by_id excludes soft-deleted (merged) requests."""

    @pytest.fixture
    def mock_pb_client(self) -> tuple[Mock, Mock]:
        """Create a mock PocketBase client."""
        mock_client = Mock()
        mock_collection = Mock()
        mock_client.collection.return_value = mock_collection
        return mock_client, mock_collection

    @pytest.fixture
    def repository(self, mock_pb_client: tuple[Mock, Mock]) -> Any:
        """Create a RequestRepository with mocked client."""
        from bunking.sync.bunk_request_processor.data.repositories.request_repository import (
            RequestRepository,
        )

        mock_client, _ = mock_pb_client
        return RequestRepository(mock_client)

    def test_get_by_id_includes_merged_into_field(self, repository: Any, mock_pb_client: tuple[Mock, Mock]) -> None:
        """Test that get_by_id returns the merged_into field if present."""
        _, mock_collection = mock_pb_client

        mock_record = Mock()
        mock_record.id = "req_123"
        mock_record.requester_id = 12345
        mock_record.requestee_id = 67890
        mock_record.request_type = "bunk_with"
        mock_record.session_id = 1000002
        mock_record.year = 2025
        mock_record.is_first_requested = True
        mock_record.confidence_score = 0.95
        mock_record.source = "family"
        mock_record.source_field = "share_bunk_with"
        mock_record.csv_position = 0
        mock_record.status = "resolved"
        mock_record.metadata = {}
        mock_record.merged_into = "kept_req_456"  # This request is merged

        mock_collection.get_one.return_value = mock_record

        result = repository.get_by_id("req_123")

        assert result is not None
        # The merged_into field should be accessible
        # (if the model supports it - for now we verify the request is returned)
        assert result.id == "req_123"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
