"""--dry-run goes through the real orchestrator and writes nothing: no request created or cleared, no status changed, no
answer marked read.

The one answer is a dropdown, which the pipeline maps without the AI, so the whole run is real except PocketBase.
"""

import re
import sys
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest

from bunking.sync.bunk_request_processor.data.data_access_context import DataAccessContext
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.process_requests import main, process_bunk_requests

YEAR, SESSION_CM_ID = 2026, 1000002
PILAR_BIRDSONG, TARIQ_CASTELLANOS = 1001, 1002
MODULE = "bunking.sync.bunk_request_processor.process_requests"


class _FakePocketBase:
    """Serves one camper's answer and one stored request naming a friend who has cancelled. Records every write."""

    def __init__(self, answers: list[Any]) -> None:
        self.writes: list[tuple[str, str]] = []
        session = SimpleNamespace(id="s1", cm_id=SESSION_CM_ID, session_type="main", year=YEAR, name="Session 2")
        pilar = SimpleNamespace(
            id="p1", cm_id=PILAR_BIRDSONG, first_name="Pilar", last_name="Birdsong", grade=5, year=YEAR
        )
        enrolled = SimpleNamespace(
            id="a1",
            person_id=PILAR_BIRDSONG,
            status_id=2,
            year=YEAR,
            expand={"person": pilar, "session": session},
        )
        self.rows: dict[str, list[Any]] = {
            "camp_sessions": [session],
            "attendees": [enrolled],
            "original_bunk_requests": [
                SimpleNamespace(**answer, requester="p1", year=YEAR, expand={"requester": pilar}) for answer in answers
            ],
            "bunk_requests": [
                SimpleNamespace(
                    id="old",
                    requester_id=PILAR_BIRDSONG,
                    requestee_id=TARIQ_CASTELLANOS,
                    session_id=SESSION_CM_ID,
                    year=YEAR,
                    request_type="bunk_with",
                    source_field="socialize_with",
                    status="resolved",
                    disposition_reason="exact_match",
                    age_preference_target="",
                    merged_into="",
                    staff_touched=False,
                    source_fields=None,
                )
            ],
        }

    def collection(self, name: str) -> Any:
        rows = self.rows.get(name, [])

        def write(kind: str) -> Any:
            def record(*_: Any) -> Any:
                self.writes.append((kind, name))
                return SimpleNamespace(id="new")

            return record

        def full_list(*_: Any, query_params: dict[str, Any] | None = None, **__: Any) -> list[Any]:
            """Every row, whatever the filter says, but for a request type it asks for."""
            kind = re.search(r"request_type = '(\w+)'", (query_params or {}).get("filter", ""))
            return [row for row in rows if not kind or row.request_type == kind[1]]

        return SimpleNamespace(
            get_full_list=full_list,
            get_list=lambda *_, **__: SimpleNamespace(items=rows, total_items=len(rows), total_pages=1),
            get_first_list_item=Mock(side_effect=LookupError),
            get_one=lambda row_id: next(row for row in rows if row.id == row_id),
            create=write("create"),
            update=write("update"),
            delete=write("delete"),
        )


ANSWER = {
    "id": "answer1",
    "field": "socialize_with",
    "content": "Kids their own grade and one grade above",
    "processed": "",
    "created": "2026-03-01 10:00:00.000Z",
    "updated": "2026-03-01 10:00:00.000Z",
}


@pytest.fixture
def _no_ai() -> Iterator[None]:
    config = {"provider": "openai", "api_key": "test-key", "model": "gpt-6-luna"}
    with (
        patch.object(RequestOrchestrator, "_load_ai_config", return_value=config),
        patch.object(RequestOrchestrator, "close", AsyncMock()),
    ):
        yield


async def _run(pb: _FakePocketBase, **kwargs: Any) -> dict[str, Any]:
    context = Mock(spec=DataAccessContext)
    context.pb_client = pb
    context.requests = RequestRepository(pb)  # type: ignore[arg-type]
    with patch(f"{MODULE}.DataAccessContext", return_value=context):
        result: dict[str, Any] = await process_bunk_requests(
            data_source="database", year=YEAR, session_cm_ids=[SESSION_CM_ID], clear_existing=True, **kwargs
        )
    return result


@pytest.mark.asyncio
@pytest.mark.usefixtures("_no_ai")
@pytest.mark.parametrize("answers", [[ANSWER], []], ids=["one new answer", "no new answer"])
async def test_a_dry_run_sends_no_write(answers: list[dict[str, Any]]) -> None:
    pb = _FakePocketBase(answers)

    result = await _run(pb, dry_run=True)

    assert pb.writes == []
    assert result["success"] is True


@pytest.mark.asyncio
@pytest.mark.usefixtures("_no_ai")
async def test_the_same_run_for_real_does_write() -> None:
    """So the test above is not green only because this fake never gets that far."""
    pb = _FakePocketBase([ANSWER])

    await _run(pb)

    assert {
        ("delete", "bunk_requests"),  # --clear-existing
        ("create", "bunk_requests"),
        ("update", "bunk_requests"),  # the friend who cancelled
        ("update", "original_bunk_requests"),  # the answer is marked read
    } <= set(pb.writes)


@pytest.mark.asyncio
@pytest.mark.usefixtures("_no_ai")
async def test_force_is_refused_before_it_clears_a_flag() -> None:
    """--force works by clearing the answers' `processed`, which is itself a write."""
    pb = _FakePocketBase([ANSWER])

    with pytest.raises(ValueError, match="--force"):
        await _run(pb, dry_run=True, force=True)

    assert pb.writes == []


def test_the_command_line_refuses_force_with_a_dry_run(capsys: pytest.CaptureFixture[str]) -> None:
    argv = ["process_requests", "--session", "all", "--dry-run", "--force"]
    with (
        patch.object(sys, "argv", argv),
        patch(f"{MODULE}.load_configuration", side_effect=AssertionError("the run started")),
        pytest.raises(SystemExit) as exit_info,
    ):
        main()

    assert exit_info.value.code == 2
    assert "--force" in capsys.readouterr().err
