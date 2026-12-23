"""Shared reconstruction module: who was enrolled on a past day, from attendee records.

Forecast, Overview, Today, the cancellation reads and Velocity's Enrolled view use it. Applications (Day 1, and
Velocity's other view) are counted in ``applications.py``.

Data flow:
1. Fetch attendees with effective_date (original reg) and enrollment_date (PostDate/cancel)
2. For each attendee with status in {2, 32, 256} (enrolled, cancelled, withdrawn):
   - Enrollment event: use effective_date if available, else enrollment_date
   - Cancellation event (status 32 or 256 only): use enrollment_date
3. Aggregate by session, counting events within [lower_bound, season_start + day_offset]
   where lower_bound = season_start - 7 days when day_offset < 0 (Week 0), else season_start
4. Net enrolled = gross enrollments - cancellations
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any

from api.utils.session_metrics import get_person_from_expand, get_session_from_expand

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository

# Statuses that count as enrollments in reconstruction
ENROLLMENT_STATUSES: set[int] = {2, 32, 256}  # enrolled, cancelled, withdrawn
CANCELLATION_STATUSES: set[int] = {32, 256}  # cancelled, withdrawn


def parse_date_only(value: str) -> str:
    """Extract YYYY-MM-DD from a datetime string that may include time/timezone."""
    return value.split("T")[0].split(" ")[0]


def get_enrollment_date(att: Any) -> str | None:
    """Get the enrollment date for an attendee, preferring effective_date over enrollment_date."""
    ed = getattr(att, "effective_date", "") or ""
    if ed:
        return parse_date_only(ed)
    fallback = getattr(att, "enrollment_date", "") or ""
    if fallback:
        return parse_date_only(fallback)
    return None


def registered_day(att: Any) -> date | None:
    """The day a record counts as registered: effective_date, else enrollment_date."""
    day = get_enrollment_date(att)
    return date.fromisoformat(day) if day else None


def cancelled_day(att: Any) -> date | None:
    """The day a cancelled or withdrawn record left: its enrollment_date (PostDate). None otherwise."""
    if (getattr(att, "status_id", 0) or 0) not in CANCELLATION_STATUSES:
        return None
    raw = getattr(att, "enrollment_date", "") or ""
    return date.fromisoformat(parse_date_only(raw)) if raw else None


def _in_window(day: date | None, lower_bound: date | None, cutoff: date) -> bool:
    return day is not None and (lower_bound is None or lower_bound <= day) and day <= cutoff


def attendees_at_cutoff(attendees: list[Any], cutoff: date, since: date | None = None) -> tuple[list[Any], list[Any]]:
    """The records as they stood at the end of ``cutoff``: (enrolled, cancelled).

    Decision 7: enrolled at day N = registered by N and not cancelled by N, over the statuses the
    rebuild counts (enrolled, cancelled, withdrawn), the same rule ``_reconstruct_core`` counts per
    session for Velocity and Forecast, applied to records so every Overview breakdown can use it.
    ``cancelled`` holds the cancelled and withdrawn records that had left by ``cutoff``.
    ``since`` is Forecast's Week 0 week mode: only registrations from that day on count as enrolled. Everything
    else reads "registered by day N", with no lower bound.
    """
    enrolled: list[Any] = []
    cancelled: list[Any] = []
    for att in attendees:
        if (getattr(att, "status_id", 0) or 0) not in ENROLLMENT_STATUSES:
            continue
        if _in_window(cancelled_day(att), None, cutoff):
            cancelled.append(att)
        elif _in_window(registered_day(att), since, cutoff):
            enrolled.append(att)
    return enrolled, cancelled


def row_key(record: Any, row_of: dict[int, int]) -> tuple[int, int] | None:
    """``(person, row)`` for a record, None when it names no person or no session."""
    pid = int(getattr(record, "person_id", 0) or 0)
    session = get_session_from_expand(record)
    if not pid or not session:
        return None
    sid = int(session.cm_id)
    return pid, row_of.get(sid, sid)


class _Stretch:
    """An attendee record standing for a person's whole stretch on a row: registered on ``effective_date``."""

    __slots__ = ("_record", "effective_date")

    def __init__(self, record: Any, effective_date: str) -> None:
        self._record = record
        self.effective_date = effective_date

    def __getattr__(self, name: str) -> Any:
        return getattr(self._record, name)


def people_once(attendees: list[Any], row_of: dict[int, int]) -> list[Any]:
    """Attendee records rebuilt as one stretch per person per row (#3550).

    A row is one program (``lineage_row_map``: its parts, and AG cabins on their parent's row). Moving within it is no
    cancellation (owner ruling: "moving within TLI does not count as a cancel"), so a person's records on a row become
    ONE: registered on their earliest registration on any of its sessions, and cancelled on their last cancellation
    there only when they hold no enrolled record on it. Other statuses pass through; rebuilding ignores them.
    """
    groups: dict[tuple[int, int], list[Any]] = defaultdict(list)
    rest: list[Any] = []
    for att in attendees:
        status = getattr(att, "status_id", 0) or 0
        key = row_key(att, row_of) if status in ENROLLMENT_STATUSES else None
        if key is None:
            rest.append(att)
        else:
            groups[key].append(att)

    def registered(record: Any) -> str:
        return get_enrollment_date(record) or "9999-99-99"

    def cancelled(record: Any) -> str:
        raw = getattr(record, "enrollment_date", "") or ""
        return parse_date_only(raw) if raw else ""

    kept: list[Any] = []
    for records in groups.values():
        enrolled = [r for r in records if (getattr(r, "status_id", 0) or 0) not in CANCELLATION_STATUSES]
        # Still enrolled: the earliest registered enrolled record; left: the last cancelled record
        record = min(enrolled, key=registered) if enrolled else max(records, key=cancelled)
        if len(records) == 1:
            kept.append(record)
            continue
        first = min(registered(r) for r in records)
        kept.append(record if first in ("9999-99-99", registered(record)) else _Stretch(record, first))
    return rest + kept


def _reconstruct_core(
    attendees: list[Any],
    sessions: dict[int, Any],
    day_offset: int,
    season_start: datetime,
    ag_parent_map: dict[int, int] | None = None,
    week0_window: bool = True,
) -> dict[int, dict[str, int | None]]:
    """Core reconstruction loop — shared by both public functions.

    Iterates attendees once, counting enrollments and cancellations per session.
    Gender counts are populated per-session: if any attendee in a session has
    gender data, that session gets integer gender counts; otherwise None.

    ``waitlisted`` is always None: a past waitlist cannot be rebuilt from final
    attendee records, so callers must treat it as unknown rather than zero.

    ``week0_window=False`` drops the Week-0 lower bound for negative offsets, so
    "registered by day N" counts every registration up to the cutoff (live
    same-point comparison before the anchor). Week mode keeps the bound.
    """
    if not attendees:
        return {}

    cutoff_date = (season_start + timedelta(days=day_offset)).date()
    # Lower bound: with week0_window, clamp to anchor - 7 days for negative offsets (Week 0
    # forecast) to prevent counting enrollments from arbitrarily far back.  For positive
    # offsets pre-anchor enrollments are part of the cumulative total, so no bound.
    lower_bound = (season_start - timedelta(days=7)).date() if day_offset < 0 and week0_window else None

    # Per-session counters
    session_enrollments: dict[int, int] = defaultdict(int)
    session_cancellations: dict[int, int] = defaultdict(int)
    session_boys_enrolled: dict[int, int] = defaultdict(int)
    session_girls_enrolled: dict[int, int] = defaultdict(int)
    session_boys_cancelled: dict[int, int] = defaultdict(int)
    session_girls_cancelled: dict[int, int] = defaultdict(int)
    session_has_gender: set[int] = set()

    for att in attendees:
        session = get_session_from_expand(att)
        if not session:
            continue

        status_id = getattr(att, "status_id", 0) or 0
        if status_id not in ENROLLMENT_STATUSES:
            continue

        raw_sid = int(session.cm_id)
        effective_sid = ag_parent_map.get(raw_sid, raw_sid) if ag_parent_map is not None else raw_sid

        # Get gender from person expand (may be absent)
        person = get_person_from_expand(att)
        gender = getattr(person, "gender", None) if person else None
        if gender is not None:
            session_has_gender.add(effective_sid)

        # Enrollment event: use effective_date (original registration date)
        if _in_window(registered_day(att), lower_bound, cutoff_date):
            session_enrollments[effective_sid] += 1
            if gender == "M":
                session_boys_enrolled[effective_sid] += 1
            elif gender == "F":
                session_girls_enrolled[effective_sid] += 1

        # Cancellation event: for cancelled/withdrawn, use enrollment_date (PostDate = cancel date)
        if _in_window(cancelled_day(att), lower_bound, cutoff_date):
            session_cancellations[effective_sid] += 1
            if gender == "M":
                session_boys_cancelled[effective_sid] += 1
            elif gender == "F":
                session_girls_cancelled[effective_sid] += 1

    # Build result — gender availability tracked per-session
    result: dict[int, dict[str, int | None]] = {}
    all_sids = set(session_enrollments.keys()) | set(session_cancellations.keys())
    for sid in all_sids:
        if sid not in sessions:
            continue
        net = session_enrollments.get(sid, 0) - session_cancellations.get(sid, 0)
        if sid in session_has_gender:
            boys = session_boys_enrolled.get(sid, 0) - session_boys_cancelled.get(sid, 0)
            girls = session_girls_enrolled.get(sid, 0) - session_girls_cancelled.get(sid, 0)
        else:
            boys = None
            girls = None
        result[sid] = {
            "enrolled": net,
            "waitlisted": None,
            "cancelled": session_cancellations.get(sid, 0),
            "enrolled_boys": boys,
            "enrolled_girls": girls,
        }

    return result


async def reconstruct_enrollment_at_offset(
    repository: MetricsRepository,
    year: int,
    sessions: dict[int, Any],
    day_offset: int,
    season_start: datetime,
    ag_parent_map: dict[int, int] | None = None,
    week0_window: bool = True,
) -> dict[int, int]:
    """Reconstruct net enrollment counts per session at a given day offset.

    Args:
        repository: Data access layer for fetching attendees.
        year: The enrollment year to query.
        sessions: Dict of session cm_id -> session object. Only sessions in this
            dict are included in results.
        day_offset: Number of days from season_start. Events up to and including
            season_start + day_offset are counted.
        season_start: The start of the enrollment season (datetime).
        ag_parent_map: Optional mapping of AG child session cm_id -> parent cm_id.
            When provided, child sessions are merged into their parent.
        week0_window: Apply the Week-0 lower bound for negative offsets (default).

    Returns:
        Dict of session cm_id -> net enrolled count at the given offset.
    """
    attendees = await repository.fetch_attendees_with_dates(year)
    full = _reconstruct_core(attendees, sessions, day_offset, season_start, ag_parent_map, week0_window)
    # "enrolled" is always int in _reconstruct_core result
    return {sid: counts["enrolled"] or 0 for sid, counts in full.items()}


async def reconstruct_enrollment_with_gender(
    repository: MetricsRepository,
    year: int,
    sessions: dict[int, Any],
    day_offset: int,
    season_start: datetime,
    ag_parent_map: dict[int, int] | None = None,
    week0_window: bool = True,
) -> dict[int, dict[str, int | None]]:
    """Reconstruct enrollment counts with gender breakdown.

    Returns {session_cm_id: {
        "enrolled": int, "waitlisted": None (unknown), "cancelled": int,
        "enrolled_boys": int | None, "enrolled_girls": int | None
    }}

    Gender is derived from the person relation. If expand_person data
    is available, gender counts are populated per-session; otherwise None.
    """
    attendees = await repository.fetch_attendees_with_dates(year, expand_person=True)
    return _reconstruct_core(attendees, sessions, day_offset, season_start, ag_parent_map, week0_window)
