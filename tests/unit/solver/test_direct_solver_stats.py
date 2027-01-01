"""TDD tests for stats helpers added to direct_solver.

These tests define the expected behavior of the new helpers used to capture
CP-SAT internals on every solver run. Implementation must conform to these
tests, not the other way around.
"""

from unittest.mock import MagicMock

import pytest
from ortools.sat.python import cp_model

from bunking.models_v2 import DirectBunk, DirectBunkRequest, DirectPerson, DirectSolverInput
from bunking.solver.direct_solver import DirectBunkingSolver
from bunking.solver.impossibility import ImpossibilityReport, ImpossibleItem
from bunking.solver.observability import _compute_optimality_gap, _count_constraint_types


def _make_req(req_id: str, requester: int, source_field: str) -> DirectBunkRequest:
    return DirectBunkRequest(
        id=req_id,
        requester_person_cm_id=requester,
        request_type="bunk_with",
        session_cm_id=1000001,
        year=2026,
        source_field=source_field,
    )


class TestCountConstraintTypes:
    def test_empty_model_returns_empty_dict(self) -> None:
        model = cp_model.CpModel()
        result = _count_constraint_types(model.Proto())
        assert result == {}

    def test_counts_bool_and_constraints(self) -> None:
        model = cp_model.CpModel()
        a = model.NewBoolVar("a")
        b = model.NewBoolVar("b")
        model.AddBoolAnd([a, b])
        model.AddBoolAnd([a, b.Not()])
        result = _count_constraint_types(model.Proto())
        assert result["bool_and"] == 2

    def test_counts_mixed_types(self) -> None:
        model = cp_model.CpModel()
        a = model.NewBoolVar("a")
        b = model.NewBoolVar("b")
        x = model.NewIntVar(0, 10, "x")
        model.AddBoolAnd([a, b])
        model.AddBoolOr([a, b])
        model.Add(x >= 5)
        result = _count_constraint_types(model.Proto())
        assert result["bool_and"] == 1
        assert result["bool_or"] == 1
        assert result["linear"] == 1


class TestStatsDictIsJsonSerializable:
    """The stats dict round-trips through `solver_runs.stats` (a JSON column).

    Real OR-Tools returns a `CpSolverStatus` enum from `solver.Solve(...)` —
    json.dumps cannot encode that natively, so storing it raw breaks the
    PocketBase save with `Object of type CpSolverStatus is not JSON
    serializable`. The fix is to store the int value, not the enum.
    """

    def test_stats_dict_is_json_serializable_when_status_is_an_enum(self) -> None:
        import json
        from unittest.mock import MagicMock

        from bunking.solver.observability import _build_stats_dict

        solver = MagicMock()
        solver.StatusName.return_value = "OPTIMAL"
        solver.ObjectiveValue.return_value = 100.0
        solver.WallTime.return_value = 1.0
        solver.UserTime.return_value = 1.0
        solver.BestObjectiveBound.return_value = 100.0
        solver.NumBranches.return_value = 0
        solver.NumConflicts.return_value = 0
        solver.NumBooleans.return_value = 0
        response = MagicMock(
            gap_integral=0.0,
            deterministic_time=1.0,
            num_integers=0,
            additional_solutions=[],
            solution_info="",
        )
        solver.ResponseProto.return_value = response
        proto = MagicMock()
        proto.variables = []
        proto.constraints = []

        stats = _build_stats_dict(
            solver=solver,
            status=cp_model.OPTIMAL,
            model_proto=proto,
            time_limit_seconds=60,
            num_workers=8,
            num_persons=1,
            num_bunks=1,
            num_requests=0,
            satisfied_count=0,
        )

        # Must round-trip through json — this is the bug that was blocking
        # solver_runs persistence on every successful run.
        json.dumps(stats)


class TestComputeOptimalityGap:
    def test_returns_zero_when_objective_equals_bound(self) -> None:
        assert _compute_optimality_gap(100.0, 100.0) == 0.0

    def test_returns_none_when_objective_is_none(self) -> None:
        assert _compute_optimality_gap(None, 100.0) is None

    def test_returns_none_when_bound_is_none(self) -> None:
        assert _compute_optimality_gap(100.0, None) is None

    def test_computes_relative_gap(self) -> None:
        # |102 - 100| / max(|102|, 1) = 2 / 102 ≈ 0.0196
        result = _compute_optimality_gap(102.0, 100.0)
        assert result is not None
        assert abs(result - (2.0 / 102.0)) < 1e-9

    def test_handles_zero_objective(self) -> None:
        # |0 - 0| / max(|0|, 1) = 0
        assert _compute_optimality_gap(0.0, 0.0) == 0.0


class TestBuildStatsDict:
    """Tests for _build_stats_dict — the always-on CP-SAT internals capture."""

    def _make_solver(self, **overrides: object) -> object:
        """Build a MagicMock standing in for cp_model.CpSolver with sensible defaults."""
        from unittest.mock import MagicMock

        solver = MagicMock()
        solver.StatusName.return_value = "OPTIMAL"
        solver.ObjectiveValue.return_value = 100.0
        solver.WallTime.return_value = 23.1
        solver.UserTime.return_value = 47.1
        solver.BestObjectiveBound.return_value = 100.0
        solver.NumBranches.return_value = 3210
        solver.NumConflicts.return_value = 147
        solver.NumBooleans.return_value = 14801
        # ortools 9.15: deterministic_time, num_integers, additional_solutions
        # live on the response proto (snake_case). Mirror that here.
        response = MagicMock(
            gap_integral=67.2,
            deterministic_time=4.3e8,
            num_integers=433,
            additional_solutions=[MagicMock()] * 6,  # +1 final solution = 7
            solution_info="feasibility_jump_search worker 3",
        )
        solver.ResponseProto.return_value = response
        for k, v in overrides.items():
            getattr(solver, k).return_value = v
        return solver

    def _make_proto(self, num_vars: int = 0) -> object:
        from unittest.mock import MagicMock

        proto = MagicMock()
        proto.variables = [MagicMock()] * num_vars
        proto.constraints = []  # constraint_type_breakdown tested separately
        return proto

    def test_includes_existing_back_compat_fields(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        stats = _build_stats_dict(
            solver=self._make_solver(),
            status=4,
            model_proto=self._make_proto(15234),
            time_limit_seconds=60,
            num_workers=8,
            num_persons=98,
            num_bunks=12,
            num_requests=240,
            satisfied_count=235,
        )

        # Existing back-compat fields preserved
        assert stats["status"] == "OPTIMAL"
        assert stats["objective_value"] == 100.0
        assert stats["solve_time"] == 23.1
        assert stats["total_persons"] == 98
        assert stats["total_bunks"] == 12
        assert stats["total_requests"] == 240
        assert stats["satisfied_request_count"] == 235

    def test_includes_new_timing_fields(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        stats = _build_stats_dict(
            solver=self._make_solver(),
            status=4,
            model_proto=self._make_proto(),
            time_limit_seconds=60,
            num_workers=8,
            num_persons=1,
            num_bunks=1,
            num_requests=1,
            satisfied_count=1,
        )
        assert stats["walltime_seconds"] == 23.1
        assert stats["user_time_seconds"] == 47.1
        assert stats["deterministic_time"] == 4.3e8
        assert stats["time_budget_seconds"] == 60
        assert stats["num_workers"] == 8

    def test_includes_new_quality_fields(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        stats = _build_stats_dict(
            solver=self._make_solver(),
            status=4,
            model_proto=self._make_proto(),
            time_limit_seconds=60,
            num_workers=8,
            num_persons=1,
            num_bunks=1,
            num_requests=1,
            satisfied_count=1,
        )
        assert stats["best_objective_bound"] == 100.0
        assert stats["optimality_gap"] == 0.0
        assert stats["gap_integral"] == 67.2
        assert stats["num_solutions_found"] == 7
        assert stats["solution_info"] == "feasibility_jump_search worker 3"

    def test_includes_new_search_fields(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        stats = _build_stats_dict(
            solver=self._make_solver(),
            status=4,
            model_proto=self._make_proto(),
            time_limit_seconds=60,
            num_workers=8,
            num_persons=1,
            num_bunks=1,
            num_requests=1,
            satisfied_count=1,
        )
        assert stats["num_branches"] == 3210
        assert stats["num_conflicts"] == 147
        assert stats["num_booleans"] == 14801
        assert stats["num_integer_variables"] == 433

    def test_includes_new_model_fields(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        stats = _build_stats_dict(
            solver=self._make_solver(),
            status=4,
            model_proto=self._make_proto(15234),
            time_limit_seconds=60,
            num_workers=8,
            num_persons=1,
            num_bunks=1,
            num_requests=1,
            satisfied_count=1,
        )
        assert stats["model_num_variables"] == 15234
        assert stats["model_num_constraints"] == 0
        assert stats["constraint_type_breakdown"] == {}

    def test_optional_solver_methods_fall_back_to_none(self) -> None:
        """Defensive guards on PascalCase methods that exist in 9.15 but aren't core.

        `UserTime` and `BestObjectiveBound` are wrapped in `getattr(..., lambda:
        None)` because they're peripheral — if a future OR-Tools drops them, the
        debug row can still save with `None` for those cells. Core attrs
        (deterministic_time, num_integers, additional_solutions) intentionally
        raise loudly instead — silent-None data loss is what we just got out of.
        """
        from unittest.mock import MagicMock

        from bunking.solver.observability import _build_stats_dict

        solver = MagicMock(
            spec=[
                "StatusName",
                "ObjectiveValue",
                "WallTime",
                "NumBranches",
                "NumConflicts",
                "NumBooleans",
                "ResponseProto",
            ]
        )
        solver.StatusName.return_value = "FEASIBLE"
        solver.ObjectiveValue.return_value = 50.0
        solver.WallTime.return_value = 10.0
        solver.NumBranches.return_value = 100
        solver.NumConflicts.return_value = 5
        solver.NumBooleans.return_value = 200
        solver.ResponseProto.return_value = MagicMock(
            gap_integral=None,
            deterministic_time=0.5,
            num_integers=10,
            additional_solutions=[],
            solution_info="",
        )

        stats = _build_stats_dict(
            solver=solver,
            status=2,
            model_proto=self._make_proto(),
            time_limit_seconds=30,
            num_workers=4,
            num_persons=1,
            num_bunks=1,
            num_requests=1,
            satisfied_count=1,
        )

        assert stats["user_time_seconds"] is None
        assert stats["best_objective_bound"] is None
        assert stats["optimality_gap"] is None  # bound was None
        # status_code 2 = FEASIBLE → 1 solution + 0 additional
        assert stats["num_solutions_found"] == 1


class TestBuildStatsDictWithRealSolver:
    """Smoke test against the actual OR-Tools API.

    Mock-based tests above invented attribute names that don't exist on a real
    `cp_model.CpSolver` — they passed because `MagicMock` happily returns
    `MagicMock()` for any attribute access. Production then silently captured
    `None` via the `getattr(solver, "Whatever", lambda: None)()` fallback and
    the debug UI showed empty cells. A real solve is the only thing that
    catches that drift.
    """

    def test_real_solve_populates_cp_sat_internals(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 10, "x")
        y = model.NewIntVar(0, 10, "y")
        model.Add(x + y <= 7)
        model.Maximize(x + y)

        solver = cp_model.CpSolver()
        status = solver.Solve(model)
        assert status in (cp_model.OPTIMAL, cp_model.FEASIBLE)

        stats = _build_stats_dict(
            solver=solver,
            status=status,
            model_proto=model.Proto(),
            time_limit_seconds=10,
            num_workers=1,
            num_persons=1,
            num_bunks=1,
            num_requests=0,
            satisfied_count=0,
        )

        # The three fields that silently went None against ortools 9.15+:
        # `solver.DeterministicTime()` / `solver.NumIntegers()` / `response.num_solutions`
        # do not exist on the real surface — code must read snake_case proto fields.
        assert stats["deterministic_time"] is not None
        assert isinstance(stats["deterministic_time"], float)
        assert stats["num_integer_variables"] is not None
        assert isinstance(stats["num_integer_variables"], int)
        assert stats["num_solutions_found"] is not None
        assert stats["num_solutions_found"] >= 1


class TestSingleBunkPathStats:
    """Single-bunk sessions (e.g. AG) take a simplified path that bypasses CP-SAT.

    The new impact-analysis flow persists `solver_runs.stats`; without a stats
    payload single-bunk runs would appear as empty rows in the debug table.
    A minimal stats dict with the same shape as the multi-bunk path keeps
    them consistent — even if many CP-SAT-only fields are None.
    """

    def _make_input(self, num_persons: int = 3, capacity: int = 12) -> DirectSolverInput:
        bunk = DirectBunk(
            id="bunk-1",
            campminder_id=9001,
            name="AG-1",
            capacity=capacity,
            gender="Mixed",
            session_cm_id=1000001,
        )
        persons = [
            DirectPerson(
                campminder_person_id=1000 + i,
                first_name=f"Camper{i}",
                last_name="Test",
                grade=8,
                birthdate="2014-01-01",
                gender="M" if i % 2 == 0 else "F",
                session_cm_id=1000001,
            )
            for i in range(num_persons)
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=[], bunks=[bunk])

    def test_single_bunk_solve_populates_stats(self) -> None:
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert isinstance(result.stats, dict)
        assert result.stats, "single-bunk runs must populate stats so the debug UI is consistent"

    def test_single_bunk_stats_includes_marker(self) -> None:
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert result.stats.get("single_bunk_session") is True

    def test_single_bunk_stats_includes_persons_and_bunks_counts(self) -> None:
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert result.stats.get("total_persons") == 3
        assert result.stats.get("total_bunks") == 1

    def test_single_bunk_stats_status_is_optimal(self) -> None:
        """Trivial: every camper assigned to the only bunk → 'OPTIMAL'."""
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert result.stats.get("status") == "OPTIMAL"

    def test_single_bunk_over_capacity_returns_structured_diagnosis(self) -> None:
        """Over-capacity single-bunk run is INFEASIBLE and returns a structured
        empty-assignments output carrying an actionable diagnosis (Stream C).

        Under the must-place invariant (#1696) the run is still infeasible, but
        Stream C returns ``DirectSolverOutput(assignments=[], infeasibility_diagnosis=...)``
        rather than a bare ``None`` so staff see *why*. The runner treats an
        empty-assignments output with a diagnosis as failure (result→None), so
        ``apply_solver_results`` never writes the over-capacity assignments.
        """
        solver = DirectBunkingSolver(
            input_data=self._make_input(num_persons=5, capacity=2),
            config_service=MagicMock(),
        )
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert result.assignments == []
        assert result.infeasibility_diagnosis is not None


# Keys emitted by _build_stats_dict on the multi-bunk path. Single-bunk runs
# must emit the same key set (with None for fields the simplified path can't
# populate) so impact-analysis frontend rendering is consistent across
# session types.
_BUILD_STATS_DICT_KEYS = frozenset(
    {
        "status",
        "status_code",
        "objective_value",
        "solve_time",
        "total_persons",
        "total_bunks",
        "total_requests",
        "satisfied_request_count",
        "walltime_seconds",
        "user_time_seconds",
        "deterministic_time",
        "time_budget_seconds",
        "num_workers",
        "best_objective_bound",
        "optimality_gap",
        "gap_integral",
        "num_solutions_found",
        "solution_info",
        "num_branches",
        "num_conflicts",
        "num_booleans",
        "num_integer_variables",
        "model_num_variables",
        "model_num_constraints",
        "constraint_type_breakdown",
        # Tier 1 observability (Stream 2, issue #1380)
        "num_reified_linear",
        "max_linear_coefficient",
        "soft_constraints_by_module",
        "soft_constraint_penalty_by_module",
        "request_density_histogram_by_bucket",
        # Tier 2 observability (Stream 2, Phase 2 — plateau-diagnostic metrics)
        "objective_trajectory",
        "bound_trajectory",
        "bound_trajectory_truncated",
        "objective_trajectory_truncated",
        "lp_root_gap",
        "presolve_compression_ratio",
        "presolve_booleans_pre",
        "objective_plateau_time",
        "bound_gain_after_plateau",
        "time_to_first_solution",
    }
)


class TestSingleBunkStatsKeyParity:
    """Single-bunk stats must include every key from `_build_stats_dict`.

    The PR comment claims "the keys match `_build_stats_dict`" but the actual
    dict was a strict subset. Frontend code doing `stats?.walltime_seconds`
    gets `undefined` for AG runs but `null` for multi-bunk runs — different
    rendering paths for the same logical "no value".
    """

    def _make_input(self, num_persons: int = 3, capacity: int = 12) -> DirectSolverInput:
        bunk = DirectBunk(
            id="bunk-1",
            campminder_id=9001,
            name="AG-1",
            capacity=capacity,
            gender="Mixed",
            session_cm_id=1000001,
        )
        persons = [
            DirectPerson(
                campminder_person_id=1000 + i,
                first_name=f"Camper{i}",
                last_name="Test",
                grade=8,
                birthdate="2014-01-01",
                gender="M" if i % 2 == 0 else "F",
                session_cm_id=1000001,
            )
            for i in range(num_persons)
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=[], bunks=[bunk])

    def test_single_bunk_stats_emits_full_key_set(self) -> None:
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        emitted = set(result.stats.keys())
        missing = _BUILD_STATS_DICT_KEYS - emitted
        assert not missing, f"single-bunk stats missing keys vs _build_stats_dict: {missing}"

    def test_single_bunk_stats_cp_sat_only_fields_are_none(self) -> None:
        """Fields the simplified path cannot populate must be `None`, not absent."""
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        for key in (
            "user_time_seconds",
            "deterministic_time",
            "time_budget_seconds",
            "num_workers",
            "best_objective_bound",
            "optimality_gap",
            "gap_integral",
            "num_solutions_found",
            "solution_info",
            "num_branches",
            "num_conflicts",
            "num_booleans",
            "num_integer_variables",
            "model_num_variables",
            "model_num_constraints",
        ):
            assert key in result.stats, f"single-bunk stats missing key {key!r}"
            assert result.stats[key] is None, f"expected {key!r} to be None for single-bunk, got {result.stats[key]!r}"

    def test_single_bunk_stats_constraint_type_breakdown_is_empty_dict(self) -> None:
        """`constraint_type_breakdown` is a dict on the multi-bunk path; for
        single-bunk it must still be a dict (empty), not None or missing,
        so the frontend can iterate it safely."""
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert result.stats.get("constraint_type_breakdown") == {}


class TestSingleBunkRequestValidation:
    """Single-bunk stats must include the `request_validation` payload that
    the multi-bunk path attaches at the end of `solve()`. Without it, the
    debug page's MP/all-camper outcome rate columns render blank for every
    AG / single-bunk session — different rendering from multi-bunk runs
    even when the underlying signal exists.
    """

    def _make_input(
        self,
        num_persons: int = 3,
        capacity: int = 12,
        requests: list[DirectBunkRequest] | None = None,
    ) -> DirectSolverInput:
        bunk = DirectBunk(
            id="bunk-1",
            campminder_id=9001,
            name="AG-1",
            capacity=capacity,
            gender="Mixed",
            session_cm_id=1000001,
        )
        persons = [
            DirectPerson(
                campminder_person_id=1000 + i,
                first_name=f"Camper{i}",
                last_name="Test",
                grade=8,
                birthdate="2014-01-01",
                gender="M" if i % 2 == 0 else "F",
                session_cm_id=1000001,
            )
            for i in range(num_persons)
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=requests or [], bunks=[bunk])

    def test_single_bunk_stats_includes_request_validation_key(self) -> None:
        """The `request_validation` key must be present on single-bunk stats.

        Frontend `pickStat` reads `stats.request_validation?.mp_requests_total`
        etc.; a missing key collapses every bucket-aware outcome column to `—`
        for AG sessions.
        """
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert "request_validation" in result.stats, (
            "single-bunk stats missing 'request_validation' key — debug-page outcome columns will render blank"
        )

    def test_single_bunk_request_validation_has_bucket_aware_count_keys(self) -> None:
        """All 6 bucket-aware count keys must be populated on the single-bunk path."""
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        rv = result.stats.get("request_validation")
        assert isinstance(rv, dict), f"expected dict request_validation payload, got {type(rv)!r}"
        for key in (
            "mp_requests_total",
            "mp_requests_satisfied",
            "mp_campers_total",
            "mp_campers_satisfied",
            "all_campers_total",
            "all_campers_satisfied",
        ):
            assert key in rv, f"single-bunk request_validation missing {key!r}"

    def test_single_bunk_counts_satisfied_mp_request(self) -> None:
        """In a single-bunk session every camper shares a bunk, so a `bunk_with`
        request between two enrolled campers is satisfied. The MP/all-camper
        counts must reflect this — not return zeros because the diagnostic loop
        was never run.
        """
        requests = [
            DirectBunkRequest(
                id="r1",
                requester_person_cm_id=1000,
                requested_person_cm_id=1001,
                request_type="bunk_with",
                source_field="bunk_request_form",
                status="resolved",
                priority=4,
                session_cm_id=1000001,
                year=2026,
            )
        ]
        solver = DirectBunkingSolver(
            input_data=self._make_input(num_persons=2, requests=requests),
            config_service=MagicMock(),
        )
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        rv = result.stats["request_validation"]
        assert rv["mp_requests_total"] == 1
        assert rv["mp_requests_satisfied"] == 1
        assert rv["mp_campers_total"] == 1
        assert rv["mp_campers_satisfied"] == 1
        assert rv["all_campers_total"] == 1
        assert rv["all_campers_satisfied"] == 1


class TestParentParamountStats:
    """Stage 4 (#1379) hard MP constraint exposes two new keys on
    ``request_validation`` for the SolverDebug dashboard:

    - ``mp_set_entirely_impossible_count``: how many campers had MP requests
      where every one was structurally impossible (cross-session,
      unresolved name, etc.) — the hard constraint was not added for them.
    - ``mp_set_entirely_impossible_cm_ids``: the cm_id list for the same
      cohort.

    Both must be present (even when zero) so the dashboard can render the
    field without a missing-key fallback.
    """

    def _make_input(
        self,
        num_persons: int = 3,
    ) -> DirectSolverInput:
        # Single bunk — uses the fast-path solver (no grade_ratio / etc. config
        # reads) so a plain MagicMock() config_service works, matching the
        # pattern used by TestSingleBunkSatisfiedRequestsCentralization.
        bunk = DirectBunk(
            id="bunk-a",
            campminder_id=9001,
            name="G-1",
            capacity=12,
            gender="F",
            session_cm_id=1000001,
        )
        persons = [
            DirectPerson(
                campminder_person_id=1000 + i,
                first_name=f"Camper{i}",
                last_name="Test",
                grade=8,
                birthdate="2014-01-01",
                gender="F",
                session_cm_id=1000001,
            )
            for i in range(num_persons)
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=[], bunks=[bunk])

    def test_stats_includes_mp_set_entirely_impossible_count_zero_when_clean(self) -> None:
        """When no camper has an all-impossible MP set, the count is 0 and
        cm_ids is an empty list (still present, not missing)."""
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        rv = result.stats["request_validation"]
        assert rv["mp_set_entirely_impossible_count"] == 0
        assert rv["mp_set_entirely_impossible_cm_ids"] == []

    def test_stats_includes_mp_set_entirely_impossible_when_populated(self) -> None:
        """When parent_paramount marks a camper as all-MP-impossible, the
        count and cm_ids fields reflect the cohort exactly. Populates the
        field directly on self (the constraint module would do this during
        the build pass; tests bypass that pass)."""
        solver = DirectBunkingSolver(input_data=self._make_input(3), config_service=MagicMock())
        solver.mp_set_entirely_impossible.extend([1000, 1001])
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        rv = result.stats["request_validation"]
        assert rv["mp_set_entirely_impossible_count"] == 2
        assert sorted(rv["mp_set_entirely_impossible_cm_ids"]) == [1000, 1001]


class TestSingleBunkSatisfiedRequestsCentralization:
    """Single-bunk path must use shared `satisfied_request_ids_by_person` so it:

    1. Stores real PocketBase request IDs (not synthetic 'bunk_with:<id>'
       strings) — the frontend looks them up by ID.
    2. Counts NOT_BUNK_WITH satisfied requests (skipped by the hand-rolled
       BUNK_WITH-only loop) — though in a single-bunk session a NOT_BUNK_WITH
       between two co-bunked persons is *unsatisfied*, not satisfied.
    """

    def _make_input(
        self, num_persons: int = 3, capacity: int = 12, requests: list[DirectBunkRequest] | None = None
    ) -> DirectSolverInput:
        bunk = DirectBunk(
            id="bunk-1",
            campminder_id=9001,
            name="AG-1",
            capacity=capacity,
            gender="Mixed",
            session_cm_id=1000001,
        )
        persons = [
            DirectPerson(
                campminder_person_id=1000 + i,
                first_name=f"Camper{i}",
                last_name="Test",
                grade=8,
                birthdate="2014-01-01",
                gender="M" if i % 2 == 0 else "F",
                session_cm_id=1000001,
            )
            for i in range(num_persons)
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=requests or [], bunks=[bunk])

    def test_single_bunk_satisfied_uses_real_request_ids(self) -> None:
        """`satisfied_requests[person_cm_id]` values must be real PB record IDs,
        matching what the multi-bunk path emits via `satisfied_request_ids_by_person`."""
        req = DirectBunkRequest(
            id="pb_req_abc123",
            requester_person_cm_id=1000,
            requested_person_cm_id=1001,
            request_type="bunk_with",
            session_cm_id=1000001,
            year=2026,
        )
        solver = DirectBunkingSolver(
            input_data=self._make_input(num_persons=3, requests=[req]),
            config_service=MagicMock(),
        )
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert result.satisfied_requests.get(1000) == ["pb_req_abc123"]

    def test_single_bunk_satisfied_does_not_emit_synthetic_strings(self) -> None:
        """The old hand-rolled loop emitted strings like 'bunk_with:1001'.
        These must not appear in the satisfied_requests output any more."""
        req = DirectBunkRequest(
            id="pb_req_real",
            requester_person_cm_id=1000,
            requested_person_cm_id=1001,
            request_type="bunk_with",
            session_cm_id=1000001,
            year=2026,
        )
        solver = DirectBunkingSolver(
            input_data=self._make_input(num_persons=3, requests=[req]),
            config_service=MagicMock(),
        )
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        for ids in result.satisfied_requests.values():
            for rid in ids:
                assert not rid.startswith("bunk_with:"), f"synthetic ID leaked: {rid!r}"

    def test_single_bunk_not_bunk_with_between_co_bunked_is_unsatisfied(self) -> None:
        """In a single-bunk session both persons are in the same bunk, so a
        NOT_BUNK_WITH request between them is *not* satisfied. The shared
        helper handles this; the old hand-rolled loop ignored NOT_BUNK_WITH
        entirely (returning satisfied_count of 0 instead of the correct 0,
        but for the wrong reason)."""
        req = DirectBunkRequest(
            id="pb_req_not_with",
            requester_person_cm_id=1000,
            requested_person_cm_id=1001,
            request_type="not_bunk_with",
            session_cm_id=1000001,
            year=2026,
        )
        solver = DirectBunkingSolver(
            input_data=self._make_input(num_persons=3, requests=[req]),
            config_service=MagicMock(),
        )
        result = solver.solve(time_limit_seconds=10)
        assert result is not None
        assert 1000 not in result.satisfied_requests, (
            "NOT_BUNK_WITH between two persons in the same bunk must NOT be satisfied"
        )
        assert result.stats.get("satisfied_request_count") == 0


class TestUnknownConstraintBucket:
    """Constraints whose oneof type isn't in `_CONSTRAINT_TYPES` must land in an
    'unknown' bucket so `sum(breakdown.values()) == model_num_constraints` —
    otherwise OR-Tools upgrades silently shrink the displayed breakdown.
    """

    def test_unknown_constraint_lands_in_unknown_bucket(self) -> None:
        """A bare MagicMock proto with one constraint that has no `has_*`
        method matching `_CONSTRAINT_TYPES` must produce `{'unknown': 1}`."""
        proto = MagicMock()
        fake_constraint = MagicMock(spec=[])  # spec=[] → no `has_*` attrs
        proto.constraints = [fake_constraint]

        result = _count_constraint_types(proto)
        assert result.get("unknown") == 1
        assert sum(result.values()) == 1

    def test_known_and_unknown_are_both_counted(self) -> None:
        model = cp_model.CpModel()
        a = model.NewBoolVar("a")
        b = model.NewBoolVar("b")
        model.AddBoolAnd([a, b])
        # Known bool_and constraint plus a synthetic unknown one
        proto = model.Proto()
        # Wrap in MagicMock to splice in a fake constraint whose `has_*`
        # methods all return False
        fake_unknown = MagicMock(spec=[])
        constraints_list = list(proto.constraints) + [fake_unknown]

        wrapper = MagicMock()
        wrapper.constraints = constraints_list

        result = _count_constraint_types(wrapper)
        assert result.get("bool_and") == 1
        assert result.get("unknown") == 1
        assert sum(result.values()) == 2


# ──────────────────────────────────────────────────────────────────────
# Tier 1 observability metrics (Stream 2 of solver roadmap, issue #1380)
# ──────────────────────────────────────────────────────────────────────


class TestCountReifiedLinearConstraints:
    """Reified linear = linear constraint with non-empty enforcement_literal.

    Stage 4 of Stream 1 (hard MSO) cuts ~164 reified-linear constraints. We
    need this metric in `solver_runs.stats` so the simplification PR is
    visible on the dashboard.
    """

    def test_empty_model_returns_zero(self) -> None:
        from bunking.solver.observability import _count_reified_linear_constraints

        model = cp_model.CpModel()
        assert _count_reified_linear_constraints(model.Proto()) == 0

    def test_plain_linear_not_counted(self) -> None:
        from bunking.solver.observability import _count_reified_linear_constraints

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 10, "x")
        model.Add(x >= 5)  # plain linear, no enforcement_literal
        assert _count_reified_linear_constraints(model.Proto()) == 0

    def test_counts_reified_linear_constraints(self) -> None:
        from bunking.solver.observability import _count_reified_linear_constraints

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 10, "x")
        a = model.NewBoolVar("a")
        b = model.NewBoolVar("b")
        # Two reified linear: x>=5 only when a; x<=3 only when b
        model.Add(x >= 5).OnlyEnforceIf(a)
        model.Add(x <= 3).OnlyEnforceIf(b)
        # One plain linear (no enforcement) — must NOT be counted
        model.Add(x != 7)
        # One bool_and — must NOT be counted (different constraint type)
        model.AddBoolAnd([a, b])
        assert _count_reified_linear_constraints(model.Proto()) == 2


class TestBucketSoftConstraintViolations:
    """`_bucket_soft_constraint_violations` returns (fires_by_module, penalty_total_by_module).

    Fires are summed `solver.Value(var)` per module prefix; penalty totals
    are `penalty * value` per prefix. Both dicts are pre-seeded with all
    `_MODULE_LABELS` keys so missing-vs-zero is unambiguous downstream.

    Violation-name prefixes (registered in `_SOFT_CONSTRAINT_PREFIXES`):
    - `grade_ratio_<bunk>_grade_<grade>` (grade_ratio.py)
    - `level_regression_<p>_<b>`         (level_progression.py)
    - `age_spread_b<bunk>`               (age_spread.py)
    """

    def _make_var(self, name: str) -> object:
        return object()

    def _make_solver(self, value_map: dict[object, int]) -> MagicMock:
        solver = MagicMock()
        solver.Value = lambda v: value_map[v]
        return solver

    def test_solver_none_returns_zero_seeded_dicts(self) -> None:
        from bunking.solver.observability import (
            _MODULE_LABELS,
            _bucket_soft_constraint_violations,
        )

        fires, penalties = _bucket_soft_constraint_violations(None, {"grade_ratio_0_grade_5": (object(), 100)})
        assert fires == dict.fromkeys(_MODULE_LABELS, 0)
        assert penalties == dict.fromkeys(_MODULE_LABELS, 0)

    def test_empty_violations_returns_zero_seeded_dicts(self) -> None:
        from bunking.solver.observability import (
            _MODULE_LABELS,
            _bucket_soft_constraint_violations,
        )

        solver = self._make_solver({})
        fires, penalties = _bucket_soft_constraint_violations(solver, {})
        assert fires == dict.fromkeys(_MODULE_LABELS, 0)
        assert penalties == dict.fromkeys(_MODULE_LABELS, 0)

    def test_buckets_by_known_prefix_summing_fires_and_penalty(self) -> None:
        from bunking.solver.observability import _bucket_soft_constraint_violations

        v_gr1, v_gr2 = self._make_var("gr1"), self._make_var("gr2")
        v_lr1 = self._make_var("lr1")
        v_as1 = self._make_var("as1")

        violations = {
            "grade_ratio_0_grade_5": (v_gr1, 50),
            "grade_ratio_1_grade_6": (v_gr2, 50),
            "level_regression_0_0": (v_lr1, 800),
            "age_spread_b0": (v_as1, 200),
        }
        solver = self._make_solver(
            {
                v_gr1: 1,
                v_gr2: 0,
                v_lr1: 0,
                v_as1: 1,
            }
        )

        fires, penalties = _bucket_soft_constraint_violations(solver, violations)
        assert fires == {
            "grade_ratio": 1,
            "level_regression": 0,
            "age_spread": 1,
            "other": 0,
        }
        assert penalties == {
            "grade_ratio": 50,
            "level_regression": 0,
            "age_spread": 200,
            "other": 0,
        }

    def test_unknown_prefix_lands_in_other(self) -> None:
        from bunking.solver.observability import _bucket_soft_constraint_violations

        v_unknown = self._make_var("unknown")
        v_gr = self._make_var("gr")
        violations = {
            "some_future_constraint_42": (v_unknown, 17),
            "grade_ratio_0_grade_5": (v_gr, 50),
        }
        solver = self._make_solver({v_unknown: 1, v_gr: 1})

        fires, penalties = _bucket_soft_constraint_violations(solver, violations)
        assert fires["other"] == 1
        assert fires["grade_ratio"] == 1
        assert penalties["other"] == 17
        assert penalties["grade_ratio"] == 50


class TestBucketSoftConstraintViolationsCpSat:
    """End-to-end with a real CpSolver: forced BoolVars exercise the
    `solver.Value()` path and catch BoolVar/IntVar type mismatches or
    OR-Tools API drift that mocks can't see.
    """

    def test_real_solver_buckets_forced_fires_correctly(self) -> None:
        from bunking.solver.observability import _bucket_soft_constraint_violations

        model = cp_model.CpModel()
        v_lr_fire = model.NewBoolVar("level_regression_0_0")
        v_lr_off = model.NewBoolVar("level_regression_0_1")
        v_gr_fire = model.NewBoolVar("grade_ratio_0_grade_5")
        v_as_off = model.NewBoolVar("age_spread_b0")

        model.Add(v_lr_fire == 1)
        model.Add(v_lr_off == 0)
        model.Add(v_gr_fire == 1)
        model.Add(v_as_off == 0)

        solver = cp_model.CpSolver()
        status = solver.Solve(model)
        assert status in (cp_model.OPTIMAL, cp_model.FEASIBLE)

        violations = {
            "level_regression_0_0": (v_lr_fire, 800),
            "level_regression_0_1": (v_lr_off, 800),
            "grade_ratio_0_grade_5": (v_gr_fire, 50),
            "age_spread_b0": (v_as_off, 200),
        }
        fires, penalties = _bucket_soft_constraint_violations(solver, violations)

        assert fires == {
            "grade_ratio": 1,
            "level_regression": 1,
            "age_spread": 0,
            "other": 0,
        }
        assert penalties == {
            "grade_ratio": 50,
            "level_regression": 800,
            "age_spread": 0,
            "other": 0,
        }


class TestMaxLinearCoefficient:
    """Max absolute linear coefficient surfaces big-M modeling. Values >100K
    are a signal that the model has weak indicator-style constraints that
    LP relaxation can't tighten."""

    def test_empty_model_returns_zero(self) -> None:
        from bunking.solver.observability import _max_linear_coefficient

        model = cp_model.CpModel()
        assert _max_linear_coefficient(model.Proto()) == 0

    def test_finds_max_across_linear_constraints(self) -> None:
        from bunking.solver.observability import _max_linear_coefficient

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 1000, "x")
        y = model.NewIntVar(0, 1000, "y")
        model.Add(2 * x + 1000 * y <= 50_000)
        model.Add(3 * x + 7 * y >= 10)
        # Largest abs coefficient is 1000 (the 50_000 is the bound, not a coeff)
        assert _max_linear_coefficient(model.Proto()) == 1000

    def test_negative_coefficient_uses_absolute_value(self) -> None:
        from bunking.solver.observability import _max_linear_coefficient

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 100, "x")
        y = model.NewIntVar(0, 100, "y")
        model.Add(-50_000 * x + 3 * y <= 0)
        assert _max_linear_coefficient(model.Proto()) == 50_000

    def test_includes_reified_linear_constraints(self) -> None:
        from bunking.solver.observability import _max_linear_coefficient

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 100, "x")
        a = model.NewBoolVar("a")
        model.Add(250_000 * x <= 0).OnlyEnforceIf(a)
        assert _max_linear_coefficient(model.Proto()) == 250_000

    def test_ignores_non_linear_constraint_types(self) -> None:
        from bunking.solver.observability import _max_linear_coefficient

        model = cp_model.CpModel()
        a = model.NewBoolVar("a")
        b = model.NewBoolVar("b")
        model.AddBoolAnd([a, b])  # No coefficients to look at
        model.AddBoolOr([a, b])
        assert _max_linear_coefficient(model.Proto()) == 0


class TestImpossibleRequestBreakdownByReason:
    """`_validate_requests` already classifies impossible requests into three
    cases internally (target_not_in_solver / cross_session / malformed). The
    summary previously exposed only the total — now it must expose per-reason
    counts so the dashboard can show *why* requests are impossible.
    """

    def _make_input(
        self,
        persons: list[DirectPerson],
        requests: list[DirectBunkRequest],
        bunks: list[DirectBunk] | None = None,
    ) -> DirectSolverInput:
        if bunks is None:
            bunks = [
                DirectBunk(
                    id="bunk-1",
                    campminder_id=9001,
                    name="A",
                    capacity=10,
                    gender="Mixed",
                    session_cm_id=1000001,
                ),
                DirectBunk(
                    id="bunk-2",
                    campminder_id=9002,
                    name="B",
                    capacity=10,
                    gender="Mixed",
                    session_cm_id=1000002,
                ),
            ]
        return DirectSolverInput(year=2026, persons=persons, requests=requests, bunks=bunks)

    def test_summary_includes_breakdown_dict(self) -> None:
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="A",
                last_name="X",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
        ]
        input_data = self._make_input(persons, requests=[])
        solver = DirectBunkingSolver(input_data=input_data, config_service=MagicMock())
        breakdown = solver.request_validation_summary.get("impossible_by_reason")
        assert breakdown == {"material_parent": {}, "immaterial_parent": {}, "staff": {}}

    def test_target_not_in_solver_counted_in_bucket(self) -> None:
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="A",
                last_name="X",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
        ]
        request = DirectBunkRequest(
            id="req-1",
            requester_person_cm_id=1,
            requested_person_cm_id=9999,
            request_type="bunk_with",
            session_cm_id=1000001,
            year=2026,
            source_field="bunk_request_form",
        )
        input_data = self._make_input(persons, requests=[request])
        solver = DirectBunkingSolver(input_data=input_data, config_service=MagicMock())
        breakdown = solver.request_validation_summary["impossible_by_reason"]
        assert breakdown["material_parent"] == {"target_not_in_solver": 1}
        assert breakdown["immaterial_parent"] == {}
        assert breakdown["staff"] == {}

    def test_cross_session_counted_in_bucket(self) -> None:
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="A",
                last_name="X",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
            DirectPerson(
                campminder_person_id=2,
                first_name="B",
                last_name="Y",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000002,
            ),
        ]
        request = DirectBunkRequest(
            id="req-1",
            requester_person_cm_id=1,
            requested_person_cm_id=2,
            request_type="bunk_with",
            session_cm_id=1000001,
            year=2026,
            source_field="bunk_request_form",
        )
        input_data = self._make_input(persons, requests=[request])
        solver = DirectBunkingSolver(input_data=input_data, config_service=MagicMock())
        breakdown = solver.request_validation_summary["impossible_by_reason"]
        assert breakdown["material_parent"] == {"cross_session": 1}

    def test_staff_sourced_impossible_lands_in_staff_bucket(self) -> None:
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="A",
                last_name="X",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
        ]
        # not_bunk_with with no target → malformed; source_field=staff_not_bunk_with → STAFF
        request = DirectBunkRequest(
            id="req-1",
            requester_person_cm_id=1,
            requested_person_cm_id=None,
            request_type="not_bunk_with",
            session_cm_id=1000001,
            year=2026,
            source_field="staff_not_bunk_with",
        )
        input_data = self._make_input(persons, requests=[request])
        solver = DirectBunkingSolver(input_data=input_data, config_service=MagicMock())
        breakdown = solver.request_validation_summary["impossible_by_reason"]
        assert breakdown["staff"] == {"malformed": 1}
        assert breakdown["material_parent"] == {}

    def test_breakdown_total_matches_flat_count(self) -> None:
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="A",
                last_name="X",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
            DirectPerson(
                campminder_person_id=2,
                first_name="B",
                last_name="Y",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000002,
            ),
        ]
        requests = [
            DirectBunkRequest(
                id="r1",
                requester_person_cm_id=1,
                requested_person_cm_id=9999,
                request_type="bunk_with",
                session_cm_id=1000001,
                year=2026,
                source_field="bunk_request_form",
            ),
            DirectBunkRequest(
                id="r2",
                requester_person_cm_id=1,
                requested_person_cm_id=2,
                request_type="bunk_with",
                session_cm_id=1000001,
                year=2026,
                source_field="bunk_request_form",
            ),
            DirectBunkRequest(
                id="r3",
                requester_person_cm_id=1,
                requested_person_cm_id=None,
                request_type="bunk_with",
                session_cm_id=1000001,
                year=2026,
                source_field="bunk_request_form",
            ),
        ]
        input_data = self._make_input(persons, requests=requests)
        solver = DirectBunkingSolver(input_data=input_data, config_service=MagicMock())
        summary = solver.request_validation_summary
        breakdown = summary["impossible_by_reason"]
        flat_total = sum(c for reasons in breakdown.values() for c in reasons.values())
        # No Layer-2 multi-reason requests in this fixture, so the non-deduped flat total equals the impossible count exactly.
        assert flat_total == summary["impossible_requests"]
        assert summary["impossible_requests"] == 3


class TestTier1MetricsInStatsDict:
    """The 5 new Tier 1 metrics (Stream 2) must land in `solver_runs.stats`.

    `_build_stats_dict` now accepts:
    - `soft_constraint_violations`: dict — to compute soft_by_module
    - `requests_by_person`: dict — to compute request density histogram
    - `request_validation_summary`: dict — pass-through with impossible_by_reason

    And emits:
    - `num_reified_linear`: int
    - `max_linear_coefficient`: int
    - `soft_constraints_by_module`: dict[str, int]
    - `request_density_histogram_by_bucket`: dict[str, dict[int, int]]
    - request_validation.impossible_by_reason: dict[str, int]  (via existing field)
    """

    def _base_mock_solver(self) -> MagicMock:
        solver = MagicMock()
        solver.StatusName.return_value = "OPTIMAL"
        solver.ObjectiveValue.return_value = 1.0
        solver.WallTime.return_value = 0.1
        solver.UserTime.return_value = 0.1
        solver.BestObjectiveBound.return_value = 1.0
        solver.NumBranches.return_value = 0
        solver.NumConflicts.return_value = 0
        solver.NumBooleans.return_value = 0
        solver.ResponseProto.return_value = MagicMock(
            gap_integral=None,
            deterministic_time=0.0,
            num_integers=0,
            additional_solutions=[],
            solution_info="",
        )
        return solver

    def test_emits_new_tier1_keys(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        model = cp_model.CpModel()
        x = model.NewIntVar(0, 10, "x")
        a = model.NewBoolVar("a")
        model.Add(50_000 * x <= 100).OnlyEnforceIf(a)  # reified + big-M

        solver = self._base_mock_solver()
        v_gr1, v_gr2 = object(), object()
        solver.Value = lambda v, _m={v_gr1: 1, v_gr2: 1}: _m[v]
        violations = {
            "grade_ratio_0_grade_5": (v_gr1, 50),
            "grade_ratio_1_grade_6": (v_gr2, 50),
        }
        requests_by_person: dict[int, list[DirectBunkRequest]] = {
            1: [_make_req("r1", 1, "bunk_request_form")],
            2: [_make_req("r2", 2, "bunk_request_form"), _make_req("r3", 2, "bunk_request_form")],
        }
        stats = _build_stats_dict(
            solver=solver,
            status=4,  # OPTIMAL int — keep test stable across versions
            model_proto=model.Proto(),
            time_limit_seconds=60,
            num_workers=8,
            num_persons=2,
            num_bunks=1,
            num_requests=3,
            satisfied_count=0,
            soft_constraint_violations=violations,
            requests_by_person=requests_by_person,
        )

        assert stats["num_reified_linear"] == 1
        assert stats["max_linear_coefficient"] == 50_000
        assert stats["soft_constraints_by_module"] == {
            "grade_ratio": 2,
            "level_regression": 0,
            "age_spread": 0,
            "other": 0,
        }
        assert stats["soft_constraint_penalty_by_module"] == {
            "grade_ratio": 100,
            "level_regression": 0,
            "age_spread": 0,
            "other": 0,
        }
        assert stats["request_density_histogram_by_bucket"] == {
            "material_parent": {1: 1, 2: 1},
            "immaterial_parent": {},
            "staff": {},
        }


class TestTier2MetricsInStatsDict:
    """The 9 Tier 2 keys (Stream 2 Phase 2) must land in `solver_runs.stats`.

    `_build_stats_dict` accepts `objective_trajectory`, `bound_trajectory`,
    `bound_trajectory_truncated`; emits the trajectories raw plus `lp_root_gap`,
    `presolve_compression_ratio`, `presolve_booleans_pre`, and the three
    derived plateau scalars.
    """

    def _base_mock_solver(self) -> MagicMock:
        solver = MagicMock()
        solver.StatusName.return_value = "FEASIBLE"
        solver.ObjectiveValue.return_value = 600.0
        solver.WallTime.return_value = 60.0
        solver.UserTime.return_value = 60.0
        solver.BestObjectiveBound.return_value = 700.0
        solver.NumBranches.return_value = 0
        solver.NumConflicts.return_value = 0
        solver.NumBooleans.return_value = 2
        solver.ResponseProto.return_value = MagicMock(
            gap_integral=None,
            deterministic_time=0.0,
            num_integers=0,
            additional_solutions=[],
            solution_info="",
        )
        return solver

    def test_emits_tier2_keys_with_populated_trajectories(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        model = cp_model.CpModel()
        model.NewBoolVar("a")
        model.NewBoolVar("b")
        model.NewBoolVar("c")  # 3 pre-presolve booleans

        obj_traj = [
            {"t": 1.0, "objective": 500.0, "bound": 900.0},
            {"t": 5.0, "objective": 600.0, "bound": 850.0},
        ]
        bnd_traj = [{"t": 0.5, "bound": 1000.0}, {"t": 60.0, "bound": 700.0}]

        stats = _build_stats_dict(
            solver=self._base_mock_solver(),
            status=2,
            model_proto=model.Proto(),
            time_limit_seconds=600,
            num_workers=8,
            num_persons=2,
            num_bunks=2,
            num_requests=3,
            satisfied_count=2,
            objective_trajectory=obj_traj,
            bound_trajectory=bnd_traj,
            bound_trajectory_truncated=False,
            objective_trajectory_truncated=True,
        )

        assert stats["objective_trajectory"] == obj_traj
        assert stats["bound_trajectory"] == bnd_traj
        assert stats["bound_trajectory_truncated"] is False
        assert stats["objective_trajectory_truncated"] is True
        # _compute_optimality_gap(600, 1000) = |600-1000| / max(600,1) = 0.666...
        assert stats["lp_root_gap"] == abs(600.0 - 1000.0) / 600.0
        assert stats["presolve_compression_ratio"] == 2 / 3
        assert stats["presolve_booleans_pre"] == 3
        assert stats["objective_plateau_time"] == 5.0
        assert stats["bound_gain_after_plateau"] == 150.0  # abs(700 - 850)
        assert stats["time_to_first_solution"] == 1.0

    def test_emits_tier2_keys_with_empty_trajectories(self) -> None:
        from bunking.solver.observability import _build_stats_dict

        model = cp_model.CpModel()
        model.NewIntVar(0, 10, "x")  # no booleans

        stats = _build_stats_dict(
            solver=self._base_mock_solver(),
            status=2,
            model_proto=model.Proto(),
            time_limit_seconds=600,
            num_workers=8,
            num_persons=1,
            num_bunks=1,
            num_requests=1,
            satisfied_count=1,
        )

        assert stats["objective_trajectory"] == []
        assert stats["bound_trajectory"] == []
        assert stats["bound_trajectory_truncated"] is False
        assert stats["objective_trajectory_truncated"] is False
        assert stats["lp_root_gap"] is None
        assert stats["presolve_compression_ratio"] is None
        assert stats["presolve_booleans_pre"] == 0
        assert stats["objective_plateau_time"] is None
        assert stats["bound_gain_after_plateau"] is None
        assert stats["time_to_first_solution"] is None


class TestMaterialOnlyStatsAggregates:
    """Stats total_requests and satisfied_request_count must be material-only.

    Immaterial (socialize_with) requests are still run through CP-SAT but
    must NOT inflate the user-facing counters that drive the solver-finish
    quick popup.  Group 65 #1539.
    """

    def _make_input(
        self,
        requests: list[DirectBunkRequest],
        num_persons: int = 20,
    ) -> DirectSolverInput:
        """Two bunks (capacity 12 each), N same-session same-gender campers.

        Default 20 persons → 10/bunk → satisfies MIN_BUNK_OCCUPANCY=8.
        """
        bunks = [
            DirectBunk(
                id=f"bunk-{i}",
                campminder_id=9000 + i,
                name=f"Cabin-{i}",
                capacity=12,
                gender="M",
                session_cm_id=1000001,
            )
            for i in range(2)
        ]
        persons = [
            DirectPerson(
                campminder_person_id=1000 + i,
                first_name=f"Camper{i}",
                last_name="Test",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            )
            for i in range(num_persons)
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=requests, bunks=bunks)

    def test_total_requests_excludes_socialize_with(self) -> None:
        """total_requests counts only COUNTED (material + staff) requests.

        Input: 1 bunk_with (MATERIAL_PARENT, counted) + 1 socialize_with
        (IMMATERIAL_PARENT, not counted).  Expected: total_requests == 1.
        """
        from unittest.mock import MagicMock

        requests = [
            DirectBunkRequest(
                id="req-bunk-with",
                requester_person_cm_id=1000,
                requested_person_cm_id=1001,
                request_type="bunk_with",
                source_field="bunk_request_form",
                status="resolved",
                priority=4,
                session_cm_id=1000001,
                year=2026,
            ),
            DirectBunkRequest(
                id="req-socialize",
                requester_person_cm_id=1002,
                requested_person_cm_id=1003,
                request_type="bunk_with",
                source_field="socialize_with",
                status="resolved",
                priority=4,
                session_cm_id=1000001,
                year=2026,
            ),
        ]
        cfg = MagicMock()
        cfg.get_constraint.side_effect = lambda ct, p, default=None: (
            2 if ct == "grade_spread" and p == "max_spread" else (default if default is not None else 0)
        )
        cfg.get_int.side_effect = lambda k, default=None: default if default is not None else 0
        cfg.get_float.side_effect = lambda k, default=None: default if default is not None else 0.0
        cfg.get_str.side_effect = lambda k, default=None: (
            "hard" if "grade_spread.mode" in k else (default if default is not None else "")
        )
        cfg.get_bool.side_effect = lambda k, default=None: default if default is not None else False
        cfg.get_priority.side_effect = lambda *a: 4
        cfg.get_soft_constraint_weight.side_effect = lambda *a: 0

        solver = DirectBunkingSolver(
            input_data=self._make_input(requests),
            config_service=cfg,
        )
        result = solver.solve(time_limit_seconds=10)

        assert result is not None
        # Only bunk_with is material; socialize_with must be excluded from total.
        assert result.stats["total_requests"] == 1

    def test_satisfied_count_excludes_socialize_with(self) -> None:
        """satisfied_request_count counts only satisfied COUNTED requests.

        With two persons in a 2-bunk session, the bunk_with between them is
        satisfied iff they land in the same bunk; the socialize_with between
        the other two must not inflate the satisfied count regardless of
        placement.  We assert the satisfied count is <= 1 (can't exceed the
        one material request in the input).
        """
        from unittest.mock import MagicMock

        requests = [
            DirectBunkRequest(
                id="req-bunk-with",
                requester_person_cm_id=1000,
                requested_person_cm_id=1001,
                request_type="bunk_with",
                source_field="bunk_request_form",
                status="resolved",
                priority=4,
                session_cm_id=1000001,
                year=2026,
            ),
            DirectBunkRequest(
                id="req-socialize",
                requester_person_cm_id=1002,
                requested_person_cm_id=1003,
                request_type="bunk_with",
                source_field="socialize_with",
                status="resolved",
                priority=4,
                session_cm_id=1000001,
                year=2026,
            ),
        ]
        cfg = MagicMock()
        cfg.get_constraint.side_effect = lambda ct, p, default=None: (
            2 if ct == "grade_spread" and p == "max_spread" else (default if default is not None else 0)
        )
        cfg.get_int.side_effect = lambda k, default=None: default if default is not None else 0
        cfg.get_float.side_effect = lambda k, default=None: default if default is not None else 0.0
        cfg.get_str.side_effect = lambda k, default=None: (
            "hard" if "grade_spread.mode" in k else (default if default is not None else "")
        )
        cfg.get_bool.side_effect = lambda k, default=None: default if default is not None else False
        cfg.get_priority.side_effect = lambda *a: 4
        cfg.get_soft_constraint_weight.side_effect = lambda *a: 0

        solver = DirectBunkingSolver(
            input_data=self._make_input(requests),
            config_service=cfg,
        )
        result = solver.solve(time_limit_seconds=10)

        assert result is not None
        # satisfied_request_count must never exceed the 1 material request.
        assert result.stats["satisfied_request_count"] <= 1

    @pytest.mark.parametrize("locked", [[], [0], [0, 1]], ids=["nothing locked", "one cabin locked", "both locked"])
    def test_the_same_board_gives_the_same_figures_however_many_cabins_are_locked(self, locked: list[int]) -> None:
        """A run with one open cabin, or none, solves no model. Its figures leave out the same wishes as any other."""
        rosters = [list(range(1000, 1008)), list(range(1008, 1016))]

        def wish(number: int, requester: int, friend: int, source_field: str) -> DirectBunkRequest:
            return DirectBunkRequest(
                id=f"req-{number}",
                requester_person_cm_id=requester,
                requested_person_cm_id=friend,
                request_type="bunk_with",
                source_field=source_field,
                status="resolved",
                priority=4,
                session_cm_id=1000001,
                year=2026,
            )

        input_data = self._make_input(
            [
                wish(1, 1000, 1001, "bunk_request_form"),
                wish(2, 1008, 1009, "bunk_request_form"),
                wish(3, 1002, 1003, "socialize_with"),
                wish(4, 1010, 1011, "socialize_with"),
            ],
            num_persons=16,
        )
        input_data.locked_bunks = {9000 + i: rosters[i] for i in locked}
        cfg = MagicMock()
        cfg.get_constraint.side_effect = lambda _type, _name, default=None: default or 2
        for read, fallback in ((cfg.get_int, 0), (cfg.get_float, 0.0), (cfg.get_str, "hard"), (cfg.get_bool, False)):
            read.side_effect = lambda _key, default=None, fallback=fallback: fallback if default is None else default
        cfg.get_priority.return_value = 4
        cfg.get_soft_constraint_weight.return_value = 0

        result = DirectBunkingSolver(input_data=input_data, config_service=cfg).solve(time_limit_seconds=5)

        assert result is not None
        assert (result.stats["satisfied_request_count"], result.stats["total_requests"]) == (2, 2)


class TestRequestValidationSummaryMaterialOnly:
    """Group 65 #1539 — popup-visible request_validation_summary aggregates
    exclude IMMATERIAL_PARENT (socialize_with).

    solver-debug-only fields (mp_*, all_*, unsatisfied_*) at the finalization
    site (direct_solver.py:1084-1177) are out of scope for this filter.

    Fixture:
    - Person 1 (session 1000001) has 2 bunk_with requests → MATERIAL_PARENT
      - req-m1: requests person 2 (same session) — possible
      - req-m2: requests person 99 (not in solver) — impossible (target_not_in_solver)
    - Person 3 (session 1000001) has 1 socialize_with request → IMMATERIAL_PARENT
      - req-i1: requests person 4 (session 1000002, cross-session) — impossible

    Expected:
    - total_requests == 2 (only the 2 bunk_with; socialize_with excluded)
    - possible_requests == 1 (1 material possible)
    - impossible_requests == 1 (only the material-impossible; socialize_with excluded)
    - affected_campers == 1 (only person 1, not person 3)
    - impossible_by_reason does not contain counts under "immaterial_parent" key
      (it may be present as an empty dict, but must have no reason counts)
    """

    def _make_input(self) -> DirectSolverInput:
        bunks = [
            DirectBunk(
                id="bunk-1",
                campminder_id=9001,
                name="A",
                capacity=10,
                gender="Mixed",
                session_cm_id=1000001,
            ),
            DirectBunk(
                id="bunk-2",
                campminder_id=9002,
                name="B",
                capacity=10,
                gender="Mixed",
                session_cm_id=1000002,
            ),
        ]
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="Emma",
                last_name="Johnson",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
            DirectPerson(
                campminder_person_id=2,
                first_name="Liam",
                last_name="Garcia",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
            DirectPerson(
                campminder_person_id=3,
                first_name="Olivia",
                last_name="Chen",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
            DirectPerson(
                campminder_person_id=4,
                first_name="Riley",
                last_name="Sam",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000002,
            ),
        ]
        requests = [
            # MATERIAL_PARENT — possible (requestee in same session)
            DirectBunkRequest(
                id="req-m1",
                requester_person_cm_id=1,
                requested_person_cm_id=2,
                request_type="bunk_with",
                source_field="bunk_request_form",
                session_cm_id=1000001,
                year=2026,
            ),
            # MATERIAL_PARENT — impossible (requestee not in solver)
            DirectBunkRequest(
                id="req-m2",
                requester_person_cm_id=1,
                requested_person_cm_id=99,
                request_type="bunk_with",
                source_field="bunk_request_form",
                session_cm_id=1000001,
                year=2026,
            ),
            # IMMATERIAL_PARENT — impossible (requestee in different session)
            DirectBunkRequest(
                id="req-i1",
                requester_person_cm_id=3,
                requested_person_cm_id=4,
                request_type="bunk_with",
                source_field="socialize_with",
                session_cm_id=1000001,
                year=2026,
            ),
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=requests, bunks=bunks)

    def test_total_requests_excludes_immaterial(self) -> None:
        """total_requests == 2 (2 bunk_with material), not 3."""
        from unittest.mock import MagicMock

        solver = DirectBunkingSolver(input_data=self._make_input(), config_service=MagicMock())
        assert solver.request_validation_summary["total_requests"] == 2

    def test_impossible_requests_excludes_immaterial(self) -> None:
        """impossible_requests == 1 (only req-m2 is material-impossible), not 2."""
        from unittest.mock import MagicMock

        solver = DirectBunkingSolver(input_data=self._make_input(), config_service=MagicMock())
        assert solver.request_validation_summary["impossible_requests"] == 1

    def test_possible_requests_excludes_immaterial(self) -> None:
        """possible_requests == total_requests - material_impossible == 2 - 1 == 1."""
        from unittest.mock import MagicMock

        solver = DirectBunkingSolver(input_data=self._make_input(), config_service=MagicMock())
        assert solver.request_validation_summary["possible_requests"] == 1

    def test_affected_campers_excludes_immaterial(self) -> None:
        """affected_campers == 1 (only person 1 has material-impossible requests)."""
        from unittest.mock import MagicMock

        solver = DirectBunkingSolver(input_data=self._make_input(), config_service=MagicMock())
        assert solver.request_validation_summary["affected_campers"] == 1

    def test_impossible_by_reason_has_no_immaterial_counts(self) -> None:
        """immaterial_parent bucket in impossible_by_reason must be empty."""
        from unittest.mock import MagicMock

        solver = DirectBunkingSolver(input_data=self._make_input(), config_service=MagicMock())
        by_reason = solver.request_validation_summary["impossible_by_reason"]
        # immaterial_parent bucket may be present but must have no reason codes
        immaterial_counts = by_reason.get("immaterial_parent", {})
        assert immaterial_counts == {}, (
            f"impossible_by_reason['immaterial_parent'] should be empty, got {immaterial_counts!r}"
        )


class TestRequestValidationSummaryMultiReasonDedup:
    """Group 65 #1549 — a material request impossible for >1 reason appears once
    per reason in report.flat (Layer 2 records every overlapping blocker, see
    impossibility.py). The material impossible/possible counts must dedup by
    request_id, matching validate_impossibility's own total_impossible dedup.
    Counting flat rows directly double-counts and can drive possible_requests
    negative.

    Fixture: 1 material bunk_with request (req-multi) made impossible for two
    reasons via an injected impossibility report (cross_gender + grade_distant).
    """

    def _make_input(self) -> DirectSolverInput:
        bunk = DirectBunk(
            id="bunk-1",
            campminder_id=9001,
            name="A",
            capacity=10,
            gender="Mixed",
            session_cm_id=1000001,
        )
        persons = [
            DirectPerson(
                campminder_person_id=1,
                first_name="Emma",
                last_name="Johnson",
                grade=8,
                birthdate="2014-01-01",
                gender="F",
                session_cm_id=1000001,
            ),
            DirectPerson(
                campminder_person_id=2,
                first_name="Liam",
                last_name="Garcia",
                grade=8,
                birthdate="2014-01-01",
                gender="M",
                session_cm_id=1000001,
            ),
        ]
        requests = [
            DirectBunkRequest(
                id="req-multi",
                requester_person_cm_id=1,
                requested_person_cm_id=2,
                request_type="bunk_with",
                source_field="bunk_request_form",
                session_cm_id=1000001,
                year=2026,
            ),
        ]
        return DirectSolverInput(year=2026, persons=persons, requests=requests, bunks=[bunk])

    def _multi_reason_report(self) -> ImpossibilityReport:
        requester = {"cm_id": 1, "name": "Emma Johnson", "grade": 8, "gender": "F"}
        requestee = {"cm_id": 2, "name": "Liam Garcia", "grade": 8, "gender": "M"}
        items = [
            ImpossibleItem(
                request_id="req-multi",
                reason_code=code,
                reason_message="…",
                request_type="bunk_with",
                requester=requester,
                requestee=requestee,
                detail={},
                bucket="material_parent",
            )
            for code in ("cross_gender", "grade_distant")
        ]
        return ImpossibilityReport(
            total_impossible=1,  # validate_impossibility dedups by request_id
            affected_campers=1,
            by_reason={"cross_gender": [items[0]], "grade_distant": [items[1]]},
            flat=items,
            by_bucket_count={"material_parent": 1},
        )

    def test_multi_reason_request_counted_once(self) -> None:
        from unittest.mock import MagicMock

        solver = DirectBunkingSolver(
            input_data=self._make_input(),
            config_service=MagicMock(),
            impossibility_report=self._multi_reason_report(),
        )
        summary = solver.request_validation_summary
        assert summary["total_requests"] == 1
        assert summary["impossible_requests"] == 1, (
            f"multi-reason request double-counted: {summary['impossible_requests']}"
        )
        assert summary["possible_requests"] == 0, f"possible_requests went negative: {summary['possible_requests']}"
        assert summary["affected_campers"] == 1
