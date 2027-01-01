"""The score of a plan is worked out the way the solver does it, part by part.

``evaluate_solver_input`` scores a placement without solving. These tests put
the same placement through the solver's own model and read back what each part
of its objective is worth, then compare. A part the solver gains and the score
doesn't shows up here as a difference in the total.
"""

import json
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from ortools.sat.python import cp_model

from bunking.config import ConfigLoader
from bunking.models_v2 import (
    DirectBunkAssignment,
    DirectBunkRequest,
    DirectPerson,
    DirectSolverInput,
    HistoricalBunkingRecord,
)
from bunking.solver import direct_solver
from bunking.solver.constants import EDGE_AGE_OVERFLOW_PENALTY, GRADE_RATIO_PENALTY
from bunking.solver.direct_solver import (
    BASE_REQUEST_WEIGHT,
    FIRST_REQUEST_MULTIPLIER,
    SECOND_REQUEST_MULTIPLIER,
    DirectBunkingSolver,
)
from bunking.solver.objective_evaluator import ObjectiveBreakdown, evaluate_solver_input
from bunking.sync.bunk_request_processor.shared.constants import SourceField
from tests.unit.bunking.solver.conftest import MinimalConfigLoader, create_bunk, create_person, is_optimal_or_feasible

PEOPLE = json.loads((Path(__file__).parents[3] / "fixtures" / "fictional_people.json").read_text())["people"]

SESSION, AG_SESSION = 1000, 1001
B1, B2, G1, G2, AG = 501, 502, 601, 602, 701
OLDER, YOUNGER = "2013-06-15", "2014-06-15"

BOYS = list(range(1, 20))  # 1-10 in grade 5, 11-19 in grade 6
GIRLS = list(range(101, 119))  # 101-109 in grade 5, 110-118 in grade 6
AG_CAMPERS = list(range(201, 206))


def _person(cm_id: int, gender: str, grade: int, session: int = SESSION, birthdate: str | None = None) -> DirectPerson:
    first, last, _ = PEOPLE[cm_id % len(PEOPLE)]
    return create_person(cm_id, first, last, gender, grade, session, birthdate or (YOUNGER if grade == 5 else OLDER))


def _wish(
    request_id: str,
    requester: int,
    requestee: int,
    *,
    first: bool = False,
    kind: str = "bunk_with",
    source: str | None = None,
) -> Any:
    return DirectBunkRequest(
        id=request_id,
        requester_person_cm_id=requester,
        requested_person_cm_id=requestee,
        request_type=kind,
        is_first_requested=first,
        source_field=source,
        session_cm_id=SESSION,
        year=2026,
        status="resolved",
    )


def _session(requests: list[DirectBunkRequest] | None = None, **overrides: Any) -> DirectSolverInput:
    """Two boys' cabins, two girls' cabins and one all-gender cabin that is half empty."""
    fields: dict[str, Any] = {
        "year": 2026,
        "persons": [
            *(_person(n, "M", 5 if n <= 10 else 6) for n in BOYS),
            *(_person(n, "F", 5 if n <= 109 else 6) for n in GIRLS),
            *(_person(n, "M" if n % 2 else "F", 7, AG_SESSION) for n in AG_CAMPERS),
        ],
        "requests": requests or [],
        "bunks": [
            create_bunk(B1, "B-1", "M"),
            create_bunk(B2, "B-2", "M"),
            create_bunk(G1, "G-1", "F"),
            create_bunk(G2, "G-2", "F"),
            create_bunk(AG, "AG-8", "Mixed", session_cm_id=AG_SESSION),
        ],
    }
    return DirectSolverInput(**{**fields, **overrides})


def _by_grade() -> dict[int, int]:
    """Each grade in its own cabin: the placement with the best age/grade flow."""
    return {
        **{n: B1 if n <= 10 else B2 for n in BOYS},
        **{n: G1 if n <= 109 else G2 for n in GIRLS},
        **dict.fromkeys(AG_CAMPERS, AG),
    }


def _placed(session: DirectSolverInput, placement: dict[int, int]) -> DirectSolverInput:
    session_of = {b.campminder_id: b.session_cm_id for b in session.bunks}
    return session.model_copy(
        update={
            "existing_assignments": [
                DirectBunkAssignment(
                    person_cm_id=person, session_cm_id=session_of[bunk], bunk_cm_id=bunk, year=session.year
                )
                for person, bunk in placement.items()
            ]
        }
    )


@dataclass
class SolverParts:
    """What the solver's own objective is worth for one placement."""

    placement: dict[int, int]
    total: int
    requests: int
    grade_flow: int
    under_occupancy: int
    soft_rules: dict[str, int]
    bonuses: int


def _solve(
    monkeypatch: pytest.MonkeyPatch, session: DirectSolverInput, config: Any, placement: dict[int, int] | None
) -> SolverParts:
    """Solve ``session`` (or only price ``placement`` in it) and split the objective into its parts."""
    slices: dict[str, list[Any]] = {}
    before: list[Any] = []

    def spy(name: str) -> None:
        original: Callable[..., None] = getattr(direct_solver, name)

        def recording(ctx: Any, terms: list[Any], *rest: Any) -> None:
            if not slices:
                before.extend(terms)  # everything added so far is the requests
            start = len(terms)
            original(ctx, terms, *rest)
            slices[name] = terms[start:]

        monkeypatch.setattr(direct_solver, name, recording)

    spy("add_age_grade_flow_objective")
    spy("add_cabin_minimum_occupancy_soft_penalty")

    # A given placement may leave a camper out; the solver itself always places everyone.
    solver = DirectBunkingSolver(session, config, debug_constraints={"assignment": placement is not None})
    solver.add_constraints()
    solver.add_objective()
    if placement is not None:
        for (person_idx, bunk_idx), var in solver.assignments.items():
            here = placement.get(solver.person_ids[person_idx]) == solver.bunks[bunk_idx].campminder_id
            solver.model.Add(var == int(here))

    cp = cp_model.CpSolver()
    cp.parameters.max_time_in_seconds = 60
    cp.parameters.num_search_workers = 4
    status = cp.Solve(solver.model)
    assert is_optimal_or_feasible(status), cp.StatusName(status)
    assert cp.StatusName(status) == "OPTIMAL"

    soft_rules: dict[str, int] = {}
    for name, (var, weight) in solver.soft_constraint_violations.items():
        rule = next(r for r in ("grade_ratio", "edge_age_overflow", "level_regression") if name.startswith(r))
        soft_rules[rule] = soft_rules.get(rule, 0) + weight * cp.Value(var)

    def worth(terms: list[Any]) -> int:
        return int(cp.Value(sum(terms))) if terms else 0

    return SolverParts(
        placement={
            person: bunk.campminder_id
            for p_idx, person in enumerate(solver.person_ids)
            for b_idx, bunk in enumerate(solver.bunks)
            if cp.Value(solver.assignments[(p_idx, b_idx)])
        },
        total=round(cp.ObjectiveValue()),
        requests=worth(before),
        grade_flow=worth(slices["add_age_grade_flow_objective"]),
        under_occupancy=-worth(slices["add_cabin_minimum_occupancy_soft_penalty"]),
        soft_rules={rule: charge for rule, charge in soft_rules.items() if charge},
        bonuses=sum(weight * cp.Value(var) for var, weight in solver.soft_constraint_bonuses.values()),
    )


def _compare(
    monkeypatch: pytest.MonkeyPatch,
    session: DirectSolverInput,
    placement: dict[int, int] | None = None,
    config: MinimalConfigLoader | None = None,
) -> tuple[SolverParts, ObjectiveBreakdown]:
    """Assert every part agrees, then hand both back for the test's own numbers."""
    config = config or MinimalConfigLoader({"constraint.cabin_minimum_occupancy.penalty": 50})
    with ConfigLoader.use(config):  # type: ignore[arg-type]
        solved = _solve(monkeypatch, session, config, placement)
        score = evaluate_solver_input(_placed(session, solved.placement), config)  # type: ignore[arg-type]

    charges = dict(score.penalties)
    assert score.request_satisfaction_score == solved.requests
    assert score.age_grade_flow_score == solved.grade_flow
    assert charges.pop("under_occupancy", 0) == solved.under_occupancy
    assert charges == solved.soft_rules
    assert score.age_spread_bonus == solved.bonuses
    assert score.total_score == solved.total
    return solved, score


def test_a_solved_session_scores_what_the_solver_says(monkeypatch: pytest.MonkeyPatch) -> None:
    """Boys', girls' and an all-gender cabin, and a camper whose first pick can't happen."""
    session = _session(
        [
            _wish("impossible-first", 1, 101, first=True),  # a boy and a girl of the main session
            _wish("second", 1, 2),
            _wish("back", 2, 1),
            _wish("apart", 3, 4, kind="not_bunk_with"),
            _wish("ag", 201, 202),
        ]
    )

    solved, score = _compare(monkeypatch, session)

    assert solved.requests > 0
    assert solved.grade_flow > 0
    assert solved.under_occupancy > 0
    assert score.total_requests == 4


def test_an_all_gender_cabin_is_not_charged_for_empty_beds(monkeypatch: pytest.MonkeyPatch) -> None:
    _, score = _compare(monkeypatch, _session(), _by_grade())

    # B-2, G-1 and G-2 hold 9 each, one below the preferred 10. AG-8 holds 5 and is free.
    assert score.penalties == {"under_occupancy": 3 * 50}


def test_an_impossible_first_pick_takes_no_place_in_the_order(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _session([_wish("impossible-first", 1, 101, first=True), _wish("second", 1, 2)])

    _, score = _compare(monkeypatch, session, _by_grade())

    assert score.request_satisfaction_score == BASE_REQUEST_WEIGHT * FIRST_REQUEST_MULTIPLIER


def test_a_keep_apart_from_someone_not_in_the_session_takes_no_place(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _session([_wish("gone", 1, 999, first=True, kind="not_bunk_with"), _wish("second", 1, 2)])

    _, score = _compare(monkeypatch, session, _by_grade())

    assert score.request_satisfaction_score == BASE_REQUEST_WEIGHT * FIRST_REQUEST_MULTIPLIER
    assert score.total_requests == 1


def test_a_possible_first_pick_keeps_its_place_when_it_is_missed(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _session([_wish("first", 1, 11, first=True), _wish("second", 1, 2)])

    _, score = _compare(monkeypatch, session, _by_grade())

    assert score.request_satisfaction_score == BASE_REQUEST_WEIGHT * SECOND_REQUEST_MULTIPLIER


def test_an_impossible_wish_back_does_not_make_a_pair_mutual(monkeypatch: pytest.MonkeyPatch) -> None:
    # Camper 2 asks both for and against camper 1, so neither wish of theirs counts.
    session = _session(
        [_wish("there", 1, 2), _wish("back", 2, 1), _wish("against", 2, 1, kind="not_bunk_with")],
    )

    _, score = _compare(monkeypatch, session, _by_grade())

    assert score.request_satisfaction_score == BASE_REQUEST_WEIGHT * FIRST_REQUEST_MULTIPLIER


def test_a_cabin_mostly_of_one_grade_is_charged(monkeypatch: pytest.MonkeyPatch) -> None:
    placement = _by_grade() | {10: B2, 11: B1}  # one camper of each grade changes places

    _, score = _compare(monkeypatch, _session(), placement)

    assert score.penalties["grade_ratio"] == 2 * GRADE_RATIO_PENALTY


def test_an_edge_cabin_with_a_wide_age_range_is_charged(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _session()
    session.persons[0] = _person(1, "M", 5, birthdate="2017-06-15")

    _, score = _compare(monkeypatch, session, _by_grade())

    assert score.penalties["edge_age_overflow"] == EDGE_AGE_OVERFLOW_PENALTY


def test_a_step_down_from_last_years_cabin_is_charged(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _session(
        historical_bunking=[
            HistoricalBunkingRecord(person_cm_id=1, bunk_name="B-2", year=2025),  # now in B-1: down
            HistoricalBunkingRecord(person_cm_id=11, bunk_name="B-1", year=2025),  # now in B-2: up
        ]
    )

    _, score = _compare(monkeypatch, session, _by_grade())

    assert score.penalties["level_regression"] == 800


def test_a_step_down_counts_in_an_all_gender_cabin_planned_for_two_sessions(monkeypatch: pytest.MonkeyPatch) -> None:
    """Such a cabin is in the input once per session; each camper is judged by the entry of their own."""
    other_ag = AG_SESSION + 1
    session = _session(
        historical_bunking=[HistoricalBunkingRecord(person_cm_id=201, bunk_name="B-9", year=2025)]  # now in AG-8: down
    )
    session.bunks.append(create_bunk(AG, "AG-8", "Mixed", session_cm_id=other_ag))
    session.persons[-1] = _person(AG_CAMPERS[-1], "M", 7, other_ag)

    _, score = _compare(monkeypatch, session)

    assert score.penalties["level_regression"] == 800


def test_cabins_of_one_level_are_ordered_by_name(monkeypatch: pytest.MonkeyPatch) -> None:
    """2A is the low edge and 2B the high one, whichever PocketBase lists first."""
    session = _session()
    session.persons[:19] = [_person(n, "M", 5 if n <= 3 else 6) for n in BOYS]
    session.bunks[:2] = [create_bunk(B2, "B-2B", "M"), create_bunk(B1, "B-2A", "M")]

    _, score = _compare(monkeypatch, session, _by_grade())

    # B-2A is mostly grade 6, but only three campers are in grade 5: the low edge is let off for that.
    assert "grade_ratio" not in score.penalties


def test_a_cabin_close_in_age_earns_the_bonus(monkeypatch: pytest.MonkeyPatch) -> None:
    config = MinimalConfigLoader(
        {"constraint.cabin_minimum_occupancy.penalty": 50, "constraint.age_spread.preferred_bonus": 30}
    )

    _, score = _compare(monkeypatch, _session(), _by_grade(), config)

    assert score.age_spread_bonus == 4 * 30


def test_a_camper_without_a_cabin_still_counts_in_the_target_grades(monkeypatch: pytest.MonkeyPatch) -> None:
    """The solver shares the cabins out over everyone in the session, so a plan left unfinished keeps its targets."""
    placement = _by_grade()
    for camper in (1, 2):
        del placement[camper]

    solved, _ = _compare(monkeypatch, _session(), placement)

    assert 1 not in solved.placement


SHIPPED_SETTINGS: dict[str, Any] = {
    "objective.source_multipliers.share_bunk_with": 1.75,
    "objective.source_multipliers.do_not_share_with": 1.5,
    "objective.source_multipliers.bunking_notes": 1.0,
    "objective.source_multipliers.internal_notes": 1.0,
    "objective.mutual_request_boost": 2.0,
    "constraint.cabin_minimum_occupancy.penalty": 2000,
    "constraint.age_spread.preferred_bonus": 500,
}

# Rows a database from before 1500000305 still holds, set to what none of them may do any more.
RETIRED_SETTINGS: dict[str, Any] = {
    "constraint.level_progression.no_regression": 0,
    "constraint.level_progression.no_regression_penalty": 5,
    "objective.enable_first_boost": 0,
    "objective.source_multipliers.socialize_preference": 3.0,
}


@pytest.mark.parametrize("stored", [{}, RETIRED_SETTINGS], ids=["rows gone", "old rows still there"])
def test_every_part_of_the_score_at_the_shipped_settings(
    monkeypatch: pytest.MonkeyPatch, stored: dict[str, Any]
) -> None:
    """One session with every part in it, in the numbers it had while level progression and the first pick were settings."""
    form, notes, staff_notes = SourceField.BUNK_REQUEST_FORM, SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES
    session = _session(
        [
            _wish("from-notes", 12, 13, source=notes),
            _wish("first-pick", 12, 14, first=True, source=form),
            _wish("from-staff-notes", 12, 15, source=staff_notes),
            _wish("back", 14, 12, source=form),
            _wish("apart", 101, 110, kind="not_bunk_with", source=form),
        ],
        historical_bunking=[HistoricalBunkingRecord(person_cm_id=2, bunk_name="B-2", year=2025)],  # now in B-1: down
    )
    session.persons[0] = _person(1, "M", 5, birthdate="2017-06-15")
    placement = _by_grade() | {10: B2, 11: B1}
    config = MinimalConfigLoader({**SHIPPED_SETTINGS, **stored})

    solved, score = _compare(monkeypatch, session, placement, config)

    # First pick 40 x 1.75 x 2 x 10, notes 40 x 5, staff notes 40; the wish back 1,400; the keep-apart 40 x 1.5 x 10.
    assert solved.requests == 1400 + 200 + 40 + 1400 + 600
    assert score.penalties == {
        "under_occupancy": 3 * 2000,
        "grade_ratio": 2 * GRADE_RATIO_PENALTY,
        "edge_age_overflow": EDGE_AGE_OVERFLOW_PENALTY,
        "level_regression": 800,
    }
    assert score.age_spread_bonus == 3 * 500
    assert solved.total == -16371  # taken from the solver before the settings became constants
