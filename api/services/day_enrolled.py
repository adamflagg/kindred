"""Who was ENROLLED on a past day: every Analytics page that counts enrolled campers reads it here (owner, 2026-12-22).

Forecast, Today, Overview, Geographic, Retention, Trends > Overview, Velocity's Enrolled view, and the "still attending"
half of Cancellations. docs/architecture/analytics-counting-rules.md has the rule.

``effective_date`` is the day the family applied, and the office approves an application a day or more later, so a past
day counted by it runs ahead of what the office, and the finance team's sheet, had enrolled. CampMinder keeps one status
date (``enrollment_date``), which a cancellation overwrites. The camp fee fills the gap: it posts the day a camper is
given a spot, from the waitlist too. Its category differs by program, so any first charge for the session is the fee.

``by_day_enrolled`` rewrites the two dates everything downstream reads (``reconstruction.py``), so ``people_once`` and
``enrolled_on`` count by it with no rule of their own. Convert BEFORE either: both read the dates.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Mapping
from datetime import date
from typing import TYPE_CHECKING, Any

from api.services.camp_calendar import pacific_day
from api.services.reconstruction import (
    ENROLLMENT_STATUSES,
    LEFT_STATUSES,
    cancelled_day,
    get_enrollment_date,
    registered_day,
)
from api.utils.session_metrics import get_session_from_expand

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository


class _DayEnrolled:
    """An attendee record whose ``effective_date`` is the day enrolled, and whose ``enrollment_date`` is on camp's
    calendar."""

    __slots__ = ("_record", "effective_date", "enrollment_date")
    dated_by_enrollment = True  # what ``enrolled_on`` asks for

    def __init__(self, record: Any, effective_date: str, enrollment_date: str) -> None:
        self._record = record
        self.effective_date = effective_date
        self.enrollment_date = enrollment_date

    def __getattr__(self, name: str) -> Any:
        return getattr(self._record, name)


class _HadASpot:
    """A record as a list of a past day shows it: enrolled, whatever became of it since, with the day the camper got the
    spot as its status moment (midday UTC, so a browser reads that same day in California). ``effective_date`` is again
    the day the family applied."""

    __slots__ = ("_record", "enrollment_date")
    status = "enrolled"
    status_id = 2

    def __init__(self, dated: _DayEnrolled) -> None:
        self._record = dated._record
        self.enrollment_date = f"{dated.effective_date} 12:00:00.000Z"

    def __getattr__(self, name: str) -> Any:
        return getattr(self._record, name)


def by_day_enrolled(records: Iterable[Any], first_charges: Mapping[tuple[int, int], str]) -> list[Any]:
    """``records`` dated by the day each was enrolled. ``first_charges``: (person, session) CampMinder ids → the first
    charge's time.

    - Enrolled: the status date, or the first charge if that is earlier.
    - Cancelled, withdrawn or dismissed: the first charge, else the day they applied. They leave on the status date.

    Any other status was never enrolled and passes through.
    """
    out: list[Any] = []
    for record in records:
        status = getattr(record, "status_id", 0) or 0
        if status not in ENROLLMENT_STATUSES:
            out.append(record)
            continue
        session = get_session_from_expand(record)
        key = (int(getattr(record, "person_id", 0) or 0), int(getattr(session, "cm_id", 0) or 0))
        charged = pacific_day(first_charges.get(key))
        status_day = pacific_day(getattr(record, "enrollment_date", None))
        known = [charged] if status in LEFT_STATUSES else [charged, status_day]
        enrolled = min((day for day in known if day), default=None)
        out.append(
            _DayEnrolled(
                record,
                enrolled.isoformat() if enrolled else get_enrollment_date(record) or "",
                status_day.isoformat() if status_day else "",
            )
        )
    return out


async def fetch_by_day_enrolled(repo: MetricsRepository, year: int, *, expand_person: bool = False) -> list[Any]:
    """``year``'s records dated by the day each was enrolled.

    A failed read of the charges raises like a failed read of the records: without them a camper who left would
    silently count from the day they applied.
    """
    records, first_charges = await asyncio.gather(
        repo.fetch_attendees_with_dates(year, expand_person=expand_person),
        repo.fetch_first_charges(year),
    )
    return by_day_enrolled(records, first_charges)


def enrolled_on(records: Iterable[Any], cutoff: date, since: date | None = None) -> tuple[list[Any], list[Any]]:
    """The records as they stood at the end of ``cutoff``: (enrolled, left).

    Enrolled on a day = given a spot by it and not gone by it. ``left`` holds the cancelled, withdrawn and dismissed
    records that had gone; one with no day to leave on held no spot and is in neither. ``since`` is Forecast's Week 0:
    only campers enrolled from that day on count as enrolled.

    ``records`` come from ``by_day_enrolled`` (``people_once`` of them is fine). Any other counted record raises
    TypeError: it would count a camper who got a spot in the end from the day they applied, which no page may do.
    """
    enrolled: list[Any] = []
    left: list[Any] = []
    for record in records:
        status = getattr(record, "status_id", 0) or 0
        if status not in ENROLLMENT_STATUSES:
            continue
        if getattr(record, "dated_by_enrollment", False) is not True:
            raise TypeError("enrolled_on counts records dated by by_day_enrolled only")
        gone, came = cancelled_day(record), registered_day(record)
        if gone is None and status in LEFT_STATUSES:
            continue
        if gone is not None and gone <= cutoff:
            left.append(record)
        elif came is not None and came <= cutoff and (since is None or since <= came):
            enrolled.append(record)
    return enrolled, left


async def fetch_enrolled_on(repo: MetricsRepository, year: int, cutoff: date) -> list[Any]:
    """``year``'s campers with a spot at the end of ``cutoff``, as a list shows them: the records behind a same-point
    count, so a number and its list hold the same campers."""
    enrolled, _ = enrolled_on(await fetch_by_day_enrolled(repo, year), cutoff)
    return [_HadASpot(record) for record in enrolled]
