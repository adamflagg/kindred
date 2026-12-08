"""The household search for adding a household link (owner ruling F3 #27; app spec §6.3 †): find a household by
name or CampMinder id and say which family keys it is linked under, so the Add picker can name the key to join.
financial_aid.view, as the household page that shows links. Read-only: Add and Remove stay unbuilt for now.

Digits are an id: a household's, or a person's, which finds their household. Anything else is a name: each word
(the first four, each cut to forty characters) must appear in the household's mailing title or greeting, or in one
person's first, preferred or last name. Every filter stays far below PocketBase's 3,500-character limit.

A retired household or person (CampMinder stopped returning it: api.utils.retired) is never offered, by name or by id,
and the search says nothing about it (owner ruling OD-08 = (a): hidden where staff choose something). A live household
lists only its live people. The name searches ask PocketBase for live rows; every row the search reads, from those and
from layer 1 alike, is checked again here, so no path can offer one.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection, Sequence
from typing import Any, Final, Protocol

from api.constants.collections import HOUSEHOLDS, PERSONS
from api.schemas.financial_aid_surfaces import HouseholdMatchOut, HouseholdSearchResponse
from api.services.financial_aid_ledger_service import family_household_set, household_display_name, person_display_name
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.lodging_repository import STABLE_SORT
from api.utils.pb_filters import pb_escape
from api.utils.retired import is_retired, live_filter

MAX_MATCHES: Final = 25
MAX_WORDS: Final = 4
MAX_WORD_LENGTH: Final = 40
MIN_WORD_LENGTH: Final = 2  # a one-letter word matches nearly everything
HOUSEHOLD_FIELDS: Final = "cm_id,mailing_title,greeting"
FILTER_LIMIT: Final = 3500  # PocketBase refuses a longer filter (financial_aid_repository)


def words_of(query: str) -> list[str]:
    return [word[:MAX_WORD_LENGTH] for word in query.split()][:MAX_WORDS]


def _all_of(year: int, clauses: Sequence[str]) -> str:
    return " && ".join([f"year = {int(year)}", *clauses])


def household_name_filter(year: int, words: Sequence[str]) -> str:
    return _all_of(year, [f"(mailing_title ~ '{pb_escape(w)}' || greeting ~ '{pb_escape(w)}')" for w in words])


def person_name_filter(year: int, words: Sequence[str]) -> str:
    return _all_of(
        year,
        [
            f"(first_name ~ '{pb_escape(w)}' || preferred_name ~ '{pb_escape(w)}' || last_name ~ '{pb_escape(w)}')"
            for w in words
        ],
    )


class HouseholdSearchStore(Protocol):
    async def search_households(self, year: int, words: Sequence[str]) -> list[Any]: ...
    async def search_people(self, year: int, words: Sequence[str]) -> list[Any]: ...
    async def fetch_households(self, year: int, cm_ids: Collection[int]) -> list[Any]: ...
    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]: ...
    async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]: ...
    async def fetch_links(self, year: int) -> list[Any]: ...


class HouseholdSearchRepository(FinancialAidRepository):
    async def search_households(self, year: int, words: Sequence[str]) -> list[Any]:
        return await self._page(
            HOUSEHOLDS,
            {
                "filter": live_filter(household_name_filter(year, words)),
                "fields": f"{HOUSEHOLD_FIELDS},retired_at",
                "sort": STABLE_SORT,
            },
        )

    async def search_people(self, year: int, words: Sequence[str]) -> list[Any]:
        return await self._page(
            PERSONS,
            {
                "filter": live_filter(person_name_filter(year, words)),
                "fields": "cm_id,first_name,preferred_name,last_name,household_id,retired_at",
                "sort": STABLE_SORT,
            },
        )


async def _none() -> list[Any]:
    return []


def _household_id(person: Any) -> int:
    return int(getattr(person, "household_id", 0) or 0)


def _live(rows: list[Any]) -> list[Any]:
    return [r for r in rows if not is_retired(r)]


class HouseholdSearchService:
    def __init__(self, store: HouseholdSearchStore) -> None:
        self._store = store

    async def _ids(self, year: int, text: str) -> tuple[set[int], dict[int, Any]]:
        """The matching households' ids, and the household rows the search already read (by id)."""
        if text.isdecimal():
            cm_id = int(text)
            households, people = await asyncio.gather(
                self._store.fetch_households(year, [cm_id]), self._store.fetch_persons(year, [cm_id])
            )
        else:
            # A % is a wildcard to PocketBase: a word made of one would match nearly everything, so none is searched.
            words = words_of(text.replace("%", ""))
            if not words or max(len(w) for w in words) < MIN_WORD_LENGTH:
                return set(), {}
            households, people = await asyncio.gather(
                self._store.search_households(year, words), self._store.search_people(year, words)
            )
        rows = {int(h.cm_id): h for h in households}
        # A retired household found here is dropped from the ids, as one found only through a person is in `search`.
        retired = {h for h, row in rows.items() if is_retired(row)}
        return (rows.keys() | {_household_id(p) for p in _live(people)}) - {0} - retired, rows

    async def search(self, year: int, query: str) -> HouseholdSearchResponse:
        ids, by_id = await self._ids(year, query.strip())
        if not ids:
            return HouseholdSearchResponse(year=year, matches=[], truncated=False)
        unread = ids - by_id.keys()  # found only through a person: its household row is still to read
        more, links = await asyncio.gather(
            self._store.fetch_households(year, unread) if unread else _none(), self._store.fetch_links(year)
        )
        by_id = {**by_id, **{int(h.cm_id): h for h in more}}
        ids = {h for h in ids if not is_retired(by_id.get(h))}
        if not ids:
            return HouseholdSearchResponse(year=year, matches=[], truncated=False)
        named = sorted(ids, key=lambda h: (household_display_name(by_id.get(h), h).lower(), h))
        kept = named[:MAX_MATCHES]
        members = await self._store.fetch_household_members(year, kept)
        people: dict[int, set[str]] = {h: set() for h in kept}
        for person in _live(members):
            if _household_id(person) in people:
                people[_household_id(person)].add(person_display_name(person))
        return HouseholdSearchResponse(
            year=year,
            matches=[
                HouseholdMatchOut(
                    household_cm_id=h,
                    family_name=household_display_name(by_id.get(h), h),
                    people=sorted(people[h] - {""}, key=str.lower),
                    family_keys=sorted(
                        {str(ln.family_key) for ln in links if int(ln.household_cm_id) == h and not ln.excluded}
                    ),
                    linked_household_cm_ids=[o for o in family_household_set(links, h) if o != h],
                )
                for h in kept
            ],
            truncated=len(named) > MAX_MATCHES,
        )
