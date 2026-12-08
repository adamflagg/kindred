"""Retired records: a person, household or session CampMinder stopped returning.

The N/N-1 nightly keeps such a row and stamps its `retired_at` (a PocketBase date; '' while live), and clears it if
CampMinder returns the record again (docs/architecture/sync-layer.md, "Rows CampMinder stops returning").

Owner ruling OD-08 = (a), "the mix" (2026-12-08):

- HIDDEN where staff choose something: pickers, dropdowns, search. Search says nothing about a hidden match.
- MARKED where staff read what happened: detail pages, history, past-season lists ("No longer in CampMinder since
  <date>"), from the `retired_at` the API passes through as stored.
- A lookup of one record by id stays unfiltered, so history still resolves. The one exception is bunk-request
  matching's `PersonRepository.find_by_cm_id` / `bulk_find_by_cm_ids`: they resolve a requester or a named target to
  match, a choice, so they never return a retired person.
"""

from __future__ import annotations

from typing import Any, Final

# The PocketBase filter clause for live rows only.
LIVE_FILTER: Final = "retired_at = ''"


def retired_at(row: Any) -> str:
    """The row's `retired_at` as stored, '' when it is live (or the read did not carry the column)."""
    value = getattr(row, "retired_at", "") if row is not None else ""
    return value.strip() if isinstance(value, str) else ""


def is_retired(row: Any) -> bool:
    return retired_at(row) != ""


def live_filter(filter_str: str) -> str:
    """`filter_str` narrowed to live rows."""
    return f"({filter_str}) && {LIVE_FILTER}"
