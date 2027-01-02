"""An answer whose text changed replaces the requests made from the old text, whichever run reads it, and an answer
that changes again while a run is reading it is not marked read.

The runs are the real ones over an in-memory PocketBase. The answers are dropdowns, which the pipeline maps without the
AI, except where a test says so.
"""

import contextlib
import itertools
import re
from collections.abc import Iterator
from copy import deepcopy
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from pocketbase.errors import ClientResponseError

from bunking.sync.bunk_request_processor.core.models import ParseRequest, ParseResult
from bunking.sync.bunk_request_processor.data.data_access_context import DataAccessContext
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.process_requests import AIModelUnavailableError, process_bunk_requests
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService

YEAR, SESSION, OTHER_SESSION = 2026, 1000002, 1000003
PILAR_BIRDSONG, TARIQ_CASTELLANOS = 1001, 1002
OLDER = "Kids their own grade and one grade above"
YOUNGER = "Kids their own grade and one grade below"
MODULE = "bunking.sync.bunk_request_processor.process_requests"
UNIQUE = ("requester_id", "requestee_id", "request_type", "year", "session_id", "source_field")


class _Table:
    def __init__(self, store: _Store, name: str) -> None:
        self.store, self.name = store, name
        self.rows = store.tables.setdefault(name, {})

    def _found(self, query: dict[str, Any] | None) -> list[Any]:
        """The filter terms these tests turn on; every row of the store is of the one season."""
        text = (query or {}).get("filter", "")
        rows = list(self.rows.values())
        if self.name == "original_bunk_requests" and "processed = ''" in text:
            rows = [r for r in rows if not r["processed"]]
        if self.name == "bunk_requests":
            if who := re.search(r"requester_id = (-?\d+)", text):
                rows = [r for r in rows if r["requester_id"] == int(who[1])]
            if sessions := re.findall(r"session_id = (\d+)", text):
                rows = [r for r in rows if str(r["session_id"]) in sessions]
            if kind := re.search(r"request_type = '(\w+)'", text):
                rows = [r for r in rows if r["request_type"] == kind[1]]
            if fields := re.findall(r"source_field = '(\w+)'", text):
                rows = [r for r in rows if r["source_field"] in fields]
        if self.name == "bunk_request_sources" and (behind := re.search(r'bunk_request = "(\w+)"', text)):
            rows = [r for r in rows if r["bunk_request"] == behind[1]]
        if self.name == "attendees":
            if "status = 'enrolled'" in text:
                rows = [r for r in rows if r["status_id"] == 2]
            if people := re.findall(r"person_id = (\d+)", text):
                rows = [r for r in rows if str(r["person_id"]) in people]
        return [self._answered(r) for r in rows]

    def _answered(self, row: dict[str, Any]) -> Any:
        """A copy, as PocketBase answers: what the caller does with it changes nothing stored."""
        return SimpleNamespace(**(deepcopy(row) if self.name == "bunk_requests" else row))

    def get_full_list(self, *_: Any, query_params: dict[str, Any] | None = None, **__: Any) -> list[Any]:
        return self._found(query_params)

    def get_list(self, *_: Any, query_params: dict[str, Any] | None = None, **__: Any) -> Any:
        items = self._found(query_params)
        return SimpleNamespace(items=items, total_items=len(items), total_pages=1)

    def get_first_list_item(self, *_: Any, **__: Any) -> Any:
        raise LookupError

    def _row(self, row_id: str) -> dict[str, Any]:
        if row_id not in self.rows:
            raise ClientResponseError("not found", status=404, data={})
        return self.rows[row_id]

    def get_one(self, row_id: str, *_: Any, **__: Any) -> Any:
        return self._answered(self._row(row_id))

    def create(self, data: dict[str, Any]) -> Any:
        if self.name == "bunk_requests" and any(
            all((r.get(f) or 0) == (data.get(f) or 0) for f in UNIQUE) for r in self.rows.values()
        ):
            not_unique = {f: {"code": "validation_not_unique", "message": "Value must be unique."} for f in UNIQUE}
            raise ClientResponseError("not unique", status=400, data={"data": not_unique})
        # PocketBase answers with every column, also those the writer left out.
        unset = {"merged_into": "", "staff_touched": False, "source_fields": None, "age_preference_target": ""}
        row = {**(unset if self.name == "bunk_requests" else {}), **data, "id": f"new{next(self.store.new_ids)}"}
        self.rows[row["id"]] = row
        return SimpleNamespace(**row)

    def update(self, row_id: str, data: dict[str, Any]) -> Any:
        self._row(row_id).update(deepcopy(data))
        return SimpleNamespace(**self.rows[row_id])

    def delete(self, row_id: str) -> bool:
        if self.name in self.store.undeletable:
            raise ClientResponseError("busy", status=503, data={})
        self._row(row_id)
        del self.rows[row_id]
        if (
            self.name == "bunk_requests"
        ):  # merged_into is a relation: PocketBase empties it on every row that pointed here
            for row in self.rows.values():
                row["merged_into"] = "" if row.get("merged_into") == row_id else row.get("merged_into", "")
        return True


class _Store:
    """One camper, enrolled in one session."""

    def __init__(self) -> None:
        self.tables: dict[str, dict[str, dict[str, Any]]] = {}
        self.undeletable: set[str] = set()
        self.new_ids = itertools.count()
        session = SimpleNamespace(id="s1", cm_id=SESSION, session_type="main", year=YEAR, name="Session 2")
        self.pilar = SimpleNamespace(
            id="p1", cm_id=PILAR_BIRDSONG, first_name="Pilar", last_name="Birdsong", grade=5, year=YEAR
        )
        self.tables["camp_sessions"] = {"s1": vars(session)}
        self.tables["attendees"] = {
            "a1": {
                "id": "a1",
                "person_id": PILAR_BIRDSONG,
                "status_id": 2,
                "year": YEAR,
                "expand": {"person": self.pilar, "session": session},
            }
        }

    def collection(self, name: str) -> _Table:
        return _Table(self, name)

    def answer(self, field: str, content: str, *, changed: bool = False) -> None:
        self.tables.setdefault("original_bunk_requests", {})[field] = {
            "id": field,
            "field": field,
            "content": content,
            "content_hash": f"hash of {content}",
            "content_changed": changed,
            "processed": "",
            "requester": "p1",
            "year": YEAR,
            "created": "2026-03-01 10:00:00.000Z",
            "updated": "2026-03-01 10:00:00.000Z",
            "expand": {"requester": self.pilar},
        }

    def request(self, row_id: str, field: str, **extra: Any) -> None:
        self.tables.setdefault("bunk_requests", {})[row_id] = {
            "id": row_id,
            "requester_id": PILAR_BIRDSONG,
            "requestee_id": 0,
            "session_id": SESSION,
            "year": YEAR,
            "request_type": "age_preference",
            "age_preference_target": "",
            "source_field": field,
            "source_fields": [field],
            "status": "resolved",
            "disposition_reason": "",
            "merged_into": "",
            "staff_touched": False,
            **extra,
        }

    def stored_answer(self, field: str) -> dict[str, Any]:
        return self.tables["original_bunk_requests"][field]

    def requests(self) -> dict[str, dict[str, Any]]:
        return self.tables.get("bunk_requests", {})

    def shown(self) -> list[dict[str, Any]]:
        """Without those hidden behind another: what staff see."""
        return [r for r in self.requests().values() if not r["merged_into"]]

    def preferences(self) -> list[str]:
        return [r["age_preference_target"] for r in self.requests().values() if r["request_type"] == "age_preference"]


@contextlib.contextmanager
def no_ai() -> Iterator[None]:
    config = {"provider": "openai", "api_key": "test-key", "model": "gpt-6-luna"}
    with (
        patch.object(RequestOrchestrator, "_load_ai_config", return_value=config),
        patch.object(RequestOrchestrator, "close", AsyncMock()),
    ):
        yield


@pytest.fixture(autouse=True)
def _no_ai() -> Iterator[None]:
    with no_ai():
        yield


async def _nightly(store: _Store, **kwargs: Any) -> dict[str, Any]:
    context = Mock(spec=DataAccessContext)
    context.pb_client = store
    context.requests = RequestRepository(store)  # type: ignore[arg-type]
    with patch(f"{MODULE}.DataAccessContext", return_value=context):
        result: dict[str, Any] = await process_bunk_requests(
            data_source="database",
            **{"year": YEAR, "session_cm_ids": [SESSION], "clear_existing": False, "trigger": "scheduled", **kwargs},
        )
    return result


@pytest.mark.asyncio
async def test_a_nightly_run_replaces_a_changed_dropdown_answer() -> None:
    store = _Store()
    store.request("old", "socialize_with", age_preference_target="older", staff_touched=True)
    store.answer("socialize_with", YOUNGER, changed=True)

    await _nightly(store)

    assert store.preferences() == ["younger"]
    answer = store.stored_answer("socialize_with")
    assert answer["processed"]
    assert answer["content_changed"] is False, "the next run would clear the new request again"


@pytest.mark.asyncio
async def test_an_unchanged_answer_read_again_keeps_what_staff_did() -> None:
    """reconcile_request_lifecycle has a moved camper's unchanged answers read again."""
    store = _Store()
    store.request("old", "socialize_with", age_preference_target="younger", staff_touched=True, status="declined")
    store.answer("socialize_with", OLDER)

    await _nightly(store)

    assert list(store.requests()) == ["old"]
    assert store.requests()["old"]["age_preference_target"] == "younger"


@pytest.mark.asyncio
async def test_only_the_changed_answers_requests_go() -> None:
    """The friend named before goes, in any session. Another answer's request stays, and so does one staff made by hand,
    here merged into the old one."""
    store = _Store()
    friend = {"requestee_id": TARIQ_CASTELLANOS, "request_type": "bunk_with"}
    store.request("old friend", "bunk_request_form", **friend)
    store.request("old friend, other session", "bunk_request_form", session_id=OTHER_SESSION, **friend)
    store.request("holds a hand-made one", "bunk_request_form", **{**friend, "requestee_id": 1003})
    store.requests()["holds a hand-made one"]["source_fields"] = ["bunk_request_form", "manual"]
    store.request("from the notes", "bunking_notes", **friend)
    store.answer("bunk_request_form", "Wants to bunk with Quiana Voss", changed=True)
    store.answer("bunking_notes", "Do not change")

    with patch.object(Phase1ParseService, "batch_parse", _read_nothing):
        with patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)):
            await _nightly(store)

    assert list(store.requests()) == ["holds a hand-made one", "from the notes"]


async def _read_nothing(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
    """The AI read every answer and found no request in it."""
    return [ParseResult(parsed_requests=[], is_valid=True, parse_request=request) for request in requests]


async def _ai_down(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
    error = {"error_type": "APIConnectionError"}
    return [
        ParseResult(parsed_requests=[], is_valid=False, parse_request=request, metadata=error) for request in requests
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("clear_existing", [False, True], ids=["nightly", "read again by hand"])
@pytest.mark.parametrize("also_a_dropdown", [False, True], ids=["every answer failed", "only this one failed"])
async def test_an_answer_the_ai_could_not_read_keeps_its_old_requests(
    clear_existing: bool, also_a_dropdown: bool
) -> None:
    """They went first, so a night with the AI down left the camper with none, an approved one included."""
    store = _Store()
    friend = {"requestee_id": TARIQ_CASTELLANOS, "request_type": "bunk_with"}
    store.request("old friend", "bunk_request_form", **friend)
    store.answer("bunk_request_form", "Wants to bunk with Quiana Voss", changed=True)
    if also_a_dropdown:
        store.request("old preference", "socialize_with", age_preference_target="older")
        store.answer("socialize_with", YOUNGER, changed=True)

    with (
        patch.object(Phase1ParseService, "batch_parse", _ai_down),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
        contextlib.suppress(AIModelUnavailableError),
    ):
        await _nightly(store, clear_existing=clear_existing)

    assert "old friend" in store.requests()
    answer = store.stored_answer("bunk_request_form")
    assert not answer["processed"]
    assert answer["content_changed"] is True, "the run that reads it must still replace them"
    if also_a_dropdown:
        assert store.preferences() == ["younger"]


@pytest.mark.asyncio
async def test_a_dry_run_clears_nothing() -> None:
    store = _Store()
    store.request("old", "socialize_with", age_preference_target="older")
    store.answer("socialize_with", YOUNGER, changed=True)

    await _nightly(store, dry_run=True)

    assert store.preferences() == ["older"]
    assert store.stored_answer("socialize_with")["content_changed"] is True


@pytest.mark.asyncio
async def test_an_answer_whose_old_request_could_not_be_removed_is_tried_again() -> None:
    """The new request would be refused as already there, and marking the answer read would leave the old one for good."""
    store = _Store()
    store.request("old", "socialize_with", age_preference_target="older")
    store.answer("socialize_with", YOUNGER, changed=True)
    store.undeletable.add("bunk_requests")

    await _nightly(store)

    answer = store.stored_answer("socialize_with")
    assert not answer["processed"]
    assert answer["content_changed"] is True


async def _while_running(store: _Store, meanwhile: Any) -> dict[str, Any]:
    """A nightly run during which ``meanwhile`` happens, after the answers were read."""
    pipeline = RequestOrchestrator._execute_pipeline

    async def slow(self: RequestOrchestrator, **kwargs: Any) -> dict[str, Any]:
        meanwhile()
        return await pipeline(self, **kwargs)

    with patch.object(RequestOrchestrator, "_execute_pipeline", slow):
        return await _nightly(store)


@pytest.mark.asyncio
async def test_an_answer_that_changed_during_the_run_is_read_by_the_next_one() -> None:
    store = _Store()
    store.answer("socialize_with", OLDER)

    await _while_running(store, lambda: store.answer("socialize_with", YOUNGER, changed=True))

    answer = store.stored_answer("socialize_with")
    assert not answer["processed"], "only the old text was read"
    assert answer["content_changed"] is True

    await _nightly(store)
    assert store.preferences() == ["younger"]
    assert store.stored_answer("socialize_with")["processed"]


@pytest.mark.asyncio
async def test_an_answer_deleted_during_the_run_is_no_error(caplog: pytest.LogCaptureFixture) -> None:
    store = _Store()
    store.answer("socialize_with", OLDER)

    result = await _while_running(store, lambda: store.tables["original_bunk_requests"].clear())

    assert result["success"] is True
    assert not [r for r in caplog.records if r.levelname == "ERROR"]


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["changed", "cleared"])
async def test_a_campers_other_answers_are_read_again_when_one_changed_during_the_run(change: str) -> None:
    """Two answers that name one friend are saved as one request, and it goes with the answer that changed. The import
    cannot mark the other to be read again, because the request was not saved yet."""
    store = _Store()
    tariq = SimpleNamespace(
        id="p2", cm_id=TARIQ_CASTELLANOS, first_name="Tariq", last_name="Castellanos", grade=5, year=YEAR
    )
    store.tables["attendees"]["a2"] = {
        **store.tables["attendees"]["a1"],
        "id": "a2",
        "person_id": TARIQ_CASTELLANOS,
        "expand": {**store.tables["attendees"]["a1"]["expand"], "person": tariq},
    }
    # The unchanged one comes first, so it is not enough to stop at the changed one.
    store.answer("bunking_notes", "Tariq Castellanos")
    store.answer("bunk_request_form", "Tariq Castellanos")
    store.answer("someone else's", "Pilar Birdsong")
    store.stored_answer("someone else's").update(field="bunk_request_form", requester="p2", expand={"requester": tariq})

    async def meanwhile(*_: Any, **__: Any) -> dict[str, Any]:
        if change == "changed":
            store.answer("bunk_request_form", "Quiana Voss", changed=True)
        else:
            del store.tables["original_bunk_requests"]["bunk_request_form"]
        return {"success": True, "statistics": {}}

    with patch.object(RequestOrchestrator, "_execute_pipeline", meanwhile):
        with patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)):
            await _nightly(store)

    assert not store.stored_answer("bunking_notes")["processed"]
    assert store.stored_answer("someone else's")["processed"]


def _marks(store: _Store) -> dict[tuple[str, str], bool]:
    """Per run and answer, whether the run's rows say the answer's text had changed."""
    return {
        (r["run_id"], r["source_field"]): r["answer_changed"] for r in store.tables["debug_pipeline_summary"].values()
    }


@pytest.mark.asyncio
async def test_a_run_says_which_answers_had_changed() -> None:
    """The board's "changed answer" mark. Reading an answer clears `content_changed`, so the run keeps its own copy."""
    store = _Store()
    store.request("old", "socialize_with", age_preference_target="older")
    store.answer("socialize_with", YOUNGER, changed=True)
    await _nightly(store, trigger="upload", collect_traces=True)
    first = dict(_marks(store))
    assert [(field, changed) for (_, field), changed in first.items()] == [("socialize_with", True)]

    # The next upload changed nothing: the run before it still says what it said.
    await _nightly(store, trigger="upload", collect_traces=True)
    assert _marks(store) == first


@pytest.mark.asyncio
async def test_an_answer_only_added_or_read_again_is_not_called_changed() -> None:
    """It can be on file from before this upload: added but left unread by a failed run, or read again after a move."""
    store = _Store()
    store.answer("socialize_with", YOUNGER)

    await _nightly(store, trigger="upload", collect_traces=True)

    assert list(_marks(store).values()) == [False]
