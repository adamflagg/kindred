"""The two dates of an attendee record, and a person's records on one program as one stretch.

A record has a day it starts counting (``registered_day``) and, once its camper left (``LEFT_STATUSES``), a day it left
(``cancelled_day``). As CampMinder keeps them the first is the day the family applied. ``day_enrolled.py`` turns it into
the day the office gave them a spot, and answers who was enrolled on a day. Applications (Day 1, and Velocity's other
view) are counted in ``applications.py``.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable
from datetime import date
from typing import Any

from api.services.camp_calendar import pacific_day
from api.utils.session_metrics import get_session_from_expand

# Who left: what Registration > Cancellations (by name) and Trends > Cancellations (by id) both count
LEFT_STATUSES: dict[int, str] = {32: "cancelled", 256: "withdrawn", 64: "dismissed"}

# Who was enrolled on a past day: a record in one of these held a spot at some time. Dismissed is not one, on purpose:
# no page counts a dismissed camper as enrolled on any day (docs/architecture/campminder-date-fields.md)
ENROLLMENT_STATUSES: set[int] = {2, 32, 256}  # enrolled, cancelled, withdrawn
CANCELLATION_STATUSES: set[int] = {32, 256}  # cancelled, withdrawn


def parse_date_only(value: str) -> str:
    """Extract YYYY-MM-DD from a datetime string that may include time/timezone."""
    return value.split("T")[0].split(" ")[0]


def get_enrollment_date(att: Any) -> str | None:
    """The day a record starts counting: effective_date (a day already, never shifted), else enrollment_date's day at
    camp."""
    ed = getattr(att, "effective_date", "") or ""
    if ed:
        return parse_date_only(ed)
    day = pacific_day(getattr(att, "enrollment_date", None))
    return day.isoformat() if day else None


def registered_day(att: Any) -> date | None:
    """The day a record counts as registered: effective_date, else enrollment_date."""
    day = get_enrollment_date(att)
    return date.fromisoformat(day) if day else None


def cancelled_day(att: Any) -> date | None:
    """The day at camp a cancelled, withdrawn or dismissed record left: its enrollment_date (PostDate, a UTC time).
    None otherwise."""
    if (getattr(att, "status_id", 0) or 0) not in LEFT_STATUSES:
        return None
    return pacific_day(getattr(att, "enrollment_date", None))


def row_key(record: Any, row_of: dict[int, int]) -> tuple[int, int] | None:
    """``(person, row)`` for a record, None when it names no person or no session."""
    pid = int(getattr(record, "person_id", 0) or 0)
    session = get_session_from_expand(record)
    if not pid or not session:
        return None
    sid = int(session.cm_id)
    return pid, row_of.get(sid, sid)


def who_left(cancelled: Iterable[Any], enrolled: Iterable[Any], row_of: dict[int, int]) -> list[Any]:
    """The ``cancelled`` records of campers who left: a camper with an ``enrolled`` record on the same row only moved
    inside the session (owner, 2026-12-18 and 2026-12-28).

    Every "cancelled" figure of Registration > Cancellations, Overview, Today and Trends > Overview, and the lists behind
    them, counts these. ``row_of`` is ``lineage_row_map`` over the sessions the page counts; ``enrolled`` is who was
    enrolled on the day the page reads, in any session. A camper who moved in one session and left another keeps the
    second record, so they count, for that one.
    """
    held = {row_key(record, row_of) for record in enrolled} - {None}
    return [record for record in cancelled if row_key(record, row_of) not in held]


class _Stretch:
    """An attendee record standing for a person's whole stretch on a row: registered on ``effective_date``."""

    __slots__ = ("_record", "effective_date")

    def __init__(self, record: Any, effective_date: str) -> None:
        self._record = record
        self.effective_date = effective_date

    def __getattr__(self, name: str) -> Any:
        return getattr(self._record, name)


def people_once(
    attendees: list[Any], row_of: dict[int, int], left: Collection[int] = CANCELLATION_STATUSES
) -> list[Any]:
    """Attendee records rebuilt as one stretch per person per row (#3550).

    A row is one program (``lineage_row_map``: its parts, and AG cabins on their parent's row). Moving within it is no
    cancellation (owner ruling: "moving within TLI does not count as a cancel"), so a person's records on a row become
    ONE: registered on their earliest registration on any of its sessions, and cancelled on their last cancellation
    there only when they hold no enrolled record on it. Other statuses pass through; rebuilding ignores them.

    ``left``: the statuses that count as left. Trends > Cancellations passes ``LEFT_STATUSES``.
    """
    groups: dict[tuple[int, int], list[Any]] = defaultdict(list)
    rest: list[Any] = []
    for att in attendees:
        status = getattr(att, "status_id", 0) or 0
        key = row_key(att, row_of) if status in ENROLLMENT_STATUSES or status in left else None
        if key is None:
            rest.append(att)
        else:
            groups[key].append(att)

    def registered(record: Any) -> str:
        return get_enrollment_date(record) or "9999-99-99"

    kept: list[Any] = []
    for records in groups.values():
        enrolled = [r for r in records if (getattr(r, "status_id", 0) or 0) not in left]
        # Still enrolled: the earliest registered enrolled record; left: the last cancelled record
        record = min(enrolled, key=registered) if enrolled else max(records, key=lambda r: cancelled_day(r) or date.min)
        if len(records) == 1:
            kept.append(record)
            continue
        first = min(registered(r) for r in records)
        kept.append(record if first in ("9999-99-99", registered(record)) else _Stretch(record, first))
    return rest + kept
