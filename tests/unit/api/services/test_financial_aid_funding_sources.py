"""Funding sources (Reports back end, Part C; clean spec §9.4; D88, D100): every outside source with its three facts
and its reporting group, which development and finance set. Fictional sources only."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from api.constants.collections import AID_SOURCES
from api.schemas.financial_aid import SourceChangeOut
from api.services.financial_aid_development_repository import DevelopmentRepository, GrantorRecord, SourceRecord
from api.services.financial_aid_development_service import (
    FinancialAidDevelopmentService,
)
from api.services.financial_aid_grants_register import RegisterRow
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


# --- group: absent keeps, explicit null clears, a value sets (the same three-way rule as incentive) ---------------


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


# --- a line edit moves only the fund settings it changes (controller ruling on #3425) --------------------------------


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
    fund does, unclassified while undecided. One decided never aid is no funding source: it is listed nowhere here,
    whatever its stamped type said (who-pays PR 3: Money › Funders lists it under Not aid, where staff re-decide it)."""
    out = await _service(_who_pays()).funding_sources(YEAR)
    assert [(r.kind, r.name, r.section, r.editable) for r in out.rows] == [
        ("funder", "Community Fund A", "outside", True),
        ("description", "Mystery Fund", "unclassified", False),
        ("description", "Staff Discount", "camp", False),
    ]
    assert [d.name for d in out.rows[0].descriptions] == ["Town Grant"]
    assert [(s.name, s.funder_type) for s in out.sources] == [("Town Grant", "outside")]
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
    }  # the never-aid description is listed nowhere (who-pays PR 3), and none of its lines counts


# --- a save edits the SEASON the screen shows: changed is decided against that season's terms (fix round 1, ruling i)
