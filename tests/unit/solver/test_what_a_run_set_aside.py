"""What a finished run set aside: staff keep-aparts it broke, and campers it left with no family request met.

The results window lists both, so they are read from the final cabins, never from what the fallback was
allowed to break: it makes every staff separation breakable but breaks one only where its least-bad plan needs it.
"""

from typing import Any

import pytest

from bunking.config import StaticConfigService
from bunking.config.schema import CONFIG_SCHEMA
from bunking.models_v2 import DirectBunk, DirectPerson, DirectSolverInput, DirectSolverOutput
from bunking.solver.direct_solver import DirectBunkingSolver
from tests.unit.solver.impossibility.conftest import make_bunk, make_input, make_person, make_request

A, B, C = 100, 200, 300


@pytest.fixture
def config() -> Any:
    stub = StaticConfigService(dict.fromkeys(CONFIG_SCHEMA, 1))
    return stub


def _two_cabins() -> tuple[list[DirectPerson], list[DirectBunk]]:
    """16 girls in one grade and two cabins: at least 8 in each forces an 8/8 split."""
    persons = [make_person(cm) for cm in (A, B, C)] + [make_person(1000 + i) for i in range(13)]
    return persons, [make_bunk(2001, name="G-1"), make_bunk(2002, name="G-2")]


def _solve(solver_input: DirectSolverInput, config: Any) -> DirectSolverOutput:
    output = DirectBunkingSolver(solver_input, config).solve(time_limit_seconds=10)
    assert output is not None
    assert output.assignments
    return output


def _cabins(output: DirectSolverOutput) -> dict[int, str]:
    return {a.person_cm_id: {2001: "G-1", 2002: "G-2", 2003: "G-3"}[a.bunk_cm_id] for a in output.assignments}


def _staff_apart(req_id: str, one: int, other: int, source_field: str = "staff_not_bunk_with") -> Any:
    return make_request(req_id, requester=one, requestee=other, request_type="not_bunk_with", source_field=source_field)


def _broken(output: DirectSolverOutput) -> list[dict[str, Any]]:
    broken: list[dict[str, Any]] = output.stats["request_validation"]["staff_separations_broken"]
    return broken


def _left_out(output: DirectSolverOutput) -> list[dict[str, Any]]:
    left_out: list[dict[str, Any]] = output.stats["request_validation"]["campers_without_family_request"]
    return left_out


def _parent_yields(output: DirectSolverOutput) -> tuple[int, list[tuple[int, int]]]:
    rv = output.stats["request_validation"]
    return rv["parent_nbw_yielded_count"], [(y["subject_cm"], y["target_cm"]) for y in rv["parent_nbw_yielded"]]


class TestStaffSeparationsBroken:
    def test_the_fallback_lists_only_the_pair_it_put_together(self, config: Any) -> None:
        """Three campers kept apart from each other and two cabins: one pair has to share."""
        persons, bunks = _two_cabins()
        pairs = {"ab": (A, B), "bc": (B, C), "ac": (A, C)}
        requests = [_staff_apart(req_id, *pair) for req_id, pair in pairs.items()]

        output = _solve(make_input(persons, bunks, requests), config)

        assert output.break_glass_used is True
        cabin = _cabins(output)
        together = [pair for pair in pairs.values() if cabin[pair[0]] == cabin[pair[1]]]
        assert len(together) == 1
        ((one, other),) = together
        assert _broken(output) == [
            {"subject_cm": one, "target_cm": other, "bunk_name": cabin[one], "protected_camper_cm": None}
        ]

    def test_a_run_that_keeps_them_all_lists_none(self, config: Any) -> None:
        persons, bunks = _two_cabins()

        output = _solve(make_input(persons, bunks, [_staff_apart("ab", A, B)]), config)

        assert output.break_glass_used is False
        assert _broken(output) == []

    def test_one_that_gave_way_to_a_family_request_names_that_camper(self, config: Any) -> None:
        persons, bunks = _two_cabins()
        requests = [_staff_apart("ab", A, B), make_request("wish", requester=B, requestee=A)]

        output = _solve(make_input(persons, bunks, requests), config)

        assert output.break_glass_used is False
        assert _broken(output) == [
            {"subject_cm": A, "target_cm": B, "bunk_name": _cabins(output)[A], "protected_camper_cm": B}
        ]

    def test_two_requests_about_one_pair_are_one_line(self, config: Any) -> None:
        persons, bunks = _two_cabins()
        requests = [
            _staff_apart("ab", A, B),
            _staff_apart("ba", B, A),
            make_request("wish", requester=B, requestee=A),
        ]

        output = _solve(make_input(persons, bunks, requests), config)

        assert [(p["subject_cm"], p["target_cm"]) for p in _broken(output)] == [(A, B)]

    def test_only_rules_count(self, config: Any) -> None:
        """One cabin, so all four pairs share it. The form's do-not-bunk and a note's hint are no rules. One typed in
        by hand is, and the list says that the family asked for it."""
        persons = [make_person(cm) for cm in (1, 2, 3, 4, 5)]
        requests = [
            _staff_apart("form", 1, 2),
            _staff_apart("typed in", 1, 3, "manual"),
            _staff_apart("family", 1, 4, "bunk_request_form"),
            _staff_apart("note", 1, 5, "bunking_notes"),
        ]

        output = _solve(make_input(persons, [make_bunk(2001, name="G-1")], requests), config)

        assert [(p["subject_cm"], p["target_cm"], p["bunk_name"]) for p in _broken(output)] == [
            (1, 2, "G-1"),
            (1, 3, "G-1"),
        ]
        assert [p.get("asked_by_family") for p in _broken(output)] == [None, True]

    def test_a_pair_staff_and_the_family_ask_for_is_staffs(self, config: Any) -> None:
        persons = [make_person(cm) for cm in (1, 2)]
        requests = [_staff_apart("typed in", 1, 2, "manual"), _staff_apart("form", 2, 1)]

        output = _solve(make_input(persons, [make_bunk(2001, name="G-1")], requests), config)

        assert ["asked_by_family" in p for p in _broken(output)] == [False]

    def test_one_typed_in_that_gave_way_is_named_once(self, config: Any) -> None:
        """Each of the two is its family's only request. It is in this list, so not also among the parents'."""
        persons, bunks = _two_cabins()
        requests = [_staff_apart("typed in", A, B, "manual"), make_request("wish", requester=B, requestee=A)]

        output = _solve(make_input(persons, bunks, requests), config)

        assert [p["protected_camper_cm"] for p in _broken(output)] == [B]
        assert output.stats["request_validation"]["parent_nbw_yielded"] == []

    def test_a_pair_staff_locked_into_a_cabin_is_not_the_solvers_doing(self, config: Any) -> None:
        persons, bunks = _two_cabins()
        solver_input = make_input(persons, bunks, [_staff_apart("ab", A, B)])
        solver_input.locked_bunks = {2001: [A, B, *(1000 + i for i in range(6))]}

        output = _solve(solver_input, config)

        assert _cabins(output)[A] == _cabins(output)[B]
        assert _broken(output) == []


class TestParentSeparationsThatGaveWay:
    """A family's do-not-bunk, set aside for the other family's only wish."""

    def test_a_pair_that_shares_a_cabin_is_listed(self, config: Any) -> None:
        persons, bunks = _two_cabins()
        requests = [_staff_apart("ab", A, B, "bunk_request_form"), make_request("wish", requester=B, requestee=A)]

        output = _solve(make_input(persons, bunks, requests), config)

        assert _cabins(output)[A] == _cabins(output)[B]
        assert _parent_yields(output) == (1, [(A, B)])

    def test_a_pair_the_finished_cabins_keep_apart_is_not(self, config: Any) -> None:
        """Everyone asks for A and they can't all fit, so B's wish, which a staff rule is against, is the one missed."""
        persons, bunks = _two_cabins()
        others = [p.campminder_person_id for p in persons if p.campminder_person_id not in (A, B)]
        requests = [
            _staff_apart("ab", A, B, "bunk_request_form"),
            make_request("wish", requester=B, requestee=A),
            _staff_apart("staff", A, B),
            *(make_request(f"wish{cm}", requester=cm, requestee=A) for cm in others),
        ]

        output = _solve(make_input(persons, bunks, requests), config)

        assert output.break_glass_used is True
        assert _cabins(output)[A] != _cabins(output)[B]
        assert _parent_yields(output) == (0, [])


class TestCampersWithoutFamilyRequest:
    def test_the_fallback_names_the_camper_it_gave_way_on(self, config: Any) -> None:
        """Three families each ask to keep apart from the next one's camper. Two cabins: one has to miss out."""
        persons, bunks = _two_cabins()
        ring = {A: B, B: C, C: A}
        requests = [_staff_apart(f"{one}", one, other, "bunk_request_form") for one, other in ring.items()]

        output = _solve(make_input(persons, bunks, requests), config)

        assert output.break_glass_used is True
        cabin = _cabins(output)
        missed = [one for one, other in ring.items() if cabin[one] == cabin[other]]
        assert len(missed) == 1
        assert _left_out(output) == [{"person_cm": missed[0], "bunk_name": cabin[missed[0]]}]

    def test_one_of_several_met_is_enough(self, config: Any) -> None:
        persons, bunks = _two_cabins()
        requests = [
            make_request("met", requester=A, requestee=B),
            make_request("missed", requester=A, requestee=C),
            _staff_apart("ac", A, C),
        ]

        assert _left_out(_solve(make_input(persons, bunks, requests), config)) == []

    def test_leaves_out_requests_nobody_could_have_met(self, config: Any) -> None:
        """Pre-Check lists these. The friend is in another session, or in a cabin staff locked."""
        persons, bunks = _two_cabins()
        requests = [
            make_request("elsewhere", requester=B, requestee=999),
            make_request("locked", requester=C, requestee=A),
        ]
        solver_input = make_input(persons, bunks, requests)
        solver_input.locked_bunks = {2001: [A, *(1000 + i for i in range(7))]}

        assert _left_out(_solve(solver_input, config)) == []

    def test_a_do_not_bunk_toward_a_camper_in_a_locked_cabin_counts_as_met(self, config: Any) -> None:
        """The ring again, but each family also asked to avoid X, who is locked into a third cabin: nobody missed out."""
        persons, bunks = _two_cabins()
        x = 400
        ring = {A: B, B: C, C: A}
        requests = [_staff_apart(f"{one}", one, other, "bunk_request_form") for one, other in ring.items()]
        requests += [_staff_apart(f"{one}_x", one, x, "bunk_request_form") for one in ring]
        # X's own wish leaves the working set too, and is nobody else's.
        requests.append(
            make_request(
                "x_age", requester=x, requestee=None, request_type="age_preference", age_preference_target="older"
            )
        )
        solver_input = make_input([*persons, make_person(x)], [*bunks, make_bunk(2003, name="G-3")], requests)
        solver_input.locked_bunks = {2003: [x]}

        output = _solve(solver_input, config)

        assert output.break_glass_used is True
        assert all(f"{one}_x" in output.satisfied_requests[one] for one in ring)
        assert _left_out(output) == []

    def test_a_request_nobody_could_promise_that_came_true_counts_as_met(self, config: Any) -> None:
        """Camper 1 asked for a much older friend and to avoid camper 3. With one cabin the friend is there."""
        persons = [make_person(1, grade=4), make_person(2, grade=9), make_person(3, grade=4), make_person(4, grade=4)]
        avoid = [
            _staff_apart("one_avoids", 1, 3, "bunk_request_form"),
            _staff_apart("four_avoids", 4, 3, "bunk_request_form"),
        ]
        requests = [make_request("friend", requester=1, requestee=2), *avoid]

        output = _solve(make_input(persons, [make_bunk(2001, name="G-1")], requests), config)

        assert output.stats["request_validation"]["impossible_requests"] == 1
        assert _left_out(output) == [{"person_cm": 4, "bunk_name": "G-1"}]

    def test_an_age_preference_beside_a_camper_request_does_not_count_as_met(self, config: Any) -> None:
        """As everywhere else, a form's age preference counts only when it is the family's only request (#1664)."""
        persons = [make_person(1, grade=4), make_person(2, grade=4), make_person(3, grade=5)]
        requests = [
            _staff_apart("avoid", 1, 2, "bunk_request_form"),
            make_request(
                "age", requester=1, requestee=None, request_type="age_preference", age_preference_target="older"
            ),
        ]

        output = _solve(make_input(persons, [make_bunk(2001, name="G-1")], requests), config)

        assert output.satisfied_requests == {1: ["age"]}
        assert _left_out(output) == [{"person_cm": 1, "bunk_name": "G-1"}]
