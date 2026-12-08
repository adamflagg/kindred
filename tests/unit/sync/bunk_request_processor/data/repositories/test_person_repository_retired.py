"""A retired person (CampMinder stopped returning them; the nightly keeps the row and stamps `retired_at`) is never a
bunk-request name-match candidate (owner ruling OD-08 = (a), "the mix": hidden where staff choose something).

The name cache already loads live persons only (#3303); these pin the repository's own PocketBase fallbacks to the
same rule, so a lookup without the cache cannot offer a person the cache would not. Fictional names only."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from bunking.sync.bunk_request_processor.data.repositories.person_repository import PersonRepository

RETIRED_ON = "2026-11-03 02:00:00.000Z"


def _record(cm_id: int, first: str, last: str, retired_at: str = "") -> SimpleNamespace:
    return SimpleNamespace(
        cm_id=cm_id,
        first_name=first,
        last_name=last,
        preferred_name="",
        grade=5,
        year=2026,
        retired_at=retired_at,
        parent_names=json.dumps([{"first": "Pat", "last": last}]),  # stored as JSON text
    )


# Two Olivia Chens: the live record, and the merged-away copy the nightly retired.
LIVE = _record(1000006, "Olivia", "Chen")
RETIRED = _record(1000004, "Olivia", "Chen", RETIRED_ON)


@pytest.fixture
def pb() -> MagicMock:
    client = MagicMock()
    collection = client.collection.return_value
    collection.get_list.return_value = SimpleNamespace(items=[LIVE, RETIRED], total_pages=1)
    collection.get_full_list.return_value = [LIVE, RETIRED]
    return client


@pytest.fixture
def repo(pb: MagicMock) -> PersonRepository:
    PersonRepository._from_factory = True
    try:
        return PersonRepository(pb)
    finally:
        PersonRepository._from_factory = False


@pytest.mark.parametrize(
    "search",
    [
        pytest.param(lambda r: r.find_by_name("Olivia", "Chen", year=2026), id="find_by_name"),
        pytest.param(lambda r: r.find_by_first_name("Olivia", year=2026), id="find_by_first_name"),
        pytest.param(lambda r: r.find_by_last_name("Chen", year=2026), id="find_by_last_name"),
        pytest.param(
            lambda r: r.find_by_first_and_parent_surname("Olivia", "Chen", year=2026), id="find_by_parent_surname"
        ),
        pytest.param(lambda r: r.find_by_normalized_name("olivia chen", year=2026), id="find_by_normalized_name"),
        pytest.param(lambda r: r.find_by_normalized_name("olivia chen"), id="find_by_normalized_name_any_year"),
        pytest.param(lambda r: r.get_all_for_phonetic_matching(year=2026), id="phonetic_pool"),
        pytest.param(lambda r: r.get_all_for_phonetic_matching(), id="phonetic_pool_any_year"),
        pytest.param(lambda r: list(r.bulk_find_by_cm_ids([1000004, 1000006]).values()), id="bulk_find_by_cm_ids"),
    ],
)
def test_a_name_search_offers_the_live_person_and_never_the_retired_copy(repo: PersonRepository, search: Any) -> None:
    found = search(repo)
    assert [p.cm_id for p in found] == [1000006]


def test_a_retired_person_is_not_found_by_their_campminder_id(repo: PersonRepository, pb: MagicMock) -> None:
    """With the name cache, find_by_cm_id already answers None for a retired person; the fallback agrees."""
    pb.collection.return_value.get_list.return_value = SimpleNamespace(items=[RETIRED], total_pages=1)
    assert repo.find_by_cm_id(1000004) is None


def test_a_live_person_is_still_found_by_their_campminder_id(repo: PersonRepository, pb: MagicMock) -> None:
    pb.collection.return_value.get_list.return_value = SimpleNamespace(items=[LIVE], total_pages=1)
    found = repo.find_by_cm_id(1000006)
    assert found is not None
    assert found.cm_id == 1000006


def test_a_session_roster_offers_only_its_live_people(repo: PersonRepository, pb: MagicMock) -> None:
    session = SimpleNamespace(cm_id=1000101)
    attendees = [SimpleNamespace(person_id=p, expand={"session": session}) for p in (1000004, 1000006)]
    pb.collection.return_value.get_full_list.return_value = attendees
    assert [p.cm_id for p in repo.find_by_session(1000101, 2026)] == [1000006]


# The same person across seasons: a retired 2025 row and a live 2026 row. The by-id fallbacks read every year and
# keep only one row (find_by_cm_id) or a page the size of the id list (bulk, session), so the retired row must never
# take the slot the live row needs. A PocketBase stand-in that honours the live clause, as PocketBase does.
STALE_2025 = SimpleNamespace(**{**vars(_record(1000006, "Olivia", "Chen", RETIRED_ON)), "year": 2025})


def _honours_live_clause(query_params: dict[str, Any]) -> SimpleNamespace:
    live_only = "retired_at = ''" in query_params.get("filter", "")
    items = [LIVE] if live_only else [STALE_2025, LIVE]
    return SimpleNamespace(items=items[: query_params.get("perPage", len(items))], total_pages=1)


@pytest.mark.parametrize(
    "lookup",
    [
        pytest.param(lambda r: [r.find_by_cm_id(1000006)], id="find_by_cm_id"),
        pytest.param(lambda r: list(r.bulk_find_by_cm_ids([1000006]).values()), id="bulk_find_by_cm_ids"),
        pytest.param(lambda r: r.find_by_session(1000101, 2026), id="find_by_session"),
    ],
)
def test_a_by_id_lookup_finds_the_live_row_when_an_older_season_row_is_retired(
    repo: PersonRepository, pb: MagicMock, lookup: Any
) -> None:
    session = SimpleNamespace(cm_id=1000101)
    pb.collection.return_value.get_full_list.return_value = [
        SimpleNamespace(person_id=1000006, expand={"session": session})
    ]
    pb.collection.return_value.get_list.side_effect = lambda query_params: _honours_live_clause(query_params)
    found = lookup(repo)
    assert [p.cm_id for p in found if p is not None] == [1000006]
