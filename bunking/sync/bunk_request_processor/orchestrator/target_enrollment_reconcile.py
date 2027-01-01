"""Phase C: bidirectional enrollment reconciliation sidecar.

After the OBR-driven pipeline completes, and on a run with no new answers to read, sweep
`bunk_requests` so each row still says what `disposition/disposition_rules.py` would say about
today's enrollment of the camper it names:

  FORWARD (a request that is not declined):
    - bunk_with: the friend is not coming, or is in another session → declined
      (target_not_attending, session_mismatch).
    - not_bunk_with: the other camper is not coming → declined. In another summer session the two
      are apart already, so the request keeps its status (resolved reads cross_session_satisfied).

  REVERSE (a request declined for one of the enrollment reasons, whose requester is in the session):
    - the other camper is now enrolled in the session → pending, enrollment_change.
    - not_bunk_with, now in another summer session → resolved, or pending for review below the
      confidence at which the rules resolve a separation, or when a first name alone was not enough.
    Other declines (self_referential, requester_not_attending, a manual decline) stay declined, and so
    does one reconcile_request_lifecycle is holding for a requester who left the session.

  A BOY AND A GIRL (both are in the session, and it is not an all-gender one and has not ended):
    - a bunk_with matching approved → declined, boy_and_girl. That reaches the requests made before the
      rule, and a gender corrected in CampMinder. One that waits keeps waiting.
    - one matching approved on a first name alone, a not_bunk_with too → pending, first_name_boy_and_girl.
    - one declined for it that no longer fits → pending, needs_review.
    What staff approved, rejected, merged or made by hand stays.

A session staff marked cancelled is not one anybody is enrolled in, but the mark alone changes no row here.

"The session" is the one the request is filed under. When the other camper is not in it but shares
another with the requester, who can be in two, the request moves there first (owner ruling, 2026-12-23),
unless that session has ended.

Active enrollment is keyed per-session: a person can be enrolled in
multiple sessions in the same year, and a separate cancelled/withdrawn row
on another session does not invalidate their active enrollments. Phase C
treats only `status_id == 2` rows as authoritative for "where this person
currently is". Waitlisted is not enrolled (owner ruling, 2026-12-23): a request
naming a waitlisted camper is declined, one staff approved included, until the
camper gets in.

This is the requestee-side complement to:
  - the orphan purge in the Go bunk_requests CSV sync (deletes BRs/OBRs
    when the requester is no longer enrolled)
  - reconcile_request_lifecycle (declines a moved requester's old-session BRs
    and marks their OBRs unprocessed so process_requests rebuilds them)

Both halves running together close the gap where attendee state changes
silently leave stale `resolved` rows in `bunk_requests` between CSV uploads.
"""

from collections import Counter
from collections.abc import Collection, Mapping
from dataclasses import dataclass, replace
from typing import Any, Literal

from api.utils.cancelled import is_cancelled
from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER
from api.utils.session_metrics import get_person_from_expand
from bunking.camp_time import pacific_today
from bunking.logging_config import get_logger

from ..core.constants import CONFIDENCE_THRESHOLDS
from ..core.models import RequestStatus, RequestType
from ..data.repositories.session_repository import VALID_BUNKING_SESSION_TYPES
from ..disposition.boy_and_girl import REASON as BOY_AND_GIRL
from ..disposition.boy_and_girl import are_boy_and_girl
from ..disposition.disposition_rules import NOT_BUNK_WITH_THRESHOLD, determine_disposition
from ..disposition.first_name_alone import BOY_AND_GIRL as FIRST_NAME_BOY_AND_GIRL
from ..disposition.first_name_alone import FULLER_NAME_KEY, is_first_name_alone
from ..disposition.first_name_alone import METADATA_KEY as FIRST_NAME_NOT_ENOUGH
from ..shared.constants import ENROLLED_STATUS_ID, SourceField
from ..shared.request_session import session_is_over, session_to_count_in

logger = get_logger(__name__)

# Decline reasons that are eligible for reopen when the target re-enrolls.
# Other reasons (self_referential, requester_not_attending, empty/manual) stay declined.
# target_not_enrolled is included because it signals the target had no bunking session at
# the time of decline (emitted by disposition_rules.py); once they enroll, the BR should
# reopen just like target_not_attending.
_REOPEN_ELIGIBLE_REASONS: frozenset[str] = frozenset(
    {"target_not_attending", "session_mismatch", "target_not_enrolled"}
)

# The reasons the rules resolve a request with. Any other on a resolved one is staff's approval of it: Approve leaves the
# reason that was there, and older approvals have no staff_touched.
_SEPARATION_MET = ("auto_resolved", "cross_session_satisfied")  # in one session, in two
_MATCHED_REASONS = frozenset({"exact_match", "reciprocal_match", "high_confidence_match", *_SEPARATION_MET})

# reconcile_request_lifecycle's note, in metadata, of what a request was before it declined it
# because the requester left the session (SessionMoveKey in pocketbase/bunk_requests/hooks.go).
_SESSION_MOVE_KEY = "before_session_move"


@dataclass(frozen=True)
class TargetReconcileAction:
    """A single bunk_requests row to update.

    action="decline": flip to declined with the given enrollment-state reason.
    action="reopen":  a declined row comes back as `status`.
    action="update":  a resolved separation or a declined request gets the reason that now fits it, one approved on a
                      first name alone waits for staff, or a request moves as it is.
    `session_id`:     the session it moves to, None to stay.
    """

    bunk_request_id: str
    action: Literal["decline", "reopen", "update"]
    reason: str
    status: str = "pending"  # not read for a decline
    session_id: int | None = None


# sync_runs columns that say an attendee sync may have dropped someone who is still enrolled.
_INCOMPLETE_SYNC_COUNTS = {
    "errors_count": "counted errors",
    "rejected_count": "rejected records",
    "deleted_count": "removed rows",
}

_STAT_KEY = {"decline": "declined_count", "reopen": "reopened_count", "update": "updated_count"}


def _no_changes(errors: int = 0) -> dict[str, int]:
    return {"declined_count": 0, "reopened_count": 0, "updated_count": 0, "error_count": errors}


def compute_target_reconcile_actions(
    bunk_requests: list[dict[str, Any]],
    active_sessions_by_cm_id: dict[int, set[int]],
    bunking_session_ids: set[int] | None = None,
    sessions_over: Collection[int] = (),
    genders: Mapping[int, str | None] | None = None,
    all_gender_sessions: Collection[int] = (),
) -> list[TargetReconcileAction]:
    """Pure-function decision: which BRs need to change, and to what.

    Args:
        bunk_requests: rows with at least `id`, `requester_id`, `requestee_id`,
            `session_id`, `request_type`, `status`, `disposition_reason`, `confidence_score`
            and `staff_touched` keys, and `metadata`, `source_field` and `resolution_method` when they have any.
        active_sessions_by_cm_id: cm_id → set of session_cm_ids the person is
            actively enrolled in (status_id == 2). A person absent from this
            map has no active enrollment and is treated as not attending.
        bunking_session_ids: which of those sessions have cabins to request (main, embedded, ag).
            A family weekend is not a session two campers can be apart in.
        sessions_over: which of them have ended. No request moves into one.
        genders: CampMinder's gender field of each enrolled camper. One who is not in it was not read.
        all_gender_sessions: which of them mix boys and girls.

    Returns:
        One `TargetReconcileAction` per BR whose status or reason should change; a BR that
        already reads right gets none. Rows with no `requestee_id` (placeholders, age
        preferences) or with a negative-hash placeholder `requestee_id`
        (unresolved-name rows from orchestrator.generate_unresolved_person_id)
        are skipped — those are not real cm_ids and never carried an enrollment
        claim.
    """
    bunking = bunking_session_ids or set()
    known = genders or {}
    actions: list[TargetReconcileAction] = []
    stored = {_unique_key(br, br.get("session_id")) for br in bunk_requests}
    for br in bunk_requests:
        requestee = br.get("requestee_id")
        if not requestee or requestee < 0:
            continue
        requester = br.get("requester_id")
        filed = br["session_id"]
        requester_in = active_sessions_by_cm_id.get(requester, set()) if requester else set()
        requester_here = not requester or filed in requester_in
        enrolled = active_sessions_by_cm_id.get(requestee, set())
        session = session_to_count_in(filed, requester_in & bunking, enrolled, sessions_over)
        if session != filed and (not requester_here or _unique_key(br, session) in stored):
            session = filed
        here = session in enrolled
        target = _TargetEnrollment(here=here, elsewhere=not here and bool(enrolled & bunking), anywhere=bool(enrolled))
        read = bool(requester) and {requester, requestee} <= known.keys()
        apart = session not in all_gender_sessions and are_boy_and_girl(known.get(requester or 0), known.get(requestee))
        declined = br.get("status") == "declined"
        action = _action_for_declined(br, target, apart) if declined else _action_for_live(br, target)
        if here and read and requester_here and session not in sessions_over:
            action = _action_for_boy_and_girl(br, apart, action)
        if session != filed and (action or br.get("status") != "declined"):
            action = action or TargetReconcileAction(
                br["id"], "update", br.get("disposition_reason") or "", br.get("status") or "pending"
            )
            action = replace(action, session_id=session)
            stored.add(_unique_key(br, session))
        # A requester who left the session took the request with them: reconcile_request_lifecycle
        # declines it and notes what it was, so nothing here brings it back or changes it first.
        if action and (requester_here or action.action == "decline"):
            actions.append(action)
    return actions


def _unique_key(br: dict[str, Any], session_id: int | None) -> tuple[Any, ...]:
    """What the table's unique index would hold for this request in that session (the rows are of one year)."""
    return (br.get("requester_id"), br.get("requestee_id"), br.get("request_type"), session_id, br.get("source_field"))


@dataclass(frozen=True)
class _TargetEnrollment:
    """Where the named camper is enrolled, seen from the request's session (the one it moves to, if it does)."""

    here: bool  # in the session
    elsewhere: bool  # not in it, but in another summer session
    anywhere: bool  # in anything, a family weekend included


def _action_for_declined(br: dict[str, Any], target: _TargetEnrollment, apart: bool) -> TargetReconcileAction | None:
    """Bring back a request that was declined only for where the other camper was. `apart`: a boy and a girl."""
    if (br.get("disposition_reason") or "") not in _REOPEN_ELIGIBLE_REASONS:
        return None
    # Requester back again: that job still puts the request back as it stood, staff's
    # approval included. This phase also runs on uploads, so it can get here first.
    if _session_move_will_restore(br):
        return None
    if target.here:
        return TargetReconcileAction(br["id"], "reopen", "enrollment_change")
    # Reject on a request already declined changes nothing but staff_touched, so this may be staff's
    # own decline. A friend enrolling in the session is news they get to see; nothing less is.
    if br.get("staff_touched"):
        return None
    if target.elsewhere and br.get("request_type") == "not_bunk_with":
        metadata = _metadata(br)
        merged = metadata.get("merged_from")  # staff's work: they look again, as for any merged one
        now = FIRST_NAME_BOY_AND_GIRL if apart and _only_a_first_name(metadata) else None
        if not merged and (waits := metadata.get(FIRST_NAME_NOT_ENOUGH) or now):
            return TargetReconcileAction(br["id"], "reopen", waits)
        if not merged and (br.get("confidence_score") or 0) >= NOT_BUNK_WITH_THRESHOLD:
            return TargetReconcileAction(br["id"], "reopen", "cross_session_satisfied", "resolved")
        return TargetReconcileAction(br["id"], "reopen", "needs_review")
    return None


def _action_for_live(br: dict[str, Any], target: _TargetEnrollment) -> TargetReconcileAction | None:
    """Decline a request the other camper's enrollment has ended, or correct what it reads."""
    if target.here or (target.elsewhere and br.get("request_type") == "not_bunk_with"):
        reason, fits = br.get("disposition_reason") or "", _SEPARATION_MET[target.elsewhere]
        if br.get("status") == "resolved" and reason in _SEPARATION_MET and reason != fits:
            return TargetReconcileAction(br["id"], "update", fits, "resolved")
        return None
    reason = "session_mismatch" if target.anywhere else "target_not_attending"
    return TargetReconcileAction(br["id"], "decline", reason)


def _action_for_boy_and_girl(
    br: dict[str, Any], apart: bool, action: TargetReconcileAction | None
) -> TargetReconcileAction | None:
    """What becomes of a request both campers are in the session for. `apart`: a boy and a girl, so no cabin holds them.

    `action` is what their enrollment alone asks for, and stands unless this knows better. Staff's own work stays.
    """
    metadata = _metadata(br)
    if br.get("staff_touched") or metadata.get("merged_from") or br.get("source_field") == SourceField.MANUAL:
        return action
    reason = br.get("disposition_reason") or ""
    declined = br.get("status") == "declined"
    approved = br.get("status") == "resolved" and reason in _MATCHED_REASONS
    if not apart:
        fits_again = declined and reason == BOY_AND_GIRL
        return TargetReconcileAction(br["id"], "reopen", "needs_review") if fits_again else action
    if _only_a_first_name(metadata):  # for staff: somebody else was probably meant
        return TargetReconcileAction(br["id"], "update", FIRST_NAME_BOY_AND_GIRL) if approved else action
    if br.get("request_type") != "bunk_with":
        return action
    if approved:
        return TargetReconcileAction(br["id"], "decline", BOY_AND_GIRL)
    if declined and action and _would_be_declined(br):  # it would come back; any other keeps its own reason
        return TargetReconcileAction(br["id"], "update", BOY_AND_GIRL, "declined")
    return action


def _would_be_declined(br: dict[str, Any]) -> bool:
    """Whether the rules, asked about this boy and girl today, are sure enough of the stored match to decline it."""
    today = determine_disposition(
        RequestType.BUNK_WITH,
        resolution_method=br.get("resolution_method") or "",
        match_confidence=br.get("confidence_score") or 0,
        is_reciprocal=bool(_metadata(br).get("is_reciprocal")),
        auto_resolve_threshold=CONFIDENCE_THRESHOLDS["resolved"],
        boy_and_girl=True,
    )
    return today.status == RequestStatus.DECLINED


def _only_a_first_name(metadata: dict[str, Any]) -> bool:
    """Whether no answer behind this request says more than a first name, a staff note's that it was joined with too."""
    return is_first_name_alone(metadata.get(FULLER_NAME_KEY) or metadata.get("target_name"))


def _metadata(br: dict[str, Any]) -> dict[str, Any]:
    metadata = br.get("metadata")
    return metadata if isinstance(metadata, dict) else {}


def _session_move_will_restore(br: dict[str, Any]) -> bool:
    """Whether reconcile_request_lifecycle puts this declined request back itself.

    Mirrors restoreAfterReturn there. A merge makes a request staff's own, an older one may have copied
    another's note onto it, and that job then goes only by a note naming this request (staffRequestKey). Any other
    merged one comes up for review here instead. A staff save drops the note, so it needs no check.
    """
    metadata = _metadata(br)
    if _SESSION_MOVE_KEY not in metadata:
        return False
    return not metadata.get("merged_from") or metadata[_SESSION_MOVE_KEY].get("staff_request") == br["id"]


def reconcile_targets(pb_client: Any, year: int) -> dict[str, int]:
    """Run Phase C and return its counts under the names a processing run reports them by. It never raises."""
    try:
        counts = run_target_reconcile_phase(pb_client, year)
    except Exception:
        logger.exception("target_reconcile phase raised; continuing")
        counts = _no_changes(errors=1)
    logger.info(
        f"Phase C target-reconcile: declined={counts['declined_count']}, reopened={counts['reopened_count']}, "
        f"updated={counts['updated_count']}, errors={counts['error_count']}"
    )
    return {
        "target_declined_count": counts["declined_count"],
        "target_reopened_count": counts["reopened_count"],
        "target_updated_count": counts["updated_count"],
        "target_declined_errors": counts["error_count"],
    }


def run_target_reconcile_phase(pb_client: Any, year: int) -> dict[str, int]:
    """End-to-end Phase C runner.

    Fetches the year's attendees and bunk_requests, computes which BRs should
    change, and applies the updates. Empty inputs ⇒ empty stats.

    Errors are caught and logged; this phase MUST NOT fail the surrounding
    pipeline (it's a sidecar that is usually empty).

    Returns stats dict: {"declined_count": int, "reopened_count": int, "updated_count": int, "error_count": int}
    """
    try:
        attendees = pb_client.collection("attendees").get_full_list(
            query_params={"filter": f"year = {year} && {LIVE_FILTER}", "expand": "person,session"},
        )
    except Exception as e:
        logger.warning(f"target_reconcile: failed to fetch attendees: {e}")
        return _no_changes(errors=1)

    active_sessions_by_cm_id: dict[int, set[int]] = {}
    before_marks: dict[int, set[int]] = {}  # the same with the sessions staff marked cancelled
    marked: set[int] = set()
    bunking_session_ids: set[int] = set()
    sessions_over: set[int] = set()
    all_gender_sessions: set[int] = set()
    genders: dict[int, str | None] = {}
    today = pacific_today()
    for a in attendees:
        person_id = getattr(a, "person_id", None)
        if getattr(a, "status_id", None) != ENROLLED_STATUS_ID:
            continue
        session_cm_id = _attendee_session_cm_id(a)
        if not person_id or session_cm_id is None:
            continue
        before_marks.setdefault(int(person_id), set()).add(session_cm_id)
        if is_cancelled(_session(a)):
            marked.add(session_cm_id)
        else:
            active_sessions_by_cm_id.setdefault(int(person_id), set()).add(session_cm_id)
        if person := get_person_from_expand(a):
            genders[int(person_id)] = (
                person.get("gender") if isinstance(person, dict) else getattr(person, "gender", None)
            )
        if _session_field(a, "session_type") in VALID_BUNKING_SESSION_TYPES:
            bunking_session_ids.add(session_cm_id)
            if _session_field(a, "session_type") == "ag":
                all_gender_sessions.add(session_cm_id)
            if session_is_over(_session(a), today):
                sessions_over.add(session_cm_id)

    try:
        brs = pb_client.collection("bunk_requests").get_full_list(
            query_params={"filter": f"year = {year}"},
        )
    except Exception as e:
        logger.warning(f"target_reconcile: failed to fetch bunk_requests: {e}")
        return _no_changes(errors=1)

    br_dicts: list[dict[str, Any]] = [
        {
            "id": getattr(br, "id", None),
            "requester_id": getattr(br, "requester_id", None),
            "requestee_id": getattr(br, "requestee_id", None),
            "session_id": getattr(br, "session_id", None),
            "request_type": getattr(br, "request_type", None),
            "status": getattr(br, "status", None),
            "disposition_reason": getattr(br, "disposition_reason", None),
            "confidence_score": getattr(br, "confidence_score", None),
            "staff_touched": getattr(br, "staff_touched", None),
            "metadata": getattr(br, "metadata", None),
            "source_field": getattr(br, "source_field", None),
            "resolution_method": getattr(br, "resolution_method", None),
        }
        for br in brs
    ]

    actions = compute_target_reconcile_actions(
        bunk_requests=br_dicts,
        active_sessions_by_cm_id=active_sessions_by_cm_id,
        bunking_session_ids=bunking_session_ids,
        sessions_over=sessions_over,
        genders=genders,
        all_gender_sessions=all_gender_sessions,
    )
    if marked:
        # Marking a session cancelled changes no stored request, or taking the mark off could not bring back what
        # staff approved. So a row changes only as enrollment alone would change it too. Nothing moves into a cancelled
        # session, so a friend who left this one is not held here by another they shared, and a camper to keep apart
        # who is now only on one is declined, not apart. Out of a cancelled session a row moves as without the mark.
        without_marks = {
            a.bunk_request_id: a
            for a in compute_target_reconcile_actions(
                bunk_requests=br_dicts,
                active_sessions_by_cm_id=before_marks,
                bunking_session_ids=bunking_session_ids,
                sessions_over=sessions_over | marked,
                genders=genders,
                all_gender_sessions=all_gender_sessions,
            )
        }
        actions = [
            *(a for a in without_marks.values() if a.session_id),
            *(
                a
                for a in actions
                if (same := without_marks.get(a.bunk_request_id))
                and not same.session_id
                and (same.action == a.action or same.reason == "cross_session_satisfied")
            ),
        ]
    # A move says "not in the request's own session" off the same table a decline does.
    held = [a for a in actions if a.action == "decline" or a.session_id]
    if held and (hold := _decline_hold_reason(pb_client, year)):
        logger.warning(
            f"target_reconcile: {len(held)} declines and moves wait for a complete attendee sync (year={year}): {hold}"
        )
        actions = [a for a in actions if a not in held]
    if not actions:
        logger.debug(f"target_reconcile: no actions for year={year}")
        return _no_changes()

    to_do = Counter(a.action for a in actions)
    logger.info(
        f"target_reconcile: {to_do['decline']} to decline, {to_do['reopen']} to reopen, {to_do['update']} to update "
        f"(year={year}, active_targets={len(active_sessions_by_cm_id)})"
    )
    return apply_target_reconcile(pb_client, actions)


def _decline_hold_reason(pb_client: Any, year: int) -> str:
    """Why the declines must wait a run, or "" when the season's newest attendee sync was complete enough to trust.

    A decline reads "no longer enrolled" off the attendees table, and an incomplete sync can thin that table out
    for a night. Mirrors enrollmentDeleteHoldReason in pocketbase/sync/stranded_assignment_cleanup.go, which says how
    each case drops a row. A real cancellation changes a row's status and removes none, so it is not held. Unlike
    there, a season with no sync on record is not held: nothing says its rows are short, and nothing is deleted here.
    """
    try:
        newest = pb_client.collection("sync_runs").get_list(
            1,
            1,
            query_params={
                "filter": f'service = "attendees" && year = {year} && dry_run = false',
                "sort": "-started,-id",
            },
        )
        for run in newest.items:
            if run.status != "success":
                return "the latest attendee sync failed"
            for count, what in _INCOMPLETE_SYNC_COUNTS.items():
                if getattr(run, count):
                    return f"the latest attendee sync {what}"
            # A closed season's sync retires a row instead of deleting it, which its run counts as an update.
            retired = pb_client.collection("attendees").get_list(
                1, 1, query_params={"filter": f'year = {year} && retired_at >= "{pb_escape(run.started)}"'}
            )
            if retired.total_items:
                return "the latest attendee sync retired rows"
    except Exception as e:
        return f"the attendee sync history could not be read: {e}"
    return ""


def _attendee_session_cm_id(attendee: Any) -> int | None:
    """Read the session.cm_id from an attendee record returned by PocketBase.

    Reads the expanded relation (`expand.session.cm_id`). Returns None if
    expand isn't available or the session has no cm_id — Phase C silently
    drops such rows rather than guessing, since attendees.session is a
    PocketBase relation ID (string) and cannot be substituted for cm_id.
    """
    cm_id = _session_field(attendee, "cm_id")
    return None if cm_id is None else int(cm_id)


def _session(attendee: Any) -> Any:
    expand = getattr(attendee, "expand", None)
    return expand.get("session") if isinstance(expand, dict) else getattr(expand, "session", None)


def _session_field(attendee: Any, field: str) -> Any:
    """A field of the attendee's expanded session, or None. Either level can be a dict or an object."""
    session = _session(attendee)
    return session.get(field) if isinstance(session, dict) else getattr(session, field, None)


def apply_target_reconcile(
    pb_client: Any,
    actions: list[TargetReconcileAction],
) -> dict[str, int]:
    """Apply each action by updating the corresponding bunk_requests row.

    A failure on one row is logged but does not stop the others. Phase C is
    a sidecar; it should never fail the surrounding pipeline.

    Args:
        pb_client: PocketBase client (or wrapper) with
            `.collection("bunk_requests").update(id, data)` available.
        actions: list returned by `compute_target_reconcile_actions`.

    Returns:
        Stats dict: {"declined_count": int, "reopened_count": int, "updated_count": int, "error_count": int}
    """
    stats = _no_changes()
    if not actions:
        return stats

    collection = pb_client.collection("bunk_requests")
    for action in actions:
        payload: dict[str, Any] = {
            "status": "declined" if action.action == "decline" else action.status,
            "disposition_reason": action.reason,
        }
        if action.session_id:
            payload["session_id"] = action.session_id
        try:
            collection.update(action.bunk_request_id, payload)
            stats[_STAT_KEY[action.action]] += 1
        except Exception as e:
            stats["error_count"] += 1
            logger.warning(
                f"target_reconcile: failed to update {action.bunk_request_id} "
                f"(action={action.action}, reason={action.reason}): {e}"
            )
    return stats
