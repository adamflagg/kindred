"""
Feasibility checking for the bunk solver.

Pre-solve checks to identify potential issues before running the solver.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal, TypedDict

from ortools.sat.python import cp_model

from bunking.logging_config import get_logger
from bunking.solver.cabin_mix import mix_stop
from bunking.solver.constants import MAX_AGE_SPREAD_MONTHS, MAX_UNIQUE_GRADES_PER_BUNK, MIN_BUNK_OCCUPANCY
from bunking.solver.constraint_classification import diagnostic_probe_constraints
from bunking.solver.constraints.cabin_capacity import cabin_limit
from bunking.solver.constraints.helpers import age_to_months, is_ag_session_bunk
from bunking.solver.working_set import reduce_to_working_set

if TYPE_CHECKING:
    from bunking.config import ConfigLoader
    from bunking.models_v2 import DirectBunk, DirectBunkRequest, DirectPerson, DirectSolverInput
    from bunking.satisfaction.batch import BrokenStaffSeparation
    from bunking.solver.impossibility import ImpossibilityReport
    from bunking.solver.logging import ConstraintLogger

logger = get_logger(__name__)

# Single source of truth — see constraint_classification.diagnostic_probe_constraints().
_DIAGNOSTIC_PROBE_CONSTRAINTS: frozenset[str] = diagnostic_probe_constraints()


class _RequestValidationSummaryBase(TypedDict, total=True):
    # Required keys set by _validate_requests before check_feasibility is called
    total_requests: int
    possible_requests: int
    impossible_requests: int
    impossible_by_reason: dict[str, dict[str, int]]
    affected_campers: int


class CamperWithoutFamilyRequest(TypedDict):
    person_cm: int
    bunk_name: str


class RequestValidationSummary(_RequestValidationSummaryBase, total=False):
    # Optional keys written post-solve in direct_solver.py
    unsatisfied_no_possible: int
    unsatisfied_material_parent_unmet: int
    unsatisfied_other_unmet: int
    mp_constraint_bug_signal: int
    mp_set_entirely_impossible_count: int
    mp_set_entirely_impossible_cm_ids: list[int]
    mp_requests_total: int
    mp_requests_satisfied: int
    mp_campers_total: int
    mp_campers_satisfied: int
    all_campers_total: int
    all_campers_satisfied: int
    all_requests_total: int
    all_requests_satisfied: int
    # Hard not_bunk_with (staff's, or typed in by hand) separations that yielded to a parent-paramount
    # MSO (#1541). Each entry: {nbw_request_id, subject_cm, target_cm,
    # protected_parent_request_id, protected_camper_cm}. Consumed by Stream B (#1638).
    staff_nbw_yielded_count: int
    staff_nbw_yielded: list[dict[str, Any]]
    # Parent not_bunk_with separations that yielded to a sole-MP parent bunk_with
    # (#1638 Stream C), where the finished cabins put the pair together. Same entry
    # shape as staff_nbw_yielded. Consumed by the notice in the solver results window.
    parent_nbw_yielded_count: int
    parent_nbw_yielded: list[dict[str, Any]]
    # What the finished cabins did not honour; the results window lists both. staff_nbw_yielded is a plan
    # made before the solve, these are read after it.
    staff_separations_broken: list[BrokenStaffSeparation]
    campers_without_family_request: list[CamperWithoutFamilyRequest]


CabinArea = Literal["boys", "girls", "ag"]


def cabin_area(person: DirectPerson, ag_session_ids: set[int]) -> CabinArea | None:
    """The group Pre-Check counts a camper in; None when no sex is recorded."""
    if person.session_cm_id in ag_session_ids:
        return "ag"
    return {"M": "boys", "F": "girls"}.get(person.gender or "")  # type: ignore[return-value]


StopReason = Literal[
    "too_many",  # more campers than seats, at 13 in each
    "none_open",  # every cabin of their own is locked
    "none_planned",
    "too_few",  # not enough to fill one cabin to the minimum
    "between_sizes",  # too many for the cabins one count allows, too few for one cabin more
    "crowded_out",  # they fit, but campers with no cabin of their own share the only one
    "grades",  # there is room, but not with at most two grades, one right after the other, in each cabin
    "ages",  # the grades fit, and the ages are too far apart
]


@dataclass(frozen=True)
class CabinStop:
    """Why the solver can't place an area's campers. ``left`` counts those outside locked cabins."""

    why: StopReason
    left: int
    one_group: bool = False
    """All-gender only: the area fits when added up, and one of its groups doesn't fit in its own cabins."""
    without: tuple[str, ...] = ()
    """Grades and ages only: the fewest campers without whom the rest fit."""


def _own_cabin(bunk: DirectBunk, area: CabinArea) -> bool:
    """All-gender cabins are planned only for all-gender sessions, so they are no girls' or boys' cabin."""
    if area == "ag":
        return bunk.gender in ("Mixed", "AG")
    return not bunk.gender or bunk.gender == {"boys": "M", "girls": "F"}[area]


def _why_they_stop(left: int, open_cabins: list[DirectBunk], *, planned: bool, minimum: int) -> StopReason | None:
    """The hard limits on one group and its cabins: at most ``cabin_limit`` in each, and at least ``minimum`` in each
    that is used. A cabin may stay empty, so any number of them may be the used ones."""
    if not left:
        return None
    if not open_cabins:
        return "none_open" if planned else "none_planned"
    limits = sorted((cabin_limit(bunk, overflow=True) for bunk in open_cabins), reverse=True)
    if left > sum(limits):
        return "too_many"
    if any(minimum * n <= left <= sum(limits[:n]) for n in range(1, len(limits) + 1)):
        return None
    return "too_few" if left < minimum else "between_sizes"


def _the_only_cabin_stops(
    inp: DirectSolverInput, persons: list[DirectPerson], bunk: DirectBunk, ag_session_ids: set[int]
) -> dict[CabinArea, CabinStop]:
    """With one cabin left to fill the solver ignores sessions and the minimum, and puts everyone in it. It fails on a
    camper the cabin can't take, or on more campers than it has seats for."""
    shut_out = [p for p in persons if p.gender and bunk.gender not in ("Mixed", "AG", p.gender, "", None)]
    too_many = len(persons) - len(shut_out) > cabin_limit(bunk, overflow=True)
    stopped = {cabin_area(p, ag_session_ids) for p in (persons if too_many else shut_out)}
    left = Counter(cabin_area(p, ag_session_ids) for p in persons)
    stops: dict[CabinArea, CabinStop] = {}
    for area in stopped:
        if area:
            planned = any(_own_cabin(b, area) for b in inp.bunks)
            why = _why_they_stop(left[area], [bunk] if _own_cabin(bunk, area) else [], planned=planned, minimum=0)
            stops[area] = CabinStop(why or "crowded_out", left[area])
    return stops


def cabin_stops(inp: DirectSolverInput, ag_session_ids: set[int]) -> dict[CabinArea, CabinStop]:
    """The areas whose campers the solver can't seat, each of which makes its run fail, and why.

    Neither limit is ever relaxed, break-glass included, and every camper must get a cabin. So this counts what the
    solver counts: only unlocked cabins and the campers outside locked ones, each session in its own cabins, and a
    cabin planned under two sessions once for each. Where there is room, their grades and ages have to fit too.
    """
    working = reduce_to_working_set(inp).reduced_input
    if len(working.bunks) == 1:
        return _the_only_cabin_stops(inp, working.persons, working.bunks[0], ag_session_ids)
    groups: Counter[tuple[CabinArea, int]] = Counter()
    for person in working.persons:
        if area := cabin_area(person, ag_session_ids):
            groups[area, person.session_cm_id] += 1
    # With a camper or a cabin of no recorded sex, girls and boys can reach the minimum together. Then only room counts.
    shared = {p.session_cm_id for p in working.persons if not p.gender}
    shared |= {b.session_cm_id for b in working.bunks if not b.gender}

    stops: dict[CabinArea, CabinStop] = {}
    for (area, session), left in groups.items():
        planned = any(b.session_cm_id == session and _own_cabin(b, area) for b in inp.bunks)
        open_cabins = [b for b in working.bunks if b.session_cm_id == session and _own_cabin(b, area)]
        minimum = 0 if area == "ag" or session in shared else MIN_BUNK_OCCUPANCY
        why = _why_they_stop(left, open_cabins, planned=planned, minimum=minimum)
        if why and area not in stops:
            stops[area] = CabinStop(why, left, one_group=area == "ag")
        # A cabin with no sex set takes any grade and age, and so does an all-gender one.
        if not why and area not in stops and all(b.gender and not is_ag_session_bunk(b) for b in open_cabins):
            campers = [
                p for p in working.persons if p.session_cm_id == session and cabin_area(p, ag_session_ids) == area
            ]
            if session not in shared and (mix := mix_stop(working, campers, open_cabins)):
                stops[area] = CabinStop(mix.why, left, without=tuple(p.name for p in mix.without))
    if "ag" in stops:
        every_open = {b.campminder_id: b for b in working.bunks if _own_cabin(b, "ag")}
        every_left = sum(left for (area, _), left in groups.items() if area == "ag")
        planned = any(_own_cabin(b, "ag") for b in inp.bunks)
        together = _why_they_stop(every_left, list(every_open.values()), planned=planned, minimum=0)
        if together:
            stops["ag"] = CabinStop(together, every_left)
    return stops


def check_feasibility(
    bunks: list[DirectBunk],
    person_ids: list[int],
    input_data: DirectSolverInput,
    constraint_logger: ConstraintLogger,
    person_idx_map: dict[int, int],
    possible_requests: dict[int, list[DirectBunkRequest]],
    impossible_requests: dict[int, list[DirectBunkRequest]],
    request_validation_summary: RequestValidationSummary,
) -> None:
    """Perform pre-solve feasibility checks and log warnings.

    Args:
        bunks: List of bunks in the solver
        person_ids: List of person CampMinder IDs
        input_data: The full solver input data
        constraint_logger: Logger for constraint messages
        person_idx_map: Map from person cm_id to solver index
        possible_requests: Map from person cm_id to satisfiable requests
        impossible_requests: Map from person cm_id to unsatisfiable requests
        request_validation_summary: Summary of request validation results
    """
    logger.info("=== Pre-solve Feasibility Check ===")

    # 1. Total capacity check
    total_capacity = sum(bunk.capacity for bunk in bunks)
    total_campers = len(person_ids)

    if total_campers > total_capacity:
        constraint_logger.log_feasibility_warning(
            f"CRITICAL: Total campers ({total_campers}) exceeds total capacity ({total_capacity}). "
            f"Solution is IMPOSSIBLE without soft capacity constraints!"
        )
    else:
        logger.info(f"Total capacity check: {total_campers} campers, {total_capacity} spots available")

    # 1.5 Session analysis
    camper_sessions: dict[int, dict[str, int]] = {}
    bunk_sessions: dict[int, dict[str, Any]] = {}
    for p in input_data.persons:
        session = p.session_cm_id
        if session not in camper_sessions:
            camper_sessions[session] = {"total": 0, "M": 0, "F": 0, "Other": 0}
        camper_sessions[session]["total"] += 1
        if p.gender == "M":
            camper_sessions[session]["M"] += 1
        elif p.gender == "F":
            camper_sessions[session]["F"] += 1
        else:
            camper_sessions[session]["Other"] += 1

    for b in bunks:
        session = b.session_cm_id
        if session not in bunk_sessions:
            bunk_sessions[session] = {"bunks": [], "capacity": {"M": 0, "F": 0, "Mixed": 0}}
        bunk_sessions[session]["bunks"].append(b.name)
        if b.gender == "M":
            bunk_sessions[session]["capacity"]["M"] += b.capacity
        elif b.gender == "F":
            bunk_sessions[session]["capacity"]["F"] += b.capacity
        else:
            bunk_sessions[session]["capacity"]["Mixed"] += b.capacity

    logger.debug("=== Session Distribution ===")
    for session in sorted(set(camper_sessions.keys()) | set(bunk_sessions.keys())):
        logger.debug(f"Session {session}:")
        if session in camper_sessions:
            cs = camper_sessions[session]
            logger.debug(f"  Campers: Total={cs['total']}, M={cs['M']}, F={cs['F']}, Other={cs['Other']}")
        else:
            logger.debug("  Campers: None")

        if session in bunk_sessions:
            bs = bunk_sessions[session]
            total_cap = sum(bs["capacity"].values())
            logger.debug(
                f"  Bunks: {len(bs['bunks'])}, total capacity={total_cap}, "
                f"M={bs['capacity']['M']}, F={bs['capacity']['F']}, Mixed={bs['capacity']['Mixed']}"
            )

            # Check gender-specific capacity
            if session in camper_sessions:
                cs = camper_sessions[session]
                for gender in ["M", "F"]:
                    camper_count = cs[gender]
                    # Include both gender-specific and Mixed/AG capacity
                    capacity = bs["capacity"].get(gender, 0) + bs["capacity"].get("Mixed", 0)
                    if camper_count > capacity:
                        constraint_logger.log_feasibility_warning(
                            f"Session {session} {gender}: {camper_count} campers but only {capacity} spots (including AG)!"
                        )
        else:
            logger.debug("  Bunks: None (No bunks for this session!)")

    # Concise INFO summary of session distribution
    all_sessions = sorted(set(camper_sessions) | set(bunk_sessions))
    session_parts = [f"{s}: {camper_sessions.get(s, {}).get('total', 0)} campers" for s in all_sessions]
    logger.info(f"Sessions: {len(all_sessions)} ({', '.join(session_parts)})")

    # Check for session mismatches
    camper_only_sessions = set(camper_sessions.keys()) - set(bunk_sessions.keys())
    bunk_only_sessions = set(bunk_sessions.keys()) - set(camper_sessions.keys())
    if camper_only_sessions:
        constraint_logger.log_feasibility_warning(
            f"CRITICAL: Campers in sessions with NO bunks: {camper_only_sessions}"
        )
    if bunk_only_sessions:
        logger.warning(f"Bunks in sessions with NO campers: {bunk_only_sessions}")

    # 2. Gender-specific capacity check (overall)
    male_campers = sum(1 for p in input_data.persons if p.gender == "M")
    female_campers = sum(1 for p in input_data.persons if p.gender == "F")
    other_campers = sum(1 for p in input_data.persons if p.gender not in ["M", "F"])

    male_capacity = sum(b.capacity for b in bunks if b.gender == "M")
    female_capacity = sum(b.capacity for b in bunks if b.gender == "F")
    mixed_capacity = sum(b.capacity for b in bunks if b.gender == "Mixed")

    logger.debug("=== Overall Gender Analysis ===")
    logger.debug(f"Gender distribution: M={male_campers}, F={female_campers}, Other={other_campers}")
    logger.debug(f"Gender capacity: M={male_capacity}, F={female_capacity}, Mixed={mixed_capacity}")

    # Check male capacity
    if male_campers > male_capacity + mixed_capacity:
        constraint_logger.log_feasibility_warning(
            f"Gender constraint violation: {male_campers} males but only "
            f"{male_capacity + mixed_capacity} spots (M: {male_capacity}, Mixed: {mixed_capacity})"
        )

    # Check female capacity
    if female_campers > female_capacity + mixed_capacity:
        constraint_logger.log_feasibility_warning(
            f"Gender constraint violation: {female_campers} females but only "
            f"{female_capacity + mixed_capacity} spots (F: {female_capacity}, Mixed: {mixed_capacity})"
        )

    # 3. Group lock feasibility
    for group_lock_id, person_cm_ids in input_data.group_locks.items():
        group_size = len([pid for pid in person_cm_ids if pid in person_idx_map])

        # Find bunks that can fit this group
        suitable_bunks = [b for b in bunks if b.capacity >= group_size]

        if not suitable_bunks:
            constraint_logger.log_feasibility_warning(
                f"Group lock {group_lock_id} has {group_size} members but no cabin "
                f"has capacity >= {group_size}. This group CANNOT be kept together!"
            )
        else:
            logger.info(f"Group lock {group_lock_id} ({group_size} members) can fit in {len(suitable_bunks)} cabins")

    # 4. Individual cabin analysis
    logger.debug("=== Cabin Capacity Analysis ===")
    for bunk in bunks:
        occupancy_info = f"Cabin {bunk.name}: capacity {bunk.capacity}, gender {bunk.gender}"
        logger.debug(occupancy_info)

    # 5. Request validation summary
    if request_validation_summary["impossible_requests"] > 0:
        logger.info("=== Request Validation Summary ===")
        logger.info(f"Total requests: {request_validation_summary['total_requests']}")
        logger.info(f"Possible requests: {request_validation_summary['possible_requests']}")
        logger.info(
            f"Impossible requests: {request_validation_summary['impossible_requests']} "
            f"(reference people not in session)"
        )
        logger.info(f"Campers affected: {request_validation_summary['affected_campers']}")

        # Check if any campers have ONLY impossible requests
        campers_with_only_impossible = []
        for person_cm_id in person_ids:
            if person_cm_id in possible_requests:
                if len(possible_requests[person_cm_id]) == 0 and len(impossible_requests.get(person_cm_id, [])) > 0:
                    campers_with_only_impossible.append(person_cm_id)

        if campers_with_only_impossible:
            constraint_logger.log_feasibility_warning(
                f"{len(campers_with_only_impossible)} campers have ONLY impossible requests! "
                f"Must-satisfy-one constraint cannot be satisfied for them."
            )

    # Check for stranded campers
    logger.info("=== Checking for stranded campers ===")
    stranded_count = 0
    stranded_by_reason: dict[str, int] = defaultdict(int)

    for p in input_data.persons:
        possible_bunks = 0
        for b in bunks:
            # Check if this person can go in this bunk
            if b.session_cm_id == p.session_cm_id and (b.gender == p.gender or b.gender == "Mixed"):
                possible_bunks += 1

        if possible_bunks == 0:
            stranded_count += 1
            reason = f"session={p.session_cm_id},gender={p.gender}"
            stranded_by_reason[reason] += 1
            if stranded_count <= 5:  # Log first few
                logger.warning(f"STRANDED: {p.campminder_person_id} ({reason}) has NO possible bunks!")

    if stranded_count > 0:
        constraint_logger.log_feasibility_warning(
            f"CRITICAL: {stranded_count} campers have no possible bunks due to session/gender constraints!"
        )
        logger.warning("Stranded campers by reason:")
        for reason, count in stranded_by_reason.items():
            logger.warning(f"  {reason}: {count} campers")

    logger.info("=== End Feasibility Check ===")


def find_infeasibility_cause(
    input_data: DirectSolverInput,
    config: ConfigLoader,
    time_limit_seconds: int = 10,
    allow_overflow: bool = False,
) -> str:
    """Try to identify which constraint is causing infeasibility.

    Creates new solver instances with different constraint combinations
    to identify which constraint is causing the problem.

    Args:
        input_data: The solver input data
        config: Configuration service
        time_limit_seconds: Time limit for each solver run
        allow_overflow: When True, each probe runs at 13-cap (overflow allowed).
            The smart orchestrator passes True when it has already established via
            its capacity probe that overflow is the floor — otherwise capacity
            co-blocks with the real cause at 12-cap, so no single-constraint
            removal isolates (and the diagnostic returns the useless "multiple
            interacting constraints" instead of naming the real culprit).
            Default False keeps all existing callers unaffected.

    Returns:
        A description of the likely cause.
    """
    from bunking.solver import (  # noqa: PLC0415 — circular: bunking.solver.__init__ imports direct_solver which imports feasibility
        DirectBunkingSolver,
    )

    logger.info(f"=== Starting Infeasibility Analysis (allow_overflow={allow_overflow}) ===")

    # Probe only constraints whose relaxation could meaningfully change
    # feasibility AND produces actionable output. INVIOLABLE_CONSTRAINTS
    # (gender, session_boundary) excluded — suggesting them as a fix is
    # unactionable. SOLVER_RELAXABLE_CONSTRAINTS (cabin_capacity) handled
    # upstream by the smart orchestrator's capacity probe. level_progression
    # excluded because it's a soft constraint — disabling it cannot change
    # feasibility. The test in
    # tests/unit/bunking/solver/test_constraint_classification.py enforces
    # _DIAGNOSTIC_PROBE_CONSTRAINTS == STRUCTURAL_HARD.
    # sorted(): the loop returns on the first constraint whose removal restores
    # feasibility, so an unordered frozenset would make the reported cause flip
    # between processes (PYTHONHASHSEED). A stable order keeps the diagnosis
    # deterministic for identical inputs.
    constraint_types = sorted(_DIAGNOSTIC_PROBE_CONSTRAINTS)

    results = {}

    def _make_probe_input() -> DirectSolverInput:
        """Deep-copy the input and apply the established overflow flag."""
        probe = input_data.model_copy(deep=True)
        probe.allow_overflow = allow_overflow
        return probe

    # First, try with all constraints
    logger.info("Testing with all constraints enabled...")
    probe_input = _make_probe_input()
    solver = DirectBunkingSolver(probe_input, config, {})
    # Reuse this report across every probe solver below — the request set is
    # identical, so re-running validate_impossibility per probe is wasted work.
    base_impossibility_report = solver.impossibility_report
    solver.check_feasibility()
    solver.add_constraints()
    solver.add_objective()

    cp_solver = cp_model.CpSolver()
    cp_solver.parameters.max_time_in_seconds = time_limit_seconds
    status = cp_solver.Solve(solver.model)

    all_enabled_status = cp_solver.StatusName(status)
    logger.info(f"All constraints enabled: {all_enabled_status}")

    if status in [cp_model.OPTIMAL, cp_model.FEASIBLE]:
        return "No infeasibility found - problem is solvable!"

    # Test disabling each constraint type
    for constraint in constraint_types:
        logger.info(f"Testing with {constraint} DISABLED...")

        debug_constraints = {constraint: True}  # True means disabled
        probe_input = _make_probe_input()
        solver = DirectBunkingSolver(
            probe_input, config, debug_constraints, impossibility_report=base_impossibility_report
        )
        solver.check_feasibility()
        solver.add_constraints()
        solver.add_objective()

        cp_solver = cp_model.CpSolver()
        cp_solver.parameters.max_time_in_seconds = time_limit_seconds
        status = cp_solver.Solve(solver.model)

        results[constraint] = cp_solver.StatusName(status)
        logger.info(f"With {constraint} disabled: {results[constraint]}")

        if status in [cp_model.OPTIMAL, cp_model.FEASIBLE]:
            logger.info(f"FOUND IT! Disabling {constraint} makes the problem feasible.")
            if constraint == "grade_spread":
                actionable = _explain_grade_spread_infeasibility(input_data)
                if actionable is not None:
                    return actionable
            elif constraint == "age_spread":
                actionable = _explain_age_spread_infeasibility(input_data)
                if actionable is not None:
                    return actionable
            elif constraint == "grade_adjacency":
                return (
                    "Grade adjacency is forcing infeasibility: a cabin would need non-consecutive "
                    "grades (e.g., grades 2 and 4 without 3), which is never allowed. Review the "
                    "grade mix for this session — a grade with too few campers to fill a cabin, or "
                    "a bunk-with request bridging non-adjacent grades, is the usual cause."
                )
            return f"The {constraint} constraint is causing infeasibility"

    # If still infeasible with each individual constraint disabled, try combinations
    logger.info("No single constraint removal fixed it. The issue may be a combination.")
    return "Infeasibility caused by multiple interacting constraints"


def _explain_age_spread_infeasibility(input_data: DirectSolverInput) -> str | None:
    """Return a staff-actionable diagnosis when a locked group exceeds ``MAX_AGE_SPREAD_MONTHS``.

    The hard ``MAX_AGE_SPREAD_MONTHS`` ceiling makes one new infeasibility
    class possible: a locked group whose members span more than that many
    months in age cannot fit any non-AG bunk. Surface that with the offending
    group + the next action (split on the bunking board, or accept the manual
    override).

    Returns ``None`` if no locked group exceeds the limit — the caller falls
    back to the generic ``"The age_spread constraint is causing
    infeasibility"`` message in that case.
    """
    person_by_cm = input_data.person_by_cm_id
    for group_id, member_cms in input_data.group_locks.items():
        ages_months = []
        for cm in member_cms:
            person = person_by_cm.get(cm)
            if person is not None and person.age is not None:
                ages_months.append(age_to_months(person.age))
        if len(ages_months) < 2:
            continue
        spread = max(ages_months) - min(ages_months)
        if spread > MAX_AGE_SPREAD_MONTHS:
            return (
                f"Cannot solve within the {MAX_AGE_SPREAD_MONTHS}-month age "
                f"spread limit: locked group {group_id!r} spans {spread} months "
                f"— split the group on the bunking board or accept the manual "
                f"override."
            )
    return None


def _explain_grade_spread_infeasibility(input_data: DirectSolverInput) -> str | None:
    """Return a staff-actionable diagnosis when a locked group is the culprit.

    The hard ``MAX_UNIQUE_GRADES_PER_BUNK`` ceiling makes one new infeasibility
    class possible: a locked group spanning more than that many unique grades
    cannot fit in any bunk. Surface that with the offending grades + the next
    action (split on the bunking board, or accept the manual override).

    Returns ``None`` if no locked group is over the limit — the caller falls
    back to the generic ``"The grade_spread constraint is causing
    infeasibility"`` message in that case.
    """
    person_by_cm = input_data.person_by_cm_id
    for group_id, member_cms in input_data.group_locks.items():
        grades = sorted({person_by_cm[cm].grade for cm in member_cms if cm in person_by_cm})
        if len(grades) > MAX_UNIQUE_GRADES_PER_BUNK:
            return (
                f"Cannot solve within the {MAX_UNIQUE_GRADES_PER_BUNK}-grade limit: "
                f"locked group {group_id!r} spans grades {grades} — split the "
                f"group on the bunking board or accept the manual override."
            )
    return None


def _probe_mp_feasibility(
    input_data: DirectSolverInput,
    config: ConfigLoader,
    time_limit_seconds: int,
    skip: set[int],
    impossibility_report: ImpossibilityReport | None = None,
) -> bool | None:
    """Solve with the hard MP constraints for the ``skip`` campers lifted.

    Tri-state result:
      * ``True``  — feasible with those constraints skipped
      * ``False`` — provably infeasible
      * ``None``  — inconclusive (CP-SAT returned UNKNOWN, e.g. hit the time
        limit). Callers MUST treat ``None`` as "cannot conclude" and abort;
        collapsing it into infeasible corrupts the localization verdict
        (false ``minimal_correction_set`` / "not parent_paramount" results).

    ``impossibility_report`` is threaded into ``DirectBunkingSolver`` so the
    request×predicate scan runs once for the whole localization, not once per
    probe.
    """
    from bunking.solver import (  # noqa: PLC0415 — circular: bunking.solver.__init__ imports direct_solver which imports feasibility
        DirectBunkingSolver,
    )

    s = DirectBunkingSolver(input_data, config, {}, mp_skip_cms=skip, impossibility_report=impossibility_report)
    s.check_feasibility()
    s.add_constraints()
    s.add_objective()
    cp = cp_model.CpSolver()
    cp.parameters.max_time_in_seconds = time_limit_seconds
    cp.parameters.num_search_workers = 1  # diagnostic — keep fast
    st = cp.Solve(s.model)
    if st == cp_model.UNKNOWN:
        logger.warning(f"  Probe returned UNKNOWN (skip={sorted(skip)[:5]}{'…' if len(skip) > 5 else ''})")
        return None
    return st in (cp_model.OPTIMAL, cp_model.FEASIBLE)


def localize_hard_mso_infeasibility(
    input_data: DirectSolverInput,
    config: ConfigLoader,
    time_limit_seconds: int = 5,
    max_candidates: int = 200,
) -> dict[str, Any]:
    """Locate which subset of MP-hard-constrained campers is jointly infeasible.

    Called by ``solver_runner.py`` after ``find_infeasibility_cause`` identifies
    ``parent_paramount`` as the cause. Two-pass strategy:

    1. **Singleton isolation** — for each candidate camper, solve with their
       hard MP constraint skipped. Collect any cm whose alone-removal restores
       feasibility (an "MCS singleton"). If non-empty, return.
    2. **Deletion filter** — if no singleton works, start with all candidates
       skipped (feasible by construction) and add them back one at a time.
       Each cm whose re-addition flips the model to INFEASIBLE is part of the
       minimal correction set. Returns a minimal MCS in O(N) solves.

    Cost: ~time_limit_seconds × N solves where N = MP-hard-constrained cms.
    Each solve usually returns INFEASIBLE in presolve (<0.1s), so 95
    candidates ≈ 10s total. Capped by ``max_candidates`` to prevent runaway
    cost on pathologically large sessions.

    Returns:
        {
          "approach": "singleton" | "deletion_filter" | "skipped",
          "candidate_count": N,
          "singleton_critical_cms": [cm_ids that alone restore feasibility],
          "minimal_correction_set": [cm_ids in a minimal MCS],
          "notes": str,
        }
    """
    logger.info("=== Localizing parent_paramount infeasibility ===")

    from bunking.solver import (  # noqa: PLC0415 — circular: bunking.solver.__init__ imports direct_solver which imports feasibility
        DirectBunkingSolver,
    )

    # Probe pass: build candidate cms (MP-hard-constrained, excluding
    # mp_set_entirely_impossible). Sorted so the deletion-filter walk below —
    # and the minimal_correction_set it produces — is reproducible run to run,
    # independent of upstream dict/request insertion order.
    probe = DirectBunkingSolver(input_data, config, {})
    probe.check_feasibility()
    # Reuse this report across every probe solver — the request set is
    # identical, so re-running validate_impossibility per probe is wasted work.
    impossibility_report = probe.impossibility_report
    excluded = set(probe.mp_set_entirely_impossible)
    candidate_cms = sorted(
        cm
        for cm, possible in probe.possible_requests.items()
        if cm not in excluded and any(r.id in probe.material_request_ids for r in possible)
    )

    logger.info(f"  Candidate MP-hard-constrained cms: {len(candidate_cms)}")

    if not candidate_cms:
        return {
            "approach": "skipped",
            "candidate_count": 0,
            "singleton_critical_cms": [],
            "minimal_correction_set": [],
            "notes": "No MP-hard-constrained campers; nothing to localize.",
        }

    if len(candidate_cms) > max_candidates:
        return {
            "approach": "skipped",
            "candidate_count": len(candidate_cms),
            "singleton_critical_cms": [],
            "minimal_correction_set": [],
            "notes": f"Candidate set ({len(candidate_cms)}) exceeds max_candidates ({max_candidates}); skipping localization to keep diagnostic cost bounded.",
        }

    def _skipped_unknown() -> dict[str, Any]:
        """Result returned when any probe is inconclusive (CP-SAT UNKNOWN)."""
        return {
            "approach": "skipped",
            "candidate_count": len(candidate_cms),
            "singleton_critical_cms": [],
            "minimal_correction_set": [],
            "notes": "Localization aborted: at least one solver probe returned UNKNOWN (likely timeout). Increase time_limit_seconds or reduce candidate set.",
        }

    def _is_feasible(skip: set[int]) -> bool | None:
        """Tri-state probe — True feasible, False infeasible, None inconclusive."""
        return _probe_mp_feasibility(input_data, config, time_limit_seconds, skip, impossibility_report)

    # Step 1: singleton isolation
    logger.info("  Pass 1: singleton isolation...")
    singleton_critical: list[int] = []
    for cm in candidate_cms:
        result = _is_feasible({cm})
        if result is None:
            logger.warning("  Aborting localization — a singleton probe was inconclusive (UNKNOWN)")
            return _skipped_unknown()
        if result:
            singleton_critical.append(cm)

    if singleton_critical:
        logger.info(f"  Singleton-critical cms (each alone restores feasibility): {singleton_critical}")
        return {
            "approach": "singleton",
            "candidate_count": len(candidate_cms),
            "singleton_critical_cms": sorted(singleton_critical),
            "minimal_correction_set": sorted(singleton_critical),
            "notes": "Each listed camper alone restores feasibility when their hard MP constraint is removed.",
        }

    # Step 2: deletion filter
    logger.info("  No singleton works; running deletion filter for minimal correction set...")
    skip: set[int] = set(candidate_cms)  # full removal = feasible
    full_removal = _is_feasible(skip)
    if full_removal is None:
        logger.warning("  Aborting localization — the full-removal probe was inconclusive (UNKNOWN)")
        return _skipped_unknown()
    if not full_removal:
        # Sanity check: full removal should be feasible by definition (no hard MSO).
        # If not, the infeasibility lives in a non-parent_paramount constraint after all.
        return {
            "approach": "deletion_filter",
            "candidate_count": len(candidate_cms),
            "singleton_critical_cms": [],
            "minimal_correction_set": [],
            "notes": "Removing ALL hard MP constraints did not restore feasibility — cause is not parent_paramount alone.",
        }

    minimal_mcs: list[int] = []
    for cm in candidate_cms:
        trial = skip - {cm}  # try re-enforcing this cm's constraint
        result = _is_feasible(trial)
        if result is None:
            logger.warning("  Aborting localization — a deletion-filter probe was inconclusive (UNKNOWN)")
            return _skipped_unknown()
        if result:
            skip = trial  # cm is not required in MCS
        else:
            minimal_mcs.append(cm)  # cm must stay in MCS
            # skip unchanged
    logger.info(f"  Minimal correction set ({len(minimal_mcs)} cms): {minimal_mcs}")
    return {
        "approach": "deletion_filter",
        "candidate_count": len(candidate_cms),
        "singleton_critical_cms": [],
        "minimal_correction_set": sorted(minimal_mcs),
        "notes": "Removing the hard MP constraints for these campers (collectively) restores feasibility. Conflict is multi-camper; no single one suffices.",
    }
