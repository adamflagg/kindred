"""One wish, one request, whichever night each answer is read (owner, 2027-01-01).

A friend named in the form and again in a staff note is one request, also when the note is read a week later or the form
is filled in after it. The requests that earlier runs saved for the same wish are put into the batch beside the new ones,
each as its own answer made it, so the deduplicator decides both by the same rules and every order ends the same.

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
from ..shared.constants import JOINED_INTO, SPLIT_APART, SourceField
from .deduplicator import (
    HARD_SEPARATION,
    SOURCE_FIELD_PRIORITY,
    Deduplicator,
    RequestKey,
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
    # The run's requests that are another one's now, or the same wish twice in one answer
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
    for (camper, year), requests in _by(new, lambda r: (r.requester_cm_id, r.year)).items():
        try:
            stored = list(stored_requests(camper, year))
        except Exception as e:
            logger.error(f"Could not read the requests {camper} has already: {e}")
            result.unread += requests
            continue
        same_wish = _by(stored, lambda s: request_key(s.request))
        for key, asked in _by(requests, request_key).items():
            there = same_wish.get(key, [])
            there += _declined_separation(key, asked, same_wish) if all(s.request.merged_into for s in there) else []
            batch += _beside_stored(asked, there, key, deduplicator, result)

    joined = deduplicator.deduplicate_batch(batch)
    result.kept += joined.kept_requests
    result.absorbed += [r for group in joined.duplicate_groups for r in group.duplicates if not r.id]
    return result


def _declined_separation(
    key: RequestKey, asked: list[BunkRequest], same_wish: dict[RequestKey, list[StoredRequest]]
) -> list[StoredRequest]:
    """The hard separation of the same two campers that staff declined, when only a staff note asks for it again.

    A hard separation has a key of its own, so that nothing softer takes its place. Once staff have declined it there is
    none in force, and the note would bring it back. What a family asks for itself stays a request of its own.
    """
    if any(source_rank(r) >= SOURCE_FIELD_PRIORITY[SourceField.STAFF_NOT_BUNK_WITH] for r in asked):
        return []
    hard = same_wish.get((*key[:3], HARD_SEPARATION, *key[4:]), []) if not key[3] else []
    return [
        s for s in hard if s.staff_work and s.request.status == RequestStatus.DECLINED and not s.request.merged_into
    ]


def _beside_stored(
    asked: list[BunkRequest],
    stored: list[StoredRequest],
    key: RequestKey,
    deduplicator: Deduplicator,
    result: JoinedBatch,
) -> list[BunkRequest]:
    """What goes into the batch for one wish: the run's own requests, and the stored ones to join them with."""
    # The same answer read again. The database refuses a second one, and the run counts it as already there.
    there = {s.request.source_field for s in stored}
    result.kept += [r for r in asked if r.source_field in there]
    asked = [r for r in asked if r.source_field not in there]

    # Two with no camper named are not the same wish because of that.
    if not (key[1] or key[2] == RequestType.AGE_PREFERENCE):
        return asked
    live = [s for s in stored if not s.request.merged_into]
    if any(s.split_apart for s in live):  # staff wanted these two apart, so a reworded one stays apart too
        for request in asked:
            request.metadata[SPLIT_APART] = True
        result.kept += asked
        return []
    if key[2] == RequestType.AGE_PREFERENCE:
        live = _asking_for_the_same_age(asked, live)
    if not live:
        return asked

    behind = _by((s for s in stored if s.request.merged_into), lambda s: s.request.merged_into)
    staffs = [s for s in live if s.staff_work or any(h.staff_work for h in behind.get(s.request.id, []))]
    if staffs and not asked:
        _finish_hiding(live, result)
        return []
    if staffs:
        return _beside_staffs_own(asked, _strongest(staffs), deduplicator, result)
    if not asked and len(live) == 1:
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


def _asking_for_the_same_age(asked: list[BunkRequest], live: list[StoredRequest]) -> list[StoredRequest]:
    """The stored older or younger requests to join: those that ask for the same as the strongest of them all.

    One that asks for the opposite stays a request of its own. Whether the form's and the dropdown's then wait for staff
    is RequestRepository.settle_age_answers' to say.
    """
    if not live:
        return []
    strongest_stored = _strongest(live)
    wish = strongest_stored.age_preference
    if asked:
        ours = strongest_first(asked)[0]
        if strongest_first([ours, strongest_stored.request])[0] is ours:
            wish = ours.metadata.get("age_preference") or ""
        elif ours.metadata.get("age_preference") != wish:
            return []

    def same(stored: StoredRequest) -> bool:
        # A dropdown joined before every answer kept its own request is only on this list, and may ask for the opposite.
        own = stored.request.source_fields or [stored.request.source_field]
        listed = stored.request.metadata.get("merged_sources") or []
        others = [source.get("age_preference") for source in listed if source.get("source_field") not in own]
        return bool(wish) and all(ask == wish for ask in [stored.age_preference, *others])

    return [s for s in live if same(s)]


def _beside_staffs_own(
    asked: list[BunkRequest], staffs: StoredRequest, deduplicator: Deduplicator, result: JoinedBatch
) -> list[BunkRequest]:
    """Join the run's requests with the one staff worked on. Returns those that are not the same wish after all."""
    staffs_own = staffs.request
    result.stored_as[str(staffs_own.id)] = deepcopy(staffs_own)
    if source_rank(strongest_first(asked)[0]) > source_rank(staffs_own):
        joined = deduplicator.deduplicate_batch(asked)
        result.absorbed += [r for group in joined.duplicate_groups for r in group.duplicates]
        _lead_staffs_own(joined.kept_requests[0], staffs_own)
        result.kept += joined.kept_requests
        return []

    rest = []
    if staffs_own.request_type == RequestType.AGE_PREFERENCE:
        # Declining the form's older or younger says nothing about what the family picks in the dropdown after that.
        own = {SourceField.SOCIALIZE_WITH} if staffs_own.status == RequestStatus.DECLINED else set()
        rest = [r for r in asked if r.metadata.get("age_preference") != staffs.age_preference or r.source_field in own]
    same = [r for r in strongest_first(asked) if r not in rest]
    _go_behind_staffs_own(list({r.source_field: r for r in reversed(same)}.values())[::-1], staffs_own)
    result.absorbed += same
    result.kept.append(staffs_own)
    return rest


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
