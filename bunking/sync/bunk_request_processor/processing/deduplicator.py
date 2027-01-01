"""Deduplicator - Makes one request of the same wish asked for in several answers, by source priority

It joins what it is given and never reads the database. stored_requests.py puts the requests of earlier runs into the
batch, so an answer read a week later is joined by these same rules."""

import copy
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
    FORM_AND_DROPDOWN_DISAGREE,
    JOINED_INTO,
    SESSION_MOVE_KEY,
    SPLIT_APART,
    SourceField,
)

logger = get_logger(__name__)

# Source field priority for dedup tiebreak.
# Materiality model: admin authority / material parent intent > staff exclusion >
# staff observation > immaterial parent input. Higher number = higher priority.
# confidence_score breaks ties within rank.
# NBW exception: this table does NOT decide hard vs. soft not_bunk_with merges —
# those are partitioned by hardness before the tiebreak (see the "hard_mnt" slot
# in deduplicate_batch), so a parent BUNK_REQUEST_FORM never absorbs a hard
# STAFF_NOT_BUNK_WITH for the same pair despite outranking it here.
SOURCE_FIELD_PRIORITY = {
    SourceField.MANUAL: 4,  # admin-UI staff entry (tied with bunk_with — both top-tier positive intent)
    SourceField.BUNK_REQUEST_FORM: 4,  # material parent
    SourceField.STAFF_NOT_BUNK_WITH: 3,  # staff exclusion
    SourceField.BUNKING_NOTES: 2,  # staff observation (tied with internal_notes)
    SourceField.INTERNAL_NOTES: 2,  # staff observation (tied with bunking_notes)
    SourceField.SOCIALIZE_WITH: 1,  # immaterial parent
}

RequestKey = tuple[int, int | None, RequestType, str, int, int]
STALE_NOTE = "stale_dated_note"  # the reason an old staff note is declined with (disposition_rules.py)
HARD_SEPARATION = "hard_mnt"  # the fourth part of a hard separation's key; empty for every other request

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
    "merged_from",
    "merge_timestamp",
}


def request_key(request: BunkRequest) -> RequestKey:
    """What one camper asks for, whichever answer says it. Requests with the same key are one.

    The unique index also has the source field, which is left out here on purpose. A hard separation (staff's "do not
    bunk with", or one made by hand) has a key of its own: joined with a family's or a note's, the family's would lead
    and the unconditional separation would become a softer one.
    """
    # Late import to avoid circular dependency:
    #   bunking.satisfaction.request_registry
    #     → bunking.sync.bunk_request_processor.core.models
    #     → bunking.sync.bunk_request_processor (package __init__)
    #     → bunking.sync.bunk_request_processor.processing.deduplicator
    from bunking.satisfaction.request_registry import is_hard_separation  # noqa: PLC0415

    friend: int | None = request.requested_cm_id
    source_slot = ""
    if request.request_type == RequestType.AGE_PREFERENCE:
        friend = None  # stored as 0
    elif request.request_type == RequestType.NOT_BUNK_WITH and is_hard_separation(
        request.source_field, request.request_type.value
    ):
        source_slot = HARD_SEPARATION
    return (
        request.requester_cm_id,
        friend,
        request.request_type,
        source_slot,
        request.year,
        request.session_cm_id,
    )


def source_rank(request: BunkRequest) -> int:
    """SOURCE_FIELD_PRIORITY, with an old note last: the rules declined it for its age, so no current answer may be
    hidden behind it. Once staff have worked on it, it counts like any other."""
    declined_for_its_age = request.status == RequestStatus.DECLINED and request.disposition_reason == STALE_NOTE
    if declined_for_its_age and not request.staff_touched:
        return 0
    return SOURCE_FIELD_PRIORITY.get(request.source_field, 0)


def strongest_first(requests: Iterable[BunkRequest]) -> list[BunkRequest]:
    """By source_rank (materiality), then confidence, then the order the questions are read in.

    The last one only so that two notes that tie end the same whichever was read first.
    """

    def strength(request: BunkRequest) -> tuple[int, float, int]:
        field = request.source_field
        asked = ALL_PROCESSING_FIELDS.index(field) if field in ALL_PROCESSING_FIELDS else len(ALL_PROCESSING_FIELDS)
        return source_rank(request), request.confidence_score, -asked

    return sorted(requests, key=strength, reverse=True)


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


def _split_disagreeing_age_answers(age_requests: list[BunkRequest]) -> list[list[BunkRequest]]:
    """One camper's age requests as [the form's and what else asks, the dropdown's], the form's first.

    Only when the form's text asks for older and the dropdown for younger, or the other way round; otherwise one
    list, as given. A staff note always goes with the form's: kept with the dropdown's, it would be read again
    beside a corrected dropdown and take that answer into its own request.
    """
    form = next((r for r in age_requests if r.source_field == SourceField.BUNK_REQUEST_FORM), None)
    dropdown = next((r for r in age_requests if r.source_field == SourceField.SOCIALIZE_WITH), None)
    if form is None or dropdown is None:
        return [age_requests]
    asked = dropdown.metadata.get("age_preference")
    if not asked or form.metadata.get("age_preference") in (None, asked):
        return [age_requests]
    return [[form, *(r for r in age_requests if r is not form and r is not dropdown)], [dropdown]]


@dataclass
class DuplicateGroup:
    """Represents a group of duplicate requests"""

    primary: BunkRequest
    duplicates: list[BunkRequest]
    # Key: (requester_cm_id, requested_cm_id, request_type, source_slot, year, session_cm_id)
    # source_slot is "" for cross-field deduplication (intentional), except hard
    # not_bunk_with rows (staff/manual) use "hard_mnt" to stay partitioned — see
    # deduplicate_batch.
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
        # Group requests by duplicate key
        request_groups: dict[RequestKey, list[BunkRequest]] = {}
        for request in requests:
            request_groups.setdefault(request_key(request), []).append(request)

        # Process each group
        kept_requests: list[BunkRequest] = []
        duplicate_groups = []
        total_duplicates = 0

        # Handle potential duplicate groups
        for key, group_requests in request_groups.items():
            if len(group_requests) == 1:
                # No duplicates in batch
                kept_requests.append(group_requests[0])
            else:
                sorted_requests = strongest_first(group_requests)

                # A form text and a dropdown that disagree on older or younger both stay, and both wait for
                # staff. RequestRepository.settle_age_answers is the same rule for answers read in different runs.
                sides = [sorted_requests]
                if key[2] == RequestType.AGE_PREFERENCE:
                    sides = _split_disagreeing_age_answers(sorted_requests)
                if len(sides) > 1:
                    why = FORM_AND_DROPDOWN_DISAGREE
                    sides = [
                        [copy.replace(first, status=RequestStatus.PENDING, disposition_reason=why), *rest]
                        for first, *rest in sides
                    ]

                for primary, *duplicates in sides:
                    kept_requests.append(primary)
                    if duplicates:
                        self.join(primary, duplicates)
                        duplicate_groups.append(
                            DuplicateGroup(primary=primary, duplicates=duplicates, duplicate_key=key)
                        )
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

        # Each weaker answer keeps its own request, hidden behind this one. The same wish twice in one answer has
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

        The two are one request, so the name is known: it gets the status that field's own request got. An old note
        was declined for its age and settles nothing.

        Returns:
            What the kept request was before and is now, for take_apart. None when nothing was settled
        """
        if FIRST_NAME_NOT_ENOUGH not in primary.metadata:
            return None
        for other in duplicates:
            if FIRST_NAME_NOT_ENOUGH not in other.metadata and other.disposition_reason != STALE_NOTE:
                was = [primary.status.value, primary.disposition_reason]
                note = primary.metadata.pop(FIRST_NAME_NOT_ENOUGH)
                primary.status, primary.disposition_reason = other.status, other.disposition_reason
                now = [primary.status.value, primary.disposition_reason]
                return {"by": other.source_field, "was": was, "now": now, "note": note}
        return None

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
