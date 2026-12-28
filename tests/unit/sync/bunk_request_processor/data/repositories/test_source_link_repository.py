"""Test-Driven Development for SourceLinkRepository

Tests the junction table access layer for linking bunk_requests to original_bunk_requests.
This enables cross-run deduplication and partial invalidation.

Schema: bunk_request_sources
- bunk_request (relation): FK to bunk_requests
- original_request (relation): FK to original_bunk_requests
- is_primary (bool): Which source "owns" the request
- created (autodate): When link was created
"""

import sys
from pathlib import Path
from unittest.mock import Mock

import pytest

# Add the parent directory to the path
test_dir = Path(__file__).resolve().parent
project_root = test_dir.parent.parent.parent.parent.parent.parent
sys.path.insert(0, str(project_root))


class TestSourceLinkRepository:
    """Test the SourceLinkRepository for junction table access."""

    @pytest.fixture
    def mock_pb_client(self):
        """Create a mock PocketBase client"""
        mock_client = Mock()
        mock_collection = Mock()
        mock_client.collection.return_value = mock_collection
        return mock_client, mock_collection

    @pytest.fixture
    def repository(self, mock_pb_client):
        """Create a SourceLinkRepository with mocked client"""
        from bunking.sync.bunk_request_processor.data.repositories.source_link_repository import (
            SourceLinkRepository,
        )

        mock_client, _ = mock_pb_client
        return SourceLinkRepository(mock_client)

    def test_add_source_link_creates_junction_record(self, repository, mock_pb_client):
        """Test that add_source_link creates a new junction record."""
        mock_client, mock_collection = mock_pb_client
        mock_collection.create.return_value = Mock(id="link_123")

        result = repository.add_source_link(
            bunk_request_id="br_abc123",
            original_request_id="or_xyz789",
            is_primary=True,
        )

        assert result is True
        mock_collection.create.assert_called_once()

        # Verify the data sent to create
        create_args = mock_collection.create.call_args[0][0]
        assert create_args["bunk_request"] == "br_abc123"
        assert create_args["original_request"] == "or_xyz789"
        assert create_args["is_primary"] is True

    def test_add_source_link_non_primary(self, repository, mock_pb_client):
        """Test adding a non-primary source link (for merged requests)."""
        mock_client, mock_collection = mock_pb_client
        mock_collection.create.return_value = Mock(id="link_456")

        result = repository.add_source_link(
            bunk_request_id="br_abc123",
            original_request_id="or_second",
            is_primary=False,  # Non-primary for merged source
        )

        assert result is True
        create_args = mock_collection.create.call_args[0][0]
        assert create_args["is_primary"] is False

    def test_add_source_link_handles_duplicate_gracefully(self, repository, mock_pb_client):
        """Test that adding duplicate link handles unique constraint error."""
        mock_client, mock_collection = mock_pb_client

        # Simulate unique constraint violation
        mock_collection.create.side_effect = Exception("unique constraint failed")

        result = repository.add_source_link(
            bunk_request_id="br_abc123",
            original_request_id="or_xyz789",
            is_primary=True,
        )

        # Should return False, not raise
        assert result is False


class TestSourceLinkRepositoryMergeScenarios:
    """Test source link repository in merge scenarios."""

    @pytest.fixture
    def mock_pb_client(self):
        """Create a mock PocketBase client"""
        mock_client = Mock()
        mock_collection = Mock()
        mock_client.collection.return_value = mock_collection
        return mock_client, mock_collection

    @pytest.fixture
    def repository(self, mock_pb_client):
        """Create a SourceLinkRepository with mocked client"""
        from bunking.sync.bunk_request_processor.data.repositories.source_link_repository import (
            SourceLinkRepository,
        )

        mock_client, _ = mock_pb_client
        return SourceLinkRepository(mock_client)

    def test_add_multiple_sources_for_merge(self, repository, mock_pb_client):
        """Test adding multiple source links when merging requests.

        When Field A and Field B both resolve to the same target, the merged
        request should have links to both original_bunk_requests.
        """
        mock_client, mock_collection = mock_pb_client
        mock_collection.create.return_value = Mock(id="link_new")

        # Add primary source (from Field A)
        result1 = repository.add_source_link(
            bunk_request_id="br_merged",
            original_request_id="or_field_a",
            is_primary=True,
        )
        assert result1 is True

        # Add secondary source (from Field B)
        result2 = repository.add_source_link(
            bunk_request_id="br_merged",
            original_request_id="or_field_b",
            is_primary=False,
        )
        assert result2 is True

        assert mock_collection.create.call_count == 2

    def test_merge_moves_all_links(self, repository, mock_pb_client):
        """When merging request B into request A: keep A's links, move B's to A as non-primary."""
        _, mock_collection = mock_pb_client
        mock_collection.get_full_list.return_value = [
            Mock(id="blink1", original_request="orb1"),
            Mock(id="blink2", original_request="orb2"),
        ]

        links = repository.get_links("brabsorbed")
        already_linked = {"ora1", "orb2"}
        writes = repository.move_link_writes(links, "brkept", already_linked)

        # The second original is behind A already, and a request links to an original once.
        assert [(w.method, w.url.rsplit("/", 1)[1], w.body) for w in writes] == [
            ("PATCH", "blink1", {"bunk_request": "brkept", "is_primary": False}),
            ("DELETE", "blink2", None),
        ]
        assert already_linked == {"ora1", "orb1", "orb2"}

    def test_links_that_cannot_be_read_raise(self, repository, mock_pb_client):
        """A merge that took a failed read for "no links" would lose them."""
        _, mock_collection = mock_pb_client
        mock_collection.get_full_list.side_effect = RuntimeError("unavailable")

        with pytest.raises(RuntimeError):
            repository.get_links("brabsorbed")


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
