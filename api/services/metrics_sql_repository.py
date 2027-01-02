"""Direct SQLite repository for metrics — bypasses PocketBase HTTP API.

Drop-in replacement for MetricsRepository. All 16 methods return objects
with the same attribute interface (SimpleNamespace + expand dicts) that
service-layer code expects.
"""

import json
import sqlite3
from collections.abc import Sized
from decimal import Decimal
from itertools import batched
from types import SimpleNamespace
from typing import Any

from api.services.camp_calendar import REGISTRATION_PHASE_KEYS
from api.utils.cancelled import RUNNING_FILTER
from api.utils.season_sessions import running_sessions
from api.utils.session_metrics import parse_teen_config_key
from bunking.session_fees import (
    FeeSession,
    adult_reg_weekends,
    ag_fee_parents,
    inherit_ag_fees,
    inherit_weekend_fees,
)
from bunking.session_lineage import LINEAGE_READ_TYPES

from .geo_saved_names import saves_for
from .home_towns import HouseholdAddress, NamedTown, has_no_name_yet, name_towns, set_countries
from .metrics_repository import (
    ADDITIONAL_ADULTS_FIELD,
    APPLICATION_FORM_FIELDS,
    PERSON_FIELDS,
    QUESTION_NUMBERS,
    TOTAL_ADULTS_FIELD,
    DrilldownHousehold,
    FamilyRate,
    adult_name,
    family_rate,
)
from .metrics_sql_connection import get_connection

# Stored blanks that must read as None (the drill-down's `??` fallbacks), and the json column.
# Every attendees query skips a retired row (owner ruling NG-02 = D): the weekly all-seasons pass keeps a closed
# season's enrollment CampMinder stopped returning and stamps `retired_at` ('' while live) instead of deleting it, so a
# metric reads it as the deleted row it used to be. COALESCE: a NULL reads as live.
_LIVE_ATTENDEE = " AND COALESCE(a.retired_at, '') = ''"
# No cancelled session's sign-ups (api/utils/cancelled.py), on every read that lists people by session (`cs`).
_RUNNING = f" AND cs.{RUNNING_FILTER}"
_BLANK_AS_NONE = frozenset({"preferred_name", "address_state", "birthdate", "primary_childhood_household"})


def _person_fields(row: sqlite3.Row) -> dict[str, Any]:
    """One persons row as PERSON_FIELDS, read the way the PocketBase repository returns them."""
    person: dict[str, Any] = {}
    for name in PERSON_FIELDS:
        value = row[name]
        if name == "parent_names":
            value = _json_or_none(value)
        elif name in _BLANK_AS_NONE:
            value = value or None
        person[name] = value
    person["cm_id"] = int(row["cm_id"])
    return person


def _json_or_none(value: str | None) -> Any:
    """A PocketBase json column as stored (text): parsed, or None when blank or unreadable."""
    if not value:
        return None
    try:
        return json.loads(value)
    except ValueError:
        return None


def _questions_sql(names: tuple[str, ...]) -> tuple[str, list[str | int]]:
    """A subquery for these questions' custom_field_defs ids, found as metrics_repository._questions_filter does,
    and its parameters."""

    def marks(values: Sized) -> str:
        return ",".join("?" * len(values))

    numbers = [QUESTION_NUMBERS[name] for name in names]
    sql = f"""SELECT id FROM custom_field_defs
              WHERE cm_id IN ({marks(numbers)})
                 OR (name IN ({marks(names)}) AND cm_id NOT IN ({marks(QUESTION_NUMBERS)}))"""
    return sql, [*numbers, *names, *QUESTION_NUMBERS.values()]


class MetricsSQLRepository:
    """Data access layer using direct SQLite queries against PocketBase's DB.

    All methods match MetricsRepository's signatures and return types.
    Objects use SimpleNamespace with expand dicts for PocketBase-compatible
    attribute access (getattr + expand.get patterns).
    """

    BATCH_SIZE = 500  # SQLite param limit ~999; 500 leaves headroom

    def __init__(self, conn: sqlite3.Connection | None = None) -> None:
        # None: whichever thread runs a query reads through its own connection, so a repository made on the event loop
        # can be used on a metrics thread.
        self._conn = conn

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _query(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> list[sqlite3.Row]:
        """Execute a read query and return all rows."""
        conn = self._conn if self._conn is not None else get_connection()
        return conn.execute(sql, params).fetchall()

    @staticmethod
    def _session_ns(row: sqlite3.Row, prefix: str = "_session_") -> SimpleNamespace:
        """Build a session SimpleNamespace from prefixed columns."""
        keys = row.keys()
        data: dict[str, Any] = {}
        field_map = {
            f"{prefix}cm_id": "cm_id",
            f"{prefix}name": "name",
            f"{prefix}type": "session_type",
            f"{prefix}parent_id": "parent_id",
            f"{prefix}start_date": "start_date",
            f"{prefix}end_date": "end_date",
            f"{prefix}id": "id",
        }
        for col, attr in field_map.items():
            if col in keys:
                data[attr] = row[col]
        return SimpleNamespace(**data)

    @classmethod
    def _person_or_none(cls, row: sqlite3.Row) -> SimpleNamespace | None:
        """The LEFT-joined person, or None when the row has no persons record (PocketBase leaves expand.person out)."""
        return cls._person_ns(row) if row["_person_cm_id"] is not None else None

    @staticmethod
    def _person_ns(row: sqlite3.Row, prefix: str = "_person_") -> SimpleNamespace:
        """Build a person SimpleNamespace from prefixed columns."""
        keys = row.keys()
        data: dict[str, Any] = {}
        field_map = {
            f"{prefix}cm_id": "cm_id",
            f"{prefix}first_name": "first_name",
            f"{prefix}last_name": "last_name",
            f"{prefix}preferred_name": "preferred_name",
            f"{prefix}gender": "gender",
            f"{prefix}gender_identity_name": "gender_identity_name",
            f"{prefix}gender_identity_write_in": "gender_identity_write_in",
            f"{prefix}grade": "grade",
            f"{prefix}school": "school",
            f"{prefix}city": "address_city",
            f"{prefix}state": "address_state",
            f"{prefix}household_id": "household_id",
            f"{prefix}normalized_school": "normalized_school",
            f"{prefix}normalized_city": "normalized_city",
            f"{prefix}normalized_congregation": "normalized_congregation",
            f"{prefix}years_at_camp": "years_at_camp",
            f"{prefix}age": "age",
        }
        for col, attr in field_map.items():
            if col in keys:
                data[attr] = row[col]
        return SimpleNamespace(**data)

    # ------------------------------------------------------------------
    # 1. fetch_attendees
    # ------------------------------------------------------------------

    async def fetch_attendees(
        self,
        year: int,
        status_filter: str | list[str] | None = None,
        expand_person: bool = False,
    ) -> list[Any]:
        """Fetch attendees with session expansion."""
        columns = """a.person_id, a.year, a.status, a.status_id,
                       a.enrollment_date, a.effective_date,
                       cs.cm_id AS _session_cm_id, cs.name AS _session_name,
                       cs.session_type AS _session_type, cs.parent_id AS _session_parent_id,
                       cs.start_date AS _session_start_date, cs.end_date AS _session_end_date"""
        joins = "JOIN camp_sessions cs ON a.session = cs.id"
        if expand_person:
            columns += ", p.gender AS _person_gender, p.cm_id AS _person_cm_id"
            joins += "\n                LEFT JOIN persons p ON a.person = p.id"
        base = f"""
                SELECT {columns}
                FROM attendees a
                {joins}
                WHERE a.year = ?{_LIVE_ATTENDEE}{_RUNNING}
            """
        params: list[Any] = [year]

        if status_filter is None or status_filter == "enrolled":
            base += " AND a.status_id = 2"
        elif isinstance(status_filter, list):
            placeholders = ",".join("?" for _ in status_filter)
            base += f" AND a.status IN ({placeholders})"
            params.extend(status_filter)
        else:
            base += " AND a.status = ?"
            params.append(status_filter)

        rows = self._query(base, params)
        return [
            SimpleNamespace(
                person_id=r["person_id"],
                year=r["year"],
                status=r["status"],
                status_id=r["status_id"],
                enrollment_date=r["enrollment_date"],
                effective_date=r["effective_date"],
                expand={
                    "session": self._session_ns(r),
                    **({"person": self._person_ns(r)} if expand_person else {}),
                },
            )
            for r in rows
        ]

    # ------------------------------------------------------------------
    # 2. fetch_persons
    # ------------------------------------------------------------------

    async def fetch_persons(self, year: int) -> dict[int, Any]:
        """Fetch persons as dict keyed by cm_id (int).

        preferred_name, age and address_state feed the drill-down list and CSV; so do
        birthdate (Age), primary_childhood_household (Zip) and parent_names
        (Caregivers, parsed from its stored JSON). Blank strings read as None so the
        drill-down's ``??`` fallbacks apply. Each also has `address_country`, and a town
        for a camper the nightly hasn't named yet (home_towns.py).
        """
        # PERSON_FIELDS is a constant of column names, never input.
        rows = self._query(f"SELECT {', '.join(PERSON_FIELDS)} FROM persons WHERE year = ?", (year,))
        persons = {int(r["cm_id"]): SimpleNamespace(**_person_fields(r)) for r in rows}
        households = self._query("SELECT id, billing_city, billing_country FROM households WHERE year = ?", (year,))
        set_countries(
            persons.values(),
            {h["id"]: HouseholdAddress(h["billing_city"] or "", h["billing_country"] or "") for h in households},
        )
        if any(has_no_name_yet(p) for p in persons.values()):
            towns = self._query(
                """SELECT DISTINCT original_value, address_state, address_country, normalized_value, person
                   FROM normalized_mappings WHERE year = ? AND category = 'city'""",
                (year,),
            )
            saves = self._query(
                """SELECT id, year, override_type, raw_value, canonical_name, merged_into, lat, lng, nominatim_status
                   FROM geo_overrides WHERE category = 'city' AND year <= ? ORDER BY updated""",
                (year + 1,),
            )
            name_towns(
                persons.values(),
                [NamedTown(*(value or "" for value in town)) for town in towns],
                saves_for(year, [SimpleNamespace(**dict(row)) for row in saves]),
            )
        return persons

    async def fetch_drilldown_households(self, year: int) -> dict[str, DrilldownHousehold]:
        """Each household's CampMinder id and billing postal code this season, keyed by its PocketBase id.

        Same contract as MetricsRepository.fetch_drilldown_households: the drill-down's
        Household ID and group key (PR 6b) and the CSV's Zip (decision 13), read through a
        camper's primary childhood household.
        """
        rows = self._query(
            "SELECT id, cm_id, billing_postal_code FROM households WHERE year = ?",
            (int(year),),
        )
        return {
            str(r["id"]): DrilldownHousehold(
                cm_id=int(r["cm_id"]) if r["cm_id"] else None,
                postal_code=str(r["billing_postal_code"]) if r["billing_postal_code"] else None,
            )
            for r in rows
            if r["id"]
        }

    # ------------------------------------------------------------------
    # 3. fetch_sessions
    # ------------------------------------------------------------------

    async def fetch_sessions(
        self,
        year: int,
        session_types: list[str] | None = None,
    ) -> dict[int, Any]:
        """Fetch sessions as dict keyed by cm_id (int). Includes PB 'id'. A cancelled one is left out.

        `retired_at` is '' while live: a session CampMinder no longer returns, with nobody in it, did not run."""
        sql = f"""SELECT id, cm_id, name, session_type, parent_id,
                        start_date, end_date, retired_at, cancelled_at
                 FROM camp_sessions WHERE year = ? AND ({RUNNING_FILTER} OR session_type = 'main')"""
        params: list[Any] = [year]

        if session_types:
            # The main sessions always: they date the summer (running_sessions)
            placeholders = ",".join("?" for _ in session_types)
            sql += f" AND session_type IN ('main', {placeholders})"
            params.extend(session_types)

        filed = [
            SimpleNamespace(
                id=r["id"],
                cm_id=int(r["cm_id"]),
                name=r["name"],
                session_type=r["session_type"],
                parent_id=r["parent_id"],
                start_date=r["start_date"],
                end_date=r["end_date"],
                retired_at=r["retired_at"] or "",
                cancelled_at=r["cancelled_at"] or "",
            )
            for r in self._query(sql, params)
        ]
        return running_sessions(filed, session_types)

    # ------------------------------------------------------------------
    # fetch_session_lineage_rows / fetch_lineage_sessions (session lineages)
    # ------------------------------------------------------------------

    async def fetch_session_lineage_rows(self) -> list[Any]:
        """Every `session_lineages` row, as stored. A blank `lineage_season` may read as 0 / NULL / '' here;
        `bunking.session_lineage.rows_from_records` turns every one of them into None."""
        rows = self._query(
            """SELECT year, session_cm_id, lineage_key, role, lineage_season, note, reviewed_name, updated
               FROM session_lineages ORDER BY year, session_cm_id"""
        )
        return [
            SimpleNamespace(
                year=int(r["year"]),
                session_cm_id=int(r["session_cm_id"]),
                lineage_key=r["lineage_key"],
                role=r["role"],
                lineage_season=r["lineage_season"],
                note=r["note"],
                reviewed_name=r["reviewed_name"],
                updated=r["updated"],
            )
            for r in rows
        ]

    async def fetch_lineage_sessions(self) -> list[Any]:
        """Every `camp_sessions` row of a lineage scope type, and Hebrew, ALL seasons (inheritance walks back through earlier
        seasons, so it is never narrowed by year). A retired row comes back with its `retired_at`; the resolver drops
        it. A cancelled one comes back with its `cancelled_at` and stays in its lineage: `season_pairing.left_out` asks
        it whether a session's match was cancelled. The columns are `metrics_repository.LINEAGE_SESSION_FIELDS`."""
        types = sorted(LINEAGE_READ_TYPES)
        rows = self._query(
            f"""SELECT year, cm_id, name, session_type, start_date, end_date, retired_at, cancelled_at
                FROM camp_sessions WHERE session_type IN ({",".join("?" for _ in types)})
                ORDER BY year, cm_id""",
            types,
        )
        return [
            SimpleNamespace(
                year=int(r["year"]),
                cm_id=int(r["cm_id"]),
                name=r["name"],
                session_type=r["session_type"],
                start_date=r["start_date"],
                end_date=r["end_date"],
                retired_at=r["retired_at"] or "",
                cancelled_at=r["cancelled_at"] or "",
            )
            for r in rows
        ]

    async def fetch_explorer_sessions(self) -> list[Any]:
        """Every `camp_sessions` row, any type and season, retired and cancelled ones included (the session lineage
        explorer, which hides the cancelled, and the edit planner). Only here, not in MetricsRepository: those endpoints
        never read through PocketBase's client."""
        rows = self._query(
            """SELECT year, cm_id, name, session_type, start_date, end_date, parent_id, retired_at, cancelled_at
               FROM camp_sessions ORDER BY year, cm_id"""
        )
        return [
            SimpleNamespace(
                year=int(r["year"]),
                cm_id=int(r["cm_id"]),
                name=r["name"],
                session_type=r["session_type"],
                start_date=r["start_date"],
                end_date=r["end_date"],
                parent_id=int(r["parent_id"] or 0) or None,
                retired_at=r["retired_at"] or "",
                cancelled_at=r["cancelled_at"] or "",
            )
            for r in rows
        ]

    # ------------------------------------------------------------------
    # 4. fetch_bunk_assignments
    # ------------------------------------------------------------------

    async def fetch_bunk_assignments(self, year: int) -> list[Any]:
        """Fetch bunk assignments with person, session, bunk expansion."""
        rows = self._query(
            f"""SELECT ba.year,
                      p.cm_id  AS _person_cm_id,
                      p.first_name AS _person_first_name,
                      p.last_name  AS _person_last_name,
                      cs.cm_id AS _session_cm_id,
                      cs.name  AS _session_name,
                      cs.session_type AS _session_type,
                      cs.parent_id    AS _session_parent_id,
                      b.name   AS _bunk_name,
                      b.gender AS _bunk_gender
               FROM bunk_assignments ba
               JOIN persons p ON ba.person = p.id
               JOIN camp_sessions cs ON ba.session = cs.id
               JOIN bunks b ON ba.bunk = b.id
               WHERE ba.year = ?{_RUNNING}""",
            (year,),
        )
        return [
            SimpleNamespace(
                year=r["year"],
                expand={
                    "person": SimpleNamespace(
                        cm_id=r["_person_cm_id"],
                        first_name=r["_person_first_name"],
                        last_name=r["_person_last_name"],
                    ),
                    "session": SimpleNamespace(
                        cm_id=r["_session_cm_id"],
                        name=r["_session_name"],
                        session_type=r["_session_type"],
                        parent_id=r["_session_parent_id"],
                    ),
                    "bunk": SimpleNamespace(
                        name=r["_bunk_name"],
                        gender=r["_bunk_gender"],
                    ),
                },
            )
            for r in rows
        ]

    # ------------------------------------------------------------------
    # 5. fetch_summer_enrollment_history
    # ------------------------------------------------------------------

    async def fetch_summer_enrollment_history(
        self,
        person_ids: set[int],
        max_year: int,
    ) -> list[Any]:
        """Fetch all enrolled history for given persons, batched at 500."""
        if not person_ids:
            return []

        sorted_ids = sorted(person_ids)
        all_results: list[Any] = []

        for batch in batched(sorted_ids, self.BATCH_SIZE, strict=False):
            placeholders = ",".join("?" for _ in batch)
            rows = self._query(
                f"""SELECT a.person_id, a.year,
                           cs.cm_id       AS _session_cm_id,
                           cs.session_type AS _session_type,
                           cs.start_date   AS _session_start_date,
                           cs.name         AS _session_name,
                           cs.parent_id    AS _session_parent_id,
                           cs.end_date     AS _session_end_date
                    FROM attendees a
                    JOIN camp_sessions cs ON a.session = cs.id
                    WHERE a.person_id IN ({placeholders})
                      AND a.status_id = 2{_LIVE_ATTENDEE}{_RUNNING}
                      AND a.year <= ?""",
                [*batch, max_year],
            )
            all_results.extend(
                SimpleNamespace(
                    person_id=r["person_id"],
                    year=r["year"],
                    expand={"session": self._session_ns(r)},
                )
                for r in rows
            )

        return all_results

    # ------------------------------------------------------------------
    # 9. fetch_attendees_with_persons
    # ------------------------------------------------------------------

    async def fetch_attendees_with_persons(
        self,
        year: int,
        session_types: list[str] | None = None,
        status_filter: str | list[str] | None = None,
    ) -> list[Any]:
        """Fetch attendees with both person and session expansion."""
        sql = (
            """SELECT a.person_id, a.year, a.status, a.status_id,
                        a.enrollment_date, a.effective_date,
                        cs.cm_id AS _session_cm_id, cs.name AS _session_name,
                        cs.session_type AS _session_type,
                        cs.parent_id AS _session_parent_id,
                        cs.start_date AS _session_start_date,
                        cs.end_date AS _session_end_date,
                        p.cm_id AS _person_cm_id,
                        p.first_name AS _person_first_name,
                        p.last_name AS _person_last_name,
                        p.preferred_name AS _person_preferred_name,
                        p.gender AS _person_gender,
                        p.grade AS _person_grade,
                        p.school AS _person_school,
                        p.normalized_school AS _person_normalized_school,
                        p.normalized_city AS _person_normalized_city,
                        p.normalized_congregation AS _person_normalized_congregation,
                        p.address_city AS _person_city,
                        p.address_state AS _person_state,
                        p.household_id AS _person_household_id,
                        p.years_at_camp AS _person_years_at_camp,
                        p.age AS _person_age
                 FROM attendees a
                 JOIN camp_sessions cs ON a.session = cs.id
                 JOIN persons p ON a.person = p.id
                 WHERE a.year = ?"""
            + _LIVE_ATTENDEE
            + _RUNNING
        )
        params: list[Any] = [year]

        if status_filter is None or status_filter == "enrolled":
            sql += " AND a.status_id = 2"
        elif isinstance(status_filter, list):
            placeholders = ",".join("?" for _ in status_filter)
            sql += f" AND a.status IN ({placeholders})"
            params.extend(status_filter)
        else:
            sql += " AND a.status = ?"
            params.append(status_filter)

        rows = self._query(sql, params)
        return [
            SimpleNamespace(
                person_id=r["person_id"],
                year=r["year"],
                status=r["status"],
                status_id=r["status_id"],
                enrollment_date=r["enrollment_date"],
                effective_date=r["effective_date"],
                expand={
                    "session": self._session_ns(r),
                    "person": self._person_ns(r),
                },
            )
            for r in rows
        ]

    async def fetch_status_history_start(self, year: int | None = None) -> str | None:
        """Earliest ``detected_at`` of an attendee_status_history row, or None.

        ``year`` scopes it to that season's own rows; omitted, it is the earliest of any year.
        """
        sql = (
            "SELECT MIN(detected_at) AS first_seen FROM attendee_status_history"
            " WHERE detected_at IS NOT NULL AND detected_at != ''"
        )
        rows = self._query(sql) if year is None else self._query(sql + " AND year = ?", (year,))
        value = rows[0]["first_seen"] if rows else None
        return str(value) if value else None

    # ------------------------------------------------------------------
    # 10. fetch_status_history
    # ------------------------------------------------------------------

    async def fetch_status_history(
        self,
        year: int,
        old_status: str | None = None,
        new_statuses: list[str] | None = None,
    ) -> list[Any]:
        """Fetch status history with session/person expansion."""
        sql = f"""SELECT ash.person_id, ash.old_status, ash.new_status,
                        ash.detected_at, ash.year,
                        cs.cm_id AS _session_cm_id, cs.name AS _session_name,
                        cs.session_type AS _session_type,
                        cs.parent_id AS _session_parent_id,
                        cs.start_date AS _session_start_date,
                        cs.end_date AS _session_end_date,
                        p.cm_id AS _person_cm_id,
                        p.first_name AS _person_first_name,
                        p.last_name AS _person_last_name,
                        p.gender AS _person_gender,
                        p.grade AS _person_grade
                 FROM attendee_status_history ash
                 JOIN camp_sessions cs ON ash.session = cs.id
                 JOIN persons p ON ash.person = p.id
                 WHERE ash.year = ?{_RUNNING}"""
        params: list[Any] = [year]

        if old_status is not None:
            sql += " AND ash.old_status = ?"
            params.append(old_status)

        if new_statuses:
            placeholders = ",".join("?" for _ in new_statuses)
            sql += f" AND ash.new_status IN ({placeholders})"
            params.extend(new_statuses)

        rows = self._query(sql, params)
        return [
            SimpleNamespace(
                person_id=r["person_id"],
                old_status=r["old_status"],
                new_status=r["new_status"],
                detected_at=r["detected_at"],
                year=r["year"],
                expand={
                    "session": self._session_ns(r),
                    "person": self._person_ns(r),
                },
            )
            for r in rows
        ]

    # ------------------------------------------------------------------
    # 13. fetch_attendees_with_dates
    # ------------------------------------------------------------------

    async def fetch_attendees_with_dates(
        self,
        year: int,
        session_cm_id: int | None = None,
        expand_person: bool = False,
    ) -> list[Any]:
        """Fetch attendees with enrollment dates for velocity reconstruction."""
        person_cols = ""
        person_join = ""
        if expand_person:
            person_cols = """,
                            p.cm_id AS _person_cm_id,
                            p.first_name AS _person_first_name,
                            p.last_name AS _person_last_name,
                            p.gender AS _person_gender,
                            p.gender_identity_name AS _person_gender_identity_name,
                            p.gender_identity_write_in AS _person_gender_identity_write_in,
                            p.grade AS _person_grade"""
            # LEFT: a row with no persons record stays, with person None (as PocketBase's expand returns it)
            person_join = "\n                     LEFT JOIN persons p ON a.person = p.id"

        sql = f"""SELECT a.person_id, a.year, a.status, a.status_id,
                            a.enrollment_date, a.effective_date, a.created,
                            cs.cm_id AS _session_cm_id, cs.name AS _session_name,
                            cs.session_type AS _session_type,
                            cs.parent_id AS _session_parent_id,
                            cs.start_date AS _session_start_date,
                            cs.end_date AS _session_end_date{person_cols}
                     FROM attendees a
                     JOIN camp_sessions cs ON a.session = cs.id{person_join}
                     WHERE a.year = ?{_LIVE_ATTENDEE}{_RUNNING}
                       AND (a.enrollment_date IS NOT NULL AND a.enrollment_date != ''
                            OR a.effective_date IS NOT NULL AND a.effective_date != '')"""

        params: list[Any] = [year]

        rows = self._query(sql, params)
        results = []
        for r in rows:
            expand: dict[str, Any] = {"session": self._session_ns(r)}
            if expand_person:
                expand["person"] = self._person_or_none(r)
            results.append(
                SimpleNamespace(
                    person_id=r["person_id"],
                    year=r["year"],
                    status=r["status"],
                    status_id=r["status_id"],
                    enrollment_date=r["enrollment_date"],
                    effective_date=r["effective_date"],
                    created=r["created"],
                    expand=expand,
                )
            )
        return results

    async def fetch_application_times(self, year: int) -> dict[int, list[str]]:
        """When each camper's family saved the registration form (``APPLICATION_FORM_FIELDS``), by CampMinder id."""
        questions, params = _questions_sql(APPLICATION_FORM_FIELDS)
        rows = self._query(
            f"""SELECT p.cm_id, v.last_updated
                FROM person_custom_values v
                JOIN persons p ON p.id = v.person
                WHERE v.year = ? AND v.last_updated != ''
                  AND v.field_definition IN ({questions})""",
            (year, *params),
        )
        times: dict[int, list[str]] = {}
        for r in rows:
            times.setdefault(int(r["cm_id"]), []).append(r["last_updated"])
        return times

    async def fetch_sent_in_times(self, year: int) -> dict[tuple[int, int], str]:
        """(person, session) CampMinder ids → when the sync first saw an application it had seen unfinished sent in
        (``applications.py``). One already sent in when first seen has no entry; one only seen cleared has that time."""
        # One cleared first can be sent in later, straight from none
        rows = self._query(
            """SELECT h.person_id, cs.cm_id AS session_cm_id,
                      COALESCE(MIN(CASE WHEN h.new_status != 'none' THEN h.detected_at END), MIN(h.detected_at)) AS sent_in
               FROM attendee_status_history h
               JOIN camp_sessions cs ON h.session = cs.id
               WHERE h.year = ? AND h.detected_at != ''
                 AND (h.old_status = 'incomplete' OR (h.old_status = 'none' AND h.new_status != 'incomplete'))
               GROUP BY h.person_id, cs.cm_id
               HAVING SUM(h.old_status = 'incomplete') > 0""",
            (year,),
        )
        return {(int(r["person_id"]), int(r["session_cm_id"])): r["sent_in"] for r in rows}

    async def fetch_cleared_forms(self, year: int) -> set[tuple[int, int]]:
        """(person, session) CampMinder ids of the forms the sync saw go from unfinished straight to none
        (``applications.py``). One with any other status on record was sent in at some point, so it isn't here."""
        rows = self._query(
            """SELECT h.person_id, cs.cm_id AS session_cm_id
               FROM attendee_status_history h
               JOIN camp_sessions cs ON h.session = cs.id
               WHERE h.year = ?
               GROUP BY h.person_id, cs.cm_id
               HAVING SUM(h.old_status = 'incomplete' AND h.new_status = 'none') > 0
                  AND SUM(h.old_status NOT IN ('incomplete', 'none') OR h.new_status NOT IN ('incomplete', 'none')) = 0""",
            (year,),
        )
        return {(int(r["person_id"]), int(r["session_cm_id"])) for r in rows}

    async def fetch_first_charges(self, year: int) -> dict[tuple[int, int], str]:
        """(person, session) CampMinder ids → when their first charge posted (``day_enrolled.py``)."""
        rows = self._query(
            """SELECT person_cm_id, session_cm_id, MIN(post_date) AS posted
               FROM financial_transactions
               WHERE year = ? AND amount > 0 AND person_cm_id > 0 AND session_cm_id > 0 AND post_date != ''
               GROUP BY person_cm_id, session_cm_id""",
            (year,),
        )
        return {(int(r["person_cm_id"]), int(r["session_cm_id"])): r["posted"] for r in rows}

    async def fetch_total_adults_answers(self, year: int) -> dict[int, str]:
        """The adults each family says are coming to Family Camp, as typed, by the CampMinder id of the child whose form
        holds it (``family_camp_people.py``)."""
        return self._form_answers(year, TOTAL_ADULTS_FIELD)

    async def fetch_additional_adults_answers(self, year: int) -> dict[int, str]:
        """The adults a Family Camp form names besides the parents, as typed, by the same child's CampMinder id."""
        return self._form_answers(year, ADDITIONAL_ADULTS_FIELD)

    def _form_answers(self, year: int, field: str) -> dict[int, str]:
        questions, params = _questions_sql((field,))
        rows = self._query(
            f"""SELECT p.cm_id, v.value
               FROM person_custom_values v
               JOIN persons p ON p.id = v.person
               WHERE v.year = ? AND v.value != ''
                 AND v.field_definition IN ({questions})""",
            (year, *params),
        )
        return {int(r["cm_id"]): r["value"] for r in rows}

    async def fetch_family_camp_adult_names(self, year: int) -> dict[int, list[str]]:
        """Household CampMinder id → the names in its Family Camp adult slots, blank ones and placeholders included
        (``family_camp_people.py`` counts the real ones)."""
        rows = self._query(
            """SELECT h.cm_id, a.name, a.first_name, a.last_name
               FROM family_camp_adults a
               JOIN households h ON h.id = a.household
               WHERE a.year = ?""",
            (year,),
        )
        names: dict[int, list[str]] = {}
        for r in rows:
            names.setdefault(int(r["cm_id"]), []).append(adult_name(r["name"], r["first_name"], r["last_name"]))
        return names

    async def fetch_billed_infants(self, year: int) -> set[int]:
        """The CampMinder ids of everyone CampMinder billed a Family Camp infant's fee and has not reversed."""
        rows = self._query(
            """SELECT DISTINCT person_cm_id
               FROM financial_transactions
               WHERE year = ? AND amount > 0 AND NOT is_reversed AND person_cm_id > 0
                 AND description LIKE '%- Infant'""",
            (year,),
        )
        return {int(r["person_cm_id"]) for r in rows}

    # ------------------------------------------------------------------
    # 14. fetch_budget_config
    # ------------------------------------------------------------------

    async def fetch_budget_config(self, year: int) -> dict[int | str, dict[str, Any]]:
        """Fetch budget config: session cm_id (int) or 'type:<name>' (str) → config dict."""
        rows = self._query(
            """SELECT config_key, value FROM config
               WHERE category = 'budget' AND subcategory = ?""",
            (str(year),),
        )
        result: dict[int | str, dict[str, Any]] = {}
        for r in rows:
            key = r["config_key"] or ""
            raw = r["value"]
            try:
                parsed = json.loads(raw) if isinstance(raw, str) else raw
            except ValueError, TypeError, json.JSONDecodeError:
                continue
            if not isinstance(parsed, dict):
                continue
            parsed = {k: v for k, v in parsed.items() if k != "session_fee"}  # stale; the price is on camp_sessions
            if key.startswith("session_"):
                try:
                    result[int(key.replace("session_", ""))] = parsed
                except ValueError, TypeError:
                    pass
            else:
                teen_key = parse_teen_config_key(key)
                if teen_key is not None:
                    result[teen_key] = parsed
        return result

    async def fetch_session_prices(self, year: int) -> dict[int, Decimal]:
        """The price of each priced session of the year, keyed by cm_id (#3048). A 0 is PocketBase's blank number
        ("no price entered"), so that session is absent. An AG session's price is its parent's and
        an Adult Reg's its weekend's (`bunking.session_fees`). The holders are not read here: they matter only to an
        Adult Reg under one, and the forecast lists no Adult Reg."""
        rows = self._query(
            """SELECT cm_id, price, family_rate_standard, session_type, parent_id, retired_at
               FROM camp_sessions WHERE year = ?""",
            (year,),
        )
        prices, per_adult = (
            {int(r["cm_id"]): Decimal(str(r[column])) for r in rows if (r[column] or 0) > 0}
            for column in ("price", "family_rate_standard")
        )
        sessions = [
            FeeSession(int(r["cm_id"]), r["session_type"], int(r["parent_id"] or 0), retired=bool(r["retired_at"]))
            for r in rows
        ]
        inherited = inherit_ag_fees(prices, ag_fee_parents(s[:3] for s in sessions))
        return inherit_weekend_fees(inherited, adult_reg_weekends(sessions), per_adult)

    async def fetch_family_rates(self, year: int) -> dict[int, FamilyRate]:
        """Each priced Family Camp weekend's two fees, keyed by cm_id."""
        rows = self._query(
            """SELECT cm_id, family_rate_standard, family_rate_infant
               FROM camp_sessions WHERE year = ? AND session_type = 'family'""",
            (year,),
        )
        found = {int(r["cm_id"]): family_rate(r["family_rate_standard"], r["family_rate_infant"]) for r in rows}
        return {cm_id: rate for cm_id, rate in found.items() if rate is not None}

    # ------------------------------------------------------------------
    # 16. fetch_registration_dates
    # ------------------------------------------------------------------

    async def fetch_registration_dates(self, year: int) -> dict[str, str]:
        """Fetch registration phase dates from config table."""
        rows = self._query(
            """SELECT config_key, value FROM config
               WHERE category = 'registration' AND subcategory = ?""",
            (str(year),),
        )
        # Only the three phase dates: other rows in the category (the aid deadline) are not Analytics'.
        return {
            r["config_key"]: json.loads(r["value"]) if r["value"] else ""
            for r in rows
            if r["config_key"] in REGISTRATION_PHASE_KEYS
        }

    # ------------------------------------------------------------------
    # 17. fetch_availability_config
    # ------------------------------------------------------------------

    async def fetch_availability_config(self, year: int) -> list[Any]:
        """Fetch session_availability config records for a year.

        Returns objects with ``config_key`` and ``value`` attributes, matching
        the shape SessionAvailabilityService expects — parsed JSON, not the
        raw TEXT column, so a per-session dict and the ``limited_threshold``
        int both come back the same way the PocketBase HTTP path returns them.
        """
        rows = self._query(
            "SELECT config_key, value FROM config WHERE category = 'session_availability' AND subcategory = ?",
            (str(year),),
        )
        result: list[Any] = []
        for r in rows:
            raw = r["value"]
            try:
                parsed = json.loads(raw) if isinstance(raw, str) else raw
            except ValueError, TypeError, json.JSONDecodeError:
                parsed = None
            result.append(SimpleNamespace(config_key=r["config_key"], value=parsed))
        return result

    async def has_pre_anchor_enrollments(self, year: int, anchor_date: str) -> bool:
        """Check if any attendees have enrollment dates before the anchor."""
        rows = self._query(
            f"""SELECT 1 FROM attendees a
               JOIN camp_sessions cs ON a.session = cs.id
               WHERE a.year = ?{_LIVE_ATTENDEE}{_RUNNING}
                 AND ((effective_date != '' AND effective_date < ?)
                      OR (effective_date = '' AND enrollment_date != '' AND enrollment_date < ?))
               LIMIT 1""",
            (year, anchor_date, anchor_date),
        )
        return len(rows) > 0
