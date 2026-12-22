"""Campership ledger writes (sub-project 4). Fictional data only.

Every write goes through sub-project 4a's commit_aid_writes. The tests spy on it
at its import site and assert on the AidWrites it receives; the spy runs the real
helper, so each AidWrite is validated as in production, and only the PocketBase
batch call is faked."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pydantic import ValidationError

from api.schemas.financial_aid import (
    HouseholdLinkCreate,
    OverrideBulkLoad,
    OverrideRow,
)
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_ledger_service import FinancialAidValidationError
from api.services.financial_aid_write_service import FinancialAidWriteService
from bunking.financial_aid.change_log import CONFLICT_MESSAGE, AidWrite, AidWriteConflictError, commit_aid_writes
from bunking.pocketbase_batch import BatchRequest, BatchRequestFailedError, BatchResult
from tests.unit.api.services.decisions_fakes import FUND_A, OWN_AID, who_pays_index

ACTOR = "finance@example.com"
SOURCE_ID = "src000000000001"
LINK_ID = "lnk000000000001"
OVERRIDE_ID = "ovr000000000001"
OVERRIDE_ID_3 = "ovr000000000003"
NOW = datetime(2026, 12, 7, 18, 30, 5, tzinfo=UTC)


def _source(**kw: Any) -> SimpleNamespace:
    base = {
        "id": SOURCE_ID,
        "description_key": "regional grant - north",
        "description": "Regional Grant - North",
        "source_name": "",
        "source_family": "unclassified",
        "funder_type": "unknown",
        "counts_as_aid": False,
        "counts_toward_budget": False,
        "grantor_key": "",
        "implied_program_families": [],
        "classified_by": "unclassified",
        "note": "",
    }
    base.update(kw)
    return SimpleNamespace(**base)


def _link(**kw: Any) -> SimpleNamespace:
    base = {
        "id": LINK_ID,
        "year": 2026,
        "household_cm_id": 400,
        "family_key": "hh-100",
        "source": "auto",
        "excluded": False,
        "note": "",
        "actor": "",
    }
    base.update(kw)
    return SimpleNamespace(**base)


class _Spy:
    """commit_aid_writes spied at its import site, running the real helper over a fake batch."""

    def __init__(self) -> None:
        self.commit = MagicMock(wraps=commit_aid_writes)
        self.batches: list[list[BatchRequest]] = []

    def send_batch(self, pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
        self.batches.append(list(requests))
        return [BatchResult(status=200, body=dict(r.body) if r.body is not None else None) for r in requests]

    @property
    def writes(self) -> list[AidWrite]:
        return list(self.commit.call_args.args[1])

    @property
    def kwargs(self) -> dict[str, Any]:
        return dict(self.commit.call_args.kwargs)

    def log_rows(self) -> list[dict[str, Any]]:
        return [
            dict(r.body or {}) for batch in self.batches for r in batch if r.url.endswith("/aid_change_log/records")
        ]


def _service(repo: MagicMock) -> tuple[FinancialAidWriteService, _Spy]:
    spy = _Spy()
    patch("bunking.financial_aid.change_log.send_batch", side_effect=spy.send_batch).start()
    patch("api.services.financial_aid_write_service.commit_aid_writes", spy.commit).start()
    patch("api.services.financial_aid_write_service.current_season_year", AsyncMock(return_value=2026)).start()
    # A test that does not set these reads no line, no fund terms and no payer.
    if not isinstance(repo.fetch_sources, AsyncMock):
        repo.fetch_sources = AsyncMock(return_value=[])
    if not isinstance(repo.fetch_fund_terms, AsyncMock):
        repo.fetch_fund_terms = AsyncMock(return_value=[])
    if not isinstance(repo.fetch_payer_index, AsyncMock):
        repo.fetch_payer_index = AsyncMock(return_value=who_pays_index({}))
    return FinancialAidWriteService(repo, clock=lambda: NOW), spy


@pytest.fixture(autouse=True)
def _stop_patches() -> Any:
    yield
    patch.stopall()


# --- sources ------------------------------------------------------------------


# --- links --------------------------------------------------------------------


def _link_repo(existing: list[SimpleNamespace]) -> MagicMock:
    repo = MagicMock()
    repo.fetch_links = AsyncMock(return_value=existing)
    repo.get_link = AsyncMock(return_value=None)
    return repo


@pytest.mark.asyncio
async def test_create_a_staff_merge_link() -> None:
    service, spy = _service(_link_repo([]))
    row = await service.create_link(
        HouseholdLinkCreate(year=2026, household_cm_id=600, family_key="hh-100", note="Same family"),
        ACTOR,
    )
    [write] = spy.writes
    assert (write.collection, write.action, write.year, write.before) == ("aid_household_links", "create", 2026, None)
    assert write.data == {
        "year": 2026,
        "household_cm_id": 600,
        "family_key": "hh-100",
        "source": "staff",
        "excluded": False,
        "note": "Same family",
        "actor": ACTOR,
    }
    assert (spy.kwargs["reason"], spy.kwargs["require_reason"]) == ("Same family", True)
    created = spy.batches[0][0].body
    assert created is not None
    assert row.id == created["id"]  # the id the helper generated for the create
    assert (row.source, row.excluded, row.actor) == ("staff", False, ACTOR)


@pytest.mark.asyncio
async def test_an_exclusion_converts_the_auto_row() -> None:
    service, spy = _service(_link_repo([_link()]))
    row = await service.create_link(
        HouseholdLinkCreate(year=2026, household_cm_id=400, family_key="hh-100", excluded=True, note="Not family"),
        ACTOR,
    )
    [write] = spy.writes
    assert (write.action, write.record_id) == ("update", LINK_ID)
    assert write.before is not None
    assert write.data is not None
    assert (write.before["source"], write.data["source"], write.data["excluded"]) == ("auto", "staff", True)
    assert (row.id, row.source, row.excluded) == (LINK_ID, "staff", True)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("existing", "excluded"),
    [
        ([_link(source="staff")], False),  # a second staff row
        ([_link()], False),  # duplicates the auto row
        ([], True),  # nothing to exclude
    ],
)
async def test_link_requests_that_change_nothing_are_refused(existing: list[SimpleNamespace], excluded: bool) -> None:
    service, spy = _service(_link_repo(existing))
    with pytest.raises(FinancialAidValidationError):
        await service.create_link(
            HouseholdLinkCreate(year=2026, household_cm_id=400, family_key="hh-100", excluded=excluded, note="n"), ACTOR
        )
    spy.commit.assert_not_called()


@pytest.mark.asyncio
async def test_only_staff_links_can_be_deleted() -> None:
    repo = _link_repo([])
    repo.get_link = AsyncMock(return_value=_link(source="auto"))
    service, spy = _service(repo)
    with pytest.raises(FinancialAidValidationError):
        await service.delete_link(LINK_ID, ACTOR, "wrong")
    spy.commit.assert_not_called()

    repo.get_link = AsyncMock(return_value=_link(source="staff"))
    await service.delete_link(LINK_ID, ACTOR, "merged by mistake")
    [write] = spy.writes
    assert (write.collection, write.action, write.record_id, write.data) == (
        "aid_household_links",
        "delete",
        LINK_ID,
        None,
    )
    assert write.before is not None
    assert write.before["source"] == "staff"
    assert spy.kwargs["reason"] == "merged by mistake"


# --- overrides ----------------------------------------------------------------


def _override_repo(existing: list[SimpleNamespace] | None = None) -> MagicMock:
    repo = MagicMock()
    repo.fetch_posting_transaction_ids = AsyncMock(return_value={9001, 9002, 9003, 9004, 9005, 9006})
    repo.fetch_session_ids = AsyncMock(return_value={11, 21})
    repo.fetch_sources = AsyncMock(
        return_value=[
            _source(
                id="src000000000002",
                description_key="example camp financial assistance",
                counts_as_aid=True,
                counts_toward_budget=True,
                classified_by="config_file",
            ),
            _source(
                id="src000000000003",
                description_key="outside program award (reclassified)",
                counts_as_aid=True,
                classified_by="config_file",
            ),
            _source(id="src000000000004", description_key="mystery grant"),  # unclassified
        ]
    )
    repo.fetch_overrides = AsyncMock(return_value=existing or [])
    # Who pays each description (who-pays spec §5), agreeing with the old fields above.
    repo.fetch_payer_index = AsyncMock(
        return_value=who_pays_index(
            {
                "example camp financial assistance": OWN_AID,
                "outside program award (reclassified)": FUND_A,
                "mystery grant": "",
            }
        )
    )
    return repo


def _existing_override(**kw: Any) -> SimpleNamespace:
    base = {
        "id": OVERRIDE_ID,
        "transaction_cm_id": 9002,
        "year": 2026,
        "attributed_person_cm_id": 1001,
        "attributed_session_cm_id": 11,
        "program_family": "",
        "source_key_override": "",
        "source": "sheet_2026_match",
        "note": "",
        "actor": "x",
    }
    base.update(kw)
    return SimpleNamespace(**base)


@pytest.mark.asyncio
async def test_load_overrides_reads_nothing_while_another_holds_the_seasons_lock() -> None:
    """A bulk load reads the season's override rows and commits their updates under the season's lock, with To place's
    placements and reclassifications of the same rows: it reads nothing while another holds it."""
    repo = _override_repo()
    service, spy = _service(repo)
    lock = season_lock(2026)
    await lock.acquire()
    body = OverrideBulkLoad(
        year=2026,
        source="sheet_2026_match",
        reason="Reviewed 2026 attribution",
        rows=[OverrideRow(transaction_cm_id=9001, attributed_person_cm_id=1002, attributed_session_cm_id=21)],
    )
    task = asyncio.create_task(service.load_overrides(body, ACTOR))
    for _ in range(10):
        await asyncio.sleep(0)
    assert repo.fetch_overrides.await_count == 0
    lock.release()
    got = await task
    assert got.created == 1
    assert not lock.locked()


@pytest.mark.asyncio
async def test_load_overrides_creates_updates_skips_and_rejects_in_one_operation() -> None:
    repo = _override_repo(
        [
            _existing_override(),
            _existing_override(
                id=OVERRIDE_ID_3,
                transaction_cm_id=9003,
                program_family="teen",
                attributed_person_cm_id=0,
                attributed_session_cm_id=0,
            ),
        ]
    )
    service, spy = _service(repo)
    body = OverrideBulkLoad(
        year=2026,
        source="sheet_2026_match",
        reason="Reviewed 2026 attribution",
        rows=[
            OverrideRow(transaction_cm_id=9001, attributed_person_cm_id=1002, attributed_session_cm_id=21),
            OverrideRow(transaction_cm_id=9002, attributed_person_cm_id=1001, attributed_session_cm_id=21),  # moved
            OverrideRow(transaction_cm_id=9003, program_family="teen"),  # same
            OverrideRow(transaction_cm_id=9099, program_family="summer"),  # no posting
            OverrideRow(transaction_cm_id=9004, attributed_session_cm_id=99),  # bad session
        ],
    )

    got = await service.load_overrides(body, ACTOR)

    assert (got.created, got.updated, got.unchanged) == (1, 1, 1)
    assert [r.transaction_cm_id for r in got.rejected] == [9099, 9004]
    assert "no aid posting" in got.rejected[0].reason
    assert "session 99 does not exist" in got.rejected[1].reason
    spy.commit.assert_called_once()  # one staff action, one operation
    assert [(w.collection, w.action, w.record_id) for w in spy.writes] == [
        ("aid_attribution_overrides", "create", None),
        ("aid_attribution_overrides", "update", OVERRIDE_ID),
    ]
    created, moved = spy.writes
    assert created.data is not None
    assert (created.data["source"], created.data["actor"]) == ("sheet_2026_match", ACTOR)
    assert moved.before is not None
    assert moved.after is not None
    assert (moved.before["attributed_session_cm_id"], moved.after["attributed_session_cm_id"]) == (11, 21)
    assert "actor" not in moved.after  # the log's actor column says who; the diff is the placement
    assert (spy.kwargs["reason"], spy.kwargs["require_reason"]) == (
        "Reviewed 2026 attribution",
        True,
    )
    assert "allow_chunking" not in spy.kwargs  # a reviewed load is atomic, never chunked
    logs = spy.log_rows()
    assert len(spy.batches) == 1
    assert len(logs) == 2
    assert {row["operation_id"] for row in logs} == {got.operation_id}
    assert {row["reason"] for row in logs} == {"Reviewed 2026 attribution"}  # no row note: the load's reason


# Review Focus 7: outside money booked as camp aid is reclassified.
@pytest.mark.asyncio
async def test_a_reclassify_only_override_must_name_a_classified_aid_source() -> None:
    service, spy = _service(_override_repo())
    body = OverrideBulkLoad(
        year=2026,
        source="staff",
        reason="Outside money reclassified",
        rows=[
            OverrideRow(
                transaction_cm_id=9005,
                source_key_override="Outside Program Award (reclassified)",
                note="Outside money booked as camp aid",
            ),
            OverrideRow(transaction_cm_id=9006, source_key_override="no such source"),
            OverrideRow(transaction_cm_id=9001, source_key_override="mystery grant"),
        ],
    )

    got = await service.load_overrides(body, ACTOR)

    assert got.created == 1
    [write] = spy.writes
    assert write.after is not None
    assert (
        write.after["source_key_override"],
        write.after["attributed_person_cm_id"],
        write.after["program_family"],
    ) == (
        "outside program award (reclassified)",
        0,
        "",
    )  # stored normalized; places nothing
    assert write.reason == "Outside money booked as camp aid"  # the row's note is its own reason
    assert [(r.transaction_cm_id, r.reason) for r in got.rejected] == [
        (9006, "source 'no such source' is not in aid_sources"),
        (9001, "source 'mystery grant' is not classified as aid"),
    ]


@pytest.mark.asyncio
async def test_a_reclassify_target_is_checked_by_who_pays_it_as_to_place_checks_it() -> None:
    """The bulk load's Reclassify target is a description who pays decides is aid (who-pays spec §7, as To place's
    Reclassify checks it), never the description's old per-line fields: an old "outside, counts" line no fund pays is
    undecided, and a description the old fields never classified is aid once a fund pays it."""
    repo = _override_repo()
    repo.fetch_payer_index = AsyncMock(
        return_value=who_pays_index({"outside program award (reclassified)": "", "mystery grant": FUND_A})
    )
    service, spy = _service(repo)
    body = OverrideBulkLoad(
        year=2026,
        source="staff",
        reason="Reclassified by who pays",
        rows=[
            OverrideRow(transaction_cm_id=9005, source_key_override="Outside Program Award (reclassified)"),
            OverrideRow(transaction_cm_id=9006, source_key_override="mystery grant"),
        ],
    )

    got = await service.load_overrides(body, ACTOR)

    assert [(r.transaction_cm_id, r.reason) for r in got.rejected] == [
        (9005, "source 'outside program award (reclassified)' is not classified as aid"),
    ]
    [write] = spy.writes
    assert write.after is not None
    assert write.after["source_key_override"] == "mystery grant"


@pytest.mark.asyncio
async def test_dry_run_writes_and_logs_nothing() -> None:
    service, spy = _service(_override_repo())
    body = OverrideBulkLoad(
        year=2026,
        source="staff",
        reason="r",
        dry_run=True,
        rows=[OverrideRow(transaction_cm_id=9001, program_family="summer")],
    )
    got = await service.load_overrides(body, ACTOR)
    assert (got.dry_run, got.created, got.operation_id) == (True, 1, None)
    spy.commit.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("dry_run", [False, True])
async def test_a_load_that_changes_more_rows_than_one_batch_holds_is_refused_whole(dry_run: bool) -> None:
    patch("api.services.financial_aid_write_service.MAX_ROWS_CHANGED_PER_LOAD", 1).start()
    service, spy = _service(_override_repo())
    body = OverrideBulkLoad(
        year=2026,
        source="staff",
        reason="r",
        dry_run=dry_run,
        rows=[
            OverrideRow(transaction_cm_id=9001, program_family="summer"),
            OverrideRow(transaction_cm_id=9002, program_family="teen"),
        ],
    )
    with pytest.raises(FinancialAidValidationError, match="split"):
        await service.load_overrides(body, ACTOR)
    spy.commit.assert_not_called()


# --- blank note / reason handling (fix round 1) -------------------------------
#
# A whitespace-only note is not a note. Without stripping at the schema, it is
# truthy, so it overrides the operation's required reason; 4a's change_row then
# strips it to "" and raises ValueError (an unhandled 500), and a dry run -
# which never reaches change_row - reports success right before the real run
# fails on the same file. Stripping at the schema (api/schemas/financial_aid.py)
# makes a blank override row note fall back to the load's reason before
# anything is sent, and makes a blank required note/reason a 422 at the door
# in dry run and real run alike.


@pytest.mark.asyncio
async def test_a_whitespace_only_override_note_falls_back_to_the_loads_reason() -> None:
    service, spy = _service(_override_repo())
    rows = [OverrideRow(transaction_cm_id=9001, program_family="summer", note="   ")]

    # The row's note is stripped to "" at the schema, not left as whitespace.
    assert rows[0].note == ""

    dry = await service.load_overrides(
        OverrideBulkLoad(year=2026, source="staff", reason="Reviewed 2026 attribution", dry_run=True, rows=rows),
        ACTOR,
    )
    real = await service.load_overrides(
        OverrideBulkLoad(year=2026, source="staff", reason="Reviewed 2026 attribution", dry_run=False, rows=rows),
        ACTOR,
    )

    assert (dry.created, dry.rejected) == (1, [])
    assert (real.created, real.rejected) == (1, [])  # dry run and real run agree
    [write] = spy.writes
    assert write.reason is None  # nothing of its own to log
    assert spy.kwargs["reason"] == "Reviewed 2026 attribution"
    [log] = spy.log_rows()
    assert log["reason"] == "Reviewed 2026 attribution"


def test_a_blank_household_link_note_is_refused_at_the_schema() -> None:
    with pytest.raises(ValidationError):
        HouseholdLinkCreate(year=2026, household_cm_id=600, family_key="hh-100", note="   ")


def test_a_blank_override_load_reason_is_still_refused_at_the_schema() -> None:
    with pytest.raises(ValidationError):
        OverrideBulkLoad(
            year=2026, source="staff", reason="   ", rows=[OverrideRow(transaction_cm_id=9001, program_family="summer")]
        )


@pytest.mark.asyncio
async def test_an_exclusion_whose_auto_row_the_sync_just_swept_is_a_conflict_not_a_500() -> None:
    """G6 (Ruling 2026-10-01): the sync's sweep deleted the automatic row after create_link read it, so
    PocketBase answers the update 404 inside the batch. The exclusion is refused whole; the person reloads."""
    service, spy = _service(_link_repo([_link()]))

    def swept(pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
        raise BatchRequestFailedError(
            index=0,
            total=len(requests),
            request=requests[0],
            status=404,
            message="The requested resource wasn't found.",
            field_errors={},
            response=None,
        )

    patch("bunking.financial_aid.change_log.send_batch", side_effect=swept).start()
    with pytest.raises(AidWriteConflictError) as refused:
        await service.create_link(
            HouseholdLinkCreate(year=2026, household_cm_id=400, family_key="hh-100", excluded=True, note="Not family"),
            ACTOR,
        )
    assert (refused.value.collection, refused.value.record_id, str(refused.value)) == (
        "aid_household_links",
        LINK_ID,
        CONFLICT_MESSAGE,
    )


@pytest.mark.asyncio
async def test_a_new_staff_link_that_fails_for_another_reason_is_not_dressed_as_a_conflict() -> None:
    """Only the update branch's 404 is the sweep race. A create's failure is a real fault and goes through."""
    service, _ = _service(_link_repo([]))

    def broken(pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
        raise BatchRequestFailedError(
            index=0,
            total=len(requests),
            request=requests[0],
            status=404,
            message="Missing collection.",
            field_errors={},
            response=None,
        )

    patch("bunking.financial_aid.change_log.send_batch", side_effect=broken).start()
    with pytest.raises(BatchRequestFailedError):
        await service.create_link(
            HouseholdLinkCreate(
                year=2026, household_cm_id=400, family_key="hh-100", excluded=False, note="Same family"
            ),
            ACTOR,
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("message", ["Value must be unique.", "That value is taken."])
async def test_a_new_staff_link_whose_row_the_sync_just_created_is_a_conflict_not_a_500(message: str) -> None:
    """The mirror of the sweep race: create_link read no row, then the aid_postings sync created the automatic
    one, so the staff create hits the (household, family key, year) unique index. Refused whole, like every
    other G6 conflict: the person reloads and sees the automatic link."""
    service, _ = _service(_link_repo([]))

    def raced(pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
        raise BatchRequestFailedError(
            index=0,
            total=len(requests),
            request=requests[0],
            status=400,
            message="Failed to create record.",
            field_errors={"household_cm_id": message},
            field_codes={"household_cm_id": "validation_not_unique"},
            response=None,
        )

    patch("bunking.financial_aid.change_log.send_batch", side_effect=raced).start()
    with pytest.raises(AidWriteConflictError) as refused:
        await service.create_link(
            HouseholdLinkCreate(
                year=2026, household_cm_id=400, family_key="hh-100", excluded=False, note="Same family"
            ),
            ACTOR,
        )
    assert (refused.value.collection, str(refused.value)) == ("aid_household_links", CONFLICT_MESSAGE)
