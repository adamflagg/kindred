"""One speaker, one request, whichever night each answer is read (owner, 2027-01-01).

What the family asks for in the form and in the dropdown is one request, and so is what staff ask for in their own field
and in the two notes, also when one of them is read a week later. The family's and staff's are never joined. The requests
that earlier runs saved for the same are put into the batch beside the new ones, each as its own answer made it, so the
deduplicator decides both by the same rules and every order ends the same.

What staff did stays. Their request is never put into the batch: a later answer goes behind it and changes nothing about
it. Two requests staff split stay two.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from copy import deepcopy
from dataclasses import dataclass, field
from itertools import chain

from bunking.logging_config import get_logger

from ..core.models import BunkRequest, RequestStatus, RequestType
from ..data.repositories.request_repository import StoredRequest
from ..shared.constants import JOINED_INTO, ONLY_NAMED, SPLIT_APART, UNDIRECTED_PREFERENCE, SourceField
from .deduplicator import (
    Deduplicator,
    RequestKey,
    hidden_by,
    is_clear,
    may_hide,
    request_key,
    source_rank,
    source_record,
    strongest_first,
    take_apart,
)

logger = get_logger(__name__)


@dataclass
class JoinedBatch:
    """What a run has to save once the requests of earlier runs are joined with its own."""

    # The requests that stay live, each with those to hide in `behind`. One with an id was there already.
    kept: list[BunkRequest] = field(default_factory=list)
    # The run's requests that are another one's now, or the same twice in one answer
    absorbed: list[BunkRequest] = field(default_factory=list)
    # The stored ones in it, by id, as they are in the database
    stored_as: dict[str, BunkRequest] = field(default_factory=dict)
    # The run's requests of campers whose stored ones could not be read
    unread: list[BunkRequest] = field(default_factory=list)


def join_with_stored(
    new: list[BunkRequest],
    stored_requests: Callable[[int, int], list[StoredRequest]],
    deduplicator: Deduplicator,
) -> JoinedBatch:
    """Join a run's requests with each other and with the same camper's stored ones. Nothing is saved here.

    Args:
        stored_requests: Every stored request of (camper, year). May raise
    """
    result = JoinedBatch()
    batch: list[BunkRequest] = []
    for (camper, year), requests in _by(_one_age_an_answer(new), lambda r: (r.requester_cm_id, r.year)).items():
        try:
            stored = list(stored_requests(camper, year))
        except Exception as e:
            logger.error(f"Could not read the requests {camper} has already: {e}")
            result.unread += requests
            continue
        same = _by((s for s in stored if not _declined_for_a_name(s.request)), _stored_key)
        for key, asked in _by(requests, request_key).items():
            read = {s.request.source_field for s in stored if _same_place(s.request, asked[0])}
            batch += _beside_stored(asked, same.get(key, []), read, key, deduplicator, result)

    joined = deduplicator.deduplicate_batch(batch)
    result.kept += joined.kept_requests
    result.absorbed += [r for group in joined.duplicate_groups for r in group.duplicates if not r.id]
    return result


def _one_age_an_answer(new: list[BunkRequest]) -> list[BunkRequest]:
    """The run's requests, with one older or younger for each answer: the database has one place for it (_same_place).

    Of an answer that says it clearly and unclearly, the clear one counts. One that asks for older and for younger does
    not say which, so it is unclear and waits for staff.
    """
    ages = [r for r in new if r.request_type == RequestType.AGE_PREFERENCE]
    counts = []
    for said in _by(ages, lambda r: (r.requester_cm_id, r.year, r.session_cm_id, r.source_field)).values():
        clear = [r for r in said if is_clear(request_key(r))]
        if len({request_key(r) for r in clear}) > 1:
            _unclear(clear[0])
            clear = clear[:1]
        counts.append((clear or said)[0])
    # Said twice alike, they are joined as any other request is
    asks = {(r.source_field, request_key(r)) for r in counts}
    kept = [r for r in new if r.request_type != RequestType.AGE_PREFERENCE or (r.source_field, request_key(r)) in asks]
    if len(kept) < len(new):
        logger.info(f"Left out {len(new) - len(kept)} older or younger that the same answer asks for differently")
    return kept


def _unclear(age: BunkRequest) -> None:
    """Make an older or younger one that does not say which. An old note stays declined for its age."""
    age.metadata["age_preference"] = None
    if age.status == RequestStatus.RESOLVED:
        age.status, age.disposition_reason = RequestStatus.PENDING, UNDIRECTED_PREFERENCE


def _declined_for_a_name(request: BunkRequest) -> bool:
    """Whether it was declined as a camper an answer only names: that says nothing about a request made later."""
    return ONLY_NAMED in request.metadata and request.status == RequestStatus.DECLINED


def _stored_key(stored: StoredRequest) -> RequestKey:
    """Its key, with the older or younger as staff last left it."""
    key = request_key(stored.request)
    return (key[0], stored.age_preference or None, *key[2:]) if key[2] == RequestType.AGE_PREFERENCE else key


def _same_place(stored: BunkRequest, asked: BunkRequest) -> bool:
    """Whether the database has one place for the two (the unique index), if the same answer makes them. It has one for
    older and younger together."""
    return (stored.request_type, stored.session_cm_id) == (asked.request_type, asked.session_cm_id) and (
        asked.request_type == RequestType.AGE_PREFERENCE
        or (stored.requested_cm_id or 0) == (asked.requested_cm_id or 0)
    )


def _beside_stored(
    asked: list[BunkRequest],
    stored: list[StoredRequest],
    read: set[str],
    key: RequestKey,
    deduplicator: Deduplicator,
    result: JoinedBatch,
) -> list[BunkRequest]:
    """What goes into the batch for one key: the run's own requests, and the stored ones to join them with.

    Args:
        read: The answers that have a request in the same place already
    """
    # The same answer read again. The database refuses a second one, and the run counts it as already there.
    result.kept += [r for r in asked if r.source_field in read]
    asked = [r for r in asked if r.source_field not in read]

    # Two that name nobody, or are unclear about the age, do not ask for the same because of that.
    if not is_clear(key):
        return asked
    live = [s for s in stored if not s.request.merged_into]
    if any(s.split_apart for s in live):  # staff wanted these two apart, so a reworded one stays apart too
        for request in asked:
            request.metadata[SPLIT_APART] = True
        result.kept += asked
        return []
    if key[2] == RequestType.AGE_PREFERENCE:
        live = [s for s in live if _only_asks(s, key[1])]
    if not live:
        return asked

    behind = _by((s for s in stored if s.request.merged_into), lambda s: s.request.merged_into)
    staffs = [s for s in live if s.staff_work or any(h.staff_work for h in behind.get(s.request.id, []))]
    if staffs and not asked:
        _finish_hiding(live, result)
        return []
    if staffs:
        own = _strongest(staffs)
        declined = any(
            s.request.staff_touched and s.request.status == RequestStatus.DECLINED
            for s in [own, *behind.get(own.request.id, [])]
        )
        asked = _beside_staffs_own(asked, own, declined, deduplicator, result)
        live = [s for s in live if s not in staffs]
    if not asked and (staffs or len(live) == 1):
        return []

    for leader in live:
        hidden = [s.request for s in behind.get(leader.request.id, [])]
        for request in (leader.request, *hidden):
            result.stored_as[str(request.id)] = deepcopy(request)
            request.merged_into, request.source_fields = None, None
            request.metadata.pop(JOINED_INTO, None)
        take_apart(leader.request, {r.source_field for r in hidden})
        asked += [leader.request, *hidden]
    return asked


def _strongest(stored: list[StoredRequest]) -> StoredRequest:
    first = strongest_first(s.request for s in stored)[0]
    return next(s for s in stored if s.request is first)


def _only_asks(stored: StoredRequest, age: int | str | None) -> bool:
    """Whether every answer it lists asks for that age. A dropdown joined before every answer kept a request of its own
    is only on this list, and may ask for the opposite."""
    own = stored.request.source_fields or [stored.request.source_field]
    listed = stored.request.metadata.get("merged_sources") or []
    return all(source.get("age_preference") == age for source in listed if source.get("source_field") not in own)


def _beside_staffs_own(
    asked: list[BunkRequest], staffs: StoredRequest, declined: bool, deduplicator: Deduplicator, result: JoinedBatch
) -> list[BunkRequest]:
    """Join the run's requests with the one staff worked on. Returns those that are not joined with it.

    Args:
        declined: Staff declined it, or one behind it
    """
    staffs_own = staffs.request
    # A stronger answer waits once it leads one staff declined (_lead_staffs_own). The dropdown's never goes behind it.
    turned_down = staffs_own.status == RequestStatus.DECLINED
    theirs = [r for r in strongest_first(asked) if not (turned_down and r.source_field == SourceField.SOCIALIZE_WITH)]

    stronger = [r for r in theirs if source_rank(r) > source_rank(staffs_own)]
    leader = next((r for r in stronger if may_hide(r, staffs_own)), None)
    if leader:
        hidden = hidden_by(leader, [r for r in theirs if r is not leader], staff_declined=declined)
        if hidden:
            deduplicator.join(leader, hidden)
    else:
        weaker = [r for r in theirs if not any(r is s for s in stronger)]
        hidden = hidden_by(staffs_own, weaker, staff_declined=declined)

    if leader or hidden:
        result.stored_as[str(staffs_own.id)] = deepcopy(staffs_own)
        result.absorbed += hidden
    if leader:
        _lead_staffs_own(leader, staffs_own)
        result.kept.append(leader)
    elif hidden:
        _go_behind_staffs_own(list({r.source_field: r for r in reversed(hidden)}.values())[::-1], staffs_own)
        result.kept.append(staffs_own)
    joined = [leader, *hidden]
    return [r for r in asked if not any(r is j for j in joined)]


def _finish_hiding(live: list[StoredRequest], result: JoinedBatch) -> None:
    """Hide staff's request behind the stronger one that an earlier run saved, when that run could not.

    The stronger one lists staff's answer already (_lead_staffs_own).
    """
    requests = [s.request for s in live]
    for leader in requests:
        listed = leader.source_fields or []
        unhidden = [r for r in requests if r.source_field in listed and source_rank(r) < source_rank(leader)]
        if unhidden:
            result.stored_as |= {str(request.id): deepcopy(request) for request in (leader, *unhidden)}
            leader.behind = unhidden
            result.kept.append(leader)


def _go_behind_staffs_own(requests: list[BunkRequest], staffs_own: BunkRequest) -> None:
    """Hide the run's requests behind staff's. Of staff's own only the list of answers behind it grows."""
    listed = staffs_own.metadata.get("merged_sources") or [source_record(staffs_own)]
    fields = {r.source_field for r in requests}
    staffs_own.metadata["merged_sources"] = [
        *(source for source in listed if source.get("source_field") not in fields),
        *(source_record(r) for r in requests),
    ]
    staffs_own.source_fields = list(
        dict.fromkeys([*(staffs_own.source_fields or [staffs_own.source_field]), *(r.source_field for r in requests)])
    )
    staffs_own.behind = requests


def _lead_staffs_own(stronger: BunkRequest, staffs_own: BunkRequest) -> None:
    """A stronger answer came after staff worked on the weaker one. It leads, with what staff decided.

    Except for a decline: staff turned down a weaker question, and have not seen that a stronger one asks for it now, so
    that one waits for them.
    """
    stronger.metadata["merged_sources"] = [
        *(stronger.metadata.get("merged_sources") or [source_record(stronger)]),
        *(staffs_own.metadata.get("merged_sources") or [source_record(staffs_own)]),
    ]
    stronger.behind.append(staffs_own)
    stronger.source_fields = list(
        dict.fromkeys(
            chain(
                stronger.source_fields or [stronger.source_field],
                staffs_own.source_fields or [staffs_own.source_field],
            )
        )
    )
    if staffs_own.status == RequestStatus.RESOLVED:
        stronger.status, stronger.disposition_reason = staffs_own.status, staffs_own.disposition_reason
        stronger.staff_touched = True
    elif staffs_own.status == RequestStatus.DECLINED and stronger.status == RequestStatus.RESOLVED:
        stronger.status, stronger.disposition_reason = RequestStatus.PENDING, "needs_review"


def hidden_behind(request: BunkRequest, leader_id: str) -> None:
    """Mark a request as hidden by the sync, not by staff."""
    request.merged_into = leader_id
    request.metadata[JOINED_INTO] = leader_id


def _by[T, K](items: Iterable[T], key: Callable[[T], K]) -> dict[K, list[T]]:
    groups: dict[K, list[T]] = {}
    for item in items:
        groups.setdefault(key(item), []).append(item)
    return groups
