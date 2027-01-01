"""A boy and a girl do not share a cabin, so a wish for it that matching is sure of is declined (owner, 2027-01-01).

By the gender CampMinder holds (`persons.gender`), the field the cabins follow (`bunking/solver/constraints/gender.py`),
and never by what a family says about identity. Missing or "Other" does not say the two are a boy and a girl, so it
stops nothing. All-gender sessions are for the caller to leave out.
"""

REASON = "boy_and_girl"


def are_boy_and_girl(one: str | None, other: str | None) -> bool:
    return {one, other} == {"M", "F"}
