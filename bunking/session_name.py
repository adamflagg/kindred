"""The name Kindred prints for a session, from what its record holds. Pure.

The same choice as `sessionName` in `frontend/src/utils/sessionName.ts`: the name staff gave it for its season
(`bunking/session_names.py`), and up to `LAST_RULE_SEASON` the old rule for one that has none. Both run
`tests/fixtures/session_name_fill.json`.
"""

from __future__ import annotations

from bunking.session_name_rule import LAST_RULE_SEASON, Form, rule_name


def shown_name(year: int, name: str, session_type: str, form: Form, *, short_name: str, tiny_name: str) -> str:
    """The short name, else CampMinder's; the tiny name, else the short one."""
    own = short_name if form == "short" else tiny_name or short_name
    if year > LAST_RULE_SEASON:
        return own or name
    # The one-time fill leaves out a tiny name two sessions share ("AG 2"). A short name that is still the rule's says
    # nobody typed one here, so the rule's tiny name goes on too.
    if form == "tiny" and not tiny_name and short_name == rule_name(name, session_type, "short"):
        own = ""
    return own or rule_name(name, session_type, form)
