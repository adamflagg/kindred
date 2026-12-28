"""Data access layer for metrics.

This module isolates all PocketBase interactions for the metrics endpoints,
enabling dependency injection and testability.
"""

from __future__ import annotations

import asyncio
from decimal import Decimal
from itertools import batched
from typing import TYPE_CHECKING, Any, NamedTuple

from api.constants.collections import (
    ATTENDEE_STATUS_HISTORY,
    ATTENDEES,
    BUNK_ASSIGNMENTS,
    BUNKS,
    CAMP_SESSIONS,
    CONFIG,
    CUSTOM_FIELD_DEFS,
    FAMILY_CAMP_ADULTS,
    FINANCIAL_TRANSACTIONS,
    GEO_OVERRIDES,
    HOUSEHOLDS,
    NORMALIZED_MAPPINGS,
    PERSON_CUSTOM_VALUES,
    PERSONS,
    SESSION_LINEAGES,
)
from api.constants.filters import ACTIVE_ENROLLED_FILTER
from api.services.camp_calendar import REGISTRATION_PHASE_KEYS
from api.services.geo_saved_names import saves_for
from api.services.home_towns import HouseholdAddress, NamedTown, has_no_name_yet, name_towns, set_countries
from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER, live_filter
from api.utils.session_metrics import parse_teen_config_key
from bunking.logging_config import get_logger
from bunking.session_fees import (
    FeeSession,
    adult_reg_weekends,
    ag_fee_parents,
    inherit_ag_fees,
    inherit_weekend_fees,
)
from bunking.session_lineage import SCOPE_TYPES

if TYPE_CHECKING:
    from pocketbase import PocketBase

logger = get_logger(__name__)

# The two answers every camper's registration form holds, whatever the season. CampMinder stamps each with the second it
# was saved, which is when the family signed up. Only the time is read, never the answer.
APPLICATION_FORM_FIELDS: tuple[str, ...] = ("CA-Donation amount", "CA-FinancialAssistanceInterest")

# How many adults a family says are coming to Family Camp, asked once per child and answered in free text
# (`family_camp_people.adults_given` reads it).
TOTAL_ADULTS_FIELD = "Total Adults-FC"
# The adults it names besides the two parents, in free text (`family_camp_people.is_named` looks for someone in it).
ADDITIONAL_ADULTS_FIELD = "Family Camp-Additional Adults"

# Their numbers in CampMinder (custom_field_defs.cm_id), the same in every season. CampMinder's admins can reword a
# question at any time (#3710), so a question is looked up by its number first, and by its name only when its number is
# none of these: one deleted and made again. A wrong number counts another question's answers and nothing complains;
# question_renames_test.go holds each to the stored definition.
QUESTION_NUMBERS: dict[str, int] = {
    "CA-Donation amount": 78044,
    "CA-FinancialAssistanceInterest": 28905,
    TOTAL_ADULTS_FIELD: 209430,
    ADDITIONAL_ADULTS_FIELD: 36525,
}


def _questions_filter(names: tuple[str, ...]) -> str:
    """The custom_field_defs filter for these questions."""
    numbered = " || ".join(f"cm_id = {int(QUESTION_NUMBERS[name])}" for name in names)
    named = " || ".join(f'name = "{pb_escape(name)}"' for name in names)
    unknown = " && ".join(f"cm_id != {int(number)}" for number in QUESTION_NUMBERS.values())
    return f"{numbered} || (({named}) && {unknown})"


# Every table either metrics repository reads (this one's collections and expands, MetricsSQLRepository's FROM and
# JOIN), and so every table a metrics_cache entry is built from: every metrics service reads through one of the two.
# The sync notify clears that cache only when the finished job writes one of these (`sync_writes_any`).
# tests/unit/api/services/test_metrics_read_tables.py fails when either repository reads a table missing here: as a
# collection named by a collections constant (any other argument fails it too), an expand, or a SQL FROM or JOIN.
METRICS_READ_TABLES: frozenset[str] = frozenset(
    {
        ATTENDEES,
        ATTENDEE_STATUS_HISTORY,
        BUNK_ASSIGNMENTS,
        BUNKS,
        CAMP_SESSIONS,
        CONFIG,
        CUSTOM_FIELD_DEFS,
        FAMILY_CAMP_ADULTS,
        FINANCIAL_TRANSACTIONS,
        GEO_OVERRIDES,
        HOUSEHOLDS,
        NORMALIZED_MAPPINGS,
        PERSON_CUSTOM_VALUES,
        PERSONS,
        SESSION_LINEAGES,
    }
)

# The persons fields every metrics service may read, on both repositories. MetricsSQLRepository
# selects exactly these and this repository asks PocketBase for exactly these, so a field one
# path reads can't be missing on the other (the router serves the SQL one by default). #3249's
# drill-down Age, Zip and Caregivers and #3251's age chart read fields only this repository
# returned, and shipped blank or failing. Add a field here, never in one repository alone.
PERSON_FIELDS: tuple[str, ...] = (
    "id",
    "cm_id",
    "first_name",
    "last_name",
    "preferred_name",
    "gender",
    "gender_identity_name",
    "gender_identity_write_in",
    "grade",
    "age",
    "school",
    "normalized_school",
    "address_city",
    "address_state",
    "normalized_city",
    "normalized_congregation",
    "years_at_camp",
    "household_id",
    "birthdate",
    "primary_childhood_household",
    "household",
    "parent_names",
    # OD-08 = (a): a drill-down marks a person CampMinder stopped returning (DrilldownAttendee.retired_at). A mark only.
    "retired_at",
)


# The camp_sessions fields the session lineage resolver reads (bunking/session_lineage.py), on both repositories.
LINEAGE_SESSION_FIELDS = "year,cm_id,name,session_type,start_date,end_date,retired_at"


# The columns behind a HouseholdAddress and a NamedTown (home_towns.py), in the order of their fields.
_HOUSEHOLD_ADDRESS = ("billing_city", "billing_country")
_NAMED_TOWN = ("original_value", "address_state", "address_country", "normalized_value", "person")


def _texts(record: Any, fields: tuple[str, ...]) -> tuple[str, ...]:
    return tuple(getattr(record, field, None) or "" for field in fields)


class DrilldownHousehold(NamedTuple):
    """What a drill-down row reads from its camper's primary childhood household."""

    cm_id: int | None
    postal_code: str | None


def adult_name(name: object, first: object, last: object) -> str:
    """A Family Camp adult's name: one column in some seasons, split over two in others."""
    return str(name or "").strip() or f"{first or ''} {last or ''}".strip()


class FamilyRate(NamedTuple):
    """A Family Camp weekend's fee per person, and for an infant. None: none entered."""

    standard: Decimal | None
    infant: Decimal | None


def family_rate(standard: object, infant: object) -> FamilyRate | None:
    """PocketBase stores a blank number as 0, so a 0 is no fee. None when neither is entered."""
    fees = [fee if (fee := Decimal(str(raw or 0))) > 0 else None for raw in (standard, infant)]
    return FamilyRate(*fees) if any(fees) else None


class MetricsRepository:
    """Data access layer for metrics - enables mocking in tests.

    All methods that interact with PocketBase are isolated here,
    allowing the service layer to be tested with mocked data.

    Every attendees read skips a retired row (owner ruling NG-02 = D): the weekly all-seasons pass keeps a closed
    season's enrollment CampMinder stopped returning and stamps `retired_at` instead of deleting it, so a metric
    reads it exactly as the deleted row it used to be. MetricsSQLRepository does the same in SQL.
    """

    # Batch size for person ID queries to avoid overly long filter strings
    BATCH_SIZE = 100

    def __init__(self, pb: PocketBase) -> None:
        """Initialize with PocketBase client.

        Args:
            pb: PocketBase client instance.
        """
        self.pb = pb

    async def fetch_attendees(
        self,
        year: int,
        status_filter: str | list[str] | None = None,
        expand_person: bool = False,
    ) -> list[Any]:
        """Fetch attendees for a given year with optional status filter.

        Args:
            year: The year to fetch attendees for.
            status_filter: Optional status filter. Can be:
                - None: fetches active enrolled (status_id=2)
                - str: single status (e.g., 'waitlisted', 'applied', 'cancelled')
                - list[str]: multiple statuses (e.g., ['enrolled', 'waitlisted'])

        Returns:
            List of attendee records with session expansion.
        """
        if status_filter is None:
            # Default: active enrolled
            filter_str = f"year = {year} && {ACTIVE_ENROLLED_FILTER}"
        elif isinstance(status_filter, list):
            # Multiple statuses - build OR filter
            status_conditions = " || ".join(f'status = "{pb_escape(s)}"' for s in status_filter)
            filter_str = f"year = {year} && ({status_conditions})"
        elif status_filter == "enrolled":
            # Enrolled uses the strict status_id filter
            filter_str = f"year = {year} && {ACTIVE_ENROLLED_FILTER}"
        else:
            # Single non-enrolled status
            filter_str = f'year = {year} && status = "{pb_escape(status_filter)}"'

        expand = "person,session" if expand_person else "session"
        return await asyncio.to_thread(
            self.pb.collection(ATTENDEES).get_full_list,
            query_params={"filter": live_filter(filter_str), "expand": expand},
        )

    async def fetch_persons(self, year: int) -> dict[int, Any]:
        """Fetch all persons for a given year and return as dict by cm_id.

        Returns a dict keyed by cm_id (CampMinder ID) with int keys for consistent
        lookup against attendees.person_id values. Each also has `address_country`, and a
        town for a camper the nightly hasn't named yet (home_towns.py).

        Args:
            year: The year to fetch persons for.

        Returns:
            Dictionary mapping cm_id (int) to person record.
        """
        persons, households = await asyncio.gather(
            asyncio.to_thread(
                self.pb.collection(PERSONS).get_full_list,
                query_params={"filter": f"year = {year}", "fields": ",".join(PERSON_FIELDS)},
            ),
            asyncio.to_thread(
                self.pb.collection(HOUSEHOLDS).get_full_list,
                query_params={"filter": f"year = {year}", "fields": ",".join(("id", *_HOUSEHOLD_ADDRESS))},
            ),
        )
        set_countries(persons, {h.id: HouseholdAddress(*_texts(h, _HOUSEHOLD_ADDRESS)) for h in households})
        if any(has_no_name_yet(p) for p in persons):
            towns, saves = await asyncio.gather(
                asyncio.to_thread(
                    self.pb.collection(NORMALIZED_MAPPINGS).get_full_list,
                    query_params={
                        "filter": f'year = {year} && category = "city"',
                        "fields": ",".join(_NAMED_TOWN),
                    },
                ),
                asyncio.to_thread(
                    self.pb.collection(GEO_OVERRIDES).get_full_list,
                    query_params={"filter": f'category = "city" && year <= {year + 1}', "sort": "updated"},
                ),
            )
            name_towns(persons, [NamedTown(*_texts(t, _NAMED_TOWN)) for t in towns], saves_for(year, saves))
        # Ensure int keys for consistent lookup (PocketBase may return float)
        return {int(getattr(p, "cm_id", 0)): p for p in persons}

    async def fetch_drilldown_households(self, year: int) -> dict[str, DrilldownHousehold]:
        """Each household's CampMinder id and billing postal code this season, keyed by its PocketBase id.

        A drill-down row reads it through the camper's `primary_childhood_household`
        relation: the cm_id is what the list groups by and the CSV's Household ID (PR 6b),
        the postal code is the CSV's Zip (decision 13). Names its three columns, so no
        hidden Camperships-only household column rides along.
        """
        households = await asyncio.to_thread(
            self.pb.collection(HOUSEHOLDS).get_full_list,
            query_params={"filter": f"year = {int(year)}", "fields": "id,cm_id,billing_postal_code"},
        )
        return {
            str(h.id): DrilldownHousehold(
                cm_id=int(cm_id) if (cm_id := getattr(h, "cm_id", None)) else None,
                postal_code=str(code) if (code := getattr(h, "billing_postal_code", None)) else None,
            )
            for h in households
            if getattr(h, "id", None)
        }

    async def fetch_sessions(
        self,
        year: int,
        session_types: list[str] | None = None,
    ) -> dict[int, Any]:
        """Fetch sessions for a given year and return as dict by cm_id.

        Args:
            year: The year to fetch sessions for.
            session_types: Optional list of session types to filter.

        Returns:
            Dictionary mapping cm_id (int) to session record.
        """
        filter_str = f"year = {year}"
        if session_types:
            type_filter = " || ".join(f'session_type = "{pb_escape(t)}"' for t in session_types)
            filter_str = f"({filter_str}) && ({type_filter})"

        sessions = await asyncio.to_thread(
            self.pb.collection(CAMP_SESSIONS).get_full_list,
            query_params={"filter": filter_str},
        )
        # Ensure int keys for consistent lookup
        return {int(getattr(s, "cm_id", 0)): s for s in sessions}

    async def fetch_session_lineage_rows(self) -> list[Any]:
        """Every row of `session_lineages` (a blank `lineage_season` is 0 / '' here; `rows_from_records`
        reads them as None). Raises when the collection is missing, like any other read."""
        return await asyncio.to_thread(self.pb.collection(SESSION_LINEAGES).get_full_list)

    async def fetch_lineage_sessions(self) -> list[Any]:
        """Every `camp_sessions` row of a lineage scope type, ALL seasons, for the session lineage resolver.

        The resolver's inheritance walks back through earlier seasons, so this never narrows by year. A retired row
        comes back with its `retired_at` (the resolver drops it), not filtered out. `LINEAGE_SESSION_FIELDS` is what
        the resolver reads; MetricsSQLRepository selects the same columns.
        """
        type_filter = " || ".join(f'session_type = "{pb_escape(t)}"' for t in sorted(SCOPE_TYPES))
        return await asyncio.to_thread(
            self.pb.collection(CAMP_SESSIONS).get_full_list,
            query_params={"filter": type_filter, "fields": LINEAGE_SESSION_FIELDS},
        )

    async def fetch_bunk_assignments(self, year: int) -> list[Any]:
        """Fetch bunk_assignments with person, session, and bunk expansion.

        Used for session-bunk retention breakdown. Each record represents
        one camper's bunk assignment for a session.

        Args:
            year: The year to fetch assignments for.

        Returns:
            List of bunk_assignment records with person, session, bunk expansion.
        """
        return await asyncio.to_thread(
            self.pb.collection(BUNK_ASSIGNMENTS).get_full_list,
            query_params={"filter": f"year = {year}", "expand": "person,session,bunk"},
        )

    async def fetch_summer_enrollment_history(
        self,
        person_ids: set[int],
        max_year: int,
    ) -> list[Any]:
        """Fetch ALL summer enrollments for given persons in batched queries.

        This enables calculating years of summer enrollment, first summer year,
        and prior year sessions.

        Args:
            person_ids: Set of person_ids to fetch history for.
            max_year: Maximum year to include (typically the base year).

        Returns:
            List of attendee records with session expansion.
        """
        if not person_ids:
            return []

        sorted_ids = sorted(person_ids)
        all_results: list[Any] = []

        for batch_ids in batched(sorted_ids, self.BATCH_SIZE, strict=False):
            person_filter = " || ".join(f"person_id = {int(pid)}" for pid in batch_ids)
            filter_str = f"({person_filter}) && status_id = 2 && year <= {max_year}"

            batch_results = await asyncio.to_thread(
                self.pb.collection(ATTENDEES).get_full_list,
                query_params={"filter": live_filter(filter_str), "expand": "session"},
            )
            all_results.extend(batch_results)

        return all_results

    async def fetch_attendees_with_persons(
        self,
        year: int,
        session_types: list[str] | None = None,
        status_filter: str | list[str] | None = None,
    ) -> list[Any]:
        """Fetch attendees with person expansion for geographic demographics.

        This enables getting school/city directly from person records without
        requiring the camper_history sync.

        Args:
            year: The year to fetch attendees for.
            session_types: Optional list of session types to filter.
            status_filter: Optional status filter (defaults to enrolled).

        Returns:
            List of attendee records with person expansion.
        """
        # Build status filter
        if status_filter is None or status_filter == "enrolled":
            filter_str = f"year = {year} && {ACTIVE_ENROLLED_FILTER}"
        elif isinstance(status_filter, list):
            status_conditions = " || ".join(f'status = "{pb_escape(s)}"' for s in status_filter)
            filter_str = f"year = {year} && ({status_conditions})"
        else:
            filter_str = f'year = {year} && status = "{pb_escape(status_filter)}"'

        # Note: session_types filtering is handled at the service layer
        # by joining with sessions data, since attendees don't have session_type directly

        return await asyncio.to_thread(
            self.pb.collection(ATTENDEES).get_full_list,
            query_params={"filter": live_filter(filter_str), "expand": "person,session"},
        )

    async def fetch_status_history(
        self,
        year: int,
        old_status: str | None = None,
        new_statuses: list[str] | None = None,
    ) -> list[Any]:
        """Fetch attendee status history records for transition analysis.

        Args:
            year: The year to fetch history for.
            old_status: The previous status to filter on. None = all old statuses.
            new_statuses: List of new statuses to include (e.g., ['enrolled']).

        Returns:
            List of attendee_status_history records with session/person expansion.
        """
        try:
            filters = [f"year = {year}"]
            if old_status is not None:
                filters.append(f'old_status = "{pb_escape(old_status)}"')
            if new_statuses:
                new_status_filter = " || ".join(f'new_status = "{pb_escape(s)}"' for s in new_statuses)
                filters.append(f"({new_status_filter})")
            filter_str = " && ".join(filters)

            return await asyncio.to_thread(
                self.pb.collection(ATTENDEE_STATUS_HISTORY).get_full_list,
                query_params={"filter": filter_str, "expand": "session,person"},
            )
        except Exception as e:
            logger.warning(f"Could not fetch status history: {e}")
            return []

    async def fetch_status_history_start(self, year: int | None = None) -> str | None:
        """Earliest ``detected_at`` of an attendee_status_history row, or None.

        ``year`` scopes it to that season's own rows; omitted, it is the earliest of any year.
        """
        filter_str = "detected_at != ''" if year is None else f"detected_at != '' && year = {int(year)}"
        try:
            page = await asyncio.to_thread(
                self.pb.collection(ATTENDEE_STATUS_HISTORY).get_list,
                1,
                1,
                {"sort": "detected_at", "filter": filter_str, "fields": "detected_at"},
            )
        except Exception as e:
            logger.warning(f"Could not fetch status history start: {e}")
            return None
        items = getattr(page, "items", None) or []
        value = getattr(items[0], "detected_at", None) if items else None
        return str(value) if value else None

    async def fetch_attendees_with_dates(
        self, year: int, session_cm_id: int | None = None, expand_person: bool = False
    ) -> list[Any]:
        """Fetch attendees that have enrollment_date set, for velocity reconstruction.

        Note: session_cm_id param is accepted for interface consistency but filtering
        happens in the service layer via expanded session relation (attendees table
        has no session_cm_id column).

        When expand_person=True, also expands the person relation to get gender.
        """
        filter_str = f"year = {year} && (enrollment_date != '' || effective_date != '')"
        expand = "session,person" if expand_person else "session"
        return await asyncio.to_thread(
            self.pb.collection(ATTENDEES).get_full_list,
            query_params={"filter": live_filter(filter_str), "expand": expand},
        )

    async def fetch_application_times(self, year: int) -> dict[int, list[str]]:
        """When each camper's family saved the registration form (``APPLICATION_FORM_FIELDS``), by CampMinder id."""
        defs = await asyncio.to_thread(
            self.pb.collection(CUSTOM_FIELD_DEFS).get_full_list,
            query_params={"filter": _questions_filter(APPLICATION_FORM_FIELDS), "fields": "id"},
        )
        if not defs:  # with no field to name, the filter below would match every custom value of the season
            return {}
        fields = " || ".join(f'field_definition = "{pb_escape(str(d.id))}"' for d in defs)
        rows = await asyncio.to_thread(
            self.pb.collection(PERSON_CUSTOM_VALUES).get_full_list,
            query_params={
                "filter": f"year = {year} && last_updated != '' && ({fields})",
                "expand": "person",
                "fields": "id,last_updated,expand.person.cm_id",
            },
        )
        times: dict[int, list[str]] = {}
        for row in rows:
            person = (getattr(row, "expand", None) or {}).get("person")
            if person is not None:
                times.setdefault(int(person.cm_id), []).append(str(getattr(row, "last_updated", "")))
        return times

    async def fetch_sent_in_times(self, year: int) -> dict[tuple[int, int], str]:
        """(person, session) CampMinder ids → when the sync first saw an application it had seen unfinished sent in
        (``applications.py``). One already sent in when first seen has no entry; one only seen cleared has that time."""
        # One cleared first can be sent in later, straight from none
        later = 'old_status = "none" && new_status != "incomplete"'
        rows = await asyncio.to_thread(
            self.pb.collection(ATTENDEE_STATUS_HISTORY).get_full_list,
            query_params={
                "filter": f"year = {year} && detected_at != '' && (old_status = \"incomplete\" || ({later}))",
                "expand": "session",
                "fields": "id,person_id,old_status,new_status,detected_at,expand.session.cm_id",
            },
        )
        left: dict[tuple[int, int], str] = {}  # when each first stopped being unfinished
        went_in: dict[tuple[int, int], str] = {}
        for row in rows:
            session = (getattr(row, "expand", None) or {}).get("session")
            if session is None:
                continue
            key, seen = (int(getattr(row, "person_id", 0)), int(session.cm_id)), str(getattr(row, "detected_at", ""))
            if getattr(row, "old_status", "") != "none":
                left[key] = min(left.get(key, seen), seen)
            if getattr(row, "new_status", "") not in {"incomplete", "none"}:
                went_in[key] = min(went_in.get(key, seen), seen)
        return {key: went_in.get(key, seen) for key, seen in left.items()}

    async def fetch_cleared_forms(self, year: int) -> set[tuple[int, int]]:
        """(person, session) CampMinder ids of the forms the sync saw go from unfinished straight to none
        (``applications.py``). One with any other status on record was sent in at some point, so it isn't here."""
        unsent = {"incomplete", "none"}
        # Every change into or out of those two: enough to see any other status such a form ever had
        near = 'old_status = "incomplete" || old_status = "none" || new_status = "incomplete" || new_status = "none"'
        rows = await asyncio.to_thread(
            self.pb.collection(ATTENDEE_STATUS_HISTORY).get_full_list,
            query_params={
                "filter": f"year = {year} && ({near})",
                "expand": "session",
                "fields": "id,person_id,old_status,new_status,expand.session.cm_id",
            },
        )
        cleared: set[tuple[int, int]] = set()
        sent: set[tuple[int, int]] = set()
        for row in rows:
            session = (getattr(row, "expand", None) or {}).get("session")
            if session is None:
                continue
            key = (int(getattr(row, "person_id", 0)), int(session.cm_id))
            change = (getattr(row, "old_status", ""), getattr(row, "new_status", ""))
            if not unsent.issuperset(change):
                sent.add(key)
            elif change == ("incomplete", "none"):
                cleared.add(key)
        return cleared - sent

    async def fetch_first_charges(self, year: int) -> dict[tuple[int, int], str]:
        """(person, session) CampMinder ids → when their first charge posted (``day_enrolled.py``)."""
        rows = await asyncio.to_thread(
            self.pb.collection(FINANCIAL_TRANSACTIONS).get_full_list,
            query_params={
                "filter": (f"year = {year} && amount > 0 && person_cm_id > 0 && session_cm_id > 0 && post_date != ''"),
                "fields": "id,person_cm_id,session_cm_id,post_date",
            },
        )
        first: dict[tuple[int, int], str] = {}
        for row in rows:
            key = (int(getattr(row, "person_cm_id", 0)), int(getattr(row, "session_cm_id", 0)))
            posted = str(getattr(row, "post_date", ""))
            first[key] = min(first.get(key, posted), posted)
        return first

    async def fetch_total_adults_answers(self, year: int) -> dict[int, str]:
        """The adults each family says are coming to Family Camp, as typed, by the CampMinder id of the child whose form
        holds it (``family_camp_people.py``)."""
        return await self._form_answers(year, TOTAL_ADULTS_FIELD)

    async def fetch_additional_adults_answers(self, year: int) -> dict[int, str]:
        """The adults a Family Camp form names besides the parents, as typed, by the same child's CampMinder id."""
        return await self._form_answers(year, ADDITIONAL_ADULTS_FIELD)

    async def _form_answers(self, year: int, field: str) -> dict[int, str]:
        defs = await asyncio.to_thread(
            self.pb.collection(CUSTOM_FIELD_DEFS).get_full_list,
            query_params={"filter": _questions_filter((field,)), "fields": "id"},
        )
        if not defs:  # with no field to name, the filter below would match every custom value of the season
            return {}
        fields = " || ".join(f'field_definition = "{pb_escape(str(d.id))}"' for d in defs)
        rows = await asyncio.to_thread(
            self.pb.collection(PERSON_CUSTOM_VALUES).get_full_list,
            query_params={
                "filter": f"year = {year} && value != '' && ({fields})",
                "expand": "person",
                "fields": "id,value,expand.person.cm_id",
            },
        )
        return {
            int(person.cm_id): str(getattr(row, "value", ""))
            for row in rows
            if (person := (getattr(row, "expand", None) or {}).get("person")) is not None
        }

    async def fetch_family_camp_adult_names(self, year: int) -> dict[int, list[str]]:
        """Household CampMinder id → the names in its Family Camp adult slots, blank ones and placeholders included
        (``family_camp_people.py`` counts the real ones)."""
        rows = await asyncio.to_thread(
            self.pb.collection(FAMILY_CAMP_ADULTS).get_full_list,
            query_params={
                "filter": f"year = {year}",
                "expand": "household",
                "fields": "id,name,first_name,last_name,expand.household.cm_id",
            },
        )
        names: dict[int, list[str]] = {}
        for row in rows:
            household = (getattr(row, "expand", None) or {}).get("household")
            if household is not None:
                names.setdefault(int(household.cm_id), []).append(
                    adult_name(*(getattr(row, part, "") for part in ("name", "first_name", "last_name")))
                )
        return names

    async def fetch_billed_infants(self, year: int) -> set[int]:
        """The CampMinder ids of everyone CampMinder billed a Family Camp infant's fee and has not reversed."""
        rows = await asyncio.to_thread(
            self.pb.collection(FINANCIAL_TRANSACTIONS).get_full_list,
            query_params={
                "filter": (
                    f"year = {year} && amount > 0 && is_reversed = false && person_cm_id > 0"
                    ' && description ~ "%- Infant"'
                ),
                "fields": "id,person_cm_id",
            },
        )
        return {int(getattr(row, "person_cm_id", 0)) for row in rows}

    async def fetch_budget_config(self, year: int) -> dict[int | str, dict[str, Any]]:
        """Fetch budget config for all sessions and session-types.

        Keys:
          - int  : CampMinder session cm_id  (from config_key 'session_<cm_id>')
          - str  : 'type:<name>'             (from config_key 'type_<name>', e.g. teens)

        Each value is a dict with at least participant_goal. A stored ``session_fee`` is stale (the price now lives
        on ``camp_sessions``, see ``fetch_session_prices``) and is never handed on.
        """
        try:
            records = await asyncio.to_thread(
                self.pb.collection(CONFIG).get_full_list,
                query_params={
                    "filter": f'category = "budget" && subcategory = "{pb_escape(str(year))}"',
                },
            )
            result: dict[int | str, dict[str, Any]] = {}
            for r in records:
                key = getattr(r, "config_key", "")
                value = getattr(r, "value", {})
                if not isinstance(value, dict):
                    continue
                value = {k: v for k, v in value.items() if k != "session_fee"}
                if key.startswith("session_"):
                    try:
                        result[int(key.replace("session_", ""))] = value
                    except ValueError, TypeError:
                        pass
                else:
                    teen_key = parse_teen_config_key(key)
                    if teen_key is not None:
                        result[teen_key] = value
            return result
        except Exception as e:
            logger.warning(f"Could not fetch budget config for year {year}: {e}")
            return {}

    async def fetch_session_prices(self, year: int) -> dict[int, Decimal]:
        """The price of each priced session of the year, keyed by cm_id (#3048).

        An AG session's price is its parent's and an Adult Reg's its weekend's (`bunking.session_fees`). The holders
        are not read here: they matter only to an Adult Reg under one, and the forecast lists no Adult Reg. PocketBase
        stores a blank number as 0, so a 0
        (or no value) is "no price entered" and the session is absent: the forecast shows no revenue for it
        rather than a revenue of 0. A failed read is logged and reads
        as no prices (no revenue), as ``fetch_budget_config`` does, so the forecast still answers.
        """
        try:
            records = await asyncio.to_thread(
                self.pb.collection(CAMP_SESSIONS).get_full_list,
                query_params={
                    "filter": f"year = {int(year)}",
                    "fields": "cm_id,price,family_rate_standard,session_type,parent_id,retired_at",
                },
            )
        except Exception as e:
            logger.warning(f"Could not fetch session prices for year {year}: {e}")
            return {}
        prices: dict[int, Decimal] = {}
        per_adult: dict[int, Decimal] = {}
        for r in records:
            for column, into in (("price", prices), ("family_rate_standard", per_adult)):
                fee = Decimal(str(getattr(r, column, 0) or 0))
                if fee > 0:
                    into[int(getattr(r, "cm_id", 0))] = fee
        sessions = [
            FeeSession(
                int(getattr(r, "cm_id", 0)),
                getattr(r, "session_type", None),
                int(getattr(r, "parent_id", 0) or 0),
                retired=bool(getattr(r, "retired_at", "")),
            )
            for r in records
        ]
        inherited = inherit_ag_fees(prices, ag_fee_parents(s[:3] for s in sessions))
        return inherit_weekend_fees(inherited, adult_reg_weekends(sessions), per_adult)

    async def fetch_family_rates(self, year: int) -> dict[int, FamilyRate]:
        """Each priced Family Camp weekend's two fees, keyed by cm_id."""
        rows = await asyncio.to_thread(
            self.pb.collection(CAMP_SESSIONS).get_full_list,
            query_params={
                "filter": f'year = {year} && session_type = "family"',
                "fields": "id,cm_id,family_rate_standard,family_rate_infant",
            },
        )
        found = {
            int(getattr(r, "cm_id", 0)): family_rate(
                getattr(r, "family_rate_standard", 0), getattr(r, "family_rate_infant", 0)
            )
            for r in rows
        }
        return {cm_id: rate for cm_id, rate in found.items() if rate is not None}

    async def fetch_registration_dates(self, year: int, *, strict: bool = False) -> dict[str, str]:
        """Fetch registration phase dates from config table.

        A failed read returns ``{}`` (no dates) unless ``strict``, when it raises: a caller that must tell
        "none configured" from "could not be read" (Retention's comparison, PM-4) asks for strict.
        """
        try:
            records = await asyncio.to_thread(
                self.pb.collection(CONFIG).get_full_list,
                query_params={
                    "filter": f'category = "registration" && subcategory = "{pb_escape(str(year))}"',
                },
            )
            result = {getattr(r, "config_key", ""): getattr(r, "value", "") for r in records}
            # Only the three phase dates: other rows in the category (the aid deadline) are not Analytics'.
            return {k: v for k, v in result.items() if k in REGISTRATION_PHASE_KEYS}
        except Exception:
            if strict:
                raise
            return {}

    async def fetch_availability_config(self, year: int) -> list[Any]:
        """Fetch session_availability config records for a year."""
        try:
            return await asyncio.to_thread(
                self.pb.collection(CONFIG).get_full_list,
                query_params={"filter": f'category = "session_availability" && subcategory = "{pb_escape(str(year))}"'},
            )
        except Exception:
            logger.warning("Could not fetch session availability config")
            return []

    async def has_pre_anchor_enrollments(self, year: int, anchor_date: str) -> bool:
        """Check if any attendees have enrollment dates before the anchor.

        Mirrors get_enrollment_date priority: effective_date first, then
        enrollment_date only when effective_date is empty.  This prevents
        false positives from cancelled attendees whose enrollment_date is
        the cancel PostDate rather than the original registration date.
        """
        base = f"year = {year} && {LIVE_FILTER}"
        # 1. effective_date present and before anchor
        eff_filter = f'{base} && effective_date != "" && effective_date < "{pb_escape(anchor_date)}"'
        try:
            records = await asyncio.to_thread(
                self.pb.collection(ATTENDEES).get_list,
                1,
                1,
                query_params={"filter": eff_filter},
            )
            if records.total_items > 0:
                return True
        except Exception:
            logger.warning("has_pre_anchor_enrollments: effective_date check failed", exc_info=True)
        # 2. effective_date empty, fall back to enrollment_date
        enr_filter = (
            f'{base} && effective_date = "" && enrollment_date != "" && enrollment_date < "{pb_escape(anchor_date)}"'
        )
        try:
            records = await asyncio.to_thread(
                self.pb.collection(ATTENDEES).get_list,
                1,
                1,
                query_params={"filter": enr_filter},
            )
            if records.total_items > 0:
                return True
        except Exception:
            logger.warning("has_pre_anchor_enrollments: enrollment_date check failed", exc_info=True)
        return False
