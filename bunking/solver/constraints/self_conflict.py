"""Self-conflict impossibility: a family asked both to bunk with and not to bunk with the same child.

Scope is the family's own input only: the form, and what is typed in by hand
after a call. A "not with" typed in by hand is a ban that stays in force, so of
such a pair only the other request is flagged.

A pair where either row came from staff (the staff do-not-bunk-with form or
AI-parsed staff notes — every source the registry files under the STAFF bucket)
is not a contradiction for the family to resolve, so it is left alone here:
``staff_separation`` enforces a staff separation, or yields it when it
would leave the camper no family wish to honor and records the yield; soft
staff notes are weighed by the objective.
"""

from bunking.models_v2 import DirectBunkRequest
from bunking.satisfaction.request_registry import RequestBucket, report_group_for
from bunking.solver.impossibility import (
    HardConstraintImpossibility,
    ImpossibilityContext,
    ImpossibilityReason,
    register,
)
from bunking.sync.bunk_request_processor.shared.constants import SourceField

_OPPOSITE: dict[str, str] = {
    "bunk_with": "not_bunk_with",
    "not_bunk_with": "bunk_with",
}


def _is_staff_sourced(req: DirectBunkRequest) -> bool:
    """True iff the registry files this request's source under the STAFF bucket.

    A missing or unknown source is not known to be staff, so it keeps the
    contradiction check.
    """
    if not req.source_field:
        return False
    try:
        return report_group_for(req.source_field) == RequestBucket.STAFF
    except ValueError:
        return False


class SelfConflictImpossibility(HardConstraintImpossibility):
    """Flag a family bunk_with or not_bunk_with request whose requester also has
    the opposite-polarity family request toward the same target camper.

    Staff-sourced rows never take part, on either side of the pair.

    Both sides of the contradictory pair are caught independently as the
    predicate iterates over each request in turn.
    """

    name: str = "self_conflict"

    def check_request(self, req: DirectBunkRequest, ctx: ImpossibilityContext) -> ImpossibilityReason | None:
        if req.request_type not in ("bunk_with", "not_bunk_with"):
            return None
        if not req.requested_person_cm_id:
            return None  # malformed — MalformedRequestImpossibility owns this
        if _is_staff_sourced(req):
            return None
        if req.source_field == SourceField.MANUAL and req.request_type == "not_bunk_with":
            return None  # what the family said last, and a ban: it holds

        target_cm_id = req.requested_person_cm_id
        opposite_type = _OPPOSITE[req.request_type]

        sibling_requests = ctx.input.requests_by_person.get(req.requester_person_cm_id, [])
        for sibling in sibling_requests:
            if sibling.id == req.id:
                continue
            if sibling.request_type != opposite_type:
                continue
            if sibling.requested_person_cm_id != target_cm_id:
                continue
            if _is_staff_sourced(sibling):
                continue
            requester = ctx.person_by_cm_id.get(req.requester_person_cm_id)
            target = ctx.person_by_cm_id.get(target_cm_id)
            requester_name = (
                f"{requester.first_name} {requester.last_name}".strip()
                if requester
                else str(req.requester_person_cm_id)
            )
            target_name = f"{target.first_name} {target.last_name}".strip() if target else str(target_cm_id)
            return ImpossibilityReason(
                code="self_conflict",
                message=(
                    f"{requester_name} has both a {req.request_type!r} and a "
                    f"{opposite_type!r} request toward {target_name} — "
                    f"these are contradictory and cannot both be satisfied."
                ),
                detail={
                    "conflicting_request_id": sibling.id,
                    "requested_person_cm_id": target_cm_id,
                    "this_type": req.request_type,
                    "conflicting_type": opposite_type,
                },
            )
        return None


register(SelfConflictImpossibility())
