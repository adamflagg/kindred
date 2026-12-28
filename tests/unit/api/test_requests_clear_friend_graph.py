"""Merging or splitting requests changes who asked for whom, so the friend graphs the API keeps are dropped at once."""

from __future__ import annotations

from collections.abc import Iterator

import networkx as nx
import pytest
from fastapi.testclient import TestClient

from api.dependencies import graph_cache
from tests.unit.api.request_store_fake import OTHER_TARGET, FakeRequestStore, client_for, merge, split

SESSION, YEAR = 1000002, 2025


@pytest.fixture(autouse=True)
def _a_graph_on_file() -> Iterator[None]:
    graph_cache.clear()
    _keep_a_graph()
    yield
    graph_cache.clear()


def _keep_a_graph() -> None:
    graph_cache.get_session_graph(SESSION, YEAR)  # a read comes before every store
    graph_cache.cache_session_graph(SESSION, YEAR, nx.DiGraph())
    assert _on_file()


def _on_file() -> bool:
    return graph_cache.get_session_graph(SESSION, YEAR) is not None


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


def test_a_merge_drops_it(client: TestClient, pair: tuple[str, str]) -> None:
    assert merge(client, *pair).status_code == 200
    assert not _on_file()


def test_a_split_drops_it(client: TestClient, pair: tuple[str, str]) -> None:
    assert merge(client, *pair).status_code == 200
    _keep_a_graph()

    assert split(client, *pair).status_code == 200
    assert not _on_file()


def test_a_save_nobody_confirmed_drops_it_too(
    store: FakeRequestStore, client: TestClient, pair: tuple[str, str]
) -> None:
    store.unreachable = True

    assert merge(client, *pair).status_code == 504
    assert not _on_file()
