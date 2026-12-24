"""Hard staff/manual "do-not-bunk-with" separation constraints (#1541).

Enforces SolverRule.HARD_MNT: not_bunk_with requests from the staff_not_bunk_with
form and the admin-UI manual channel become a HARD separation
(bunk[requester] != bunk[target]), not a soft objective term. The single
parent-paramount carve-out lives in _plan_parent_paramount_yields.

No impossibility predicate: cabins are not grade-hard-locked, so separation is
essentially always feasible (a camper can land in an adjacent-grade bunk,
penalized but legal). Rare genuine hard-vs-hard conflicts surface as
infeasibility for manual resolution (find_infeasibility_cause / Stream B #1638).
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, TypedDict

from bunking.logging_config import get_logger
from bunking.satisfaction.request_registry import SolverRule, rule_for
from bunking.sync.bunk_request_processor.core.models import RequestType

from .base import SolverContext
from .bunk_requests import get_or_create_request_sat_var

if TYPE_CHECKING:
    from collections.abc import Iterable

    from bunking.models_v2 import DirectBunkAssignment, DirectBunkRequest, DirectSolverInput

logger = get_logger(__name__)


def _is_hard_mnt(request: DirectBunkRequest) -> bool:
    """True iff the registry classifies this request's (source, type) as HARD_MNT."""
    source_field = request.source_field
    if not source_field:
        return False
    try:
        return rule_for(source_field, request.request_type) == SolverRule.HARD_MNT
    except ValueError:
        # Off-axis (source, type) combo — pipeline-hygiene issue, not HARD_MNT.
        logger.debug(
            "staff_separation: off-axis (source=%r, type=%r) request %s — not HARD_MNT",
            source_field,
            request.request_type,
            request.id,
        )
        return False


def _request_order_key(request: DirectBunkRequest) -> tuple[bool, str]:
    """Request order within one camper's wishes: the family's first pick, then request id.

    The first pick leads because the objective already ranks it first
    (``is_first_requested``, slot 0 of the diminishing-returns stack). The id
    breaks ties so the order never depends on the order rows were fetched in.
    """
    return (not request.is_first_requested, request.id)


def _plan_parent_paramount_yields(
    ctx: SolverContext, separations: list[DirectBunkRequest]
) -> dict[str, dict[str, Any]]:
    """Which separations yield to parent paramount, keyed by separation request id.

    One rule: if the enforced separations would block EVERY satisfiable
    Material-Parent (family form) wish of a camper, the separation guarding
    the camper's first blocked wish in request order (``_request_order_key``)
    yields, so the camper keeps exactly one family wish. All other separations
    stay enforced. A camper with a single MP wish is the 1-wish case of the
    same rule (#1541's original carve-out).

    "Blocked" means a bunk_with whose pair {camper, target} carries a separation,
    stored on either child. A family not_bunk_with or age_preference is never
    blocked by a separation, so either keeps the camper's wish set open (and a
    material age_preference never sits beside a possible form bunk_with: #1664
    suppresses it). Wishes impossible for other reasons, including a bunk_with
    target outside the solver, are already out of ``ctx.possible_requests``. A
    not_bunk_with toward a child outside the solver stays possible but gives
    the must-satisfy-one no term, so it neither blocks nor opens the set.

    When two separations guard the same pair, both yield — one alone would
    still keep the pair apart. Campers are planned fewest wishes first, so a
    one-wish camper's yield (the original carve-out) can open another camper's
    wish before that camper is planned, then by camper id, so the plan never
    depends on the order rows were fetched in. A yield only ever unblocks
    wishes, so one pass is enough. Returns the yield detail (protected_*) for
    ctx.staff_nbw_yields.
    """
    guards: dict[frozenset[int], list[DirectBunkRequest]] = {}
    for sep in separations:
        if sep.requested_person_cm_id is None:
            continue  # filtered by the caller; narrows the type
        guards.setdefault(frozenset((sep.requester_person_cm_id, sep.requested_person_cm_id)), []).append(sep)

    wishes_by_camper = {
        camper: sorted(
            (
                r
                for r in ctx.possible_requests.get(camper, [])
                if r.id in ctx.material_request_ids and _enters_must_satisfy_one(ctx, r)
            ),
            key=_request_order_key,
        )
        for camper in {cm for pair in guards for cm in pair}
    }

    plan: dict[str, dict[str, Any]] = {}
    yielded_pairs: set[frozenset[int]] = set()
    for camper in sorted(wishes_by_camper, key=lambda cm: (len(wishes_by_camper[cm]), cm)):
        wishes = wishes_by_camper[camper]
        blocked: list[tuple[DirectBunkRequest, frozenset[int]]] = []
        for wish in wishes:
            pair = _separated_pair(camper, wish, guards, yielded_pairs)
            if pair is None:
                break  # an open wish: parent paramount can be met without a yield
            blocked.append((wish, pair))
        else:
            if blocked:
                protected, pair = blocked[0]
                yielded_pairs.add(pair)
                for guard in guards[pair]:
                    plan[guard.id] = {"protected_parent_request_id": protected.id, "protected_camper_cm": camper}
    return plan


def _enters_must_satisfy_one(ctx: SolverContext, wish: DirectBunkRequest) -> bool:
    """False for a pair wish whose target is outside the solver: parent_paramount builds no term for it."""
    if wish.request_type not in (RequestType.BUNK_WITH.value, RequestType.NOT_BUNK_WITH.value):
        return True
    return wish.requested_person_cm_id in ctx.person_idx_map


def _separated_pair(
    camper: int,
    wish: DirectBunkRequest,
    guards: dict[frozenset[int], list[DirectBunkRequest]],
    yielded_pairs: set[frozenset[int]],
) -> frozenset[int] | None:
    """The separated pair blocking this wish, or None when the wish is open."""
    if wish.request_type != RequestType.BUNK_WITH.value or wish.requested_person_cm_id is None:
        return None
    pair = frozenset((camper, wish.requested_person_cm_id))
    if pair in guards and pair not in yielded_pairs:
        return pair
    return None


def add_staff_separation_constraints(ctx: SolverContext) -> None:
    """Force separation for staff/manual not_bunk_with (HARD_MNT), with MSO carve-out."""
    if ctx.is_constraint_disabled("staff_separation"):
        logger.info("staff_separation constraints DISABLED via debug settings")
        return

    separations = [
        r
        for requests in ctx.possible_requests.values()
        for r in requests
        if _is_hard_mnt(r)
        and r.requested_person_cm_id is not None  # malformed — dropped pre-solve; defensive
        and (r.requester_person_cm_id, r.requested_person_cm_id) not in ctx.staff_nbw_skip_pairs  # IIS probe
    ]
    yield_plan = _plan_parent_paramount_yields(ctx, separations)

    enforced = 0
    yielded = 0
    for r in separations:
        subject_cm = r.requester_person_cm_id
        target_cm = r.requested_person_cm_id

        protection = yield_plan.get(r.id)
        if protection is not None:
            ctx.staff_nbw_yields.append(
                {"nbw_request_id": r.id, "subject_cm": subject_cm, "target_cm": target_cm, **protection}
            )
            yielded += 1
            continue

        sat_var = get_or_create_request_sat_var(ctx, r)
        if sat_var is None:
            continue  # target not in roster ⇒ trivially separated
        if ctx.break_glass:
            # Break-glass: staff NBW becomes soft. Don't force separation;
            # leave sat_var free so the lex objective penalizes (1 - sat_var).
            # Record the relaxation for the post-solve compromise report.
            ctx.break_glass_nbw_relaxed.append(
                {"nbw_request_id": r.id, "subject_cm": subject_cm, "target_cm": target_cm}
            )
        else:
            ctx.model.Add(sat_var == 1)  # force separation
            enforced += 1

    logger.info(
        f"staff_separation: enforced={enforced}, yielded(parent-paramount)={yielded}, "
        f"relaxed(break-glass)={len(ctx.break_glass_nbw_relaxed)}"
    )


class BrokenStaffSeparation(TypedDict):
    """A pair staff asked to keep apart, in one cabin."""

    subject_cm: int
    target_cm: int
    bunk_name: str
    # Set when it gave way so this camper keeps one family request.
    protected_camper_cm: int | None


def staff_separations_broken(
    working_input: DirectSolverInput,
    assignments: Iterable[DirectBunkAssignment],
    staff_nbw_yields: Iterable[dict[str, Any]],
) -> list[BrokenStaffSeparation]:
    """The staff separations the final cabins do not keep, one entry per pair.

    Read from the cabins, not from what the model could give up: break-glass makes every separation breakable
    and then breaks as few as it can, and one that yielded can still end up kept. ``working_input`` is the set
    the solver placed, so a pair staff locked into a cabin is not in it.
    """
    bunk_of = {a.person_cm_id: a.bunk_cm_id for a in assignments}
    name_of = {b.campminder_id: b.name for b in working_input.bunks}
    protected = {y["nbw_request_id"]: y["protected_camper_cm"] for y in staff_nbw_yields}

    broken: dict[frozenset[int], BrokenStaffSeparation] = {}
    for request in working_input.requests:
        subject, target = request.requester_person_cm_id, request.requested_person_cm_id
        if target is None or request.status != "resolved" or not _is_hard_mnt(request):
            continue
        bunk = bunk_of.get(subject)
        if bunk is None or bunk != bunk_of.get(target):
            continue
        broken.setdefault(
            frozenset((subject, target)),
            {
                "subject_cm": subject,
                "target_cm": target,
                "bunk_name": name_of[bunk],
                "protected_camper_cm": protected.get(request.id),
            },
        )
    return list(broken.values())
