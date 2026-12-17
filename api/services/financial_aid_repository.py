"""PocketBase reads for the campership ledger (sub-project 4).

Through FastAPI's superuser client: every aid_* collection has null rules, and
the router gates every call on a financial_aid.* permission before it gets
here. Every paged read ends its sort on `id` (see jotform_repository.py).
aid_postings reads are LIVE ROWS ONLY unless the caller asks for history.

READ-ONLY on purpose. Every staff write goes through sub-project 4a's
commit_aid_writes (financial_aid_write_service.py), which commits the record
and its aid_change_log row in one batch; a write method here would invite a
write whose log row could be lost.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from typing import Any, Final

from api.constants.collections import (
    AID_ATTRIBUTION_OVERRIDES,
    AID_FLAG_DISPOSITIONS,
    AID_FUND_TERMS,
    AID_GRANTORS,
    AID_HOUSEHOLD_LINKS,
    AID_POSTINGS,
    AID_SOURCES,
    CAMP_SESSIONS,
    FINANCIAL_TRANSACTIONS,
    HOUSEHOLD_COLUMNS,
    HOUSEHOLDS,
    USERS,
)
from api.services.aid_build_reads import shared_read
from api.services.aid_sync_inputs import aid_sync_inputs
from api.services.lodging_repository import STABLE_SORT
from api.services.pb_precise_datetime import aid_collection
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from bunking.financial_aid.change_log import COLLECTION as CHANGE_LOG
from bunking.financial_aid.payer import PayerIndex
from bunking.households.family_name import Enrollment, filing_household_cm_id

PAGE_SIZE = 1000
ID_CHUNK = 100
# The FA mirror's per-program asks (fetch_fa_requests): the columns it reads off layer 1's mirror rows.
_FA_ASKS = ("summer_amount_requested", "fc_amount_requested", "tbm_amount_requested")
FA_REQUEST_FIELDS: Final = ",".join((*_FA_ASKS, "expand.household.cm_id"))
# An email term is under 100 characters, so 25 keep a filter well below the 3,500-character limit below.
USER_CHUNK = 25
# PocketBase v0.40.4 refuses any filter over 3500 characters
# (tools/search/provider.go:31); keep a margin below it and a cap on term count
# per chunk so one emitted filter never approaches the hard limit.
AID_LIKE_FILTER_BUDGET = 3000
AID_LIKE_CHUNK_MAX_TERMS = 25
# The two aid categories. 3839 (Adjustments) is mostly staff discounts and work
# exchange; it holds aid only where aid_sources classifies a description so.
AID_CATEGORY_IDS = (3840, 19616)
# Generic words that make a description look like aid. An aid-like description
# outside the aid categories is a data-quality item, never dropped silently
# (spec §6.3). Generic on purpose: no camp or funder name belongs here.
AID_LIKE_WORDS = ("financial assistance", "financial aid", "campership", "scholarship", "grant", "incentive")


@dataclass(frozen=True)
class FaRequestRow:
    household_cm_id: int
    summer: float
    family_camp: float
    bmitzvah: float


def _any_of(field: str, ids: Sequence[int]) -> str:
    return " || ".join(f"{field} = {int(i)}" for i in ids)


def _positive_unique(ids: Collection[int]) -> list[int]:
    return sorted({int(i) for i in ids if int(i) > 0})


def _in_id_order(records: Iterable[Any]) -> list[Any]:
    """Records in PocketBase-id order: the order the by-id reads these replace returned (`sort=id`)."""
    return sorted(records, key=lambda r: str(getattr(r, "id", "")))


def chunk_filter_terms(
    base_len: int,
    terms: Sequence[str],
    budget: int = AID_LIKE_FILTER_BUDGET,
    max_terms: int = AID_LIKE_CHUNK_MAX_TERMS,
) -> list[list[str]]:
    """Groups already-escaped filter clauses so that a filter of `base_len`
    characters plus ` && (term || term || ...)` never crosses `budget`
    characters, and no group holds more than `max_terms` clauses."""
    wrapper_len = len(" && (") + len(")")
    separator_len = len(" || ")
    chunks: list[list[str]] = []
    current: list[str] = []
    current_len = 0
    for term in terms:
        added = len(term) if not current else separator_len + len(term)
        if current and (base_len + wrapper_len + current_len + added > budget or len(current) >= max_terms):
            chunks.append(current)
            current, current_len = [], 0
            added = len(term)
        current.append(term)
        current_len += added
    if current:
        chunks.append(current)
    return chunks


class FinancialAidRepository:
    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def _page(self, collection: str, query_params: dict[str, Any]) -> list[Any]:
        rows: list[Any] = await pb_read(
            aid_collection(self.pb, collection).get_full_list, batch=PAGE_SIZE, query_params=query_params
        )
        return rows

    async def _by_ids(
        self, collection: str, base_filter: str, field: str, ids: Collection[int], extra: dict[str, Any] | None = None
    ) -> list[Any]:
        out: list[Any] = []
        unique = _positive_unique(ids)
        for start in range(0, len(unique), ID_CHUNK):
            chunk = unique[start : start + ID_CHUNK]
            params = {"filter": f"{base_filter} && ({_any_of(field, chunk)})", "sort": STABLE_SORT, **(extra or {})}
            out.extend(await self._page(collection, params))
        return out

    async def _one(self, collection: str, record_id: str) -> Any | None:
        rows = await self._page(collection, {"filter": f"id = '{pb_escape(record_id)}'", "sort": STABLE_SORT})
        return rows[0] if rows else None

    # --- postings, sources, links, overrides, dispositions ------------------

    async def fetch_postings(
        self, year: int, household_ids: Collection[int] | None = None, *, include_reversed: bool = False
    ) -> list[Any]:
        base = f"year = {int(year)}" if include_reversed else f"year = {int(year)} && is_reversed = false"
        if household_ids is None:
            return await self._page(AID_POSTINGS, {"filter": base, "sort": STABLE_SORT})
        return await self._by_ids(AID_POSTINGS, base, "household_cm_id", household_ids)

    async def fetch_posting_transaction_ids(self, year: int) -> set[int]:
        """Every transaction id with an aid_postings row this season, live or reversed."""
        rows = await self._page(
            AID_POSTINGS, {"filter": f"year = {int(year)}", "fields": "transaction_cm_id", "sort": STABLE_SORT}
        )
        return {int(r.transaction_cm_id) for r in rows}

    async def fetch_sources(self) -> list[Any]:
        """Every description and its payer. Inside a season build, one read shared by every reader of the who-pays
        rule in it (the grants register, the camp lines; aid_build_reads); anywhere else, a read of its own."""
        return await shared_read(
            (AID_SOURCES, id(self.pb)),
            lambda: self._page(AID_SOURCES, {"sort": f"description_key,{STABLE_SORT}"}),
        )

    async def get_source(self, source_id: str) -> Any | None:
        return await self._one(AID_SOURCES, source_id)

    async def fetch_grantors(self) -> list[Any]:
        """Every fund. Shared within a season build, as fetch_sources is."""
        return await shared_read(
            (AID_GRANTORS, id(self.pb)), lambda: self._page(AID_GRANTORS, {"sort": f"name,{STABLE_SORT}"})
        )

    async def fetch_fund_terms(self) -> list[Any]:
        """Every fund's terms rows, every season: a season reads its own row or the latest earlier one
        (payer.terms_for), so a read for one season still needs the earlier ones. Small (a few dozen per season).
        Shared within a season build, as fetch_sources is."""
        return await shared_read(
            (AID_FUND_TERMS, id(self.pb)),
            lambda: self._page(AID_FUND_TERMS, {"sort": f"fund_key,year,{STABLE_SORT}"}),
        )

    async def fetch_payer_index(self) -> PayerIndex:
        """The who-pays rule's index (bunking.financial_aid.payer): three loads, sources (each description's payer),
        grantors (the funds) and every season's fund terms, folded once. A season build carries it from its own
        loads instead (GrantsService._load), so a reader never calls this per row. Inside a season build the three
        reads are the build's shared ones (aid_build_reads), so the register and the camp lines read them once."""
        from api.services.financial_aid_fund_terms import payer_index_from_records  # noqa: PLC0415 - it imports this module

        sources, grantors, terms = await asyncio.gather(
            self.fetch_sources(), self.fetch_grantors(), self.fetch_fund_terms()
        )
        return payer_index_from_records(sources, grantors, terms)

    async def fetch_source_changes(self) -> list[Any]:
        """Every logged write to aid_sources, any season, oldest first: Money › Sources' last change (D105). A source
        spans seasons, and each write logs under the season current when it was made, so the read has no year."""
        return await self._page(
            CHANGE_LOG,
            {
                "filter": f'entity = "{pb_escape(AID_SOURCES)}"',
                "sort": "created,id",
                "fields": "id,entity_id,actor,reason,created",
            },
        )

    async def get_grantor(self, key: str) -> Any | None:
        rows = await self._page(AID_GRANTORS, {"filter": f"key = '{pb_escape(key)}'", "sort": STABLE_SORT})
        return rows[0] if rows else None

    async def fetch_links(self, year: int) -> list[Any]:
        return await self._page(AID_HOUSEHOLD_LINKS, {"filter": f"year = {int(year)}", "sort": STABLE_SORT})

    async def get_link(self, link_id: str) -> Any | None:
        return await self._one(AID_HOUSEHOLD_LINKS, link_id)

    async def fetch_overrides(self, year: int) -> list[Any]:
        """The season's attribution overrides. Inside a season build, one read shared by the ledger's placements, its
        splits and the grants register (aid_build_reads); anywhere else, a read of its own."""
        return await shared_read(
            (AID_ATTRIBUTION_OVERRIDES, int(year), id(self.pb)),
            lambda: self._page(AID_ATTRIBUTION_OVERRIDES, {"filter": f"year = {int(year)}", "sort": STABLE_SORT}),
        )

    async def fetch_dispositions(self, year: int) -> list[Any]:
        return await self._page(AID_FLAG_DISPOSITIONS, {"filter": f"year = {int(year)}", "sort": STABLE_SORT})

    # --- people, sessions, applications ------------------------------------

    async def fetch_households(self, year: int, cm_ids: Collection[int], *, adults: bool = False) -> list[Any]:
        """These households' columns, named, in PocketBase-id order. `adults` adds aid_adults (the adults CampMinder
        names for an aid household, hidden from every reader but the service's superuser): the household page asks
        for it, for its cards and for the labels its helper names families by on To place, the Ledger and the Grants
        Register (ruling D), and no other read may (tests/unit/api/services/test_aid_adults_guards.py).

        The plain read is answered from layer 1 (aid_sync_inputs), which holds HOUSEHOLD_COLUMNS only; the adults
        read still reads its households itself, by cm_id (an indexed column, never a relation)."""
        if adults:
            return await self._by_ids(
                HOUSEHOLDS, f"year = {int(year)}", "cm_id", cm_ids, {"fields": f"{HOUSEHOLD_COLUMNS},aid_adults"}
            )
        wanted = _positive_unique(cm_ids)
        if not wanted:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        return _in_id_order(inputs.household_by_cm_id[h] for h in wanted if h in inputs.household_by_cm_id)

    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        """These people this season, in PocketBase-id order. Answered from layer 1 (aid_sync_inputs)."""
        wanted = _positive_unique(cm_ids)
        if not wanted:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        return _in_id_order(inputs.person_by_cm_id[p] for p in wanted if p in inputs.person_by_cm_id)

    async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
        """This season's people whose own household is one of these, in PocketBase-id order. Answered from layer 1
        (aid_sync_inputs)."""
        wanted = _positive_unique(household_ids)
        if not wanted:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        return _in_id_order(p for h in wanted for p in inputs.persons_by_household_id.get(h, ()))

    async def fetch_family_name_enrollments(self, year: int, household_ids: Collection[int]) -> list[Enrollment]:
        """What the family-name rule reads for these households this season (kindred#3007, owner ruling
        2026-12-11): each person whose OWN household it is, with every one of their season's attendee rows (any status;
        the rule keeps the enrolled, and drops the adult programs by the session's type). Answered from layer 1
        (aid_sync_inputs): no read of its own."""
        wanted = _positive_unique(household_ids)
        if not wanted:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        wanted_set = set(wanted)
        out: list[Enrollment] = []
        for person in inputs.person_by_cm_id.values():
            # The same filing rule as the weekend board: the `household` relation when set, else the column.
            relation = getattr((getattr(person, "expand", None) or {}).get("household"), "cm_id", 0)
            h = filing_household_cm_id(int(getattr(person, "household_id", 0) or 0), int(relation or 0))
            if h not in wanted_set:
                continue
            for row in inputs.attendees_by_person_cm_id.get(int(person.cm_id), ()):
                session = (getattr(row, "expand", None) or {}).get("session")
                out.append(
                    Enrollment(
                        household_cm_id=h,
                        person_cm_id=int(person.cm_id),
                        last_name=str(getattr(person, "last_name", "") or ""),
                        age=float(getattr(person, "age", 0) or 0),
                        session_type=str(getattr(session, "session_type", "") or "") if session else "",
                        status_id=int(getattr(row, "status_id", 0) or 0),
                        year=int(getattr(row, "year", 0) or year),
                    )
                )
        return out

    async def fetch_household_persons(self, year: int, household_ids: Collection[int]) -> list[Any]:
        """Everyone the Go transform treats as a candidate for these households:
        own household, primary childhood household or alternate childhood household. Each person once, household by
        household in cm_id order, each household's people in PocketBase-id order. Answered from layer 1
        (aid_sync_inputs): one whole-year read joined in Python, never a filter through a relation."""
        wanted = _positive_unique(household_ids)
        if not wanted:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        out: dict[str, Any] = {}
        for h in wanted:
            for p in inputs.members_by_household.get(h, ()):
                out.setdefault(str(p.id), p)
        return list(out.values())

    async def fetch_household_persons_by_household(
        self, year: int, household_ids: Collection[int]
    ) -> dict[int, list[Any]]:
        """fetch_household_persons' pool for many households at once, split back per household:
        each person lands under every requested household that is their own or a primary or
        alternate childhood household. Households with nobody are left out. Answered from layer 1
        (aid_sync_inputs): one whole-year read joined in Python, never a filter through a relation."""
        wanted = _positive_unique(household_ids)
        if not wanted:
            return {}
        inputs = await aid_sync_inputs(self.pb, year)
        return {h: list(inputs.members_by_household[h]) for h in wanted if h in inputs.members_by_household}

    async def fetch_enrollments(self, year: int, person_ids: Collection[int]) -> list[Any]:
        """These people's registrations this season, every status, with the session expanded, in PocketBase-id
        order. Answered from layer 1 (aid_sync_inputs)."""
        wanted = _positive_unique(person_ids)
        if not wanted:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        return _in_id_order(a for p in wanted for a in inputs.attendees_by_person_cm_id.get(p, ()))

    async def fetch_session_ids(self, year: int) -> set[int]:
        rows = await self._page(
            CAMP_SESSIONS, {"filter": f"year = {int(year)}", "fields": "cm_id", "sort": STABLE_SORT}
        )
        return {int(r.cm_id) for r in rows}

    async def fetch_session_seasons(self, cm_ids: Collection[int]) -> dict[int, set[int]]:
        """The seasons each session id appears in, across every year."""
        out: dict[int, set[int]] = {}
        for r in await self._by_ids(CAMP_SESSIONS, "cm_id > 0", "cm_id", cm_ids, {"fields": "cm_id,year"}):
            out.setdefault(int(r.cm_id), set()).add(int(r.year))
        return out

    async def fetch_fa_requests(self, year: int, household_ids: Collection[int] | None = None) -> list[FaRequestRow]:
        """The FA mirror's per-program asks (any ask > 0; an unset one is 0): the season's, or only these households'
        (through the row's household relation), in PocketBase-id order. A row whose household does not expand is left
        out. Answered from layer 1 (aid_sync_inputs), and no filter goes through the household relation. A deliberate
        trade: on a cold layer 1, a single household's read waits on the whole season's fill rather than paying for a
        small read of its own; warm, it reads nothing."""
        wanted = None if household_ids is None else set(_positive_unique(household_ids))
        if wanted is not None and not wanted:
            return []
        out: list[FaRequestRow] = []
        for r in (await aid_sync_inputs(self.pb, year)).fa_applications:
            if not any(float(getattr(r, ask, 0) or 0) > 0 for ask in _FA_ASKS):
                continue
            household = (getattr(r, "expand", None) or {}).get("household")
            if household is None or (wanted is not None and int(household.cm_id) not in wanted):
                continue
            out.append(
                FaRequestRow(
                    household_cm_id=int(household.cm_id),
                    summer=float(r.summer_amount_requested or 0),
                    family_camp=float(r.fc_amount_requested or 0),
                    bmitzvah=float(r.tbm_amount_requested or 0),
                )
            )
        return out

    async def fetch_user_names(self, emails: Collection[str]) -> dict[str, str]:
        """Kindred users' display names by lowercased email, for the receipt label (§4.7): who ticked Posted, who
        decided a Round 3 amount. An actor that isn't a person (system:ledger) or has no name is left out."""
        # PocketBase's `=` is case-sensitive, so ask for the address as recorded and in lowercase; results are
        # keyed by lowercase.
        wanted = sorted({form for e in emails if "@" in e for form in (e.strip(), e.strip().lower())})
        out: dict[str, str] = {}
        for start in range(0, len(wanted), USER_CHUNK):
            terms = " || ".join(f"email = '{pb_escape(e)}'" for e in wanted[start : start + USER_CHUNK])
            for user in await self._page(USERS, {"filter": terms, "fields": "email,name", "sort": STABLE_SORT}):
                name = str(getattr(user, "name", "") or "").strip()
                if name:
                    out[str(user.email).strip().lower()] = name
        return out

    # --- raw transactions (data quality only) --------------------------------

    async def fetch_reversed_aid(self, year: int, household_ids: Collection[int] | None = None) -> list[Any]:
        categories = _any_of("financial_category_cm_id", AID_CATEGORY_IDS)
        base = f"year = {int(year)} && is_reversed = true && ({categories})"
        if household_ids is None:
            return await self._page(FINANCIAL_TRANSACTIONS, {"filter": base, "sort": STABLE_SORT})
        return await self._by_ids(FINANCIAL_TRANSACTIONS, base, "household_cm_id", household_ids)

    async def fetch_off_season_session_rows(self, year: int, season_session_ids: Collection[int]) -> list[Any]:
        """Live rows of the season whose session the season's camp_sessions do not
        hold. Nothing for a season with no synced sessions (SP1's rule).

        The season's sessions are excluded here, not in the filter: one `!=`
        clause per session would cross PocketBase's 3500-character filter limit
        (see AID_LIKE_FILTER_BUDGET) once a season holds ~120 sessions."""
        if not season_session_ids:
            return []
        season = {int(i) for i in season_session_ids}
        rows = await self._page(
            FINANCIAL_TRANSACTIONS,
            {
                "filter": f"year = {int(year)} && is_reversed = false && session_cm_id > 0",
                "fields": "cm_id,session_cm_id,amount",
                "sort": STABLE_SORT,
            },
        )
        return [r for r in rows if int(r.session_cm_id) not in season]

    async def _fetch_by_match_terms(self, year: int, outside: str, terms: Sequence[str]) -> list[Any]:
        return await self._page(
            FINANCIAL_TRANSACTIONS,
            {
                "filter": f"year = {int(year)} && is_reversed = false && {outside} && ({' || '.join(terms)})",
                "fields": "cm_id,financial_category_cm_id,description,amount",
                "sort": STABLE_SORT,
            },
        )

    async def fetch_aid_like_outside(self, year: int, aid_descriptions: Sequence[str]) -> list[Any]:
        """Live rows outside the two aid categories whose description has an aid
        word, or equals a description aid_sources classifies as aid.

        aid_sources is global, so as staff classify more descriptions this
        method's equality terms grow without bound; PocketBase v0.40.4 refuses
        any filter over ~3500 characters (tools/search/provider.go:31). The
        generic aid-word terms (always few) run as one query; the per-
        description equality terms are chunked to stay under that limit and
        the results are merged by transaction cm_id (a transaction's cm_id is
        unique within a season, and a row can legitimately match more than one
        query -- e.g. an aid word AND a chunked equality term).
        """
        outside = " && ".join(f"financial_category_cm_id != {int(c)}" for c in AID_CATEGORY_IDS)
        word_terms = [f"description ~ '{pb_escape(w)}'" for w in AID_LIKE_WORDS]
        equality_terms = [f"description = '{pb_escape(d)}'" for d in aid_descriptions if d]

        merged: dict[int, Any] = {}
        for r in await self._fetch_by_match_terms(year, outside, word_terms):
            merged[int(r.cm_id)] = r
        base_len = len(f"year = {int(year)} && is_reversed = false && {outside}")
        for chunk in chunk_filter_terms(base_len, equality_terms):
            for r in await self._fetch_by_match_terms(year, outside, chunk):
                merged[int(r.cm_id)] = r
        return list(merged.values())
