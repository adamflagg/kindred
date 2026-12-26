"""Test-Driven Development for Split API Endpoint

Tests the /api/requests/split endpoint that splits a merged bunk_request
into separate requests.

Updated: Now uses absorbed request IDs directly (soft-deleted bunk_requests)
instead of original_bunk_request IDs from source links.
"""

import sys
from collections.abc import Generator
from pathlib import Path
from unittest.mock import Mock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

test_dir = Path(__file__).resolve().parent
project_root = test_dir.parent.parent.parent
sys.path.insert(0, str(project_root))

from bunking.auth_middleware import AuthUser, get_current_user
from tests.unit.api.request_store_fake import OTHER_TARGET, FakeRequestStore, client_for, merge, split


def _override_auth(app: FastAPI) -> None:
    """Override auth dependency to provide an admin user for testing."""

    def _mock_admin_user() -> AuthUser:
        return AuthUser(
            username="TestAdmin",
            email="test@example.com",
            display_name="Test Admin",
            groups=["admin"],
            is_admin=True,
        )

    app.dependency_overrides[get_current_user] = _mock_admin_user


class TestSplitEndpointValidation:
    """Test request validation for split endpoint."""

    @pytest.fixture
    def client(self) -> TestClient:
        """Create a test client with mocked dependencies."""
        from api.routers.requests import router

        app = FastAPI()
        app.include_router(router)
        _override_auth(app)
        return TestClient(app)

    def test_split_requires_at_least_one_source(self, client: TestClient) -> None:
        """Test that split fails with empty split_sources."""
        response = client.post(
            "/api/requests/split",
            json={
                "request_id": "req_123",
                "split_sources": [],
            },
        )

        assert response.status_code == 422  # Validation error
        error_detail = str(response.json()["detail"]).lower()
        assert "at least" in error_detail or "empty" in error_detail


class TestSplitEndpointSuccess:
    """What a split leaves in the database.

    ``original_request_id`` is the ID of a merged-away bunk_request, not of an original_bunk_request.
    """

    @pytest.fixture
    def store(self) -> FakeRequestStore:
        return FakeRequestStore()

    @pytest.fixture
    def client(self, store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
        return client_for(store, monkeypatch)

    @pytest.fixture
    def merged(self, store: FakeRequestStore, client: TestClient) -> list[str]:
        """A form request with two notes merged into it."""
        ids = [
            store.request("form", "bunk_request_form"),
            store.request("note", "bunking_notes", requestee_id=OTHER_TARGET),
            store.request("internal", "internal_notes", requestee_id=0),
        ]
        assert merge(client, *ids).status_code == 200
        return ids

    def test_split_restores_absorbed_request(
        self, store: FakeRequestStore, client: TestClient, merged: list[str]
    ) -> None:
        """It comes back as it was, not as a new request."""
        form, note, _ = merged
        before = store.everything()["bunk_requests"][note]

        assert split(client, form, note).status_code == 200

        assert store.row(note) == {**before, "merged_into": ""}
        assert store.live() == [form, note]
        assert len(store.rows("bunk_requests")) == 3

    def test_split_only_needs_to_know_which_requests(
        self, store: FakeRequestStore, client: TestClient, merged: list[str]
    ) -> None:
        """The window no longer asks for a type: it was never used, the request comes back with its own."""
        form, note, _ = merged

        response = client.post(
            "/api/requests/split", json={"request_id": form, "split_sources": [{"original_request_id": note}]}
        )

        assert response.status_code == 200, response.text
        assert store.live() == [form, note]

    def test_split_reads_every_request_merged_in(self, store: FakeRequestStore, client: TestClient) -> None:
        """PocketBase answers 30 rows a page unless told otherwise."""
        form = store.request("form", "bunk_request_form")
        absorbed = [
            store.request(f"note{n:02d}x", "bunking_notes", requestee_id=n, merged_into=form) for n in range(1, 32)
        ]

        response = split(client, form, *absorbed)

        assert response.status_code == 200, response.text
        assert store.live() == [form, *absorbed]

    def test_split_updates_source_fields(self, store: FakeRequestStore, client: TestClient, merged: list[str]) -> None:
        form, note, _ = merged

        response = split(client, form, note)

        assert store.row(form)["source_fields"] == ["bunk_request_form", "internal_notes"]
        assert response.json()["updated_source_fields"] == ["bunk_request_form", "internal_notes"]

    def test_split_keeps_a_source_field_another_request_still_has(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        kept = store.request("kept", "bunking_notes")
        first = store.request("first", "bunking_notes", requestee_id=OTHER_TARGET)
        merge(client, kept, first)

        split(client, kept, first)

        assert store.row(kept)["source_fields"] == ["bunking_notes"]

    def test_split_takes_along_what_was_merged_into_the_request_earlier(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """The internal note went into the note, and the note into the form. The note leaves with both its fields."""
        form = store.request("form", "bunk_request_form")
        note = store.request("note", "bunking_notes", requestee_id=OTHER_TARGET)
        internal = store.request("internal", "internal_notes", requestee_id=0)
        merge(client, note, internal)
        merge(client, form, note)
        assert store.row(form)["source_fields"] == ["bunk_request_form", "bunking_notes", "internal_notes"]

        split(client, form, note)

        assert store.row(form)["source_fields"] == ["bunk_request_form"]
        assert store.row(note)["source_fields"] == ["bunking_notes", "internal_notes"]

    def test_split_keeps_a_field_that_only_an_earlier_merge_still_brings(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        form = store.request("form", "bunk_request_form")
        note = store.request("note", "bunking_notes", requestee_id=OTHER_TARGET)
        internal = store.request("internal", "internal_notes", requestee_id=0)
        second = store.request("second", "internal_notes", requestee_id=OTHER_TARGET)
        merge(client, note, internal)
        merge(client, form, note, second)

        split(client, form, second)

        assert store.row(form)["source_fields"] == ["bunk_request_form", "bunking_notes", "internal_notes"]

    def test_split_returns_restored_request_ids(
        self, store: FakeRequestStore, client: TestClient, merged: list[str]
    ) -> None:
        form, note, internal = merged

        body = split(client, form, note, internal).json()

        assert body["restored_request_ids"] == [note, internal]
        assert "created_request_ids" not in body

    def test_the_kept_request_never_holds_the_others_session_note(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """The note says what the nightly job puts back. Left on the kept one, it would approve it after a split."""
        note = {"status": "resolved", "disposition_reason": "auto_resolved"}
        kept = store.request("kept", "bunk_request_form", status="pending")
        set_aside = store.request(
            "aside", "bunking_notes", status="declined", metadata={"before_session_move": note, "text": "kept"}
        )

        assert merge(client, kept, set_aside).status_code == 200
        assert store.row(kept)["metadata"]["text"] == "kept"
        assert "before_session_move" not in store.row(kept)["metadata"]

        assert split(client, kept, set_aside).status_code == 200
        assert "before_session_move" not in store.row(kept)["metadata"]
        assert store.row(set_aside)["metadata"]["before_session_move"] == note

    def test_the_kept_request_keeps_its_own_session_note(self, store: FakeRequestStore, client: TestClient) -> None:
        own = {"status": "pending", "disposition_reason": "needs_review"}
        others = {"status": "resolved", "disposition_reason": "auto_resolved"}
        kept = store.request("kept", "bunk_request_form", status="declined", metadata={"before_session_move": own})
        other = store.request("other", "bunking_notes", status="declined", metadata={"before_session_move": others})

        assert merge(client, kept, other).status_code == 200
        assert store.row(kept)["metadata"]["before_session_move"] == own

    def test_split_updates_merged_from_metadata(
        self, store: FakeRequestStore, client: TestClient, merged: list[str]
    ) -> None:
        form, note, internal = merged

        split(client, form, note)

        assert store.row(form)["metadata"]["merged_from"] == [internal]


class TestSplitEndpointErrors:
    """Test error handling for split endpoint."""

    @pytest.fixture
    def mock_repos(self) -> tuple[Mock, Mock]:
        """Create mock repositories for testing."""
        mock_request_repo = Mock()
        mock_source_link_repo = Mock()
        return mock_request_repo, mock_source_link_repo

    @pytest.fixture
    def client_with_mocks(self, mock_repos: tuple[Mock, Mock]) -> Generator[tuple[TestClient, Mock, Mock]]:
        """Create test client with mocked repositories."""
        mock_request_repo, mock_source_link_repo = mock_repos

        with patch("api.routers.requests.get_request_repository") as mock_get_req_repo:
            with patch("api.routers.requests.get_source_link_repository") as mock_get_sl_repo:
                mock_get_req_repo.return_value = mock_request_repo
                mock_get_sl_repo.return_value = mock_source_link_repo

                from api.routers.requests import router

                app = FastAPI()
                app.include_router(router)
                _override_auth(app)

                yield TestClient(app), mock_request_repo, mock_source_link_repo

    def test_split_fails_if_request_not_found(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that split fails if the request doesn't exist."""
        client, mock_request_repo, _mock_source_link_repo = client_with_mocks

        mock_request_repo.get_by_id.return_value = None

        response = client.post(
            "/api/requests/split",
            json={
                "request_id": "nonexistent0000",
                "split_sources": [
                    {
                        "original_request_id": "absorbed1230000",
                    }
                ],
            },
        )

        assert response.status_code == 404
        assert "not found" in response.json()["detail"].lower()

    def test_split_fails_if_no_merged_requests(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that split fails if request has no merged requests."""
        client, mock_request_repo, _mock_source_link_repo = client_with_mocks

        kept_request = Mock()
        kept_request.id = "singlerequest00"
        kept_request.source_fields = ["Share Bunk With"]

        mock_request_repo.get_by_id.return_value = kept_request
        mock_request_repo.get_merged_requests.return_value = []  # No absorbed requests

        response = client.post(
            "/api/requests/split",
            json={
                "request_id": "singlerequest00",
                "split_sources": [
                    {
                        "original_request_id": "someid000000000",
                    }
                ],
            },
        )

        assert response.status_code == 400
        assert "no merged requests" in response.json()["detail"].lower()

    def test_split_fails_if_absorbed_request_not_found(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that split fails if the absorbed request ID is not in merged list."""
        client, mock_request_repo, _mock_source_link_repo = client_with_mocks

        kept_request = Mock()
        kept_request.id = "keptrequestid00"
        kept_request.source_fields = ["Share Bunk With", "BunkingNotes Notes"]

        absorbed_request = Mock()
        absorbed_request.id = "absorbed1000000"
        absorbed_request.source_field = "BunkingNotes Notes"

        mock_request_repo.get_by_id.return_value = kept_request
        mock_request_repo.get_merged_requests.return_value = [absorbed_request]

        response = client.post(
            "/api/requests/split",
            json={
                "request_id": "keptrequestid00",
                "split_sources": [
                    {
                        "original_request_id": "wrongabsorbedid",  # Not in merged requests
                    }
                ],
            },
        )

        assert response.status_code == 400
        assert "not a merged request" in response.json()["detail"].lower()


class TestSplitEndpointPrimaryValidation:
    """Test that split endpoint rejects attempts to split the kept request itself.

    The kept request (the one we're splitting from) cannot be split off -
    only absorbed requests can be restored.
    """

    @pytest.fixture
    def mock_repos(self) -> tuple[Mock, Mock]:
        """Create mock repositories for testing."""
        mock_request_repo = Mock()
        mock_source_link_repo = Mock()
        return mock_request_repo, mock_source_link_repo

    @pytest.fixture
    def client_with_mocks(self, mock_repos: tuple[Mock, Mock]) -> Generator[tuple[TestClient, Mock, Mock]]:
        """Create test client with mocked repositories."""
        mock_request_repo, mock_source_link_repo = mock_repos

        with patch("api.routers.requests.get_request_repository") as mock_get_req_repo:
            with patch("api.routers.requests.get_source_link_repository") as mock_get_sl_repo:
                mock_get_req_repo.return_value = mock_request_repo
                mock_get_sl_repo.return_value = mock_source_link_repo

                from api.routers.requests import router

                app = FastAPI()
                app.include_router(router)
                _override_auth(app)

                yield TestClient(app), mock_request_repo, mock_source_link_repo

    def test_split_rejects_kept_request_id(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that split fails when trying to split off the kept request itself."""
        client, mock_request_repo, _mock_source_link_repo = client_with_mocks

        kept_request = Mock()
        kept_request.id = "keptrequestid00"
        kept_request.source_fields = ["Share Bunk With", "BunkingNotes Notes"]

        absorbed_request = Mock()
        absorbed_request.id = "absorbedrequest"
        absorbed_request.source_field = "BunkingNotes Notes"

        mock_request_repo.get_by_id.return_value = kept_request
        mock_request_repo.get_merged_requests.return_value = [absorbed_request]

        # Try to split the KEPT request itself (the "primary")
        response = client.post(
            "/api/requests/split",
            json={
                "request_id": "keptrequestid00",
                "split_sources": [
                    {
                        "original_request_id": "keptrequestid00",  # Same as the request_id!
                    }
                ],
            },
        )

        assert response.status_code == 400
        assert "primary" in response.json()["detail"].lower()


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
