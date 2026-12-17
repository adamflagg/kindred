"""Season facts (#3236): the aid deadline is a config row, and a season's Round 1 posting locks it."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.schemas.season_facts import SeasonFactsOut
from api.services.season_facts_repository import DEADLINE_KEY, SeasonFactsCorruptError, SeasonFactsRepository
from api.services.season_facts_service import SeasonFactsService, SeasonLockedError
from bunking.financial_aid.decisions.rounds import DecisionEvent, EventKind
from bunking.financial_aid.rules.season_facts import SeasonFacts

YEAR = 2027
DAY = date(2027, 3, 1)
T0 = datetime(2027, 1, 1, tzinfo=UTC)


class FakeRepo:
    def __init__(self, deadline: date | None = None, posted: bool = False) -> None:
        self.deadline = deadline
        self.posted = posted
        self.writes: list[tuple[int, date | None]] = []

    async def fetch(self, year: int) -> SeasonFacts:
        return SeasonFacts(year=year, application_deadline=self.deadline)

    async def round_one_posted(self, year: int) -> bool:
        return self.posted

    async def write_deadline(self, year: int, day: date | None) -> None:
        self.writes.append((year, day))
        self.deadline = day


def _event(kind: EventKind, n: int, minutes: int, request: str = "reqemma00000001") -> DecisionEvent:
    return DecisionEvent(
        id=f"evt{minutes:012d}",
        request_id=request,
        round=n,
        kind=kind,
        created=T0 + timedelta(minutes=minutes),
    )


@pytest.mark.asyncio
async def test_read_returns_the_deadline_and_lock() -> None:
    out = await SeasonFactsService(FakeRepo(deadline=DAY, posted=True)).read(YEAR)
    assert out == SeasonFactsOut(year=YEAR, application_deadline=DAY, locked=True)


@pytest.mark.asyncio
async def test_set_deadline_writes_the_config_row() -> None:
    repo = FakeRepo()
    out = await SeasonFactsService(repo).set_deadline(YEAR, DAY)
    assert repo.writes == [(YEAR, DAY)]
    assert out == SeasonFactsOut(year=YEAR, application_deadline=DAY, locked=False)


@pytest.mark.asyncio
async def test_set_deadline_refused_once_round_one_posted() -> None:
    repo = FakeRepo(deadline=DAY, posted=True)
    with pytest.raises(SeasonLockedError, match="Round 1 has posted for 2027; its prices and aid deadline are locked"):
        await SeasonFactsService(repo).set_deadline(YEAR, date(2027, 4, 1))
    assert repo.writes == []


async def _posted(events: list[DecisionEvent]) -> bool:
    with patch(
        "api.services.season_facts_repository.FinancialAidDecisionsRepository.fetch_round_one_posting_events",
        new=AsyncMock(return_value=events),
    ):
        return await SeasonFactsRepository(MagicMock()).round_one_posted(YEAR)


@pytest.mark.asyncio
async def test_a_standing_round_one_post_locks() -> None:
    assert await _posted([_event("post", 1, 1)]) is True


@pytest.mark.asyncio
async def test_an_unposted_round_one_does_not_lock() -> None:
    assert await _posted([_event("accept", 1, 1)]) is False


@pytest.mark.asyncio
async def test_a_post_later_unposted_does_not_lock() -> None:
    assert await _posted([_event("post", 1, 1), _event("unpost", 1, 2)]) is False


@pytest.mark.asyncio
async def test_a_round_two_post_does_not_lock() -> None:
    assert await _posted([_event("post", 2, 1)]) is False


@pytest.mark.asyncio
async def test_the_lock_read_asks_only_for_round_one_posting_ticks() -> None:
    """The lock is read on every season-facts GET and twice per PUT: it must not page every decision row, snapshots
    included in full. Posted only changes with a Round 1 post or unpost, so nothing else is read."""
    page = AsyncMock(return_value=[])
    with patch("api.services.season_facts_repository.FinancialAidDecisionsRepository._page", new=page):
        assert await SeasonFactsRepository(MagicMock()).round_one_posted(YEAR) is False
    query = page.call_args.args[1]
    assert "year = 2027" in query["filter"]
    assert "round = 1" in query["filter"]
    assert 'event = "post"' in query["filter"]
    assert 'event = "unpost"' in query["filter"]
    assert "snapshot" in query["fields"].split(",")  # a converted lock (regular_open) does not post Round 1
    assert {"id", "request", "round", "event", "created"} <= set(query["fields"].split(","))


@pytest.mark.asyncio
async def test_a_converted_round_one_lock_does_not_lock_the_season() -> None:
    """A match lock taken over with the regular part still open leaves Round 1 unposted (N10). The rows the real
    repository gets back carry only the requested fields, so dropping `snapshot` from them would read it as posted."""
    full = {
        "id": "evt000000000001",
        "request": "reqemma00000001",
        "round": 1,
        "event": "post",
        "created": "2027-01-01 00:01:00.000Z",
        "amount": 100,
        "effective_on": "2027-01-01 00:00:00.000Z",
        "snapshot": {"regular_open": True},
    }

    async def page(self: Any, collection: str, query: dict[str, Any]) -> list[Any]:
        wanted = set(query["fields"].split(","))
        return [SimpleNamespace(**{k: v for k, v in full.items() if k in wanted})]

    with patch("api.services.season_facts_repository.FinancialAidDecisionsRepository._page", new=page):
        assert await SeasonFactsRepository(MagicMock()).round_one_posted(YEAR) is False


def _pb_with(rows: list[Any]) -> tuple[MagicMock, MagicMock]:
    pb = MagicMock()
    collection = pb.collection.return_value
    collection.get_full_list.return_value = rows
    return pb, collection


def _row(value: Any, row_id: str = "cfg000000000001") -> Any:
    row = MagicMock()
    row.id = row_id
    row.value = value
    return row


@pytest.mark.asyncio
async def test_fetch_reads_the_row_and_a_missing_or_blank_one_is_no_deadline() -> None:
    pb, collection = _pb_with([_row("2027-03-01")])
    facts = await SeasonFactsRepository(pb).fetch(YEAR)
    assert facts == SeasonFacts(year=YEAR, application_deadline=DAY)
    flt = collection.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert 'category = "registration"' in flt
    assert 'subcategory = "2027"' in flt
    assert DEADLINE_KEY in flt
    for rows in ([], [_row("")], [_row(None)]):
        pb, _ = _pb_with(rows)
        assert (await SeasonFactsRepository(pb).fetch(YEAR)).application_deadline is None


@pytest.mark.asyncio
async def test_write_creates_a_row_shaped_like_its_siblings() -> None:
    pb, collection = _pb_with([])
    await SeasonFactsRepository(pb).write_deadline(YEAR, DAY)
    payload = collection.create.call_args.args[0]
    assert payload["category"] == "registration"
    assert payload["subcategory"] == "2027"
    assert payload["config_key"] == DEADLINE_KEY
    assert payload["value"] == "2027-03-01"
    assert payload["metadata"]["business_category"] == "registration"
    assert payload["metadata"]["component_type"] == "date"
    collection.update.assert_not_called()


@pytest.mark.asyncio
async def test_write_updates_an_existing_row_and_none_deletes_it() -> None:
    pb, collection = _pb_with([_row("2027-02-01", "cfg000000000009")])
    await SeasonFactsRepository(pb).write_deadline(YEAR, DAY)
    assert collection.update.call_args.args[0] == "cfg000000000009"
    assert collection.update.call_args.args[1]["value"] == "2027-03-01"
    collection.create.assert_not_called()

    await SeasonFactsRepository(pb).write_deadline(YEAR, None)
    collection.delete.assert_called_once_with("cfg000000000009")


@pytest.mark.asyncio
async def test_clearing_a_missing_row_writes_nothing() -> None:
    pb, collection = _pb_with([])
    await SeasonFactsRepository(pb).write_deadline(YEAR, None)
    collection.create.assert_not_called()
    collection.delete.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("raw", ["March 1st", "2027-13-45", 20270301, {"day": "2027-03-01"}, ["2027-03-01"]])
async def test_a_malformed_stored_deadline_is_a_named_error_not_no_deadline(raw: Any) -> None:
    pb, _ = _pb_with([_row(raw)])
    with pytest.raises(SeasonFactsCorruptError, match=r"stored for 2027 is .*not a YYYY-MM-DD date") as caught:
        await SeasonFactsRepository(pb).fetch(YEAR)
    assert repr(raw) in str(caught.value)
