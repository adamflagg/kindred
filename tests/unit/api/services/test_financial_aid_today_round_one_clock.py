"""Today's Needs an offer clock for Round 1, through the service (owner ruling 2026-12-23, "deadline and receive, the
later of"). A Round 1 ask has no event of its own: it is the request, received the day the change log first recorded
it. Its 10 days start on the later of that day and the season's aid deadline. And the queue-walk order each walkable
line sends: every household, oldest first, in Next up's own order. Fictional only."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

from api.constants.collections import AID_REQUESTS
from api.schemas.financial_aid_grants import GrantsResponse
from api.schemas.financial_aid_surfaces import TodayLineOut, TodayResponse
from api.services import financial_aid_today
from api.services.financial_aid_today import NEXT_UP_CAP, TodayService
from bunking.financial_aid.change_replay import LogRow
from bunking.financial_aid.decisions.rounds import DecisionEvent
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, FakeRules, approved, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.test_financial_aid_today import _Drafts, _Grants, _Ledger, _line
from tests.unit.bunking.financial_aid.fixtures import with_lever

pytestmark = pytest.mark.asyncio

PILAR, TARIQ, QUIANA = "reqpilar0000001", "reqtariq0000001", "reqquiana000001"
DEADLINE = "2027-02-05"


def _at(day: str) -> datetime:
    """10am camp time on a winter `day`."""
    return datetime.fromisoformat(f"{day}T18:00:00+00:00")


def _seed(store: FakeDecisionsStore, request_id: str, household: int, received: datetime | None, **over: Any) -> None:
    seed_request(store, request_id, household=household, person=household * 10 + 1, **over)
    if received is not None:
        _received(store, request_id, received)


def _received(store: FakeDecisionsStore, request_id: str, at: datetime) -> None:
    store.change_log.append(
        LogRow(
            id=f"log{len(store.change_log):012d}",
            entity=AID_REQUESTS,
            entity_id=request_id,
            before=None,
            after={"ask": 4000},
            created=at,
        )
    )


async def _today(
    store: FakeDecisionsStore, on: str, *, deadline: str | None = DEADLINE, finance: bool = False
) -> TodayResponse:
    rules = approved(with_lever(intake_rules(), "milestones.application_deadline", deadline))
    service = TodayService(
        store=store,
        pricing=FakeRules(rules),
        rules=_Drafts(None),
        grants=_Grants(GrantsResponse(year=YEAR, grants=[], needs_camper=[], unmapped=[], waiting=[], expected=[])),
        ledger=_Ledger(),
        clock=lambda: _at(on),
    )
    return await service.read(YEAR, casework=True, finance=finance)


async def _needs_offer(store: FakeDecisionsStore, on: str, *, deadline: str | None = DEADLINE) -> TodayLineOut:
    line: TodayLineOut = _line((await _today(store, on, deadline=deadline)).casework, "needs_offer")
    return line


@pytest.mark.parametrize(
    ("on", "days", "overdue"),
    [
        ("2027-01-20", None, False),  # before the deadline nothing has started to wait
        ("2027-02-05", 0, False),
        ("2027-02-15", 10, False),
        ("2027-02-16", 11, True),
    ],
)
async def test_a_round_one_request_received_before_the_deadline_waits_from_the_deadline(
    on: str, days: int | None, overdue: bool
) -> None:
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2026-11-09"))
    line = await _needs_offer(store, on)
    assert (line.oldest_days, line.overdue, [n.days for n in line.next_up]) == (days, overdue, [days])


async def test_a_round_one_request_received_after_the_deadline_waits_from_the_day_it_came_in() -> None:
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2027-02-20"))
    assert (await _needs_offer(store, "2027-03-02")).oldest_days == 10
    line = await _needs_offer(store, "2027-03-03")
    assert (line.oldest_days, line.overdue) == (11, True)


async def test_with_no_deadline_set_the_clock_starts_the_day_the_request_came_in() -> None:
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2026-11-09"))
    line = await _needs_offer(store, "2026-11-20", deadline=None)
    assert (line.oldest_days, line.overdue) == (11, True)


async def test_the_day_a_request_came_in_is_the_camps_day() -> None:
    """05:00 UTC on Nov 10 is still Nov 9 at camp."""
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, datetime(2026, 11, 10, 5, 0, tzinfo=UTC))
    assert (await _needs_offer(store, "2026-11-19", deadline=None)).oldest_days == 10


async def test_a_request_with_no_recorded_day_is_undated_and_last() -> None:
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, None)
    _seed(store, TARIQ, 1000002, _at("2027-02-20"))
    line = await _needs_offer(store, "2027-03-09")
    assert [(n.household_cm_id, n.days) for n in line.next_up] == [(1000002, 17), (1000001, None)]


async def test_a_season_loaded_from_history_never_dates_round_one(monkeypatch: pytest.MonkeyPatch) -> None:
    """Before FIRST_RECEIVED_SEASON every request was recorded on the day its season was loaded, not when it came in."""
    monkeypatch.setattr(financial_aid_today, "FIRST_RECEIVED_SEASON", YEAR + 1)
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2026-11-09"))
    line = await _needs_offer(store, "2027-03-09")
    assert (line.oldest_days, line.overdue) == (None, False)


async def test_an_edited_answer_keeps_the_day_the_family_first_asked() -> None:
    """Intake withdraws the old request and creates a new one for an edited answer (received.edit_predecessors)."""
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2026-11-09"), status="withdrawn")
    _seed(store, "reqpilar0000002", 1000001, _at("2027-02-20"))
    assert (await _needs_offer(store, "2027-03-09")).oldest_days == 32  # from Feb 5, not Feb 20


async def test_next_up_before_the_deadline_names_the_first_to_come_in_first() -> None:
    """Every clock starts on the deadline, so the day each request came in decides; household ids run the other way."""
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2026-12-15"))
    _seed(store, TARIQ, 1000002, _at("2026-11-23"))
    _seed(store, QUIANA, 1000003, _at("2026-11-09"))
    for on in ("2027-01-20", "2027-02-10"):
        line = await _needs_offer(store, on)
        assert [n.household_cm_id for n in line.next_up] == [1000003, 1000002, 1000001]


async def test_a_round_two_ask_keeps_its_own_day_whatever_the_deadline() -> None:
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2026-11-09"))
    store.events += [
        DecisionEvent(
            id="d1",
            request_id=PILAR,
            round=1,
            kind="post",
            amount=Decimal(1500),
            created=_at("2027-01-10"),
            effective_on=date(2027, 1, 10),
        ),
        DecisionEvent(
            id="d2",
            request_id=PILAR,
            round=2,
            kind="ask",
            amount=Decimal(3000),
            created=_at("2027-01-12"),
            effective_on=date(2027, 1, 12),
        ),
    ]
    line = await _needs_offer(store, "2027-01-20")
    assert [(n.round, n.days) for n in line.next_up] == [(2, 8)]


async def test_the_walk_order_is_every_household_once_in_next_ups_order() -> None:
    """Start Queue Walk steps through it, so it is never capped as Next up is."""
    store = FakeDecisionsStore()
    count = NEXT_UP_CAP + 3
    for i in range(count):
        _seed(store, f"req{i:012d}", 1000001 + i, _at(f"2026-11-{28 - i:02d}"))
    seed_request(store, "reqsecond000001", household=1000001, person=9990001)
    _received(store, "reqsecond000001", _at("2026-11-01"))  # Pilar's household asked first, for another child
    line = await _needs_offer(store, "2027-02-20")
    assert line.walk_order == [1000001, *(1000001 + i for i in reversed(range(1, count)))]
    assert [n.household_cm_id for n in line.next_up] == line.walk_order[:NEXT_UP_CAP]


async def test_every_walkable_line_sends_its_walk_order_and_no_other_line_does() -> None:
    store = FakeDecisionsStore()
    _seed(store, PILAR, 1000001, _at("2027-02-01"))
    _seed(store, TARIQ, 1000002, _at("2027-02-01"))
    _seed(store, QUIANA, 1000003, _at("2027-02-01"))
    _seed(store, "reqjasper000001", 1000004, _at("2027-02-01"), income=500.0)  # placeholder income: on hold
    for request_id, day in ((PILAR, 20), (TARIQ, 12)):  # Tariq's offer went out first
        on = date(2027, 2, day)
        store.events.append(
            DecisionEvent(
                id=f"d{day}",
                request_id=request_id,
                round=1,
                kind="post",
                amount=Decimal(1500),
                created=_at(on.isoformat()),
                effective_on=on,
            )
        )
    out = await _today(store, "2027-03-01", finance=True)
    lines = [*(out.casework or []), *(out.finance or [])]
    assert {line.key: line.walk_order for line in lines if line.walk_order} == {
        "needs_offer": [1000003],
        "waiting_on_family": [1000002, 1000001],
    }
    assert _line(out.casework, "holds").items == 1


async def test_pending_approval_walks_the_longest_waiting_award_first() -> None:
    store = FakeDecisionsStore()
    for request_id, household, day in ((PILAR, 1000001, 20), (TARIQ, 1000002, 12)):
        _seed(store, request_id, household, _at("2027-02-01"))
        store.events.append(
            DecisionEvent(
                id=f"d{day}",
                request_id=request_id,
                round=3,
                kind="award",
                amount=Decimal(300),
                created=_at(f"2027-02-{day}"),
                needs_approval=True,
            )
        )
    out = await _today(store, "2027-03-01", finance=True)
    assert _line(out.finance, "pending_approval").walk_order == [1000002, 1000001]
