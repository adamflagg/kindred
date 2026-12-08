"""Funding sources (Reports back end, Part C; clean spec §9.4; D88, D100): every outside source with its three facts
and its reporting group, which development and finance set. Fictional sources only."""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest

from api.constants.collections import AID_SOURCES
from api.schemas.financial_aid import SourceChangeOut
from api.schemas.financial_aid_reports import FundingSourceIn
from api.services.financial_aid_development_repository import DevelopmentRepository, GrantorRecord, SourceRecord
from api.services.financial_aid_development_service import (
    FinancialAidDevelopmentService,
    FunderNotFoundError,
    FundingSourceNotFoundError,
)
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_reports_service import ReportsRefusedError
from bunking.financial_aid.change_log import CONFLICT_MESSAGE, AidWrite, AidWriteConflictError
from bunking.pocketbase_batch import BatchRequest, BatchRequestFailedError, BatchResult
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, FakeRules, approved
from tests.unit.api.services.development_fakes import FakeDevelopmentStore
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.reports_fakes import FakeReportsStore

pytestmark = pytest.mark.asyncio

DEVELOPMENT = "development@example.com"
REGIONAL = SourceRecord(
    "src000000000001", "regional grant", "Regional Camp Fund", "outside", False, ("quest", "summer")
)
YEARS_AT_CAMP = SourceRecord("src000000000002", "years at camp", "Years-at-Camp Grant", "incentive", True, ())
CAMP = SourceRecord("src000000000003", "camp fa", "Camp aid", "camp", False, ())
SPLIT = SourceRecord("src000000000004", "two groups", "Two-Group Fund", "outside", False, ("family_camp", "summer"))
NARROW = SourceRecord("src000000000005", "summer only", "Summer-Only Fund", "outside", False, ("summer",))


def _service(development: FakeDevelopmentStore) -> FinancialAidDevelopmentService:
    async def rows(year: int) -> Sequence[RegisterRow]:
        return []

    return FinancialAidDevelopmentService(
        FakeDecisionsStore(),
        FakeRules(approved(intake_rules())),
        rows,
        development,
        FakeReportsStore(),
        clock=lambda: datetime(2027, 4, 1, 17, 0, tzinfo=UTC),
    )


def _store() -> FakeDevelopmentStore:
    return FakeDevelopmentStore(source_rows=[REGIONAL, YEARS_AT_CAMP, CAMP, SPLIT])


async def test_the_list_holds_outside_sources_with_their_group_and_facts() -> None:
    """D100: one registry, two views; the camp's own aid is not a funding source."""
    out = await _service(_store()).funding_sources(YEAR)
    assert [(s.name, s.group, s.group_label, s.needs_group, s.incentive) for s in out.sources] == [
        ("Regional Camp Fund", "camp_pool", "Camp", False, False),
        ("Two-Group Fund", None, "several groups", False, False),
        ("Years-at-Camp Grant", None, "", True, True),
    ]
    assert [g.key for g in out.groups] == ["camp_pool", "weekend_pool", "bmitzvah_pool"]


async def test_each_group_names_the_program_families_its_pool_funds() -> None:
    """Final UX (money-funders.html, owner 10-09 star 19, rev1): Edit... picks pools, not program families, and its
    "Covers: Summer, Quest, Teen" line names what each pool covers. The families are the ones the season's rules
    send to the pool (`by_family`), the same set Set a Group... writes for it; none for a pool no session reaches."""
    out = await _service(_store()).funding_sources(YEAR)
    found = {g.key: list(g.families) for g in out.groups}
    assert found["camp_pool"] == ["quest", "summer"]
    for key, families in found.items():
        assert families == sorted(families), key
    stored = {f for g in out.groups for f in g.families}
    assert stored <= {"summer", "quest", "teen", "bmitzvah", "family_camp", "adult_weekend"}


async def test_setting_a_group_stores_the_program_families_that_pool_funds_with_one_logged_write() -> None:
    store = _store()
    out = await _service(store).save_funding_source(
        YEAR,
        YEARS_AT_CAMP.id,
        FundingSourceIn(group="camp_pool", incentive=True, note="set by development"),
        actor=DEVELOPMENT,
    )
    assert (out.group, out.needs_group, out.families) == ("camp_pool", False, ["quest", "summer"])
    [write] = _line_writes(store)
    assert (write.collection, write.action, write.log_action) == (AID_SOURCES, "update", "funding_source")
    assert write.data == {"implied_program_families": ["quest", "summer"]}
    assert store.log[-1]["reason"] == "set by development"


async def test_the_incentive_flag_is_d88s_and_never_the_funder_type() -> None:
    store = _store()
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    assert (out.incentive, out.funder_type) == (True, "outside")
    [write] = _line_writes(store)
    assert write.data == {"incentive": True}


@pytest.mark.parametrize(
    ("source", "group"), [(NARROW, "camp_pool"), (SPLIT, None)], ids=["narrower-than-its-pool", "several-groups"]
)
async def test_an_incentive_only_change_never_rewrites_the_program_families(
    source: SourceRecord, group: str | None
) -> None:
    """Plan review I5: finance's narrower program setting (D100: "specific programs within them") and a source over
    several groups keep their families when only the flag changes; they drive Go's household-level tie-break."""
    store = FakeDevelopmentStore(source_rows=[source])
    out = await _service(store).save_funding_source(
        YEAR, source.id, FundingSourceIn(group=group, incentive=True), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert write.data == {"incentive": True}
    assert out.families == list(source.implied_program_families)


async def test_nothing_changed_writes_nothing() -> None:
    """A no-op never reaches 4a's change_row."""
    store = _store()
    await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(group="camp_pool", incentive=False), actor=DEVELOPMENT
    )
    assert store.operations == []


@pytest.mark.parametrize(
    ("source_id", "group", "error", "says"),
    [
        (CAMP.id, "camp_pool", ReportsRefusedError, "Only an outside source"),
        (REGIONAL.id, "nowhere", ReportsRefusedError, "budget pools"),
        ("src000000000099", "camp_pool", FundingSourceNotFoundError, "No aid source"),
    ],
)
async def test_refusals(source_id: str, group: str, error: type[Exception], says: str) -> None:
    store = _store()
    with pytest.raises(error, match=says):
        await _service(store).save_funding_source(
            YEAR, source_id, FundingSourceIn(group=group, incentive=False), actor=DEVELOPMENT
        )
    assert store.operations == []


FUND = GrantorRecord("regional_fund", "Regional Camp Fund", retired=False)
OLD_FUND = GrantorRecord("old_fund", "Old Valley Fund", retired=True)
SPRING = SourceRecord(
    "src000000000006",
    "regional grant 2",
    "Regional Camp Fund (spring)",
    "outside",
    False,
    ("quest", "summer"),
    "regional_fund",
)
MYSTERY = SourceRecord("src000000000007", "mystery fund", "Mystery Fund", "unknown", False, ())


def _line_writes(store: FakeDevelopmentStore) -> list[AidWrite]:
    """The one operation's description writes. Since who-pays PR 1 its fund's season terms ride in the same
    operation (asserted by the who-pays tests at the end of this file)."""
    [operation] = store.operations
    return [w for w in operation if w.collection == AID_SOURCES]


def _by_funder() -> FakeDevelopmentStore:
    return FakeDevelopmentStore(
        source_rows=[
            replace(REGIONAL, grantor_key="regional_fund"),
            SPRING,
            replace(SPLIT, grantor_key="old_fund"),
            YEARS_AT_CAMP,
            CAMP,
        ],
        grantor_rows=[FUND, OLD_FUND],
    )


async def test_rows_group_a_funders_descriptions_and_list_the_camps_own_read_only() -> None:
    """D159: one row per funder where the grantor directory groups descriptions (a retired grantor still names its
    row), else one per description; the camp's own sources last, read-only."""
    out = await _service(_by_funder()).funding_sources(YEAR)
    assert [(r.kind, r.name, r.retired, r.editable, len(r.descriptions)) for r in out.rows] == [
        ("funder", "Old Valley Fund", True, True, 1),
        ("funder", "Regional Camp Fund", False, True, 2),
        ("description", "Years-at-Camp Grant", False, True, 1),
        ("description", "Camp aid", False, False, 1),
    ]
    regional = out.rows[1]
    assert (regional.grantor_key, regional.group, regional.group_label, regional.incentive) == (
        "regional_fund",
        "camp_pool",
        "Camp",
        False,
    )
    assert out.rows[3].descriptions[0].funder_type == "camp"
    # the per-description edit list is unchanged: outside sources only
    assert [s.name for s in out.sources] == [
        "Regional Camp Fund",
        "Regional Camp Fund (spring)",
        "Two-Group Fund",
        "Years-at-Camp Grant",
    ]
    assert out.group_change_warning == "Changing this re-places household-level lines on the next ledger sync."


async def test_an_unclassified_source_is_listed_read_only_under_its_own_section_not_hidden() -> None:
    """N3 (owner 2026-10-02): a funder type of unknown is shown to development so staff can fix the classification;
    it is neither editable here nor part of the per-description edit list."""
    store = _by_funder()
    store.source_rows.append(MYSTERY)
    out = await _service(store).funding_sources(YEAR)
    assert [(r.name, r.section, r.editable) for r in out.rows] == [
        ("Old Valley Fund", "outside", True),
        ("Regional Camp Fund", "outside", True),
        ("Years-at-Camp Grant", "outside", True),
        ("Mystery Fund", "unclassified", False),
        ("Camp aid", "camp", False),
    ]
    assert out.rows[3].descriptions[0].funder_type == "unknown"
    assert "Mystery Fund" not in [s.name for s in out.sources]


async def test_an_unclassified_source_cannot_be_saved_here_and_the_refusal_says_to_classify_it() -> None:
    """N3: the group and incentive save is for outside sources; the classification fix is the Sources route's."""
    with pytest.raises(ReportsRefusedError, match="classif"):
        await _service(FakeDevelopmentStore(source_rows=[MYSTERY])).save_funding_source(
            YEAR, MYSTERY.id, FundingSourceIn(group="camp_pool", incentive=False), actor=DEVELOPMENT
        )


async def test_a_group_change_says_it_re_places_on_tonights_sync_and_a_flag_change_does_not() -> None:
    """D43 / D159: the dialog warns before; the save says whether the families (Go's tie-break input) changed."""
    moved = await _service(_store()).save_funding_source(
        YEAR, YEARS_AT_CAMP.id, FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    assert moved.families_changed is True
    flagged = await _service(_store()).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    assert flagged.families_changed is False


async def test_a_funder_row_saves_its_descriptions_in_one_logged_operation() -> None:
    """Decision 48: one operation; each description writes only what changed (Decision 43)."""
    store = _by_funder()
    out = await _service(store).save_funder(
        YEAR,
        "regional_fund",
        FundingSourceIn(group="camp_pool", incentive=True, note="flagged by development"),
        actor=DEVELOPMENT,
    )
    operation = _line_writes(store)
    assert sorted(str(w.record_id) for w in operation) == [REGIONAL.id, SPRING.id]
    assert all(w.data == {"incentive": True} for w in operation)  # the group as shown: families kept
    assert (out.kind, out.incentive, out.families_changed) == ("funder", True, False)
    assert store.log[-1]["reason"] == "flagged by development"


async def test_a_several_groups_row_keeps_its_families_when_only_the_flag_changes() -> None:
    """A row shown as "several groups" saved with no group must not clear its descriptions' families."""
    store = FakeDevelopmentStore(
        source_rows=[replace(SPLIT, grantor_key="regional_fund"), replace(NARROW, grantor_key="regional_fund")],
        grantor_rows=[FUND],
    )
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn(group=None, incentive=True), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert all(w.data == {"incentive": True} for w in operation)


async def test_an_unknown_or_empty_funder_is_not_found() -> None:
    with pytest.raises(FunderNotFoundError, match="No funder"):
        await _service(_by_funder()).save_funder(
            YEAR, "nobody", FundingSourceIn(group="camp_pool", incentive=False), actor=DEVELOPMENT
        )


async def test_a_funder_whose_descriptions_are_unclassified_is_not_a_funder_to_save() -> None:
    """N3: unclassified sources are listed read-only; a funder save finds only outside descriptions, so it cannot
    touch them (the classification fix is the Sources route's)."""
    store = FakeDevelopmentStore(source_rows=[replace(MYSTERY, grantor_key="regional_fund")], grantor_rows=[FUND])
    with pytest.raises(FunderNotFoundError):
        await _service(store).save_funder(
            YEAR, "regional_fund", FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
        )
    assert store.operations == []


def _mixed_funder() -> FakeDevelopmentStore:
    """One funder with an incentive description and a need-based one."""
    return FakeDevelopmentStore(
        source_rows=[
            replace(REGIONAL, grantor_key="regional_fund", incentive=True),
            replace(SPRING, incentive=False),
        ],
        grantor_rows=[FUND],
    )


async def test_a_group_only_funder_save_leaves_each_descriptions_incentive_flag() -> None:
    """Omitting incentive keeps each description's own flag: a mixed funder's lines are not flattened. The row shows
    the fund's ONE label for the season (who-pays spec §5: incentive is the fund's terms); its lines disagreeing, the
    dual write leaves it as the season read it, need-based."""
    store = _mixed_funder()
    out = await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn(group="weekend_pool"), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert all("incentive" not in (w.data or {}) for w in operation)
    assert all("implied_program_families" in (w.data or {}) for w in operation)
    assert out.incentive is False  # the fund's label: a fund is never mixed within a season


async def test_an_incentive_flag_on_the_funder_sets_every_description() -> None:
    store = _mixed_funder()
    out = await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert [str(w.record_id) for w in operation] == [SPRING.id]  # the flagged one is already True: no write
    assert all((w.data or {}).get("incentive") is True for w in operation)
    assert out.incentive is True


async def test_a_funder_save_that_changes_nothing_writes_nothing() -> None:
    store = _mixed_funder()
    await _service(store).save_funder(YEAR, "regional_fund", FundingSourceIn(group="camp_pool"), actor=DEVELOPMENT)
    assert store.operations == []


async def test_the_per_source_save_with_incentive_omitted_keeps_the_flag() -> None:
    store = FakeDevelopmentStore(source_rows=[replace(REGIONAL, incentive=True)])
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(group="weekend_pool"), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert "incentive" not in (write.data or {})
    assert out.incentive is True


# --- group: absent keeps, explicit null clears, a value sets (the same three-way rule as incentive) ---------------


async def test_a_source_save_without_a_group_keeps_its_families_and_sets_the_incentive() -> None:
    store = FakeDevelopmentStore(source_rows=[REGIONAL])
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn.model_validate({"incentive": True}), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert write.data == {"incentive": True}
    assert out.families == ["quest", "summer"]
    assert out.group == "camp_pool"


async def test_a_source_save_with_an_explicit_null_group_clears_the_families() -> None:
    store = FakeDevelopmentStore(source_rows=[REGIONAL])
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn.model_validate({"group": None}), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert write.data == {"implied_program_families": []}
    assert (out.group, out.needs_group) == (None, True)


async def test_a_source_save_with_a_group_value_sets_it() -> None:
    store = FakeDevelopmentStore(source_rows=[REGIONAL])
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn.model_validate({"group": "weekend_pool"}), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert set(write.data or {}) == {"implied_program_families"}
    assert out.group == "weekend_pool"


async def test_a_source_save_with_only_a_note_writes_nothing_and_logs_nothing() -> None:
    store = FakeDevelopmentStore(source_rows=[REGIONAL])
    await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn.model_validate({"note": "just a note"}), actor=DEVELOPMENT
    )
    assert store.operations == []
    assert store.log == []


def _single_group_funder() -> FakeDevelopmentStore:
    return FakeDevelopmentStore(
        source_rows=[
            replace(REGIONAL, grantor_key="regional_fund"),
            replace(SPRING, implied_program_families=("summer",)),
        ],
        grantor_rows=[FUND],
    )


async def test_a_funder_save_without_a_group_keeps_every_descriptions_families() -> None:
    store = _single_group_funder()
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn.model_validate({"incentive": True}), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert operation
    assert all(set(w.data or {}) == {"incentive"} for w in operation)


async def test_a_funder_save_with_an_explicit_null_group_clears_every_description() -> None:
    store = _single_group_funder()
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn.model_validate({"group": None}), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert all((w.data or {}).get("implied_program_families") == [] for w in operation)


async def test_a_funder_save_with_a_group_value_sets_it() -> None:
    store = _single_group_funder()
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn.model_validate({"group": "weekend_pool"}), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert all("implied_program_families" in (w.data or {}) for w in operation)


async def test_a_funder_save_with_only_a_note_writes_nothing_and_logs_nothing() -> None:
    store = _single_group_funder()
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn.model_validate({"note": "n"}), actor=DEVELOPMENT
    )
    assert store.operations == []
    assert store.log == []


# --- the season's lines and the last change (slice 4 ask 5, with slice 3 ask 2), and needs_group ---------------


def _posting(source_key: str, amount: float, effective: str = "") -> SimpleNamespace:
    """A live aid_postings row: an aid line posts negative; `effective` is the description after a reclassifying override."""
    return SimpleNamespace(source_key=source_key, effective_source_key=effective or source_key, amount=amount)


def _logged(source_id: str, log_id: str, actor: str, reason: str, created: str) -> SimpleNamespace:
    return SimpleNamespace(id=log_id, entity_id=source_id, actor=actor, reason=reason, created=created)


async def test_a_description_counts_the_lines_reclassified_onto_it_and_carries_its_last_change() -> None:
    store = _store()
    store.posting_rows = [
        _posting(
            "camp fa", -300.0, effective="regional grant"
        ),  # reclassified: the grant's description classifies it now
        _posting("regional grant", -200.0),
    ]
    store.change_rows = [
        _logged(REGIONAL.id, "log000000000001", DEVELOPMENT, "Funds the camp pool", "2027-02-10 10:00:00.000Z")
    ]
    out = await _service(store).funding_sources(YEAR)
    regional = next(s for s in out.sources if s.source_id == REGIONAL.id)
    assert (regional.lines, regional.amount) == (2, 500.0)
    assert regional.last_change == SourceChangeOut(
        by=DEVELOPMENT, at=datetime(2027, 2, 10, 10, 0, tzinfo=UTC), note="Funds the camp pool"
    )
    quiet = next(s for s in out.sources if s.source_id == YEARS_AT_CAMP.id)
    assert (quiet.lines, quiet.amount, quiet.last_change) == (0, 0.0, None)  # no line, never edited in the app


async def test_a_funder_row_sums_its_descriptions_lines_and_takes_the_later_change() -> None:
    """D159: the funder row stands for REGIONAL and SPRING together. Its lines and dollars are theirs summed, and its
    last change the later of theirs, whichever description it was made on."""
    store = _by_funder()
    store.posting_rows = [
        _posting("regional grant", -300.25),
        _posting("regional grant 2", -200.0),
        _posting("regional grant 2", -100.0),
    ]
    store.change_rows = [
        _logged(REGIONAL.id, "log000000000001", DEVELOPMENT, "First grouping", "2027-01-05 10:00:00.000Z"),
        _logged(SPRING.id, "log000000000002", "finance@example.com", "Later regrouping", "2027-02-10 10:00:00.000Z"),
    ]
    out = await _service(store).funding_sources(YEAR)
    row = next(r for r in out.rows if r.grantor_key == "regional_fund")
    assert [(d.lines, d.amount) for d in row.descriptions] == [(1, 300.25), (2, 300.0)]
    assert (row.lines, row.amount) == (3, 600.25)  # summed as Decimals, rounded once
    assert row.last_change == SourceChangeOut(
        by="finance@example.com", at=datetime(2027, 2, 10, 10, 0, tzinfo=UTC), note="Later regrouping"
    )


async def test_a_save_echo_leaves_the_season_facts_unset() -> None:
    """Only the list read counts the season; the PUT's answer carries the record's own facts and the screen re-reads."""
    store = _store()
    store.posting_rows = [_posting("regional grant", -200.0)]
    store.change_rows = [_logged(REGIONAL.id, "log000000000001", DEVELOPMENT, "First", "2027-01-05 10:00:00.000Z")]
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(group="weekend_pool", incentive=False), actor=DEVELOPMENT
    )
    assert (out.lines, out.amount, out.last_change) == (None, None, None)


async def test_the_camps_own_and_unclassified_rows_never_need_a_group() -> None:
    """D100's needs-a-group is an outside or incentive source with no group: the ledger's own rule, which the Sources
    chip and Today share. #2967 set it to `not families` for every section, so the camp's own rows read True."""
    store = _by_funder()
    store.source_rows.append(MYSTERY)
    out = await _service(store).funding_sources(YEAR)
    by_section = {r.section: r.needs_group for r in out.rows if r.section != "outside"}
    assert by_section == {"camp": False, "unclassified": False}
    assert next(r for r in out.rows if r.name == "Years-at-Camp Grant").needs_group is True  # outside, no group


def _vanished(pb: object, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
    raise BatchRequestFailedError(
        index=0, total=len(requests), request=requests[0], status=404, message="gone", field_errors={}, response=None
    )


async def test_a_funding_sources_write_that_lost_a_race_is_a_conflict_not_a_500() -> None:
    """DevelopmentRepository.commit let a refused batch through as BatchRequestFailedError: a 500. _reports_http already
    maps AidWriteConflictError to 409."""
    write = AidWrite(
        collection=AID_SOURCES,
        action="update",
        year=YEAR,
        record_id=REGIONAL.id,
        before={"implied_program_families": ["quest", "summer"]},
        data={"implied_program_families": ["summer"]},
    )
    with patch("bunking.financial_aid.change_log.send_batch", side_effect=_vanished):
        with pytest.raises(AidWriteConflictError) as refused:
            await DevelopmentRepository(MagicMock()).commit([write], actor=DEVELOPMENT)
    assert (refused.value.collection, refused.value.record_id, str(refused.value)) == (
        AID_SOURCES,
        REGIONAL.id,
        CONFLICT_MESSAGE,
    )


# --- Set a Group... as a multi-select (final UX, owner-approved mock option A): `groups` ------------------------------


async def _pool_families(key: str) -> list[str]:
    out = await _service(_store()).funding_sources(YEAR)
    return next(list(g.families) for g in out.groups if g.key == key)


async def test_two_picked_pools_store_the_union_of_the_families_each_funds() -> None:
    camp, weekend = await _pool_families("camp_pool"), await _pool_families("weekend_pool")
    assert camp
    assert weekend
    store = _store()
    out = await _service(store).save_funding_source(
        YEAR, YEARS_AT_CAMP.id, FundingSourceIn(groups=["weekend_pool", "camp_pool"]), actor=DEVELOPMENT
    )
    union = sorted({*camp, *weekend})
    assert out.families == union
    assert (out.group, out.group_label, out.needs_group, out.families_changed) == (None, "several groups", False, True)
    [write] = _line_writes(store)
    assert write.data == {"implied_program_families": union}


@pytest.mark.parametrize("cleared", [[], None], ids=["empty-list", "null"])
async def test_groups_empty_or_null_clears_the_families(cleared: list[str] | None) -> None:
    store = _store()
    out = await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(groups=cleared), actor=DEVELOPMENT
    )
    assert (out.families, out.needs_group) == ([], True)
    [write] = _line_writes(store)
    assert write.data == {"implied_program_families": []}


async def test_an_unknown_pool_in_groups_is_refused() -> None:
    store = _store()
    with pytest.raises(ReportsRefusedError, match="budget pools"):
        await _service(store).save_funding_source(
            YEAR, REGIONAL.id, FundingSourceIn(groups=["camp_pool", "nowhere"]), actor=DEVELOPMENT
        )
    assert store.operations == []


async def test_a_picked_pool_no_program_funds_is_refused() -> None:
    """A pool the rules list but no program reaches has no families to point the source at (as `group` is today)."""
    store = _store()
    service = _service(store)
    real = await service._season_grouping(YEAR)
    hollow = replace(real, by_family={f: p for f, p in real.by_family.items() if p != "bmitzvah_pool"})
    with (
        patch.object(service, "_season_grouping", return_value=hollow),
        pytest.raises(ReportsRefusedError, match="No program"),
    ):
        await service.save_funding_source(
            YEAR, REGIONAL.id, FundingSourceIn(groups=["camp_pool", "bmitzvah_pool"]), actor=DEVELOPMENT
        )
    assert store.operations == []


async def test_groups_equal_to_the_pools_it_reaches_now_keep_the_narrower_families() -> None:
    """Finance's narrower setting (D100) survives a save that picks exactly the pools the source reaches now."""
    store = FakeDevelopmentStore(source_rows=[NARROW])
    out = await _service(store).save_funding_source(
        YEAR, NARROW.id, FundingSourceIn(groups=["camp_pool"], incentive=True), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert write.data == {"incentive": True}
    assert out.families == ["summer"]


async def test_groups_equal_to_the_several_pools_it_reaches_now_keep_its_families() -> None:
    store = FakeDevelopmentStore(source_rows=[SPLIT])
    await _service(store).save_funding_source(
        YEAR, SPLIT.id, FundingSourceIn(groups=["camp_pool", "weekend_pool"], incentive=True), actor=DEVELOPMENT
    )
    [write] = _line_writes(store)
    assert write.data == {"incentive": True}


async def test_a_funder_row_keeps_families_when_groups_equal_the_one_set_every_member_reaches() -> None:
    store = FakeDevelopmentStore(
        source_rows=[replace(REGIONAL, grantor_key="regional_fund"), SPRING], grantor_rows=[FUND]
    )
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn(groups=["camp_pool"], incentive=True), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert all(w.data == {"incentive": True} for w in operation)


async def test_a_funder_row_writes_the_union_of_the_picked_pools_to_every_member() -> None:
    camp, weekend = await _pool_families("camp_pool"), await _pool_families("weekend_pool")
    store = FakeDevelopmentStore(
        source_rows=[replace(REGIONAL, grantor_key="regional_fund"), SPRING], grantor_rows=[FUND]
    )
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn(groups=["camp_pool", "weekend_pool"]), actor=DEVELOPMENT
    )
    operation = _line_writes(store)
    assert {tuple((w.data or {})["implied_program_families"]) for w in operation} == {tuple(sorted({*camp, *weekend}))}


async def test_sending_both_group_and_groups_is_a_422() -> None:
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="group"):
        FundingSourceIn(group="camp_pool", groups=["camp_pool"])
    with pytest.raises(ValidationError, match="group"):
        FundingSourceIn(group=None, groups=[])
    with pytest.raises(ValidationError):
        FundingSourceIn(groups=["x" * 61])
    with pytest.raises(ValidationError):
        FundingSourceIn(groups=["a"] * 25)


# --- who pays: Set a Group also writes the fund's season terms (who-pays PR 1, dual write) --------------------------

FUND_A = GrantorRecord("community_fund_a", "Community Fund A", retired=False)


def _terms_record(year: int, fund: str = "community_fund_a", **kw: object) -> SimpleNamespace:
    base: dict[str, object] = {
        "id": f"aft-{fund}-{year}",
        "fund_key": fund,
        "year": year,
        "side": "outside",
        "by_request": False,
        "program_families": [],
        "incentive": False,
        "pays_after_camp_aid": False,
        "aid_form_question": "",
        "changed_at": "2024-03-01 12:00:00.000Z",
    }
    base.update(kw)
    return SimpleNamespace(**base)


def _split(operation: Sequence[AidWrite]) -> tuple[list[AidWrite], list[AidWrite]]:
    return (
        [w for w in operation if w.collection == AID_SOURCES],
        [w for w in operation if w.collection == "aid_fund_terms"],
    )


async def test_set_group_writes_the_current_season_terms() -> None:
    """The group (as the families that season's pool funds) and the incentive flag go onto the fund's terms for the
    season edited, in the same operation as the line, whose implied_program_families is still written as today."""
    store = FakeDevelopmentStore(
        source_rows=[replace(YEARS_AT_CAMP, grantor_key="community_fund_a", incentive=False)],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017)],
    )
    await _service(store).save_funding_source(
        YEAR, YEARS_AT_CAMP.id, FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    [operation] = store.operations
    [line], [terms] = _split(operation)
    assert line.data == {"implied_program_families": ["quest", "summer"], "incentive": True}
    assert (terms.action, terms.year, terms.entity_id) == ("create", YEAR, f"community_fund_a:{YEAR}")
    assert terms.data is not None
    assert (terms.data["program_families"], terms.data["incentive"], terms.data["side"]) == (
        ["quest", "summer"],
        True,
        "outside",
    )


async def test_a_group_set_in_an_earlier_season_pins_the_current_one() -> None:
    """An edit to one season never changes another: the current season, which was inheriting the 2017 row, is pinned
    to the old values first, in the same operation."""
    store = FakeDevelopmentStore(
        source_rows=[replace(YEARS_AT_CAMP, grantor_key="community_fund_a")],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017)],
        season=YEAR + 1,
    )
    await _service(store).save_funding_source(
        YEAR, YEARS_AT_CAMP.id, FundingSourceIn(group="camp_pool"), actor=DEVELOPMENT
    )
    [operation] = store.operations
    _, terms = _split(operation)
    assert [(t.year, t.log_action) for t in terms] == [(YEAR + 1, "pin"), (YEAR, None)]
    assert terms[0].data is not None
    assert terms[0].data["program_families"] == []


async def test_save_funder_writes_terms_once_not_per_line() -> None:
    store = _by_funder()
    store.terms_rows = [_terms_record(2017, fund="regional_fund", program_families=["quest", "summer"])]
    await _service(store).save_funder(
        YEAR, "regional_fund", FundingSourceIn(group="weekend_pool", incentive=True), actor=DEVELOPMENT
    )
    [operation] = store.operations
    lines, terms = _split(operation)
    assert sorted(str(w.record_id) for w in lines) == [REGIONAL.id, SPRING.id]
    [written] = terms
    assert written.year == YEAR
    assert written.data is not None
    families = {tuple(w.data["implied_program_families"]) for w in lines if w.data is not None}
    assert [written.data["program_families"]] == [list(f) for f in families]
    assert written.data["incentive"] is True


async def test_a_line_that_does_not_count_adds_nothing_to_its_funds_families() -> None:
    """As the backfill: only the lines that pay through the fund (counted as aid) vote on its program families."""
    declined = replace(NARROW, grantor_key="community_fund_a", counts_as_aid=False)
    store = FakeDevelopmentStore(
        source_rows=[replace(YEARS_AT_CAMP, grantor_key="community_fund_a"), declined],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017)],
    )
    await _service(store).save_funder(YEAR, "community_fund_a", FundingSourceIn(group="camp_pool"), actor=DEVELOPMENT)
    [operation] = store.operations
    _, [terms] = _split(operation)
    assert terms.data is not None
    assert terms.data["program_families"] == ["quest", "summer"]


async def test_a_save_whose_lines_change_while_the_funds_terms_already_agree_writes_no_terms() -> None:
    """The fund already pays for the group asked, in the season the screen shows: the save matches what it shows,
    so nothing is written, not even the description whose own old families differ (coordinator ruling on who-pays
    PR 2, fix round 1: "changed" is decided against the season's terms). Before that ruling the line alone was
    written here."""
    store = FakeDevelopmentStore(
        source_rows=[
            replace(NARROW, grantor_key="community_fund_a", implied_program_families=()),
            replace(REGIONAL, grantor_key="community_fund_a"),
        ],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017, program_families=["quest", "summer"])],
    )
    await _service(store).save_funding_source(YEAR, NARROW.id, FundingSourceIn(group="camp_pool"), actor=DEVELOPMENT)
    assert store.operations == []


async def test_set_group_keeps_the_funds_form_question() -> None:
    """A group edit changes the fund's families, never the aid form question its lines answer: the question is
    re-derived only when a line's source_family or fund changes, so a fund whose line answers the synagogue question
    never loses it to a group edit."""
    store = FakeDevelopmentStore(
        source_rows=[replace(REGIONAL, grantor_key="community_fund_a", source_family="synagogue_federation")],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017, program_families=["quest", "summer"], aid_form_question="synagogue")],
    )
    await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(group="weekend_pool", incentive=True), actor=DEVELOPMENT
    )
    [operation] = store.operations
    _, [terms] = _split(operation)
    assert terms.data is not None
    assert terms.data["program_families"] != ["quest", "summer"]
    assert terms.data["aid_form_question"] == "synagogue"


async def test_set_a_group_waits_for_the_seasons_lock() -> None:
    """Set a Group re-derives its fund's terms for the season from every line, so it reads, derives and commits under
    that season's lock, with every other writer of them: nothing commits while another holds it."""
    store = _store()
    lock = season_lock(YEAR)
    await lock.acquire()
    task = asyncio.create_task(
        _service(store).save_funding_source(
            YEAR, YEARS_AT_CAMP.id, FundingSourceIn(group="camp_pool", note="set by development"), actor=DEVELOPMENT
        )
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert store.operations == []
    lock.release()
    await task
    assert len(store.operations) == 1


async def test_set_a_group_for_a_past_season_waits_for_the_current_seasons_lock() -> None:
    """Set a Group writes a line that spans seasons, as classify and map do under the CURRENT season's lock, and
    re-derives its fund's terms from every line: a past-season edit holding only its own season's lock could read the
    line before a concurrent remap committed, and leave both funds' terms derived from stale lines (CodeRabbit on
    #3425). So every writer of a line or a fund's terms shares the current season's lock."""
    store = FakeDevelopmentStore(
        source_rows=[replace(YEARS_AT_CAMP, grantor_key="community_fund_a")],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017)],
        season=YEAR + 1,
    )
    lock = season_lock(YEAR + 1)
    await lock.acquire()
    task = asyncio.create_task(
        _service(store).save_funding_source(
            YEAR, YEARS_AT_CAMP.id, FundingSourceIn(group="camp_pool", note="set by development"), actor=DEVELOPMENT
        )
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert store.operations == []
    lock.release()
    await task
    assert len(store.operations) == 1


async def test_a_funder_row_save_for_a_past_season_waits_for_the_current_seasons_lock() -> None:
    store = _by_funder()
    store.season = YEAR + 1
    lock = season_lock(YEAR + 1)
    await lock.acquire()
    task = asyncio.create_task(
        _service(store).save_funder(
            YEAR, "regional_fund", FundingSourceIn(group="camp_pool", incentive=True, note="flagged"), actor=DEVELOPMENT
        )
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert store.operations == []
    lock.release()
    await task
    assert len(store.operations) == 1


async def test_a_funder_row_save_waits_for_the_seasons_lock() -> None:
    store = _by_funder()
    lock = season_lock(YEAR)
    await lock.acquire()
    task = asyncio.create_task(
        _service(store).save_funder(
            YEAR, "regional_fund", FundingSourceIn(group="camp_pool", incentive=True, note="flagged"), actor=DEVELOPMENT
        )
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert store.operations == []
    lock.release()
    await task
    assert len(store.operations) == 1


# --- a line edit moves only the fund settings it changes (controller ruling on #3425) --------------------------------

OLD_TERMS_STAMP = "2024-03-01 12:00:00.000Z"


def _current_row(store: FakeDevelopmentStore, year: int) -> Any:
    [row] = [r for r in store.terms_rows if r.fund_key == "community_fund_a" and int(r.year) == year]
    return row


async def test_an_incentive_only_save_leaves_the_funds_families_and_changed_at_alone() -> None:
    """A save that changes only the incentive flag sets only the fund's incentive: its program families stay as the
    season reads them, even where its lines' families say otherwise, and changed_at (what "did anything pricing this
    request change" reads) does not move."""
    store = FakeDevelopmentStore(
        source_rows=[
            replace(REGIONAL, grantor_key="community_fund_a"),
            replace(NARROW, grantor_key="community_fund_a"),
        ],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017, program_families=["summer"])],
    )
    await _service(store).save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn.model_validate({"incentive": True}), actor=DEVELOPMENT
    )
    [operation] = store.operations
    [line], [terms] = _split(operation)
    assert line.data == {"incentive": True}
    assert terms.data is not None
    assert (terms.data["program_families"], terms.data["incentive"], terms.data["changed_at"]) == (
        ["summer"],
        True,
        OLD_TERMS_STAMP,
    )


async def test_a_later_edit_to_another_line_keeps_a_past_seasons_group_out_of_the_current_season() -> None:
    """Set a Group for a past season pins the current season to the fund's old families. A later edit to a different
    line of the fund that changes no families (here its incentive flag) must not re-derive the families from every
    line and so carry the past season's group into the current one."""
    store = FakeDevelopmentStore(
        source_rows=[
            replace(NARROW, grantor_key="community_fund_a"),
            replace(SPLIT, grantor_key="community_fund_a"),
        ],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017, program_families=["family_camp", "summer"])],
        season=YEAR + 1,
    )
    service = _service(store)
    await service.save_funding_source(YEAR, NARROW.id, FundingSourceIn(group="weekend_pool"), actor=DEVELOPMENT)
    pinned = vars(_current_row(store, YEAR + 1)).copy()
    assert (pinned["program_families"], pinned["changed_at"]) == (["family_camp", "summer"], OLD_TERMS_STAMP)

    await service.save_funding_source(
        YEAR + 1, SPLIT.id, FundingSourceIn.model_validate({"incentive": True}), actor=DEVELOPMENT
    )
    after = vars(_current_row(store, YEAR + 1))
    assert (after["program_families"], after["changed_at"], after["incentive"]) == (
        ["family_camp", "summer"],
        OLD_TERMS_STAMP,
        True,
    )


# --- who pays: the sections, facts and counts read the rule for the season (who-pays PR 2, spec §5, §7) ------------

TOWN = SourceRecord("src000000000021", "town grant", "Town Grant", "camp", False, ())  # stamped camp, paid outside
STAFF = SourceRecord(
    "src000000000022", "staff discount", "Staff Discount", "outside", False, ("summer",), "regional_fund"
)
DECLINED = replace(
    SourceRecord("src000000000023", "gift card", "Gift Card", "outside", False, (), "community_fund_a"),
    counts_as_aid=False,
)


def _who_pays() -> FakeDevelopmentStore:
    """Every line's payer contradicts its stamped funder type: the town grant is paid by an outside fund, the staff
    discount is the camp's own aid, the gift card is decided never aid, the mystery fund undecided."""
    return FakeDevelopmentStore(
        source_rows=[TOWN, STAFF, DECLINED, MYSTERY],
        grantor_rows=[FUND_A, FUND],
        payers={"town grant": "community_fund_a", "staff discount": "own_aid", "gift card": "not_aid"},
        terms_rows=[_terms_record(2017, program_families=["summer"])],
    )


async def test_the_sections_follow_who_pays_not_the_stamped_type() -> None:
    """A description is a funding source when an outside fund pays it in the season, the camp's own when the camp's
    fund does, unclassified while undecided. One decided never aid stays where it was listed before (here, stamped
    outside and naming the fund, in the fund's row): see the never-aid test below."""
    out = await _service(_who_pays()).funding_sources(YEAR)
    assert [(r.kind, r.name, r.section, r.editable) for r in out.rows] == [
        ("funder", "Community Fund A", "outside", True),
        ("description", "Mystery Fund", "unclassified", False),
        ("description", "Staff Discount", "camp", False),
    ]
    assert [d.name for d in out.rows[0].descriptions] == ["Gift Card", "Town Grant"]
    assert [(s.name, s.funder_type) for s in out.sources] == [("Gift Card", "outside"), ("Town Grant", "outside")]
    assert out.rows[2].descriptions[0].funder_type == "camp"


async def test_a_description_shows_its_funds_label_and_group_for_the_season() -> None:
    """The incentive label, the program families and so the group are the fund's terms for the season asked, not the
    description's own fields (who-pays spec §5). Need-based with no group until 2027, incentive for Camp from 2027."""
    store = FakeDevelopmentStore(
        source_rows=[replace(REGIONAL, grantor_key="community_fund_a", implied_program_families=())],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017), _terms_record(YEAR, program_families=["quest", "summer"], incentive=True)],
    )
    shown = {year: (await _service(store).funding_sources(year)).sources[0] for year in (YEAR - 1, YEAR)}
    assert [(s.incentive, s.group, s.families, s.needs_group) for s in shown.values()] == [
        (False, None, [], True),
        (True, "camp_pool", ["quest", "summer"], False),
    ]


async def test_a_line_decided_never_aid_is_counted_nowhere() -> None:
    """The sync now syncs a primary category's lines whatever their payer, so a line decided never aid sits in
    aid_postings: no description counts it, not even one it is reclassified onto. An undecided line still counts on
    its own (unclassified) row, as it always did, and in no fund's."""
    store = _who_pays()
    store.posting_rows = [
        _posting("town grant", -200.0),
        _posting("gift card", -75.0),
        _posting("staff discount", -40.0, effective="gift card"),  # reclassified onto the never-aid description
        _posting("mystery fund", -30.0),
    ]
    out = await _service(store).funding_sources(YEAR)
    counted = {d.name: (d.lines, d.amount) for r in out.rows for d in r.descriptions}
    assert counted == {
        "Town Grant": (1, 200.0),
        "Mystery Fund": (1, 30.0),
        "Staff Discount": (0, 0.0),
        "Gift Card": (0, 0.0),  # listed, as before, counting none of its lines
    }


async def test_a_camp_side_description_is_refused_by_who_pays_not_its_stamped_type() -> None:
    """Only an outside fund's description has a group here: the refusal reads the side of who pays it in the season
    (its fund's terms), so a camp-paid description stamped "outside" is refused and an outside-paid one stamped
    "camp" is saved."""
    store = _who_pays()
    with pytest.raises(ReportsRefusedError, match="Only an outside source"):
        await _service(store).save_funding_source(
            YEAR, STAFF.id, FundingSourceIn(group="weekend_pool"), actor=DEVELOPMENT
        )
    assert store.operations == []
    await _service(store).save_funding_source(YEAR, TOWN.id, FundingSourceIn(group="weekend_pool"), actor=DEVELOPMENT)
    assert [w.record_id for w in _line_writes(store)] == [TOWN.id]


VOUCHER = replace(
    SourceRecord("src000000000024", "camp voucher", "Camp Voucher", "camp", False, ()), counts_as_aid=False
)


async def test_a_description_decided_never_aid_stays_listed_and_saved_as_before() -> None:
    """Coordinator ruling (PR 2 changes no list staff see; staff re-decide a never-aid line on this screen until the
    new tab ships): a description decided never aid is listed where it always was, by its stamped type and grantor,
    with its own facts and its line count (none counted). The one stamped outside saves as before; the one stamped
    camp is refused as before."""
    store = _who_pays()
    store.source_rows.append(VOUCHER)
    out = await _service(store).funding_sources(YEAR)
    shown = {d.name: (r.section, r.kind, d.editable, d.funder_type, d.lines) for r in out.rows for d in r.descriptions}
    assert shown["Gift Card"] == ("outside", "funder", True, "outside", 0)
    assert shown["Camp Voucher"] == ("camp", "description", False, "camp", 0)
    assert "Gift Card" in [s.name for s in out.sources]

    saved = await _service(store).save_funding_source(
        YEAR, DECLINED.id, FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    assert [w.data for w in _line_writes(store)] == [
        {"implied_program_families": ["quest", "summer"], "incentive": True}
    ]
    assert (saved.group, saved.incentive, saved.editable, saved.funder_type) == ("camp_pool", True, True, "outside")
    with pytest.raises(ReportsRefusedError, match="Only an outside source"):
        await _service(store).save_funding_source(
            YEAR, VOUCHER.id, FundingSourceIn(group="camp_pool"), actor=DEVELOPMENT
        )


async def test_a_fund_camp_side_in_the_season_is_refused_as_a_funder() -> None:
    """A fund whose terms put it on the camp's side in the season is not a funding source that season: refused, and
    nothing written. The same fund, outside the season before, is saved for that season."""
    store = FakeDevelopmentStore(
        source_rows=[replace(REGIONAL, grantor_key="community_fund_a")],
        grantor_rows=[FUND_A],
        terms_rows=[
            _terms_record(2017, program_families=["quest", "summer"], id="aftfunda0002017"),
            _terms_record(YEAR, side="camp", id="aftfunda0002027"),
        ],
    )
    with pytest.raises(ReportsRefusedError, match="outside"):
        await _service(store).save_funder(
            YEAR, "community_fund_a", FundingSourceIn(group="weekend_pool"), actor=DEVELOPMENT
        )
    assert store.operations == []
    out = await _service(store).save_funder(
        YEAR - 1, "community_fund_a", FundingSourceIn(incentive=True), actor=DEVELOPMENT
    )
    assert [w.record_id for w in _line_writes(store)] == [REGIONAL.id]
    assert out.incentive is True


# --- a save edits the SEASON the screen shows: changed is decided against that season's terms (fix round 1, ruling i)


def _one_fund() -> FakeDevelopmentStore:
    """Community Fund A pays one description. One 2017 row: need-based, paying for Camp's families. 2027 is current."""
    return FakeDevelopmentStore(
        source_rows=[replace(REGIONAL, grantor_key="community_fund_a")],
        grantor_rows=[FUND_A],
        terms_rows=[_terms_record(2017, program_families=["quest", "summer"], id="aftfunda0002017")],
    )


def _row_in(store: FakeDevelopmentStore, year: int) -> Any:
    [row] = [r for r in store.terms_rows if r.fund_key == "community_fund_a" and int(r.year) == year]
    return row


async def test_a_past_season_save_writes_that_seasons_terms_though_the_line_already_agrees() -> None:
    """(a) After 2027 is saved as incentive, 2026 still shows need-based (it inherits 2017). Ticking incentive there
    writes 2026's terms, though the description's own flag is already set, and the answer shows the tick."""
    store = _one_fund()
    service = _service(store)
    await service.save_funding_source(YEAR, REGIONAL.id, FundingSourceIn(incentive=True), actor=DEVELOPMENT)
    out = await service.save_funding_source(YEAR - 1, REGIONAL.id, FundingSourceIn(incentive=True), actor=DEVELOPMENT)
    assert len(store.operations) == 2
    assert [(w.collection, w.action, w.year) for w in store.operations[1]] == [("aid_fund_terms", "create", YEAR - 1)]
    assert out.incentive is True
    assert (_row_in(store, YEAR - 1).incentive, _row_in(store, YEAR).incentive) == (True, True)


async def test_a_groups_only_past_season_save_keeps_the_label_the_screen_showed() -> None:
    """(b) 2027 is saved to the weekend group as incentive. 2026 still shows Camp, need-based. Moving 2026 to the
    weekend group (groups only) writes 2026's families and leaves its label need-based, as shown, and writes no flag
    onto the description."""
    weekend = await _pool_families("weekend_pool")
    store = _one_fund()
    service = _service(store)
    await service.save_funding_source(
        YEAR, REGIONAL.id, FundingSourceIn(groups=["weekend_pool"], incentive=True), actor=DEVELOPMENT
    )
    out = await service.save_funding_source(
        YEAR - 1, REGIONAL.id, FundingSourceIn(groups=["weekend_pool"]), actor=DEVELOPMENT
    )
    assert len(store.operations) == 2
    assert all("incentive" not in (w.data or {}) for w in store.operations[1] if w.collection == AID_SOURCES)
    past = _row_in(store, YEAR - 1)
    assert (sorted(past.program_families), past.incentive) == (weekend, False)
    assert _row_in(store, YEAR).incentive is True
    assert (out.group, out.incentive, out.families_changed) == ("weekend_pool", False, True)


async def test_a_funder_save_edits_the_season_it_shows() -> None:
    """(c) The funder row's save, as (a) and (b): a 2026 tick writes 2026's terms though the descriptions already
    agree; a groups-only 2026 save keeps the label the row showed."""
    store = _one_fund()
    service = _service(store)
    await service.save_funder(YEAR, "community_fund_a", FundingSourceIn(incentive=True), actor=DEVELOPMENT)
    ticked = await service.save_funder(YEAR - 1, "community_fund_a", FundingSourceIn(incentive=True), actor=DEVELOPMENT)
    assert [(w.collection, w.year) for w in store.operations[1]] == [("aid_fund_terms", YEAR - 1)]
    assert ticked.incentive is True

    weekend = await _pool_families("weekend_pool")
    store = _one_fund()
    service = _service(store)
    await service.save_funder(
        YEAR, "community_fund_a", FundingSourceIn(groups=["weekend_pool"], incentive=True), actor=DEVELOPMENT
    )
    moved = await service.save_funder(
        YEAR - 1, "community_fund_a", FundingSourceIn(groups=["weekend_pool"]), actor=DEVELOPMENT
    )
    assert len(store.operations) == 2
    assert all("incentive" not in (w.data or {}) for w in store.operations[1] if w.collection == AID_SOURCES)
    past = _row_in(store, YEAR - 1)
    assert (sorted(past.program_families), past.incentive) == (weekend, False)
    assert (moved.group, moved.incentive) == ("weekend_pool", False)


async def test_a_save_that_matches_the_season_writes_nothing_though_the_line_differs() -> None:
    """(d) The season shows Camp, incentive (its fund's terms). A save of exactly that writes nothing, though the
    description's own old fields (Summer only, need-based) differ: nothing the screen shows changes."""

    def store() -> FakeDevelopmentStore:
        return FakeDevelopmentStore(
            source_rows=[replace(NARROW, grantor_key="community_fund_a")],
            grantor_rows=[FUND_A],
            terms_rows=[
                _terms_record(2017, program_families=["quest", "summer"], incentive=True, id="aftfunda0002017")
            ],
        )

    one = store()
    out = await _service(one).save_funding_source(
        YEAR, NARROW.id, FundingSourceIn(group="camp_pool", incentive=True), actor=DEVELOPMENT
    )
    assert one.operations == []
    assert (out.group, out.incentive, out.families_changed) == ("camp_pool", True, False)

    row = store()
    saved = await _service(row).save_funder(
        YEAR, "community_fund_a", FundingSourceIn(groups=["camp_pool"], incentive=True), actor=DEVELOPMENT
    )
    assert row.operations == []
    assert (saved.group, saved.incentive) == ("camp_pool", True)


async def test_a_funder_rows_never_aid_descriptions_are_its_members() -> None:
    """A never-aid description listed in a fund's row (its stamped grantor, `_listed_side`) is saved with the row, as
    the row shows it: a row of only such descriptions is no 404, and a mixed row saves every description it lists."""
    alone = FakeDevelopmentStore(source_rows=[DECLINED], grantor_rows=[FUND_A])
    await _service(alone).save_funder(YEAR, "community_fund_a", FundingSourceIn(group="camp_pool"), actor=DEVELOPMENT)
    assert [w.record_id for w in _line_writes(alone)] == [DECLINED.id]
    assert [w for w in alone.operations[0] if w.collection == "aid_fund_terms"] == []  # it pays nothing through it

    mixed = _who_pays()
    out = await _service(mixed).save_funder(
        YEAR, "community_fund_a", FundingSourceIn(incentive=True), actor=DEVELOPMENT
    )
    assert sorted(str(w.record_id) for w in _line_writes(mixed)) == [TOWN.id, DECLINED.id]
    assert [d.name for d in out.descriptions] == ["Gift Card", "Town Grant"]
