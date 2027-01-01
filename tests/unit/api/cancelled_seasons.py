"""Three made-up summers served from a database, for what a cancelled session does to every Analytics page.

Taste of Camp had 90 campers in 2023, was cancelled in 2024 and had 100 in 2025. The rest, Sessions 1 and 2, had 900, 950
and 1,000. Everybody enrolls on the fifth day of their season's registration, and some campers come back, so Retention
has something to read."""

from __future__ import annotations

import json
import sqlite3
from datetime import date, timedelta
from typing import Any

from tests.unit.metrics.conftest import _add_retired_columns, _create_schema

TASTE, FIRST, SECOND = 1000401, 1000402, 1000403
NAMES = {TASTE: "Taste of Camp", FIRST: "Session 1", SECOND: "Session 2"}
CAMP = ["main", "embedded", "ag", "quest"]
OPENED = {2023: date(2022, 11, 1), 2024: date(2023, 11, 1), 2025: date(2024, 11, 1)}
DAYS = {TASTE: ("06-08", "06-13"), FIRST: ("06-15", "07-04"), SECOND: ("07-06", "07-25")}
CAMPERS = {
    2023: {TASTE: 90, FIRST: 400, SECOND: 500},
    2024: {TASTE: 0, FIRST: 450, SECOND: 500},
    2025: {TASTE: 100, FIRST: 500, SECOND: 500},
}
CANCELLED = "2024-03-01 20:00:00.000Z"
# What staff look at: 2025 while it registers, and each season once it is over
LIVE = OPENED[2025] + timedelta(days=60)
OVER = date(2025, 9, 1)


def _person(conn: sqlite3.Connection, year: int, cm_id: int) -> str:
    key = f"per_{year}_{cm_id}"
    conn.execute(
        "INSERT OR IGNORE INTO persons (id, cm_id, first_name, last_name, gender, grade, school, normalized_city,"
        " years_at_camp, household_id, year) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (
            key,
            cm_id,
            "Emma",
            "Johnson",
            "F" if cm_id % 2 else "M",
            5,
            "Lincoln Elementary",
            "Springfield, IL",
            1,
            cm_id,
            year,
        ),
    )
    return key


def sign_up(conn: sqlite3.Connection, year: int, sid: int, cm_id: int, status: tuple[str, int], day: int = 5) -> None:
    on = (OPENED[year] + timedelta(days=day)).isoformat()
    conn.execute(
        "INSERT INTO attendees (id, person_id, year, status, status_id, enrollment_date, effective_date, session, person,"
        " created) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (
            f"att_{year}_{sid}_{cm_id}",
            cm_id,
            year,
            *status,
            f"{on} 20:00:00.000Z",
            on,
            f"ses_{year}_{sid}",
            _person(conn, year, cm_id),
            f"{on} 20:00:00.000Z",
        ),
    )


def seasons(
    campers: dict[int, dict[int, int]] = CAMPERS,
    cancelled: dict[int, set[int]] | None = None,
    *,
    left: int = 4,
    waiting: int = 3,
    day: int = 5,
) -> sqlite3.Connection:
    """The database. ``cancelled``: each season's cancelled sessions, 2024's Taste of Camp by default; everyone in one
    was cancelled with it. In every session ``left`` campers cancelled and ``waiting`` wait. ``day``: the day of
    registration the enrolled signed up."""
    cancelled = {2024: {TASTE}} if cancelled is None else cancelled
    conn = sqlite3.connect(":memory:", check_same_thread=False)
    conn.row_factory = sqlite3.Row
    _create_schema(conn)
    _add_retired_columns(conn)
    conn.execute("ALTER TABLE camp_sessions ADD COLUMN price REAL NOT NULL DEFAULT 0")
    conn.execute("ALTER TABLE camp_sessions ADD COLUMN family_rate_standard REAL NOT NULL DEFAULT 0")
    for year, sessions in campers.items():
        for sid in sessions:
            start, end = DAYS[sid]
            conn.execute(
                "INSERT INTO camp_sessions (id, cm_id, name, session_type, start_date, end_date, year, cancelled_at)"
                " VALUES (?,?,?,?,?,?,?,?)",
                (
                    f"ses_{year}_{sid}",
                    sid,
                    NAMES[sid],
                    "embedded" if sid == TASTE else "main",
                    f"{year}-{start}",
                    f"{year}-{end}",
                    year,
                    CANCELLED if sid in cancelled.get(year, set()) else "",
                ),
            )
        conn.execute(
            "INSERT INTO config VALUES (?,?,?,?,?)",
            (f"reg_{year}", "registration", str(year), "priority_reg_date", json.dumps(OPENED[year].isoformat())),
        )
        for sid, enrolled in sessions.items():
            first = sid * 10_000  # the same campers season after season, as far as the numbers reach
            gone = sid in cancelled.get(year, set())
            for n in range(95 if gone else enrolled):
                sign_up(conn, year, sid, first + n, ("cancelled", 32) if gone else ("enrolled", 2), day)
            for n in range(left):
                sign_up(conn, year, sid, first + 5_000 + year + 10 * n, ("cancelled", 32))
            for n in range(waiting):
                sign_up(conn, year, sid, first + 7_000 + year + 10 * n, ("waitlisted", 8))
    conn.commit()
    return conn


def by_sid(rows: Any, field: str) -> dict[int, Any]:
    return {row.session_cm_id: getattr(row, field) for row in rows}
