"""Today reads who pays (who-pays spec §7) and moves no count doing it (PR 2's bar: only spec §8 moves).

Over the shared season fixture (aid_season_fixture), through the real repositories, the real grants register and the
real ledger reads: a description nobody has decided who pays is counted once, as unclassified, as it always was.
Grants › Needs attention now lists it too (its "unmapped" group holds undecided lines), so without care it would also
be a "no grantor" item, a second count of the same description. Fictional throughout (tests/CLAUDE.md)."""

from __future__ import annotations

import copy
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Final

import pytest

import tests.unit.api.services.aid_season_fixture as fixture
from api.dependencies import aid_inputs_cache
from api.schemas.financial_aid_surfaces import TodayLineOut, TodayResponse
from api.services.aid_season_cache import AidSeasonCache
from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.financial_aid_form_intake import FormIntakeLook
from api.services.financial_aid_form_intake_cache import CachedFormIntakeService
from api.services.financial_aid_grants_repository import GrantsRepository
from api.services.financial_aid_grants_service import GrantsService
from api.services.financial_aid_ledger_service import FinancialAidLedgerService
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.financial_aid_rules_service import RulesNotFoundError, RulesVersion
from api.services.financial_aid_today import TodayService
from bunking.financial_aid.payer import NOT_AID, OWN_AID_KEY
from tests.unit.api.services.aid_season_fixture import SEASON_YEAR, SeasonPb, committing, season_pb
from tests.unit.api.services.decisions_fakes import FakeRules, approved

NOW = datetime(2027, 5, 1, 17, 0, tzinfo=UTC)
UNDECIDED_TXN = 8000077
WHO_PAYS = ("aid_sources", "aid_grantors", "aid_fund_terms")


class _NoDrafts:
    async def load(self, year: int, version: int | None = None) -> RulesVersion:
        raise RulesNotFoundError(f"No aid rules for {year}")


# Form intake's reads beyond a season build (Today's form_intake line): empty here, so its line reads nothing waiting.
_FORM_INTAKE_TABLES: Final = (
    "aid_request_additions",
    "aid_rules",
    "aid_form_responses",
    "aid_google_forms",
    "aid_registration_ask_history",
    "attendee_status_history",
    "aid_intake_gap_reviews",
)


@pytest.fixture
def widened(monkeypatch: pytest.MonkeyPatch) -> None:
    """The season fixture's evaluator, widened only as far as Today's reads beyond a season build go: the ledger's
    live-lines filter (is_reversed), To place's dispositions, and Form intake's own tables."""
    monkeypatch.setitem(
        fixture.AID_FILTER_FIELDS, "aid_postings", fixture.AID_FILTER_FIELDS["aid_postings"] | {"is_reversed"}
    )
    monkeypatch.setitem(fixture.AID_FILTER_FIELDS, "aid_flag_dispositions", frozenset({"year"}))
    for name in _FORM_INTAKE_TABLES:
        monkeypatch.setitem(
            fixture.AID_FILTER_FIELDS, name, frozenset({"year", "discarded", "field_cm_id", "old_status"})
        )
    monkeypatch.setitem(fixture._AID_SORTS, "aid_rules", frozenset({"version"}))
    # Round 1's received days (owner 2026-12-23): the season's request log.
    monkeypatch.setitem(fixture.AID_FILTER_FIELDS, "aid_change_log", frozenset({"year", "entity"}))
    aid_inputs_cache.invalidate_all()


def _today_pb() -> SeasonPb:
    """A fresh season (season_pb), with the tables and columns Today's reads beyond a season build name: empty
    dispositions, change log and Form intake tables, the funder directory's upkeep columns, and the attendees' date
    columns."""
    pb = season_pb()
    for name in ("aid_flag_dispositions", "aid_change_log", *_FORM_INTAKE_TABLES):
        pb.tables[name] = []
    for grantor in pb.tables["aid_grantors"]:
        for column, empty in (("full_coverage", False), ("covers_canteen", "unknown"), ("eligibility", "")):
            setattr(grantor, column, empty)
        grantor.contacts = ""
        grantor.notes = ""
        grantor.note = ""
    for attendee in pb.tables["attendees"]:
        for column in ("effective_date", "enrollment_date", "status_date", "cancellation_date"):
            if not hasattr(attendee, column):
                setattr(attendee, column, "")
    return pb


@pytest.fixture
def today_pb(widened: None) -> SeasonPb:
    return _today_pb()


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


def _form_intake(pb: SeasonPb, cache: AidSeasonCache | None = None) -> CachedFormIntakeService:
    """Form intake as Today reads it in production: its reads served from a shared cache (form_intake_cache)."""
    return CachedFormIntakeService(
        FinancialAidDecisionsRepository(pb), cache=cache or AidSeasonCache(), clock=lambda: NOW
    )


async def _today(pb: SeasonPb, form_intake: Callable[[int], Awaitable[FormIntakeLook]] | None = None) -> TodayResponse:
    store = FinancialAidDecisionsRepository(pb)
    store.commit = committing(pb)  # type: ignore[method-assign, assignment]
    service = TodayService(
        store=store,
        pricing=FakeRules(approved()),
        rules=_NoDrafts(),
        grants=GrantsService(GrantsRepository(pb)),
        ledger=FinancialAidLedgerService(FinancialAidRepository(pb)),
        to_place=store,
        form_intake=form_intake or _form_intake(pb).needs_a_look,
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
    assert (sources.items, [(r.code, r.items) for r in sources.reasons]) == (1, [("needs_decision", 1)])
    decide = _line(out.development, "needs_decision")
    assert (decide.items, decide.names) == (1, ["New aid line"])


@pytest.mark.asyncio
async def test_an_undecided_description_moves_no_other_today_count(today_pb: SeasonPb) -> None:
    """The same season with and without the undecided line: every line but the descriptions that need a decision
    (Finance's sources, Development's needs_decision: who-pays spec §6) reads the same (it is in no camp or outside
    total, no grant, no To place line)."""
    without = await _today(today_pb)
    other = _today_pb()
    _add_undecided(other)
    aid_inputs_cache.invalidate_all()
    with_line = await _today(other)
    assert _line(with_line.casework, "form_intake") == _line(without.casework, "form_intake")
    assert with_line.casework == without.casework
    assert [line for line in with_line.development or [] if line.key != "needs_decision"] == [
        line for line in without.development or [] if line.key != "needs_decision"
    ]
    assert [line for line in with_line.finance or [] if line.key != "sources"] == [
        line for line in without.finance or [] if line.key != "sources"
    ]
    assert with_line.stages == without.stages


@pytest.mark.asyncio
async def test_today_reads_each_who_pays_table_once_beside_the_season_build(today_pb: SeasonPb) -> None:
    """Who-pays spec §5a: Today's own reads (the grants register, the two description reads, To place's line
    details) share one read of each who-pays table, beside the one the season build makes for itself and the one
    Form intake's cached build makes for its own (a cached build never reads its caller's scope)."""
    calls = _counting(today_pb)
    await _today(today_pb)
    assert {name: calls.get(name, 0) for name in WHO_PAYS} == dict.fromkeys(WHO_PAYS, 3)


@pytest.mark.asyncio
async def test_a_form_intake_build_today_starts_never_stores_rows_read_before_a_write(today_pb: SeasonPb) -> None:
    """Today's read opens a read scope (aid_build_reads) for its own reads. Form intake's shared cache builds its
    season in a task Today's call creates; that build must not read Today's memo. A write landing between Today's
    first reads and its Form intake call clears the cache, and the rebuild must store what the write left, not the
    rows Today read before it (the cache stores only what was read after the last clear)."""
    cache = AidSeasonCache()
    form_intake = _form_intake(today_pb, cache)

    async def after_a_write(year: int) -> FormIntakeLook:
        # A staff write lands after Today's own reads: the camp's aid line is decided never aid, and the commit clears
        # Form intake's year, as on_aid_commit does.
        camp = next(s for s in today_pb.tables["aid_sources"] if s.payer == OWN_AID_KEY)
        camp.payer = NOT_AID
        cache.invalidate_year(year)
        return await form_intake.needs_a_look(year)

    await _today(today_pb, after_a_write)
    calls = _counting(today_pb)
    season, _ = await form_intake._rows(SEASON_YEAR)  # what the cache stored for the Requests band and the page
    assert calls == {}, "the rows were not stored"
    assert season.lines == [], "the stored rows hold camp lines read before the write"
