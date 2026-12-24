"""Merging and splitting requests saves everything or nothing, and says so when it saved nothing."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.unit.api.request_store_fake import OTHER_TARGET, FakeRequestStore, client_for, merge, split


@pytest.fixture
def store() -> FakeRequestStore:
    return FakeRequestStore()


@pytest.fixture
def client(store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    return client_for(store, monkeypatch)


@pytest.fixture
def pair(store: FakeRequestStore) -> tuple[str, str]:
    return (
        store.request("kept", "bunk_request_form"),
        store.request("other", "bunking_notes", requestee_id=OTHER_TARGET),
    )


class TestMerge:
    # The kept request, the merged-away one, and its source link: one refusal in each place.
    @pytest.mark.parametrize("position", [0, 1, 2])
    def test_a_save_that_fails_part_way_changes_nothing(
        self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str], position: int
    ) -> None:
        before = store.everything()
        store.refuse_at = (position, 400)

        response = merge(client, *pair)

        assert response.status_code == 400
        assert store.everything() == before

        store.refuse_at = None
        assert merge(client, *pair).status_code == 200
        assert store.live() == [pair[0]]

    def test_it_is_one_save(self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str]) -> None:
        merge(client, *pair)

        assert len(store.batches) == 1
        assert len(store.batches[0]) == 3

    def test_no_answer_from_the_database_says_so(
        self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str]
    ) -> None:
        store.unreachable = True

        response = merge(client, *pair)

        assert response.status_code == 504
        assert "may or may not" in response.json()["detail"]

    def test_source_links_that_cannot_be_read_stop_the_merge(
        self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str]
    ) -> None:
        """Going on without them would merge the requests and lose what they came from."""
        before = store.everything()
        store.unreadable.add("bunk_request_sources")

        assert merge(client, *pair).status_code == 502
        assert store.everything() == before

    def test_a_request_already_merged_away_refuses_it(
        self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str]
    ) -> None:
        """From a list that has not refreshed. Hiding each behind the other would leave staff with neither."""
        assert merge(client, *pair).status_code == 200
        before = store.everything()

        response = merge(client, *pair, keep=pair[1])

        assert response.status_code == 409
        assert "already merged" in response.json()["detail"]
        assert store.everything() == before


class TestSplit:
    @pytest.mark.parametrize("position", [0, 1, 2])
    def test_a_save_that_fails_part_way_changes_nothing(
        self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str], position: int
    ) -> None:
        third = store.request("third", "internal_notes", requestee_id=0)
        assert merge(client, *pair, third).status_code == 200
        before = store.everything()
        store.refuse_at = (position, 400)

        response = split(client, pair[0], pair[1], third)

        assert response.status_code == 400
        assert store.everything() == before

        store.refuse_at = None
        assert split(client, pair[0], pair[1], third).status_code == 200
        assert store.live() == [pair[0], pair[1], third]

    def test_a_request_split_off_by_someone_else_first_is_a_conflict(
        self, store: FakeRequestStore, client: TestClient, pair: tuple[str, str]
    ) -> None:
        merge(client, *pair)
        store.before_batch = lambda: store.tables["bunk_requests"].pop(pair[1], None)  # type: ignore[assignment]

        response = split(client, *pair)

        assert response.status_code == 409
        assert store.row(pair[0])["metadata"]["merged_from"] == [pair[1]]
