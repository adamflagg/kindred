"""Test-Driven Development for Split API Endpoint

Tests the /api/requests/split endpoint that splits a merged bunk_request
into separate requests.

Updated: Now uses absorbed request IDs directly (soft-deleted bunk_requests)
instead of original_bunk_request IDs from source links.
"""

import sys
from collections.abc import Generator
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

test_dir = Path(__file__).resolve().parent
project_root = test_dir.parent.parent.parent
sys.path.insert(0, str(project_root))

from bunking.auth_middleware import AuthUser, get_current_user
from tests.unit.api.request_store_fake import OTHER_TARGET, TARGET, FakeRequestStore, client_for, merge, split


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

    def test_a_row_that_only_names_the_child_is_no_source_of_what_stays(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """The sync hides one of the other speaker's behind a request without joining the two (_answer_only_named)."""
        joined = {"merged_sources": [{"source_field": "bunking_notes"}, {"source_field": "internal_notes"}]}
        both = ["bunking_notes", "internal_notes"]
        kept = store.request("kept", "bunking_notes", source_fields=both, metadata=joined)
        behind = {"merged_into": kept}
        note = store.request("note", "internal_notes", metadata={"joined_into": kept}, **behind)
        named = {"joined_into": kept, "only_named": True}
        form = store.request("form", "bunk_request_form", status="pending", metadata=named, **behind)

        response = split(client, kept, note)

        assert response.json()["updated_source_fields"] == ["bunking_notes"]
        row = store.tables["bunk_requests"][kept]
        assert row["source_fields"] == ["bunking_notes"]
        assert "merged_sources" not in row["metadata"]
        assert store.tables["bunk_requests"][form]["merged_into"] == kept

    def test_split_restores_absorbed_request(
        self, store: FakeRequestStore, client: TestClient, merged: list[str]
    ) -> None:
        """It comes back as it was, not as a new request, and the sync is told not to join the two again."""
        form, note, _ = merged
        before = store.everything()["bunk_requests"][note]

        assert split(client, form, note).status_code == 200

        apart = {**(before["metadata"] or {}), "split_apart": True}
        assert store.row(note) == {**before, "merged_into": "", "metadata": apart}
        assert store.row(form)["metadata"]["split_apart"] is True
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

    def test_what_was_behind_the_one_split_off_is_no_longer_listed(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Staff declined a note with the other note behind it, and then their own field led both."""
        listed = [{"source_field": f} for f in ("staff_not_bunk_with", "bunking_notes", "internal_notes")]
        field = store.request(
            "field",
            "staff_not_bunk_with",
            "not_bunk_with",
            status="pending",
            source_fields=[s["source_field"] for s in listed],
            metadata={"merged_sources": listed},
        )
        note = store.request(
            "note",
            "bunking_notes",
            "not_bunk_with",
            status="declined",
            staff_touched=True,
            source_fields=["bunking_notes", "internal_notes"],
            merged_into=field,
            metadata={"joined_into": field},
        )
        store.request("other", "internal_notes", "not_bunk_with", merged_into=note, metadata={"joined_into": note})

        assert split(client, field, note).status_code == 200

        assert store.row(field)["source_fields"] == ["staff_not_bunk_with"]
        assert "merged_sources" not in store.row(field)["metadata"]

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


class TestWhatTheKeptRequestStillComesFrom:
    """A merge gives the kept request the strongest source of all of them. A split takes away what leaves with it."""

    @pytest.fixture
    def store(self) -> FakeRequestStore:
        return FakeRequestStore()

    @pytest.fixture
    def client(self, store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
        return client_for(store, monkeypatch)

    def test_a_staff_note_is_a_staff_note_again(self, store: FakeRequestStore, client: TestClient) -> None:
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        assert merge(client, note, form).status_code == 200
        assert store.row(note)["source_field"] == "bunk_request_form"

        response = split(client, note, form)

        assert response.status_code == 200, response.text
        assert store.row(note)["source_field"] == "bunking_notes"
        assert store.row(note)["source_fields"] == ["bunking_notes"]
        assert response.json()["updated_source_fields"] == ["bunking_notes"]
        assert store.row(form)["source_field"] == "bunk_request_form"

    def test_the_strongest_source_left_counts(self, store: FakeRequestStore, client: TestClient) -> None:
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        by_hand = store.request("byhand", "manual", requestee_id=0, linked=False)
        assert merge(client, note, form, by_hand).status_code == 200

        assert split(client, note, form).status_code == 200

        assert store.row(note)["source_field"] == "manual"
        assert store.row(note)["source_fields"] == ["bunking_notes", "manual"]

    def test_of_two_equally_strong_sources_its_own_counts(self, store: FakeRequestStore, client: TestClient) -> None:
        internal = store.request("internal", "internal_notes")
        note = store.request("note", "bunking_notes", requestee_id=0)
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        assert merge(client, note, internal, form, keep=internal).status_code == 200

        assert split(client, internal, form).status_code == 200

        assert store.row(internal)["source_field"] == "internal_notes"
        assert store.row(internal)["source_fields"] == ["bunking_notes", "internal_notes"]

    def test_its_own_source_stays_when_another_request_from_it_leaves(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Every source is one of a merged-in request, so only the kept request's own link tells which is its own."""
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        second_note = store.request("second", "bunking_notes", requestee_id=OTHER_TARGET)
        assert merge(client, note, form, second_note).status_code == 200

        assert split(client, note, form, second_note).status_code == 200

        assert store.row(note)["source_field"] == "bunking_notes"
        assert store.row(note)["source_fields"] == ["bunking_notes"]

    def test_a_source_of_its_own_that_no_other_request_has_beats_its_link(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Merged away and split off again, the note has lost its link. The next merge links it to the form's answer,
        because that is the first source in its list. The list still says what is its own."""
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        by_hand = store.request("byhand", "manual", requestee_id=0, linked=False)
        internal = store.request("internal", "internal_notes", requestee_id=0)
        assert merge(client, form, note, keep=note).status_code == 200
        assert merge(client, by_hand, note).status_code == 200
        assert split(client, by_hand, note).status_code == 200
        assert merge(client, note, internal).status_code == 200
        assert ("bunk_request_form", True) in store.links_of(note)

        assert split(client, note, form).status_code == 200

        assert store.row(note)["source_field"] == "bunking_notes"
        assert store.row(note)["source_fields"] == ["bunking_notes", "internal_notes"]

    def test_a_source_that_is_still_there_goes_on_counting(self, store: FakeRequestStore, client: TestClient) -> None:
        """An age preference keeps its own source when merged with a stronger one (see _pick_survivor)."""
        ages: dict[str, Any] = {"request_type": "age_preference", "requestee_id": 0}
        note = store.request("note", "bunking_notes", **ages)
        form = store.request("form", "bunk_request_form", **ages)
        dropdown = store.request("dropdown", "socialize_with", **ages)
        assert merge(client, note, form, dropdown, final_type="age_preference").status_code == 200
        assert store.row(note)["source_field"] == "bunking_notes"

        response = split(client, note, dropdown)

        assert response.status_code == 200, response.text
        assert store.row(note)["source_field"] == "bunking_notes"
        assert store.row(note)["source_fields"] == ["bunking_notes", "bunk_request_form"]

    def test_without_a_link_it_stays_as_it_was(self, store: FakeRequestStore, client: TestClient) -> None:
        """Nothing stored says which of the two sources was the kept request's own."""
        both: dict[str, Any] = {"source_fields": ["bunking_notes", "bunk_request_form"], "linked": False}
        kept = store.request("kept", "bunk_request_form", **both)
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET, merged_into=kept, linked=False)
        note = store.request("note", "bunking_notes", requestee_id=0, merged_into=kept, linked=False)

        assert split(client, kept, form, note).status_code == 200

        assert store.row(kept)["source_field"] == "bunk_request_form"
        assert store.row(kept)["source_fields"] == ["bunk_request_form"]

    def test_a_split_that_cannot_read_the_links_changes_nothing(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        second_note = store.request("second", "bunking_notes", requestee_id=OTHER_TARGET)
        assert merge(client, note, form, second_note).status_code == 200
        before = store.everything()
        store.unreadable.add("bunk_request_sources")

        response = split(client, note, form)

        assert response.status_code == 502, response.text
        assert store.everything() == before

    def test_a_split_that_would_leave_two_of_the_same_request_is_refused(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """The note was read again after the merge and made its own request, so the kept one can't go back to it."""
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        assert merge(client, note, form).status_code == 200
        store.request("again", "bunking_notes")
        before = store.everything()

        response = split(client, note, form)

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert "nothing was changed" in detail
        assert "then split again" in detail
        assert "split it off first" not in detail
        assert store.everything() == before

    def test_splitting_off_more_is_not_advised_when_it_cannot_help(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """The other note stays in the way, merged in or split off: this request goes back to being a note about the
        same person. With its type from before the merge it is not the same one."""
        note = store.request("note", "bunking_notes", "not_bunk_with")
        second_note = store.request("second", "bunking_notes")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        assert merge(client, note, second_note, form).status_code == 200

        alone = split(client, note, form)
        both = split(client, note, form, second_note)

        assert (alone.status_code, both.status_code) == (409, 409)
        assert "split it off as well" not in alone.json()["detail"]
        assert "Change this request's type, then split again" in alone.json()["detail"]
        store.row(note)["request_type"] = "not_bunk_with"
        assert split(client, note, form).status_code == 200

    def test_splitting_off_the_same_one_too_is_advised_when_it_helps(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Only the merged-in request typed by hand makes this one the same as it."""
        note = store.request("note", "bunking_notes")
        by_hand = store.request("byhand", "manual", linked=False)
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)
        assert merge(client, form, note, by_hand, keep=note).status_code == 200

        alone = split(client, note, form)

        assert alone.status_code == 409
        assert "split it off as well" in alone.json()["detail"]
        assert split(client, note, form, by_hand).status_code == 200
        assert store.row(note)["source_field"] == "bunking_notes"

    def test_a_split_that_would_leave_a_type_its_source_cannot_have_is_refused(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Staff can change the type after a merge. The solver has no rule for this pair, and scoring would fail."""
        dropdown = store.request("dropdown", "socialize_with", "age_preference", requestee_id=0)
        form = store.request("form", "bunk_request_form", "age_preference", requestee_id=OTHER_TARGET)
        assert merge(client, dropdown, form, final_type="age_preference").status_code == 200
        store.row(dropdown).update(request_type="bunk_with", requestee_id=TARGET)
        before = store.everything()

        response = split(client, dropdown, form)

        assert response.status_code == 400
        assert "can't be 'bunk with'" in response.json()["detail"]
        assert store.everything() == before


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
