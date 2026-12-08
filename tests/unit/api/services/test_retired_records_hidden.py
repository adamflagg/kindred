"""Owner ruling OD-08 = (a), "the mix": a record CampMinder stopped returning is kept and stamped `retired_at`, and it is
HIDDEN wherever staff choose something -- pickers, dropdowns and search -- without a word about what was hidden. A lookup
of one record by id still resolves it, so history keeps working.

Fictional only: the Chen household 1000004 (merged away in CampMinder, retired) and 1000006 (the one kept), each with an
Olivia Chen; Women's Weekend 1000002 is live and Men's Weekend 1000003 was retired."""

from __future__ import annotations

from collections.abc import Collection, Sequence
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.schemas.jotform import JotformFormWrite
from api.services.financial_aid_household_search import HouseholdSearchRepository, HouseholdSearchService
from api.services.financial_aid_jump_index import JumpIndexService, Touch
from api.services.jotform_admin_service import JotformAdminService, JotformNotFoundError
from api.services.lodging_repository import LodgingRepository
from api.services.lodging_roster_service import LodgingRosterService

YEAR = 2026
RETIRED_ON = "2026-11-03 02:00:00.000Z"
OLD_CHEN, CHEN = 1000004, 1000006
OLD_OLIVIA, OLIVIA = 1000041, 1000061
LIVE_CLAUSE = "retired_at = ''"


def _household(cm_id: int, title: str, retired_at: str = "") -> SimpleNamespace:
    return SimpleNamespace(cm_id=cm_id, mailing_title=title, greeting="", retired_at=retired_at)


def _person(cm_id: int, first: str, last: str, household: int, retired_at: str = "") -> SimpleNamespace:
    return SimpleNamespace(
        cm_id=cm_id,
        first_name=first,
        preferred_name="",
        last_name=last,
        household_id=household,
        retired_at=retired_at,
        parent_names=[{"first": "Sam", "last": last}],
    )


# --- Camperships household search ("Go to a family…", the Add-a-link picker) ---------------------------------------


class _SearchStore:
    """Answers like PocketBase with no retired filter at all: every read returns retired rows too."""

    def __init__(self) -> None:
        self.households = [
            _household(OLD_CHEN, "The Chen Family", RETIRED_ON),
            _household(CHEN, "The Chen Family"),
        ]
        self.people = [
            _person(OLD_OLIVIA, "Olivia", "Chen", OLD_CHEN, RETIRED_ON),
            _person(OLIVIA, "Olivia", "Chen", CHEN),
        ]

    async def search_households(self, year: int, words: Sequence[str]) -> list[Any]:
        return [h for h in self.households if all(w.lower() in h.mailing_title.lower() for w in words)]

    async def search_people(self, year: int, words: Sequence[str]) -> list[Any]:
        return [p for p in self.people if all(w.lower() in f"{p.first_name} {p.last_name}".lower() for w in words)]

    async def fetch_households(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        return [h for h in self.households if h.cm_id in cm_ids]

    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        return [p for p in self.people if p.cm_id in cm_ids]

    async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
        return [p for p in self.people if p.household_id in household_ids]

    async def fetch_links(self, year: int) -> list[Any]:
        return []


@pytest.mark.asyncio
async def test_a_name_search_offers_only_the_live_household_and_says_nothing_of_the_retired_one() -> None:
    out = await HouseholdSearchService(_SearchStore()).search(YEAR, "chen")
    assert [(m.household_cm_id, m.people) for m in out.matches] == [(CHEN, ["Olivia Chen"])]
    assert out.truncated is False
    assert "retired" not in out.model_dump_json()
    assert "CampMinder" not in out.model_dump_json()


@pytest.mark.asyncio
async def test_a_retired_persons_name_does_not_find_their_household() -> None:
    store = _SearchStore()
    store.households = [_household(OLD_CHEN, "The Old Family")]  # live household, title doesn't match
    store.people = [_person(OLD_OLIVIA, "Olivia", "Chen", OLD_CHEN, RETIRED_ON)]
    out = await HouseholdSearchService(store).search(YEAR, "olivia")
    assert out.matches == []


@pytest.mark.asyncio
async def test_a_live_household_lists_its_live_people_but_not_a_retired_one() -> None:
    store = _SearchStore()
    store.people.append(_person(1000062, "Riley", "Chen", CHEN, RETIRED_ON))
    (match,) = (await HouseholdSearchService(store).search(YEAR, "chen")).matches
    assert (match.household_cm_id, match.people) == (CHEN, ["Olivia Chen"])


@pytest.mark.asyncio
async def test_a_live_person_in_a_retired_household_does_not_offer_it() -> None:
    store = _SearchStore()
    store.households = [_household(OLD_CHEN, "The Old Family", RETIRED_ON)]
    store.people = [_person(1000049, "Liam", "Garcia", OLD_CHEN)]
    assert (await HouseholdSearchService(store).search(YEAR, "liam")).matches == []


@pytest.mark.asyncio
@pytest.mark.parametrize("query", [str(OLD_CHEN), str(OLD_OLIVIA)])
async def test_a_retired_household_or_person_id_finds_nothing(query: str) -> None:
    assert (await HouseholdSearchService(_SearchStore()).search(YEAR, query)).matches == []


@pytest.mark.asyncio
async def test_a_live_household_id_still_finds_it() -> None:
    out = await HouseholdSearchService(_SearchStore()).search(YEAR, str(CHEN))
    assert [m.household_cm_id for m in out.matches] == [CHEN]


@pytest.mark.asyncio
async def test_the_name_searches_ask_pocketbase_for_live_rows_only() -> None:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = []
    repo = HouseholdSearchRepository(pb)
    await repo.search_households(YEAR, ["chen"])
    await repo.search_people(YEAR, ["olivia"])
    filters = [c.kwargs["query_params"]["filter"] for c in pb.collection.return_value.get_full_list.call_args_list]
    assert len(filters) == 2
    assert all(LIVE_CLAUSE in f for f in filters), filters


# --- the jump box's index ("/", searched in the browser) ------------------------------------------------------------


class _JumpStore:
    def __init__(self, touches: list[Touch], households: list[Any], persons: list[Any]) -> None:
        self.touches, self.households, self.persons = touches, households, persons

    async def fetch_touches(self, year: int) -> list[Touch]:
        return list(self.touches)

    async def fetch_fa_contacts(self, year: int) -> list[Any]:
        return []

    async def fetch_households(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        return [h for h in self.households if h.cm_id in cm_ids]

    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        return [p for p in self.persons if p.cm_id in cm_ids]


@pytest.mark.asyncio
async def test_the_jump_index_leaves_out_a_retired_household() -> None:
    store = _JumpStore(
        touches=[Touch(OLD_CHEN, OLD_OLIVIA), Touch(CHEN, OLIVIA)],
        households=[_household(OLD_CHEN, "The Chen Family", RETIRED_ON), _household(CHEN, "The Chen Family")],
        persons=[_person(OLD_OLIVIA, "Olivia", "Chen", OLD_CHEN, RETIRED_ON), _person(OLIVIA, "Olivia", "Chen", CHEN)],
    )
    out = await JumpIndexService(store).read(YEAR)
    assert [h.household_cm_id for h in out.households] == [CHEN]


@pytest.mark.asyncio
async def test_the_jump_index_does_not_offer_a_retired_camper_of_a_live_household() -> None:
    """Neither their name nor their id, and no parent their retired record names."""
    retired = _person(1000062, "Riley", "Chen", CHEN, RETIRED_ON)
    retired.parent_names = [{"first": "Alex", "last": "Garcia"}]
    store = _JumpStore(
        touches=[Touch(CHEN, OLIVIA), Touch(CHEN, retired.cm_id)],
        households=[_household(CHEN, "The Chen Family")],
        persons=[_person(OLIVIA, "Olivia", "Chen", CHEN), retired],
    )
    (household,) = (await JumpIndexService(store).read(YEAR)).households
    assert [(p.person_cm_id, p.name, p.role) for p in household.people] == [
        (OLIVIA, "Olivia Chen", "camper"),
        (None, "Sam Chen", "parent"),
    ]


@pytest.mark.asyncio
async def test_a_live_household_whose_only_camper_is_retired_is_still_listed() -> None:
    store = _JumpStore(
        touches=[Touch(CHEN, OLD_OLIVIA)],
        households=[_household(CHEN, "The Chen Family")],
        persons=[_person(OLD_OLIVIA, "Olivia", "Chen", CHEN, RETIRED_ON)],
    )
    (household,) = (await JumpIndexService(store).read(YEAR)).households
    assert (household.household_cm_id, household.people) == (CHEN, [])


# --- session pickers the API serves ----------------------------------------------------------------------------------


def _pb() -> MagicMock:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = []
    return pb


def _filter(pb: MagicMock) -> str:
    return str(pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]["filter"])


@pytest.mark.asyncio
async def test_the_weekend_session_list_keeps_a_retired_weekend_for_links_and_slugs() -> None:
    """The list resolves a weekend's URL and disambiguates every weekend's slug. Leaving a
    retired weekend out would 404 its direct link and could rename a live sibling's slug, so
    the server returns it and only the switcher hides it (scan on #3431)."""
    pb = _pb()
    await LodgingRepository(pb).fetch_weekend_sessions(YEAR)
    assert "retired_at" not in _filter(pb)


def test_a_weekend_summary_carries_its_retired_stamp() -> None:
    row = SimpleNamespace(
        id="pb_mw",
        cm_id=1000003,
        name="Men's Weekend",
        session_type="adult",
        start_date="",
        end_date="",
        sort_order=0,
        gender_id=1,
        retired_at=RETIRED_ON,
    )
    summary = LodgingRosterService._session_summary(row, {})
    assert summary.retired_at == RETIRED_ON
    live = SimpleNamespace(**{**vars(row), "retired_at": ""})
    assert LodgingRosterService._session_summary(live, {}).retired_at == ""


@pytest.mark.asyncio
async def test_one_weekend_read_by_its_id_still_resolves_a_retired_weekend() -> None:
    pb = _pb()
    await LodgingRepository(pb).fetch_session(YEAR, 1000003)
    assert "retired_at" not in _filter(pb)


WW = SimpleNamespace(cm_id=1000002, name="Women's Weekend", session_type="adult", retired_at="")
MW_RETIRED = SimpleNamespace(cm_id=1000003, name="Men's Weekend", session_type="adult", retired_at=RETIRED_ON)


def _jotform_repo() -> MagicMock:
    repo = MagicMock()
    values: dict[str, Any] = {
        "fetch_jotform_sessions": [WW, MW_RETIRED],
        "fetch_forms": [],
        "fetch_submissions": [],
        "upsert_form": SimpleNamespace(id="form_mw"),
    }
    for name, value in values.items():
        setattr(repo, name, AsyncMock(return_value=value))
    return repo


@pytest.mark.asyncio
async def test_the_jotform_admin_tabs_leave_out_a_retired_weekend() -> None:
    forms = await JotformAdminService(_jotform_repo()).build_forms(YEAR)
    assert [r.session_cm_id for r in forms.rows] == [WW.cm_id]


@pytest.mark.asyncio
async def test_a_form_cannot_be_saved_for_a_retired_weekend_staff_are_no_longer_offered() -> None:
    repo = _jotform_repo()
    with patch("api.services.jotform_admin_service.schedule_lodging_warm"), pytest.raises(JotformNotFoundError):
        await JotformAdminService(repo).save_form(
            YEAR, MW_RETIRED.cm_id, JotformFormWrite(form_ref="241234567890123", field_map={})
        )
    repo.upsert_form.assert_not_called()


@pytest.mark.asyncio
async def test_a_save_still_answers_when_sync_retires_the_weekend_mid_save() -> None:
    """The form is written while the weekend is live; if the nightly retires it before the save's answer is built, the
    answer is still that weekend's row (the write committed), not a crash on the now-hidden tab list."""
    repo = _jotform_repo()
    mw_live = SimpleNamespace(**{**vars(MW_RETIRED), "retired_at": ""})
    repo.fetch_jotform_sessions = AsyncMock(side_effect=[[WW, mw_live], [WW, MW_RETIRED]])
    with patch("api.services.jotform_admin_service.schedule_lodging_warm"):
        row = await JotformAdminService(repo).save_form(
            YEAR, MW_RETIRED.cm_id, JotformFormWrite(form_ref="241234567890123", field_map={})
        )
    repo.upsert_form.assert_called_once()
    assert row.session_cm_id == MW_RETIRED.cm_id
