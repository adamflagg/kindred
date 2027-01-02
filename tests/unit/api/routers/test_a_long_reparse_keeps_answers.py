"""Debug > Parse Analysis: a reparse of a whole season keeps every answer already read, and says what failed.

The route, the services and the batching are the real ones. PocketBase and the AI are fakes: nothing here is paid for.
"""

import asyncio
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.routers import debug
from api.schemas.debug import Phase1OnlyRequest, Phase1OnlyResponse
from api.schemas.pipeline_debug import RunPhase1Request
from bunking.sync.bunk_request_processor.data.repositories.debug_parse_repository import DebugParseRepository
from bunking.sync.bunk_request_processor.integration import batch_processor
from bunking.sync.bunk_request_processor.integration.ai_service import ParsedResponse
from bunking.sync.bunk_request_processor.integration.original_requests_loader import OriginalRequestsLoader
from bunking.sync.bunk_request_processor.services import phase1_parse_service
from tests.unit.api.routers.test_parse_analysis_of_a_session import MAIN, FakePocketBase, _answer, _enrolled

OLD, NEW = "old prompt", "v1.0.0"
SEASON = [f"answer_{n:03}" for n in range(200)]


class SavingPocketBase(FakePocketBase):
    """A season of 200 answers, each with a good result of an earlier run."""

    def __init__(self) -> None:
        super().__init__()
        self.refuses_saves = False
        self.made = 0
        campers = [
            SimpleNamespace(
                cm_id=1000 + n, first_name="Pilar", last_name="Birdsong", preferred_name="", grade=5, school=""
            )
            for n in range(200)
        ]
        answers = [_answer(f"{n:03}", camper) for n, camper in enumerate(campers)]
        for answer in answers:
            answer.content = answer.id
        self.rows["attendees"] = [_enrolled(camper, MAIN) for camper in campers]
        self.rows["original_bunk_requests"] = answers
        self.rows["debug_parse_results"] = []
        for answer in answers:
            self._create({"original_request": answer.id, "prompt_version": OLD, "is_valid": True})

    def _create(self, data: dict[str, Any]) -> SimpleNamespace:
        if self.refuses_saves:
            raise ClientResponseError("no space left", url="", status=500, data={})
        self.made += 1
        row = SimpleNamespace(id=f"r{self.made}", created=f"{self.made:06}", **data)
        self.rows["debug_parse_results"].append(row)
        return row

    def collection(self, name: str) -> SimpleNamespace:
        found = super().collection(name)
        read = found.get_full_list

        def in_order(query_params: dict[str, Any] | None = None) -> list[Any]:
            """PocketBase promises no order unless asked: newest first here, as the worst case."""
            rows: list[Any] = read(query_params)
            return rows if (query_params or {}).get("sort") == "created" else rows[::-1]

        found.create = self._create
        if name == "debug_parse_results":
            found.get_full_list = in_order
        return found

    def results(self) -> dict[str, list[str]]:
        """Each answer's saved results, as the prompt that made them."""
        found: dict[str, list[str]] = {}
        for row in self.rows["debug_parse_results"]:
            found.setdefault(row.original_request, []).append(row.prompt_version)
        return found


class FakeAI:
    """Reads every answer, except those it fails on and those it never comes back from."""

    def __init__(self) -> None:
        self.fails: set[str] = set()
        self.hangs: set[str] = set()
        self.hanging = asyncio.Event()
        self.asked: list[str] = []

    async def batch_parse_requests(self, requests: list[tuple[str, Any]]) -> list[ParsedResponse]:
        texts = [text for text, _ in requests]
        self.asked += texts
        if self.hangs & set(texts):
            self.hanging.set()
            await asyncio.Event().wait()
        down = {"error": "Connection error.", "error_type": "APIConnectionError", "transient_error": True}
        return [ParsedResponse(requests=[], confidence=1.0, metadata=down if t in self.fails else {}) for t in texts]


@pytest.fixture
def pocketbase() -> SavingPocketBase:
    return SavingPocketBase()


@pytest.fixture
def ai(pocketbase: SavingPocketBase, monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeAI]:
    fake = FakeAI()
    monkeypatch.delenv("PROMPT_VERSION", raising=False)
    no_wait = SimpleNamespace(**{**vars(asyncio), "sleep": AsyncMock()})
    with (
        patch.object(debug, "pb", pocketbase),
        patch.object(debug, "ProviderFactory", lambda: Mock(create_from_env=lambda: fake)),
        patch.object(phase1_parse_service, "asyncio", no_wait),
        patch.object(batch_processor, "asyncio", no_wait),
    ):
        yield fake


async def _reparse(ids: list[str]) -> Phase1OnlyResponse:
    return await debug.parse_phase1_only(Phase1OnlyRequest(original_request_ids=ids, force_reparse=True), user=Mock())


@pytest.mark.asyncio
async def test_each_old_result_is_replaced_by_one_new_one(pocketbase: SavingPocketBase, ai: FakeAI) -> None:
    answer = await _reparse(SEASON)

    assert [r.original_request_id for r in answer.results] == SEASON
    assert all(r.is_valid for r in answer.results)
    assert pocketbase.results() == {i: [NEW] for i in SEASON}
    assert sorted(ai.asked) == SEASON


@pytest.mark.asyncio
async def test_a_restart_in_the_middle_loses_no_result(pocketbase: SavingPocketBase, ai: FakeAI) -> None:
    ai.hangs = {SEASON[-1]}
    run = asyncio.create_task(_reparse(SEASON))
    await ai.hanging.wait()
    run.cancel()
    with pytest.raises(asyncio.CancelledError):
        await run

    results = pocketbase.results()
    assert sorted(results) == SEASON
    assert results[SEASON[0]] == [NEW]  # read, paid for and saved before the restart
    assert results[SEASON[-1]] == [OLD]


@pytest.mark.asyncio
async def test_a_failed_read_keeps_the_good_result_and_is_reported(pocketbase: SavingPocketBase, ai: FakeAI) -> None:
    ai.fails = {SEASON[1]}

    answer = await _reparse(SEASON[:3])

    assert [(r.is_valid, bool(r.error_message)) for r in answer.results] == [
        (True, False),
        (False, True),
        (True, False),
    ]
    assert [pocketbase.results()[i] for i in SEASON[:3]] == [[NEW], [OLD], [NEW]]


@pytest.mark.asyncio
@pytest.mark.parametrize("earlier", ["none", "failed too"])
async def test_a_failed_read_is_saved_where_no_good_result_is(
    pocketbase: SavingPocketBase, ai: FakeAI, earlier: str
) -> None:
    ai.fails = {SEASON[0]}
    rows = pocketbase.rows["debug_parse_results"]
    if earlier == "none":
        rows.pop(0)
    else:
        rows[0].is_valid = False

    await _reparse(SEASON[:1])

    assert pocketbase.results()[SEASON[0]] == [NEW]


@pytest.mark.asyncio
async def test_a_result_that_cannot_be_saved_keeps_the_old_one_and_is_reported(
    pocketbase: SavingPocketBase, ai: FakeAI
) -> None:
    pocketbase.refuses_saves = True

    answer = await _reparse(SEASON[:1])

    assert [(r.is_valid, r.error_message) for r in answer.results] == [(False, "The result could not be saved")]
    assert pocketbase.results()[SEASON[0]] == [OLD]


@pytest.mark.asyncio
@pytest.mark.parametrize("read", ["get_results_batch", "get_results_batch_dual"])
async def test_the_page_shows_the_new_result_when_the_old_one_would_not_go(
    pocketbase: SavingPocketBase, ai: FakeAI, read: str
) -> None:
    pocketbase.undeletable = {"r1": 500}

    answer = await _reparse(SEASON[:1])

    assert answer.results[0].is_valid
    shown = getattr(DebugParseRepository(pocketbase), read)(SEASON[:1])[SEASON[0]]  # type: ignore[arg-type]
    assert shown.get("debug_result", shown)["prompt_version"] == NEW


@pytest.mark.asyncio
async def test_with_the_ai_away_it_stops_early(pocketbase: SavingPocketBase, ai: FakeAI) -> None:
    """Each part waits for minutes before it gives up, so a season of them would take an hour to say so."""
    ai.fails = set(SEASON)

    answer = await _reparse(SEASON)

    assert not any(r.is_valid for r in answer.results)
    assert SEASON[0] in ai.asked
    assert SEASON[-1] not in ai.asked
    assert pocketbase.results() == {i: [OLD] for i in SEASON}


@pytest.mark.asyncio
@pytest.mark.parametrize(("fails", "read"), [(SEASON[:2], 198), (SEASON, 0)])
async def test_a_run_by_hand_counts_only_what_was_read(
    pocketbase: SavingPocketBase, ai: FakeAI, fails: list[str], read: int
) -> None:
    """With the AI away it stops early: the answers it never asked about have failed too."""
    pocketbase.rows["debug_parse_results"] = []
    ai.fails = set(fails)

    answer = await debug.run_phase1(RunPhase1Request(original_request_ids=SEASON), user=Mock())

    assert answer.results is not None
    assert (answer.results["parsed_count"], answer.results["failed_count"]) == (read, 200 - read)


async def _being_read() -> list[str]:
    return (await debug.answers_read_now(user=Mock())).original_request_ids


@pytest.mark.asyncio
async def test_the_server_says_which_answers_it_still_reads(pocketbase: SavingPocketBase, ai: FakeAI) -> None:
    """A browser whose connection broke asks this: the run itself goes on without it."""
    assert await _being_read() == []
    ai.hangs = {SEASON[2]}
    long_run = asyncio.create_task(_reparse(SEASON[:3]))
    await ai.hanging.wait()

    # Another run that ends first, over an answer of the long one
    await _reparse(SEASON[1:2])
    assert await _being_read() == SEASON[:3]

    long_run.cancel()
    with pytest.raises(asyncio.CancelledError):
        await long_run
    assert await _being_read() == []


@pytest.mark.asyncio
async def test_a_run_that_breaks_off_is_no_longer_being_read(pocketbase: SavingPocketBase, ai: FakeAI) -> None:
    with (
        patch.object(OriginalRequestsLoader, "load_by_ids", side_effect=RuntimeError("no database")),
        pytest.raises(RuntimeError, match="no database"),
    ):
        await _reparse(SEASON[:3])
    assert await _being_read() == []
