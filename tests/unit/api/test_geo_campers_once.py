"""Both lists on Geo Data count each camper once, and follow "Active enrollees only" (owner, 2026-12-26).

A `normalized_mappings` row is one sign-up (person + session), whatever its status, so counting rows counts a camper
in two sessions twice. The rule is `GeoService._campers_once`, and every count on the page goes through it.
"""

from __future__ import annotations

from collections.abc import Generator
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from pocketbase.models.record import Record

from api.services.geo_service import GeoService, clear_person_id_cache

pytestmark = pytest.mark.asyncio

RIVERSIDE = "Riverside Elementary"
HILLCREST = "Hillcrest High"
OAK_VALLEY = "Oak Valley Middle"


def signup(person: str, session: str, original: str, normalized: str, **fields: Any) -> Record:
    """One `normalized_mappings` row: this person's place name on this one sign-up."""
    return Record(
        {
            "id": f"{person}-{session}",
            "collectionId": "y",
            "collectionName": "normalized_mappings",
            "category": "school",
            "original_value": original,
            "normalized_value": normalized,
            "confidence": 1,
            "person": person,
            "session": session,
            "year": 2026,
            "address_city": "",
            "address_state": "CA",
            "address_country": "US",
            **fields,
        }
    )


# emma: two sessions, enrolled. liam: one, enrolled. olivia: two, both cancelled. noah: the only one at Hillcrest, cancelled.
SIGNUPS = [
    signup("emma", "s1", "riverside elem", RIVERSIDE, confidence=0.9),
    signup("emma", "s2", "riverside elem", RIVERSIDE, confidence=0.9),
    signup("liam", "s1", RIVERSIDE, RIVERSIDE),
    signup("olivia", "s1", "Riverside El.", RIVERSIDE, confidence=0.8),
    signup("olivia", "s2", "Riverside El.", RIVERSIDE, confidence=0.8),
    signup("noah", "s1", "hillcrest", HILLCREST, address_city="Hillcrest"),
]
ENROLLED = ["emma", "liam"]


@pytest.fixture(autouse=True)
def _nothing_remembered() -> Generator[None]:
    clear_person_id_cache()
    yield
    clear_person_id_cache()


@pytest.fixture(autouse=True)
def _no_lists() -> Generator[None]:
    """No listed schools and no spots, so every name is on the left too."""
    with (
        patch("api.services.geo_service._load_static_lookup", return_value={}),
        patch("api.services.geo_service._load_static_coords", return_value={}),
        patch("api.services.geo_service._load_static_location", return_value={}),
    ):
        yield


def geo(signups: list[Record], enrolled: list[str]) -> GeoService:
    rows: dict[str, list[Any]] = {
        "normalized_mappings": signups,
        "attendees": [MagicMock(person=person) for person in enrolled],
    }

    def full_list(name: str, query_params: dict[str, str]) -> list[Any]:
        found = rows.get(name, [])
        for each in (HILLCREST, RIVERSIDE):
            if f'normalized_value = "{each}"' in query_params["filter"]:
                return [row for row in found if row.normalized_value == each]
        return found

    pb = MagicMock()
    pb.collection.side_effect = lambda name: MagicMock(
        get_full_list=lambda batch, query_params: full_list(name, query_params),
    )
    return GeoService(pb)


async def left(service: GeoService, active_only: bool) -> dict[str, int]:
    gaps = await service.get_gaps("school", 2026, active_only)
    return {
        gap.name: gap.count
        for gap in [*gaps.canonical_no_coords, *gaps.non_canonical_grouped, *gaps.non_canonical_ungrouped]
    }


async def right(service: GeoService, active_only: bool) -> dict[str, int]:
    found = await service.search_canonicals("school", "", 2026, in_use_only=True, active_only=active_only)
    return {entry.canonical_name: entry.camper_count for entry in found.results}


@pytest.mark.parametrize("active_only", [True, False])
async def test_a_camper_in_two_sessions_counts_once(active_only: bool) -> None:
    service = geo(SIGNUPS[:2], ["emma"])
    assert (await left(service, active_only), await right(service, active_only)) == ({RIVERSIDE: 1}, {RIVERSIDE: 1})


async def test_a_cancelled_camper_counts_only_while_the_box_is_off() -> None:
    service = geo(SIGNUPS, ENROLLED)
    ticked, unticked = await right(service, True), await right(service, False)
    assert (ticked[RIVERSIDE], unticked[RIVERSIDE]) == (2, 3)


@pytest.mark.parametrize("active_only", [True, False])
async def test_the_two_lists_agree_on_every_name_both_show(active_only: bool) -> None:
    service = geo(SIGNUPS, ENROLLED)
    on_the_left, on_the_right = await left(service, active_only), await right(service, active_only)
    assert on_the_left == {name: on_the_right[name] for name in on_the_left}


async def test_a_name_only_cancelled_campers_use_stays_with_a_0_and_its_town() -> None:
    found = await geo(SIGNUPS, ENROLLED).search_canonicals("school", "", 2026, in_use_only=True, active_only=True)
    entry = next(e for e in found.results if e.canonical_name == HILLCREST)
    assert (entry.camper_count, entry.city, entry.state, entry.source) == (0, "Hillcrest", "CA", "suggested")


async def test_a_listed_name_nobody_has_stays_out_of_the_names_in_use() -> None:
    with patch("api.services.geo_service._load_static_lookup", return_value={"o": OAK_VALLEY, "h": HILLCREST}):
        assert await right(geo(SIGNUPS, ENROLLED), True) == {RIVERSIDE: 2, HILLCREST: 0}


async def test_the_most_popular_name_is_the_one_with_the_most_campers_not_sign_ups() -> None:
    signups = [
        *(signup("emma", f"s{n}", "hillcrest", HILLCREST) for n in range(3)),
        signup("liam", "s1", RIVERSIDE, RIVERSIDE),
        signup("noah", "s1", RIVERSIDE, RIVERSIDE),
    ]
    assert list(await right(geo(signups, []), False)) == [RIVERSIDE, HILLCREST]


@pytest.mark.parametrize(
    ("active_only", "counts"),
    [
        (True, {"riverside elem": 1, RIVERSIDE: 1, "Riverside El.": 0}),
        (False, {"riverside elem": 1, RIVERSIDE: 1, "Riverside El.": 1}),
    ],
)
async def test_the_spellings_under_a_name_add_up_to_its_number(active_only: bool, counts: dict[str, int]) -> None:
    """A spelling only cancelled campers typed stays, with a 0, so staff can still press Fix on it."""
    service = geo(SIGNUPS, ENROLLED)
    sources = (await service.get_sources("school", RIVERSIDE, 2026, active_only)).sources
    assert {s.original_value: s.count for s in sources} == counts
    assert {s.original_value: s.confidence for s in sources} == {
        "riverside elem": 0.9,
        RIVERSIDE: 1,
        "Riverside El.": 0.8,
    }
    assert sum(counts.values()) == (await right(service, active_only))[RIVERSIDE]


async def test_the_states_beside_a_spelling_count_campers_too() -> None:
    sources = (await geo(SIGNUPS, ENROLLED).get_sources("school", RIVERSIDE, 2026, True)).sources
    assert {s.original_value: s.state_distribution for s in sources} == {
        "riverside elem": {"CA": 1},
        RIVERSIDE: {"CA": 1},
        "Riverside El.": {},
    }


async def test_a_row_that_names_nobody_counts_by_itself() -> None:
    """`person` may be blank in the table. Two such rows can't be told to be one camper."""
    service = geo([signup("", "s1", RIVERSIDE, RIVERSIDE), signup("", "s2", RIVERSIDE, RIVERSIDE)], ENROLLED)
    assert (await right(service, False), await right(service, True)) == ({RIVERSIDE: 2}, {RIVERSIDE: 0})
