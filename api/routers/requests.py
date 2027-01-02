"""
Requests Router - Bunk request management endpoints.

This router provides endpoints for merging and splitting bunk_requests.
"""

import asyncio
from copy import deepcopy
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pocketbase.errors import ClientResponseError
from pydantic import BaseModel, field_validator

from api.utils.pb_error import PocketBaseRoute, batch_error_to_http, pb_error_to_http
from api.utils.pb_filters import pb_escape
from bunking.auth_middleware import AuthUser
from bunking.logging_config import get_logger
from bunking.pb_ids import PBRecordId
from bunking.pocketbase_batch import (
    BatchError,
    BatchRequest,
    BatchRequestFailedError,
    refused_as_not_unique,
    send_batch,
)
from bunking.rbac.dependencies import require_permission
from bunking.rbac.permissions import Permission
from bunking.satisfaction.bucket import is_material_parent_request
from bunking.satisfaction.request_registry import (
    is_hard_separation,
    is_staff_separation,
    rule_for,
    would_downgrade_hard_separation,
)
from bunking.sync.bunk_request_processor.core.models import (
    BunkRequest,
    RequestStatus,
    RequestType,
)
from bunking.sync.bunk_request_processor.data.repositories.request_repository import (
    RequestRepository,
)
from bunking.sync.bunk_request_processor.data.repositories.source_link_repository import (
    SourceLinkRepository,
)
from bunking.sync.bunk_request_processor.disposition.first_name_alone import FULLER_NAME_KEY
from bunking.sync.bunk_request_processor.disposition.first_name_alone import METADATA_KEY as FIRST_NAME_NOT_ENOUGH
from bunking.sync.bunk_request_processor.processing.deduplicator import (
    SOURCE_FIELD_PRIORITY,
    Deduplicator,
    source_priority,
    strongest_first,
    take_apart,
)
from bunking.sync.bunk_request_processor.shared.constants import (
    BEFORE_JOIN,
    JOINED_INTO,
    ONLY_NAMED,
    SPLIT_APART,
    SourceField,
)

from ..constants.collections import ORIGINAL_BUNK_REQUESTS, PERSONS
from ..dependencies import graph_cache, pb

logger = get_logger(__name__)

# What a request was before the nightly job set it aside because its camper changed session (`SessionMoveKey` in
# pocketbase/bunk_requests/hooks.go). It is about that request alone: on another one, the job could later approve it.
SESSION_MOVE_KEY = "before_session_move"

# Notes about one request alone, which a merge never copies to another. The second says its own answer gave only a
# first name, the third that another answer behind it gave more, and the last that its own answer only names the camper.
_OWN_NOTES = (
    SESSION_MOVE_KEY,
    FIRST_NAME_NOT_ENOUGH,
    FULLER_NAME_KEY,
    BEFORE_JOIN,
    JOINED_INTO,
    SPLIT_APART,
    ONLY_NAMED,
)

router = APIRouter(prefix="/api", tags=["requests"], route_class=PocketBaseRoute)


# Dependency functions for repository injection (mockable in tests)
def get_request_repository() -> RequestRepository:
    """Get a RequestRepository instance."""
    return RequestRepository(pb)


def get_source_link_repository() -> SourceLinkRepository:
    """Get a SourceLinkRepository instance."""
    return SourceLinkRepository(pb)


def _source_fields(request: BunkRequest) -> list[str]:
    """Every source field behind a request. One that was never merged has only its own."""
    return request.source_fields or ([request.source_field] if request.source_field else [])


def _find_original(request: BunkRequest) -> tuple[str, str] | None:
    """(record id, source field) of what the family or staff wrote, for a request with no source link of its own.

    Requests made before source links were tracked have none, and neither does one staff typed in by hand, which
    has no original at all.
    """
    people = pb.collection(PERSONS).get_list(
        1, 1, {"filter": f"cm_id = {int(request.requester_cm_id)} && year = {int(request.year)}"}
    )
    if not people.items:
        logger.warning(f"Person not found for cm_id={request.requester_cm_id}, year={request.year}")
        return None
    for source_field in _source_fields(request):
        # The session on original_bunk_requests may be empty, so the person and the field have to do.
        originals = pb.collection(ORIGINAL_BUNK_REQUESTS).get_list(
            1, 1, {"filter": f'requester = "{pb_escape(people.items[0].id)}" && field = "{pb_escape(source_field)}"'}
        )
        if originals.items:
            return originals.items[0].id, source_field
    return None


def _source_link_writes(
    kept: BunkRequest, absorbed: list[BunkRequest], links: SourceLinkRepository
) -> list[BatchRequest]:
    """Put every original behind the merged requests behind the kept one. Reads only; raises if a read fails."""
    writes: list[BatchRequest] = []
    linked: set[str] = set()
    for request in [kept, *absorbed]:
        existing = links.get_links(_record_id(request))
        if existing:
            if request is kept:
                linked |= {link.original_request_id for link in existing}
            else:
                writes += links.move_link_writes(existing, _record_id(kept), linked)
            continue
        original = _find_original(request)
        if original is None or original[0] in linked:
            continue
        linked.add(original[0])
        writes.append(
            links.new_link_write(
                _record_id(kept),
                original[0],
                is_primary=request is kept,
                source_field=original[1],
                parse_notes=(request.metadata or {}).get("parse_notes"),
            )
        )
    return writes


def _record_id(request: BunkRequest) -> str:
    if request.id is None:
        raise ValueError("Database record missing ID")
    return request.id


def _source_strength(request: BunkRequest) -> int:
    """source_priority as in the sync merge (#1666), but the form and one typed in by hand tie.

    The form's requests are deleted when that answer is read again, and no answer brings back one typed in by hand, so
    that one must not take the form's name. A "not bunk with" typed in leads, unless staff declined it.
    """
    if request.source_field != SourceField.MANUAL:
        return SOURCE_FIELD_PRIORITY.get(request.source_field, 0)
    if request.request_type == RequestType.NOT_BUNK_WITH and request.status != RequestStatus.DECLINED:
        return source_priority(request.source_field, request.request_type)
    return SOURCE_FIELD_PRIORITY[SourceField.BUNK_REQUEST_FORM]


def _strongest_source_field(kept: BunkRequest, absorbed: list[BunkRequest]) -> str:
    """The source that counts. A tie goes to the kept one."""
    return max([kept, *absorbed], key=_source_strength).source_field


def _own_source_fields(kept: BunkRequest, merged_in: list[BunkRequest], links: SourceLinkRepository) -> list[str]:
    """The source fields the kept request had before anything was merged into it. Raises if its links cannot be read.

    A merge writes over ``source_field`` and adds to ``source_fields``. What no merged-in request brought is its own.
    When they brought everything, its primary link tells: a merge moves the others' links in as non-primary. Without
    one nothing stored tells, and the source it has now counts as its own.
    """
    brought = {field for request in merged_in for field in _source_fields(request)}
    own = [field for field in _source_fields(kept) if field not in brought]
    if own:
        return own
    primary = next((link.source_field for link in links.get_links(_record_id(kept)) if link.is_primary), "")
    return [primary or kept.source_field]


def _sources_left(kept: BunkRequest, own: list[str], still_merged_in: list[BunkRequest]) -> tuple[str, list[str]]:
    """(source field, every source field) of the kept request after a split.

    The source it has stays if it is still one of them. Otherwise the strongest one left counts, as in a merge, and a
    tie goes to its own.
    """
    left = list(dict.fromkeys([*own, *(field for r in still_merged_in for field in _source_fields(r))]))
    source_field = kept.source_field
    if source_field not in left:
        source_field = max(left, key=lambda field: source_priority(field, kept.request_type))
    listed = _source_fields(kept)
    return source_field, [f for f in listed if f in left] + [f for f in left if f not in listed]


def _take_out_of_join(kept: BunkRequest, leaving: list[BunkRequest], staying: list[BunkRequest]) -> None:
    """Give back what the kept request took from the answers that leave it.

    What the sync joined is taken apart and joined again with what stays. On a request staff worked on, only the list of
    answers behind it gets shorter: what it says is theirs.
    """
    stay = {field for r in staying for field in _source_fields(r)}
    gone = {field for r in leaving for field in _source_fields(r)} - stay
    if not (kept.staff_touched or "merged_from" in kept.metadata):
        take_apart(kept, gone | {r.source_field for r in staying})
        if staying:
            Deduplicator().join(kept, strongest_first(staying))
        return
    if sources := kept.metadata.get("merged_sources"):
        kept.metadata["merged_sources"] = [
            s for s in sources if s.get("source_field") == kept.source_field or s.get("source_field") not in gone
        ]


def _pick_survivor(chosen: BunkRequest, others: list[BunkRequest], final_type: str) -> tuple[BunkRequest, str]:
    """The request that stays live, and its source field: the one staff chose, unless another already is the result.

    PocketBase allows one request per camper, target, type and source, and a merged-away one still holds its place.
    So when another merged request has the chosen target, the final type and the strongest source, the chosen one
    cannot be turned into it. That other one stays instead: same person, same type, same source.
    """
    source_field = _strongest_source_field(chosen, others)
    twin = next(
        (
            r
            for r in others
            if (r.requested_cm_id or 0, r.request_type.value, r.source_field)
            == (chosen.requested_cm_id or 0, final_type, source_field)
        ),
        None,
    )
    if twin is None:
        return chosen, source_field
    if chosen.requested_cm_id:
        return twin, source_field
    # No target: two age preferences look alike here but may ask for opposite things. Keep the chosen one's own source.
    return chosen, chosen.source_field


def _separations(requests: list[BunkRequest]) -> list[BunkRequest]:
    """The merged requests that are a rule for the solver: staff's "do not bunk with", and one typed in by hand for a
    family."""
    return [r for r in requests if is_hard_separation(r.source_field, r.request_type.value)]


def _merged_status(requests: list[BunkRequest], chosen: BunkRequest) -> str:
    """The status of the request staff chose, but a separation that is in force stays in force."""
    if any(r.status == RequestStatus.RESOLVED for r in _separations(requests)):
        return RequestStatus.RESOLVED.value
    return chosen.status.value


def _solver_decides(requests: list[BunkRequest]) -> bool:
    """Whether this is only staff keeping a camper from someone the camper's own family asked for.

    The solver settles that pair itself (parent paramount), so both requests stay (owner, 2026-12-23). It reads
    approved requests only, so with one of them pending or declined there is nothing for it to settle.
    """
    separations = [r for r in requests if is_staff_separation(r.source_field, r.request_type.value)]
    others = [r for r in requests if r not in separations]
    targets = {r.requested_cm_id or 0 for r in requests}
    return (
        bool(separations and others)
        and all(r.status == RequestStatus.RESOLVED for r in requests)
        and len(targets) == 1
        and min(targets) > 0
        and all(is_material_parent_request(r) and r.request_type == RequestType.BUNK_WITH for r in others)
    )


def _refuse_unsafe_type(requests: list[BunkRequest], chosen: BunkRequest, final_type: str, source_field: str) -> None:
    """Refuse a merge whose result (``final_type`` from ``source_field``, about the chosen target) would weaken a
    separation, or that the solver has no rule for.

    A separation whose camper was never found (no id, or a negative one) may take the chosen target: naming them is
    what such a merge is for.
    """
    separations = _separations(requests)
    staffs = any(is_staff_separation(r.source_field, r.request_type.value) for r in separations)
    # Staff's rule stays staff's: as the family's alone it would be gone.
    holds = (is_staff_separation if staffs else is_hard_separation)(source_field, final_type)
    about_someone_else = any(
        (r.requested_cm_id or 0) > 0 and r.requested_cm_id != chosen.requested_cm_id for r in separations
    )
    if separations and (about_someone_else or not holds):
        if _solver_decides(requests):
            detail = (
                "Nothing was changed. Staff want these two kept apart and the camper's family asked for them together, "
                "so both requests are kept and the solver decides between them. If you don't want one of them, reject it."
            )
        else:
            whose = "a staff 'do not bunk with'" if staffs else "a 'do not bunk with' the family told us"
            detail = (
                f"This merge would weaken {whose}, so nothing was changed. "
                "Leave that request on its own and reject the one you don't want."
            )
        raise HTTPException(status_code=400, detail=detail)
    if final_type == chosen.request_type.value:
        return
    # A request about a camper holds no age, and an age preference names no camper: with the other type it would be
    # approved and could never be met.
    if RequestType.AGE_PREFERENCE.value in (final_type, chosen.request_type.value):
        raise HTTPException(
            status_code=400,
            detail=(
                "An age preference and a request about a camper can't be turned into each other, so nothing was "
                "changed. Keep the request that already has the type you want, or pick another type."
            ),
        )
    _refuse_unknown_pair(source_field, final_type, "Pick another type.")


def _refuse_unknown_pair(source_field: str, request_type: str, way_out: str) -> None:
    """Refuse a result the solver has no rule for."""
    try:
        rule_for(source_field, request_type)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail=(
                f"A request from this source can't be '{request_type.replace('_', ' ')}', so nothing was changed. "
                f"{way_out}"
            ),
        ) from None


MERGE_WOULD_REPEAT = (
    "This camper already has a request for the same person, with the same type and source, so nothing "
    "was changed. Merge that one too, or pick another type. If you can't see it, it was merged away "
    "earlier: split it off first."
)
SPLIT_WOULD_REPEAT = (
    "Without that source, this request would be the same as another one this camper has: same person, type and "
    "source. So nothing was changed. "
)
# Its own source comes back whatever else is split off, so only another type makes it differ.
SPLIT_WOULD_REPEAT_AS_ITSELF = SPLIT_WOULD_REPEAT + "Change this request's type, then split again."
SPLIT_WOULD_REPEAT_A_MERGED_ONE = SPLIT_WOULD_REPEAT + (
    "If the other one is merged in here too, split it off as well. If not, change this request's type, then split "
    "again."
)


async def _save_together(writes: list[BatchRequest], *, would_repeat: str) -> None:
    """Send every write as one transaction. ``writes[0]`` is the request that stays live.

    ``would_repeat`` is what staff read when that one would become the same as another request.

    The friend graphs are drawn from the requests, so they are dropped, after a failure too: a save nobody confirmed
    may have landed.
    """
    try:
        await asyncio.to_thread(send_batch, pb, writes)
    except BatchRequestFailedError as error:
        if error.index == 0 and refused_as_not_unique(error):
            raise HTTPException(status_code=409, detail=would_repeat) from error
        raise batch_error_to_http(error) from error
    except BatchError as error:
        raise batch_error_to_http(error) from error
    finally:
        graph_cache.clear()


class MergeRequestsRequest(BaseModel):
    """Request body for merge endpoint."""

    request_ids: list[PBRecordId]
    keep_target_from: PBRecordId
    final_type: str
    # Sent when picking a camper led to the merge: that approves a request, so it approves the result. Left out, the
    # result keeps the status of keep_target_from.
    status: Literal["resolved"] | None = None

    @field_validator("request_ids")
    @classmethod
    def validate_request_ids(cls, v: list[str]) -> list[str]:
        """Validate that at least 2 request IDs are provided."""
        if len(set(v)) < 2:
            raise ValueError("at least 2 request IDs required to merge")
        return v

    @field_validator("final_type")
    @classmethod
    def validate_final_type(cls, v: str) -> str:
        """Validate that final_type is a valid RequestType."""
        valid_types = [t.value for t in RequestType]
        if v not in valid_types:
            raise ValueError(f"invalid request type: {v}. Must be one of {valid_types}")
        return v


class MergeRequestsResponse(BaseModel):
    """Response body for merge endpoint."""

    merged_request_id: str
    merged_request_ids: list[str]  # Soft-deleted request IDs (previously deleted_request_ids)
    source_fields: list[str]
    confidence_score: float


class SplitSourceConfig(BaseModel):
    """Configuration for a single source to split off."""

    # This is the absorbed bunk_request ID (soft-deleted request that was merged)
    # Previously named original_request_id when using source links
    original_request_id: PBRecordId  # Keep name for backwards compatibility with frontend


class SplitRequestsRequest(BaseModel):
    """Request body for split endpoint."""

    request_id: PBRecordId
    split_sources: list[SplitSourceConfig]

    @field_validator("split_sources")
    @classmethod
    def validate_split_sources(cls, v: list[SplitSourceConfig]) -> list[SplitSourceConfig]:
        """Validate that at least one source is provided."""
        if len(v) < 1:
            raise ValueError("at least one source required to split")
        return v


class SplitRequestsResponse(BaseModel):
    """Response body for split endpoint."""

    original_request_id: str
    restored_request_ids: list[str]  # Restored soft-deleted IDs (previously created_request_ids)
    updated_source_fields: list[str]


@router.post("/requests/merge", response_model=MergeRequestsResponse)
async def merge_requests(
    request: MergeRequestsRequest, user: AuthUser = Depends(require_permission(Permission.BUNKING_MANAGE))
) -> MergeRequestsResponse:
    """Merge multiple bunk_requests into a single request.

    The result has the target of keep_target_from and the type in final_type,
    with the source links, source_fields and metadata of all of them. The others
    are hidden behind it (merged_into), so a split can bring them back. It is one
    save: all of it lands or none does.

    Args:
        request: Merge request with request_ids, keep_target_from, final_type, and optionally a status

    Returns:
        MergeRequestsResponse with the ID of the request that stays (another one than
        keep_target_from when that one already said exactly this) and the hidden IDs
    """
    # Validate keep_target_from is in request_ids
    if request.keep_target_from not in request.request_ids:
        raise HTTPException(
            status_code=422,
            detail=f"keep_target_from '{request.keep_target_from}' must be one of request_ids",
        )

    request_repo = get_request_repository()

    # Load all requests
    requests_to_merge: list[BunkRequest] = []
    for req_id in dict.fromkeys(request.request_ids):
        req = request_repo.get_by_id(req_id)
        if req is None:
            raise HTTPException(
                status_code=404,
                detail=f"Request '{req_id}' not found",
            )
        requests_to_merge.append(req)

    # A list that has not refreshed can still show a request merged away since. Merging it again the other way round
    # would hide each behind the other.
    if any(r.merged_into for r in requests_to_merge):
        raise HTTPException(
            status_code=409,
            detail="One of these requests was already merged into another, so nothing was changed. Reload the page.",
        )

    # Validate all requests have same requester
    requester_ids = {r.requester_cm_id for r in requests_to_merge}
    if len(requester_ids) > 1:
        raise HTTPException(
            status_code=400,
            detail="All requests must have the same requester to merge",
        )

    # Validate all requests have same session
    session_ids = {r.session_cm_id for r in requests_to_merge}
    if len(session_ids) > 1:
        raise HTTPException(
            status_code=400,
            detail="All requests must be in the same session to merge",
        )

    # Guard: a hard staff "do not bunk with" and a family's for the same
    # pair are kept as SEPARATE rows (one speaker, one request, as the sync's
    # join in deduplicator.py) so the hard separation is always preserved.
    # Refuse a manual merge that would collapse them. Staff's own and a staff
    # note can be merged: the hard one stays the source.
    if would_downgrade_hard_separation(requests_to_merge):
        raise HTTPException(
            status_code=400,
            detail=(
                "Cannot merge a hard staff 'do not bunk with' request with a "
                "parent 'do not bunk with' for the same pair: they are kept "
                "as separate rows to preserve the hard separation."
            ),
        )

    chosen = next(r for r in requests_to_merge if r.id == request.keep_target_from)
    kept, source_field = _pick_survivor(chosen, [r for r in requests_to_merge if r is not chosen], request.final_type)
    _refuse_unsafe_type(requests_to_merge, chosen, request.final_type, source_field)
    absorbed = [r for r in requests_to_merge if r is not kept]

    combined_source_fields = list(dict.fromkeys(field for r in requests_to_merge for field in _source_fields(r)))

    # Get the highest confidence score
    max_confidence = max(r.confidence_score for r in requests_to_merge)

    # Combine metadata. The kept request's own comes first, so the others only add to it.
    combined_metadata: dict[str, Any] = {}
    for req in [kept, *absorbed]:
        metadata = req.metadata or {}
        for key, value in metadata.items():
            if key in _OWN_NOTES and req is not kept:
                continue
            if key not in combined_metadata:
                combined_metadata[key] = value
    combined_metadata.pop(SPLIT_APART, None)  # staff put it together again

    kept_id = _record_id(kept)
    absorbed_ids = [_record_id(r) for r in absorbed]

    # Track merge in metadata, after what an earlier merge left there
    combined_metadata["merged_from"] = [*(kept.metadata or {}).get("merged_from", []), *absorbed_ids]
    combined_metadata["merge_timestamp"] = str(__import__("datetime").datetime.now().isoformat())

    # What staff decided about the request itself: its type and its status.
    decided = {
        "request_type": request.final_type,
        "status": request.status or _merged_status(requests_to_merge, chosen),
    }
    stored = {"request_type": kept.request_type.value, "status": kept.status.value}
    staff_changes = {name: value for name, value in decided.items() if value != stored[name]}
    # An approval takes the nightly job's note off, and the reason the job gave with it, as Approve on the row does
    # (`releaseOnStaffSave` in pocketbase/bunk_requests/hooks.go).
    if request.status:
        note = combined_metadata.pop(SESSION_MOVE_KEY, None)
        if note and kept.status == RequestStatus.DECLINED:
            staff_changes["disposition_reason"] = ""

    try:
        link_writes = _source_link_writes(kept, absorbed, get_source_link_repository())
    except ClientResponseError as error:
        raise pb_error_to_http(error) from error

    await _save_together(
        [
            request_repo.kept_request_write(
                kept_id,
                source_fields=combined_source_fields,
                confidence_score=max_confidence,
                metadata=combined_metadata,
                source_field=source_field,
                staff_changes=staff_changes,
            ),
            *(request_repo.absorb_write(r, kept_id) for r in absorbed),
            *link_writes,
        ],
        would_repeat=MERGE_WOULD_REPEAT,
    )

    logger.info(f"Merged {len(absorbed_ids)} requests into {kept_id}. Source fields: {combined_source_fields}")

    return MergeRequestsResponse(
        merged_request_id=kept_id,
        merged_request_ids=absorbed_ids,
        source_fields=combined_source_fields,
        confidence_score=max_confidence,
    )


@router.post("/requests/split", response_model=SplitRequestsResponse)
async def split_requests(
    request: SplitRequestsRequest, user: AuthUser = Depends(require_permission(Permission.BUNKING_MANAGE))
) -> SplitRequestsResponse:
    """Split a merged bunk_request into separate requests.

    Each request split off comes back as it was before the merge. The kept request
    then names only the sources it still has: its own, and those of the requests
    still merged into it. It is one save: all of it lands or none does. Source
    links stay on the kept request.

    Args:
        request: Split request with request_id and split_sources config

    Returns:
        SplitRequestsResponse with restored request IDs and updated source_fields
    """
    request_repo = get_request_repository()

    # Load the kept request (the one we're splitting from)
    kept_request = request_repo.get_by_id(request.request_id)
    if kept_request is None:
        raise HTTPException(
            status_code=404,
            detail=f"Request '{request.request_id}' not found",
        )

    if kept_request.id is None:
        raise ValueError("Database record missing ID")

    # Get all soft-deleted requests that were merged into this one
    merged_requests = request_repo.get_merged_requests(request.request_id)

    # Build a map of absorbed request ID -> absorbed request for efficient lookup
    merged_by_id: dict[str, BunkRequest] = {}
    for merged_req in merged_requests:
        if merged_req.id:
            merged_by_id[merged_req.id] = merged_req

    # Verify it's a merged request with absorbed requests
    if not merged_by_id:
        raise HTTPException(
            status_code=400,
            detail="Cannot split a request that has no merged requests",
        )

    # Validate: cannot split off the kept request itself (it's the "primary")
    for split_config in request.split_sources:
        if split_config.original_request_id == request.request_id:
            raise HTTPException(
                status_code=400,
                detail="Cannot split off the primary request. Select absorbed requests to split off.",
            )
        if split_config.original_request_id not in merged_by_id:
            raise HTTPException(
                status_code=400,
                detail=f"Request '{split_config.original_request_id}' is not a merged request of '{request.request_id}'",
            )

    restored_request_ids = list(dict.fromkeys(c.original_request_id for c in request.split_sources))

    try:
        own_source_fields = _own_source_fields(kept_request, merged_requests, get_source_link_repository())
    except ClientResponseError as error:
        raise pb_error_to_http(error) from error
    # One the sync hid because the answer only names the camper is no part of a join, unless the request lists it
    staying = [
        r
        for rid, r in merged_by_id.items()
        if rid not in restored_request_ids
        and (ONLY_NAMED not in r.metadata or r.source_field in _source_fields(kept_request))
    ]
    source_field, updated_source_fields = _sources_left(kept_request, own_source_fields, staying)
    if source_field != kept_request.source_field:
        _refuse_unknown_pair(
            source_field, kept_request.request_type.value, "Change this request's type, then split again."
        )

    was = deepcopy(kept_request)
    _take_out_of_join(
        kept_request,
        leaving=[merged_by_id[rid] for rid in restored_request_ids],
        staying=staying,
    )
    kept_request.source_fields = updated_source_fields
    if merged_from := kept_request.metadata.get("merged_from"):
        kept_request.metadata["merged_from"] = [rid for rid in merged_from if rid not in restored_request_ids]
    kept_request.metadata[SPLIT_APART] = True

    await _save_together(
        [
            request_repo.split_write(kept_request, was, source_field),
            *(request_repo.restore_write(merged_by_id[rid]) for rid in restored_request_ids),
        ],
        would_repeat=(
            SPLIT_WOULD_REPEAT_AS_ITSELF if source_field in own_source_fields else SPLIT_WOULD_REPEAT_A_MERGED_ONE
        ),
    )

    logger.info(
        f"Split {len(restored_request_ids)} sources from {request.request_id}. "
        f"Restored: {restored_request_ids}, Remaining source_fields: {updated_source_fields}"
    )

    return SplitRequestsResponse(
        original_request_id=request.request_id,
        restored_request_ids=restored_request_ids,
        updated_source_fields=updated_source_fields,
    )
