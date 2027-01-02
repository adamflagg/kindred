"""
Base types and context for constraint builders.

Provides the SolverContext dataclass that holds all state needed by constraint modules.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Protocol

from ortools.sat.python import cp_model

if TYPE_CHECKING:
    from bunking.config import ConfigLoader
    from bunking.models_v2 import DirectBunk, DirectBunkRequest, DirectPerson, DirectSolverInput
    from bunking.solver.logging import ConstraintLogger


@dataclass
class SolverContext:
    """
    Shared context passed to all constraint builders.

    This encapsulates all the solver state that constraint modules need to add
    their constraints to the model.
    """

    # Core CP-SAT model
    model: cp_model.CpModel

    # Decision variables
    # assignments[(person_idx, bunk_idx)] = BoolVar (1 if person in bunk)
    assignments: dict[tuple[int, int], cp_model.IntVar]
    # person_bunk_assignment[person_idx] = IntVar (which bunk index)
    person_bunk_assignment: dict[int, cp_model.IntVar]

    # Person data
    person_ids: list[int]  # Sorted list of person CampMinder IDs
    person_idx_map: dict[int, int]  # cm_id -> idx
    persons: list[DirectPerson]  # Person objects (from input.persons)
    person_by_cm_id: dict[int, DirectPerson]  # cm_id -> DirectPerson

    # Bunk data
    bunks: list[DirectBunk]  # Sorted bunk objects
    bunk_idx_map: dict[int, int]  # cm_id -> idx

    # Request data
    requests_by_person: dict[int, list[DirectBunkRequest]]  # cm_id -> requests
    possible_requests: dict[int, list[DirectBunkRequest]]  # cm_id -> satisfiable requests
    impossible_requests: dict[int, list[DirectBunkRequest]]  # cm_id -> unsatisfiable requests

    # Full input data (for complex constraints that need more context)
    input: DirectSolverInput

    # Configuration service
    config: ConfigLoader

    # Logging
    constraint_logger: ConstraintLogger

    # Debug settings
    debug_constraints: dict[str, bool] = field(default_factory=dict)

    # Soft constraint tracking
    soft_constraint_violations: dict[str, Any] = field(default_factory=dict)
    # Soft constraint bonuses (inverse of violations — reward good configurations)
    # Keys map to (IntVar, weight) where IntVar=1 means bonus earned
    soft_constraint_bonuses: dict[str, tuple[cp_model.IntVar, int]] = field(default_factory=dict)

    # Hard-constraint diagnostics
    # CM IDs of campers whose entire Material-Parent request set is impossible
    # (cross-session, unresolved name, etc.) — the hard MP constraint is not
    # added for them. Populated by parent_paramount; read post-solve into
    # solver_runs.stats for SolverDebug visibility.
    mp_set_entirely_impossible: list[int] = field(default_factory=list)

    # IIS-localization probe: when the infeasibility analyzer is bisecting the
    # parent_paramount constraint set, it builds a context with this populated
    # to skip the hard MP constraint for a specific subset of campers. Empty
    # by default; production solver runs never set it. See
    # `localize_hard_mso_infeasibility` in feasibility.py.
    mp_skip_cms: set[int] = field(default_factory=set)

    # Hard not_bunk_with (staff's, or typed in by hand) (#1541): records where the hard separation
    # was relaxed to protect a parent-paramount must-satisfy-one. Each entry:
    # {nbw_request_id, subject_cm, target_cm, protected_parent_request_id,
    # protected_camper_cm}. Populated by add_staff_separation_constraints; surfaced
    # post-solve into request_validation_summary["staff_nbw_yielded"].
    staff_nbw_yields: list[dict[str, Any]] = field(default_factory=list)

    # Stream D break-glass: when True, the request layer (parent_paramount MSO +
    # staff NBW) is relaxed to penalized-soft so every camper is still placed.
    break_glass: bool = False
    # cm_id -> slack BoolVar (1 == this camper's must-satisfy-one went unsatisfied).
    # Populated by parent_paramount under break_glass; consumed by the lex objective.
    break_glass_mso_unmet_vars: dict[int, cp_model.IntVar] = field(default_factory=dict)
    # Staff NBWs relaxed under break-glass (same shape as staff_nbw_yields records).
    # Populated by add_staff_separation_constraints under break_glass.
    break_glass_nbw_relaxed: list[dict[str, Any]] = field(default_factory=list)

    # IIS-localization probe: hard-NBW (subject, target) pairs whose separation
    # should be skipped to localize a staff-separation infeasibility. Empty in
    # production runs. Analogue of mp_skip_cms.
    staff_nbw_skip_pairs: set[tuple[int, int]] = field(default_factory=set)

    # Parent-paramount carve-out (#1638 Stream C): records where a parent
    # not_bunk_with that is the requester's SOLE Material-Parent request yielded
    # to a conflicting sole-MP parent bunk_with (the "with" wins). Each entry has
    # the same shape as staff_nbw_yields:
    # {nbw_request_id, subject_cm, target_cm, protected_parent_request_id, protected_camper_cm}.
    # Populated by add_must_satisfy_one_request_constraints; surfaced post-solve
    # into request_validation_summary["parent_nbw_yielded"].
    parent_nbw_yields: list[dict[str, Any]] = field(default_factory=list)

    # Material-parent request IDs after the #1664 age-preference suppression
    # (compute_material_request_ids). Single source of truth for "is this
    # request MSO-material in context" — read by parent_paramount, the
    # impossibility rollup, the post-solve diagnostic, the staff-separation
    # carve-out, and the IIS localizer instead of per-request is_material_parent_request.
    material_request_ids: set[str] = field(default_factory=set)

    # Canonical per-request satisfaction vars for bunk_with / not_bunk_with
    # requests, keyed by request.id. Built + memoized by
    # get_or_create_request_sat_var (bunk_requests.py); shared so add_objective
    # and parent_paramount reference one honest bidirectional var per request
    # instead of two. Exposed post-solve as DirectBunkingSolver.request_satisfied_vars.
    request_satisfied_vars: dict[str, cp_model.IntVar] = field(default_factory=dict)

    def is_constraint_disabled(self, constraint_name: str) -> bool:
        """Check if a constraint is disabled in debug mode."""
        return self.debug_constraints.get(constraint_name, False)

    def get_person_by_idx(self, idx: int) -> DirectPerson:
        """Get person object by solver index."""
        cm_id = self.person_ids[idx]
        return self.person_by_cm_id[cm_id]

    def get_bunk_by_idx(self, idx: int) -> DirectBunk:
        """Get bunk object by solver index."""
        return self.bunks[idx]


class ConstraintBuilder(Protocol):
    """
    Protocol for constraint builder functions/classes.

    Constraint builders can be either:
    1. Functions: add_gender_constraints(ctx: SolverContext) -> None
    2. Classes with __call__: GenderConstraints()(ctx)

    Both patterns are supported - use whichever is cleaner for the constraint.
    """

    def __call__(self, ctx: SolverContext) -> None:
        """Add constraints to the model using the provided context."""
        ...


class ObjectiveBuilder(Protocol):
    """
    Protocol for objective term builders.

    Returns a list of (variable, weight) tuples to be added to the objective.
    """

    def __call__(self, ctx: SolverContext) -> list[tuple[cp_model.IntVar, int]]:
        """Build objective terms and return (variable, weight) pairs."""
        ...
