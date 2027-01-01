"""A summer camper's age, as Check Bunking (api/routers/validation.py) and Optimize (`DirectPerson.age`) both read it.

One sum, so the two cannot disagree about a cabin. The camper card does the same in the browser
(frontend/src/utils/displayAge.ts); tests/fixtures/camper_age_cases.json holds all three to the same rows. Which day an
age is read on is `past_ages_as_of` in api/utils/age.py.
"""

from __future__ import annotations

from datetime import date, datetime

from bunking.camp_time import pacific_today
from bunking.logging_config import get_logger

logger = get_logger(__name__)


def calculate_age(birthdate_str: str, as_of: date | None = None) -> float | None:
    """Calculate age in CampMinder format (years.months), today or on `as_of`; None with no readable birthdate.

    None is never 0, which the age checks would read as a baby: they leave that camper out. A birthdate after that day
    is wrong, not missing: it counts as 0, as on the board (`shownAge`), so the age checks still flag the cabin.
    """
    if not birthdate_str:
        return None
    try:
        birthdate = datetime.fromisoformat(birthdate_str).date()
    except ValueError as e:
        # Neither the value nor str(e) (which repeats it) goes to the log: a birthdate is PII.
        logger.error("Error calculating age from birthdate (%s); using no age", type(e).__name__)
        return None

    day = as_of or pacific_today()
    if birthdate > day:
        return 0.0
    # The last month counts only once it has finished.
    months = (day.year - birthdate.year) * 12 + day.month - birthdate.month - (day.day < birthdate.day)
    # CampMinder format: 12.02 for 12 years, 2 months
    return months // 12 + (months % 12) / 100
