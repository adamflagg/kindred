"""When a first name alone is not enough to be sure who was meant.

A family writes only "Quiana". One Quiana is in the session, so the name steps are sure of her, but she is three grades
up, or a girl where the camper is a boy. The two can't share a cabin, so somebody else may well have been meant: a
nickname, a last name read as a second child. She stays on the request as a suggestion and staff decide (owner,
2027-01-01).

This looks at what was written and at the two children, never at how the child was found, so it holds for every step that
can find one: the name steps, last year's cabin, friend links, the AI's pick, and the friend asking back. A last name or
an initial, and it has nothing to say.
"""

from bunking.solver.constants import MAX_UNIQUE_GRADES_PER_BUNK

from ..core.models import Person
from ..shared.name_utils import parse_name
from .boy_and_girl import are_boy_and_girl

GRADES_APART = "first_name_grades_apart"
BOY_AND_GIRL = "first_name_boy_and_girl"

# Where a stored request keeps the reason, for the sweep that brings a declined one back without reading the children
METADATA_KEY = "first_name_not_enough"

# What another answer about the same child wrote, when it says more than a first name and matching was sure of it
FULLER_NAME_KEY = "fuller_name"


def is_first_name_alone(written: str | None) -> bool:
    name = parse_name(written or "")
    return bool(name.first) and not name.is_complete


def why_first_name_is_not_enough(written: str | None, requester: Person | None, friend: Person | None) -> str | None:
    """The disposition reason the request waits with, or None when the name is enough.

    A missing grade or gender stops nothing. Grade 0 is missing: it is stored for "no grade" as well as for kindergarten.
    """
    if not is_first_name_alone(written) or requester is None or friend is None:
        return None
    if are_boy_and_girl(requester.gender, friend.gender):
        return BOY_AND_GIRL
    if requester.grade and friend.grade and abs(requester.grade - friend.grade) > MAX_UNIQUE_GRADES_PER_BUNK - 1:
        return GRADES_APART
    return None
