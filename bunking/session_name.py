"""A session's TINY name, "S2" or "AG 2", for the one place the server prints one: a solver run's label (#2790).

The names are the page's own (`sessionName` in `frontend/src/utils/sessionName.ts`), which holds every program and every
form. This mirrors only the sessions the solver places campers in cabins for: main, embedded and all-gender. Both run
`tests/fixtures/session_name_cases.json`, so a change to one without the other fails a test. Pure.
"""

from __future__ import annotations

import re


def tiny_session_name(name: str, session_type: str) -> str:
    """The tiny name by the session's type; a program with no rule here prints in full, never an invented short word."""
    if session_type not in ("main", "embedded", "ag"):
        return name
    if "taste" in name.lower():
        # One or two digits, so a year on the end is not read as a cohort
        cohort = re.search(r"\s(\d{1,2})\s*$", name)
        return f"Taste {cohort[1]}" if cohort else "Taste"
    if session_type == "ag":
        cabin = re.search(r"session\s*(\w+)", name, re.IGNORECASE)
        return f"AG {cabin[1]}" if cabin else "AG"
    if session := re.search(r"session\s*(\d+[a-z]?)", name, re.IGNORECASE):
        return f"S{session[1]}"
    number = re.search(r"\d+[a-z]?", name)
    return number[0] if number else name.split(" ")[0]
