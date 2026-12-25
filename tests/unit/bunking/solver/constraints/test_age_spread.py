"""
Unit tests for age spread constraints.

Phase 2 shape (post soft→hard collapse):
- Hard constraint: ``spread <= MAX_AGE_SPREAD_MONTHS`` per non-AG bunk. Solver
  is INFEASIBLE if two campers >24mo apart are forced into the same bunk.
- Preferred bonus (soft): bunks with spread <= ``PREFERRED_AGE_SPREAD_MONTHS``
  earn ``constraint.age_spread.preferred_bonus`` in the objective. Disabled
  when the configured bonus weight is 0.

The pre-Phase-2 ``excess_spread`` / ``has_violation`` machinery is gone —
``soft_constraint_violations`` no longer contains any ``age_spread_*`` keys.
"""

from datetime import UTC, datetime

from ortools.sat.python import cp_model

from bunking.models_v2 import DirectPerson
from bunking.solver.constraints.age_spread import add_age_spread_constraints

from ..conftest import (
    build_solver_context,
    create_bunk,
    create_person,
    is_optimal_or_feasible,
)


def _person_with_age_months(cm_id: int, total_months: int, gender: str = "M") -> DirectPerson:
    """Create a test person whose age converts to exactly total_months."""
    today = datetime.now(tz=UTC)
    birth_year = today.year - (total_months // 12)
    birth_month = today.month - (total_months % 12)
    if birth_month <= 0:
        birth_month += 12
        birth_year -= 1
    birth_day = min(today.day, 28)
    birthdate = f"{birth_year:04d}-{birth_month:02d}-{birth_day:02d}"

    return create_person(
        cm_id=cm_id,
        first_name=f"Camper{cm_id}",
        last_name="Test",
        gender=gender,
        grade=5,
        birthdate=birthdate,
    )


class TestHard24moConstraint:
    """The hard cap: solver is INFEASIBLE if forced over the 24mo threshold."""

    def test_spread_at_24mo_boundary_is_feasible(self):
        """Spread of exactly 24mo is allowed (boundary inclusive)."""
        campers = [
            _person_with_age_months(1001, 144),  # 12y 0m
            _person_with_age_months(1002, 168),  # 14y 0m  → 24mo spread
        ]
        bunk = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # Force both campers into the same bunk
        ctx.model.Add(ctx.assignments[(0, 0)] == 1)
        ctx.model.Add(ctx.assignments[(1, 0)] == 1)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        assert is_optimal_or_feasible(status)

    def test_spread_over_24mo_with_forced_assignment_is_infeasible(self):
        """Two campers 25mo apart cannot share a non-edge (middle) bunk."""
        campers = [
            _person_with_age_months(1001, 144),  # 12y 0m
            _person_with_age_months(1002, 169),  # 14y 1m  → 25mo spread
        ]
        # Three bunks so B-5 is the middle (non-edge) bunk — hard cap applies there.
        bunk_low = create_bunk(cm_id=2001, name="B-3", gender="M", capacity=12)
        bunk_mid = create_bunk(cm_id=2002, name="B-5", gender="M", capacity=12)
        bunk_high = create_bunk(cm_id=2003, name="B-7", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk_low, bunk_mid, bunk_high],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # Force both campers into B-5 (bunk_idx=1 after sorting bunks by cm_id).
        ctx.model.Add(ctx.assignments[(0, 1)] == 1)
        ctx.model.Add(ctx.assignments[(1, 1)] == 1)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        assert status == cp_model.INFEASIBLE

    def test_no_age_spread_entries_in_soft_violations(self):
        """The soft penalty path is deleted — no `age_spread_*` violation keys."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 156),  # 12mo spread (well within)
        ]
        bunk = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)

        age_spread_violation_keys = [k for k in ctx.soft_constraint_violations if "age_spread" in k]
        assert age_spread_violation_keys == []

    def test_skips_ag_bunks(self):
        """AG bunks are exempt from the hard cap (existing behavior)."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 200),  # 56mo spread, would normally bind
        ]
        # AG bunks identified by name containing "AG"; gender-mixed is fine here.
        bunk = create_bunk(cm_id=2001, name="AG-1", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        ctx.model.Add(ctx.assignments[(0, 0)] == 1)
        ctx.model.Add(ctx.assignments[(1, 0)] == 1)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        # AG bunk → no constraint → feasible
        assert is_optimal_or_feasible(status)


class TestPreferred18moBonus:
    """The preferred-bonus path: bunks with spread <= 18mo earn the configured bonus."""

    def test_tight_cabin_earns_bonus_when_spread_within_18mo(self):
        """A cabin with <=18mo spread gets a preferred-bonus entry that resolves to 1."""
        # Spread = 10mo (well within 18mo preferred)
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 150),
            _person_with_age_months(1003, 154),
        ]
        bunk = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)
        assert is_optimal_or_feasible(status)

        bunk_bonuses = {k: v for k, v in ctx.soft_constraint_bonuses.items() if "age_spread_preferred" in k}
        assert len(bunk_bonuses) == 1
        for key, (var, weight) in bunk_bonuses.items():
            assert solver.Value(var) == 1, f"Expected bonus active for {key} (10mo <= 18mo)"
            assert weight == 500

    def test_spread_between_18mo_and_24mo_earns_no_bonus(self):
        """A cabin with 18mo < spread <= 24mo: feasible (hard) but no bonus."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 164),  # 20mo spread → between 18 and 24
        ]
        bunk = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        ctx.model.Add(ctx.assignments[(0, 0)] == 1)
        ctx.model.Add(ctx.assignments[(1, 0)] == 1)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)
        assert is_optimal_or_feasible(status)

        for key, (var, _weight) in ctx.soft_constraint_bonuses.items():
            if "age_spread_preferred" in key:
                assert solver.Value(var) == 0, f"Expected no bonus for {key} (20mo > 18mo)"

    def test_preferred_bonus_disabled_when_bonus_zero(self):
        """When ``preferred_bonus=0``, no bonus entries are created."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 150),
        ]
        bunk = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 0},
        )

        add_age_spread_constraints(ctx)

        preferred_bonuses = [k for k in ctx.soft_constraint_bonuses if "age_spread_preferred" in k]
        assert preferred_bonuses == []

    def test_two_cabins_tighter_cabin_gets_bonus_wider_does_not(self):
        """With two bunks of different age spreads, only the tight one earns the bonus."""
        bunk_a = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=2)
        bunk_b = create_bunk(cm_id=2002, name="B-2", gender="M", capacity=2)

        campers = [
            _person_with_age_months(1001, 144),  # 12y 0m → bunk A
            _person_with_age_months(1002, 152),  # 12y 8m → bunk A  (8mo spread)
            _person_with_age_months(1003, 156),  # 13y 0m → bunk B
            _person_with_age_months(1004, 176),  # 14y 8m → bunk B (20mo spread > 18mo preferred)
        ]

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk_a, bunk_b],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)

        from bunking.solver.constraints.cabin_capacity import add_cabin_capacity_constraints

        add_cabin_capacity_constraints(ctx)

        # Maximise bonuses
        objective_terms = [weight * var for var, weight in ctx.soft_constraint_bonuses.values()]
        if objective_terms:
            ctx.model.Maximize(sum(objective_terms))

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)
        assert is_optimal_or_feasible(status)

        preferred_bonuses = {k: v for k, v in ctx.soft_constraint_bonuses.items() if "age_spread_preferred" in k}
        assert len(preferred_bonuses) == 2  # one per non-AG bunk

        active_bonuses = sum(1 for var, _w in preferred_bonuses.values() if solver.Value(var) == 1)
        # Only the tight cabin (8mo) earns the bonus; the loose one (20mo) does not.
        assert active_bonuses == 1, f"Expected exactly 1 bunk to earn preferred bonus, got {active_bonuses}"

    def test_empty_bunk_does_not_claim_preferred_bonus(self):
        """Unused bunks must not claim the preferred-age bonus.

        Without a bunk-used gate, an empty bunk's ``min_age_in_bunk`` and
        ``max_age_in_bunk`` IntVars are unconstrained (no camper triggers the
        ``OnlyEnforceIf(is_in_bunk)`` bounds), so the solver picks
        ``spread = 0 <= PREFERRED_AGE_SPREAD_MONTHS`` and the bonus fires for
        free — skewing the objective.
        """
        bunk_a = create_bunk(cm_id=2001, name="B-1", gender="M", capacity=12)
        bunk_b = create_bunk(cm_id=2002, name="B-2", gender="M", capacity=12)

        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 150),
        ]

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk_a, bunk_b],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # Force all campers into B-2 (bunk_idx=1); B-1 (bunk_idx=0) stays empty.
        ctx.model.Add(ctx.assignments[(0, 1)] == 1)
        ctx.model.Add(ctx.assignments[(1, 1)] == 1)

        # Maximize bonuses so the solver claims every bonus it can.
        objective_terms = [weight * var for var, weight in ctx.soft_constraint_bonuses.values()]
        if objective_terms:
            ctx.model.Maximize(sum(objective_terms))

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)
        assert is_optimal_or_feasible(status)

        empty_var, _ = ctx.soft_constraint_bonuses["age_spread_preferred_b0"]
        assert solver.Value(empty_var) == 0, (
            "Empty bunk must not claim preferred-age bonus when no campers are assigned"
        )
        occupied_var, _ = ctx.soft_constraint_bonuses["age_spread_preferred_b1"]
        assert solver.Value(occupied_var) == 1, "Occupied tight bunk should still claim the preferred-age bonus"


class TestEdgeBunkCarveOut:
    """Edge bunks (lowest/highest level per gender+session) get a soft escape hatch
    instead of the hard 24mo cap. Middle bunks are unchanged."""

    def test_high_edge_bunk_overflow_is_feasible(self):
        """A high-edge bunk can exceed 24mo when forced — escape hatch activates."""
        campers = [
            _person_with_age_months(1001, 144),  # 12y 0m
            _person_with_age_months(1002, 169),  # 14y 1m  → 25mo spread
        ]
        bunk_low = create_bunk(cm_id=2001, name="B-3", gender="M", capacity=12)
        bunk_mid = create_bunk(cm_id=2002, name="B-5", gender="M", capacity=12)
        bunk_high = create_bunk(cm_id=2003, name="B-7", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk_low, bunk_mid, bunk_high],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # Force both campers into B-7 (bunk_idx=2 after sorting by cm_id).
        ctx.model.Add(ctx.assignments[(0, 2)] == 1)
        ctx.model.Add(ctx.assignments[(1, 2)] == 1)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        assert is_optimal_or_feasible(status), "Edge bunk should allow >24mo overflow"
        # The overflow bool must be True — it's the only way to be feasible here.
        assert "edge_age_overflow_b2" in ctx.soft_constraint_violations
        overflow_var, penalty = ctx.soft_constraint_violations["edge_age_overflow_b2"]
        assert solver.Value(overflow_var) == 1, "Overflow bool should be True when forced"
        assert penalty == 15_000

    def test_middle_bunk_overflow_still_infeasible(self):
        """Middle bunk retains the hard 24mo cap — no escape hatch."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 169),  # 25mo spread
        ]
        bunk_low = create_bunk(cm_id=2001, name="B-3", gender="M", capacity=12)
        bunk_mid = create_bunk(cm_id=2002, name="B-5", gender="M", capacity=12)
        bunk_high = create_bunk(cm_id=2003, name="B-7", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk_low, bunk_mid, bunk_high],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # Force into B-5 (middle, bunk_idx=1).
        ctx.model.Add(ctx.assignments[(0, 1)] == 1)
        ctx.model.Add(ctx.assignments[(1, 1)] == 1)

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        assert status == cp_model.INFEASIBLE, "Middle bunk must never allow >24mo spread"

    def test_high_edge_bunk_no_overflow_when_within_cap(self):
        """Edge bunk with ≤24mo spread keeps overflow bool False (no penalty paid)."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 164),  # 20mo spread — within cap
        ]
        bunk_low = create_bunk(cm_id=2001, name="B-3", gender="M", capacity=12)
        bunk_mid = create_bunk(cm_id=2002, name="B-5", gender="M", capacity=12)
        bunk_high = create_bunk(cm_id=2003, name="B-7", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[bunk_low, bunk_mid, bunk_high],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # Force into B-7 (highest, bunk_idx=2).
        ctx.model.Add(ctx.assignments[(0, 2)] == 1)
        ctx.model.Add(ctx.assignments[(1, 2)] == 1)
        # Minimize violations so solver prefers overflow=False when spread is within cap.
        # soft_constraint_violations values are (BoolVar, int) tuples.
        violation_terms = [weight * var for var, weight in ctx.soft_constraint_violations.values()]
        if violation_terms:
            ctx.model.Minimize(sum(violation_terms))

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        assert is_optimal_or_feasible(status)
        assert "edge_age_overflow_b2" in ctx.soft_constraint_violations
        overflow_var, _ = ctx.soft_constraint_violations["edge_age_overflow_b2"]
        assert solver.Value(overflow_var) == 0, "Overflow bool must stay False when spread is within cap"

    def test_only_bunk_for_session_is_edge(self):
        """A session with a single bunk per gender is treated as edge — escape hatch applies."""
        campers = [
            _person_with_age_months(1001, 144),
            _person_with_age_months(1002, 169),  # 25mo spread
        ]
        sole_bunk = create_bunk(cm_id=2001, name="B-5", gender="M", capacity=12)

        ctx = build_solver_context(
            persons=campers,
            bunks=[sole_bunk],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )

        add_age_spread_constraints(ctx)
        # No need to force assignments — only one bunk exists.

        solver = cp_model.CpSolver()
        status = solver.Solve(ctx.model)

        assert is_optimal_or_feasible(status), "Sole bunk is an edge bunk; >24mo should be allowed"
        assert "edge_age_overflow_b0" in ctx.soft_constraint_violations
        overflow_var, _ = ctx.soft_constraint_violations["edge_age_overflow_b0"]
        assert solver.Value(overflow_var) == 1


class TestNoBirthdate:
    """A camper with no birthdate has no age, so the 24-month cap leaves them out (owner, 2026-12-23).

    Read as age 0, they could share a middle cabin with nobody.
    """

    @staticmethod
    def _solve_in_middle_bunk(ages: list[int | None], missing: str = "") -> int:
        """Force one camper per entry (months, or None for no birthdate) into B-5, the middle of three cabins."""
        campers = [
            _person_with_age_months(1001 + i, months)
            if months is not None
            else create_person(1001 + i, "Vikram", "Igwe", "M", 5, birthdate=missing)
            for i, months in enumerate(ages)
        ]
        ctx = build_solver_context(
            persons=campers,
            bunks=[create_bunk(cm_id=2000 + i, name=f"B-{3 + 2 * i}", gender="M", capacity=12) for i in range(3)],
            config_overrides={"constraint.age_spread.preferred_bonus": 500},
        )
        add_age_spread_constraints(ctx)
        for person_idx in range(len(campers)):
            ctx.model.Add(ctx.assignments[(person_idx, 1)] == 1)
        return int(cp_model.CpSolver().Solve(ctx.model))

    def test_they_can_share_a_middle_cabin(self):
        assert is_optimal_or_feasible(self._solve_in_middle_bunk([144, 150, None]))

    def test_the_cap_still_holds_for_the_rest_of_the_cabin(self):
        assert self._solve_in_middle_bunk([144, 169, None]) == cp_model.INFEASIBLE

    def test_a_session_where_nobody_has_one_still_solves(self):
        assert is_optimal_or_feasible(self._solve_in_middle_bunk([None, None]))

    def test_an_unreadable_birthdate_is_no_birthdate(self):
        """Check Bunking lists that camper as having none; the solve must leave them out too, not fail."""
        assert is_optimal_or_feasible(self._solve_in_middle_bunk([144, 150, None], missing="not a date"))
