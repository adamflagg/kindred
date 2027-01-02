"""
Shared impossibility detection for hard solver constraints.

Each per-request or per-pair hard-constraint module registers a
HardConstraintImpossibility predicate via HARD_CONSTRAINT_REGISTRY.
``validate_impossibility`` runs all registered predicates in two layers
(request, pair) and returns a structured ``ImpossibilityReport``.

The meta ``parent_paramount`` must-satisfy-one constraint registers no
predicate of its own — its impossibility (every MP request for a camper
is impossible) is derived from the per-request predicates above.

Both ``api.routers.solver.pre_validate_solver`` and
``DirectBunkingSolver._validate_requests`` delegate here. The registry
discipline test (``tests/unit/solver/impossibility/test_registry.py``)
checks the registered predicates against ``EXPECTED_HARD_PREDICATES``, a
list kept by hand in that file. It does not find constraint modules by
itself: when you add a hard constraint, add its predicate's name to the
list, or a missing predicate goes unnoticed.
"""

from collections import defaultdict
from copy import replace
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from bunking.config import ConfigLoader
from bunking.logging_config import get_logger
from bunking.models_v2 import DirectBunk, DirectBunkRequest, DirectPerson, DirectSolverInput
from bunking.satisfaction.bucket import RequestBucket, classify_request

logger = get_logger(__name__)


class ImpossibilityReason(NamedTuple):
    code: str
    message: str
    detail: dict[str, Any]


@dataclass(frozen=True)
class ImpossibilityContext:
    """Read-only context passed to predicates. Predicates never mutate."""

    input: DirectSolverInput
    config: ConfigLoader
    person_by_cm_id: dict[int, DirectPerson]
    person_session: dict[int, int]
    bunks_by_session: dict[int, list[DirectBunk]]
    # The solver roster: every person cm_id present in the input. Equals
    # person_by_cm_id.keys(); kept as an explicit set so membership-test intent
    # ("is this requestee in the solver?") reads clearly in predicates.
    roster_cm_ids: frozenset[int]


@dataclass
class ImpossibleItem:
    request_id: str
    reason_code: str
    reason_message: str
    request_type: str
    requester: dict[str, Any]
    requestee: dict[str, Any] | None
    detail: dict[str, Any]
    # RequestBucket.value; None when source_field missing or unknown.
    # Defaults to None so existing test fixtures that construct ImpossibleItem
    # directly (e.g., tests/unit/api/routers/test_pre_validate_endpoint.py)
    # don't have to be updated for this additive change.
    bucket: str | None = None
    # The request's own words. A friend who is not on the board has no requestee record, only the name.
    source_field: str | None = None
    requested_name: str | None = None
    wrote: str | None = None


@dataclass
class ImpossibilityReport:
    total_impossible: int = 0
    affected_campers: int = 0
    by_reason: dict[str, list[ImpossibleItem]] = field(default_factory=dict)
    flat: list[ImpossibleItem] = field(default_factory=list)
    # Camper-level rollup: roster campers whose ENTIRE Material-Parent request
    # set is impossible. Each entry: {cm_id, name, grade, gender, session_cm_id,
    # reason_codes}. Derived from `flat` — see validate_impossibility / _camper_dict.
    mp_campers_entirely_impossible: list[dict[str, Any]] = field(default_factory=list)
    # Camper-level rollup: roster campers with ≥1 resolved request whose ENTIRE
    # resolved request set is impossible. Superset of mp_campers_entirely_impossible
    # (covers STAFF and IMMATERIAL_PARENT buckets too). Powers the
    # `unsatisfied_no_possible` diagnostic — input-property, invariant across
    # solve outcomes.
    campers_no_resolved_possible: list[dict[str, Any]] = field(default_factory=list)
    # request_id-unique counts per RequestBucket.value. bucket=None items are excluded.
    # Used by the admin modal's filter chips so they show counts without re-aggregating.
    by_bucket_count: dict[str, int] = field(default_factory=dict)


def filter_immaterial_requests(report: ImpossibilityReport) -> ImpossibilityReport:
    """Return a copy of *report* with IMMATERIAL_PARENT (socialize_with) entries removed.

    Group 65 #1537 — the pre-check should not surface socialize_with requests:
    parent age-pref dropdowns are not actionable signals for staff.

    ``total_impossible`` / ``affected_campers`` are re-derived from the filtered
    flat list with request-id (resp. cm_id) dedup, matching the counting in
    ``validate_impossibility``. A request impossible for >1 reason appears once
    per reason in ``flat`` (Layer 2 records every overlapping blocker), so a
    plain ``len(flat)`` would double-count it.

    ``by_bucket_count`` is already request-id-unique per bucket, so dropping the
    immaterial key is sufficient. ``mp_campers_entirely_impossible`` is left
    untouched (MP-only by definition). ``campers_no_resolved_possible`` is also
    left untouched: it powers the solver-side ``unsatisfied_no_possible``
    diagnostic and must stay an input-property invariant, independent of which
    buckets the pre-check chooses to display.
    """
    immaterial_bucket = RequestBucket.IMMATERIAL_PARENT.value

    filtered_flat = [item for item in report.flat if item.bucket != immaterial_bucket]
    filtered_by_reason = {
        reason_code: [item for item in items if item.bucket != immaterial_bucket]
        for reason_code, items in report.by_reason.items()
    }
    filtered_by_bucket_count = {
        bucket: count for bucket, count in report.by_bucket_count.items() if bucket != immaterial_bucket
    }

    return replace(
        report,
        flat=filtered_flat,
        by_reason=filtered_by_reason,
        total_impossible=len({item.request_id for item in filtered_flat}),
        affected_campers=len(
            {item.requester.get("cm_id") for item in filtered_flat if item.requester.get("cm_id") is not None}
        ),
        by_bucket_count=filtered_by_bucket_count,
    )


class HardConstraintImpossibility:
    """Base class for per-constraint impossibility predicates.

    Override the layers that apply. Default returns None (not impossible).
    Subclasses MUST set ``name`` to a unique string.
    """

    name: str = ""

    def check_request(self, req: DirectBunkRequest, ctx: ImpossibilityContext) -> ImpossibilityReason | None:
        return None

    def check_pair(self, req: DirectBunkRequest, ctx: ImpossibilityContext) -> ImpossibilityReason | None:
        return None


HARD_CONSTRAINT_REGISTRY: list[HardConstraintImpossibility] = []


def register(predicate: HardConstraintImpossibility) -> None:
    """Append a predicate to the registry. Idempotent by name."""
    if not predicate.name:
        raise ValueError(f"Predicate {type(predicate).__name__} must set .name")
    if any(p.name == predicate.name for p in HARD_CONSTRAINT_REGISTRY):
        return
    HARD_CONSTRAINT_REGISTRY.append(predicate)


def _camper_dict(person: DirectPerson) -> dict[str, Any]:
    return {
        "cm_id": person.campminder_person_id,
        "name": f"{person.first_name} {person.last_name}".strip(),
        "grade": person.grade,
        "gender": person.gender,
        "session_cm_id": person.session_cm_id,
    }


def _record_item(
    report: ImpossibilityReport,
    req: DirectBunkRequest,
    reason: ImpossibilityReason,
    ctx: ImpossibilityContext,
) -> None:
    requester = ctx.person_by_cm_id.get(req.requester_person_cm_id)
    requestee = ctx.person_by_cm_id.get(req.requested_person_cm_id) if req.requested_person_cm_id else None

    # Bucket classification with safe fallback (mirrors the precedent in classify_request callers).
    # An unknown source_field surfaces as bucket=None — the modal renders these in an
    # "Unbucketed" section so they're still visible but flagged as a data-hygiene gap.
    bucket: str | None = None
    if req.source_field:
        try:
            bucket = classify_request(req.source_field).value
        except ValueError:
            logger.debug(
                "impossibility: unknown source_field source_field=%r request_id=%r bucket=None",
                req.source_field,
                req.id,
            )

    item = ImpossibleItem(
        request_id=req.id,
        reason_code=reason.code,
        reason_message=reason.message,
        request_type=req.request_type,
        requester=_camper_dict(requester) if requester else {"cm_id": req.requester_person_cm_id},
        requestee=_camper_dict(requestee) if requestee else None,
        detail=reason.detail,
        bucket=bucket,
        source_field=req.source_field,
        requested_name=req.requested_person_name,
        wrote=req.original_text,
    )
    report.flat.append(item)
    report.by_reason.setdefault(reason.code, []).append(item)


def _build_context(input_data: DirectSolverInput, config: ConfigLoader) -> ImpossibilityContext:
    person_by_cm_id = {p.campminder_person_id: p for p in input_data.persons}
    person_session = {p.campminder_person_id: p.session_cm_id for p in input_data.persons}
    bunks_by_session: dict[int, list[DirectBunk]] = defaultdict(list)
    for bunk in input_data.bunks:
        bunks_by_session[bunk.session_cm_id].append(bunk)
    return ImpossibilityContext(
        input=input_data,
        config=config,
        person_by_cm_id=person_by_cm_id,
        person_session=person_session,
        bunks_by_session=dict(bunks_by_session),
        roster_cm_ids=frozenset(person_by_cm_id),
    )


def validate_impossibility(input_data: DirectSolverInput, config: ConfigLoader) -> ImpossibilityReport:
    """Run all registered predicates. Returns structured report.

    Multi-reason recording in Layer 2: a single ``bunk_with`` / ``not_bunk_with``
    request that violates multiple per-pair predicates (e.g. cross-gender AND
    grade-distant) is recorded in EVERY matching ``by_reason`` bucket. This
    means staff see all the reasons a request is impossible, not just the one
    whose predicate registered first. Per-bucket counts (``len(by_reason[code])``)
    reflect how many requests cite that reason; ``total_impossible`` and
    ``affected_campers`` dedupe at the request and camper level respectively.
    """
    ctx = _build_context(input_data, config)
    report = ImpossibilityReport()
    seen: set[str] = set()

    # Layer 1: per-request — predicates here check non-overlapping request
    # shapes (malformed vs age_preference), so first-match-wins is correct.
    for req in input_data.requests:
        if req.id in seen:
            continue
        for predicate in HARD_CONSTRAINT_REGISTRY:
            reason = predicate.check_request(req, ctx)
            if reason is not None:
                _record_item(report, req, reason, ctx)
                seen.add(req.id)
                break

    # Layer 2: per-pair — multi-reason. Each predicate that matches gets to
    # record the request in its bucket so staff see all overlapping blockers.
    for req in input_data.requests:
        if req.id in seen:
            continue
        if req.request_type not in ("bunk_with", "not_bunk_with"):
            continue
        matched = False
        for predicate in HARD_CONSTRAINT_REGISTRY:
            reason = predicate.check_pair(req, ctx)
            if reason is not None:
                _record_item(report, req, reason, ctx)
                matched = True
        if matched:
            seen.add(req.id)

    # Dedupe at the request-id level — a request appearing in N buckets is
    # ONE impossible request, not N. Same for the affected-campers headline.
    report.total_impossible = len({item.request_id for item in report.flat})
    report.affected_campers = len(
        {item.requester.get("cm_id") for item in report.flat if item.requester.get("cm_id") is not None}
    )

    # Per-bucket request-id-unique counts (mirrors total_impossible's dedup).
    seen_per_bucket: dict[str, set[str]] = {}
    for item in report.flat:
        if item.bucket is None:
            continue
        seen_per_bucket.setdefault(item.bucket, set()).add(item.request_id)
    report.by_bucket_count = {bucket: len(ids) for bucket, ids in seen_per_bucket.items()}

    # Camper-level rollup: a roster camper whose ENTIRE Material-Parent request
    # set is impossible gets zero parent requests honored under the hard MP
    # constraint. Pure derived property of `flat` — single source of truth for
    # both parent_paramount and the pre-validate endpoint.
    impossible_ids = {item.request_id for item in report.flat}

    from bunking.satisfaction.bucket import compute_material_request_ids  # noqa: PLC0415

    material_ids = compute_material_request_ids(input_data.requests_by_person, impossible_ids)

    reasons_by_request: dict[str, set[str]] = defaultdict(set)
    for item in report.flat:
        reasons_by_request[item.request_id].add(item.reason_code)

    for cm_id, requests in input_data.requests_by_person.items():
        person = ctx.person_by_cm_id.get(cm_id)
        if person is None:
            continue  # requester not in the roster — out of scope
        mp_requests = [r for r in requests if r.id in material_ids]
        if not mp_requests:
            continue
        if not all(r.id in impossible_ids for r in mp_requests):
            continue  # >=1 possible MP request — solver-actionable, not "entirely impossible"
        reason_codes: set[str] = set()
        for r in mp_requests:
            reason_codes |= reasons_by_request.get(r.id, set())
        entry = _camper_dict(person)
        entry["reason_codes"] = sorted(reason_codes)
        report.mp_campers_entirely_impossible.append(entry)

    # Camper-level rollup: campers with ≥1 resolved request whose every resolved
    # request is impossible. Scoped to resolved status (the diagnostic ignores
    # pending/declined — solver scope only). Input-property by construction.
    for cm_id, requests in input_data.requests_by_person.items():
        person = ctx.person_by_cm_id.get(cm_id)
        if person is None:
            continue
        resolved = [r for r in requests if r.status == "resolved"]
        if not resolved:
            continue
        if not all(r.id in impossible_ids for r in resolved):
            continue
        reason_codes_all: set[str] = set()
        for r in resolved:
            reason_codes_all |= reasons_by_request.get(r.id, set())
        entry = _camper_dict(person)
        entry["reason_codes"] = sorted(reason_codes_all)
        report.campers_no_resolved_possible.append(entry)

    return report


# ---- Predicate registrations (populated by individual constraint modules) ----
# Import-time side-effect: each constraint module's predicate registers itself
# when imported. Importing via importlib (rather than ``from … import x``) keeps
# the names out of the module namespace so ruff's unused-import fixer can't
# strip them. Critically, this guarantees every predicate is loaded when
# validate_impossibility is called from any entry point (e.g. the pre-validate
# endpoint, which does not load the full DirectBunkingSolver import graph).
# Order is not significant.
import importlib as _importlib  # noqa: E402

for _module_name in (
    "age_preference",
    "bunk_requests",
    "gender",
    "grade_spread",
    "self_conflict",
    "session_boundary",
):
    _importlib.import_module(f"bunking.solver.constraints.{_module_name}")
