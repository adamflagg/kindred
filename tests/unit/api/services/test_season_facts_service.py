"""Season facts (#3236): the aid deadline is a config row, and the camp's own Round 1 posting locks it."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.schemas.season_facts import SeasonFactsOut, SessionPriceOut
from api.services.season_facts_repository import DEADLINE_KEY, Editor, SeasonFactsCorruptError, SeasonFactsRepository
from api.services.season_facts_service import (
    PriceValidationError,
    SeasonFactsService,
    SeasonLockedError,
)
from bunking.financial_aid.decisions.rounds import DecisionEvent, EventKind
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice
from bunking.financial_aid.rules.validation import SessionRef
from tests.unit.bunking.financial_aid.fixtures import fictional_rules

YEAR = 2027
DAY = date(2027, 3, 1)
T0 = datetime(2027, 1, 1, tzinfo=UTC)


class FakeRepo:
    def __init__(
        self, deadline: date | None = None, posted: bool = False, prices: list[SessionPrice] | None = None
    ) -> None:
        self.deadline = deadline
        self.posted = posted
        self.prices: list[SessionPrice] = list(prices or [])
        self.writes: list[tuple[int, date | None]] = []
        self.price_writes: list[tuple[int, list[SessionPrice]]] = []
        self.holders: frozenset[int] = frozenset()
        self.cancelled: frozenset[int] = frozenset()
        # A session's type follows the shape of what it stores: rates mean Family Camp, anything else a plain session.
        self.refs: list[SessionRef] = [
            SessionRef(cm_id=p.cm_id, session_type="family" if p.family_rate_standard is not None else "main")
            for p in self.prices
        ]

    async def fetch_session_refs(self, year: int) -> list[SessionRef]:
        return list(self.refs)

    async def fetch_prices(self, year: int) -> list[SessionPrice]:
        return list(self.prices)

    async def fetch_holder_cm_ids(self, year: int) -> frozenset[int]:
        return self.holders

    async def fetch_cancelled_cm_ids(self, year: int) -> frozenset[int]:
        return self.cancelled

    async def write_prices(self, year: int, prices: Any) -> None:
        self.price_writes.append((year, list(prices)))
        by_id = {p.cm_id: p for p in prices}
        self.prices = [by_id.get(p.cm_id, p) for p in self.prices]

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
    assert out == SeasonFactsOut(year=YEAR, application_deadline=DAY, locked=True, prices=[])


@pytest.mark.asyncio
async def test_set_deadline_writes_the_config_row() -> None:
    repo = FakeRepo()
    out = await SeasonFactsService(repo).set_deadline(YEAR, DAY)
    assert repo.writes == [(YEAR, DAY)]
    assert out == SeasonFactsOut(year=YEAR, application_deadline=DAY, locked=False, prices=[])


@pytest.mark.asyncio
async def test_set_deadline_refused_once_round_one_posted() -> None:
    repo = FakeRepo(deadline=DAY, posted=True)
    with pytest.raises(
        SeasonLockedError, match="Round 1 has posted for 2027; its fees already set and its aid deadline are locked"
    ):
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


def _post(
    minutes: int, amount: int, match: int = 0, *, priced: bool = True, request: str = "reqemma00000001"
) -> DecisionEvent:
    """A Round 1 post of `amount`, `match` of it the camp's match on an outside grant. `priced`: staff offered it, so
    its lock keeps the pricing result; one recorded from CampMinder's line has none."""
    snapshot: dict[str, Any] = {"round": 1, "result": {"award": str(amount)} if priced else None}
    return replace(
        _event("post", 1, minutes, request),
        amount=Decimal(amount),
        snapshot=snapshot | ({"match": str(match)} if match else {}),
    )


@pytest.mark.asyncio
async def test_a_round_one_that_is_only_a_grant_match_does_not_lock() -> None:
    """A grant's match reaches CampMinder months before the camp's own Round 1, and is recorded as that request's
    Round 1. The season's fees and aid deadline stay open until the camp's own aid posts (owner, 2026-12-23)."""
    emma = _post(1, 700, 700, priced=False)
    liam = _post(2, 1000, 1000, priced=False, request="reqliam00000001")
    assert await _posted([emma]) is False
    assert await _posted([emma, liam]) is False


@pytest.mark.asyncio
async def test_the_camps_own_round_one_locks_with_or_without_a_match() -> None:
    assert await _posted([_post(1, 1500)]) is True
    assert await _posted([_post(1, 1500, 700)]) is True
    assert await _posted([_post(1, 1500, priced=False)]) is True  # the camp's own aid, recorded from CampMinder
    assert await _posted([_post(1, 700, 700, priced=False), _post(2, 1500, request="reqliam00000001")]) is True


@pytest.mark.asyncio
async def test_a_priced_round_one_the_match_covers_whole_still_locks() -> None:
    """Staff offered it at the season's fees: it is the camp's Round 1, though the match pays all of it."""
    assert await _posted([_post(1, 700, 700)]) is True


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
    assert "amount" in query["fields"].split(",")  # a post that is all match does not lock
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


def _pb_with(rows: list[Any], sessions: list[Any] | None = None) -> tuple[MagicMock, MagicMock]:
    """A client whose `config` collection holds `rows` and whose `camp_sessions` holds `sessions` (none by default)."""
    pb = MagicMock()
    collection = MagicMock()
    collection.get_full_list.return_value = rows
    camp_sessions = MagicMock()
    camp_sessions.get_full_list.return_value = list(sessions or [])
    pb.collection.side_effect = lambda name: {"config": collection, "camp_sessions": camp_sessions}[name]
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


# ---- session prices (#3048) ----

D = Decimal
SESSIONS = [
    SessionPrice(cm_id=1001, price=D("4200"), family_rate_standard=None, family_rate_infant=None),
    SessionPrice(cm_id=1002, price=None, family_rate_standard=D("900"), family_rate_infant=D("300")),
    SessionPrice(cm_id=1003, price=None, family_rate_standard=None, family_rate_infant=None),
]


def _sp(cm_id: int, price: str | None = None, std: str | None = None, infant: str | None = None) -> SessionPrice:
    return SessionPrice(
        cm_id=cm_id,
        price=D(price) if price else None,
        family_rate_standard=D(std) if std else None,
        family_rate_infant=D(infant) if infant else None,
    )


def _service(repo: FakeRepo, invalidate: Any = None, not_running: frozenset[int] = frozenset()) -> SeasonFactsService:
    async def not_running_ids(year: int) -> frozenset[int]:
        return not_running

    return SeasonFactsService(repo, invalidate=invalidate or MagicMock(), not_running=not_running_ids)


@pytest.mark.asyncio
async def test_read_lists_every_session_price_with_blanks_as_none() -> None:
    out = await _service(FakeRepo(prices=SESSIONS)).read(YEAR)
    assert out.prices == [
        SessionPriceOut(
            cm_id=1001,
            price=4200.0,
            family_rate_standard=None,
            family_rate_infant=None,
            not_running=False,
            placeholder=False,
            cancelled=False,
        ),
        SessionPriceOut(
            cm_id=1002,
            price=None,
            family_rate_standard=900.0,
            family_rate_infant=300.0,
            not_running=False,
            placeholder=False,
            cancelled=False,
        ),
        SessionPriceOut(
            cm_id=1003,
            price=None,
            family_rate_standard=None,
            family_rate_infant=None,
            not_running=False,
            placeholder=False,
            cancelled=False,
        ),
    ]


@pytest.mark.asyncio
async def test_set_prices_writes_only_the_price_fields() -> None:
    repo = FakeRepo(prices=SESSIONS)
    new = [_sp(1001, "4500"), _sp(1002, None, "950", "320")]
    out = await _service(repo).set_prices(YEAR, new)
    assert repo.price_writes == [(YEAR, new)]  # the repository is handed prices, never a whole row
    assert repo.writes == []  # the aid deadline is untouched
    assert {p.cm_id: p.price for p in out.prices}[1001] == 4500.0
    assert out.prices[2].cm_id == 1003  # a session not in the body is untouched


@pytest.mark.asyncio
async def test_set_prices_refused_once_round_one_posted() -> None:
    repo = FakeRepo(prices=SESSIONS, posted=True)
    invalidate = MagicMock()
    with pytest.raises(SeasonLockedError):
        await _service(repo, invalidate).set_prices(YEAR, [_sp(1001, "4500")])
    assert repo.price_writes == []
    invalidate.assert_not_called()


@pytest.mark.asyncio
async def test_a_locked_season_refuses_a_change_to_family_rates_already_set() -> None:
    repo = FakeRepo(prices=SESSIONS, posted=True)
    with pytest.raises(SeasonLockedError):
        await _service(repo).set_prices(YEAR, [_sp(1002, None, "950", "320")])
    assert repo.price_writes == []


@pytest.mark.asyncio
async def test_a_locked_season_refuses_clearing_a_price_already_set() -> None:
    repo = FakeRepo(prices=SESSIONS, posted=True)
    with pytest.raises(SeasonLockedError):
        await _service(repo).set_prices(YEAR, [_sp(1001)])
    assert repo.price_writes == []


@pytest.mark.asyncio
async def test_a_locked_season_takes_a_first_price_on_a_session_with_none() -> None:
    """Scan decision 3 (owner, approved): once Round 1 posts, a session with no price yet may take its first one."""
    repo = FakeRepo(prices=SESSIONS, posted=True)
    invalidate = MagicMock()
    out = await _service(repo, invalidate).set_prices(YEAR, [_sp(1003, "3000")])
    assert repo.price_writes == [(YEAR, [_sp(1003, "3000")])]
    assert {p.cm_id: p.price for p in out.prices}[1003] == 3000.0
    assert out.locked is True
    invalidate.assert_called_once()


@pytest.mark.asyncio
async def test_a_locked_season_takes_first_family_rates_on_a_family_session_with_none() -> None:
    repo = _repo(SessionRef(cm_id=1004, session_type="family"))
    repo.posted = True
    await _service(repo).set_prices(YEAR, [_sp(1004, None, "500", "100")])
    assert repo.price_writes == [(YEAR, [_sp(1004, None, "500", "100")])]


@pytest.mark.asyncio
async def test_a_locked_season_refuses_the_whole_write_when_one_row_is_already_priced() -> None:
    repo = FakeRepo(prices=SESSIONS, posted=True)
    with pytest.raises(SeasonLockedError):
        await _service(repo).set_prices(YEAR, [_sp(1003, "3000"), _sp(1001, "4500")])
    assert repo.price_writes == []


@pytest.mark.asyncio
@pytest.mark.parametrize(("std", "infant"), [("900", None), (None, "300")])
async def test_a_family_rate_needs_both_values(std: str | None, infant: str | None) -> None:
    repo = FakeRepo(prices=SESSIONS)
    invalidate = MagicMock()
    with pytest.raises(PriceValidationError, match="both the fee and the infant fee"):
        await _service(repo, invalidate).set_prices(YEAR, [_sp(1001, "4500"), _sp(1002, None, std, infant)])
    assert repo.price_writes == []
    invalidate.assert_not_called()


@pytest.mark.asyncio
async def test_an_unknown_session_is_rejected_and_nothing_is_written() -> None:
    repo = FakeRepo(prices=SESSIONS)
    with pytest.raises(PriceValidationError, match="9999"):
        await _service(repo).set_prices(YEAR, [_sp(1001, "4500"), _sp(9999, "100")])
    assert repo.price_writes == []


@pytest.mark.asyncio
async def test_a_duplicate_session_is_rejected() -> None:
    repo = FakeRepo(prices=SESSIONS)
    with pytest.raises(PriceValidationError, match="1001"):
        await _service(repo).set_prices(YEAR, [_sp(1001, "4500"), _sp(1001, "4600")])
    assert repo.price_writes == []


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", ["0", "-5", "NaN", "Infinity"])
async def test_a_price_is_above_zero_or_blank(bad: str) -> None:
    repo = FakeRepo(prices=SESSIONS)
    for row in (
        SessionPrice(cm_id=1001, price=D(bad), family_rate_standard=None, family_rate_infant=None),
        SessionPrice(cm_id=1001, price=None, family_rate_standard=D(bad), family_rate_infant=D("300")),
    ):
        with pytest.raises(PriceValidationError, match="above 0"):
            await _service(repo).set_prices(YEAR, [row])
    assert repo.price_writes == []


@pytest.mark.asyncio
async def test_a_fee_is_whole_dollars() -> None:
    """Owner, round 5: "everything is whole dollars, including session fees"."""
    repo = FakeRepo(prices=SESSIONS)
    for row in (
        _sp(1001, "4500.50"),
        SessionPrice(cm_id=1002, price=None, family_rate_standard=D("900.5"), family_rate_infant=D("300")),
        SessionPrice(cm_id=1002, price=None, family_rate_standard=D("900"), family_rate_infant=D("300.25")),
    ):
        with pytest.raises(PriceValidationError, match="whole dollars"):
            await _service(repo).set_prices(YEAR, [row])
    assert repo.price_writes == []
    await _service(repo).set_prices(YEAR, [_sp(1001, "4500.00")])
    assert len(repo.price_writes) == 1


@pytest.mark.asyncio
async def test_a_price_write_clears_the_aid_caches() -> None:
    repo = FakeRepo(prices=SESSIONS)
    invalidate = MagicMock()
    await _service(repo, invalidate).set_prices(YEAR, [_sp(1001, "4500")])
    invalidate.assert_called_once_with()


@pytest.mark.asyncio
@pytest.mark.parametrize("error", [RuntimeError("PocketBase went away"), KeyError(1002)])
async def test_a_write_that_fails_partway_still_clears_the_caches(error: Exception) -> None:
    """The writes are one PATCH per row: one failing after an earlier row landed (or a session vanishing mid-write, a
    KeyError) leaves a price written, so the caches that read camp_sessions still clear before the error goes on."""
    repo = FakeRepo(prices=SESSIONS)

    async def half_written(year: int, prices: Any) -> None:
        repo.price_writes.append((year, list(prices)[:1]))
        raise error

    repo.write_prices = half_written  # type: ignore[method-assign]
    invalidate = MagicMock()
    with pytest.raises(type(error)):
        await _service(repo, invalidate).set_prices(YEAR, [_sp(1001, "4500"), _sp(1003, "4600")])
    invalidate.assert_called_once_with()


@pytest.mark.asyncio
async def test_a_blank_price_is_stored_as_zero_and_a_stored_zero_reads_blank() -> None:
    """PocketBase number columns are NOT NULL DEFAULT 0, so blank and 0 are the same stored value."""
    pb = MagicMock()
    collection = pb.collection.return_value
    collection.get_full_list.return_value = [
        SimpleNamespace(id="s1", cm_id=1002, price=0, family_rate_standard=900.5, family_rate_infant=0),
        SimpleNamespace(id="s0", cm_id=1001, price=4200, family_rate_standard=0, family_rate_infant=0),
    ]
    repo = SeasonFactsRepository(pb)
    assert await repo.fetch_prices(YEAR) == [  # ordered by cm_id
        SessionPrice(cm_id=1001, price=D("4200"), family_rate_standard=None, family_rate_infant=None),
        SessionPrice(cm_id=1002, price=None, family_rate_standard=D("900.5"), family_rate_infant=None),
    ]
    assert "year = 2027" in collection.get_full_list.call_args.kwargs["query_params"]["filter"]
    await repo.write_prices(YEAR, [_sp(1002, "950.25", None, None)])
    collection.update.assert_called_once_with(
        "s1", {"price": 950.25, "family_rate_standard": 0, "family_rate_infant": 0}
    )


EMMA = Editor(email="emma.johnson@example.com", ip="203.0.113.7")


def _posted_to(pb: MagicMock) -> tuple[str, dict[str, Any], dict[str, str]]:
    """The one route call `pb` was sent: its path, body and headers."""
    pb.send.assert_called_once()
    path, request = pb.send.call_args.args
    assert request["method"] == "POST"
    return path, request["body"], request["headers"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("day", "sent"), [(DAY, "2027-03-01"), (None, None)])
async def test_a_persons_deadline_is_saved_by_the_route_that_logs_it(day: date | None, sent: str | None) -> None:
    pb, collection = _pb_with([_row("2027-02-01")])
    await SeasonFactsRepository(pb, editor=EMMA).write_deadline(YEAR, day)
    assert _posted_to(pb) == (
        "/api/custom/season-facts/aid-deadline",
        {"year": 2027, "by": "emma.johnson@example.com", "deadline": sent},
        {"X-Real-IP": "203.0.113.7"},
    )
    for write in (collection.create, collection.update, collection.delete):
        write.assert_not_called()


@pytest.mark.asyncio
async def test_a_persons_fees_are_saved_together_by_the_route_that_logs_them() -> None:
    pb, _ = _pb_with([])
    fees = [_sp(1001, "3200"), _sp(1002, None, "550", "120"), _sp(1003)]
    await SeasonFactsRepository(pb, editor=EMMA).write_prices(YEAR, fees)
    path, body, headers = _posted_to(pb)
    assert (path, headers) == ("/api/custom/season-facts/session-prices", {"X-Real-IP": "203.0.113.7"})
    assert body == {
        "year": 2027,
        "by": "emma.johnson@example.com",
        "prices": [
            {"cm_id": 1001, "price": 3200.0, "family_rate_standard": None, "family_rate_infant": None},
            {"cm_id": 1002, "price": None, "family_rate_standard": 550.0, "family_rate_infant": 120.0},
            {"cm_id": 1003, "price": None, "family_rate_standard": None, "family_rate_infant": None},
        ],
    }


@pytest.mark.asyncio
async def test_a_script_names_nobody_so_its_writes_skip_the_route() -> None:
    """The carry-over script writes as Kindred's service: nothing it does is logged as a person's."""
    pb, _ = _pb_with([], [SimpleNamespace(id="s1", cm_id=1001)])
    await SeasonFactsRepository(pb).write_deadline(YEAR, DAY)
    await SeasonFactsRepository(pb).write_prices(YEAR, [_sp(1001, "3200")])
    pb.send.assert_not_called()


@pytest.mark.asyncio
async def test_fetch_carries_every_session_price_of_the_season() -> None:
    """#3048: the facts every pricing read hydrates with carry the season's session prices by cm_id, blanks as None."""
    sessions = [
        SimpleNamespace(id="s0", cm_id=1001, price=4200, family_rate_standard=0, family_rate_infant=0),
        SimpleNamespace(id="s1", cm_id=1002, price=0, family_rate_standard=900, family_rate_infant=300),
    ]
    pb, _ = _pb_with([_row("2027-03-01")], sessions)
    facts = await SeasonFactsRepository(pb).fetch(YEAR)
    assert facts == SeasonFacts(
        year=YEAR,
        application_deadline=DAY,
        prices={
            1001: SessionPrice(cm_id=1001, price=D("4200"), family_rate_standard=None, family_rate_infant=None),
            1002: SessionPrice(cm_id=1002, price=None, family_rate_standard=D("900"), family_rate_infant=D("300")),
        },
    )


@pytest.mark.asyncio
async def test_retired_sessions_keep_their_prices() -> None:
    """Review Focus 3: a session CampMinder stopped returning is retired, not deleted (B2), and a request on it still
    prices, so the facts read every camp_sessions row of the year, retired ones included."""
    sessions = [
        SimpleNamespace(id="s0", cm_id=1001, price=4200, family_rate_standard=0, family_rate_infant=0, retired_at=""),
        SimpleNamespace(
            id="s9",
            cm_id=1009,
            price=3900,
            family_rate_standard=0,
            family_rate_infant=0,
            retired_at="2027-01-05 00:00:00.000Z",
        ),
    ]
    pb, _ = _pb_with([], sessions)
    facts = await SeasonFactsRepository(pb).fetch(YEAR)
    assert facts.prices[1009].price == D("3900")
    assert set(facts.prices) == {1001, 1009}
    flt = pb.collection("camp_sessions").get_full_list.call_args.kwargs["query_params"]["filter"]
    assert flt == "year = 2027"


# --- Which sessions the season's approved aid rules mark not running: served from the season, so a registrar sees them ---


def _repo(*refs: SessionRef) -> FakeRepo:
    repo = FakeRepo(prices=[SessionPrice(r.cm_id, None, None, None) for r in refs])
    repo.refs = list(refs)
    return repo


def _not_running(out: SeasonFactsOut) -> dict[int, bool]:
    return {p.cm_id: p.not_running for p in out.prices}


@pytest.mark.asyncio
async def test_a_season_with_no_approved_cost_has_every_session_running() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="main"), SessionRef(cm_id=1002, session_type="family"))
    out = await _service(repo).read(YEAR)
    assert _not_running(out) == {1001: False, 1002: False}


@pytest.mark.asyncio
async def test_a_session_on_the_approved_not_running_list_is_not_running() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="main"), SessionRef(cm_id=1002, session_type="adult"))
    out = await _service(repo, not_running=frozenset({1002})).read(YEAR)
    assert _not_running(out) == {1001: False, 1002: True}


def _placeholder(out: SeasonFactsOut) -> dict[int, bool]:
    return {p.cm_id: p.placeholder for p in out.prices}


def _cancelled(out: SeasonFactsOut) -> dict[int, bool]:
    return {p.cm_id: p.cancelled for p in out.prices}


@pytest.mark.asyncio
async def test_a_session_the_year_marks_as_a_holder_is_a_placeholder_not_a_not_running_session() -> None:
    """Round 5 (owner: "hide retired, read only cancelled"): a holder is hidden, so it is flagged apart from a
    not-running session, which shows read-only."""
    repo = _repo(SessionRef(cm_id=1001, session_type="main"), SessionRef(cm_id=1002, session_type="other"))
    repo.holders = frozenset({1002})
    out = await _service(repo).read(YEAR)
    assert _placeholder(out) == {1001: False, 1002: True}
    assert _not_running(out) == {1001: False, 1002: False}


@pytest.mark.asyncio
async def test_a_holder_and_an_aid_not_running_session_are_flagged_apart() -> None:
    repo = _repo(*(SessionRef(cm_id=i, session_type="other") for i in (1001, 1002, 1003)))
    repo.holders = frozenset({1002})
    out = await _service(repo, not_running=frozenset({1003})).read(YEAR)
    assert _placeholder(out) == {1001: False, 1002: True, 1003: False}
    assert _not_running(out) == {1001: False, 1002: False, 1003: True}


@pytest.mark.asyncio
async def test_a_session_the_lodging_board_cancelled_is_cancelled_and_nothing_else() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="family"), SessionRef(cm_id=1002, session_type="family"))
    repo.cancelled = frozenset({1002})
    out = await _service(repo).read(YEAR)
    assert _cancelled(out) == {1001: False, 1002: True}
    assert _not_running(out) == {1001: False, 1002: False}
    assert _placeholder(out) == {1001: False, 1002: False}


@pytest.mark.asyncio
async def test_an_ag_child_of_a_not_running_main_is_not_running() -> None:
    repo = _repo(
        SessionRef(cm_id=1001, session_type="main"),
        SessionRef(cm_id=1002, session_type="main"),
        SessionRef(cm_id=1101, session_type="ag", parent_id=1001),
        SessionRef(cm_id=1102, session_type="ag", parent_id=1002),
    )
    out = await _service(repo, not_running=frozenset({1001})).read(YEAR)
    assert _not_running(out) == {1001: True, 1002: False, 1101: True, 1102: False}


@pytest.mark.asyncio
async def test_an_ag_child_of_a_holder_main_is_a_placeholder_too() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="main"), SessionRef(cm_id=1101, session_type="ag", parent_id=1001))
    repo.holders = frozenset({1001})
    out = await _service(repo).read(YEAR)
    assert _placeholder(out) == {1001: True, 1101: True}
    assert _not_running(out) == {1001: False, 1101: False}


def _lineage_pb(rows: list[Any]) -> tuple[MagicMock, MagicMock]:
    pb = MagicMock()
    lineages = MagicMock()
    lineages.get_full_list.return_value = rows
    sessions = MagicMock()
    sessions.get_full_list.return_value = []
    pb.collection.side_effect = lambda name: {"session_lineages": lineages, "camp_sessions": sessions}[name]
    return pb, lineages


def _lineage(cm_id: int, role: str) -> SimpleNamespace:
    return SimpleNamespace(session_cm_id=cm_id, role=role, year=YEAR)


@pytest.mark.asyncio
async def test_the_holder_read_takes_the_years_placeholder_and_duplicate_rows_only() -> None:
    pb, lineages = _lineage_pb(
        [_lineage(9100001, "placeholder"), _lineage(9100002, "duplicate"), _lineage(9100003, "member")]
    )
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(YEAR) == frozenset({9100001, 9100002})
    flt = lineages.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert flt == "year <= 2027"


# --- A holder carries forward (owner, round 5: "agreed w the carryforward") ---


def _holder_pb(lineage_rows: list[Any], session_rows: list[Any]) -> MagicMock:
    pb = MagicMock()
    lineages = MagicMock()
    lineages.get_full_list.return_value = lineage_rows
    sessions = MagicMock()
    sessions.get_full_list.return_value = session_rows
    pb.collection.side_effect = lambda name: {"session_lineages": lineages, "camp_sessions": sessions}[name]
    return pb


def _lrow(year: int, cm_id: int, role: str) -> SimpleNamespace:
    return SimpleNamespace(session_cm_id=cm_id, role=role, year=year)


def _ses(year: int, cm_id: int, session_type: str) -> SimpleNamespace:
    return SimpleNamespace(cm_id=cm_id, year=year, session_type=session_type)


@pytest.mark.asyncio
async def test_a_holder_last_season_is_a_holder_this_season_with_no_row_of_its_own() -> None:
    pb = _holder_pb([_lrow(2026, 9100001, "placeholder")], [_ses(2026, 9100001, "other"), _ses(2027, 9100001, "other")])
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset({9100001})


@pytest.mark.asyncio
async def test_a_holder_carries_forward_over_two_seasons() -> None:
    pb = _holder_pb(
        [_lrow(2025, 9100001, "placeholder")],
        [_ses(2025, 9100001, "other"), _ses(2026, 9100001, "other"), _ses(2027, 9100001, "other")],
    )
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset({9100001})


@pytest.mark.asyncio
async def test_a_duplicate_marks_its_own_season_only_and_never_carries_forward() -> None:
    """A `duplicate` is a second copy of a session in that one season, not a holder: CampMinder reuses the id for the
    real session next season (a teen winter retreat marked duplicate one season runs the next with no row of its
    own), so carrying it would hide a running session."""
    pb = _holder_pb([_lrow(2026, 9100001, "duplicate")], [_ses(2026, 9100001, "teen"), _ses(2027, 9100001, "teen")])
    repo = SeasonFactsRepository(pb)
    assert await repo.fetch_holder_cm_ids(2027) == frozenset()
    assert await repo.fetch_holder_cm_ids(2026) == frozenset({9100001})


@pytest.mark.asyncio
async def test_a_reused_id_of_another_type_does_not_carry_a_holder() -> None:
    pb = _holder_pb(
        [_lrow(2026, 9100001, "placeholder")], [_ses(2026, 9100001, "other"), _ses(2027, 9100001, "family")]
    )
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset()


@pytest.mark.asyncio
async def test_this_seasons_own_row_wins_over_a_carried_holder() -> None:
    pb = _holder_pb(
        [_lrow(2026, 9100001, "placeholder"), _lrow(2027, 9100001, "member")],
        [_ses(2026, 9100001, "other"), _ses(2027, 9100001, "other")],
    )
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset()


@pytest.mark.asyncio
async def test_an_own_member_row_in_the_middle_season_breaks_the_chain() -> None:
    pb = _holder_pb(
        [_lrow(2025, 9100001, "placeholder"), _lrow(2026, 9100001, "member")],
        [_ses(2025, 9100001, "other"), _ses(2026, 9100001, "other"), _ses(2027, 9100001, "other")],
    )
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset()


@pytest.mark.asyncio
async def test_a_session_missing_from_the_middle_season_breaks_the_chain() -> None:
    pb = _holder_pb(
        [_lrow(2025, 9100001, "placeholder")],
        [_ses(2025, 9100001, "other"), _ses(2027, 9100001, "other")],
    )
    assert await SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset()


@pytest.mark.asyncio
async def test_a_failed_holder_read_raises_and_never_shows_the_holders() -> None:
    pb, lineages = _lineage_pb([])
    lineages.get_full_list.side_effect = RuntimeError("collection missing")
    with pytest.raises(RuntimeError, match="collection missing"):
        await SeasonFactsRepository(pb).fetch_holder_cm_ids(YEAR)


@pytest.mark.asyncio
async def test_the_cancelled_read_asks_for_the_years_cancelled_lodging_board_rows() -> None:
    pb = MagicMock()
    status = MagicMock()
    status.get_full_list.return_value = [SimpleNamespace(session_cm_id=9100003, year=YEAR, status="cancelled")]
    pb.collection.side_effect = lambda name: {"lodging_session_status": status}[name]
    assert await SeasonFactsRepository(pb).fetch_cancelled_cm_ids(YEAR) == frozenset({9100003})
    flt = status.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert flt == 'year = 2027 && status = "cancelled"'


@pytest.mark.asyncio
async def test_a_failed_cancelled_read_fails_the_whole_read() -> None:
    """Never a silent "nothing cancelled": that would offer a cancelled weekend's fee boxes for editing."""
    repo = _repo(SessionRef(cm_id=1001, session_type="family"))

    async def boom(year: int) -> frozenset[int]:
        raise RuntimeError("collection missing")

    repo.fetch_cancelled_cm_ids = boom  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="collection missing"):
        await _service(repo).read(YEAR)


@pytest.mark.asyncio
async def test_a_failed_holder_read_fails_the_whole_read() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="other"))

    async def boom(year: int) -> frozenset[int]:
        raise RuntimeError("collection missing")

    repo.fetch_holder_cm_ids = boom  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="collection missing"):
        await _service(repo).read(YEAR)


@pytest.mark.asyncio
async def test_a_write_answers_with_the_same_flag() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="adult"))
    out = await _service(repo, not_running=frozenset({1001})).set_prices(YEAR, [_sp(1001, "900")])
    assert _not_running(out) == {1001: True}


@pytest.mark.asyncio
async def test_a_family_session_refuses_a_single_price() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="family"))
    invalidate = MagicMock()
    with pytest.raises(
        PriceValidationError, match=r"Family Camp takes a fee and an infant fee, not a single fee.*1001"
    ):
        await _service(repo, invalidate).set_prices(YEAR, [_sp(1001, "900", "900", "300")])
    assert repo.price_writes == []
    invalidate.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("session_type", ["main", "ag", "quest", "teen", "adult", "family_adult", "bmitzvah"])
async def test_any_other_session_refuses_family_rates(session_type: str) -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type=session_type))
    with pytest.raises(PriceValidationError, match=r"Only Family Camp takes an infant fee.*1001"):
        await _service(repo).set_prices(YEAR, [_sp(1001, None, "900", "300")])
    assert repo.price_writes == []


@pytest.mark.asyncio
async def test_a_family_row_takes_rates_and_every_other_row_a_price_and_blank_rows_pass() -> None:
    repo = _repo(
        SessionRef(cm_id=1001, session_type="family"),
        SessionRef(cm_id=1002, session_type="family_adult"),
        SessionRef(cm_id=1003, session_type="family"),
        SessionRef(cm_id=1004, session_type="main"),
    )
    rows = [_sp(1001, None, "900", "300"), _sp(1002, "4200"), _sp(1003), _sp(1004)]
    await _service(repo).set_prices(YEAR, rows)
    assert repo.price_writes == [(YEAR, rows)]


@pytest.mark.asyncio
async def test_one_row_of_the_wrong_shape_stops_the_whole_write() -> None:
    repo = _repo(SessionRef(cm_id=1001, session_type="main"), SessionRef(cm_id=1002, session_type="family"))
    with pytest.raises(PriceValidationError):
        await _service(repo).set_prices(YEAR, [_sp(1001, "4500"), _sp(1002, "900")])
    assert repo.price_writes == []


@pytest.mark.asyncio
async def test_fetch_session_refs_reads_type_parent_and_retirement_by_cm_id() -> None:
    sessions = [
        SimpleNamespace(id="s1", cm_id=1002, session_type="ag", parent_id=1001, retired_at="", name="Free Play"),
        SimpleNamespace(
            id="s0", cm_id=1001, session_type="main", parent_id=0, retired_at="2027-01-01 00:00:00.000Z", name="One"
        ),
    ]
    pb, _ = _pb_with([], sessions)
    assert await SeasonFactsRepository(pb).fetch_session_refs(YEAR) == [
        SessionRef(cm_id=1001, session_type="main", name="One", parent_id=None, retired_at="2027-01-01 00:00:00.000Z"),
        SessionRef(cm_id=1002, session_type="ag", name="Free Play", parent_id=1001, retired_at=None),
    ]


@pytest.mark.asyncio
async def test_fetch_session_types_leaves_out_teen_sessions_outside_the_summer_window() -> None:
    """The carry spreads a teen program's budget fee over these. The budget's teen program is the summer one (the
    forecast and Manage › Registration gate it on the main-camp window), so a fall CIT or a year-round Teen Intern
    session is not part of it and gets no summer fee."""

    def session(cm_id: int, session_type: str, start: str, end: str) -> SimpleNamespace:
        return SimpleNamespace(id=f"s{cm_id}", cm_id=cm_id, session_type=session_type, start_date=start, end_date=end)

    sessions = [
        session(1001, "main", "2027-06-20", "2027-07-10"),
        session(1002, "main", "2027-07-12", "2027-08-08"),
        session(1003, "scit", "2027-06-20", "2027-08-08"),  # summer CIT: in the program
        session(1004, "tli", "2027-07-12", "2027-08-01"),  # summer TLI: in the program
        session(1005, "scit", "2027-10-08", "2027-10-11"),  # fall Family Camp CIT: outside the window
        session(1006, "tli", "2027-01-05", "2027-12-20"),  # year-round Teen Interns: overlaps, so it stays a TLI row
        session(1007, "family", "2027-10-08", "2027-10-11"),  # not a teen type: never gated
    ]
    pb, _ = _pb_with([], sessions)
    assert await SeasonFactsRepository(pb).fetch_session_types(YEAR) == {
        1001: "main",
        1002: "main",
        1003: "scit",
        1004: "tli",
        1006: "tli",
        1007: "family",
    }


@pytest.mark.asyncio
async def test_the_not_running_read_takes_the_approved_cost_sections_list_raw() -> None:
    from api.services.season_facts_service import approved_not_running

    cost_doc = fictional_rules().model_copy(update={"year": YEAR})
    cost_doc = cost_doc.model_copy(
        update={"cost": cost_doc.cost.model_copy(update={"not_running_session_cm_ids": [1002]})}
    )
    rules_service = MagicMock()
    rules_service.latest_approved = AsyncMock(return_value=SimpleNamespace(document=cost_doc))
    assert await approved_not_running(rules_service, YEAR) == frozenset({1002})
    rules_service.latest_approved.assert_awaited_once_with(YEAR, ["cost"])

    rules_service.latest_approved = AsyncMock(return_value=None)
    assert await approved_not_running(rules_service, YEAR) == frozenset()


# --- An AG session's fee is its parent's (owner, 2026-12-18): read inherited, never written ---


def _ag_repo(ag_price: str | None = "999", parent_price: str | None = "4200", parent_id: int | None = 1001) -> FakeRepo:
    repo = FakeRepo(prices=[_sp(1001, parent_price), _sp(1101, ag_price)])
    repo.refs = [
        SessionRef(cm_id=1001, session_type="main"),
        SessionRef(cm_id=1101, session_type="ag", parent_id=parent_id),
    ]
    return repo


@pytest.mark.asyncio
async def test_the_read_shows_an_ag_sessions_parent_fee_and_names_the_parent() -> None:
    out = await _service(_ag_repo()).read(YEAR)
    by_id = {p.cm_id: p for p in out.prices}
    assert by_id[1101].price == 4200.0  # its own stored 999 is ignored
    assert by_id[1101].inherits_from == 1001
    assert by_id[1001].price == 4200.0
    assert by_id[1001].inherits_from is None


@pytest.mark.asyncio
async def test_an_ag_session_whose_parent_has_no_fee_reads_blank() -> None:
    out = await _service(_ag_repo(parent_price=None)).read(YEAR)
    ag = next(p for p in out.prices if p.cm_id == 1101)
    assert (ag.price, ag.inherits_from) == (None, 1001)


@pytest.mark.asyncio
async def test_an_ag_session_with_no_parent_reads_blank_and_names_none() -> None:
    out = await _service(_ag_repo(parent_id=None)).read(YEAR)
    ag = next(p for p in out.prices if p.cm_id == 1101)
    assert (ag.price, ag.inherits_from) == (None, None)


@pytest.mark.asyncio
async def test_a_fee_on_an_ag_session_is_refused_and_nothing_is_written() -> None:
    repo = _ag_repo(ag_price=None)
    invalidate = MagicMock()
    with pytest.raises(PriceValidationError, match=r"1101.*fee comes from its parent session"):
        await _service(repo, invalidate).set_prices(YEAR, [_sp(1001, "4500"), _sp(1101, "4500")])
    assert repo.price_writes == []
    invalidate.assert_not_called()


@pytest.mark.asyncio
async def test_a_blank_ag_row_still_passes() -> None:
    repo = _ag_repo(ag_price=None)
    await _service(repo).set_prices(YEAR, [_sp(1101)])
    assert repo.price_writes == [(YEAR, [_sp(1101)])]


@pytest.mark.asyncio
async def test_the_facts_pricing_reads_give_an_ag_session_its_parents_fee() -> None:
    """The facts every aid pricing read hydrates with (`with_season_facts`): the AG row carries its parent's fees,
    its own stored price ignored; an AG with no parent carries none."""
    sessions = [
        SimpleNamespace(
            id="s0",
            cm_id=1001,
            price=4200,
            family_rate_standard=0,
            family_rate_infant=0,
            session_type="main",
            parent_id=0,
        ),
        SimpleNamespace(
            id="s1",
            cm_id=1101,
            price=999,
            family_rate_standard=0,
            family_rate_infant=0,
            session_type="ag",
            parent_id=1001,
        ),
        SimpleNamespace(
            id="s2", cm_id=1102, price=999, family_rate_standard=0, family_rate_infant=0, session_type="ag", parent_id=0
        ),
    ]
    pb, _ = _pb_with([], sessions)
    facts = await SeasonFactsRepository(pb).fetch(YEAR)
    assert facts.prices[1101] == SessionPrice(
        cm_id=1101, price=D("4200"), family_rate_standard=None, family_rate_infant=None
    )
    assert facts.prices[1102] == SessionPrice(
        cm_id=1102, price=None, family_rate_standard=None, family_rate_infant=None
    )
    assert facts.prices[1001].price == D("4200")
    # The raw read (the lock check, the carry) still sees what is stored.
    assert {p.cm_id: p.price for p in await SeasonFactsRepository(pb).fetch_prices(YEAR)}[1101] == D("999")


# --- An Adult Reg's fee is its Family Camp weekend's (owner, 2026-12-23): read inherited, never written ---


def _adult_reg_repo(
    own: str | None = "300", weekend: str | None = "320", parent_id: int | None = 4001, retired_at: str | None = None
) -> FakeRepo:
    repo = FakeRepo(prices=[_sp(4001, None, weekend, "50" if weekend else None), _sp(4101, own)])
    repo.refs = [
        SessionRef(cm_id=4001, session_type="family", retired_at=retired_at),
        SessionRef(cm_id=4101, session_type="family_adult", parent_id=parent_id),
    ]
    return repo


async def _adult_reg_read(repo: FakeRepo) -> tuple[float | None, float | None, float | None, int | None]:
    out = await _service(repo).read(YEAR)
    row = next(p for p in out.prices if p.cm_id == 4101)
    return (row.price, row.family_rate_standard, row.family_rate_infant, row.inherits_from)


@pytest.mark.asyncio
async def test_the_read_shows_an_adult_regs_weekend_fee_and_names_the_weekend() -> None:
    """One price, never the weekend's two rates: an Adult Reg guest is an adult."""
    assert await _adult_reg_read(_adult_reg_repo()) == (320.0, None, None, 4001)
    assert await _adult_reg_read(_adult_reg_repo(own=None)) == (320.0, None, None, 4001)


@pytest.mark.asyncio
async def test_an_adult_reg_whose_weekend_has_no_fee_reads_blank() -> None:
    assert await _adult_reg_read(_adult_reg_repo(weekend=None)) == (None, None, None, 4001)


@pytest.mark.asyncio
async def test_an_adult_reg_with_no_weekend_keeps_its_own_fee() -> None:
    """No parent, a retired weekend, or a holder: none is a weekend the screen lists, so it keeps its own box."""
    held = _adult_reg_repo()
    held.holders = frozenset({4001})
    for repo in (_adult_reg_repo(parent_id=None), _adult_reg_repo(retired_at="2027-01-05 00:00:00.000Z"), held):
        assert await _adult_reg_read(repo) == (300.0, None, None, None)


@pytest.mark.asyncio
async def test_a_fee_on_a_paired_adult_reg_is_refused_and_nothing_is_written() -> None:
    repo = _adult_reg_repo(own=None)
    invalidate = MagicMock()
    with pytest.raises(PriceValidationError, match=r"4101.*fee is its Family Camp weekend's"):
        await _service(repo, invalidate).set_prices(YEAR, [_sp(4001, None, "350", "60"), _sp(4101, "350")])
    assert repo.price_writes == []
    invalidate.assert_not_called()


@pytest.mark.asyncio
async def test_an_adult_reg_with_no_weekend_still_takes_a_fee() -> None:
    held = _adult_reg_repo()
    held.holders = frozenset({4001})
    for repo in (_adult_reg_repo(parent_id=None), held):
        await _service(repo).set_prices(YEAR, [_sp(4101, "350")])
        assert repo.price_writes == [(YEAR, [_sp(4101, "350")])]


def _stored_session(cm_id: int, session_type: str, parent_id: int = 0, **prices: float) -> SimpleNamespace:
    blank: dict[str, float] = {"price": 0, "family_rate_standard": 0, "family_rate_infant": 0}
    return SimpleNamespace(
        id=f"s{cm_id}", cm_id=cm_id, session_type=session_type, parent_id=parent_id, year=YEAR, **(blank | prices)
    )


def _pb_with_lineages(sessions: list[Any], lineages: list[Any]) -> MagicMock:
    pb, config = _pb_with([], sessions)
    camp_sessions = pb.collection("camp_sessions")
    lineage_rows = MagicMock()
    lineage_rows.get_full_list.return_value = lineages
    pb.collection.side_effect = lambda name: {
        "config": config,
        "camp_sessions": camp_sessions,
        "session_lineages": lineage_rows,
    }[name]
    return pb


@pytest.mark.asyncio
async def test_the_facts_pricing_reads_give_an_adult_reg_its_weekends_fee() -> None:
    sessions = [
        _stored_session(4001, "family", family_rate_standard=320, family_rate_infant=50),
        _stored_session(4002, "family", family_rate_standard=340, family_rate_infant=50),  # a holder this year
        _stored_session(4101, "family_adult", 4001, price=300),
        _stored_session(4102, "family_adult", 4002, price=300),
        _stored_session(4103, "family_adult", price=300),
    ]
    pb = _pb_with_lineages(sessions, [_lineage(4002, "placeholder")])
    facts = await SeasonFactsRepository(pb).fetch(YEAR)
    assert facts.prices[4101] == _sp(4101, "320")
    assert facts.prices[4102] == _sp(4102, "300")
    assert facts.prices[4103] == _sp(4103, "300")
    assert facts.prices[4001] == _sp(4001, None, "320", "50")
    # The stored price is ignored, not removed: the raw read still sees it.
    assert {p.cm_id: p.price for p in await SeasonFactsRepository(pb).fetch_prices(YEAR)}[4101] == D("300")


@pytest.mark.asyncio
async def test_the_sessions_whose_fee_is_anothers_are_the_ag_ones_and_the_paired_adult_regs() -> None:
    """What the carry-over leaves alone: it writes as the superuser, past the endpoint that refuses them."""
    sessions = [
        _stored_session(1001, "main"),
        _stored_session(1101, "ag", 1001),
        _stored_session(1102, "ag"),
        _stored_session(4001, "family"),
        _stored_session(4101, "family_adult", 4001),
        _stored_session(4103, "family_adult"),
    ]
    pb = _pb_with_lineages(sessions, [])
    assert await SeasonFactsRepository(pb).fetch_inheriting_cm_ids(YEAR) == frozenset({1101, 1102, 4101})
