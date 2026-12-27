"""West Coast time: the calendar day staff at camp would call it.

Every date or time staff see, and every "which day did this happen" decision behind a
staff-facing number or list, is America/Los_Angeles (owner, 2026-12-22). This is the one Python
helper for it.

Only a moment is converted. A plain day (``attendees.effective_date``, a birthdate) is stored as
midnight UTC and is already right: read its first ten characters, never this module.
docs/architecture/campminder-date-fields.md says which field is which.

Not the Analytics camp day, which rolls over at 9am Pacific on purpose:
``api.services.camp_calendar.get_camp_date``.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

CAMP_TZ = ZoneInfo("America/Los_Angeles")


def pacific_day(moment: datetime | str | None) -> date | None:
    """The West Coast calendar day of a stored moment (naive is UTC); None when blank or unreadable.

    A string with no time ("2026-07-10") is already a day and comes back as that day.
    """
    if not isinstance(moment, datetime):
        text = str(moment or "").strip()
        try:
            if len(text) == 10:
                return date.fromisoformat(text)
            moment = datetime.fromisoformat(text)
        except ValueError:
            return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(CAMP_TZ).date()


def pacific_clock(moment: datetime) -> str:
    """An aware moment's West Coast clock, "4:05 PM", as every page writes one (kit/dates.ts formatCampTime)."""
    return f"{moment.astimezone(CAMP_TZ):%-I:%M %p}"


def _utcnow() -> datetime:
    """The clock; a seam for tests."""
    return datetime.now(tz=UTC)


def pacific_today() -> date:
    """Today's date on the West Coast."""
    return _utcnow().astimezone(CAMP_TZ).date()
