"""The scenario score reads only the session's campers' person rows (kindred#3198).

`GET /api/scenarios/score` paged EVERY person of the year (2,688 rows, 27
pages on the #3198 bench) to score one session. The objective evaluator only
looks at people who have an assignment, so the score reads those alone.

The bunks are NOT narrowed: `_calculate_age_grade_flow` spreads the campers over
every bunk it is given, so the year's bunk list is part of the score today.
"""

import re
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.bunking_reads import fetch_score_persons
from bunking.config import ConfigLoader
from bunking.solver.objective_evaluator import evaluate_objective

YEAR = 2026


class FakePB:
    def __init__(self, persons: list[SimpleNamespace]) -> None:
        self.by_cm = {p.cm_id: p for p in persons}
        self.calls: list[tuple[str, dict[str, Any], int | None]] = []

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int | None = None, query_params: dict[str, Any] | None = None) -> list[Any]:
            params = dict(query_params or {})
            self.calls.append((name, params, batch))
            assert name == "persons"
            return [
                self.by_cm[int(cm)] for cm in re.findall(r"cm_id = (\d+)", params["filter"]) if int(cm) in self.by_cm
            ]

        return SimpleNamespace(get_full_list=get_full_list)


class _StubConfig:
    """Config without PocketBase: every key answers its default, as on a fresh install."""

    def get_int(self, key: str, default: int = 0) -> int:
        return default

    def get_float(self, key: str, default: float = 0.0) -> float:
        return default

    def get_str(self, key: str, default: str = "") -> str:
        return default

    def get_bool(self, key: str, default: bool = False) -> bool:
        return default

    def get(self, key: str) -> Any:
        return None


def _person(cm_id: int, grade: int | None = 5, gender: str = "F", age: float = 10.5) -> SimpleNamespace:
    return SimpleNamespace(id=f"p{cm_id:014d}", cm_id=cm_id, grade=grade, gender=gender, age=age)


@pytest.mark.asyncio
async def test_reads_the_assigned_campers_of_the_year_not_every_person() -> None:
    pb = FakePB([_person(1000001), _person(1000002), _person(1000003)])

    rows = await fetch_score_persons(pb, YEAR, [1000001, 1000003])

    assert sorted(r.cm_id for r in rows) == [1000001, 1000003]
    for _, params, _ in pb.calls:
        assert params["filter"] != f"year = {YEAR}"
        assert f"year = {YEAR}" in params["filter"]


@pytest.mark.asyncio
async def test_no_assignments_reads_nothing() -> None:
    pb = FakePB([_person(1000001)])

    assert await fetch_score_persons(pb, YEAR, []) == []
    assert pb.calls == []


@pytest.mark.asyncio
async def test_a_large_session_is_read_in_chunks_under_the_filter_limit() -> None:
    people = [_person(2000000 + n) for n in range(350)]
    pb = FakePB(people)

    rows = await fetch_score_persons(pb, YEAR, [p.cm_id for p in people])

    assert len(rows) == 350
    assert len(pb.calls) >= 2
    for _, params, batch in pb.calls:
        assert len(params["filter"]) <= 3500  # PocketBase's MaxFilterLength
        assert batch is not None
        assert batch >= 100


def test_people_without_an_assignment_do_not_move_the_score() -> None:
    # The invariant the narrowed read rests on. If the evaluator ever starts
    # reading people outside `assignments`, this fails before a score drifts.
    assigned = {1000001: 501, 1000002: 501, 1000003: 502, 1000004: 503}
    persons_assigned = [
        {"cm_id": 1000001, "grade": 4, "gender": "F", "age": 9.5, "session_cm_id": 77},
        {"cm_id": 1000002, "grade": 5, "gender": "F", "age": 10.5, "session_cm_id": 77},
        {"cm_id": 1000003, "grade": 6, "gender": "F", "age": 11.5, "session_cm_id": 77},
        {"cm_id": 1000004, "grade": 6, "gender": "M", "age": 11.2, "session_cm_id": 77},
    ]
    unassigned = [
        {"cm_id": 1000100 + n, "grade": g, "gender": s, "age": 8.0 + (g or 0), "session_cm_id": 77}
        for n, (g, s) in enumerate([(3, "F"), (7, "F"), (5, "M"), (4, "M"), (None, "F")])
    ]
    bunks = [
        {"cm_id": 501, "name": "G-1", "gender": "F", "capacity": 12, "session_cm_id": 77},
        {"cm_id": 502, "name": "G-2", "gender": "F", "capacity": 12, "session_cm_id": 77},
        {"cm_id": 503, "name": "B-1", "gender": "M", "capacity": 12, "session_cm_id": 77},
        {"cm_id": 504, "name": "B-2", "gender": "M", "capacity": 12, "session_cm_id": 77},
    ]
    requests = [
        {"requester_id": 1000001, "requestee_id": 1000002, "request_type": "bunk_with", "is_first_requested": True},
        {"requester_id": 1000003, "requestee_id": 1000100, "request_type": "bunk_with", "is_first_requested": False},
    ]

    stub = _StubConfig()
    with ConfigLoader.use(stub):  # type: ignore[arg-type]
        narrowed = evaluate_objective(assigned, requests, persons_assigned, bunks, config=stub)  # type: ignore[arg-type]
        year_wide = evaluate_objective(
            assigned,
            requests,
            [*unassigned[:2], *persons_assigned, *unassigned[2:]],
            bunks,
            config=stub,  # type: ignore[arg-type]
        )

    assert narrowed == year_wide
