"""Season fund terms (who-pays spec §5): a season reads its own row, else the latest earlier season's, and an edit
to one season never changes another.

`terms_for` is the read (bunking/financial_aid/payer.py). `FundTermsService.write` is the write: before it writes
season Y it "pins" every later season up to the current one that was inheriting the row Y reads, giving it its own
copy of the old values. Every row of one edit is one commit_aid_writes operation."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.services.financial_aid_fund_terms import FundTermsService, TermsChange, pb_stamp
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_ledger_service import FinancialAidValidationError
from bunking.financial_aid.change_log import AidWrite, AidWriteConflictError
from bunking.financial_aid.payer import BASE_TERMS_YEAR, FundTerms, terms_for
from bunking.pocketbase_batch import BatchRequest, BatchRequestFailedError
from tests.unit.api.services.aid_commit_spy import AidCommitSpy, spy_on_commits

FUND = "community_fund_a"
OTHER = "community_fund_b"
STAFF = "staff@example.com"
REASON = "Board vote, Jan 8"
OLD_STAMP = "2024-03-01 12:00:00.000Z"
NOW = datetime(2026, 12, 7, 18, 30, 5, tzinfo=UTC)
NOW_STAMP = "2026-12-07 18:30:05.000Z"


def _terms(year: int, *, fund: str = FUND, **over: Any) -> FundTerms:
    values: dict[str, Any] = {
        "fund_key": fund,
        "year": year,
        "side": "outside",
        "by_request": False,
        "program_families": frozenset({"summer"}),
        "incentive": False,
        "pays_last": False,
        "aid_form_question": "",
        "changed_at": OLD_STAMP,
    }
    values.update(over)
    return FundTerms(**values)


# --- the read ---------------------------------------------------------------------------------------------------


def test_terms_fall_back_to_the_latest_earlier_season() -> None:
    rows = {
        (FUND, 2017): _terms(2017),
        (FUND, 2020): _terms(2020, incentive=True),
        (OTHER, 2025): _terms(2025, fund=OTHER),
    }
    assert terms_for(rows, FUND, 2020) is rows[(FUND, 2020)]  # its own row
    assert terms_for(rows, FUND, 2026) is rows[(FUND, 2020)]  # the latest earlier, not the first
    assert terms_for(rows, FUND, 2019) is rows[(FUND, 2017)]  # never a later season's
    assert terms_for(rows, OTHER, 2027) is rows[(OTHER, 2025)]  # each fund reads only its own rows


def test_terms_before_the_first_row_are_none() -> None:
    rows = {(FUND, 2017): _terms(2017), (OTHER, 2010): _terms(2010, fund=OTHER)}
    assert terms_for(rows, FUND, 2016) is None
    assert terms_for(rows, "community_fund_c", 2026) is None
    assert terms_for({}, FUND, 2026) is None


# --- the write --------------------------------------------------------------------------------------------------


def _record(year: int, record_id: str, *, fund: str = FUND, **over: Any) -> SimpleNamespace:
    values: dict[str, Any] = {
        "id": record_id,
        "fund_key": fund,
        "year": year,
        "side": "outside",
        "by_request": False,
        "program_families": ["summer"],
        "incentive": False,
        "pays_after_camp_aid": False,
        "aid_form_question": "",
        "changed_at": OLD_STAMP,
    }
    values.update(over)
    return SimpleNamespace(**values)


class FakeRepo:
    def __init__(self, *records: SimpleNamespace) -> None:
        self.pb = MagicMock()
        self.records = list(records)

    async def fetch_fund_terms(self) -> list[Any]:
        return list(self.records)


@pytest.fixture
def spy() -> Iterator[AidCommitSpy]:
    commits = spy_on_commits("api.services.financial_aid_fund_terms")
    yield commits
    patch.stopall()


def _service(*records: SimpleNamespace) -> FundTermsService:
    return FundTermsService(FakeRepo(*records), clock=lambda: NOW)  # type: ignore[arg-type]


def _by_year(spy: AidCommitSpy) -> dict[int, AidWrite]:
    writes = spy.writes
    assert len({w.year for w in writes}) == len(writes), "one write per season"
    return {w.year: w for w in writes}


BASE_2017 = "base2017aaaaaaa"
OWN_2026 = "own2026aaaaaaaa"


def _pinned_2017_values(year: int) -> dict[str, Any]:
    return {
        "fund_key": FUND,
        "year": year,
        "side": "outside",
        "by_request": False,
        "program_families": ["summer"],
        "incentive": False,
        "pays_after_camp_aid": False,
        "aid_form_question": "",
        "changed_at": OLD_STAMP,
    }


@pytest.mark.asyncio
async def test_edit_to_a_past_season_pins_later_inheriting_seasons(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017))
    result = await service.write(
        FUND, 2026, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027
    )
    writes = _by_year(spy)
    assert set(writes) == {2026, 2027}  # 2017 untouched
    pinned = writes[2027]
    assert (pinned.action, pinned.collection) == ("create", "aid_fund_terms")
    assert dict(pinned.data or {}) == _pinned_2017_values(2027)
    edited = writes[2026]
    assert edited.action == "create"
    assert dict(edited.data or {}) == {**_pinned_2017_values(2026), "incentive": True}
    assert result == _terms(2026, incentive=True)


@pytest.mark.asyncio
async def test_an_edit_further_back_pins_every_inheriting_season_up_to_the_current_one(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017), _record(2010, "otherfund000001", fund=OTHER))
    await service.write(FUND, 2024, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)
    writes = _by_year(spy)
    assert set(writes) == {2024, 2025, 2026, 2027}
    for year in (2025, 2026, 2027):
        assert dict(writes[year].data or {}) == _pinned_2017_values(year)


@pytest.mark.asyncio
async def test_first_edit_of_a_new_season_writes_only_that_season(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017))
    await service.write(FUND, 2027, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)
    writes = _by_year(spy)
    assert set(writes) == {2027}
    assert writes[2027].action == "create"
    assert dict(writes[2027].data or {}) == {**_pinned_2017_values(2027), "incentive": True}


@pytest.mark.asyncio
async def test_an_edit_past_the_current_season_has_nothing_to_pin(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017))
    await service.write(FUND, 2028, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)
    assert set(_by_year(spy)) == {2028}


@pytest.mark.asyncio
async def test_a_later_season_with_its_own_row_is_not_pinned(spy: AidCommitSpy) -> None:
    """2026 has its own row, and 2027 inherits from 2026, not from 2017: an edit to 2024 pins only 2025."""
    service = _service(_record(2017, BASE_2017), _record(2026, OWN_2026, incentive=True))
    await service.write(FUND, 2024, TermsChange(pays_last=True), reason=REASON, actor=STAFF, current_season=2027)
    writes = _by_year(spy)
    assert set(writes) == {2024, 2025}
    assert dict(writes[2025].data or {}) == _pinned_2017_values(2025)


@pytest.mark.asyncio
async def test_an_edit_to_a_season_with_its_own_row_updates_it_and_pins_from_it(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017), _record(2026, OWN_2026, incentive=True))
    result = await service.write(
        FUND, 2026, TermsChange(aid_form_question="synagogue"), reason=REASON, actor=STAFF, current_season=2027
    )
    writes = _by_year(spy)
    assert set(writes) == {2026, 2027}
    assert dict(writes[2027].data or {}) == {**_pinned_2017_values(2027), "incentive": True}  # 2026's old values
    update = writes[2026]
    assert (update.action, update.record_id) == ("update", OWN_2026)
    assert dict(update.data or {}) == {"aid_form_question": "synagogue"}
    assert dict(update.before or {})["aid_form_question"] == ""
    assert result == _terms(2026, incentive=True, aid_form_question="synagogue")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("change", "moves"),
    [
        (TermsChange(side="camp"), True),
        (TermsChange(pays_last=True), True),
        (TermsChange(program_families=frozenset({"summer", "quest"})), True),
        (TermsChange(incentive=True), False),
        (TermsChange(by_request=True), False),
        (TermsChange(aid_form_question="one_happy_camper"), False),
        # Naming the same families again is not a change to them.
        (TermsChange(program_families=frozenset({"summer"}), incentive=True), False),
        (TermsChange(side="outside", pays_last=False, incentive=True), False),
    ],
)
async def test_changed_at_moves_only_for_side_pays_last_or_families(
    spy: AidCommitSpy, change: TermsChange, moves: bool
) -> None:
    # An update of 2026's own row...
    service = _service(_record(2017, BASE_2017), _record(2026, OWN_2026))
    result = await service.write(FUND, 2026, change, reason=REASON, actor=STAFF, current_season=2026)
    update = _by_year(spy)[2026]
    assert update.action == "update"
    assert (dict(update.data or {}).get("changed_at") == NOW_STAMP) is moves
    assert ("changed_at" in dict(update.data or {})) is moves
    assert result.changed_at == (NOW_STAMP if moves else OLD_STAMP)
    patch.stopall()

    # ...and a create of a season that was inheriting: it keeps the source row's changed_at unless it moves.
    spy = spy_on_commits("api.services.financial_aid_fund_terms")
    service = _service(_record(2017, BASE_2017))
    await service.write(FUND, 2026, change, reason=REASON, actor=STAFF, current_season=2026)
    create = _by_year(spy)[2026]
    assert create.action == "create"
    assert dict(create.data or {})["changed_at"] == (NOW_STAMP if moves else OLD_STAMP)


@pytest.mark.asyncio
async def test_terms_write_goes_through_commit_aid_writes(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017))
    await service.write(FUND, 2025, TermsChange(side="camp"), reason=REASON, actor=STAFF, current_season=2027)
    assert spy.commit.call_count == 1  # one operation
    assert len(spy.batches) == 1  # one atomic batch
    assert spy.kwargs["actor"] == STAFF
    assert spy.kwargs["reason"] == REASON
    assert spy.kwargs["require_reason"] is True
    writes = spy.writes
    assert {w.collection for w in writes} == {"aid_fund_terms"}
    assert {w.year for w in writes} == {2025, 2026, 2027}  # each row logs under its own season
    logs = spy.log_rows()
    assert len(logs) == len(writes)
    assert {row["entity_id"] for row in logs} == {f"{FUND}:2025", f"{FUND}:2026", f"{FUND}:2027"}
    assert {row["year"] for row in logs} == {2025, 2026, 2027}
    assert len({row["operation_id"] for row in logs}) == 1
    actions = {row["entity_id"]: row["action"] for row in logs}
    assert actions == {f"{FUND}:2025": "create", f"{FUND}:2026": "pin", f"{FUND}:2027": "pin"}


@pytest.mark.asyncio
async def test_an_edit_that_changes_nothing_writes_nothing(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017))
    result = await service.write(
        FUND, 2026, TermsChange(incentive=False, side="outside"), reason=REASON, actor=STAFF, current_season=2027
    )
    assert not spy.called
    assert result == _terms(2017)  # what 2026 reads: still 2017's row


@pytest.mark.asyncio
async def test_families_are_stored_sorted(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017))
    await service.write(
        FUND,
        2027,
        TermsChange(program_families=frozenset({"teen", "quest", "summer"})),
        reason=REASON,
        actor=STAFF,
        current_season=2027,
    )
    assert dict(_by_year(spy)[2027].data or {})["program_families"] == ["quest", "summer", "teen"]


@pytest.mark.asyncio
async def test_a_record_with_no_families_reads_as_none(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017, program_families=None))
    result = await service.write(
        FUND, 2027, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027
    )
    assert result.program_families == frozenset()
    assert dict(_by_year(spy)[2027].data or {})["program_families"] == []


@pytest.mark.asyncio
async def test_a_fund_with_no_terms_yet_needs_its_side(spy: AidCommitSpy) -> None:
    service = _service(_record(2017, BASE_2017, fund=OTHER))
    with pytest.raises(FinancialAidValidationError):
        await service.write(FUND, 2027, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)
    assert not spy.called


@pytest.mark.asyncio
async def test_a_fund_with_no_terms_yet_gets_its_first_row_from_the_side_at_the_base_year(
    spy: AidCommitSpy,
) -> None:
    """A fund's FIRST row is at the base year (2017, the backfill's), whatever season the edit names: a line's payer
    is not per season, so a first row at 2026 would leave the fund's 2017-2025 lines undecided. Every later season
    inherits it, so nothing is pinned."""
    service = _service()
    result = await service.write(
        FUND, 2026, TermsChange(side="camp", by_request=True), reason=REASON, actor=STAFF, current_season=2027
    )
    writes = _by_year(spy)
    assert set(writes) == {BASE_TERMS_YEAR}
    assert writes[BASE_TERMS_YEAR].entity_id == f"{FUND}:2017"
    assert dict(writes[BASE_TERMS_YEAR].data or {}) == {
        "fund_key": FUND,
        "year": 2017,
        "side": "camp",
        "by_request": True,
        "program_families": [],
        "incentive": False,
        "pays_after_camp_aid": False,
        "aid_form_question": "",
        "changed_at": NOW_STAMP,
    }
    assert result.side == "camp"
    assert result.year == 2017


@pytest.mark.asyncio
async def test_a_season_someone_else_created_first_is_a_conflict(spy: AidCommitSpy) -> None:
    """Two staff pinning or creating the same season: the unique (fund_key, year) index refuses the second batch,
    which rolled back whole, so it is G6's 409, not a fault."""

    def refuse(pb: Any, requests: list[BatchRequest], *, max_requests: int) -> Any:
        raise BatchRequestFailedError(
            index=0,
            total=len(requests),
            request=requests[0],
            status=400,
            message="Failed to create record.",
            field_errors={"fund_key": "Value must be unique."},
            field_codes={"fund_key": "validation_not_unique"},
            response=None,
        )

    patch("bunking.financial_aid.change_log.send_batch", side_effect=refuse).start()
    service = _service(_record(2017, BASE_2017))
    with pytest.raises(AidWriteConflictError):
        await service.write(FUND, 2027, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)


@pytest.mark.asyncio
async def test_the_repository_reads_every_seasons_terms() -> None:
    """A season's terms may come from an earlier season's row, so the read has no year filter."""
    from api.services.financial_aid_repository import FinancialAidRepository

    repo = FinancialAidRepository(MagicMock())
    with patch.object(FinancialAidRepository, "_page", autospec=True, return_value=["row"]) as page:
        assert await repo.fetch_fund_terms() == ["row"]
    (_, collection, params), _ = page.call_args
    assert collection == "aid_fund_terms"
    assert "filter" not in params
    assert params["sort"].startswith("fund_key,year,")


@pytest.mark.asyncio
async def test_a_terms_edit_waits_for_the_seasons_lock(spy: AidCommitSpy) -> None:
    """A terms edit reads, plans and commits under its season's lock, with every other writer of a fund's terms
    (classify, map, Set a Group, the grantor directory): nothing commits while another holds it."""
    service = _service(_record(2017, BASE_2017))
    lock = season_lock(2026)
    await lock.acquire()
    task = asyncio.create_task(
        service.write(FUND, 2026, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2026)
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert not spy.called
    lock.release()
    await task
    assert spy.called


@pytest.mark.asyncio
async def test_an_edit_to_a_past_season_waits_for_the_current_seasons_lock(spy: AidCommitSpy) -> None:
    """Every writer of a fund's terms shares ONE lock, the current season's: a past-season edit updates the same row
    a Set a Group for that season does, and pins rows a current-season edit creates (CodeRabbit on #3425)."""
    service = _service(_record(2017, BASE_2017))
    lock = season_lock(2026)
    await lock.acquire()
    task = asyncio.create_task(
        service.write(FUND, 2024, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2026)
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert not spy.called
    lock.release()
    await task
    assert spy.called


def test_the_base_year_is_the_backfills() -> None:
    """The migration (1500000258_aid_who_pays.js TERMS_YEAR) writes every fund's first row at 2017; a fund made later
    starts there too."""
    assert BASE_TERMS_YEAR == 2017


@pytest.mark.asyncio
async def test_a_fund_with_a_base_row_edited_in_a_later_season_still_writes_that_season(spy: AidCommitSpy) -> None:
    """The base year is only for a fund with NO row: a fund that has its 2017 row and is edited in 2027 writes 2027,
    and an edit to 2026 still pins 2027 first, as before."""
    service = _service(_record(2017, BASE_2017))
    await service.write(FUND, 2027, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)
    writes = _by_year(spy)
    assert set(writes) == {2027}
    assert (writes[2027].action, dict(writes[2027].data or {})["year"]) == ("create", 2027)

    await service.write(FUND, 2026, TermsChange(incentive=True), reason=REASON, actor=STAFF, current_season=2027)
    writes = _by_year(spy)
    assert set(writes) == {2026, 2027}
    assert writes[2027].log_action == "pin"


def test_a_stamp_keeps_its_milliseconds() -> None:
    """decided_at and changed_at are what the "changed after it was decided" check compares with millisecond
    precision (financial_aid_decisions_repository's floor): a change at .900 in the second a request was decided at
    .400 must not read as .000, before the decision."""
    assert pb_stamp(datetime(2026, 12, 7, 18, 30, 5, 900_123, tzinfo=UTC)) == "2026-12-07 18:30:05.900Z"


@pytest.mark.asyncio
async def test_the_repository_folds_sources_grantors_and_terms_into_one_payer_index() -> None:
    from types import SimpleNamespace

    from api.services.financial_aid_repository import FinancialAidRepository

    repo = FinancialAidRepository(MagicMock())
    sources = [
        SimpleNamespace(description_key="line a", payer="fund_a"),
        SimpleNamespace(description_key="line b", payer=""),
    ]
    grantors = [
        SimpleNamespace(key="fund_a", name="Fund A", retired_at="", notes="n"),
        SimpleNamespace(key="fund_old", name="Old", retired_at="2026-01-01 00:00:00.000Z", notes=""),
    ]
    terms = [
        SimpleNamespace(
            fund_key="fund_a",
            year=2026,
            side="outside",
            by_request=False,
            program_families=["day"],
            incentive=False,
            pays_after_camp_aid=False,
            aid_form_question="",
            changed_at="",
        )
    ]
    with (
        patch.object(FinancialAidRepository, "fetch_sources", AsyncMock(return_value=sources)),
        patch.object(FinancialAidRepository, "fetch_grantors", AsyncMock(return_value=grantors)),
        patch.object(FinancialAidRepository, "fetch_fund_terms", AsyncMock(return_value=terms)),
    ):
        index = await repo.fetch_payer_index()
    assert index.funds()["fund_old"].archived
    assert not index.funds()["fund_a"].archived
    assert index.funds()["fund_a"].notes == "n"
    assert index.meaning("line a", 2026).side == "outside"
    assert index.meaning("line b", 2026).side == "undecided"
