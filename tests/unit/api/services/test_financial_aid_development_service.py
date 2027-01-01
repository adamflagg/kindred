"""Reports › Development through the service (Reports back end, Part B; clean spec §9.4; D87, D92, D96, D99, D102),
with real pricing over a fictional season (decisions_fakes): Emma's Round 1 is posted at 1,500; Liam's 1,100 is
decided, not posted. The clock is April 1 2027. Fictional only."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.financial_aid_reports import DatedColumn, DevelopmentSourceOut
from api.services.financial_aid_cancellations import CANCEL_REASONS, CancelEvent
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_development_repository import (
    GrantorRecord,
    OutsideCreditRecord,
    PersonRecord,
    SourceRecord,
)
from api.services.financial_aid_development_service import (
    AVERAGE_AWARD_DEFINITION,
    FIRST_TIME_FAMILY,
    FIRST_TIME_SUMMER,
    FinancialAidDevelopmentService,
    grant_money,
    grouping,
    other_funders,
)
from api.services.financial_aid_fund_terms import fund_terms_record
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_intake_types import SessionRow
from api.services.financial_aid_reported_recipients_repository import StoredRecipient
from bunking.financial_aid.decisions import DecisionEvent
from bunking.financial_aid.payer import FundTerms
from bunking.financial_aid.reports.development import NOT_REPORTED
from bunking.financial_aid.reports.history import ReportedFigure
from bunking.financial_aid.reports.recipients import ReportedRecipient
from bunking.financial_aid.rules import AidRules
from tests.unit.api.services.decisions_fakes import (
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    seed_line,
    seed_request,
)
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, FixtureSource, went
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR, intake_rules
from tests.unit.api.services.reports_fakes import FakeReportsStore, posted, report_season
from tests.unit.bunking.financial_aid.fixtures import with_lever, with_levers

pytestmark = pytest.mark.asyncio

NOW = datetime(2027, 4, 1, 17, 0, tzinfo=UTC)
EMMA, LIAM = 1000011, 1000021
REGIONAL = FixtureSource("src000000000001", "regional grant", "Regional Camp Fund", "outside", False, ("summer",))
# A funder with no program families: it needs a group (D100), so a line nobody placed is in no group.
VALLEY = FixtureSource("src000000000003", "valley grant", "Valley Grant", "outside", False, ())
VALLEY_INCENTIVE = FixtureSource("src000000000004", "valley incentive", "Valley Incentive", "outside", True, ())
# A funder paying for two reporting groups (summer is camp_pool, bmitzvah is bmitzvah_pool).
OFF_POOL = FixtureSource("src000000000006", "off pool grant", "Off Pool Fund", "outside", False, ("family_school",))
TWO_GROUPS = FixtureSource(
    "src000000000005", "two groups grant", "Two Groups Fund", "outside", False, ("summer", "bmitzvah")
)


def _no_group_line(amount: str) -> RegisterRow:
    """An unplaced household line of the Valley Grant, which needs a group: money in no group."""
    return replace(
        grant_row("reqemma00000001", amount, on_request=False),
        source_key="valley grant",
        person_cm_id=0,
        session_cm_id=0,
        program_family="",
        camper_basis="none",
        counts=False,
    )


def _development(**change: Any) -> FakeDevelopmentStore:
    store = FakeDevelopmentStore(
        registrations=[went(EMMA, 1000001), went(LIAM, 1000002)],
        people=[
            PersonRecord(EMMA, 1000001, date(2015, 1, 1), "Girl/woman", ""),
            PersonRecord(LIAM, 1000002, date(2012, 1, 1), "", "their own words"),
        ],
        source_rows=[REGIONAL],
    )
    for key, value in change.items():
        setattr(store, key, value)
    return store


def _service(
    development: FakeDevelopmentStore,
    history: FakeReportsStore | None = None,
    register: Sequence[RegisterRow] = (),
    store: FakeDecisionsStore | None = None,
    past_register: Sequence[RegisterRow] = (),
    rules: AidRules | None = None,
    fake_rules: FakeRules | None = None,
) -> FinancialAidDevelopmentService:
    async def rows(year: int) -> Sequence[RegisterRow]:
        return list(register) if year == YEAR else list(past_register)

    return FinancialAidDevelopmentService(
        store or report_season(),
        fake_rules or FakeRules(approved(rules or intake_rules())),
        rows,
        development,
        history or FakeReportsStore(),
        clock=lambda: NOW,
    )


def _row(out: Any, key: str, group: str | None) -> Any:
    return next(r for r in out.rows if r.key == key and r.group == group)


def _asks_within_cost() -> FakeDecisionsStore:
    """report_season with Emma's ask at her session's 2,000 cost: no ask is impossible (owner 10-03)."""
    store = report_season()
    store.requests["reqemma00000001"] = replace(store.requests["reqemma00000001"], ask=2000.0)
    return store


async def test_the_season_column_is_all_money_on_campers_who_attended() -> None:
    """D87: the camp's awarded money plus every live outside grant; Liam's decided 1,100 is not money given out."""
    out = await _service(
        _development(), register=[grant_row("reqemma00000001", "500")], store=_asks_within_cost()
    ).development(YEAR)
    assert [(c.season, c.basis, c.rebuilt) for c in out.columns] == [(2027, "P", False)]
    assert [(g.key, g.kind) for g in out.groups] == [
        ("camp_pool", "summer"),
        ("weekend_pool", "families"),
        ("bmitzvah_pool", "campers"),
    ]
    assert _row(out, "total_awards", "camp_pool").values == [2000.0]
    assert _row(out, "awards", "camp_pool").values == [1.0]  # item 32: Emma's aid and her grant are one award
    assert _row(out, "recipients", None).values == [1.0]
    assert _row(out, "total_requests", "camp_pool").values == [4000.0]  # both attended, both asked
    assert [(s.name, s.who_paid, s.amount, s.awards) for s in out.sources] == [
        ("The camp's awards", "the camp", 1500.0, 1),
        ("Regional Camp Fund", "another funder", 500.0, 1),
    ]


async def test_a_camper_who_did_not_attend_drops_out_with_their_money() -> None:
    """D92: "If they unenroll, they should be removed because they're no longer asking for aid"."""
    out = await _service(_development(registrations=[went(LIAM, 1000002)])).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [0.0]
    assert _row(out, "recipients", "camp_pool").values == [0.0]


@pytest.mark.parametrize("status", [32, 256])
async def test_a_cancelled_or_withdrawn_registration_does_not_attend(status: int) -> None:
    """D92: only status 2 attends; Emma's cancelled (32) or withdrawn (256) row keeps her and her money out."""
    development = _development(registrations=[went(EMMA, 1000001, status=status), went(LIAM, 1000002)])
    out = await _service(development).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [0.0]
    assert _row(out, "recipients", "camp_pool").values == [0.0]


def _called_off(*session_cm_ids: int) -> FakeDecisionsStore:
    """report_season with these sessions marked cancelled on Manage > Registration."""
    store = report_season()
    store.sessions = [replace(s, cancelled=s.cm_id in session_cm_ids) for s in store.sessions]
    return store


async def test_a_cancelled_session_is_no_season_at_camp_but_aid_still_standing_there_counts() -> None:
    """Liam, who was given nothing, is gone with his ask; Emma's posted 1,500 was not refunded, so it and her are in."""
    off = [replace(went(EMMA, 1000001), session_cancelled=True), replace(went(LIAM, 1000002), session_cancelled=True)]
    store = _called_off(1000101)
    store.requests["reqemma00000001"] = replace(store.requests["reqemma00000001"], ask=2000.0)
    service = _service(_development(registrations=off), store=store)
    out = await service.development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]
    assert _row(out, "recipients", "camp_pool").values == [1.0]
    assert _row(out, "total_requests", "camp_pool").values == [2000.0]
    assert sum(row.campers for row in (await service.zip_codes(YEAR, "camp_pool")).every_camper.rows) == 1


@pytest.mark.parametrize(
    ("taken_back", "asked"), [(None, [4000.0]), (datetime(2027, 3, 20, 18, 0, tzinfo=UTC), [2000.0])]
)
async def test_aid_campminder_holds_that_nobody_marked_posted_yet_still_stands(
    taken_back: datetime | None, asked: list[float]
) -> None:
    """Liam's aid is in CampMinder and tonight's run has not marked it: he counts as he did before the mark, and no
    more once CampMinder takes it back."""
    off = [replace(went(EMMA, 1000001), session_cancelled=True), replace(went(LIAM, 1000002), session_cancelled=True)]
    store = _called_off(1000101)
    store.requests["reqemma00000001"] = replace(store.requests["reqemma00000001"], ask=2000.0)
    seed_line(store, 9001, "1100", household=1000002, person=LIAM, reversed_at=taken_back)
    out = await _service(_development(registrations=off), store=store).development(YEAR)
    assert _row(out, "total_requests", "camp_pool").values == asked


async def test_an_outside_grant_nobody_placed_still_counts_for_a_family_whose_only_session_was_cancelled() -> None:
    off = replace(went(LIAM, 1000002, 1000104), session_cancelled=True)
    development = _development(registrations=[went(EMMA, 1000001), off])
    grant = [_household_line("300")]
    out = await _service(development, register=grant, store=_called_off(1000104)).development(YEAR)
    assert _row(out, "outside_awards", "camp_pool").values == [300.0]
    development.registrations.append(went(1000022, 1000002))  # a sister at a session that ran: the money is hers too
    out = await _service(development, register=grant, store=_called_off(1000104)).development(YEAR)
    assert _row(out, "outside_awards", "camp_pool").values == [300.0]
    assert LIAM not in {a.person_cm_id for a in await _attended(development, grant, 1000104)}


async def test_a_grant_for_another_program_does_not_make_a_cancelled_session_count() -> None:
    """Liam's only session was cancelled and nothing was given for it: a Family Camp grant on him is not its money."""
    off = replace(went(LIAM, 1000002, 1000104), session_cancelled=True)
    development = _development(registrations=[went(EMMA, 1000001), off])
    summer = replace(_household_line("300"), person_cm_id=LIAM, program_family="summer")
    weekend = replace(summer, program_family="family_camp")
    assert LIAM in {a.person_cm_id for a in await _attended(development, [summer], 1000104)}
    assert LIAM not in {a.person_cm_id for a in await _attended(development, [weekend], 1000104)}


async def test_a_season_without_decisions_counts_a_cancelled_sessions_camper_while_a_grant_stands_there() -> None:
    """The same rule as Development's own columns: an outside grant nobody took back keeps its camper in the table."""
    store = FakeDecisionsStore()
    store.sessions = [replace(s, cancelled=s.cm_id == 1000101) for s in store.sessions]
    off = [replace(went(p, h, year=2026), session_cancelled=True) for p, h in ((EMMA, 1000001), (LIAM, 1000002))]
    grant = grant_row("", "500", on_request=False)  # on Emma, at 1000101
    for register, campers in (((), 0), ((grant,), 1)):
        out = await _service(_development(registrations=off), store=store, past_register=register).zip_codes(2026)
        assert out.every_camper.total.campers == campers


async def _attended(development: FakeDevelopmentStore, grant: Sequence[RegisterRow], off: int) -> Sequence[Any]:
    service = _service(development, register=grant, store=_called_off(off))
    season = await service._decisions.season(YEAR)
    return (await service._native(season, await development.payer_index())).attended


async def test_outside_money_leaves_out_reversed_lines_and_unposted_commitments() -> None:
    """D29 (ruled as built, R2b): a reversed line isn't money given out, and a commitment not yet posted isn't."""
    live = grant_row("reqemma00000001", "500")
    reversed_line = replace(grant_row("reqemma00000001", "7000"), is_reversed=True, reversal_date="2027-03-01")
    commitment = replace(grant_row("reqemma00000001", "9000"), kind="commitment", commitment_id="com000000000001")
    out = await _service(_development(), register=[live, reversed_line, commitment]).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [2000.0]  # 1,500 + 500, none of the 7,000 or 9,000
    assert _row(out, "outside_awards", "camp_pool").values == [500.0]
    assert _row(out, "awards", "camp_pool").values == [1.0]  # item 32: one camper-session


async def test_the_every_group_average_award_includes_money_in_no_group() -> None:
    """D158: every-group average = (all money, the money no group holds too) / all awards."""
    line = _no_group_line("300")
    out = await _service(_development(source_rows=[REGIONAL, VALLEY]), register=[line]).development(YEAR)
    assert _row(out, "average_award", None).values == [900.0]  # (1,500 + 300) / 2 awards
    assert _row(out, "average_award", "camp_pool").values == [1500.0]  # the group's own, without the 300


async def test_first_time_counts_only_earlier_summer_sessions() -> None:
    """D99's default: no Summer Camp or Quest session in any earlier season; an earlier weekend doesn't count."""
    development = _development(earlier=[went(EMMA, 1000001, year=2025, start=date(2025, 6, 20), session_type="family")])
    out = await _service(development).development(YEAR)
    assert _row(out, "first_time", "camp_pool").values == [1.0]
    assert _row(out, "returning", "camp_pool").values == [0.0]


def _backfilled_2025() -> FakeReportsStore:
    history = FakeReportsStore()
    history.seed(
        ReportedFigure(
            2025, "development", "total_awards", "camp_pool", 0, 0, "season_end", date(2025, 9, 29), Decimal(900)
        )
    )
    return history


def _stayed_2025() -> FakeDevelopmentStore:
    return _development(
        registrations=[
            went(EMMA, 1000001),
            went(LIAM, 1000002),
            went(EMMA, 1000001, year=2025, start=date(2025, 6, 20)),
            went(LIAM, 1000002, year=2025, start=date(2025, 6, 20)),
        ]
    )


# --- a past season's age lines come from that season's Campership sheet (owner ruling 2026-10-16, CS-AGES25) -------

OLIVIA = 1000012  # Emma's sister, in Emma's household


def _on_sheet(person: int, household: int, *, source: str = "camp", year: int = 2025) -> StoredRecipient:
    return StoredRecipient(
        f"rrc{person:012d}"[:15],
        ReportedRecipient(
            year=year,
            person_cm_id=person,
            household_cm_id=household,
            program="summer",
            source=source,  # type: ignore[arg-type]
            funder="Regional Camp Fund" if source == "outside" else "",
            amount=Decimal(1200),
            sheet_tab="Grants" if source == "outside" else "Aid calculator",
            sheet_row=7,
            match="personal_id",
        ),
    )


def _sisters_2025(*listed: StoredRecipient) -> FakeDevelopmentStore:
    development = _stayed_2025()
    development.registrations.append(went(OLIVIA, 1000001, year=2025, start=date(2025, 6, 20)))
    development.people.append(PersonRecord(OLIVIA, 1000001, date(2016, 3, 1), "", ""))
    development.recipient_rows = list(listed)
    return development


async def test_a_loaded_sheet_gives_exactly_its_summer_recipients_by_age_an_outside_only_camper_included() -> None:
    """Emma (10) has the camp's award; Liam (13) only an outside grant, and still counts (the ruling: "don't forget
    to include families who only got external aid"). Nothing names the season as waiting."""
    development = _sisters_2025(_on_sheet(EMMA, 1000001), _on_sheet(LIAM, 1000002, source="outside"))
    out = await _service(development, _backfilled_2025()).development(YEAR)
    assert _row(out, "youth", "camp_pool").values[0] == 1.0
    assert _row(out, "teens", "camp_pool").values[0] == 1.0
    assert _row(out, "adults", "camp_pool").values[0] == 0.0
    assert {n.figure for n in out.not_built} & {"ages_need_sheet", "ages_before_backfill"} == set()


async def test_a_sibling_the_sheet_does_not_list_is_not_counted() -> None:
    """Olivia attended 2025 in Emma's household, and only Emma is on the sheet: one youth, never the household's
    every summer camper (the ruling: "it overcounts summer")."""
    out = await _service(_sisters_2025(_on_sheet(EMMA, 1000001)), _backfilled_2025()).development(YEAR)
    assert _row(out, "youth", "camp_pool").values[0] == 1.0
    assert _row(out, "teens", "camp_pool").values[0] == 0.0


async def test_a_listed_recipient_with_no_enrolled_summer_stay_is_not_counted() -> None:
    """Liam is on 2025's sheet, but his 2025 registration was cancelled: he isn't a summer camper that season."""
    development = _sisters_2025(_on_sheet(EMMA, 1000001), _on_sheet(LIAM, 1000002))
    development.registrations = [
        r if not (r.person_cm_id == LIAM and r.year == 2025) else replace(r, status_id=32)
        for r in development.registrations
    ]
    out = await _service(development, _backfilled_2025()).development(YEAR)
    assert _row(out, "teens", "camp_pool").values[0] == 0.0
    assert _row(out, "youth", "camp_pool").values[0] == 1.0


async def test_with_no_sheet_the_age_lines_are_blank_whatever_the_ledger_holds() -> None:
    """The household fan-out (owner item 50) and the sole-camper tie (D142) are gone from the age lines: a 2025
    camp line on Liam and an outside grant on Emma count nothing until 2025's sheet is loaded, and the season is
    named once, by the sheet, never by the backfill."""
    store = report_season()
    seed_line(store, 7001, "800", household=1000002, person=LIAM)  # a live camp line on Liam
    seed_line(store, 7002, "600", household=1000001, person=0)  # a household-level line on Emma's household
    line = grant_row("reqemma00000001", "300")
    out = await _service(_stayed_2025(), _backfilled_2025(), store=store, past_register=[line]).development(YEAR)
    for key in ("teens", "youth", "adults", "age_unknown"):
        assert _row(out, key, "camp_pool").values[0] is None, key
    figures = [n.figure for n in out.not_built]
    assert "ages_before_backfill" not in figures
    assert figures.count("ages_need_sheet") == 1
    gap = next(n for n in out.not_built if n.figure == "ages_need_sheet")
    assert "2025" in gap.reason
    assert "Campership sheet is loaded" in gap.reason


async def test_the_waiting_seasons_are_named_in_one_reason_and_a_loaded_one_is_not() -> None:
    history = FakeReportsStore()
    for season in (2023, 2024, 2025):
        history.seed(
            ReportedFigure(
                season, "development", "total_awards", "camp_pool", 0, 0, "season_end", date(season, 9, 29), Decimal(9)
            )
        )
    out = await _service(_sisters_2025(_on_sheet(EMMA, 1000001)), history).development(YEAR)
    assert _row(out, "youth", "camp_pool").values[:3] == [None, None, 1.0]
    gap = next(n for n in out.not_built if n.figure == "ages_need_sheet")
    assert "2023, 2024" in gap.reason
    assert "2025" not in gap.reason
    assert "sheets are loaded" in gap.reason  # two seasons: their sheets


SAMUEL, SAM_HOME = 1000022, 1000003  # Samuel and his brother Riley share household 1000003; Liam's is 1000002
RILEY = 1000023
SUMMER_GRANT = FixtureSource(
    "src000000000011", "valley youth summer", "Valley Youth Fund", "outside", False, ("summer",)
)


def _credit(household: int, *, person: int = 0, attributed: int = 0, level: str = "none") -> OutsideCreditRecord:
    return OutsideCreditRecord(household, person, attributed, level, SUMMER_GRANT.description_key, "")


def _outside_only_2025(*credits: OutsideCreditRecord) -> FakeDevelopmentStore:
    """2025's sheet lists Emma only. Liam's household has one 2025 summer camper; Samuel's has two (Samuel and
    Riley). Neither household is on the sheet; their only aid is the outside credits given."""
    development = _sisters_2025(_on_sheet(EMMA, 1000001))
    for person, home, born in ((SAMUEL, SAM_HOME, date(2012, 2, 1)), (RILEY, SAM_HOME, date(2009, 2, 1))):
        development.registrations.append(went(person, home, year=2025, start=date(2025, 6, 20)))
        development.people.append(PersonRecord(person, home, born, "", ""))
    development.source_rows = [REGIONAL, SUMMER_GRANT]
    development.credit_rows = {2025: list(credits)}
    return development


async def test_an_outside_only_single_camper_household_counts_in_the_age_lines() -> None:
    """#55 (owner 2026-10-16, "a"): Liam's household is on no sheet row, a summer-source outside grant sits on the
    household, and Liam is its one enrolled summer camper: certain, so he counts (teen)."""
    out = await _service(_outside_only_2025(_credit(1000002)), _backfilled_2025()).development(YEAR)
    assert _row(out, "youth", "camp_pool").values[0] == 1.0  # Emma, from the sheet
    assert _row(out, "teens", "camp_pool").values[0] == 1.0  # Liam


async def test_an_outside_only_two_camper_household_is_not_counted_in_the_age_lines() -> None:
    """#55: Samuel and Riley's household grant can't say whose it is, so neither is counted: never fanned out."""
    out = await _service(_outside_only_2025(_credit(SAM_HOME)), _backfilled_2025()).development(YEAR)
    assert _row(out, "teens", "camp_pool").values[0] == 0.0
    assert _row(out, "adults", "camp_pool").values[0] == 0.0


async def test_an_ambiguous_outside_line_is_not_counted_and_a_person_level_one_is() -> None:
    """#55: the sync's guess at an "ambiguous" level isn't certain; its "person" level placement is."""
    ambiguous = await _service(
        _outside_only_2025(_credit(SAM_HOME, attributed=SAMUEL, level="ambiguous")), _backfilled_2025()
    ).development(YEAR)
    assert _row(ambiguous, "teens", "camp_pool").values[0] == 0.0
    placed = await _service(
        _outside_only_2025(_credit(SAM_HOME, attributed=SAMUEL, level="person")), _backfilled_2025()
    ).development(YEAR)
    assert _row(placed, "teens", "camp_pool").values[0] == 1.0  # Samuel, 13; never Riley


async def test_a_family_camp_outside_credit_posted_to_a_summer_camper_counts_nobody() -> None:
    """#55 (coordinator 2026-10-16): CampMinder posted a Family Camp grant to Samuel, who also had a 2025 summer stay.
    A Family Camp grant doesn't make him a summer aid recipient, so the age lines count nobody from it."""
    family_camp = OutsideCreditRecord(SAM_HOME, SAMUEL, 0, "none", "regional family camp", "family_camp")
    out = await _service(_outside_only_2025(family_camp), _backfilled_2025()).development(YEAR)
    assert _row(out, "youth", "camp_pool").values[0] == 1.0  # Emma, from the sheet, only
    assert _row(out, "teens", "camp_pool").values[0] == 0.0
    assert _row(out, "adults", "camp_pool").values[0] == 0.0


async def test_the_families_cell_of_an_as_reported_column_stays_the_typed_figure() -> None:
    """#55's Families clause is how the dashboard counts families where it computes them; an as-reported column's
    Families cell stays what development typed, sheet loaded or not."""
    history = _backfilled_2025()
    history.seed(
        ReportedFigure(
            2025, "development", "families", "camp_pool", 0, 0, "season_end", date(2025, 9, 29), Decimal(450)
        )
    )
    out = await _service(_outside_only_2025(_credit(1000002), _credit(SAM_HOME)), history).development(YEAR)
    assert _row(out, "families", "camp_pool").values[0] == 450.0


async def test_an_as_reported_seasons_age_lines_never_build_its_grants_register() -> None:
    """A register is a full-season load, and a typed 2026 column has no use for one: its age lines read only the
    sheet's rows and the season's stays. A rebuilt season's register is read for its outside grants (HX-2 C)."""
    reads: list[int] = []

    async def rows(year: int) -> Sequence[RegisterRow]:
        reads.append(year)
        return []

    development = _development(registrations=[went(EMMA, 1000001, year=2026, start=date(2026, 6, 20))])
    development.recipient_rows = [_on_sheet(EMMA, 1000001, year=2026)]
    history = FakeReportsStore()
    history.seed(_typed(2026))
    service = FinancialAidDevelopmentService(
        report_season(),
        FakeRules(approved(intake_rules())),
        rows,
        development,
        history,
        clock=lambda: NOW,
    )

    async def not_priced(year: int) -> Any:
        return replace(season, year=year, priced={})

    season = await service._decisions.season(YEAR)
    reads.clear()
    service._decisions.season = not_priced  # type: ignore[method-assign]
    out = await service.development(2026)
    assert [(c.season, c.basis, c.rebuilt) for c in out.columns] == [(2026, "r", False)]
    assert _row(out, "youth", "camp_pool").values == [1.0]
    assert reads == []


async def test_first_time_states_its_definition_and_reads_earlier_seasons_for_recipients() -> None:
    development = _development(earlier=[went(EMMA, 1000001, year=2025, start=date(2025, 6, 20))])
    out = await _service(development).development(YEAR)
    row = _row(out, "first_time", "camp_pool")
    assert (row.values, row.definition) == ([0.0], FIRST_TIME_SUMMER)
    assert _row(out, "returning", "camp_pool").values == [1.0]
    assert EMMA in development.earlier_reads[0][0]


async def test_stored_history_fills_earlier_columns_a_2025_one_rebuilt_and_a_2026_one_as_reported() -> None:
    """HX-2 C (owner 2026-10-29): 2025 and earlier are rebuilt, the stored total being this camp's awards; D102: 2026
    stays as reported, its total never split."""
    history = FakeReportsStore()
    for year, metric, pool, value in (
        (2025, "total_awards", "camp_pool", "800000"),
        (2025, "awards", "camp_pool", "400"),
        (2026, "total_awards", "camp_pool", "900000"),
    ):
        history.seed(
            ReportedFigure(year, "development", metric, pool, 0, 0, "season_end", date(year, 9, 29), Decimal(value))
        )
    out = await _service(_development(), history).development(YEAR)
    assert [(c.season, c.basis, c.rebuilt) for c in out.columns] == [
        (2025, "r", True),
        (2026, "r", False),
        (2027, "P", False),
    ]
    assert _row(out, "total_awards", "camp_pool").values == [800000.0, 900000.0, 1500.0]
    assert _row(out, "average_award", "camp_pool").values[0] == 2000.0  # Kindred computes it from the typed pair
    assert _row(out, "camp_awards", "camp_pool").values[:2] == [800000.0, None]


async def test_finance_typed_history_never_reaches_development() -> None:
    history = FakeReportsStore()
    history.seed(ReportedFigure(2025, "finance", "awarded", "", 0, 0, "season_end", date(2025, 10, 10), Decimal(1)))
    out = await _service(_development(), history).development(YEAR)
    assert [c.season for c in out.columns] == [2027]


async def test_ages_are_on_the_first_session_and_gender_reads_the_write_in() -> None:
    """D103: age on the first day of the camper's first session in the group; D94: a write-in is self-described."""
    store = report_season()
    store.events.append(
        DecisionEvent(
            id="ev0000000000009",
            request_id="reqliam00000001",
            round=1,
            kind="post",
            created=datetime(2027, 3, 9, 18, 0, tzinfo=UTC),
            amount=Decimal(1100),
            effective_on=date(2027, 3, 9),
            lock_source="tick",
            rules_version=1,
            snapshot={"pool": "camp_pool", "counts_toward_budget": True, "result": {"final_tier": 3}},
        )
    )
    out = await _service(_development(), store=store).development(YEAR)
    assert _row(out, "teens", "camp_pool").values == [1.0]  # Liam is 15 on June 20 2027
    assert _row(out, "youth", "camp_pool").values == [1.0]  # Emma is 12
    genders = {r.label: r.values for r in out.rows if r.key == "gender_recipients"}
    assert genders == {
        "Gender, campers who got money: Girl/woman": [1.0],
        "Gender, campers who got money: self-described": [1.0],
    }


async def test_groups_come_from_the_rules_pools_by_their_sessions_types() -> None:
    """D100: development's groups are the season's budget pools."""
    found = grouping(intake_rules(), SESSIONS)
    assert {g.key: g.kind for g in found.groups} == {
        "camp_pool": "summer",
        "weekend_pool": "families",
        "bmitzvah_pool": "campers",
    }
    assert found.by_session[1000101] == "camp_pool"
    assert found.by_family["family_camp"] == "weekend_pool"


async def test_a_never_applied_households_unplaced_grant_is_development_money_all_the_same() -> None:
    """Known limit, ruled: the register doesn't count a household-level line no one could place (D142), so pricing
    never sees it; development sums it itself, in the money and the families, and shows it as household-level."""
    line = replace(
        grant_row("reqemma00000001", "300", on_request=False),
        person_cm_id=0,
        camper_basis="none",
        counts=False,
    )
    out = await _service(_development(), register=[line]).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [1800.0]
    assert _row(out, "household_level_amount", "camp_pool").values == [300.0]
    assert _row(out, "household_level_lines", "camp_pool").values == [1.0]
    assert _row(out, "recipients", "camp_pool").values == [1.0]  # never a camper


async def test_only_sessions_of_an_aid_eligible_program_are_in_a_group() -> None:
    """Owner rule (item 28): development counts only attendees of aid-eligible sessions. A session no program claims,
    a session of a program closed to aid and an "other" session are in no group; an open one is."""
    sessions = [*SESSIONS, SessionRow(1000302, "Hebrew", "hebrew"), SessionRow(1000999, "Other", "other")]
    found = grouping(intake_rules(), sessions)
    assert found.by_session[1000301] == "bmitzvah_pool"  # claimed by an open program
    assert 1000302 not in found.by_session  # B'mitzvah's family, but no program claims it: it was joined before
    assert 1000999 not in found.by_session  # "other": no longer even attended-but-unreported
    closed = grouping(with_lever(intake_rules(), "programs.bmitzvah.open_to_aid", False), sessions)
    assert 1000301 not in closed.by_session  # claimed, but the program is closed to aid
    assert "bmitzvah" not in closed.by_family
    assert found.by_family["bmitzvah"] == "bmitzvah_pool"


async def test_an_adult_reg_session_is_grouped_with_its_family_weekend() -> None:
    """kindred#3213: an Adult Reg (family_adult) session's aid is Family Camp aid. It joins its weekend's pool, and
    that pool still reads as a families group."""
    sessions = [*SESSIONS, SessionRow(1000203, "Adult Reg: Family Camp 3", "family_adult", parent_cm_id=1000201)]
    found = grouping(intake_rules(), sessions)
    assert found.by_session[1000203] == found.by_session[1000201]
    assert {g.key: g.kind for g in found.groups}[found.by_session[1000201]] == "families"


async def test_an_unclaimed_ag_session_is_grouped_with_its_parents_program() -> None:
    """Spec §8: an AG session no program claims takes its parent session's program, so its attendees count under
    that program's group; a session that is not an AG session and is claimed by nothing still counts nowhere."""
    rules = with_lever(intake_rules(), "programs.summer.session_types", ["main", "embedded"])
    sessions = [
        *SESSIONS,
        SessionRow(1000109, "AG Session 3", "ag", parent_cm_id=1000101),
        SessionRow(1000110, "Counselor Session 3", "scit", parent_cm_id=1000101),
    ]
    found = grouping(rules, sessions)
    assert found.by_session[1000109] == found.by_session[1000101] == "camp_pool"
    assert 1000110 not in found.by_session
    assert 1000109 not in grouping(rules, SESSIONS).by_session


async def test_family_school_is_not_a_camper_program_even_where_a_program_claims_it() -> None:
    """Queue "Known limits": B*Mitzvah counts as a camper program; Family School doesn't (D107: sunsetted)."""
    found = grouping(intake_rules(), [*SESSIONS, SessionRow(1000501, "Family School", "school")])
    assert found.by_session[1000501] == NOT_REPORTED  # the rules' family_school program claims it
    assert "family_school" not in found.by_family


async def test_a_grant_no_group_holds_is_in_the_total_and_its_own_row() -> None:
    """D100's "needs a group": a funder with no program families gives an unplaced line no group. All money (D87),
    never dropped; shown as money in no group, and its source line says the funder needs a group."""
    out = await _service(_development(source_rows=[REGIONAL, VALLEY]), register=[_no_group_line("300")]).development(
        YEAR
    )
    assert _row(out, "not_in_group_amount", None).values == [300.0]
    assert _row(out, "total_awards", None).values == [1800.0]
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]
    valley = next(s for s in out.sources if s.name == "Valley Grant")
    assert (valley.group, valley.needs_group, valley.several_groups) == (NOT_REPORTED, True, False)


# --- an unplaced line takes its funder's group (owner ruling 2026-12-08) --------------------------------------------
# "using the funders program vs the applied line item program SHOULD match in lieu of it being put on a specific
# child/parent/family with a specific target program which lives in one of the groups anyway, this would just slot in
# the ones that are currently inappropriately hidden."


def _household_line(amount: str, *, source: str = "regional grant", household: int = 1000002) -> RegisterRow:
    """A line CampMinder posted to the household that nobody has placed: no camper, no session, no family."""
    return replace(
        grant_row("", amount, on_request=False),
        source_key=source,
        household_cm_id=household,
        person_cm_id=0,
        session_cm_id=0,
        program_family="",
        camper_basis="none",
        counts=False,
    )


async def test_an_unplaced_household_line_of_a_one_group_funder_lands_in_that_group_as_household_level() -> None:
    """Liam's household got 300 from a summer funder, on no camper: it counts in Camp's money and families, and as
    household-level, never as a recipient (Kindred invents no camper)."""
    out = await _service(_development(), register=[_household_line("300")]).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [1800.0]
    assert _row(out, "outside_awards", "camp_pool").values == [300.0]
    assert _row(out, "household_level_lines", "camp_pool").values == [1.0]
    assert _row(out, "household_level_amount", "camp_pool").values == [300.0]
    assert _row(out, "families", "camp_pool").values == [2.0]  # Emma's and Liam's households
    assert _row(out, "recipients", "camp_pool").values == [1.0]  # Emma only: no camper is made up for the line
    assert _row(out, "not_in_group_amount", None).values == [0.0]
    regional = next(s for s in out.sources if s.name == "Regional Camp Fund")
    assert (regional.group, regional.needs_group, regional.several_groups) == ("camp_pool", False, False)


async def test_a_placed_line_keeps_its_placements_group_when_its_funders_group_differs() -> None:
    """A placement wins: a summer funder's line placed on the B*Mitzvah program stays in B*Mitzvah's group."""
    store = report_season()
    development = _development(
        registrations=[went(EMMA, 1000001), went(BMITZVAH_KID, BMITZVAH_HOME, 1000301, session_type="bmitzvah")]
    )
    placed = replace(_bmitzvah_grant(1000301), session_cm_id=0)  # family only: the register's placement
    out = await _service(development, register=[placed], store=store).development(YEAR)
    assert _row(out, "total_awards", "bmitzvah_pool").values == [400.0]
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]


async def test_a_line_placed_on_a_program_in_no_pool_stays_in_no_group_not_its_funders() -> None:
    """A placement wins even when its program is in no pool: a summer funder's line staff placed on Emma's Family
    School program (no session named) stays in no group, as it would on a Family School session. Only a line that
    names no program at all takes its funder's group; Emma attended Camp too, and is not made Camp's recipient for it."""
    placed = replace(grant_row("", "300", on_request=False), session_cm_id=0, program_family="family_school")
    out = await _service(_development(), register=[placed]).development(YEAR)
    assert _row(out, "not_in_group_amount", None).values == [300.0]
    assert _row(out, "outside_awards", "camp_pool").values == [0.0]
    assert _row(out, "total_awards", None).values == [1800.0]


async def test_a_funder_whose_programs_reach_no_group_this_season_still_needs_a_group() -> None:
    """A funder whose only program is in no pool this season (Family School) has no group to give an unplaced line, so
    the line stays in no group and its source line says the funder needs a group, not a muted "no group" (scan of
    #3446)."""
    development = _development(source_rows=[REGIONAL, OFF_POOL])
    out = await _service(development, register=[_household_line("300", source="off pool grant")]).development(YEAR)
    assert _row(out, "not_in_group_amount", None).values == [300.0]
    line = next(s for s in out.sources if s.name == "Off Pool Fund")
    assert (line.group, line.needs_group, line.several_groups) == (NOT_REPORTED, True, False)


async def test_a_line_naming_a_camper_but_no_program_takes_its_funders_group_and_credits_that_camper() -> None:
    """Owner 2026-12-08 (scan of #3446, point 1): a line on Liam with no session or program takes its funder's group;
    Liam attended that group, so the money is his: he is a recipient, and the line is not household-level."""
    on_liam = replace(_household_line("300"), person_cm_id=LIAM, camper_basis="ledger")
    out = await _service(_development(), register=[on_liam]).development(YEAR)
    assert _row(out, "outside_awards", "camp_pool").values == [300.0]
    assert _row(out, "household_level_lines", "camp_pool").values == [0.0]
    assert _row(out, "recipients", "camp_pool").values == [2.0]  # Emma, and Liam for this line
    assert _row(out, "not_in_group_amount", None).values == [0.0]


async def test_a_two_group_funders_unplaced_line_stays_in_no_group() -> None:
    """D100: a funder paying for two groups can't say which one an unplaced line is; it stays in no group, and its
    source line says why (several groups, not "needs a group")."""
    development = _development(
        source_rows=[REGIONAL, TWO_GROUPS],
        registrations=[went(EMMA, 1000001), went(LIAM, 1000002)],
    )
    out = await _service(development, register=[_household_line("300", source="two groups grant")]).development(YEAR)
    assert _row(out, "not_in_group_amount", None).values == [300.0]
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]
    line = next(s for s in out.sources if s.name == "Two Groups Fund")
    assert (line.group, line.needs_group, line.several_groups) == (NOT_REPORTED, False, True)


async def test_incentive_money_in_no_group_reaches_the_every_group_incentive_line() -> None:
    """ "Of which incentive grants" reconciles with the incentive money by source: an incentive funder with no group
    still counts in the every-group line, and in no group's own row."""
    development = _development(source_rows=[REGIONAL, VALLEY_INCENTIVE])
    out = await _service(development, register=[_household_line("250", source="valley incentive")]).development(YEAR)
    assert _row(out, "incentive_awards", None).values == [250.0]
    assert _row(out, "incentive_awards", "camp_pool").values == [0.0]
    assert _row(out, "not_in_group_amount", None).values == [250.0]
    by_source = sum(s.amount for s in out.sources if s.incentive)
    assert by_source == 250.0


async def test_a_funder_grouped_line_whose_household_attended_another_group_only_stays_in_no_group() -> None:
    """The guard: a summer funder's unplaced line on a household that attended only B*Mitzvah keeps its money in no
    group (in the totals and the families) instead of dropping it."""
    development = _development(
        registrations=[went(EMMA, 1000001), went(BMITZVAH_KID, BMITZVAH_HOME, 1000301, session_type="bmitzvah")]
    )
    out = await _service(development, register=[_household_line("400", household=BMITZVAH_HOME)]).development(YEAR)
    assert _row(out, "not_in_group_amount", None).values == [400.0]
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]
    assert _row(out, "total_awards", "bmitzvah_pool").values == [0.0]
    assert _row(out, "total_awards", None).values == [1900.0]
    regional = next(s for s in out.sources if s.group == NOT_REPORTED)
    assert (regional.needs_group, regional.several_groups) == (False, False)  # its funder has one group


async def test_typed_summer_lines_reach_their_rows() -> None:
    """Plan review I3: a typed % of need met, teens and TLI + SCIT are typed with the summer group's pool."""
    history = FakeReportsStore()
    for metric, value in (("need_met", "70.0"), ("teen_programs", "3")):
        history.seed(
            ReportedFigure(
                2025, "development", metric, "camp_pool", 0, 0, "season_end", date(2025, 9, 29), Decimal(value)
            )
        )
    out = await _service(_development(), history).development(YEAR)
    assert _row(out, "need_met", "camp_pool").values[0] == 70.0
    assert _row(out, "teens", "camp_pool").values[0] is None  # no 2025 ledger lines in this fake: blank, never typed
    assert _row(out, "teen_programs", "camp_pool").values[0] == 3.0
    # approved final mock: the program line reads "Teen leadership (program line)"
    assert _row(out, "teen_programs", "camp_pool").label == "Teen leadership (program line)"


async def test_development_lists_every_cancel_reason_with_its_label() -> None:
    """D158: one line per reason, each a count of cancelled aid requests; "aid not enough" stays its own line."""
    store = report_season()
    store.cancel_events.append(
        CancelEvent(
            "can000000000001",
            "reqliam00000001",
            "cancel",
            NOW - timedelta(days=1),
            reason="schedule",
            in_kindred=True,
            actor="registrar@example.com",
        )
    )
    out = await _service(_development(), store=store).development(YEAR)
    row = _row(out, "cancelled_schedule", None)
    assert (row.label, row.section, row.values) == ("Cancelled: schedule", "appeals", [1.0])
    assert _row(out, "cancelled_not_recorded", "camp_pool").values == [0.0]
    assert _row(out, "declined_insufficient", "camp_pool").values == [0.0]
    every = {r.key for r in out.rows if r.group is None and r.key.startswith("cancelled_")}
    assert every == {f"cancelled_{c}" for c in CANCEL_REASONS if c != "aid_not_enough"} | {"cancelled_not_recorded"}


async def test_the_average_award_is_all_money_over_the_number_of_awards_and_says_so() -> None:
    """D158: (the camp's aid + outside grants) / Number of awards, per group and for every group."""
    out = await _service(_development(), register=[grant_row("reqemma00000001", "500")]).development(YEAR)
    row = _row(out, "average_award", "camp_pool")
    assert row.values == [2000.0]  # (1,500 + 500) / 1 award: item 32, one camper-session
    assert row.definition == AVERAGE_AWARD_DEFINITION
    assert _row(out, "average_award", None).values == [2000.0]


async def test_every_average_award_rounds_a_half_cent_up_as_the_group_rows_do() -> None:
    """§9.7's rule (facts.average, ROUND_HALF_UP) on every average row: the every-group total and a typed column's,
    not only a group's. 1,500.01 / 2 awards and 1,000.01 / 2 land on a half cent."""
    line = _no_group_line("0.01")
    history = FakeReportsStore()
    for metric, value in (("total_awards", "1000.01"), ("awards", "2")):
        history.seed(
            ReportedFigure(
                2025, "development", metric, "camp_pool", 0, 0, "season_end", date(2025, 9, 29), Decimal(value)
            )
        )
    out = await _service(_development(source_rows=[REGIONAL, VALLEY]), history, register=[line]).development(YEAR)
    assert _row(out, "average_award", None).values[-1] == 750.01  # (1,500 + 0.01) / 2, the P column
    assert _row(out, "average_award", "camp_pool").values[0] == 500.01  # the typed 2025 pair


async def test_a_family_groups_first_time_label_says_any_earlier_family_or_adult_session_counts() -> None:
    """The label matches the code: an earlier weekend of either kind (family or adult) makes a household returning,
    not only an earlier season in the same group's programs."""
    assert "first weekend program" in FIRST_TIME_FAMILY
    assert "Family or Adult" in FIRST_TIME_FAMILY
    assert "first season in this group" not in FIRST_TIME_FAMILY
    out = await _service(_development()).development(YEAR)
    assert _row(out, "first_time", "weekend_pool").definition == FIRST_TIME_FAMILY


BMITZVAH_KID, BMITZVAH_HOME = 1000031, 1000003


def _bmitzvah_grant(session: int) -> RegisterRow:
    return replace(
        grant_row("reqemma00000001", "400", on_request=False),
        household_cm_id=BMITZVAH_HOME,
        person_cm_id=BMITZVAH_KID,
        session_cm_id=session,
        program_family="bmitzvah",
    )


async def _bmitzvah_read(session: int, rules: AidRules | None = None) -> Any:
    store = report_season()
    store.sessions.append(SessionRow(1000302, "B'mitzvah Year 2", "hebrew", "2027-01-17"))
    development = _development(
        registrations=[went(EMMA, 1000001), went(BMITZVAH_KID, BMITZVAH_HOME, session, session_type="bmitzvah")]
    )
    return await _service(development, register=[_bmitzvah_grant(session)], store=store, rules=rules).development(YEAR)


async def test_an_attendee_of_an_open_program_session_counts() -> None:
    out = await _bmitzvah_read(1000301)
    assert _row(out, "recipients", "bmitzvah_pool").values == [1.0]
    assert _row(out, "total_awards", "bmitzvah_pool").values == [400.0]
    assert _row(out, "families", None).values == [2.0]  # Emma's household and this one


async def test_an_attendee_of_an_unclaimed_session_counts_nowhere() -> None:
    """Owner rule (item 28): attended only a session no program claims, so no group, no family, no money line."""
    out = await _bmitzvah_read(1000302)
    assert _row(out, "recipients", "bmitzvah_pool").values == [0.0]
    assert _row(out, "total_awards", "bmitzvah_pool").values == [0.0]
    assert _row(out, "total_awards", None).values == [1500.0]  # Emma's only
    assert _row(out, "families", None).values == [1.0]


async def test_an_attendee_of_a_closed_to_aid_programs_session_counts_nowhere() -> None:
    closed = with_lever(intake_rules(), "programs.bmitzvah.open_to_aid", False)
    out = await _bmitzvah_read(1000301, closed)
    assert _row(out, "recipients", "bmitzvah_pool").values == [0.0]
    assert _row(out, "total_awards", None).values == [1500.0]
    assert _row(out, "families", None).values == [1.0]


async def test_number_of_awards_says_what_an_award_is_and_the_average_divides_by_it() -> None:
    """Owner rule (item 32): an award is a distinct attendee/session combo with any aid, the camp's or an outside
    funder's, never one per line."""
    out = await _service(_development(), register=[grant_row("reqemma00000001", "500")]).development(YEAR)
    awards = _row(out, "awards", "camp_pool").definition
    assert "distinct" in awards
    assert "session" in awards
    assert "counts as one" not in awards
    average = _row(out, "average_award", "camp_pool").definition
    assert "Grants/Awards" in average  # owner ruling L (10-08): the row's new name
    assert "counts as one" not in average


async def test_a_grant_line_carries_its_session_into_the_awards_count() -> None:
    line = replace(grant_row("reqemma00000001", "500"), session_cm_id=1000102)
    found = grant_money([line], grouping(intake_rules(), SESSIONS))
    assert [g.session_cm_id for g in found] == [1000102]


REGIONAL_SPRING = FixtureSource(
    "src000000000011", "regional grant 2", "Regional Camp Fund (spring)", "outside", False, ("summer",), "regional_fund"
)
UNCLASSIFIED = FixtureSource("src000000000012", "mystery fund", "Mystery Fund", "unknown", False, ())
REGIONAL_FUND = GrantorRecord("regional_fund", "Regional Camp Fund", retired=False)


def _by_funder(*extra: SourceRecord) -> FakeDevelopmentStore:
    return _development(
        source_rows=[replace(REGIONAL, grantor_key="regional_fund"), REGIONAL_SPRING, *extra],
        grantor_rows=[REGIONAL_FUND],
    )


def _line(key: str, amount: str) -> RegisterRow:
    return replace(grant_row("reqemma00000001", amount), source_key=key)


async def test_money_by_source_groups_descriptions_of_one_funder_into_one_line_with_the_summed_amount() -> None:
    """Owner item 52 (C7): the same grouping Funding sources uses; two descriptions of one funder are one line."""
    out = await _service(
        _by_funder(), register=[_line("regional grant", "500"), _line("regional grant 2", "250")]
    ).development(YEAR)
    assert [(s.name, s.who_paid, s.amount, s.group, s.awards) for s in out.sources] == [
        ("The camp's awards", "the camp", 1500.0, "camp_pool", 1),
        ("Regional Camp Fund", "another funder", 750.0, "camp_pool", 2),  # a line count per source (item 32)
    ]


async def test_a_funders_campers_helped_counts_each_camper_once_across_its_descriptions() -> None:
    """CSTATE-CSS-X2 (owner 12-08, A): Today's funder key says campers helped, distinct campers, not awards. Emma's two
    lines from one funder's two descriptions are one camper."""
    out = await _service(
        _by_funder(), register=[_line("regional grant", "500"), _line("regional grant 2", "250")]
    ).development(YEAR)
    assert [(s.name, s.funder_campers) for s in out.sources] == [("The camp's awards", 1), ("Regional Camp Fund", 1)]


async def test_one_funders_money_in_two_groups_is_one_line_per_group() -> None:
    """The grouping folds descriptions, never groups: a funder paying a summer line and a Family Camp line shows both."""
    weekend = replace(_line("regional grant 2", "250"), session_cm_id=1000201, program_family="family_camp")
    store = _by_funder()
    store.registrations.append(went(0, 1000001, 1000201, session_type="family"))
    out = await _service(store, register=[_line("regional grant", "500"), weekend]).development(YEAR)
    assert [(s.name, s.group, s.amount) for s in out.sources[1:]] == [
        ("Regional Camp Fund", "camp_pool", 500.0),
        ("Regional Camp Fund", "weekend_pool", 250.0),
    ]
    # The funder's campers helped is the funder's own, on each of its lines (a reader takes it once, never sums):
    # Emma in summer and her household in the Family Camp group, as Recipients counts them.
    assert [s.funder_campers for s in out.sources[1:]] == [2, 2]
    # Of those two helped, one is a household whose grant names no camper (owner 12-09: the "helped" label splits them).
    assert [s.funder_families for s in out.sources[1:]] == [1, 1]
    assert [s.funder_families for s in out.sources[:1]] == [0]


async def test_an_unclassified_source_keeps_its_own_line_and_is_never_folded_into_a_funder() -> None:
    """N3: unclassified sources are shown, not hidden, and a funder's line does not swallow them."""
    out = await _service(
        _by_funder(UNCLASSIFIED),
        register=[_line("regional grant", "500"), _line("mystery fund", "100")],
    ).development(YEAR)
    assert [(s.name, s.amount) for s in out.sources] == [
        ("The camp's awards", 1500.0),
        ("Mystery Fund", 100.0),
        ("Regional Camp Fund", 500.0),
    ]


async def test_an_unclassified_source_is_not_folded_even_if_it_still_names_a_funder() -> None:
    """N3: only an outside description joins a funder's line, whatever its stored grantor says."""
    stray = replace(UNCLASSIFIED, grantor_key="regional_fund")
    out = await _service(
        _by_funder(stray), register=[_line("regional grant", "500"), _line("mystery fund", "100")]
    ).development(YEAR)
    assert [(s.name, s.amount) for s in out.sources[1:]] == [("Mystery Fund", 100.0), ("Regional Camp Fund", 500.0)]


async def test_a_funds_money_reads_its_funds_season_label_on_one_line() -> None:
    """D88's incentive fact is the fund's Development label in the season (who-pays spec §5), not each description's
    own flag: every description of a fund labelled incentive in 2027 is incentive money there, on the fund's one line,
    whatever flag a description still carries."""
    store = _by_funder()
    store.terms_rows = [_terms(2017, incentive=False), _terms(YEAR, incentive=True)]
    out = await _service(
        store, register=[_line("regional grant", "500"), _line("regional grant 2", "250")]
    ).development(YEAR)
    assert [(s.name, s.incentive, s.amount) for s in out.sources[1:]] == [("Regional Camp Fund", True, 750.0)]
    assert _row(out, "incentive_awards", "camp_pool").values == [750.0]


# --- who pays: the incentive label and a fund's families are the fund's, read for the season (who-pays spec §5) ------


def _terms(
    year: int, fund: str = "regional_fund", *, incentive: bool = False, families: Sequence[str] = ("summer",)
) -> SimpleNamespace:
    """One aid_fund_terms record: the fund, outside, in `year`."""
    return SimpleNamespace(
        id=f"aft{fund[:6]}{year}"[:15],
        fund_key=fund,
        year=year,
        side="outside",
        by_request=False,
        program_families=list(families),
        incentive=incentive,
        pays_after_camp_aid=False,
        aid_form_question="",
        changed_at="",
    )


def _labelled(*terms: SimpleNamespace) -> FakeDevelopmentStore:
    """The regional fund pays its description's lines; its descriptions carry no incentive flag of their own."""
    store = _development(source_rows=[replace(REGIONAL, grantor_key="regional_fund")], grantor_rows=[REGIONAL_FUND])
    store.terms_rows = list(terms)
    return store


@pytest.mark.parametrize(
    ("terms", "incentive"),
    [
        ((_terms(2026, incentive=False), _terms(2027, incentive=True)), 500.0),  # 2027 reads its own row
        ((_terms(2026, incentive=True), _terms(2027, incentive=False)), 0.0),  # never the earlier season's
        ((_terms(2026, incentive=True),), 500.0),  # no 2027 row: 2027 inherits 2026's
        ((_terms(2026, incentive=False), _terms(2028, incentive=True)), 0.0),  # a later season's row is never read
    ],
    ids=["own-row", "not-the-earlier-row", "inherits", "not-a-later-row"],
)
async def test_incentive_total_follows_the_funds_season_label(
    terms: tuple[SimpleNamespace, ...], incentive: float
) -> None:
    """The incentive split reads the fund's label for the column's season (who-pays spec §5: incentive = the fund's
    terms), each season its own row or the latest earlier one. Need-based 2026, incentive 2027: 2027's column is
    incentive money. The grant line itself says nothing (its register row is need-based)."""
    out = await _service(_labelled(*terms), register=[grant_row("reqemma00000001", "500")]).development(YEAR)
    assert _row(out, "incentive_awards", "camp_pool").values == [incentive]
    assert _row(out, "outside_awards", "camp_pool").values == [500.0]  # the split moves nothing else
    [fund] = [s for s in out.sources if s.name == "Regional Camp Fund"]
    assert fund.incentive is (incentive > 0)


async def test_summer_age_lines_use_the_funds_families() -> None:
    """#55's summer test for an outside-only family's credit reads the families its FUND pays for in that season
    (who-pays spec §5), not the description's own list: a description with no list whose fund pays for summer in
    2025 counts Liam; one whose list says summer, but whose fund pays only for Family Camp in 2025, counts nobody."""
    credit = OutsideCreditRecord(1000002, 0, 0, "none", "valley youth", "")

    def store(line_families: tuple[str, ...], *terms: SimpleNamespace) -> FakeDevelopmentStore:
        development = _outside_only_2025(credit)
        line = replace(SUMMER_GRANT, description_key="valley youth", implied_program_families=line_families)
        development.source_rows = [REGIONAL, replace(line, grantor_key="valley_fund")]
        development.grantor_rows = [GrantorRecord("valley_fund", "Valley Youth Fund", retired=False)]
        development.terms_rows = list(terms)
        return development

    counted = await _service(
        store((), _terms(2017, "valley_fund", families=("family_camp",)), _terms(2025, "valley_fund")),
        _backfilled_2025(),
    ).development(YEAR)
    assert _row(counted, "teens", "camp_pool").values[0] == 1.0  # Liam: the fund pays for summer in 2025

    nobody = await _service(
        store(("summer",), _terms(2017, "valley_fund"), _terms(2025, "valley_fund", families=("family_camp",))),
        _backfilled_2025(),
    ).development(YEAR)
    assert _row(nobody, "teens", "camp_pool").values[0] == 0.0  # the fund pays only for Family Camp in 2025


async def test_the_report_reads_who_pays_once() -> None:
    """Who-pays spec §5a: one index per page read, never one per season, column or row."""
    store = _labelled(_terms(2017))
    await _service(store, register=[grant_row("reqemma00000001", "500")]).development(YEAR)
    assert store.payer_reads == 1


async def test_a_request_above_its_sessions_cost_counts_at_the_cost_and_the_column_counts_it() -> None:
    """Rule M (owner 10-08, per request): a request whose asks add up to more than its session's cost (as priced, a
    staff cost override included) counts AT the cost in Total Requests and % of need met, and the column counts it for the
    footnote ("N requests above their session's cost counted at the cost"). Emma asks 4,000 for Session 2, which costs
    2,000 (fixtures.fictional_rules), so she counts 2,000; Liam's 2,000 stays: 4,000."""
    out = await _service(_development()).development(YEAR)
    assert _row(out, "total_requests", "camp_pool").values == [4000.0]
    assert [(c.season, c.basis, c.requests_capped) for c in out.columns] == [(2027, "P", 1)]


async def test_a_season_with_no_ask_above_its_cost_caps_none() -> None:
    out = await _service(_development(), store=_asks_within_cost()).development(YEAR)
    assert _row(out, "total_requests", "camp_pool").values == [4000.0]
    assert [c.requests_capped for c in out.columns] == [0]


async def test_an_ask_above_its_sessions_cost_is_capped_though_the_familys_income_is_missing() -> None:
    """The session's cost doesn't depend on the family's income: a request the calculator stops on (no income figure
    reported) still has its session's price, so its 4,000 ask on a 2,000 session counts at 2,000 too (Rule M)."""
    store = report_season()
    store.applications = [replace(a, answers={}) if a.household_cm_id == 1000001 else a for a in store.applications]
    out = await _service(_development(), store=store).development(YEAR)
    assert _row(out, "total_requests", "camp_pool").values == [4000.0]
    assert [c.requests_capped for c in out.columns] == [1]


# --- owner 10-08: the Budget row (development-v2) and ruling L's "Grants/Awards" ---------------------------------

BUDGET_LABEL = "Budget (this camp's, the first board-passed)"


def _budget_rows(out: Any) -> list[Any]:
    return [r for r in out.rows if r.key == "budget"]


async def test_the_budget_row_is_one_total_line_from_the_rules_on_a_kindred_column() -> None:
    """The mock's Budget row, total only (owner 10-08): one line, this camp's own aid budget (D96), never the
    all-money total and never split by group. A P column reads the season's approved rules: 500,000."""
    out = await _service(_development()).development(YEAR)
    [budget] = _budget_rows(out)
    assert (budget.group, budget.label, budget.section, budget.unit) == (None, BUDGET_LABEL, "money", "dollars")
    assert budget.values == [500000.0]
    assert out.rows[0].key == "budget"  # the first money line, as the mock draws it


async def test_the_budget_row_reads_the_seasons_first_approved_budget() -> None:
    """Owner 10-08 (D96, "the first (board-passed) budget"): a P column shows the total of the season's FIRST
    approved budget, which doesn't move when a later version with another budget is approved and prices the season.
    A dated column shows the same figure: it is the board-passed budget, not the budget as of the day."""
    fake = FakeRules(approved(with_lever(intake_rules(), "budget.total", "600000"), version=2))
    fake.first = approved(with_lever(intake_rules(), "budget.total", "450000"), version=1)
    out = await _service(_development(), fake_rules=fake).development(
        YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5))
    )
    assert [(c.basis, c.as_of) for c in out.columns] == [("P", date(2027, 4, 1)), ("P", date(2027, 3, 5))]
    assert [(r.group, r.values) for r in _budget_rows(out)] == [(None, [450000.0, 450000.0])]


def _budget_approved_on(version: Any, at: datetime) -> Any:
    """`version` with its budget section approved at `at` (the board's first pass)."""
    status = dict(version.section_status)
    status["budget"] = status["budget"].model_copy(update={"approved_at": at})
    return version.model_copy(update={"section_status": status})


async def test_a_dated_column_before_the_first_budget_approval_has_no_budget() -> None:
    """Final audit O10: a dated column's day before the season's first budget approval had no approved budget, so
    its Budget is null (blank), never the figure the board passed later. The live column keeps it, and the null
    line is named among the column's not-rebuilt lines."""
    fake = FakeRules(approved(intake_rules()))
    assert fake.first is not None
    fake.first = _budget_approved_on(
        approved(with_lever(intake_rules(), "budget.total", "450000")), datetime(2027, 3, 10, 18, 0, tzinfo=UTC)
    )
    before = await _service(_development(), fake_rules=fake).development(
        YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5))
    )
    assert [(r.group, r.values) for r in _budget_rows(before)] == [(None, [450000.0, None])]
    assert "budget" in before.columns[1].not_rebuilt
    assert "budget" not in before.columns[0].not_rebuilt
    after = await _service(_development(), fake_rules=fake).development(
        YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 20))
    )
    assert [(r.group, r.values) for r in _budget_rows(after)] == [(None, [450000.0, 450000.0])]


async def test_a_dated_columns_not_rebuilt_lines_are_exactly_the_lines_it_leaves_null() -> None:
    """Final audit O10: the read names, among a dated column's not-rebuilt lines, every line that reads null there
    for every group and in total (the cancellation lines first), and no line that has a figure anywhere in it."""
    fake = FakeRules(approved(intake_rules()))
    fake.first = _budget_approved_on(approved(intake_rules()), datetime(2027, 3, 10, 18, 0, tzinfo=UTC))
    out = await _service(_development(), fake_rules=fake).development(
        YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5))
    )
    named = out.columns[1].not_rebuilt
    keys = {r.key for r in out.rows}
    blank = {k for k in keys if all(r.values[1] is None for r in out.rows if r.key == k)}
    assert set(named) == blank
    assert "budget" in named
    assert len(named) == len(set(named))
    assert named[0] == "declined_insufficient"


async def test_a_season_with_no_approved_budget_shows_none_on_its_kindred_column() -> None:
    """No approved version carries a budget: the P column's Budget is blank, never a later draft's figure."""
    fake = FakeRules(approved(intake_rules()))
    fake.first = None
    out = await _service(_development(), fake_rules=fake).development(YEAR)
    assert [(r.group, r.values, r.label) for r in _budget_rows(out)] == [(None, [None], BUDGET_LABEL)]


async def test_the_budget_row_reads_the_typed_budget_on_an_as_reported_column() -> None:
    """An r column's budget is finance's typed total budget for that season (the first one typed: the board-passed
    one); a pool's typed budget and finance's other typed figures never reach development."""
    history = FakeReportsStore()
    history.seed(
        ReportedFigure(
            2026, "development", "total_awards", "camp_pool", 0, 0, "season_end", date(2026, 9, 29), Decimal(900000)
        )
    )
    for pool, value, day in (("", "1111000", 10), ("camp_pool", "900000", 10), ("", "1200000", 20)):
        history.seed(
            ReportedFigure(2026, "finance", "budget", pool, 0, 0, "season_end", date(2026, 10, day), Decimal(value))
        )
    history.seed(ReportedFigure(2026, "finance", "awarded", "", 0, 0, "season_end", date(2026, 10, 10), Decimal(1)))
    out = await _service(_development(), history).development(YEAR)
    assert [(c.season, c.basis) for c in out.columns] == [(2026, "r"), (2027, "P")]
    assert [(r.group, r.values) for r in _budget_rows(out)] == [(None, [1111000.0, 500000.0])]


async def test_the_awards_count_is_called_grants_and_awards() -> None:
    """Owner ruling L (10-08): Development's any-aid count is "Grants/Awards" (Statistics' camp-only count stays
    "Awards")."""
    out = await _service(_development()).development(YEAR)
    assert _row(out, "awards", "camp_pool").label == "Grants/Awards"


async def test_no_row_definition_shows_an_internal_id() -> None:
    """Owner 10-08 (visual true-up): no staff-visible internal ids (ruling numbers, report ids, plan items)."""
    out = await _service(_development()).development(YEAR)
    shown = [r.definition for r in out.rows if re.search(r"\b(D\d{2,3}|RPT-\d+|O-\d+-\d+|item \d+)\b", r.definition)]
    assert shown == []


def _strings(value: Any) -> list[str]:
    """Every string in a response, at any depth: what staff can be shown."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


async def test_no_string_in_the_report_shows_an_internal_id() -> None:
    """Owner 10-08 (visual true-up): the named gaps (not_built), labels and notes carry no internal ids either."""
    out = await _service(_development()).development(YEAR)
    assert {n.figure for n in out.not_built} >= {"need_met_history"}
    shown = [s for s in _strings(out.model_dump()) if re.search(r"\b(D\d{2,3}|RPT-\d+|O-\d+-\d+|item \d+)\b", s)]
    assert shown == []


# --- Final audit O1/O2: the lines follow the approved development-v2 mock, in order and in words -------------


def _lines(out: Any, section: str) -> list[tuple[str, str]]:
    return list(dict.fromkeys((r.key, r.label) for r in out.rows if r.section == section and r.group is None))


async def test_the_money_lines_follow_the_approved_mock_in_order_and_words() -> None:
    """Budget, Total requests, Total Awards Granted with this camp's awards and the outside grants under it (the
    pools sit under those on screen), the money no group holds, Grants/Awards, Average award, % of need met. The
    owner-ruled words stay exactly: Budget's and "Grants/Awards"."""
    out = await _service(_development()).development(YEAR)
    assert _lines(out, "money") == [
        ("budget", "Budget (this camp's, the first board-passed)"),
        ("total_requests", "Total requests (demand) = Σ need"),
        ("total_awards", "Total Awards Granted (all money)"),
        ("camp_awards", "this camp's awards (awarded = Posted)"),
        ("outside_awards", "outside grants, every funder"),
        ("incentive_awards", "of which incentive, any source"),
        # Owner ruling 2026-12-08: an unplaced line takes its funder's group, so what stays is the money no group can
        # claim: a funder with no group or several, a family outside its funder's group, a session in no pool.
        (
            "not_in_group_amount",
            "Money in no group (a funder with no group or several, a family outside its funder's group, "
            "a session in no pool)",
        ),
        ("not_in_group_awards", "Grants/Awards in no group"),
        ("awards", "Grants/Awards"),
        ("average_award", "Average award"),
    ]
    need_met = [r for r in out.rows if r.key == "need_met"]
    assert [(r.group, r.label) for r in need_met] == [("camp_pool", "% of need met")]
    money_keys = [r.key for r in out.rows if r.section == "money"]
    assert money_keys.index("need_met") == len(money_keys) - 1  # the last money line


async def test_the_counts_and_appeals_lines_carry_the_mocks_words() -> None:
    """The recipients line says what it counts (campers who attended and got money from any source, applied or
    not), never "Applications"; families are CampMinder households; the gender lines follow the age lines and come
    before First-time; the household-level dollars sit with the household-level count."""
    out = await _service(_development()).development(YEAR)
    counts = [(r.key, r.label) for r in out.rows if r.section == "counts"]
    labels = dict(counts)
    assert labels["recipients"] == "Recipients (attended and got money, any source)"
    assert labels["families"] == "Families (CampMinder households)"
    assert labels["shared_households"] == "including households that share a camper"
    assert labels["teens"] == "Teens, 13–17 on their first session day"
    assert labels["youth"] == "Youth, 0–12"
    assert labels["household_level_lines"] == "Household-level grants not tied to a camper"
    assert labels["household_level_amount"] == "Household-level grant dollars not tied to a camper"
    first_time = {r.group: r.label for r in out.rows if r.key == "first_time"}
    assert first_time == {"camp_pool": "First-time campers", "weekend_pool": "First weekend program"}
    keys = [k for k, _ in counts]
    gender = [i for i, k in enumerate(keys) if k.startswith("gender_")]
    assert gender, "the fixture has gender rows"
    assert keys.index("teen_programs") < min(gender)
    assert max(gender) < keys.index("first_time")
    assert keys.index("household_level_amount") == keys.index("household_level_lines") + len(
        [r for r in out.rows if r.key == "household_level_lines"]
    )
    appeals = {r.key: r.label for r in out.rows if r.section == "appeals"}
    assert appeals["appeals_submitted"] == "Appeals (asks in Round 2 or later, campers who attended)"
    assert appeals["appeals_in_full"] == "approved in full"
    assert appeals["appeals_in_part"] == "approved in part"
    assert appeals["declined_insufficient"] == "Declined enrollment due to insufficient aid"


# --- the lookback cap (owner 10-09 Q5): five historical seasons as reported, the dashboard's live and last closed ---


def _typed(year: int, day: date | None = None, metric: str = "total_awards") -> ReportedFigure:
    return ReportedFigure(
        year, "development", metric, "camp_pool", 0, 0, "season_end", day or date(year, 9, 29), Decimal(1)
    )


def _native_column() -> Any:
    from bunking.financial_aid.reports.development import DevelopmentColumn, NotInGroup

    zero = Decimal(0)
    return DevelopmentColumn((), zero, 0, zero, 0, 0, 0, 0, (), NotInGroup(zero, zero, 0, 0))


def _shape(columns: Sequence[Any]) -> list[tuple[int, str, date]]:
    return [(c.season, c.basis, c.as_of) for c, _ in columns]


async def test_the_lookback_keeps_the_five_latest_historical_seasons_and_both_dates_of_a_season_typed_twice() -> None:
    from api.services.financial_aid_development_service import _columns

    typed = [_typed(y) for y in range(2021, 2027)] + [_typed(2024, date(2025, 2, 1))]
    shown = _columns(typed, {2027: _native_column()}, date(2027, 4, 1), report_year=2027)
    reported = [(s, d) for s, b, d in _shape(shown) if b == "r"]
    # six typed seasons before 2027: the oldest (2020 and 2021) roll off; 2024 counts once but keeps both columns
    assert sorted({s for s, _ in reported}) == [2022, 2023, 2024, 2025, 2026]
    assert [s for s, _ in reported].count(2024) == 2
    assert [s for s, b, _ in _shape(shown) if b == "P"] == [2027]


async def test_the_lookback_keeps_every_season_in_the_window_when_fewer_than_five_were_typed() -> None:
    from api.services.financial_aid_development_service import _columns

    shown = _columns([_typed(2025), _typed(2026)], {2027: _native_column()}, date(2027, 4, 1), report_year=2027)
    assert [(s, b) for s, b, _ in _shape(shown)] == [(2025, "r"), (2026, "r"), (2027, "P")]


async def test_the_lookback_is_a_calendar_window_so_gaps_in_the_typed_years_do_not_reach_back() -> None:
    from api.services.financial_aid_development_service import _columns

    typed = [_typed(2022), _typed(2023), _typed(2026)]
    shown = _columns(typed, {2030: _native_column()}, date(2030, 4, 1), report_year=2030)
    # 2030 shows 2025-2029: 2022 and 2023 are outside the window even though fewer than five were typed after them
    assert [s for s, b, _ in _shape(shown) if b == "r"] == [2026]


async def test_the_current_seasons_own_typed_column_is_not_a_historical_season() -> None:
    from api.services.financial_aid_development_service import _columns

    typed = [_typed(y) for y in range(2021, 2028)]
    shown = _columns(typed, {}, date(2027, 4, 1), report_year=2027)
    assert sorted({s for s, b, _ in _shape(shown) if b == "r"}) == [2022, 2023, 2024, 2025, 2026, 2027]


async def test_the_dashboard_group_keeps_the_live_season_and_the_last_closed_one() -> None:
    from api.services.financial_aid_development_service import _columns

    natives = {y: _native_column() for y in (2027, 2028, 2029)}
    shown = _columns([], natives, date(2029, 4, 1), report_year=2029)
    assert [(s, b) for s, b, _ in _shape(shown)] == [(2028, "P"), (2029, "P")]


async def test_a_report_year_with_older_priced_seasons_prices_only_the_two_the_dashboard_shows() -> None:
    service = _service(_development())
    seen: list[int] = []
    real = service._decisions.season

    async def spy(year: int) -> Any:
        seen.append(year)
        return await real(year)

    service._decisions.season = spy  # type: ignore[method-assign]
    await service.development(2029)
    assert sorted(set(seen)) == [2028, 2029]


async def test_a_dated_column_for_a_season_the_dashboard_no_longer_shows_is_refused() -> None:
    from api.services.financial_aid_reports_service import ReportsRefusedError

    with pytest.raises(ReportsRefusedError, match="not shown"):
        await _service(_development()).development(2029, column=DatedColumn(season=2027, as_of=date(2027, 3, 5)))


# --- #53 (owner 2026-10-16, "go with a"): a report year with no approved rules keeps the newest approved groups ---


class _RulesFrom(FakeRules):
    """Rules approved only for the seasons in `years` (FakeRules answers every season alike)."""

    def __init__(self, years: set[int]) -> None:
        super().__init__(approved(intake_rules()))
        self.years = years

    async def latest_approved(self, year: int, sections: Any) -> Any:
        return self.version if year in self.years else None

    async def first_approved(self, year: int, sections: Any) -> Any:
        return self.first if year in self.years else None


async def test_a_report_year_with_no_approved_rules_keeps_the_newest_approved_seasons_groups() -> None:
    """2027's rules aren't approved yet, so the report would have no groups at all (`groups: []`). Ruling a: every
    column uses 2026's groups, and the report says so where staff see it."""
    out = await _service(
        _development(), register=[grant_row("reqemma00000001", "500")], fake_rules=_RulesFrom({2026})
    ).development(YEAR)
    assert [g.key for g in out.groups] == ["camp_pool", "weekend_pool", "bmitzvah_pool"]
    assert _row(out, "outside_awards", "camp_pool").values[-1] == 500.0  # 2027's grant, in 2026's summer group
    assert _row(out, "recipients", "camp_pool").values[-1] == 1.0
    [notice] = [n for n in out.not_built if n.figure == "groups_from"]
    assert notice.reason == "Groups follow 2026's rules until 2027's are approved"


async def test_unpriced_requests_under_borrowed_groups_land_in_the_borrowed_groups_not_in_no_group() -> None:
    """#3262 CodeRabbit Major: 2027's rules are a draft (never approved), so nothing in 2027 is priced and no request
    carries a pool of its own. The report's groups are 2026's (#53), and its requests must be placed by those same
    rules: Emma's posted 1,500 and both asks belong to 2026's summer group, never to "not in a group"."""
    out = await _service(_development(), store=_asks_within_cost(), fake_rules=_RulesFrom({2026})).development(YEAR)
    assert [g.key for g in out.groups] == ["camp_pool", "weekend_pool", "bmitzvah_pool"]
    assert _row(out, "camp_awards", "camp_pool").values[-1] == 1500.0
    assert _row(out, "total_requests", "camp_pool").values[-1] == 4000.0  # both attended, both asked
    assert _row(out, "not_in_group_amount", None).values[-1] == 0.0


async def test_under_borrowed_groups_a_request_on_a_session_closed_to_aid_counts_in_no_group() -> None:
    """Owner rule (item 28) holds under borrowed groups too: 2026's rules close Quest to aid, so a Quest session is in
    no group. Emma's unpriced Quest request resolves to Quest (pooled with summer) under those rules, but she also
    attended Session 2, so only the session check keeps her Quest ask out of the summer group's Total Requests."""
    closed = with_lever(intake_rules(), "programs.quest.open_to_aid", False)
    fake_rules = _RulesFrom({2026})
    fake_rules.version = fake_rules.first = approved(closed)
    store = _asks_within_cost()
    seed_request(store, "reqemmaquest001", session=1000106, ask=1000.0)
    out = await _service(_development(), store=store, fake_rules=fake_rules).development(YEAR)
    assert _row(out, "total_requests", "camp_pool").values[-1] == 4000.0  # Emma's and Liam's Session 2 asks only


async def test_the_groups_switch_to_the_report_years_own_once_they_are_approved() -> None:
    out = await _service(_development(), fake_rules=_RulesFrom({2026, 2027})).development(YEAR)
    assert [g.key for g in out.groups] == ["camp_pool", "weekend_pool", "bmitzvah_pool"]
    assert "groups_from" not in {n.figure for n in out.not_built}


async def test_with_no_approved_rules_in_any_season_there_are_no_groups_and_no_notice() -> None:
    out = await _service(_development(), fake_rules=_RulesFrom(set())).development(YEAR)
    assert out.groups == []
    assert "groups_from" not in {n.figure for n in out.not_built}


async def test_a_past_season_with_no_earlier_approved_rules_uses_the_next_approved_seasons_groups() -> None:
    """Extends #53 to past seasons: the 2025 report had `groups: []` because the lookback only looks backward. With
    nothing earlier approved it follows the nearest approved season after it (2026), and says so."""
    out = await _service(_development(), fake_rules=_RulesFrom({2026})).development(2025)
    assert [g.key for g in out.groups] == ["camp_pool", "weekend_pool", "bmitzvah_pool"]
    [notice] = [n for n in out.not_built if n.figure == "groups_from"]
    assert notice.reason == "Groups follow 2026's rules (2025 has no rules of its own)"


async def test_a_season_from_the_first_request_season_on_never_borrows_a_later_seasons_groups() -> None:
    """Only a PAST season (before requests existed) looks forward; 2026+ keeps today's behaviour exactly."""
    out = await _service(_development(), fake_rules=_RulesFrom({2028})).development(YEAR)
    assert out.groups == []
    assert "groups_from" not in {n.figure for n in out.not_built}
    out = await _service(_development(), fake_rules=_RulesFrom({2027})).development(2026)
    assert out.groups == []
    assert "groups_from" not in {n.figure for n in out.not_built}


async def test_a_past_season_takes_the_nearest_later_approved_season_not_the_newest() -> None:
    out = await _service(_development(), fake_rules=_RulesFrom({2026, 2027})).development(2025)
    [notice] = [n for n in out.not_built if n.figure == "groups_from"]
    assert notice.reason == "Groups follow 2026's rules (2025 has no rules of its own)"


async def test_the_backward_lookback_keeps_priority_over_a_later_approved_season() -> None:
    out = await _service(_development(), fake_rules=_RulesFrom({2026, 2028})).development(YEAR)
    [notice] = [n for n in out.not_built if n.figure == "groups_from"]
    assert notice.reason == "Groups follow 2026's rules until 2027's are approved"


async def test_a_past_season_with_its_own_approved_rules_uses_them_with_no_notice() -> None:
    out = await _service(_development(), fake_rules=_RulesFrom({2025, 2026})).development(2025)
    assert [g.key for g in out.groups] == ["camp_pool", "weekend_pool", "bmitzvah_pool"]
    assert "groups_from" not in {n.figure for n in out.not_built}


async def test_a_past_season_with_no_approved_rules_anywhere_is_unchanged() -> None:
    out = await _service(_development(), fake_rules=_RulesFrom(set())).development(2025)
    assert out.groups == []
    assert "groups_from" not in {n.figure for n in out.not_built}


async def test_a_dated_column_reads_a_reversal_on_its_camp_day_not_its_utc_date() -> None:
    """reversal_date is true UTC (main spec §6.2): reversed the evening of December 31 Pacific (January 1 in UTC),
    the line was no longer money given out at the end of December 31."""
    found = grouping(intake_rules(), SESSIONS)
    line = replace(
        grant_row("reqemma00000001", "500"),
        recorded_on="2026-12-01",
        is_reversed=True,
        reversal_date="2027-01-01 03:30:00.000Z",
    )
    assert grant_money([line], found, as_of=date(2026, 12, 31)) == ()
    assert len(grant_money([line], found, as_of=date(2026, 12, 30))) == 1


# --- OD-15 (owner 2026-12-08, "C"): a season with no rules of its own groups ITS OWN sessions by its rules season's ---
# The rules list programs by their own season's session ids only (no session types), so a session of the borrowing
# season with another CampMinder id finds its program through the rules season's sessions: the same session group and
# type, else the same type, else the same program family. Sessions there that disagree on the pool, or on being open
# to aid, link nothing.

SUMMER_GROUP, QUEST_GROUP, TEEN_GROUP, FAMILY_GROUP, BMITZVAH_GROUP = 9001, 9002, 9003, 9004, 9005
ADULT_GROUP, RETREAT_GROUP = 9006, 9007


def _rules_season_sessions() -> list[SessionRow]:
    """The rules season's sessions, each in its CampMinder session group."""
    groups = {
        "main": SUMMER_GROUP,
        "embedded": SUMMER_GROUP,
        "ag": SUMMER_GROUP,
        "quest": QUEST_GROUP,
        "scit": TEEN_GROUP,
        "family": FAMILY_GROUP,
        "bmitzvah": BMITZVAH_GROUP,
    }
    sessions = [replace(s, group_cm_id=groups.get(s.session_type, 0)) for s in SESSIONS]
    return [
        *(
            replace(s, group_cm_id=RETREAT_GROUP if s.cm_id == 1000402 else ADULT_GROUP)
            if s.session_type == "adult"
            else s
            for s in sessions
        ),
        SessionRow(1000109, "Peak Quest", "quest", group_cm_id=QUEST_GROUP),
        SessionRow(1000302, "Hebrew 1", "hebrew", group_cm_id=BMITZVAH_GROUP),
    ]


def _ids_only_rules() -> AidRules:
    """The rules season's rules as approved rules are written: every program by session id, none by type. Both Quests
    are camp_pool (one in Quest, one in Summer); the two adult weekends disagree (one open, one closed to aid)."""
    return with_levers(
        intake_rules(),
        {
            "programs.summer.session_types": [],
            "programs.summer.session_cm_ids": [1000101, 1000102, 1000103, 1000104, 1000105, 1000109],
            "programs.quest.session_types": [],
            "programs.quest.session_cm_ids": [1000106],
            "programs.teen.session_cm_ids": [1000107, 1000108],
            "programs.adult_weekend.session_cm_ids": [1000401],
            "programs.other.session_cm_ids": [1000402, 1000302],
        },
    )


def _past_season() -> list[SessionRow]:
    """A season before the rules season: some sessions kept their ids, others came back under new ones."""
    return [
        SessionRow(1000201, "Family Camp 3", "family", group_cm_id=FAMILY_GROUP),  # kept its id
        SessionRow(2000101, "Session 2 (old name)", "main", group_cm_id=SUMMER_GROUP),  # group and type
        SessionRow(2000106, "Canyon Quest", "quest"),  # no session group: by type
        SessionRow(2000107, "Teen Leadership Institute", "tli", group_cm_id=TEEN_GROUP),  # no tli then: by family
        SessionRow(2000201, "Winter Family Camp", "family", group_cm_id=FAMILY_GROUP),
        SessionRow(2000401, "Adult Weekend C", "adult", group_cm_id=ADULT_GROUP),  # the open adult weekend's group
        SessionRow(2000402, "Adult Weekend D", "adult"),  # by type alone the adult weekends disagree
        SessionRow(2000302, "Hebrew 3", "hebrew", group_cm_id=BMITZVAH_GROUP),  # its counterpart is closed to aid
        SessionRow(2000301, "B*Mitzvah Shabbaton", "bmitzvah", group_cm_id=BMITZVAH_GROUP),
        SessionRow(2000999, "Odd One", "other"),  # nothing like it in the rules season
    ]


async def test_a_past_session_under_a_new_id_joins_the_pool_of_its_counterpart_in_the_rules_season() -> None:
    found = grouping(_ids_only_rules(), _past_season(), counterparts=_rules_season_sessions())
    assert found.by_session[1000201] == "weekend_pool"  # its own id, as before
    assert found.by_session[2000101] == "camp_pool"  # renamed: same session group and type
    assert found.by_session[2000106] == "camp_pool"  # same type (two programs, both camp_pool and open)
    assert found.by_session[2000107] == "camp_pool"  # same program family (teen)
    assert found.by_session[2000201] == "weekend_pool"
    assert found.by_session[2000401] == "weekend_pool"  # its group settles what its type alone could not
    assert found.by_session[2000301] == "bmitzvah_pool"
    assert {g.key: g.kind for g in found.groups} == {
        "camp_pool": "summer",
        "weekend_pool": "families",
        "bmitzvah_pool": "campers",
    }


async def test_a_past_session_whose_counterparts_disagree_or_do_not_exist_is_in_no_group() -> None:
    found = grouping(_ids_only_rules(), _past_season(), counterparts=_rules_season_sessions())
    assert 2000402 not in found.by_session  # one adult weekend open, one closed: no single answer
    assert 2000999 not in found.by_session


async def test_a_past_session_like_one_closed_to_aid_stays_out() -> None:
    """Owner rule (item 28) holds through the link: the rules season's Hebrew session is in a program closed to aid,
    so a past Hebrew session under a new id is too, and counts nowhere."""
    found = grouping(_ids_only_rules(), _past_season(), counterparts=_rules_season_sessions())
    assert 2000302 not in found.by_session
    assert "bmitzvah" in found.by_family  # the open B*Mitzvah session still funds the family


async def test_without_counterparts_a_session_is_resolved_by_the_rules_alone_exactly_as_before() -> None:
    """A season with its own approved rules passes no counterparts: an unclaimed session stays out."""
    found = grouping(_ids_only_rules(), _past_season())
    assert set(found.by_session) == {1000201}


class _SessionsByYear(FakeDecisionsStore):
    """Sessions differ by season (FakeDecisionsStore answers every season alike)."""

    def __init__(self, by_year: dict[int, list[SessionRow]]) -> None:
        super().__init__()
        self.by_year = by_year
        self.sessions = by_year.get(YEAR, [])

    async def fetch_sessions(self, year: int) -> list[SessionRow]:
        return list(self.by_year.get(year, []))


def _rules_only_for(years: set[int]) -> FakeRules:
    rules = _RulesFrom(years)
    rules.version = rules.first = approved(_ids_only_rules())
    return rules


def _renamed(session: SessionRow) -> SessionRow:
    return replace(session, cm_id=session.cm_id + 2000000, name=f"{session.name} (new)")


def _session_2_renamed() -> _SessionsByYear:
    """2027's Session 2 came back under a new id (3000101); Emma's and Liam's requests are on it."""
    season = [_renamed(s) if s.cm_id == 1000101 else s for s in _rules_season_sessions()]
    store = _SessionsByYear({2026: _rules_season_sessions(), YEAR: season})
    seeded = report_season()
    store.requests = {k: replace(r, session_cm_id=3000101) for k, r in seeded.requests.items()}
    store.events, store.change_log = seeded.events, seeded.change_log
    return store


async def test_a_report_year_on_borrowed_groups_places_its_new_sessions_by_their_counterparts() -> None:
    """#53 + OD-15: 2027 follows 2026's groups until its own are approved. Session 2 came back under a new id; its
    campers and their money join 2026's summer group instead of counting nowhere."""
    store = _session_2_renamed()
    development = _development(registrations=[went(EMMA, 1000001, 3000101), went(LIAM, 1000002, 3000101)])
    out = await _service(development, store=store, fake_rules=_rules_only_for({2026})).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values[-1] == 1500.0  # Emma's posted award
    assert _row(out, "recipients", "camp_pool").values[-1] == 1.0  # Liam's award is decided, not given out
    assert _row(out, "not_in_group_amount", None).values[-1] == 0.0


async def test_a_report_year_with_its_own_rules_never_links_by_counterparts() -> None:
    """2026 and later seasons with their own approved rules are unchanged: a session their rules don't claim stays
    out, whatever an earlier season's sessions look like."""
    store = _session_2_renamed()
    development = _development(registrations=[went(EMMA, 1000001, 3000101), went(LIAM, 1000002, 3000101)])
    out = await _service(development, store=store, fake_rules=_rules_only_for({2026, YEAR})).development(YEAR)
    assert _row(out, "recipients", "camp_pool").values[-1] == 0.0
    assert "groups_from" not in {n.figure for n in out.not_built}


async def test_a_past_report_groups_its_own_renamed_sessions_into_the_next_approved_seasons_pools() -> None:
    """A past season (2025) borrows 2026's groups (#3284). Every 2025 session came back under a new id, so 2026's
    rules claim none of them; linked by their 2026 counterparts the pools keep their kinds (summer, families)."""
    store = _SessionsByYear({2026: _rules_season_sessions(), 2025: [_renamed(s) for s in _rules_season_sessions()]})
    out = await _service(_development(), store=store, fake_rules=_rules_only_for({2026})).development(2025)
    assert [(g.key, g.kind) for g in out.groups] == [
        ("camp_pool", "summer"),
        ("weekend_pool", "families"),
        ("bmitzvah_pool", "campers"),
    ]


async def test_a_past_ag_session_under_a_renamed_parent_takes_the_program_its_parent_links_to() -> None:
    """The AG rule (resolve_program's PARENT_PROGRAM_TYPES: an AG session takes its parent session's program) holds
    through the link. In the rules season the summer group's AG sessions sit under parents in different programs
    (one summer, one closed to aid), so an AG matched by its own group and type has no single answer; a renamed AG
    session takes whatever its renamed parent links to instead of dropping out while its parent counts."""
    rules = with_lever(_ids_only_rules(), "programs.other.session_cm_ids", [1000402, 1000302, 1000901])
    counterparts = [
        *_rules_season_sessions(),
        SessionRow(1000901, "Staff Session", "main", group_cm_id=9008),  # its own group, closed to aid
        SessionRow(1000905, "All-Gender Cabin (staff)", "ag", parent_cm_id=1000901, group_cm_id=SUMMER_GROUP),
    ]
    past = [
        SessionRow(2000101, "Session 2 (old name)", "main", group_cm_id=SUMMER_GROUP),
        SessionRow(
            2000103, "All-Gender Cabin-Session 2 (old name)", "ag", parent_cm_id=2000101, group_cm_id=SUMMER_GROUP
        ),
    ]
    found = grouping(rules, past, counterparts=counterparts)
    assert found.by_session[2000101] == "camp_pool"
    assert found.by_session[2000103] == "camp_pool"


# An outside fund that pays a round's decision type (its key): rounds below the line name it, never a ledger line.
FICTIONAL = FixtureSource(
    "src000000000021", "fictional grant", "Fictional Grant", "outside", False, ("summer",), "fictional_fund"
)
FICTIONAL_FUND = GrantorRecord("fictional_fund", "Fictional Fund Foundation", retired=False)


def _below_the_line(decision_type: str = "fictional_fund") -> Any:
    """report_season with Emma's posted Round 1 (1,500) sitting below the line under `decision_type`."""
    store = report_season()
    store.events = [e for e in store.events if e.request_id != "reqemma00000001"]
    event = posted("ev0000000000001", "reqemma00000001", 1, "1500", 2)
    snapshot = {
        **(event.snapshot or {}),
        "counts_toward_budget": False,
        "decision_round": 1,
        "decision_type": decision_type,
    }
    store.events.append(replace(event, snapshot=snapshot))
    return store


def _fictional_fund(**change: Any) -> FakeDevelopmentStore:
    return _development(source_rows=[FICTIONAL], grantor_rows=[FICTIONAL_FUND], **change)


async def test_an_osc_shaped_round_shows_under_its_outside_fund_in_sources() -> None:
    """A round the camp's budget leaves out is its outside fund's money: Development shows it by the grantor's name,
    paid by another funder, need-based, in the round's own group (so no 'needs a group')."""
    out = await _service(_fictional_fund(), store=_below_the_line()).development(YEAR)
    assert [
        (s.name, s.who_paid, s.incentive, s.group, s.amount, s.awards, s.needs_group, s.several_groups)
        for s in out.sources
    ] == [("Fictional Fund Foundation", "another funder", False, "camp_pool", 1500.0, 1, False, False)]
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]


async def test_an_incentive_fund_round_lands_in_of_which_incentive() -> None:
    incentive = replace(FICTIONAL, incentive=True)
    development = _development(source_rows=[incentive], grantor_rows=[FICTIONAL_FUND])
    out = await _service(development, store=_below_the_line()).development(YEAR)
    assert [(s.name, s.incentive, s.amount) for s in out.sources] == [("Fictional Fund Foundation", True, 1500.0)]
    assert _row(out, "incentive_awards", "camp_pool").values == [1500.0]


async def test_a_decision_type_that_names_no_fund_credits_nothing_and_warns_once(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level("WARNING"):
        out = await _service(_development(), store=_below_the_line("not_a_fund")).development(YEAR)
    assert out.sources == []
    assert _row(out, "total_awards", "camp_pool").values == [0.0]
    assert sum("not_a_fund" in r.getMessage() for r in caplog.records) == 1


async def test_a_decision_type_naming_a_camp_side_fund_credits_nothing_and_warns_once(
    caplog: pytest.LogCaptureFixture,
) -> None:
    camp_fund = FixtureSource("src000000000022", "camp fund grant", "Camp Fund", "camp", False, (), "camp_fund")
    development = _development(source_rows=[camp_fund])
    with caplog.at_level("WARNING"):
        out = await _service(development, store=_below_the_line("camp_fund")).development(YEAR)
    assert out.sources == []
    assert sum("camp_fund" in r.getMessage() for r in caplog.records) == 1


async def test_the_funds_own_ledger_line_on_the_rounds_camper_and_session_is_counted_once() -> None:
    """Review focus 5 end to end: a ledger line is keyed by its DESCRIPTION, the round by its FUND. When that fund's
    own line sits on the round's camper and session, the money is the line's alone, never the line's plus the round's."""
    line = replace(grant_row("reqemma00000001", "1500"), grantor_key="fictional_fund", source_key="fictional grant")
    out = await _service(_fictional_fund(), store=_below_the_line(), register=[line]).development(YEAR)
    assert _row(out, "total_awards", "camp_pool").values == [1500.0]
    assert [(s.name, s.amount, s.awards) for s in out.sources] == [("Fictional Fund Foundation", 1500.0, 1)]


async def test_a_rounds_credit_never_hides_its_funds_needs_a_group_on_the_funds_own_lines() -> None:
    """The round is exempt from 'needs a group' because it sits in its request's group; the fund's own ledger line in
    that group is not, and folding both into one sources line must keep the line's flag, whichever comes first."""
    no_families = FixtureSource("src000000000023", "later grant", "Later Grant", "outside", False, (), "fictional_fund")
    line = replace(
        grant_row("reqemma00000001", "200"),
        grantor_key="fictional_fund",
        source_key="later grant",
        session_cm_id=0,
    )
    development = _development(source_rows=[no_families], grantor_rows=[FICTIONAL_FUND])
    out = await _service(development, store=_below_the_line(), register=[line]).development(YEAR)
    assert [(s.name, s.group, s.amount, s.needs_group) for s in out.sources] == [
        ("Fictional Fund Foundation", "camp_pool", 1700.0, True)
    ]


async def test_campers_helped_counts_everyone_with_aid_once_including_money_in_no_group() -> None:
    """CSTATE-CSS-X2 (owner 12-08, A): Today's headline counts distinct campers helped, each once, a household whose
    grant names no camper as one, including money no group holds, unlike Recipients, which adds up the groups."""
    development = _development(
        registrations=[went(EMMA, 1000001), went(BMITZVAH_KID, BMITZVAH_HOME, 1000301, session_type="bmitzvah")]
    )
    out = await _service(development, register=[_household_line("400", household=BMITZVAH_HOME)]).development(YEAR)
    assert _row(out, "recipients", None).values == [1.0]  # Emma: the line in no group is no group's recipient
    assert out.campers_helped == 2  # Emma, and the household the no-group line helped
    # Owner 12-09: the same two, split. campers_helped stays the whole count; families_helped is the household part,
    # so the label reads "2 helped · 1 camper · 1 family" with nothing moved.
    assert out.families_helped == 1


def _funder_line(name: str, amount: float, group: str = "camp_pool") -> DevelopmentSourceOut:
    return DevelopmentSourceOut(
        source_key=f"funder:{name}",
        name=name,
        who_paid="another funder",
        incentive=False,
        group=group,
        group_label=group,
        amount=amount,
        awards=1,
    )


async def test_the_other_funders_fold_splits_its_households_from_its_campers() -> None:
    """Owner 12-09: the folded key's helped count splits like the headline. A household grant is a negated id in the
    helped set; `campers` stays the whole distinct count and `families` is the household part of it."""
    funders = [_funder_line(f"Funder {i + 1}", 900 - i * 50) for i in range(9)]
    helped = {"Funder 7": {1, -50}, "Funder 8": {1, -50, -51}, "Funder 9": {2}}
    fold = other_funders(funders, helped)
    assert fold is not None
    assert (fold.campers, fold.families) == (4, 2)


async def test_the_other_funders_fold_counts_each_camper_once_across_its_funders() -> None:
    """CSTATE-CSS-X2 (owner 12-08, ruling #61: campers helped, each camper once): Today's bar folds every outside
    funder past the top six into one "N other funders" key when there are more than seven, and that key counts the
    DISTINCT campers the folded funders helped. A camper two folded funders helped is one camper, never two."""
    funders = [_funder_line(f"Funder {i + 1}", 900 - i * 50) for i in range(9)]
    camp = DevelopmentSourceOut(
        source_key="",
        name="The camp's awards",
        who_paid="the camp",
        incentive=False,
        group="camp_pool",
        group_label="camp_pool",
        amount=5000,
        awards=40,
    )
    helped = {"Funder 7": {1, 2}, "Funder 8": {2, 3}, "Funder 9": {3}, "The camp's awards": {1, 2, 3, 4}}
    fold = other_funders([camp, *funders], helped)
    assert fold is not None
    assert fold.names == ["Funder 7", "Funder 8", "Funder 9"]
    assert fold.campers == 3  # 1, 2 and 3: the funders' own counts would add up to 5


async def test_the_other_funders_fold_ranks_a_funder_by_all_its_lines_then_by_name() -> None:
    """A funder paying in two groups is ranked by its whole amount, as the bar names it once; equal amounts go by name,
    so the fold never depends on the order the lines arrive in."""
    lines = [_funder_line(f"F{i}", 100) for i in range(8)] + [_funder_line("F7", 50, group="weekend_pool")]
    fold = other_funders(list(reversed(lines)), {})
    assert fold is not None
    # F7 has 150 in all, so it ranks first; F0..F6 tie at 100 and go by name; the last two fold.
    assert fold.names == ["F5", "F6"]
    assert fold.campers == 0


async def test_seven_or_fewer_outside_funders_fold_nothing() -> None:
    lines = [_funder_line(f"F{i}", 100) for i in range(7)]
    assert other_funders(lines, {"F0": {1}}) is None


# A camp match fund is data: a camp-side fund not by request, in the season's terms (fictional).
MATCH_FUND = "riverbend_match"


def _match_development(*, incentive: bool, extra_funds: Sequence[GrantorRecord] = ()) -> FakeDevelopmentStore:
    terms = FundTerms(MATCH_FUND, 2017, "camp", False, frozenset(), incentive, False, "", "2026-12-07 00:00:00.000Z")
    record = SimpleNamespace(id="aftmatch00000001", **fund_terms_record(terms))
    return _development(
        grantor_rows=[GrantorRecord(MATCH_FUND, "Riverbend Match", retired=False), *extra_funds], terms_rows=[record]
    )


def _match_season(fund: str = MATCH_FUND) -> Any:
    """Emma's posted Round 1 of 800: regular 300 plus a 500 match from `fund`."""
    store = report_season()
    store.events = [e for e in store.events if e.request_id != "reqemma00000001"]
    event = posted("ev0000000000001", "reqemma00000001", 1, "800", 2)
    recorded = DecisionEvent(
        id="ev0000000000000",
        request_id="reqemma00000001",
        round=1,
        kind="match",
        created=event.created - timedelta(days=1),
        amount=Decimal(500),
        snapshot={"fund": fund, "source": "staff"},
    )
    store.events += [recorded, replace(event, snapshot={**(event.snapshot or {}), "match": "500"})]
    return store


async def test_sources_name_the_match_fund_from_data() -> None:
    """N5: Round 1's match part is the camp's money under the fund's name from the data, the rest stays the camp's;
    the camp's total is unchanged, and the fund counts as incentive only because its terms say so."""
    out = await _service(_match_development(incentive=True), store=_match_season()).development(YEAR)
    assert [(s.name, s.who_paid, s.incentive, s.group, s.amount, s.awards) for s in out.sources] == [
        ("The camp's awards", "the camp", False, "camp_pool", 300.0, 1),
        ("Riverbend Match", "the camp", True, "camp_pool", 500.0, 1),
    ]
    assert _row(out, "total_awards", "camp_pool").values == [800.0]
    assert _row(out, "incentive_awards", "camp_pool").values == [500.0]
    plain = await _service(_match_development(incentive=False), store=_match_season()).development(YEAR)
    assert _row(plain, "incentive_awards", "camp_pool").values == [0.0]
    assert [(s.name, s.incentive) for s in plain.sources] == [("The camp's awards", False), ("Riverbend Match", False)]


async def test_a_match_naming_a_fund_that_is_no_match_fund_credits_the_camp_alone_and_warns_once(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level("WARNING"):
        out = await _service(_match_development(incentive=True), store=_match_season("not_a_fund")).development(YEAR)
    assert [(s.name, s.amount) for s in out.sources] == [("The camp's awards", 800.0)]
    assert _row(out, "incentive_awards", "camp_pool").values == [0.0]
    assert sum("not_a_fund" in r.getMessage() for r in caplog.records) == 1


async def test_a_retired_match_fund_still_names_its_posted_match() -> None:
    """A fund retired after its match posted still names that money; it never slides back onto the camp line."""
    development = _match_development(incentive=True)
    development.grantor_rows = [GrantorRecord(MATCH_FUND, "Riverbend Match", retired=True)]
    out = await _service(development, store=_match_season()).development(YEAR)
    assert [(s.name, s.amount) for s in out.sources] == [("The camp's awards", 300.0), ("Riverbend Match", 500.0)]
    assert _row(out, "incentive_awards", "camp_pool").values == [500.0]


async def test_a_converted_round_1_keeps_its_match_under_the_fund_in_development() -> None:
    """N10: the converted Round 1 holds only a match lock (not posted); its 500 is still the fund's money, Posted."""
    store = report_season()
    store.events = [e for e in store.events if e.request_id != "reqemma00000001"]
    event = posted("ev0000000000001", "reqemma00000001", 1, "500", 2)
    recorded = DecisionEvent(
        id="ev0000000000000",
        request_id="reqemma00000001",
        round=1,
        kind="match",
        created=event.created - timedelta(days=1),
        amount=Decimal(500),
        snapshot={"fund": MATCH_FUND, "source": "staff"},
    )
    lock = {**(event.snapshot or {}), "match": "500", "match_fund": MATCH_FUND, "regular_open": True}
    store.events += [recorded, replace(event, snapshot=lock)]
    out = await _service(_match_development(incentive=True), store=store).development(YEAR)
    assert [(s.name, s.amount) for s in out.sources] == [("Riverbend Match", 500.0)]
    assert _row(out, "total_awards", "camp_pool").values == [500.0]
    assert _row(out, "incentive_awards", "camp_pool").values == [500.0]


async def test_a_late_match_the_nightly_tick_posts_from_a_regular_line_is_named_from_kindreds_record() -> None:
    """Owner 12-09: the match reaches CampMinder as regular camp aid. Emma's Round 1 posted 1,500, then a 500 match
    recorded; CampMinder holds a regular 500 beside it, no match fund line. The nightly tick marks the match Posted, and
    Development names it from Kindred's own record (the match event's fund), never from the CampMinder line."""
    store = report_season()
    # Round 1 posted March 1 and the match recorded March 2, both before the nightly tick writes (the fake's clock).
    first = posted("ev0000000000001", "reqemma00000001", 1, "1500", 2, on=date(2027, 3, 1))
    store.events = [e for e in store.events if e.request_id != "reqemma00000001"] + [first]
    store.events.append(
        DecisionEvent(
            id="ev0000000000m01",
            request_id="reqemma00000001",
            round=1,
            kind="match",
            created=first.created + timedelta(days=1),
            amount=Decimal(500),
            snapshot={"fund": MATCH_FUND, "source": "staff"},
        )
    )
    seed_line(store, 9000, "1500", posted=datetime(2027, 3, 1, 18, 0, tzinfo=UTC))
    seed_line(store, 9001, "500", posted=datetime(2027, 3, 5, 18, 0, tzinfo=UTC))
    store.synced_at = datetime(2027, 3, 6, 9, 0, tzinfo=UTC)

    async def no_rows(year: int) -> list[Any]:
        return []

    decisions = FinancialAidDecisionsService(store, FakeRules(approved(intake_rules())), no_rows, clock=lambda: NOW)
    assert (await decisions.ledger_ticks(YEAR)).ticked == 1
    assert [(e.kind, e.amount) for e in store.events[-1:]] == [("match_post", Decimal(500))]
    out = await _service(_match_development(incentive=True), store=store).development(YEAR)
    assert [(s.name, s.amount) for s in out.sources] == [("The camp's awards", 1500.0), ("Riverbend Match", 500.0)]
    assert _row(out, "total_awards", "camp_pool").values == [2000.0]
    assert _row(out, "incentive_awards", "camp_pool").values == [500.0]
