"""Shared validation helpers for API routers."""

from collections.abc import Iterable

from fastapi import HTTPException

from api.utils.session_metrics import DISPLAY_SESSION_TYPES, Picked, SessionLength


def read_picked(
    session_cm_id: Iterable[int] | None,
    duration: Iterable[SessionLength] | None,
    whole_types: str | None,
    *,
    picked_in: int | None = None,
    all_parts: bool = False,
) -> Picked:
    """What an Analytics address picks, as the one value every answer takes.

    Raises 422 for a session and a length together, and for ``whole_types`` with no session: a page that shows whole
    kinds alone says so with ``session_types``.
    """
    picked = Picked(
        session_cm_id,
        duration,
        picked_in,
        all_parts,
        kinds=parse_summer_session_types(whole_types, "whole_types") or (),
    )
    if picked.lengths and picked.sessions:
        raise HTTPException(status_code=422, detail="duration and session_cm_id are mutually exclusive")
    if picked.kinds and not picked.sessions:
        raise HTTPException(status_code=422, detail="whole_types needs session_cm_id")
    return picked


def parse_summer_session_types(raw: str | None, name: str = "session_types") -> list[str] | None:
    """Parse a comma-separated ``session_types`` (or ``name``) query value for a summer metrics endpoint.

    Blanks are dropped. Returns ``None`` when nothing was requested. Raises 422 naming
    the allowed set when any type is outside ``DISPLAY_SESSION_TYPES``: Family Camp,
    adult and B*Mitzvah/Hebrew never fold into summer metrics (#2435).
    """
    if not raw:
        return None
    types = [t for t in (part.strip() for part in raw.split(",")) if t]
    if not types:
        return None
    invalid = sorted({t for t in types if t not in DISPLAY_SESSION_TYPES})
    if invalid:
        raise HTTPException(
            status_code=422,
            detail=f"Unsupported {name} {invalid}; summer metrics accept only {list(DISPLAY_SESSION_TYPES)}",
        )
    return types
