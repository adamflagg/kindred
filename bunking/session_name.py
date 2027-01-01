"""The name Kindred prints for a session, from what its record holds. Pure.

The same choice as `sessionName` in `frontend/src/utils/sessionName.ts`, in every season: the name staff gave it
(`bunking/session_names.py`), else CampMinder's. No name is made up for one that has none.
"""

from __future__ import annotations

from typing import Literal

Form = Literal["short", "tiny"]


def shown_name(name: str, form: Form, *, short_name: str, tiny_name: str) -> str:
    """The short name, else CampMinder's; the tiny name, else the short one."""
    return (tiny_name if form == "tiny" else "") or short_name or name
