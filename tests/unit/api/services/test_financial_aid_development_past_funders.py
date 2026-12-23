"""Reports › Development's funder lines in every column the dashboard works out (owner 2026-12-22): the rebuilt past
seasons, the dashboard's own last season, and an as-of day. Each funder's own dollars, from the lines and by the rule its
column's "outside grants, every funder" is summed from; only a typed "as reported" column stays blank. Today reads the
same response, so what another column adds never sits in `sources`. The clock is April 1 2027. Fictional only."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from api.dependencies import aid_past_seasons_cache
from api.schemas.financial_aid_reports import DatedColumn
from api.services.financial_aid_development_repository import GrantorRecord
from api.services.financial_aid_development_service import FinancialAidDevelopmentService
from api.services.financial_aid_grants_register import RegisterRow
from bunking.financial_aid.rules import AidRules
from tests.unit.api.services.decisions_fakes import FakeRules, approved
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, FixtureSource, went
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.reports_fakes import report_season
from tests.unit.api.services.test_financial_aid_development_past_seasons import (
    HOME,
    LIAM_HOME,
    SAMUEL,
    WEEKEND_HOME,
    _history,
    _line,
)
from tests.unit.api.services.test_financial_aid_development_service import (
    EMMA,
    LIAM,
    NOW,
    _development,
    _match_development,
    _match_season,
    _no_group_line,
    _row,
    _RulesFrom,
    _terms,
)

pytestmark = pytest.mark.asyncio

SPRING = "regional grant 2"
FUNDS = [
    GrantorRecord("regional_fund", "Regional Camp Fund", retired=False),
    GrantorRecord("valley_fund", "Valley Fund", retired=False),
    GrantorRecord("harbor_fund", "Harbor Fund", retired=True),  # retired since: its past money still has its name
    GrantorRecord("weekend_fund", "Weekend Fund", retired=False),
]
SOURCES = [
    FixtureSource("src01", "regional grant", "Regional grant", "outside", False, ("summer",), "regional_fund"),
    FixtureSource("src02", SPRING, "Regional grant (spring)", "outside", False, ("summer",), "regional_fund"),
    FixtureSource("src03", "valley grant", "Valley grant", "outside", False, (), "valley_fund"),
    FixtureSource("src04", "harbor grant", "Harbor grant", "outside", False, ("summer",), "harbor_fund"),
    FixtureSource("src05", "weekend grant", "Weekend grant", "outside", False, ("family_camp",), "weekend_fund"),
]
LIAMS: dict[str, Any] = {"person": LIAM, "household": LIAM_HOME}
WEEKEND: dict[str, Any] = {"person": 0, "household": WEEKEND_HOME, "session": 1000201, "family": "family_camp"}

LIVE = [_line("500"), _line("90", "valley grant", **LIAMS)]
PAST: dict[int, list[RegisterRow]] = {
    2024: [
        _line("700.10"),
        _line("50.05", SPRING, **LIAMS),
        _line("1000", "harbor grant"),
        _line("25", "regional grant", **WEEKEND),
        _no_group_line("150.25"),  # Valley Fund's, and nobody can place it
        _line("9999", is_reversed=True, reversal_date="2024-03-01"),
        _line("8888", person=1000099, household=1000099),  # attended nothing
    ],
    2025: [_line("300"), _line("40", "harbor grant", **LIAMS), _line("2000", "weekend grant", **WEEKEND)],
}


def _store(*seasons: int, **change: Any) -> FakeDevelopmentStore:
    store = _development(source_rows=list(SOURCES), grantor_rows=list(FUNDS), **change)
    for season in seasons:
        store.registrations += [
            went(person, home, year=season, start=date(season, 6, 20))
            for person, home in ((EMMA, HOME), (LIAM, LIAM_HOME))
        ]
        store.registrations.append(
            went(SAMUEL, WEEKEND_HOME, 1000201, session_type="family", year=season, start=date(season, 5, 28))
        )
    return store


def _reports(
    past: Mapping[int, Sequence[RegisterRow]] = PAST,
    *,
    live: Sequence[RegisterRow] = tuple(LIVE),
    store: FakeDevelopmentStore | None = None,
    typed: Sequence[int] = (2024, 2025, 2026),
    rules: FakeRules | None = None,
    cached: bool = False,
) -> FinancialAidDevelopmentService:
    async def rows(year: int) -> Sequence[RegisterRow]:
        return list(live) if year == YEAR else list(past.get(year, ()))

    return FinancialAidDevelopmentService(
        report_season(),
        rules or FakeRules(approved(intake_rules())),
        rows,
        store or _store(2024, 2025),
        _history(*typed),
        clock=lambda: NOW,
        past_cache=aid_past_seasons_cache if cached else None,
    )


def _past(out: Any) -> list[tuple[str, str, list[float | None]]]:
    return [(s.name, s.group, s.past) for s in (*out.sources, *out.past_sources) if s.who_paid == "another funder"]


def _adds_up(out: Any) -> dict[int, Decimal]:
    """Each rebuilt season's funder lines, summed, after checking they equal its outside totals to the cent: every
    funder's, and each group's. A dashboard column that isn't the live one adds up the same way."""
    sums: dict[int, Decimal] = {}
    for index, column in enumerate(out.columns):
        lines = [(group, amounts[index]) for _, group, amounts in _past(out)]
        live = column.season == out.year and column.basis == "P" and column.as_of == out.figures_on
        if live or (column.basis == "r" and not column.rebuilt):
            assert all(amount is None for _, amount in lines), column.label
            continue
        by_group: dict[str, Decimal] = defaultdict(Decimal)
        for group, amount in lines:
            by_group[group] += Decimal(str(amount))
        total = sum(by_group.values(), Decimal(0))
        if column.rebuilt:
            sums[column.season] = total
        assert total == Decimal(str(_row(out, "outside_awards", None).values[index]))
        for g in out.groups:
            assert by_group[g.key] == Decimal(str(_row(out, "outside_awards", g.key).values[index])), g.key
    return sums


async def test_each_past_seasons_funder_lines_add_up_to_its_outside_total_to_the_cent() -> None:
    out = await _reports().development(YEAR)
    assert _adds_up(out) == {2024: Decimal("1925.40"), 2025: Decimal(2340)}


async def test_a_funders_past_dollars_sit_on_its_own_line_and_past_only_funders_follow_largest_first() -> None:
    """Zero where a rebuilt season has nothing from a funder; blank in the typed 2026 column and the live one, whose
    figure is `amount`. A funder's money in another group is its own line, as in the live column."""
    out = await _reports().development(YEAR)
    assert _past(out) == [
        ("Regional Camp Fund", "camp_pool", [750.15, 300.0, None, None]),
        ("Valley Fund", "camp_pool", [0.0, 0.0, None, None]),
        ("Weekend Fund", "weekend_pool", [0.0, 2000.0, None, None]),
        ("Harbor Fund", "camp_pool", [1000.0, 40.0, None, None]),
        ("Valley Fund", "", [150.25, 0.0, None, None]),
        ("Regional Camp Fund", "weekend_pool", [25.0, 0.0, None, None]),
    ]
    assert [(s.name, s.amount) for s in out.sources] == [
        ("The camp's awards", 1500.0),
        ("Regional Camp Fund", 500.0),
        ("Valley Fund", 90.0),
    ]
    assert {(s.amount, s.awards, s.funder_campers, s.funder_families) for s in out.past_sources} == {(0.0, 0, 0, 0)}


async def test_the_camps_own_lines_carry_no_past_figure() -> None:
    out = await _reports().development(YEAR)
    assert [s.past for s in out.sources if s.who_paid == "the camp"] == [[None, None, None, None]]


async def test_nothing_the_live_season_says_moves_when_past_funders_have_money() -> None:
    """Today reads `sources`, the helped counts and the folded funders from this response: with eight live funders the
    fold is on, and forty past-only ones change none of it."""
    many = [
        FixtureSource(f"srcx{n:02d}", f"grant {n}", f"Grant {n}", "outside", False, ("summer",), f"fund_{n}")
        for n in range(48)
    ]
    live = [_line(str(100 + n), f"grant {n}") for n in range(8)]
    past = {2025: [_line(str(5000 + n), f"grant {n}") for n in range(4, 48)]}

    async def read(lines: Mapping[int, Sequence[RegisterRow]]) -> Any:
        store = _store(2025)
        store.source_rows += many
        store.grantor_rows += [GrantorRecord(f"fund_{n}", f"Fund {n}", retired=False) for n in range(48)]
        return await _reports(lines, live=live, store=store, typed=(2025, 2026)).development(YEAR)

    without, found = await read({}), await read(past)
    assert len(found.past_sources) == 40
    assert without.past_sources == []
    assert found.other_funders is not None

    def live_only(out: Any) -> Any:
        """The whole response less what a rebuilt column may move: its own cells, and the past funder lines."""
        kept = out.model_dump(exclude={"past_sources"})
        for source in kept["sources"]:
            source["past"] = source["past"][1:]
        for row in kept["rows"]:
            row["values"] = row["values"][1:]
        return kept

    assert live_only(found) == live_only(without)


async def test_a_line_wears_the_report_years_incentive_mark_whatever_the_past_season_called_it() -> None:
    store = _store(2025)
    store.terms_rows = [_terms(2017, incentive=True), _terms(YEAR, incentive=False)]
    store.terms_rows += [_terms(2017, "harbor_fund", incentive=False), _terms(YEAR, "harbor_fund", incentive=True)]
    out = await _reports({2025: [_line("300"), _line("40", "harbor grant")]}, store=store, typed=(2025,)).development(
        YEAR
    )
    [regional] = [s for s in out.sources if s.name == "Regional Camp Fund"]
    [harbor] = out.past_sources
    assert (regional.incentive, regional.past) == (False, [300.0, None])
    assert (harbor.incentive, harbor.past) == (True, [40.0, None])
    assert _row(out, "incentive_awards", "camp_pool").values == [300.0, 0.0]  # the season's own label, in the total


async def test_a_fund_that_is_the_camps_own_now_keeps_its_past_outside_money_as_another_funders() -> None:
    store = _store(2025)
    now_camps = _terms(YEAR, "harbor_fund")
    now_camps.side = "camp"
    store.terms_rows = [_terms(2017, "harbor_fund"), now_camps]
    out = await _reports({2025: [_line("40", "harbor grant")]}, store=store, typed=(2025,)).development(YEAR)
    assert [(s.name, s.who_paid, s.past) for s in out.past_sources] == [("Harbor Fund", "another funder", [40.0, None])]
    assert _adds_up(out) == {2025: Decimal(40)}


async def test_a_past_only_line_in_no_group_says_why_by_the_report_years_facts() -> None:
    out = await _reports().development(YEAR)
    facts = {(s.name, s.group): (s.group_label, s.needs_group, s.several_groups) for s in out.past_sources}
    assert facts[("Valley Fund", "")] == ("", True, False)
    assert facts[("Harbor Fund", "camp_pool")][0] == next(g.label for g in out.groups if g.key == "camp_pool")


async def test_a_past_reports_every_column_is_rebuilt_so_every_funder_line_is_a_past_one() -> None:
    out = await _reports(typed=(2024, 2025)).development(2025)
    assert out.sources == []
    assert _adds_up(out) == {2024: Decimal("1925.40"), 2025: Decimal(2340)}
    assert [(s.name, s.group) for s in out.past_sources][:3] == [
        ("Weekend Fund", "weekend_pool"),
        ("Regional Camp Fund", "camp_pool"),
        ("Harbor Fund", "camp_pool"),
    ]


async def test_an_as_of_column_shows_each_funders_dollars_as_of_that_day() -> None:
    """A funder whose money came in after the day reads $0, and one that had money then and none now gets a line."""
    live = [
        _line("500", recorded_on="2027-02-01"),
        _line("90", "valley grant", recorded_on="2027-03-20", **LIAMS),
        _line("60", "harbor grant", recorded_on="2027-02-10", is_reversed=True, reversal_date="2027-03-25"),
    ]
    out = await _reports(live=live).development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5)))
    assert [c.label for c in out.columns] == ["2024", "2025", "2026 (as reported)", "2027", "2027 as of Mar 5"]
    assert {(name, group): amounts[2:] for name, group, amounts in _past(out)} == {
        ("Regional Camp Fund", "camp_pool"): [None, None, 500.0],
        ("Valley Fund", "camp_pool"): [None, None, 0.0],
        ("Harbor Fund", "camp_pool"): [None, None, 60.0],
        ("Weekend Fund", "weekend_pool"): [None, None, 0.0],
        ("Valley Fund", ""): [None, None, 0.0],
        ("Regional Camp Fund", "weekend_pool"): [None, None, 0.0],
    }
    assert _adds_up(out)[2025] == 2340


NEXT = YEAR + 1  # a report whose last season is one the dashboard prices itself


async def test_the_dashboards_own_last_season_shows_what_its_own_report_does() -> None:
    """The 2028 report's 2027 column: each funder's line reads 2027's own figure, and a funder with nothing in 2028 gets
    a line after this season's."""
    lines = {**PAST, NEXT: [_line("70", "valley grant")]}
    own = await _reports(lines).development(YEAR)
    out = await _reports(lines, store=_store(2024, 2025, NEXT)).development(NEXT)
    at = next(i for i, c in enumerate(out.columns) if (c.season, c.basis) == (YEAR, "P"))
    theirs = {(s.name, s.group): s.amount for s in own.sources if s.who_paid == "another funder"}
    assert theirs == {("Regional Camp Fund", "camp_pool"): 500.0, ("Valley Fund", "camp_pool"): 90.0}
    assert {(name, group): amounts[at] for name, group, amounts in _past(out) if amounts[at]} == theirs
    assert [(s.name, s.amount) for s in out.sources if s.who_paid == "another funder"] == [("Valley Fund", 70.0)]
    assert "Regional Camp Fund" in {s.name for s in out.past_sources}
    assert _adds_up(out) == {2024: Decimal("1925.40"), 2025: Decimal(2340)}


async def test_a_dashboard_column_with_no_groups_has_blank_funder_lines_as_its_total_is() -> None:
    """2027 with no approved rules (or an as-of day before their approval) has no groups, so nobody can say what each
    funder gave: blank beside a blank total, never $0."""
    out = await _reports(rules=_RulesFrom({NEXT}), store=_store(2024, 2025, NEXT)).development(NEXT)
    at = next(i for i, c in enumerate(out.columns) if (c.season, c.basis) == (YEAR, "P"))
    assert _row(out, "outside_awards", None).values[at] is None
    assert _past(out)
    assert all(amounts[at] is None for _, _, amounts in _past(out))


class _RenamedPool(FakeRules):
    """2028's rules give the weekend pool a new key; every other season keeps the old one."""

    async def latest_approved(self, year: int, sections: Any) -> Any:
        if year != NEXT or self.version is None:
            return self.version
        renamed = self.version.document.model_dump_json().replace('"weekend_pool"', '"weekends_2028"')
        return approved(AidRules.model_validate_json(renamed))


async def test_a_group_the_report_year_no_longer_has_still_reads_by_its_name() -> None:
    """2027's own column is grouped by 2027's rules, so its line can be in a pool 2028 dropped: staff read that pool's
    name, never its key."""
    live = [_line("350", "weekend grant", **WEEKEND)]
    rules = _RenamedPool(approved(intake_rules()))
    own = await _reports(live=live, store=_store(YEAR), rules=rules).development(YEAR)
    out = await _reports(live=live, store=_store(YEAR, NEXT), rules=rules).development(NEXT)
    label = next(g.label for g in own.groups if g.key == "weekend_pool")
    assert "weekend_pool" not in {g.key for g in out.groups}
    [weekend] = [s for s in out.past_sources if s.name == "Weekend Fund"]
    assert (weekend.group, weekend.group_label) == ("weekend_pool", label)
    assert 350.0 in weekend.past


async def test_a_camp_match_funds_line_reads_its_own_dollars_in_a_dashboard_column_and_stays_blank_in_a_past_one() -> (
    None
):
    """The camp's own money under its fund's name (N5). A rebuilt season's camp awards are one stored figure, never
    split, so there the line has nothing to read."""
    out = await FinancialAidDevelopmentService(
        _match_season(),
        FakeRules(approved(intake_rules())),
        _no_rows,
        _match_development(incentive=True),
        _history(2025, 2026),
        clock=lambda: NOW,
    ).development(NEXT)
    own = [(c.season, c.basis) for c in out.columns]
    assert own == [(2025, "r"), (2026, "r"), (YEAR, "P"), (NEXT, "P")]
    [match] = out.past_sources  # nothing was matched in 2028
    assert (match.name, match.who_paid, match.incentive) == ("Riverbend Match", "the camp", True)
    assert (match.group, match.amount, match.awards) == ("camp_pool", 0.0, 0)
    assert match.past == [None, None, 500.0, None]


async def _no_rows(_year: int) -> Sequence[RegisterRow]:
    return []


async def test_with_no_approved_rules_anywhere_the_funder_lines_are_blank_as_their_total_is() -> None:
    out = await _reports(rules=FakeRules(None)).development(YEAR)
    assert out.past_sources == []
    assert all(amounts == [None] * len(out.columns) for _, _, amounts in _past(out))
    assert _row(out, "outside_awards", None).values[:2] == [None, None]


async def test_a_funder_whose_past_money_nets_to_nothing_gets_no_line() -> None:
    lines = [_line("40", "harbor grant"), _line("-40", "harbor grant")]
    out = await _reports({2025: lines}, typed=(2025,)).development(YEAR)
    assert out.past_sources == []
    assert _adds_up(out) == {2025: Decimal(0)}


async def test_a_kept_past_season_holds_one_figure_a_funder_and_group_not_its_lines() -> None:
    lines = [_line("10") for _ in range(50)] + [_line("5", SPRING)] * 50
    out = await _reports({2025: lines}, typed=(2025,), cached=True).development(YEAR)
    again = await _reports({}, typed=(2025,), cached=True).development(YEAR)  # read from the cache
    assert again == out
    [kept] = [entry[1] for entry in aid_past_seasons_cache._entries.values()]
    assert dict(kept.funders) == {("funder:regional_fund", "camp_pool"): Decimal(750)}


async def test_a_line_with_no_directory_row_keeps_its_descriptions_line() -> None:
    """As the live column does: a payer the directory doesn't list shows its description, on the same line."""
    store = _store(2025)
    store.grantor_rows = [g for g in FUNDS if g.key != "regional_fund"]
    out = await _reports({2025: [_line("300")]}, store=store, typed=(2025,)).development(YEAR)
    assert _past(out)[0] == ("Regional grant", "camp_pool", [300.0, None])
    assert out.past_sources == []


async def test_the_register_row_reads_are_the_past_builds_own() -> None:
    """No past season is read again for its funders: one register read a season, as before."""
    reads: list[int] = []

    async def rows(year: int) -> Sequence[RegisterRow]:
        reads.append(year)
        return [] if year == YEAR else [_line("300")]

    await FinancialAidDevelopmentService(
        report_season(),
        FakeRules(approved(intake_rules())),
        rows,
        _store(2024, 2025),
        _history(2024, 2025),
        clock=lambda: NOW,
    ).development(YEAR)
    assert sorted(y for y in reads if y != YEAR and y < 2026) == [2024, 2025]
