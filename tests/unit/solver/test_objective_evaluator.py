"""What ``evaluate_objective`` scores: requests, slots, multipliers, penalties.

``tests/unit/bunking/solver/test_score_matches_the_solver.py`` compares whole
sessions with the solver itself. The mutual-request boost and the slot an
unsatisfied first pick keeps are pinned in ``test_mutual_request_boost.py``
beside it; the under-occupancy charge point by point in
``test_occupancy_formula.py``.
"""

from collections.abc import Iterator
from typing import Any, ClassVar

import pytest

from bunking.config import ConfigLoader
from bunking.solver.objective_evaluator import ObjectiveBreakdown, ObjectiveEvaluator, evaluate_objective
from bunking.sync.bunk_request_processor.shared.constants import SourceField


class _StubConfig:
    """The keys the evaluator reads, with the first-pick boost pinned on."""

    _values: ClassVar[dict[str, int | float]] = {
        "objective.enable_first_boost": 1,
        "objective.source_multipliers.share_bunk_with": 1.75,
        "objective.source_multipliers.do_not_share_with": 1.5,
        "objective.source_multipliers.bunking_notes": 1.0,
        "objective.source_multipliers.internal_notes": 1.0,
        "objective.source_multipliers.socialize_preference": 0.6,
        "constraint.cabin_minimum_occupancy.penalty": 50,
    }

    def get_int(self, key: str, default: int | None = None) -> int:
        return int(self._values.get(key, default or 0))

    def get_float(self, key: str, default: float | None = None) -> float:
        return float(self._values.get(key, default or 0.0))


@pytest.fixture(autouse=True)
def _install_stub_config() -> Iterator[None]:
    with ConfigLoader.use(_StubConfig()):  # type: ignore[arg-type]
        yield


def _request(
    requestee: int,
    request_type: str = "bunk_with",
    source_field: str | None = SourceField.BUNK_REQUEST_FORM,
    *,
    requester: int = 1,
    first: bool = False,
) -> dict[str, Any]:
    return {
        "id": f"r{requester}_{requestee}",
        "requester_id": requester,
        "requestee_id": requestee,
        "request_type": request_type,
        "source_field": source_field,
        "is_first_requested": first,
    }


def _score(assignments: dict[int, int], requests: list[dict[str, Any]]) -> ObjectiveBreakdown:
    """Score with no session on the bunks, so the age/grade flow adds nothing."""
    persons = [{"cm_id": cm_id, "grade": 5, "gender": "M"} for cm_id in assignments]
    bunks = [{"cm_id": cm_id, "name": f"B-{cm_id}", "gender": "M"} for cm_id in set(assignments.values())]
    return evaluate_objective(assignments, requests, persons, bunks)


def test_nothing_to_score_is_zero() -> None:
    result = evaluate_objective({}, [], [], [])

    assert result.total_score == 0
    assert result.total_requests == 0
    assert result.satisfied_requests == 0
    assert result.satisfaction_rate == 0.0
    assert result.penalties == {}


@pytest.mark.parametrize(
    ("request_type", "source_field", "assignments", "satisfied", "score"),
    [
        # base 40 x source multiplier x slot-0 multiplier 10
        ("bunk_with", SourceField.BUNK_REQUEST_FORM, {1: 100, 2: 100}, 1, 700),
        ("bunk_with", SourceField.BUNK_REQUEST_FORM, {1: 100, 2: 200}, 0, 0),
        ("bunk_with", SourceField.BUNK_REQUEST_FORM, {1: 100}, 0, 0),
        ("not_bunk_with", SourceField.STAFF_NOT_BUNK_WITH, {1: 100, 2: 200}, 1, 600),
        ("not_bunk_with", SourceField.STAFF_NOT_BUNK_WITH, {1: 100, 2: 100}, 0, 0),
        # The other camper has no cabin, so they can't share one.
        ("not_bunk_with", SourceField.STAFF_NOT_BUNK_WITH, {1: 100}, 1, 600),
    ],
)
def test_one_request(
    request_type: str, source_field: str, assignments: dict[int, int], satisfied: int, score: int
) -> None:
    result = _score(assignments, [_request(2, request_type, source_field)])

    assert result.total_requests == 1
    assert result.satisfied_requests == satisfied
    assert result.satisfaction_rate == float(satisfied)
    assert result.request_satisfaction_score == score


@pytest.mark.parametrize("request_type", ["bunk_with", "not_bunk_with"])
def test_a_camper_with_no_cabin_has_nothing_satisfied(request_type: str) -> None:
    result = _score({2: 100}, [_request(2, request_type)])

    assert result.satisfied_requests == 0
    assert result.request_satisfaction_score == 0


def test_an_unknown_request_type_does_not_stop_the_score() -> None:
    result = _score({1: 100, 2: 100, 3: 200}, [_request(2, first=True), _request(3, "future_unknown_type", first=True)])

    assert result.total_requests == 1
    assert result.satisfied_requests == 1
    assert result.request_satisfaction_score == 700


@pytest.mark.parametrize(
    ("form_first", "expected"),
    [
        (True, 40 * 1.75 * 10 + 40 * 1.0 * 5),
        (False, 40 * 1.0 * 10 + 40 * 1.75 * 5),
    ],
)
def test_the_first_pick_takes_the_first_slot(form_first: bool, expected: float) -> None:
    requests = [
        _request(2, source_field=SourceField.BUNK_REQUEST_FORM, first=form_first),
        _request(3, source_field=SourceField.INTERNAL_NOTES, first=not form_first),
    ]

    assert _score({1: 100, 2: 100, 3: 100}, requests).request_satisfaction_score == expected


def test_each_further_request_of_one_camper_counts_for_less() -> None:
    result = _score({1: 100, 2: 100, 3: 100, 4: 100}, [_request(2), _request(3), _request(4)])

    assert result.satisfied_requests == 3
    # 70 per request, times 10, 5 and 1
    assert result.request_satisfaction_score == 700 + 350 + 70


def test_the_under_occupancy_charge_is_subtracted() -> None:
    result = _score({1: 100, 2: 100, 3: 100}, [_request(2)])

    # 3 campers, 7 below the preferred 10, 50 each
    assert result.penalties == {"under_occupancy": 350}
    assert result.penalty_score == 350
    assert result.age_grade_flow_score == 0
    assert result.total_score == 700 - 350


def test_a_camper_without_a_grade_is_left_out_of_the_grade_flow() -> None:
    persons = [
        {"cm_id": 1, "gender": "M", "session_cm_id": 1000},
        {"cm_id": 2, "grade": 5, "gender": "M", "session_cm_id": 1000},
    ]
    bunks = [
        {"cm_id": cm_id, "name": name, "gender": "M", "session_cm_id": 1000}
        for cm_id, name in ((100, "B-1"), (200, "B-2"))
    ]

    result = evaluate_objective({1: 100, 2: 100}, [], persons, bunks)

    assert result.grade_flow_details["by_group"]["M_1000"]["campers"] == 1


def test_a_camper_near_the_cabins_target_grade_adds_to_the_score() -> None:
    persons = [
        {"cm_id": cm_id, "grade": grade, "gender": "M", "session_cm_id": 1000}
        for cm_id, grade in ((1, 3), (2, 3), (3, 5), (4, 7))
    ]
    bunks = [
        {"cm_id": cm_id, "name": name, "gender": "M", "session_cm_id": 1000}
        for cm_id, name in ((100, "B-1"), (200, "B-2"))
    ]

    result = evaluate_objective({1: 100, 2: 200, 3: 200, 4: 200}, [], persons, bunks)

    # Targets are grade 3 for B-1 and 6 for B-2; the grades span 4.
    # 300 x (1 - distance / 4): distances 0, 3, 1 and 1.
    assert result.age_grade_flow_score == 300 + 75 + 225 + 225
    # 9 and 7 below the preferred 10, 50 each
    assert result.penalty_score == 800
    assert result.total_score == 825 - 800


@pytest.mark.parametrize(
    ("request_row", "expected"),
    [
        ({"source_field": SourceField.BUNKING_NOTES}, [SourceField.BUNKING_NOTES]),
        ({"request_type": "age_preference"}, [SourceField.SOCIALIZE_WITH]),
        ({}, []),
    ],
)
def test_the_source_of_a_request(request_row: dict[str, Any], expected: list[str]) -> None:
    assert ObjectiveEvaluator()._get_source_fields(request_row) == expected
