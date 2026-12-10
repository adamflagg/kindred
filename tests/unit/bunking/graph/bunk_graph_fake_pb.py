"""A PocketBase fake for ``SocialGraphBuilder.build_bunk_graph`` tests.

It honours the predicates the bunk graph's reads send (``cm_id``, ``year``,
``person = "<id>"``, ``session.session_type`` and ``sort: "id"``) the way the
database does, and counts every call, so a test can assert how many reads a
build makes.
"""

import re
from collections import Counter
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

BUNK_CM_ID, SESSION_CM_ID, YEAR = 555, 999, 2026
LAST_YEAR = YEAR - 1


def person_row(cm_id: int, year: int, first_name: str = "Emma") -> SimpleNamespace:
    return SimpleNamespace(
        id=f"p{year}x{cm_id:08d}",
        cm_id=cm_id,
        year=year,
        first_name=first_name,
        last_name="Example",
        grade=7,
        gender="F",
        age=12,
        family_id=None,
    )


def history_row(
    person_cm_id: int,
    session_type: str,
    session_name: str,
    bunk_name: str,
    record_id: str,
    year: int = LAST_YEAR,
) -> SimpleNamespace:
    """A bunk_assignments row; ``person`` is the year's person record id, as in PocketBase."""
    return SimpleNamespace(
        id=record_id,
        person=person_row(person_cm_id, year).id,
        year=year,
        expand={
            "session": SimpleNamespace(session_type=session_type, name=session_name),
            "bunk": SimpleNamespace(name=bunk_name),
        },
    )


class FakePb(MagicMock):
    """``pb.calls`` counts ``(collection, method)`` pairs."""


def make_pb(
    member_cm_ids: list[int],
    history: list[SimpleNamespace],
    persons: list[SimpleNamespace] | None = None,
) -> Any:
    """Members of the bunk, plus the persons and last-year rows the graph reads.

    ``persons`` defaults to a current-year and a prior-year row for each member.
    """
    if persons is None:
        persons = [person_row(cm_id, year) for cm_id in member_cm_ids for year in (YEAR, LAST_YEAR)]
    calls: Counter[tuple[str, str]] = Counter()

    def members_list(*_a: Any, **_kw: Any) -> list[SimpleNamespace]:
        return [SimpleNamespace(expand=SimpleNamespace(person=SimpleNamespace(cm_id=c))) for c in member_cm_ids]

    def persons_list(*_a: Any, **kw: Any) -> list[SimpleNamespace]:
        filt = kw["query_params"]["filter"]
        cm_ids = {int(m) for m in re.findall(r"cm_id = (\d+)", filt)}
        year = re.search(r"(?<!\.)\byear = (\d+)", filt)
        return [p for p in persons if (not cm_ids or p.cm_id in cm_ids) and (not year or p.year == int(year.group(1)))]

    def assignments_list(*_a: Any, **kw: Any) -> list[SimpleNamespace]:
        params = kw["query_params"]
        filt = params["filter"]
        if "bunk.cm_id" in filt:
            return members_list()
        person_ids = set(re.findall(r'person = "([^"]+)"', filt))
        year = int(re.search(r"(?<!\.)\byear = (\d+)", filt).group(1))  # type: ignore[union-attr]
        rows = [r for r in history if r.person in person_ids and r.year == year]
        rows = [r for r in rows if f'session.session_type = "{r.expand["session"].session_type}"' in filt]
        if params.get("sort") == "id":
            rows.sort(key=lambda r: r.id)
        return rows

    def collection(name: str) -> MagicMock:
        col = MagicMock()

        def counted(method: str, fn: Any) -> Any:
            def inner(*a: Any, **kw: Any) -> Any:
                calls[(name, method)] += 1
                return fn(*a, **kw)

            return inner

        if name == "bunk_assignments":
            col.get_full_list.side_effect = counted("get_full_list", assignments_list)
        elif name == "persons":
            col.get_full_list.side_effect = counted("get_full_list", persons_list)
        elif name == "attendees":
            col.get_full_list.side_effect = lambda *a, **k: [SimpleNamespace(person_id=c) for c in member_cm_ids]
        else:
            col.get_full_list.return_value = []
        col.get_first_list_item.side_effect = counted(
            "get_first_list_item", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("per-camper lookup"))
        )
        return col

    pb = MagicMock()
    pb.collection.side_effect = collection
    pb.calls = calls
    return pb
