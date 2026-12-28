"""Whether a group's grades and ages fit its cabins. The rules are the solver's own constraints, not a copy of them."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from ortools.sat.python import cp_model

from bunking.config import ConfigLoader
from bunking.solver.constants import MAX_AGE_SPREAD_MONTHS, MAX_UNIQUE_GRADES_PER_BUNK, MIN_BUNK_OCCUPANCY
from bunking.solver.constraints.age_spread import add_age_spread_constraints
from bunking.solver.constraints.base import SolverContext
from bunking.solver.constraints.cabin_capacity import add_cabin_capacity_constraints
from bunking.solver.constraints.cabin_occupancy import add_cabin_minimum_occupancy_constraints
from bunking.solver.constraints.grade_adjacency import add_grade_adjacency_constraints
from bunking.solver.constraints.grade_spread import add_grade_spread_constraints
from bunking.solver.constraints.helpers import age_to_months
from bunking.solver.logging import ConstraintLogger

if TYPE_CHECKING:
    from bunking.models_v2 import DirectBunk, DirectPerson, DirectSolverInput

_TIME_LIMIT_SECONDS = 3


@dataclass(frozen=True)
class MixStop:
    why: Literal["grades", "ages"]
    without: tuple[DirectPerson, ...]
    """The fewest campers without whom the rest fit; empty when leaving campers out doesn't help."""


def mix_stop(inp: DirectSolverInput, persons: list[DirectPerson], cabins: list[DirectBunk]) -> MixStop | None:
    """Why these campers' grades or ages don't fit these girls' or boys' cabins of one session. None when they do, or
    when the time runs out before that is certain."""
    if _fit_in_one_cabin(persons):
        return None
    group = inp.model_copy(update={"persons": persons, "bunks": cabins, "requests": [], "allow_overflow": True})
    if _solve(group) != cp_model.INFEASIBLE:
        return None
    fit_by_grade = _solve(group, ages=False)
    if fit_by_grade == cp_model.UNKNOWN:
        return None
    without: list[DirectPerson] = []
    _solve(group, left_out=without)
    return MixStop("grades" if fit_by_grade == cp_model.INFEASIBLE else "ages", tuple(without))


def _fit_in_one_cabin(persons: list[DirectPerson]) -> bool:
    grades = [p.grade for p in persons]
    ages = [age_to_months(p.age) for p in persons if p.age is not None]
    return (
        max(grades) - min(grades) < MAX_UNIQUE_GRADES_PER_BUNK
        and max(ages, default=0) - min(ages, default=0) <= MAX_AGE_SPREAD_MONTHS
    )


def _solve(group: DirectSolverInput, *, ages: bool = True, left_out: list[DirectPerson] | None = None) -> int:
    """Seat everyone by the solver's hard rules on room, grades and ages. With ``left_out``, seat as many as possible
    and add the others to it."""
    model = cp_model.CpModel()
    seats = {
        (p, b): model.new_bool_var(f"p{p}_b{b}") for p in range(len(group.persons)) for b in range(len(group.bunks))
    }
    out = [model.new_bool_var(f"out_{p}") for p in range(len(group.persons))] if left_out is not None else []
    for p in range(len(group.persons)):
        model.add_exactly_one([*out[p : p + 1], *(seats[p, b] for b in range(len(group.bunks)))])
    person_ids = [p.campminder_person_id for p in group.persons]
    ctx = SolverContext(
        model=model,
        assignments=seats,
        person_bunk_assignment={},
        person_ids=person_ids,
        person_idx_map={cm_id: i for i, cm_id in enumerate(person_ids)},
        persons=group.persons,
        person_by_cm_id=group.person_by_cm_id,
        bunks=group.bunks,
        bunk_idx_map={b.campminder_id: i for i, b in enumerate(group.bunks)},
        requests_by_person={},
        possible_requests={},
        impossible_requests={},
        input=group,
        config=ConfigLoader.get_instance(),
        constraint_logger=ConstraintLogger(),
        debug_constraints={"age_spread": not ages},
    )
    add_cabin_capacity_constraints(ctx)
    if left_out is None:
        add_cabin_minimum_occupancy_constraints(ctx)
    else:
        _fill_with_the_rest(model, seats, out, len(group.bunks))
    add_grade_spread_constraints(ctx)
    add_grade_adjacency_constraints(ctx)
    add_age_spread_constraints(ctx)
    model.minimize(sum(out))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = _TIME_LIMIT_SECONDS
    solver.parameters.num_search_workers = int(os.getenv("SOLVER_NUM_WORKERS", "8"))
    status: int = solver.solve(model)
    if left_out is not None and status == cp_model.OPTIMAL:
        left_out += [p for p, o in zip(group.persons, out, strict=True) if solver.boolean_value(o)]
    return status


def _fill_with_the_rest(
    model: cp_model.CpModel, seats: dict[tuple[int, int], cp_model.IntVar], out: list[cp_model.IntVar], cabins: int
) -> None:
    """The solver's minimum, counted without the campers left out: its own constraint counts everyone. A cabin has at
    least the minimum or stays empty, and may be empty only when the rest are too few for all of them. Somebody is left
    out, as this is asked only when everyone together does not fit, and somebody stays."""
    rest = len(out) - sum(out)
    model.add_linear_constraint(rest, 1, len(out) - 1)
    too_few = model.new_bool_var("too_few_for_all_cabins")
    model.add(rest < MIN_BUNK_OCCUPANCY * cabins).only_enforce_if(too_few)
    for b in range(cabins):
        seated = sum(seats[p, b] for p in range(len(out)))
        empty = model.new_bool_var(f"empty_{b}")
        model.add_implication(empty, too_few)
        model.add(seated == 0).only_enforce_if(empty)
        model.add(seated >= MIN_BUNK_OCCUPANCY).only_enforce_if(~empty)
