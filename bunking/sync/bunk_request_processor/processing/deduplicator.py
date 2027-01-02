"""Deduplicator - Makes one request of what one speaker asks for in several answers, by source priority

It joins what it is given and never reads the database. stored_requests.py puts the requests of earlier runs into the
batch, so an answer read a week later is joined by these same rules."""

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from bunking.logging_config import get_logger

from ..core.models import BunkRequest, RequestStatus, RequestType, source_from_field
from ..disposition.boy_and_girl import REASON as BOY_AND_GIRL
from ..disposition.first_name_alone import FULLER_NAME_KEY, is_first_name_alone
from ..disposition.first_name_alone import METADATA_KEY as FIRST_NAME_NOT_ENOUGH
from ..shared.constants import (
    ALL_PROCESSING_FIELDS,
    BEFORE_JOIN,
    JOINED_INTO,
    ONLY_NAMED,
    SESSION_MOVE_KEY,
    SPLIT_APART,
    SourceField,
)

logger = get_logger(__name__)

# Source field priority for dedup tiebreak.
# Materiality model: material parent intent > staff exclusion > staff observation >
# immaterial parent input. Higher number = higher priority. What the family wrote
# on the form leads the same thing typed in by hand (but see source_priority).
# confidence_score breaks ties within rank.
# It only compares answers of one speaker (request_key), so a parent
# BUNK_REQUEST_FORM never absorbs a hard STAFF_NOT_BUNK_WITH for the same pair
# despite outranking it here. Among staff's own, the hard ones come first.
SOURCE_FIELD_PRIORITY = {
    SourceField.BUNK_REQUEST_FORM: 5,  # material parent
    SourceField.MANUAL: 4,  # material parent, typed in by hand
    SourceField.STAFF_NOT_BUNK_WITH: 3,  # staff exclusion
    SourceField.BUNKING_NOTES: 2,  # staff observation (tied with internal_notes)
    SourceField.INTERNAL_NOTES: 2,  # staff observation (tied with bunking_notes)
    SourceField.SOCIALIZE_WITH: 1,  # immaterial parent
}

RequestKey = tuple[int, int | str | None, RequestType, str, int, int]
STALE_NOTE = "stale_dated_note"  # the reason an old staff note is declined with (disposition_rules.py)

# What a join itself writes into the metadata of the request that leads
_WRITTEN_BY_A_JOIN = (
    "merged_sources",
    "is_merged_duplicate",
    "duplicate_sources",
    "confidence_boosted_from",
    FULLER_NAME_KEY,
    BEFORE_JOIN,
)
# What is about one stored request alone, and is never taken over from another
_OWN_NOTES = {
    *_WRITTEN_BY_A_JOIN,
    FIRST_NAME_NOT_ENOUGH,
    SESSION_MOVE_KEY,
    JOINED_INTO,
    SPLIT_APART,
    ONLY_NAMED,
    "merged_from",
    "merge_timestamp",
}


def request_key(request: BunkRequest) -> RequestKey:
    """What one speaker (the family, or staff) asks for. Requests with the same key are one.

    The same child, or the same older or younger, of the same kind in the same session. The unique index also has the
    source field, which is left out here on purpose. The family and staff never share a key: each keeps its own request
    and what was decided about it, and staff's unconditional separation is never led by a family's softer one.
    """
    # A name nobody was found for has a made-up id of its own; one left without any id counts by how it is written.
    meant: int | str | None = request.requested_cm_id or _written_name(request) or None
    if request.request_type == RequestType.AGE_PREFERENCE:
        meant = request.metadata.get("age_preference") or None
    return (
        request.requester_cm_id,
        meant,
        request.request_type,
        _resolve_source(request),
        request.year,
        request.session_cm_id,
    )


def is_clear(key: RequestKey) -> bool:
    """Whether the answer says who or what is meant. One that does not is the same as no other answer."""
    return key[1] is not None


def _written_name(request: BunkRequest) -> str:
    return str(request.metadata.get("target_name") or request.requested_name or "").strip().lower()


def may_hide(leader: BunkRequest, other: BunkRequest, *, staff_declined: bool = False) -> bool:
    """Whether `other`, which asks for the same, can go out of sight behind `leader`.

    An approved one never goes behind one that is not in force: it would stop counting until somebody decides. Staff's
    own request is the exception, whatever they left it as, and so is one that waits because staff declined what is
    behind it (`staff_declined`): beside it, the approved one would undo the decline. Neither goes for the dropdown: the
    family filled it in, so it is approved whatever became of the form's request (owner, 2027-01-01). One that waits for
    staff never goes behind one that does not, unless both write the same name: nobody would see the doubt about who is
    meant. A first name alone is settled by the fuller name (Deduplicator._settle_by_full_name).
    """
    if FIRST_NAME_NOT_ENOUGH in leader.metadata or FIRST_NAME_NOT_ENOUGH in other.metadata:
        return True
    if other.status == RequestStatus.RESOLVED and leader.status != RequestStatus.RESOLVED:
        return other.source_field != SourceField.SOCIALIZE_WITH and (leader.staff_touched or staff_declined)
    if other.status == RequestStatus.PENDING and leader.status != RequestStatus.PENDING:
        return _written_name(leader) == _written_name(other)
    return True


def source_priority(source_field: str, request_type: RequestType) -> int:
    """SOURCE_FIELD_PRIORITY, with a "not with" typed in by hand before the form's: it is a ban, and the form's is
    not, so behind the form's it would no longer hold."""
    if source_field == SourceField.MANUAL and request_type == RequestType.NOT_BUNK_WITH:
        return max(SOURCE_FIELD_PRIORITY.values()) + 1
    return SOURCE_FIELD_PRIORITY.get(source_field, 0)


def source_rank(request: BunkRequest) -> int:
    """source_priority, with an old note last: the rules declined it for its age, so no current answer may be
    hidden behind it. Once staff have worked on it, it counts like any other. A ban that is declined holds nothing, so
    it is not before the form's."""
    declined_for_its_age = request.status == RequestStatus.DECLINED and request.disposition_reason == STALE_NOTE
    if declined_for_its_age and not request.staff_touched:
        return 0
    if request.status == RequestStatus.DECLINED:
        return SOURCE_FIELD_PRIORITY.get(request.source_field, 0)
    return source_priority(request.source_field, request.request_type)


def strongest_first(requests: Iterable[BunkRequest]) -> list[BunkRequest]:
    """By source_rank (materiality), then the approved ones, then confidence, then the order the questions are read in.

    The last one only so that two notes that tie end the same whichever was read first.
    """

    def strength(request: BunkRequest) -> tuple[int, bool, float, int]:
        field = request.source_field
        asked = ALL_PROCESSING_FIELDS.index(field) if field in ALL_PROCESSING_FIELDS else len(ALL_PROCESSING_FIELDS)
        return source_rank(request), request.status == RequestStatus.RESOLVED, request.confidence_score, -asked

    return sorted(requests, key=strength, reverse=True)


def hidden_by(leader: BunkRequest, others: list[BunkRequest], *, staff_declined: bool = False) -> list[BunkRequest]:
    """Those of `others`, sorted by strongest_first, that go behind `leader`.

    One answer has one place in the database, so a child it names twice is always one request, and the surest reading
    of it says whether that can be hidden.
    """
    readings: dict[str, BunkRequest] = {}
    for request in others:
        readings.setdefault(request.source_field, request)
    hides = {name for name, reading in readings.items() if may_hide(leader, reading, staff_declined=staff_declined)}
    fields = hides | {leader.source_field}
    return [request for request in others if request.source_field in fields]


def _settles_name(others: list[BunkRequest]) -> BunkRequest | None:
    """The answer that says more than the first name of the same child. An old note was declined for its age and
    settles nothing, and nor does one that only names the child."""
    unsure = (STALE_NOTE, ONLY_NAMED)
    return next(
        (r for r in others if FIRST_NAME_NOT_ENOUGH not in r.metadata and r.disposition_reason not in unsure), None
    )


def take_apart(request: BunkRequest, with_own_request: set[str]) -> None:
    """Undo a join on the request that leads: it is again as its own answer alone made it.

    What an enrollment job changed since stays: only a status the join itself gave is taken back.

    Args:
        with_own_request: The source fields that have a request of their own. Requests joined before 2027-01-01 have
            none for their weaker answers, so what `merged_sources` says of those is kept.
    """
    metadata = request.metadata
    sources = metadata.get("merged_sources") or []
    taken = metadata.get(BEFORE_JOIN) or {}
    # More than one when the answer itself says it twice: the surer one counts.
    own = [
        s["confidence_score"]
        for s in sources
        if s.get("source_field") == request.source_field and s.get("confidence_score")
    ]
    request.confidence_score = max(own, default=request.confidence_score)
    for key in (*_WRITTEN_BY_A_JOIN, *taken.get("added", {})):
        metadata.pop(key, None)
    if name := taken.get("name"):
        metadata[FIRST_NAME_NOT_ENOUGH] = name["note"]
        if [request.status.value, request.disposition_reason] == name["now"] and not request.staff_touched:
            request.status, request.disposition_reason = RequestStatus(name["was"][0]), name["was"][1]
    gone = {request.source_field, *with_own_request}
    if only_noted := [source for source in sources if source.get("source_field") not in gone]:
        metadata["merged_sources"] = only_noted


def source_record(req: BunkRequest) -> dict[str, Any]:
    """One answer behind a request, with its own words, as `merged_sources` lists it."""
    return {
        # Identifying info
        "source": _resolve_source(req),
        "source_field": req.source_field,
        # AI processing details
        "confidence_score": req.confidence_score,
        "original_text": req.metadata.get("original_text"),
        "age_preference": req.metadata.get("age_preference"),
        "ai_p1_reasoning": req.metadata.get("ai_p1_reasoning"),
        "ai_p3_reasoning": req.metadata.get("ai_p3_reasoning"),
        "parse_notes": req.metadata.get("parse_notes"),
        "keywords_found": req.metadata.get("keywords_found"),
        # Position and timing
        "csv_position": req.csv_position,
        "is_first_requested": req.is_first_requested,
    }


def _resolve_source(req: BunkRequest) -> str:
    """Best-effort source string for metadata, never raises.

    Defaults to "family" when `source_field` is empty or unknown — matches the
    historical read-path default at request_repository.py from the era when
    `source` was a stored column. After #1142 Stage 4 this is the single
    fallback in the codebase.
    """
    try:
        return source_from_field(req.source_field)
    except ValueError:
        logger.debug(
            "deduplicator: unknown source_field %r, defaulting to 'family'",
            req.source_field,
        )
        return "family"


@dataclass
class DuplicateGroup:
    """Represents a group of duplicate requests"""

    primary: BunkRequest
    duplicates: list[BunkRequest]
    duplicate_key: RequestKey


@dataclass
class DeduplicationResult:
    """Result of deduplication process"""

    kept_requests: list[BunkRequest]
    duplicate_groups: list[DuplicateGroup]
    statistics: dict[str, int] = field(default_factory=dict)


class Deduplicator:
    """Joins the requests of one batch that ask for the same thing (no DB lookups)."""

    def deduplicate_batch(self, requests: list[BunkRequest]) -> DeduplicationResult:
        """Deduplicate a batch of requests based on source priority.

        Args:
            requests: List of requests to deduplicate

        Returns:
            DeduplicationResult with kept requests and statistics
        """
        # Group requests by duplicate key. One that is not clear is only the same as itself, said twice in one answer.
        request_groups: dict[tuple[RequestKey, str], list[BunkRequest]] = {}
        for request in requests:
            key = request_key(request)
            request_groups.setdefault((key, "" if is_clear(key) else request.source_field), []).append(request)

        # Process each group
        kept_requests: list[BunkRequest] = []
        duplicate_groups = []
        total_duplicates = 0

        for (key, _), group_requests in request_groups.items():
            left = strongest_first(group_requests)
            while left:
                primary, *others = left
                # A first name alone takes the status of the answer that settles it, so that one says what can hide.
                settled_by = _settles_name(others) if FIRST_NAME_NOT_ENOUGH in primary.metadata else None
                own = [r for r in others if r.source_field == primary.source_field]
                duplicates = hidden_by(settled_by or primary, others)
                duplicates = [r for r in others if any(r is d for d in (*own, *duplicates))]
                left = [r for r in others if not any(r is d for d in duplicates)]
                kept_requests.append(primary)
                if duplicates:
                    self.join(primary, duplicates)
                    duplicate_groups.append(DuplicateGroup(primary=primary, duplicates=duplicates, duplicate_key=key))
                    total_duplicates += len(duplicates)

        # Compile statistics
        statistics = {
            "total_requests": len(requests),
            "unique_requests": len(kept_requests),
            "duplicates_removed": total_duplicates,
            "duplicate_groups": len(duplicate_groups),
        }

        return DeduplicationResult(
            kept_requests=kept_requests, duplicate_groups=duplicate_groups, statistics=statistics
        )

    def join(self, primary: BunkRequest, duplicates: list[BunkRequest]) -> None:
        """Merge metadata from duplicate requests into the primary.

        Preserves full context from ALL source fields (e.g., when same request
        appears in bunk_with, bunking_notes, and internal_notes). This enables
        the frontend to show a split view with each source's context.

        Args:
            primary: The request to keep
            duplicates: The duplicate requests
        """
        all_requests = [primary, *duplicates]
        taken: dict[str, Any] = {}
        # Build merged_sources array with full context from each source field, as each was before the join
        merged_sources = [source_record(req) for req in all_requests]
        fields = {req.source_field for req in all_requests}
        merged_sources += [
            source for source in primary.metadata.get("merged_sources", []) if source["source_field"] not in fields
        ]
        if name := self._settle_by_full_name(primary, duplicates):
            taken["name"] = name
        if by := self._note_fuller_name(primary, duplicates):
            taken["fuller_name_by"] = by

        # Each weaker answer keeps its own request, hidden behind this one. The same child twice in one answer has
        # no second place in the database (the unique index).
        for dup in duplicates:
            if dup.source_field != primary.source_field and dup.source_field not in {
                r.source_field for r in primary.behind
            }:
                primary.behind.append(dup)
        if primary.behind:
            primary.source_fields = [primary.source_field, *(r.source_field for r in primary.behind)]

        primary.metadata["merged_sources"] = merged_sources
        primary.metadata["is_merged_duplicate"] = True

        # Track duplicate sources (legacy, for backwards compatibility).
        # `_resolve_source` defaults unknown/empty source_field to "family" so
        # one bad row can't abort the whole merge.
        duplicate_sources = [_resolve_source(r) for r in duplicates]
        primary.metadata["duplicate_sources"] = duplicate_sources

        # Find highest confidence among all requests
        highest_conf = max(r.confidence_score for r in all_requests)

        # If a duplicate has higher confidence, boost the primary
        if highest_conf > primary.confidence_score:
            # Find which source had the highest confidence
            for req in all_requests:
                if req.confidence_score == highest_conf:
                    primary.metadata["confidence_boosted_from"] = _resolve_source(req)
                    break
            primary.confidence_score = highest_conf

        # One answer that names the child twice: its first pick and earliest place count, whichever reading is surer
        for dup in duplicates:
            if dup.source_field == primary.source_field:
                primary.is_first_requested = primary.is_first_requested or dup.is_first_requested
                primary.csv_position = min(primary.csv_position, dup.csv_position)

        # Merge other metadata (primary values take precedence)
        added = {}
        for dup in duplicates:
            for key, value in dup.metadata.items():
                if key not in primary.metadata and key not in _OWN_NOTES:
                    primary.metadata[key] = value
                    added[key] = dup.source_field
        if added:
            taken["added"] = added
        if taken:
            primary.metadata[BEFORE_JOIN] = taken

    @staticmethod
    def _settle_by_full_name(primary: BunkRequest, duplicates: list[BunkRequest]) -> dict[str, Any] | None:
        """A first name alone made the kept request wait, but another field says more of the same child's name.

        The two are one request, so the name is known: it gets the status that field's own request got.

        Returns:
            What the kept request was before and is now, for take_apart. None when nothing was settled
        """
        other = _settles_name(duplicates) if FIRST_NAME_NOT_ENOUGH in primary.metadata else None
        if other is None:
            return None
        was = [primary.status.value, primary.disposition_reason]
        note = primary.metadata.pop(FIRST_NAME_NOT_ENOUGH)
        primary.status, primary.disposition_reason = other.status, other.disposition_reason
        now = [primary.status.value, primary.disposition_reason]
        return {"by": other.source_field, "was": was, "now": now, "note": note}

    @staticmethod
    def _note_fuller_name(primary: BunkRequest, duplicates: list[BunkRequest]) -> str | None:
        """Keep the fuller name of the same child: the enrollment sweep reads only the kept request, not the other.

        Returns the source field it came from.
        """
        if not is_first_name_alone(primary.metadata.get("target_name")):
            return None
        for other in duplicates:
            written = other.metadata.get("target_name")
            sure = other.status == RequestStatus.RESOLVED or other.disposition_reason == BOY_AND_GIRL
            if sure and written and not is_first_name_alone(written):
                primary.metadata[FULLER_NAME_KEY] = written
                return other.source_field
        return None
