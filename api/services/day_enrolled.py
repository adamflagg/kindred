"""The day each camper was ENROLLED, for a page that counts who was enrolled on a past day (Forecast; owner, 2026-12-22).

``effective_date`` is the day the family applied, and the office approves an application a day or more later, so a past
day counted by it runs ahead of what the office, and the finance team's sheet, had enrolled. CampMinder keeps one status
date (``enrollment_date``), which a cancellation overwrites. The camp fee fills the gap: it posts the day a camper is
given a spot, from the waitlist too. Its category differs by program, so any first charge for the session is the fee.

``by_day_enrolled`` rewrites the two dates the rebuild reads (``reconstruction.py``), so ``people_once`` and
``attendees_at_cutoff`` count by it with no rule of their own.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import UTC, datetime
from typing import Any

from api.services.camp_calendar import CAMP_TZ
from api.services.reconstruction import CANCELLATION_STATUSES, ENROLLMENT_STATUSES, get_enrollment_date
from api.utils.session_metrics import get_session_from_expand


class _DayEnrolled:
    """An attendee record whose ``effective_date`` is the day enrolled, and whose ``enrollment_date`` is on camp's
    calendar."""

    __slots__ = ("_record", "effective_date", "enrollment_date")

    def __init__(self, record: Any, effective_date: str, enrollment_date: str) -> None:
        self._record = record
        self.effective_date = effective_date
        self.enrollment_date = enrollment_date

    def __getattr__(self, name: str) -> Any:
        return getattr(self._record, name)


def _camp_date(stamp: str | None) -> str:
    """The Pacific calendar day of a UTC timestamp ("" for none); a plain date is already a day."""
    if not stamp or len(stamp) == 10:
        return stamp or ""
    moment = datetime.fromisoformat(stamp)
    return (moment if moment.tzinfo else moment.replace(tzinfo=UTC)).astimezone(CAMP_TZ).date().isoformat()


def by_day_enrolled(records: Iterable[Any], first_charges: Mapping[tuple[int, int], str]) -> list[Any]:
    """``records`` dated by the day each was enrolled. ``first_charges``: (person, session) CampMinder ids → the first
    charge's time.

    - Enrolled: the status date, or the first charge if that is earlier.
    - Cancelled or withdrawn: the first charge, else the day they applied. They leave on the status date.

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
        charged = _camp_date(first_charges.get(key))
        status_day = _camp_date(getattr(record, "enrollment_date", None))
        known = [charged] if status in CANCELLATION_STATUSES else [charged, status_day]
        enrolled = min((day for day in known if day), default=None) or get_enrollment_date(record) or ""
        out.append(_DayEnrolled(record, enrolled, status_day))
    return out
