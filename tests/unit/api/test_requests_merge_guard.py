"""Router-level wiring tests for the NBW hard-separation merge guard.

The pure predicate (`would_downgrade_hard_separation`) is unit-tested in
tests/unit/bunking/satisfaction/test_request_registry.py. These tests assert
the ENDPOINT wiring: `merge_requests` calls the predicate and raises 400 when a
hard staff/manual not_bunk_with would be collapsed with a parent's
not_bunk_with for the same pair, while a merge of staff's own answers, or a safe
two-parent NBW merge, is NOT blocked.

The endpoint is an `async def`; we drive it directly via `asyncio.run(...)`,
leaving the `user` param as its `Depends(...)` default (the guard never reads
`user`). Module-level repository factories are monkeypatched to return Mocks so
no PocketBase / network calls occur.
"""

import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

import api.routers.requests as requests_router
from api.routers.requests import MergeRequestsRequest, merge_requests
from bunking.sync.bunk_request_processor.core.models import RequestStatus, RequestType
from bunking.sync.bunk_request_processor.data.repositories.source_link_repository import SourceLink


def _nbw_record(
    record_id: str,
    source_field: str,
    *,
    requester_cm_id: int = 100,
    requested_cm_id: int = 200,
    session_cm_id: int = 1000002,
    year: int = 2025,
    confidence_score: float = 0.9,
) -> SimpleNamespace:
    """Fabricate a not_bunk_with bunk_request record with every field
    `merge_requests` reads."""
    return SimpleNamespace(
        id=record_id,
        requester_cm_id=requester_cm_id,
        requested_cm_id=requested_cm_id,
        session_cm_id=session_cm_id,
        year=year,
        request_type=RequestType.NOT_BUNK_WITH,
        status=RequestStatus.RESOLVED,
        source_field=source_field,
        source_fields=None,
        confidence_score=confidence_score,
        metadata={},
        parse_notes=None,
        merged_into=None,
    )


def _patch_repos(monkeypatch: pytest.MonkeyPatch, records: dict[str, SimpleNamespace]) -> tuple[Mock, Mock]:
    """Monkeypatch the module-level repo factories; return (request_repo, source_link_repo) Mocks.

    `get_by_id` resolves from the `records` map. The save itself is stubbed out, so
    the negative test can run to completion.
    """
    request_repo = Mock()
    request_repo.get_by_id.side_effect = lambda rid: records.get(rid)

    source_link_repo = Mock()
    # Requests that have a link are never looked up through the global `pb`.
    source_link_repo.get_links.return_value = [SourceLink(id="link", original_request_id="original")]
    source_link_repo.move_link_writes.return_value = []

    monkeypatch.setattr(requests_router, "get_request_repository", lambda: request_repo)
    monkeypatch.setattr(requests_router, "get_source_link_repository", lambda: source_link_repo)
    monkeypatch.setattr(requests_router, "send_batch", Mock())
    return request_repo, source_link_repo


_GUARD_MSG = "kept as separate rows to preserve the hard separation"


def test_merge_blocks_parent_plus_staff_nbw(monkeypatch: pytest.MonkeyPatch) -> None:
    """parent bunk_request_form NBW + staff_not_bunk_with NBW for the same pair
    must be refused at the guard with a 400 carrying the guard message."""
    records = {
        "r10000000000000": _nbw_record("r10000000000000", "bunk_request_form", confidence_score=0.95),
        "r20000000000000": _nbw_record("r20000000000000", "staff_not_bunk_with", confidence_score=0.80),
    }
    _patch_repos(monkeypatch, records)

    body = MergeRequestsRequest(
        request_ids=["r10000000000000", "r20000000000000"],
        keep_target_from="r10000000000000",
        final_type="not_bunk_with",
    )

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(merge_requests(body))

    assert exc_info.value.status_code == 400
    assert _GUARD_MSG in exc_info.value.detail


@pytest.mark.parametrize("keep", ["r10000000000000", "r20000000000000"])
def test_merge_allows_staffs_field_and_a_staff_note(monkeypatch: pytest.MonkeyPatch, keep: str) -> None:
    """The sync makes one request of the two, so staff can too. Whichever they keep, staff's field stays the source, so
    the separation stays a hard rule."""
    records = {
        "r10000000000000": _nbw_record("r10000000000000", "bunking_notes", confidence_score=0.95),
        "r20000000000000": _nbw_record("r20000000000000", "staff_not_bunk_with", confidence_score=0.80),
    }
    request_repo, _ = _patch_repos(monkeypatch, records)

    body = MergeRequestsRequest(request_ids=list(records), keep_target_from=keep, final_type="not_bunk_with")
    result = asyncio.run(merge_requests(body))

    (write,) = request_repo.kept_request_write.call_args_list
    assert result.merged_request_id == "r20000000000000"
    assert write.kwargs["source_field"] == "staff_not_bunk_with"


def test_merge_allows_two_parent_nbw(monkeypatch: pytest.MonkeyPatch) -> None:
    """Two parent bunk_request_form NBW records (both non-hard) must NOT trip the
    guard — a safe merge proceeds without the guard's 400."""
    records = {
        "r10000000000000": _nbw_record("r10000000000000", "bunk_request_form", confidence_score=0.95),
        "r20000000000000": _nbw_record(
            # Another target: the database holds one request per camper, target, type and source.
            "r20000000000000",
            "bunk_request_form",
            requested_cm_id=201,
            confidence_score=0.80,
        ),
    }
    _patch_repos(monkeypatch, records)

    body = MergeRequestsRequest(
        request_ids=["r10000000000000", "r20000000000000"],
        keep_target_from="r10000000000000",
        final_type="not_bunk_with",
    )

    # The guard must NOT fire for two non-hard parent NBW rows. If it (wrongly)
    # raised, the detail would carry _GUARD_MSG; surface that as a clear failure.
    try:
        result = asyncio.run(merge_requests(body))
    except HTTPException as exc:  # pragma: no cover - only on regression
        guard_fired = _GUARD_MSG in exc.detail
        pytest.fail(f"merge_requests raised HTTPException (guard_fired={guard_fired}): {exc.status_code} {exc.detail}")

    # Completed without the guard firing — that's the contract.
    assert result.merged_request_id == "r10000000000000"
