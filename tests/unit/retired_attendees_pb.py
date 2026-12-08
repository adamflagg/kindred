"""A PocketBase double for owner ruling NG-02 = D: the Saturday all-seasons pass RETIRES a closed season's attendee row
CampMinder stopped returning (stamps `retired_at`, OD-08's mark) instead of deleting it, and every enrollment count
skips a retired row -- so a retired row must behave exactly as the deleted one did before.

The double answers an `attendees` read the way PocketBase does with retired rows kept: the live row AND the retired row,
unless the read's filter narrows to live rows (`retired_at = ''` as a top-level conjunct, so no `||` can bypass it).
Every attendee filter is recorded, so a test can say which reads narrowed. Every other collection answers from
`others`, empty by default.

Fictional only: Emma Johnson (1000001) is enrolled and live; Liam Garcia (1000002) was enrolled in the same closed
season and CampMinder stopped returning him, so his row is retired. Their households are 1000011 and 1000022.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from types import SimpleNamespace
from typing import Any

LIVE_CLAUSE = "retired_at = ''"
RETIRED_ON = "2026-11-07 12:00:00.000Z"
YEAR = 2024  # a closed season: only N-2 and older can hold a retired row

LIVE_PERSON, RETIRED_PERSON = 1000001, 1000002
LIVE_HOUSEHOLD, RETIRED_HOUSEHOLD = 1000011, 1000022
SESSION_CM_ID = 1000101


def narrows_to_live(filter_str: str) -> bool:
    """Whether `filter_str` keeps only live rows: `retired_at = ''` at the top level with no top-level `||` (in
    PocketBase `a || b && c` is `a || (b && c)`, so a clause beside a bare `||` would not apply to every row)."""
    marked = filter_str.replace(LIVE_CLAUSE, "\x00")
    depth, quote, top_clause, top_or = 0, "", False, False
    i = 0
    while i < len(marked):
        ch = marked[i]
        if quote:
            if ch == quote:
                quote = ""
        elif ch in "'\"":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif depth == 0 and ch == "\x00":
            top_clause = True
        elif depth == 0 and marked.startswith("||", i):
            top_or = True
        i += 1
    return top_clause and not top_or


def _session(year: int = YEAR, session_type: str = "main") -> SimpleNamespace:
    return SimpleNamespace(
        id="ses_closed",
        cm_id=SESSION_CM_ID,
        name="Session 2",
        session_type=session_type,
        parent_id=None,
        year=year,
        start_date=f"{year}-06-20 00:00:00.000Z",
        end_date=f"{year}-07-10 00:00:00.000Z",
        retired_at="",
    )


def _person(cm_id: int, first: str, last: str, household: int, year: int) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"per_{cm_id}",
        cm_id=cm_id,
        first_name=first,
        last_name=last,
        preferred_name="",
        gender="F" if cm_id == LIVE_PERSON else "M",
        grade=5,
        age=10.5,
        birthdate="2014-03-01",
        school="Riverside Elementary",
        household_id=household,
        household=f"hh_{household}",
        year=year,
        retired_at="",
        parent_names=[],
    )


def attendee(
    cm_id: int,
    first: str,
    last: str,
    household: int,
    *,
    retired_at: str = "",
    year: int = YEAR,
    session_type: str = "main",
) -> SimpleNamespace:
    person = _person(cm_id, first, last, household, year)
    session = _session(year, session_type)
    return SimpleNamespace(
        id=f"att_{cm_id}",
        person_id=cm_id,
        person=person.id,
        session=session.id,
        year=year,
        status="enrolled",
        status_id=2,
        enrollment_date=f"{year}-01-15 00:00:00.000Z",
        effective_date=f"{year}-01-15 00:00:00.000Z",
        created=f"{year}-01-15 00:00:00.000Z",
        updated=RETIRED_ON if retired_at else f"{year}-01-15 00:00:00.000Z",
        retired_at=retired_at,
        expand={"person": person, "session": session},
    )


def enrollment_pair(*, year: int = YEAR, session_type: str = "main") -> list[SimpleNamespace]:
    """Emma's live row and Liam's retired one, both enrolled in the same session."""
    return [
        attendee(LIVE_PERSON, "Emma", "Johnson", LIVE_HOUSEHOLD, year=year, session_type=session_type),
        attendee(
            RETIRED_PERSON,
            "Liam",
            "Garcia",
            RETIRED_HOUSEHOLD,
            retired_at=RETIRED_ON,
            year=year,
            session_type=session_type,
        ),
    ]


class _Collection:
    def __init__(self, pb: RetiredAttendeesPB, name: str) -> None:
        self._pb = pb
        self._name = name

    def _rows(self, kwargs: Mapping[str, Any]) -> list[Any]:
        params = kwargs.get("query_params") or {}
        if self._name != "attendees":
            return list(self._pb.others.get(self._name, []))
        filter_str = str(params.get("filter", ""))
        self._pb.attendee_filters.append(filter_str)
        if narrows_to_live(filter_str):
            return [row for row in self._pb.attendees if not row.retired_at]
        return list(self._pb.attendees)

    def get_full_list(self, *args: Any, **kwargs: Any) -> list[Any]:
        return self._rows(kwargs)

    def get_list(self, *args: Any, **kwargs: Any) -> SimpleNamespace:
        rows = self._rows(kwargs)
        return SimpleNamespace(items=rows, total_items=len(rows), total_pages=1, page=1, per_page=len(rows) or 1)

    def get_one(self, record_id: str, *args: Any, **kwargs: Any) -> Any:
        for row in self._pb.others.get(self._name, []):
            if getattr(row, "id", None) == record_id:
                return row
        raise LookupError(record_id)


class RetiredAttendeesPB:
    """`pb.collection(name)` for the readers under test."""

    def __init__(
        self,
        attendees: Iterable[Any] | None = None,
        others: Mapping[str, list[Any]] | None = None,
    ) -> None:
        self.attendees = list(attendees if attendees is not None else enrollment_pair())
        self.others: dict[str, list[Any]] = dict(others or {})
        self.attendee_filters: list[str] = []

    def collection(self, name: str) -> _Collection:
        return _Collection(self, name)

    def assert_every_attendee_read_is_live(self) -> None:
        assert self.attendee_filters, "the reader never read attendees"
        bypassing = [f for f in self.attendee_filters if not narrows_to_live(f)]
        assert not bypassing, f"these attendee reads still return retired rows: {bypassing}"
