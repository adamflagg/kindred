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
    AidSourceUpdate,
    HouseholdLinkCreate,
    OverrideBulkLoad,
    OverrideRow,
    SourceGrantorIn,
)
from api.services.financial_aid_ledger_service import FinancialAidNotFoundError, FinancialAidValidationError
from api.services.financial_aid_write_service import FinancialAidWriteService
from bunking.financial_aid.change_log import CONFLICT_MESSAGE, AidWrite, AidWriteConflictError, commit_aid_writes
from bunking.pocketbase_batch import BatchRequest, BatchRequestFailedError, BatchResult
from tests.unit.api.services.decisions_fakes import FUND_A, FUND_B, OWN_AID, who_pays_index

ACTOR = "finance@example.com"
SOURCE_ID = "src000000000001"
LINK_ID = "lnk000000000001"
OVERRIDE_ID = "ovr000000000001"
OVERRIDE_ID_3 = "ovr000000000003"
NOW = datetime(2026, 12, 7, 18, 30, 5, tzinfo=UTC)
NOW_STAMP = "2026-12-07 18:30:05.000Z"
OLD_STAMP = "2024-03-01 12:00:00.000Z"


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
    # Who-pays PR 1: classify and map re-derive their funds' season terms from every line. A test that does not set
    # these reads no other line and no terms.
    if not isinstance(repo.fetch_sources, AsyncMock):
        repo.fetch_sources = AsyncMock(return_value=[])
    if not isinstance(repo.fetch_fund_terms, AsyncMock):
        repo.fetch_fund_terms = AsyncMock(return_value=[])
    # The echoed row reads who paid from who pays the description after the write (who-pays spec §5): no payer here
    # unless a test names one.
    if not isinstance(repo.fetch_payer_index, AsyncMock):
        repo.fetch_payer_index = AsyncMock(return_value=who_pays_index({}))
    return FinancialAidWriteService(repo, clock=lambda: NOW), spy


def _source_writes(spy: _Spy) -> list[AidWrite]:
    return [w for w in spy.writes if w.collection == "aid_sources"]


@pytest.fixture(autouse=True)
def _stop_patches() -> Any:
    yield
    patch.stopall()


# --- sources ------------------------------------------------------------------


def _classification(**kw: Any) -> AidSourceUpdate:
    base: dict[str, Any] = {
        "source_name": "Regional grant",
        "source_family": "other_outside",
        "funder_type": "outside",
        "counts_as_aid": True,
        "counts_toward_budget": False,
        "implied_program_families": ["teen", "summer", "teen"],
        "note": "Confirmed with finance",
    }
    base.update(kw)
    return AidSourceUpdate(**base)


@pytest.mark.asyncio
async def test_classify_source_marks_it_staff_in_one_logged_write() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source())
    service, spy = _service(repo)

    row = await service.classify_source(SOURCE_ID, _classification(), ACTOR)

    [write] = spy.writes
    assert (write.collection, write.action, write.record_id, write.year) == ("aid_sources", "update", SOURCE_ID, 2026)
    assert write.data is not None
    assert write.before is not None
    assert write.data["classified_by"] == "staff"
    assert write.data["implied_program_families"] == ["summer", "teen"]
    assert write.before["classified_by"] == "unclassified"
    assert spy.commit.call_args.args[0] is repo.pb
    assert (spy.kwargs["actor"], spy.kwargs["reason"], spy.kwargs["require_reason"]) == (
        ACTOR,
        "Confirmed with finance",
        True,
    )
    assert (row.id, row.classified_by, row.source_family, row.counts_toward_budget) == (
        SOURCE_ID,
        "staff",
        "other_outside",
        False,
    )


@pytest.mark.asyncio
async def test_the_classify_echo_reads_who_pays_the_description_after_the_write() -> None:
    """Who paid and needs-a-group on the echoed row are who pays the description, read after the write in the
    current season (who-pays spec §5), never the classification's old funder type."""
    repo = MagicMock()
    source = _source()
    repo.get_source = AsyncMock(return_value=source)
    repo.fetch_payer_index = AsyncMock(return_value=who_pays_index({str(source.description_key): FUND_B}))
    service, _ = _service(repo)
    row = await service.classify_source(SOURCE_ID, _classification(), ACTOR)
    assert (row.who_paid, row.needs_group) == ("another funder", True)
    repo.fetch_payer_index.assert_awaited_once()


@pytest.mark.asyncio
async def test_the_write_and_its_log_row_go_in_one_batch_with_only_the_changed_fields() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source())
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(), ACTOR)

    [batch] = spy.batches
    assert [(r.method, r.url) for r in batch] == [
        ("PATCH", f"/api/collections/aid_sources/records/{SOURCE_ID}"),
        ("POST", "/api/collections/aid_change_log/records"),
    ]
    [log] = spy.log_rows()
    assert (log["entity"], log["entity_id"], log["action"], log["actor"]) == (
        "aid_sources",
        SOURCE_ID,
        "update",
        ACTOR,
    )
    assert log["reason"] == "Confirmed with finance"
    assert len(log["operation_id"]) == 15
    assert log["before"]["classified_by"] == "unclassified"
    assert log["after"]["classified_by"] == "staff"
    # counts_toward_budget stayed False: not logged.
    assert "counts_toward_budget" not in log["after"]


@pytest.mark.asyncio
async def test_an_unset_program_list_is_not_logged_as_a_change() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source(implied_program_families=None))  # an unset json field
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(implied_program_families=[]), ACTOR)

    [log] = spy.log_rows()
    assert "implied_program_families" not in log["after"]


@pytest.mark.asyncio
async def test_reclassifying_to_what_the_source_already_holds_writes_nothing() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(
        return_value=_source(
            source_name="Regional grant",
            source_family="other_outside",
            funder_type="outside",
            counts_as_aid=True,
            implied_program_families=["summer", "teen"],
            classified_by="staff",
            note="Confirmed with finance",
        )
    )
    service, spy = _service(repo)

    row = await service.classify_source(SOURCE_ID, _classification(), ACTOR)

    spy.commit.assert_not_called()
    assert (row.classified_by, row.source_family) == ("staff", "other_outside")


@pytest.mark.asyncio
async def test_classify_source_unknown_id_is_not_found() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=None)
    service, spy = _service(repo)
    with pytest.raises(FinancialAidNotFoundError):
        await service.classify_source("nope", _classification(), ACTOR)
    spy.commit.assert_not_called()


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
                source_family="camp_fa",
                funder_type="camp",
                counts_as_aid=True,
                counts_toward_budget=True,
                classified_by="config_file",
            ),
            _source(
                id="src000000000003",
                description_key="outside program award (reclassified)",
                source_family="other_outside",
                funder_type="outside",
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


def test_a_blank_source_classification_note_is_refused_at_the_schema() -> None:
    with pytest.raises(ValidationError):
        _classification(note="   ")


def test_a_blank_household_link_note_is_refused_at_the_schema() -> None:
    with pytest.raises(ValidationError):
        HouseholdLinkCreate(year=2026, household_cm_id=600, family_key="hh-100", note="   ")


def test_a_blank_override_load_reason_is_still_refused_at_the_schema() -> None:
    with pytest.raises(ValidationError):
        OverrideBulkLoad(
            year=2026, source="staff", reason="   ", rows=[OverrideRow(transaction_cm_id=9001, program_family="summer")]
        )


# --- a description names its grantor (sub-project 6-core) ------------------------


def _mapping(key: str | None = "regional_fund", note: str = "Grantor list, finance") -> SourceGrantorIn:
    return SourceGrantorIn(grantor_key=key, note=note)


def _mapping_repo(source: SimpleNamespace, grantor: SimpleNamespace | None = None) -> MagicMock:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=source)
    repo.get_grantor = AsyncMock(return_value=grantor)
    return repo


_GRANTOR = SimpleNamespace(id="gra000000000001", key="regional_fund", name="Regional Fund")


@pytest.mark.asyncio
async def test_mapping_a_description_to_a_grantor_writes_its_grantor_and_who_pays_only() -> None:
    """A mapping is not a classification: it writes grantor_key, and (who-pays PR 1) the payer that follows from it."""
    source = _source(
        source_family="other_outside", funder_type="outside", counts_as_aid=True, classified_by="config_file"
    )
    service, spy = _service(_mapping_repo(source, _GRANTOR))
    out = await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert out.grantor_key == "regional_fund"
    assert out.classified_by == "config_file"  # a mapping is not a classification
    (write,) = _source_writes(spy)  # the fund's season terms ride along (asserted below this section)
    assert write.collection == "aid_sources"
    assert write.data == {"grantor_key": "regional_fund", "payer": "regional_fund", "decided_at": NOW_STAMP}
    assert write.log_action == "map_grantor"
    assert spy.kwargs["reason"] == "Grantor list, finance"
    assert spy.kwargs["require_reason"] is True


@pytest.mark.asyncio
async def test_unmapping_a_description_clears_its_grantor() -> None:
    source = _source(funder_type="outside", counts_as_aid=True, grantor_key="regional_fund")
    service, spy = _service(_mapping_repo(source))
    out = await service.map_source_grantor(SOURCE_ID, _mapping(None), ACTOR)
    assert out.grantor_key == ""
    assert spy.writes[0].data == {"grantor_key": ""}


@pytest.mark.asyncio
async def test_mapping_to_the_grantor_it_already_names_writes_nothing() -> None:
    source = _source(funder_type="outside", counts_as_aid=True, grantor_key="regional_fund")
    service, spy = _service(_mapping_repo(source, _GRANTOR))
    await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert not spy.commit.called


@pytest.mark.asyncio
async def test_mapping_to_an_unknown_grantor_is_not_found() -> None:
    service, spy = _service(_mapping_repo(_source(funder_type="outside"), None))
    with pytest.raises(FinancialAidNotFoundError, match="grantor"):
        await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert not spy.commit.called


@pytest.mark.asyncio
async def test_mapping_to_a_retired_grantor_is_refused() -> None:
    """Owner ruling 2026-10-01: a retired grantor is hidden from pickers and has no descriptions; mapping one to it
    would undo what retiring it checked. Unmapping a description is unaffected."""
    retired = SimpleNamespace(**vars(_GRANTOR), retired_at="2031-02-01 18:30:00.000Z")
    service, spy = _service(_mapping_repo(_source(funder_type="outside"), retired))
    with pytest.raises(FinancialAidValidationError, match=r"^Regional Fund is retired; unretire it first$"):
        await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert not spy.commit.called


@pytest.mark.asyncio
@pytest.mark.parametrize("funder", ["camp", "unknown"])
async def test_only_an_outside_or_incentive_description_names_a_grantor(funder: str) -> None:
    service, spy = _service(_mapping_repo(_source(funder_type=funder), _GRANTOR))
    with pytest.raises(FinancialAidValidationError, match="outside grant or incentive"):
        await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert not spy.commit.called


@pytest.mark.asyncio
async def test_reclassifying_a_mapped_description_as_camp_aid_clears_its_grantor() -> None:
    source = _source(
        source_family="other_outside", funder_type="outside", counts_as_aid=True, grantor_key="regional_fund"
    )
    service, spy = _service(_mapping_repo(source))
    body = AidSourceUpdate(
        source_name="Camp aid",
        source_family="camp_fa",
        funder_type="camp",
        counts_as_aid=True,
        counts_toward_budget=True,
        note="It was the camp's own aid",
    )
    out = await service.classify_source(SOURCE_ID, body, ACTOR)
    assert out.grantor_key == ""
    assert spy.writes[0].data is not None
    assert spy.writes[0].data["grantor_key"] == ""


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
async def test_a_new_staff_link_whose_row_the_sync_just_created_is_a_conflict_not_a_500() -> None:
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
            field_errors={"household_cm_id": "Value must be unique."},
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


# --- a source write that lost a race (slice 3 back-end PR-B) ----------------------------------------------


def _vanished(pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
    """The source row was removed after the write read it: PocketBase answers the update 404 inside the batch."""
    raise BatchRequestFailedError(
        index=0,
        total=len(requests),
        request=requests[0],
        status=404,
        message="The requested resource wasn't found.",
        field_errors={},
        response=None,
    )


@pytest.mark.asyncio
async def test_a_classification_whose_source_vanished_is_a_conflict_not_a_500() -> None:
    service, _ = _service(_mapping_repo(_source()))
    patch("bunking.financial_aid.change_log.send_batch", side_effect=_vanished).start()
    with pytest.raises(AidWriteConflictError) as refused:
        await service.classify_source(SOURCE_ID, _classification(), ACTOR)
    assert (refused.value.collection, refused.value.record_id, str(refused.value)) == (
        "aid_sources",
        SOURCE_ID,
        CONFLICT_MESSAGE,
    )


@pytest.mark.asyncio
async def test_a_grantor_mapping_whose_source_vanished_is_a_conflict_not_a_500() -> None:
    source = _source(source_family="other_outside", funder_type="outside", counts_as_aid=True)
    service, _ = _service(_mapping_repo(source, _GRANTOR))
    patch("bunking.financial_aid.change_log.send_batch", side_effect=_vanished).start()
    with pytest.raises(AidWriteConflictError) as refused:
        await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert (refused.value.collection, refused.value.record_id) == ("aid_sources", SOURCE_ID)


@pytest.mark.asyncio
async def test_classifying_an_unclassified_source_as_incentive_sets_its_incentive_flag() -> None:
    """The sync creates a source unclassified; classifying it as an incentive funder must flag it in the same
    logged write, or its money reads as need-based."""
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source(incentive=False))
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(funder_type="incentive"), ACTOR)

    [write] = spy.writes
    assert write.data is not None
    assert write.data["incentive"] is True
    [log] = spy.log_rows()
    assert (log["before"]["incentive"], log["after"]["incentive"]) == (False, True)


@pytest.mark.asyncio
async def test_classifying_away_from_incentive_leaves_the_incentive_flag_to_funding_sources() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source(funder_type="incentive", incentive=True))
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(funder_type="outside"), ACTOR)

    [write] = spy.writes
    assert write.data is not None
    assert "incentive" not in write.data


@pytest.mark.asyncio
async def test_classifying_outside_to_outside_writes_no_incentive_change() -> None:
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source(funder_type="outside", incentive=True))
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(funder_type="outside"), ACTOR)

    [write] = spy.writes
    assert write.data is not None
    assert "incentive" not in write.data


@pytest.mark.asyncio
async def test_a_mapping_echoes_the_sources_incentive_flag() -> None:
    """The screen redraws the row from the echo until the registry re-reads: it must not drop the flag."""
    source = _source(source_family="other_outside", funder_type="outside", counts_as_aid=True, incentive=True)
    service, _ = _service(_mapping_repo(source, _GRANTOR))
    out = await service.map_source_grantor(SOURCE_ID, _mapping(), ACTOR)
    assert out.incentive is True


@pytest.mark.asyncio
async def test_a_classification_echoes_the_sources_incentive_flag() -> None:
    service, _ = _service(_mapping_repo(_source(incentive=True)))
    out = await service.classify_source(SOURCE_ID, _classification(), ACTOR)
    assert out.incentive is True


# --- who pays, kept in step with the old fields (who-pays PR 1, dual write) -----------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("funder_type", "counts", "payer"),
    [
        ("camp", True, "own_aid"),
        ("camp", False, "not_aid"),
        ("outside", False, "not_aid"),
        ("incentive", False, "not_aid"),
    ],
    ids=["camp-aid", "marker", "outside-not-counted", "incentive-not-counted"],
)
async def test_classify_sets_payer_from_the_legacy_rule(funder_type: str, counts: bool, payer: str) -> None:
    """The classification's payer is the backfill's rule over the fields it writes, in the same logged write; decided_at
    moves with it. (Staff cannot classify a line as unknown: AidSourceUpdate refuses it.)"""
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source(payer="", decided_at=""))
    service, spy = _service(repo)

    await service.classify_source(
        SOURCE_ID,
        _classification(
            source_family="camp_fa" if funder_type == "camp" else "other_outside",
            funder_type=funder_type,
            counts_as_aid=counts,
            counts_toward_budget=funder_type == "camp" and counts,
        ),
        ACTOR,
    )

    [write] = spy.writes
    assert write.data is not None
    assert (write.data["payer"], write.data["decided_at"]) == (payer, NOW_STAMP)
    [log] = spy.log_rows()
    assert (log["before"]["payer"], log["after"]["payer"]) == ("", payer)


@pytest.mark.asyncio
async def test_classify_leaves_decided_at_alone_when_the_payer_does_not_change() -> None:
    """Renaming a camp-aid line keeps it the camp's own aid: decided_at (what the 'did anything change' check reads)
    must not move."""
    repo = MagicMock()
    repo.get_source = AsyncMock(
        return_value=_source(
            source_name="Camp aid",
            source_family="camp_fa",
            funder_type="camp",
            counts_as_aid=True,
            counts_toward_budget=True,
            classified_by="staff",
            payer="own_aid",
            decided_at=OLD_STAMP,
        )
    )
    service, spy = _service(repo)

    await service.classify_source(
        SOURCE_ID,
        _classification(
            source_name="Camp aid (renamed)",
            source_family="camp_fa",
            funder_type="camp",
            counts_as_aid=True,
            counts_toward_budget=True,
            implied_program_families=[],
        ),
        ACTOR,
    )

    [write] = spy.writes
    assert write.data is not None
    assert "payer" not in write.data
    assert "decided_at" not in write.data


@pytest.mark.asyncio
async def test_classify_leaves_a_line_it_cannot_decide_undecided_rather_than_failing() -> None:
    """An outside line that counts but names no grantor is where the backfill STOPs. A live write must not fail on it:
    the classification is written and the line's payer becomes undecided ('')."""
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=_source(funder_type="camp", counts_as_aid=True, payer="own_aid"))
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(funder_type="outside", counts_as_aid=True), ACTOR)

    [write] = spy.writes
    assert write.data is not None
    assert (write.data["payer"], write.data["decided_at"]) == ("", NOW_STAMP)


_FUND_A = SimpleNamespace(id="gra000000000002", key="community_fund_a", name="Community Fund A")


@pytest.mark.asyncio
async def test_map_grantor_sets_payer_to_the_grantor() -> None:
    source = _source(source_family="other_outside", funder_type="outside", counts_as_aid=True, payer="", decided_at="")
    service, spy = _service(_mapping_repo(source, _FUND_A))

    await service.map_source_grantor(SOURCE_ID, _mapping("community_fund_a"), ACTOR)

    [write] = _source_writes(spy)  # the fund's season terms ride along (asserted below this section)
    assert write.data == {"grantor_key": "community_fund_a", "payer": "community_fund_a", "decided_at": NOW_STAMP}
    [log] = [row for row in spy.log_rows() if row["entity"] == "aid_sources"]
    assert (log["before"]["payer"], log["after"]["payer"]) == ("", "community_fund_a")


@pytest.mark.asyncio
async def test_unmapping_a_counted_outside_line_leaves_its_payer_undecided() -> None:
    source = _source(
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        payer="community_fund_a",
        decided_at=OLD_STAMP,
    )
    service, spy = _service(_mapping_repo(source))

    await service.map_source_grantor(SOURCE_ID, _mapping(None), ACTOR)

    [write] = _source_writes(spy)  # the fund's season terms ride along (asserted below this section)
    assert write.data == {"grantor_key": "", "payer": "", "decided_at": NOW_STAMP}


@pytest.mark.asyncio
async def test_mapping_a_line_that_does_not_count_keeps_it_not_aid() -> None:
    """A declined outside line is never aid whoever it names: the mapping changes no payer, so decided_at stays."""
    source = _source(funder_type="outside", counts_as_aid=False, payer="not_aid", decided_at=OLD_STAMP)
    service, spy = _service(_mapping_repo(source, _FUND_A))

    await service.map_source_grantor(SOURCE_ID, _mapping("community_fund_a"), ACTOR)

    [write] = spy.writes
    assert write.data == {"grantor_key": "community_fund_a"}


# --- classify and map keep their funds' season terms in step (who-pays PR 1, spec §6) -------------------------------


def _terms_record(year: int, fund: str = "community_fund_a", **kw: Any) -> SimpleNamespace:
    base: dict[str, Any] = {
        "id": f"aft-{fund}-{year}",
        "fund_key": fund,
        "year": year,
        "side": "outside",
        "by_request": False,
        "program_families": [],
        "incentive": False,
        "pays_after_camp_aid": False,
        "aid_form_question": "",
        "changed_at": OLD_STAMP,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def _terms_writes(spy: _Spy) -> dict[str, AidWrite]:
    """The operation's aid_fund_terms writes by fund; the commit was ONE call."""
    assert spy.commit.call_count == 1
    return {
        str((w.data or {}).get("fund_key") or w.entity_id): w for w in spy.writes if w.collection == "aid_fund_terms"
    }


@pytest.mark.asyncio
async def test_mapping_a_line_with_families_to_a_fund_writes_the_funds_terms() -> None:
    """A fund made by Create a grantor has no families yet; mapping a counted line that carries families to it gives
    the fund those families for the current season, in the mapping's own operation (as Set a Group would)."""
    source = _source(
        funder_type="outside", counts_as_aid=True, implied_program_families=["summer"], payer="", decided_at=""
    )
    repo = _mapping_repo(source, _FUND_A)
    repo.fetch_sources = AsyncMock(return_value=[source])
    repo.fetch_fund_terms = AsyncMock(return_value=[_terms_record(2017)])
    service, spy = _service(repo)

    await service.map_source_grantor(SOURCE_ID, _mapping("community_fund_a"), ACTOR)

    assert [w.collection for w in spy.writes] == ["aid_sources", "aid_fund_terms"]
    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.action, terms.year) == ("create", 2026)
    assert terms.data is not None
    assert terms.data["program_families"] == ["summer"]


@pytest.mark.asyncio
async def test_a_remap_updates_both_funds_terms() -> None:
    """Moving a line from one fund to another changes what both pay for: the old fund keeps only its other lines'
    families, the new one gains the line's."""
    moving = _source(
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["summer"],
        payer="community_fund_a",
    )
    staying = _source(
        id="src000000000002",
        description_key="regional grant - south",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["quest"],
        payer="community_fund_a",
    )
    fund_b = SimpleNamespace(id="gra000000000003", key="community_fund_b", name="Community Fund B")
    repo = _mapping_repo(moving, fund_b)
    repo.fetch_sources = AsyncMock(return_value=[moving, staying])
    repo.fetch_fund_terms = AsyncMock(
        return_value=[
            _terms_record(2017, program_families=["quest", "summer"]),
            _terms_record(2017, fund="community_fund_b"),
        ]
    )
    service, spy = _service(repo)

    await service.map_source_grantor(SOURCE_ID, _mapping("community_fund_b"), ACTOR)

    by_fund = _terms_writes(spy)
    assert set(by_fund) == {"community_fund_a", "community_fund_b"}
    assert (by_fund["community_fund_a"].data or {})["program_families"] == ["quest"]
    assert (by_fund["community_fund_b"].data or {})["program_families"] == ["summer"]


@pytest.mark.asyncio
async def test_a_classification_that_moves_nothing_about_its_funds_terms_writes_no_terms() -> None:
    source = _source(
        source_name="Regional grant",
        source_family="other_outside",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["summer", "teen"],
        payer="community_fund_a",
    )
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=source)
    repo.fetch_sources = AsyncMock(return_value=[source])
    repo.fetch_fund_terms = AsyncMock(return_value=[_terms_record(2017, program_families=["summer", "teen"])])
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(source_name="Regional grant (renamed)"), ACTOR)

    assert [w.collection for w in spy.writes] == ["aid_sources"]


@pytest.mark.asyncio
async def test_classifying_a_line_as_not_counted_takes_its_families_off_the_fund() -> None:
    """counts_as_aid decides whether the line pays through its fund, so whether its families vote."""
    source = _source(
        source_family="other_outside",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["summer", "teen"],
        payer="community_fund_a",
    )
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=source)
    repo.fetch_sources = AsyncMock(return_value=[source])
    repo.fetch_fund_terms = AsyncMock(return_value=[_terms_record(2017, program_families=["summer", "teen"])])
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(counts_as_aid=False), ACTOR)

    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.year, (terms.data or {})["program_families"]) == (2026, [])


@pytest.mark.asyncio
async def test_classifying_a_funds_line_as_incentive_makes_the_fund_incentive() -> None:
    source = _source(
        source_family="other_outside",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["summer", "teen"],
        incentive=False,
        payer="community_fund_a",
    )
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=source)
    repo.fetch_sources = AsyncMock(return_value=[source])
    repo.fetch_fund_terms = AsyncMock(return_value=[_terms_record(2017, program_families=["summer", "teen"])])
    service, spy = _service(repo)

    await service.classify_source(
        SOURCE_ID, _classification(source_family="jfam_incentive", funder_type="incentive"), ACTOR
    )

    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.data or {})["incentive"] is True


@pytest.mark.asyncio
async def test_mapping_a_form_question_line_to_a_fund_gives_the_fund_its_question() -> None:
    """The backfill takes a fund's aid_form_question from its lines' source_family; the dual write must too, or a
    fund made by Create a grantor never answers the question its mapped line does."""
    source = _source(
        source_family="synagogue_federation", funder_type="outside", counts_as_aid=True, payer="", decided_at=""
    )
    repo = _mapping_repo(source, _FUND_A)
    repo.fetch_sources = AsyncMock(return_value=[source])
    repo.fetch_fund_terms = AsyncMock(return_value=[_terms_record(2017)])
    service, spy = _service(repo)

    await service.map_source_grantor(SOURCE_ID, _mapping("community_fund_a"), ACTOR)

    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.data or {})["aid_form_question"] == "synagogue"


@pytest.mark.asyncio
async def test_classifying_a_funds_only_question_line_away_clears_the_funds_question() -> None:
    """As the backfill: a fund none of whose paying lines answers a form question has none."""
    source = _source(
        source_family="one_happy_camper",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        payer="community_fund_a",
    )
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=source)
    repo.fetch_sources = AsyncMock(return_value=[source])
    repo.fetch_fund_terms = AsyncMock(
        return_value=[_terms_record(2017, program_families=["summer", "teen"], aid_form_question="one_happy_camper")]
    )
    service, spy = _service(repo)

    await service.classify_source(SOURCE_ID, _classification(source_family="other_outside"), ACTOR)

    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.data or {})["aid_form_question"] == ""


@pytest.mark.asyncio
@pytest.mark.parametrize("key", ["own_aid", "not_aid"])
async def test_mapping_a_line_to_a_reserved_fund_key_is_refused(key: str) -> None:
    """An outside line never pays through the camp's own fund, and not_aid is no fund: the backfill STOPs on either,
    so a live mapping must not create one. Nothing is written."""
    source = _source(funder_type="outside", counts_as_aid=True, payer="", decided_at="")
    reserved = SimpleNamespace(id="gra000000000009", key=key, name="Reserved")
    service, spy = _service(_mapping_repo(source, reserved))

    with pytest.raises(FinancialAidValidationError, match="reserved"):
        await service.map_source_grantor(SOURCE_ID, _mapping(key), ACTOR)
    spy.commit.assert_not_called()


# --- concurrent edits to one fund's lines (CodeRabbit on #3425) ------------------------------------------------------


class _LiveStore:
    """aid_sources and aid_fund_terms as a PocketBase that hands control back on every read and every commit, so two
    staff edits interleave the way two requests do: each read sees only what has COMMITTED so far."""

    def __init__(self, sources: list[SimpleNamespace], terms: list[SimpleNamespace]) -> None:
        self.sources = {str(s.id): s for s in sources}
        self.terms = terms

    async def get_source(self, source_id: str) -> SimpleNamespace | None:
        await asyncio.sleep(0)
        found = self.sources.get(source_id)
        return None if found is None else SimpleNamespace(**vars(found))

    async def fetch_sources(self) -> list[SimpleNamespace]:
        await asyncio.sleep(0)
        return [SimpleNamespace(**vars(s)) for s in self.sources.values()]

    async def fetch_fund_terms(self) -> list[SimpleNamespace]:
        await asyncio.sleep(0)
        return [SimpleNamespace(**vars(t)) for t in self.terms]

    def commit(self, pb: Any, writes: list[AidWrite], **_: Any) -> None:
        for write in writes:
            if write.collection == "aid_sources":
                vars(self.sources[str(write.record_id)]).update(write.data or {})
            elif write.action == "create":
                self.terms.append(SimpleNamespace(id=f"new-{len(self.terms)}", **(write.data or {})))
            else:
                [row] = [t for t in self.terms if t.id == write.record_id]
                vars(row).update(write.data or {})


@pytest.mark.asyncio
async def test_two_concurrent_edits_to_one_funds_lines_both_reach_its_terms() -> None:
    """Two staff map two lines to one fund at once. Each edit re-derives the fund's season terms from every line, so
    an edit that read the lines before the other committed would write the fund's families without the other line's,
    and the later commit would drop them. Serialised per season, the fund ends up paying for both lines' families."""
    summer = _source(
        funder_type="outside", counts_as_aid=True, implied_program_families=["summer"], payer="", decided_at=""
    )
    quest = _source(
        id="src000000000002",
        description_key="regional grant - south",
        funder_type="outside",
        counts_as_aid=True,
        implied_program_families=["quest"],
        payer="",
        decided_at="",
    )
    store = _LiveStore([summer, quest], [_terms_record(2026)])
    repo = MagicMock()
    repo.get_source = store.get_source
    repo.fetch_sources = store.fetch_sources
    repo.fetch_fund_terms = store.fetch_fund_terms
    repo.get_grantor = AsyncMock(return_value=_FUND_A)
    repo.fetch_payer_index = AsyncMock(return_value=who_pays_index({}))  # the echoed row's who-pays read
    patch("api.services.financial_aid_write_service.commit_aid_writes", store.commit).start()
    patch("api.services.financial_aid_write_service.current_season_year", AsyncMock(return_value=2026)).start()
    service = FinancialAidWriteService(repo, clock=lambda: NOW)

    await asyncio.gather(
        service.map_source_grantor(SOURCE_ID, _mapping("community_fund_a"), ACTOR),
        service.map_source_grantor("src000000000002", _mapping("community_fund_a"), ACTOR),
    )

    [terms] = [t for t in store.terms if t.fund_key == "community_fund_a" and t.year == 2026]
    assert sorted(terms.program_families) == ["quest", "summer"]


@pytest.mark.asyncio
async def test_mapping_a_line_to_a_fund_with_no_terms_writes_its_first_row_at_the_base_year() -> None:
    """A fund with no terms row yet gets its first at the base year (2017), not the current season: the line's payer
    is not per season, so its earlier seasons must read the fund too."""
    source = _source(
        funder_type="outside", counts_as_aid=True, implied_program_families=["summer"], payer="", decided_at=""
    )
    repo = _mapping_repo(source, _FUND_A)
    repo.fetch_sources = AsyncMock(return_value=[source])
    service, spy = _service(repo)

    await service.map_source_grantor(SOURCE_ID, _mapping("community_fund_a"), ACTOR)

    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.action, terms.year, terms.entity_id) == ("create", 2017, "community_fund_a:2017")
    assert terms.data is not None
    assert (terms.data["year"], terms.data["program_families"]) == (2017, ["summer"])


@pytest.mark.asyncio
async def test_classifying_a_line_onto_a_fund_with_no_terms_writes_its_first_row_at_the_base_year() -> None:
    source = _source(grantor_key="community_fund_a", payer="", decided_at="")
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=source)
    repo.fetch_sources = AsyncMock(return_value=[source])
    service, spy = _service(repo)

    await service.classify_source(
        SOURCE_ID, _classification(funder_type="outside", counts_as_aid=True, implied_program_families=["quest"]), ACTOR
    )

    terms = _terms_writes(spy)["community_fund_a"]
    assert (terms.action, terms.year) == ("create", 2017)
    assert terms.data is not None
    assert terms.data["program_families"] == ["quest"]


# --- a line edit moves only the fund settings it changes (controller ruling on #3425) --------------------------------


@pytest.mark.asyncio
async def test_an_unrelated_classify_leaves_a_past_seasons_group_out_of_the_current_season() -> None:
    """The state a past-season Set a Group leaves: one line's families changed, the fund's 2025 row carries the new
    union, and the current season (2026) is pinned to the old families. Classifying a DIFFERENT line of the fund on a
    field that moves no families (its name) must not re-derive the families from every line, which would carry the
    past season's group into the current season and move its changed_at."""
    regrouped = _source(
        source_family="other_outside",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["quest"],
        payer="community_fund_a",
    )
    renamed = _source(
        id="src000000000002",
        description_key="regional grant - south",
        source_name="Regional grant",
        source_family="other_outside",
        funder_type="outside",
        counts_as_aid=True,
        grantor_key="community_fund_a",
        implied_program_families=["summer"],
        payer="community_fund_a",
    )
    repo = MagicMock()
    repo.get_source = AsyncMock(return_value=renamed)
    repo.fetch_sources = AsyncMock(return_value=[regrouped, renamed])
    repo.fetch_fund_terms = AsyncMock(
        return_value=[
            _terms_record(2017, program_families=["summer"], id="aft000000002017"),
            _terms_record(2025, program_families=["quest", "summer"], changed_at=NOW_STAMP, id="aft000000002025"),
            _terms_record(2026, program_families=["summer"], id="aft000000002026"),  # the pin
        ]
    )
    service, spy = _service(repo)

    await service.classify_source(
        "src000000000002",
        _classification(source_name="Regional grant (south)", implied_program_families=["summer"]),
        ACTOR,
    )

    assert [w.collection for w in spy.writes] == ["aid_sources"]
