"""Test-Driven Development for Merge API Endpoint

Tests the /api/requests/merge endpoint that combines multiple bunk_requests
into a single merged request.

Following TDD: These tests are written FIRST to define expected behavior.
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
from tests.unit.api.request_store_fake import OTHER_TARGET, FakeRequestStore, client_for, merge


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


class TestMergeEndpointValidation:
    """Test request validation for merge endpoint."""

    @pytest.fixture
    def client(self) -> TestClient:
        """Create a test client with mocked dependencies."""
        from api.routers.requests import router

        app = FastAPI()
        app.include_router(router)
        _override_auth(app)
        return TestClient(app)

    def test_merge_requires_at_least_two_requests(self, client: TestClient) -> None:
        """Test that merge fails with fewer than 2 requests."""
        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["singleid0000000"],
                "keep_target_from": "singleid0000000",
                "final_type": "bunk_with",
            },
        )

        assert response.status_code == 422  # Validation error
        # FastAPI returns validation errors as a list
        error_detail = str(response.json()["detail"]).lower()
        assert "at least 2" in error_detail

    def test_merge_needs_two_different_requests(self, client: TestClient) -> None:
        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["singleid0000000", "singleid0000000"],
                "keep_target_from": "singleid0000000",
                "final_type": "bunk_with",
            },
        )

        assert response.status_code == 422
        assert "at least 2" in str(response.json()["detail"]).lower()

    def test_merge_requires_valid_keep_target_from(self, client: TestClient) -> None:
        """Test that keep_target_from must be one of the request_ids."""
        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["id1000000000000", "id2000000000000"],
                "keep_target_from": "notinlist000000",
                "final_type": "bunk_with",
            },
        )

        assert response.status_code == 422
        assert "keep_target_from" in response.json()["detail"].lower()

    def test_merge_requires_valid_request_type(self, client: TestClient) -> None:
        """Test that final_type must be a valid RequestType."""
        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["id1000000000000", "id2000000000000"],
                "keep_target_from": "id1000000000000",
                "final_type": "invalid_type",
            },
        )

        assert response.status_code == 422


class TestMergeEndpointSuccess:
    """What a merge leaves in the database."""

    @pytest.fixture
    def store(self) -> FakeRequestStore:
        return FakeRequestStore()

    @pytest.fixture
    def client(self, store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
        return client_for(store, monkeypatch)

    @pytest.fixture
    def form(self, store: FakeRequestStore) -> str:
        return store.request("form", "bunk_request_form")

    @pytest.fixture
    def note(self, store: FakeRequestStore) -> str:
        return store.request("note", "bunking_notes", requestee_id=OTHER_TARGET)

    def test_merge_combines_source_links(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        """Every source link ends up on the kept request, whose own stays the primary one."""
        assert merge(client, form, note).status_code == 200

        assert store.links_of(form) == [("bunk_request_form", True), ("bunking_notes", False)]
        assert store.links_of(note) == []

    def test_merge_keeps_the_notes_on_a_moved_link(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        merge(client, form, note)

        notes = {row["source_field"]: row["parse_notes"] for row in store.rows("bunk_request_sources")}
        assert notes["bunking_notes"] == "notes on bunking_notes"

    def test_merge_links_a_shared_original_once(self, store: FakeRequestStore, client: TestClient, form: str) -> None:
        """Two requests read from one answer share an original, and a request may link to it only once."""
        second = store.request("second", "bunk_request_form", requestee_id=OTHER_TARGET)

        assert merge(client, form, second).status_code == 200

        assert store.links_of(form) == [("bunk_request_form", True)]
        assert store.links_of(second) == []

    def test_merge_links_requests_older_than_source_links(self, store: FakeRequestStore, client: TestClient) -> None:
        """They have no link, so the original is found by camper and field."""
        kept = store.request("kept", "bunk_request_form", linked=False)
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET, linked=False)
        store.original("bunk_request_form")
        store.original("bunking_notes")

        assert merge(client, kept, other).status_code == 200

        assert store.links_of(kept) == [("bunk_request_form", True), ("bunking_notes", False)]

    def test_merge_a_request_typed_in_by_hand(self, store: FakeRequestStore, client: TestClient, form: str) -> None:
        """It has no original anywhere, and that does not stop a merge."""
        manual = store.request("manual", "manual", requestee_id=OTHER_TARGET, linked=False)

        assert merge(client, form, manual).status_code == 200
        assert store.links_of(form) == [("bunk_request_form", True)]

    def test_merge_combines_source_fields(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        response = merge(client, form, note)

        assert store.row(form)["source_fields"] == ["bunk_request_form", "bunking_notes"]
        assert response.json()["source_fields"] == ["bunk_request_form", "bunking_notes"]

    def test_merging_again_keeps_the_earlier_source_fields(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        third = store.request("third", "internal_notes", requestee_id=0)
        merge(client, form, note)

        assert merge(client, form, third).status_code == 200

        assert store.row(form)["source_fields"] == ["bunk_request_form", "bunking_notes", "internal_notes"]

    def test_merging_again_remembers_the_earlier_merge(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        """The review table offers Split while this list has anything in it."""
        third = store.request("third", "internal_notes", requestee_id=0)
        merge(client, form, note)
        merge(client, form, third)

        assert store.row(form)["metadata"]["merged_from"] == [note, third]

    def test_merge_keeps_the_kept_requests_own_notes(self, store: FakeRequestStore, client: TestClient) -> None:
        """The split dialog shows this text as the kept request's. A merge only adds what it did not have."""
        first = store.request("first", "bunk_request_form", metadata={"original_text": "first", "note": "added"})
        second = store.request(
            "second", "bunking_notes", requestee_id=OTHER_TARGET, metadata={"original_text": "second"}
        )

        merge(client, first, second, keep=second)

        metadata = store.row(second)["metadata"]
        assert (metadata["original_text"], metadata["note"]) == ("second", "added")

    @pytest.mark.parametrize(
        "note", ["before_session_move", "first_name_not_enough", "fuller_name", "status_changed_at"]
    )
    def test_a_note_about_one_request_alone_is_not_copied(
        self, store: FakeRequestStore, client: TestClient, note: str
    ) -> None:
        """After a split the nightly job would read it as the kept request's own."""
        picked = store.request("picked", "bunk_request_form", metadata={"text": "x"})
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET, metadata={note: "y"})

        assert merge(client, picked, other).status_code == 200
        assert note not in store.row(picked)["metadata"]

    def test_a_request_listed_twice_is_merged_once(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        response = merge(client, form, form, note)

        assert response.json()["merged_request_ids"] == [note]
        assert store.live() == [form]

    def test_merge_preserves_highest_confidence(self, store: FakeRequestStore, client: TestClient) -> None:
        low = store.request("low", "bunk_request_form", confidence_score=0.75)
        high = store.request("high", "bunking_notes", requestee_id=OTHER_TARGET, confidence_score=0.98)

        assert merge(client, low, high).json()["confidence_score"] == 0.98
        assert store.row(low)["confidence_score"] == 0.98

    def test_merge_soft_deletes_merged_requests(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        """The merged-away request is hidden behind the kept one, with everything it held."""
        before = store.everything()["bunk_requests"][note]

        merge(client, form, note)

        assert store.row(note) == {**before, "merged_into": form}

    def test_merge_returns_merged_request_id(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        body = merge(client, form, note).json()

        assert body["merged_request_id"] == form
        assert body["merged_request_ids"] == [note]
        assert "deleted_request_ids" not in body

    def test_merge_promotes_winning_source_field_by_priority(
        self, store: FakeRequestStore, client: TestClient, form: str, note: str
    ) -> None:
        """Kept record's source_field is upgraded to the highest-priority source.

        Mirrors the sync-merge fix (#1666): the surviving row must reflect the
        most-authoritative origin even when staff kept the lower-priority request.
        """
        assert merge(client, note, form).status_code == 200

        assert store.live() == [note]
        assert store.row(note)["source_field"] == "bunk_request_form"

    def test_merge_keeps_source_field_when_kept_is_highest_priority(
        self, store: FakeRequestStore, client: TestClient, note: str
    ) -> None:
        """A high-priority kept request retains its own source_field after merge."""
        manual = store.request("manual", "manual")

        assert merge(client, manual, note).status_code == 200
        assert store.row(manual)["source_field"] == "manual"

    def test_the_form_stays_the_source_beside_one_typed_in_by_hand(
        self, store: FakeRequestStore, client: TestClient, form: str
    ) -> None:
        """Both are the family's, so the request staff kept keeps its source, whichever is surer."""
        manual = store.request("manual", "manual", confidence_score=0.99)

        assert merge(client, form, manual).status_code == 200
        assert store.row(form)["source_field"] == "bunk_request_form"


class TestStaffJustPickedTheCamper:
    """Picking a camper approves a request. When the pick led to this merge, the merged request is approved too."""

    @pytest.fixture
    def store(self) -> FakeRequestStore:
        return FakeRequestStore()

    @pytest.fixture
    def client(self, store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
        return client_for(store, monkeypatch)

    @pytest.mark.parametrize("status", ["pending", "declined"])
    def test_the_merged_request_is_approved(self, store: FakeRequestStore, client: TestClient, status: str) -> None:
        picked = store.request("picked", "bunk_request_form", status=status)
        edited = store.request("edited", "bunking_notes", requestee_id=OTHER_TARGET, status="pending")

        response = merge(client, picked, edited, status="resolved")

        assert response.status_code == 200, response.text
        assert store.live() == [picked]
        assert store.row(picked)["status"] == "resolved"
        assert store.row(picked)["staff_touched"] is True

    @pytest.mark.parametrize("status", ["pending", "declined"])
    def test_without_a_pick_it_keeps_the_status_of_the_request_staff_chose(
        self, store: FakeRequestStore, client: TestClient, status: str
    ) -> None:
        chosen = store.request("chosen", "bunk_request_form", status=status)
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET)

        assert merge(client, chosen, other).status_code == 200
        assert store.row(chosen)["status"] == status

    def test_the_nightly_job_no_longer_puts_it_back(self, store: FakeRequestStore, client: TestClient) -> None:
        """As with Approve on the row (`releaseOnStaffSave`): the job's note and its reason go, the rest stays."""
        picked = store.request(
            "picked",
            "bunk_request_form",
            status="declined",
            disposition_reason="session_mismatch",
            metadata={"before_session_move": {"status": "pending", "disposition_reason": "needs_review"}, "text": "x"},
        )
        edited = store.request("edited", "bunking_notes", requestee_id=OTHER_TARGET)

        assert merge(client, picked, edited, status="resolved").status_code == 200
        assert "before_session_move" not in store.row(picked)["metadata"]
        assert store.row(picked)["metadata"]["text"] == "x"
        assert store.row(picked)["disposition_reason"] == ""

    def test_any_other_reason_stays(self, store: FakeRequestStore, client: TestClient) -> None:
        picked = store.request(
            "picked", "bunk_request_form", status="declined", disposition_reason="target_not_attending"
        )
        edited = store.request("edited", "bunking_notes", requestee_id=OTHER_TARGET)

        assert merge(client, picked, edited, status="resolved").status_code == 200
        assert store.row(picked)["disposition_reason"] == "target_not_attending"

    @pytest.mark.parametrize("status", ["pending", "declined", "merged"])
    def test_approved_is_the_only_status_it_takes(
        self, store: FakeRequestStore, client: TestClient, status: str
    ) -> None:
        picked = store.request("picked", "bunk_request_form")
        edited = store.request("edited", "bunking_notes", requestee_id=OTHER_TARGET)
        before = store.everything()

        assert merge(client, picked, edited, status=status).status_code == 422
        assert store.everything() == before


class TestMergeEndpointErrors:
    """Test error handling for merge endpoint."""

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

    def test_merge_fails_if_request_not_found(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that merge fails if one of the requests doesn't exist."""
        client, mock_request_repo, mock_source_link_repo = client_with_mocks

        mock_request_repo.get_by_id.return_value = None  # Request not found

        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["req100000000000", "req200000000000"],
                "keep_target_from": "req100000000000",
                "final_type": "bunk_with",
            },
        )

        assert response.status_code == 404
        assert "not found" in response.json()["detail"].lower()

    def test_merge_fails_for_different_requesters(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that merge fails if requests have different requesters."""
        client, mock_request_repo, mock_source_link_repo = client_with_mocks

        request_1 = Mock()
        request_1.id = "req100000000000"
        request_1.requester_cm_id = 12345
        request_1.session_cm_id = 1000002
        request_1.merged_into = None
        request_1.request_type = Mock(value="bunk_with")

        request_2 = Mock()
        request_2.id = "req200000000000"
        request_2.requester_cm_id = 99999  # Different requester
        request_2.session_cm_id = 1000002
        request_2.merged_into = None
        request_2.request_type = Mock(value="bunk_with")

        mock_request_repo.get_by_id.side_effect = lambda id: {
            "req100000000000": request_1,
            "req200000000000": request_2,
        }.get(id)

        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["req100000000000", "req200000000000"],
                "keep_target_from": "req100000000000",
                "final_type": "bunk_with",
            },
        )

        assert response.status_code == 400
        assert "same requester" in response.json()["detail"].lower()

    def test_merge_fails_for_different_sessions(self, client_with_mocks: tuple[TestClient, Mock, Mock]) -> None:
        """Test that merge fails if requests have different sessions."""
        client, mock_request_repo, mock_source_link_repo = client_with_mocks

        request_1 = Mock()
        request_1.id = "req100000000000"
        request_1.requester_cm_id = 12345
        request_1.session_cm_id = 1000002
        request_1.merged_into = None
        request_1.request_type = Mock(value="bunk_with")

        request_2 = Mock()
        request_2.id = "req200000000000"
        request_2.requester_cm_id = 12345
        request_2.session_cm_id = 1000003  # Different session
        request_2.merged_into = None
        request_2.request_type = Mock(value="bunk_with")

        mock_request_repo.get_by_id.side_effect = lambda id: {
            "req100000000000": request_1,
            "req200000000000": request_2,
        }.get(id)

        response = client.post(
            "/api/requests/merge",
            json={
                "request_ids": ["req100000000000", "req200000000000"],
                "keep_target_from": "req100000000000",
                "final_type": "bunk_with",
            },
        )

        assert response.status_code == 400
        assert "same session" in response.json()["detail"].lower()


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
