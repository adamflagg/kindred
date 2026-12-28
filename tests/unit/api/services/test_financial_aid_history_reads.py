"""Season › History's Round column reads (owner 2026-10-10, option B): only an opened operation with grant placements
pays for them. Fictional only."""

from __future__ import annotations

from collections.abc import Collection
from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services import financial_aid_history_reads as history_module
from api.services.financial_aid_history_reads import SeasonHistoryReads, fetch_decision_events
from api.services.financial_aid_rules_service import PRICING_SECTIONS
from bunking.financial_aid.decisions import fold_rounds
from bunking.financial_aid.decisions.rounds import decided_at
from tests.unit.api.services.decisions_fakes import approved
from tests.unit.api.services.season_facts_fakes import FakeFacts
from tests.unit.bunking.financial_aid.fixtures import fictional_rules


@pytest.mark.asyncio
async def test_the_round_reads_take_the_posted_ticks_of_some_requests_a_chunk_at_a_time() -> None:
    """Season › History's Round column (owner 2026-10-10): only an opened operation's placement shares' requests, only
    their Posted and undo ticks, no snapshot JSON, chunked under PocketBase's filter limit (a first log run places
    every grant of the season at once)."""
    pb = MagicMock()
    tick = SimpleNamespace(
        id="dec000000000001", request="reqemma00000001", round=1, event="post", created="2027-03-09 17:00:00.000Z",
        amount=1000, effective_on="2027-03-09",
    )  # fmt: skip
    pb.collection.return_value.get_full_list.return_value = [tick]
    ids = [f"req{i:012d}" for i in range(300)]
    found = await fetch_decision_events(pb, 2027, ids)
    pb.collection.assert_called_with("aid_decisions")
    queries = [c.kwargs["query_params"] for c in pb.collection.return_value.get_full_list.call_args_list]
    assert 1 < len(queries) < len(ids)
    assert all(len(q["filter"]) <= 3500 for q in queries)
    assert all(q["filter"].startswith('year = 2027 && (event = "post" || event = "unpost") && (') for q in queries)
    assert sum(q["filter"].count("request =") for q in queries) == 300
    assert "snapshot" not in queries[0]["fields"].split(",")
    assert {(e.request_id, e.round, e.kind) for e in found} == {("reqemma00000001", 1, "post")}  # merged by id
    pb.reset_mock()
    assert await fetch_decision_events(pb, 2027, []) == []
    pb.collection.assert_not_called()
    with pytest.raises(ValueError, match="record id"):
        await fetch_decision_events(pb, 2027, ['x" || year > 0 || "'])


@pytest.mark.asyncio
async def test_the_round_reads_know_the_day_a_late_tick_was_priced_on() -> None:
    """Bug 86: a tick that locked an earlier day's price says so in its snapshot, and the Round column must place a
    grant against that day. Only that one key of the snapshot is read."""
    priced_as_of = "2027-03-09T07:59:59.999999+00:00"
    pb = MagicMock()

    def answered(**kwargs: Any) -> list[SimpleNamespace]:  # PocketBase returns the named keys of a JSON field only
        named = kwargs["query_params"]["fields"].split(",")
        snapshot = {"priced_as_of": priced_as_of} if "snapshot.priced_as_of" in named else None
        return [
            SimpleNamespace(
                id="dec000000000001", request="reqemma00000001", round=1, event="post",
                created="2027-03-09 17:00:00.000Z", amount=1500, effective_on="2027-03-09", snapshot=snapshot,
            )
        ]  # fmt: skip

    pb.collection.return_value.get_full_list.side_effect = answered
    events = await fetch_decision_events(pb, 2027, ["reqemma00000001"])
    state = fold_rounds(events)["reqemma00000001"][1]
    assert decided_at(state) == datetime.fromisoformat(priced_as_of)
    assert state.locked_at == datetime(2027, 3, 9, 17, 0, tzinfo=UTC)


@pytest.mark.asyncio
async def test_the_round_reads_take_the_rules_that_priced_the_season_at_each_placement() -> None:
    """The rules service's own as-of replay (approved_as_of_each, one read of the versions and the log) for the pricing
    sections; an instant whose rules history can't be replayed has no rules, never an older version's."""

    early, late = datetime(2027, 3, 1, tzinfo=UTC), datetime(2027, 3, 2, tzinfo=UTC)
    rules = fictional_rules()
    calls: list[tuple[int, tuple[str, ...], frozenset[datetime]]] = []

    class _Rules:
        async def approved_as_of_each(
            self, year: int, sections: Collection[str], ats: Collection[datetime]
        ) -> tuple[dict[datetime, Any], frozenset[datetime]]:
            calls.append((year, tuple(sections), frozenset(ats)))
            return {early: SimpleNamespace(document=rules)}, frozenset({late})

    reads = SeasonHistoryReads(MagicMock(), rules=_Rules())
    assert await reads.fetch_pricing_rules_at(2027, [early, late]) == {early: rules, late: None}
    assert calls == [(2027, tuple(PRICING_SECTIONS), frozenset({early, late}))]
    assert await reads.fetch_pricing_rules_at(2027, []) == {}
    assert len(calls) == 1  # nothing to replay, nothing read


@pytest.mark.asyncio
async def test_history_reads_reads_the_deadline_from_the_season_facts(monkeypatch: pytest.MonkeyPatch) -> None:
    """#3236: Season › History's default rules (the rules service's as-of replay) carry the season's facts, as the
    pricing they replay did; the fixture document stores 2031-02-01."""
    at = datetime(2031, 3, 1, tzinfo=UTC)
    facts = FakeFacts({2031: date(2031, 2, 20)})

    class _Replay:
        def __init__(self, store: Any) -> None:
            pass

        async def approved_as_of_each(
            self, year: int, sections: Collection[str], ats: Collection[datetime]
        ) -> tuple[dict[datetime, Any], frozenset[datetime]]:
            return dict.fromkeys(ats, approved(fictional_rules())), frozenset()

    monkeypatch.setattr(history_module, "FinancialAidRulesService", _Replay)
    monkeypatch.setattr(history_module, "SeasonFactsRepository", lambda pb: facts)
    found = await SeasonHistoryReads(MagicMock()).fetch_pricing_rules_at(2031, [at])
    assert found[at] is not None
    assert found[at].milestones.application_deadline == date(2031, 2, 20)  # type: ignore[union-attr]
