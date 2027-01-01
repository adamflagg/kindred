"""Ages, shared by the API's services: CampMinder's adult age, and the day a camper's age is read on."""

from collections.abc import Iterable
from datetime import date
from typing import Any

from api.utils.session_metrics import get_session_from_expand
from bunking.camp_time import pacific_day, pacific_today

# The age at or over which CampMinder's person is an adult (owner ruling 2026-09-22: raised from 18 to 21 -- teens
# 18-20 are still campers in summer and teen programs). The same cutoff lives in pocketbase/sync/persons.go
# (adultAgeCutoff) and frontend/src/utils/age.ts (ADULT_AGE, how an age is DISPLAYED; a test holds the two equal).
# Keep all three in sync if it ever moves (kindred#2777).
ADULT_AGE = 21


def is_past_season(year: int) -> bool:
    """Whether `year` is before the calendar year it is now on the West Coast: summer's line between a season that
    shows today's age and one that shows the age people were (`frontend/src/utils/displayAge.ts`)."""
    return year < pacific_today().year


def past_ages_as_of(attendees: Iterable[Any], year: int) -> dict[int, date]:
    """The day each camper's age is read on in a past season: their session's first day, as on the board.

    Empty for this season and a coming one, whose ages are today's (`is_past_season`, the weekends' line too; owner
    ruling 2027-01-01 for a coming one). `attendees` carry their expanded session; a camper's first row counts.
    """
    if not is_past_season(year):
        return {}
    first_days: dict[int, date] = {}
    for attendee in attendees:
        session = get_session_from_expand(attendee)
        # A session's start is midnight at camp stored as UTC: its first ten characters are its day.
        first_day = pacific_day(str(getattr(session, "start_date", "") or "").strip()[:10])
        if first_day is not None:
            first_days.setdefault(int(getattr(attendee, "person_id", 0) or 0), first_day)
    return first_days
