"""Today reads who pays (who-pays spec §7) and moves no count doing it (PR 2's bar: only spec §8 moves).

Over the shared season fixture (aid_season_fixture), through the real repositories, the real grants register and the
real ledger reads: a description nobody has decided who pays is counted once, as unclassified, as it always was.
Grants › Needs attention now lists it too (its "unmapped" group holds undecided lines), so without care it would also
be a "no grantor" item, a second count of the same description. Fictional throughout (tests/CLAUDE.md)."""

from __future__ import annotations

import copy
from datetime import UTC, datetime
from typing import Any

import pytest

import tests.unit.api.services.aid_season_fixture as fixture
from api.dependencies import aid_inputs_cache
from api.schemas.financial_aid_surfaces import TodayLineOut, TodayResponse
from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.financial_aid_grants_repository import GrantsRepository
from api.services.financial_aid_grants_service import GrantsService
from api.services.financial_aid_ledger_service import FinancialAidLedgerService
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.financial_aid_rules_service import RulesNotFoundError, RulesVersion
from api.services.financial_aid_today import TodayService
from tests.unit.api.services.aid_season_fixture import SEASON_YEAR, SeasonPb, committing, season_pb
from tests.unit.api.services.decisions_fakes import FakeRules, approved

NOW = datetime(2027, 5, 1, 17, 0, tzinfo=UTC)
UNDECIDED_TXN = 8000077
WHO_PAYS = ("aid_sources", "aid_grantors", "aid_fund_terms")


class _NoDrafts:
    async def load(self, year: int, version: int | None = None) -> RulesVersion:
        raise RulesNotFoundError(f"No aid rules for {year}")


@pytest.fixture
def today_pb(monkeypatch: pytest.MonkeyPatch) -> SeasonPb:
    """The season fixture, widened only as far as Today's reads beyond a season build go: the ledger's live-lines
    filter (is_reversed), To place's dispositions, and the funder directory's upkeep columns."""
    monkeypatch.setitem(
        fixture.AID_FILTER_FIELDS, "aid_postings", fixture.AID_FILTER_FIELDS["aid_postings"] | {"is_reversed"}
    )
    monkeypatch.setitem(fixture.AID_FILTER_FIELDS, "aid_flag_dispositions", frozenset({"year"}))
    aid_inputs_cache.invalidate_all()
    pb = season_pb()
    pb.tables["aid_flag_dispositions"] = []
    for grantor in pb.tables["aid_grantors"]:
        for column, empty in (("full_coverage", False), ("covers_canteen", "unknown"), ("eligibility", "")):
            setattr(grantor, column, empty)
        grantor.contacts = ""
        grantor.notes = ""
        grantor.note = ""
    return pb


def _add_undecided(pb: SeasonPb) -> None:
    """A live line this season whose description nobody has decided who pays (payer '')."""
    line = copy.copy(pb.tables["aid_postings"][0])
    for column, value in {
        "id": f"po{UNDECIDED_TXN:013d}",
        "transaction_cm_id": UNDECIDED_TXN,
        "effective_source_key": "new aid line",
        "source_key": "new aid line",
        "funder_type": "unknown",
        "source_family": "unclassified",
        "amount": -120.0,
    }.items():
        setattr(line, column, value)
    pb.tables["aid_postings"].append(line)
    pb.tables["aid_sources"].append(
        fixture._rec(
            id="so0000000000077",
            description_key="new aid line",
            description="New aid line",
            payer="",
            decided_at="",
            grantor_key="",
            source_family="unclassified",
            funder_type="unknown",
            implied_program_families=[],
        )
    )


def _counting(pb: SeasonPb) -> dict[str, int]:
    """Counts every read of each collection (a page read is one call here)."""
    calls: dict[str, int] = {}
    real = pb.collection

    def collection(name: str) -> Any:
        calls[name] = calls.get(name, 0) + 1
        return real(name)

    pb.collection = collection  # type: ignore[method-assign]
    return calls


async def _today(pb: SeasonPb) -> TodayResponse:
    store = FinancialAidDecisionsRepository(pb)
    store.commit = committing(pb)  # type: ignore[method-assign, assignment]
    service = TodayService(
        store=store,
        pricing=FakeRules(approved()),
        rules=_NoDrafts(),
        grants=GrantsService(GrantsRepository(pb)),
        ledger=FinancialAidLedgerService(FinancialAidRepository(pb)),
        to_place=store,
        clock=lambda: NOW,
    )
    out = await service.read(SEASON_YEAR, casework=True, finance=True, development=True, view=True)
    assert pb.refused == [], pb.refused
    return out


def _line(lines: list[TodayLineOut] | None, key: str) -> TodayLineOut:
    assert lines is not None
    return next(line for line in lines if line.key == key)


@pytest.mark.asyncio
async def test_today_counts_an_undecided_description_once_on_the_season_fixture(today_pb: SeasonPb) -> None:
    _add_undecided(today_pb)
    out = await _today(today_pb)
    sources = _line(out.finance, "sources")
    assert (sources.items, [(r.code, r.items) for r in sources.reasons]) == (1, [("unclassified", 1)])
    no_grantor = _line(out.development, "no_grantor")
    assert (no_grantor.items, no_grantor.names) == (0, [])


@pytest.mark.asyncio
async def test_an_undecided_description_moves_no_other_today_count(today_pb: SeasonPb) -> None:
    """The same season with and without the undecided line: every line but Finance's descriptions reads the same
    (it is in no camp or outside total, no grant, no To place line)."""
    without = await _today(today_pb)
    other = season_pb()
    other.tables["aid_flag_dispositions"] = []
    other.tables["aid_grantors"] = today_pb.tables["aid_grantors"]
    _add_undecided(other)
    aid_inputs_cache.invalidate_all()
    with_line = await _today(other)
    for section in ("casework", "development"):
        assert getattr(with_line, section) == getattr(without, section), section
    assert [line for line in with_line.finance or [] if line.key != "sources"] == [
        line for line in without.finance or [] if line.key != "sources"
    ]
    assert with_line.stages == without.stages


@pytest.mark.asyncio
async def test_today_reads_each_who_pays_table_once_beside_the_season_build(today_pb: SeasonPb) -> None:
    """Who-pays spec §5a: Today's own reads (the grants register, the two description reads, To place's line
    details) share one read of each who-pays table, beside the one the season build makes for itself."""
    calls = _counting(today_pb)
    await _today(today_pb)
    assert {name: calls.get(name, 0) for name in WHO_PAYS} == dict.fromkeys(WHO_PAYS, 2)
