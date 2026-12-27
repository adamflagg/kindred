"""Who counts as an applicant, and the day they applied. Day 1 and Velocity both read it, so they can't drift.

Owner, 2026-12-22: "applicants, period". Everyone who sent an application in counts, whatever happened next. The
day is the day the family signed up, not the day the office got to it: CampMinder's ``effective_date`` has no time,
and in some seasons a bulk approval overwrote it with a later day. Nor is it the day they started the form (owner,
2026-12-23): an application counts from when it was sent in. A form that never was, and was then cleared in CampMinder,
is nobody's: "if people are not actually applied, they aren't applicants" (owner, 2026-12-23).
"""

from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from api.services.camp_calendar import CAMP_TZ, pacific_day
from api.services.reconstruction import parse_date_only, registered_day

# Started and not sent in: the only status that is never an application.
_INCOMPLETE = 512
# Cleared in CampMinder. An application, unless the form was cleared without ever being sent in.
_NONE = 1

# A form answer belongs to an application dated up to this many days later. One saved further away (a month ahead,
# or corrected in the spring) says nothing about the day the family signed up.
_FORM_LOOKBACK = timedelta(days=4)
# The sync runs every hour, so what it first sees at 9:00 was signed up for before 9, and at midnight before midnight.
_SYNC_EVERY = timedelta(hours=1)


def is_applicant(record: Any, *, form_cleared: bool = False) -> bool:
    """Whether this form was ever sent in.

    ``form_cleared``: the sync saw it go from unfinished straight to none (``fetch_cleared_forms``). The sync is hourly,
    so one sent in and cleared between two runs looks the same; CampMinder's own date tells them apart.
    """
    if form_cleared and record.status_id == _NONE:
        return _dated_when_cleared(record)
    return bool(record.status_id != _INCOMPLETE)


def _dated_when_cleared(record: Any) -> bool:
    """Whether CampMinder moved this cleared form's date to the day it was cleared, as it does when a form is sent in.

    A form cleared the day it was started carries that day anyway, so there the date says nothing.
    """
    dated = parse_date_only(getattr(record, "effective_date", "") or "")
    started = _moment(getattr(record, "created", None))
    if not dated or started is None:
        return False
    day = date.fromisoformat(dated)
    return day == pacific_day(getattr(record, "enrollment_date", None)) and day > (started - _SYNC_EVERY).date()


def midnight(day: date) -> datetime:
    return datetime.combine(day, time(), CAMP_TZ)


def _moment(value: object) -> datetime | None:
    """A stored timestamp as a Pacific time; None when it is blank or not one. A bare time is UTC."""
    if isinstance(value, str) and value:
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    try:
        return (value if value.tzinfo else value.replace(tzinfo=UTC)).astimezone(CAMP_TZ)
    except OverflowError:  # .NET's empty date, 0001-01-01
        return None


def synced_live(records: Iterable[Any], opens: date) -> bool:
    """Whether the sync was already running when registration opened, so its first sight of a record is the clock.

    ``records`` is the whole season, before any narrowing: when syncing began is a fact about the season. A first
    import later than this sees everyone already in at once, so it can't say when they signed up.
    """
    first = min((seen for r in records if (seen := _moment(getattr(r, "created", None)))), default=None)
    return first is not None and first < midnight(opens)


def signed_up_at(record: Any, *, live: bool, form_times: Sequence[str], sent_in: str | None = None) -> datetime | None:
    """When the family sent this application in, or None when nothing on file has a time.

    A season synced live reads the hourly sync's first sight of the record, or of it sent in (``sent_in``, from
    ``fetch_sent_in_times``) when the sync first saw it unfinished. An older one reads the family's earliest
    registration-form answer near the application date.
    """
    if live:
        seen = _moment(sent_in) or _moment(getattr(record, "created", None))
        return seen - _SYNC_EVERY if seen else None
    dated = parse_date_only(getattr(record, "effective_date", "") or "")
    if not dated:
        return None
    applied = date.fromisoformat(dated)
    opens, closes = midnight(applied - _FORM_LOOKBACK), midnight(applied + timedelta(days=1))
    return min((m for raw in form_times if (m := _moment(raw)) is not None and opens <= m < closes), default=None)


def applied_on(
    record: Any,
    *,
    live: bool,
    form_times: Sequence[str],
    first_charge: str | None = None,
    sent_in: str | None = None,
) -> date | None:
    """The day this application was sent in: the time on file, else the date CampMinder has for it.

    CampMinder's date is not asked once the sync saw the application go in (``sent_in``): some rows keep the day the
    form was started. Never later than ``first_charge``, when the session's fee posted: a camper is charged once they
    have a spot. The 2020-21 bulk cancellations wrote their own day over the application date, months after the charge.
    """
    moments = (signed_up_at(record, live=live, form_times=form_times, sent_in=sent_in), _moment(first_charge))
    dated = None if live and _moment(sent_in) else registered_day(record)
    days = [dated, *(m.date() for m in moments if m is not None)]
    return min((day for day in days if day is not None), default=None)
