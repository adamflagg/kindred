"""The committee's year-over-year tables (clean spec §9.7 RPT-1, RPT-2, RPT-6, RPT-7, RPT-8, RPT-13, RPT-24): a
priced season (P) beside finance's typed history (r). Fictional rules (budget 500,000: camp 80%, weekends 15%,
b'mitzvah 5%), families and figures only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from bunking.financial_aid.reports.committee import (
    NO_DEADLINE_CUT_GAP,
    PHASE_BOUNDARY_GAP,
    NativeSeason,
    committee_tables,
    native_appeals,
    native_applications,
    native_budget,
    native_phases,
    native_round1_pct,
)
from bunking.financial_aid.reports.history import ReportedFigure
from bunking.financial_aid.reports.statistics import statistics
from tests.unit.bunking.financial_aid.fixtures import fictional_rules
from tests.unit.bunking.financial_aid.report_fixtures import req, rnd

RULES = fictional_rules()
EARLY = datetime(2027, 1, 20, 18, 0, tzinfo=UTC)
LATE = datetime(2027, 2, 20, 18, 0, tzinfo=UTC)
CUTOFF = datetime(2027, 2, 2, 8, 0, tzinfo=UTC)  # the first instant after Feb 1 ends, camp time


def _season(*requests: object) -> NativeSeason:
    return NativeSeason(
        year=2027,
        document=RULES,
        requests=tuple(requests),  # type: ignore[arg-type]
        as_of=date(2027, 4, 1),
        cutoff=date(2027, 2, 1),
        cutoff_instant=CUTOFF,
    )


def _typed(
    metric: str,
    value: str,
    *,
    year: int = 2026,
    pool: str = "",
    tier: int = 0,
    phase: int = 0,
    at: str = "season_end",
    as_of: date | None = None,
) -> ReportedFigure:
    return ReportedFigure(
        year=year,
        view="finance",
        metric=metric,
        pool=pool,
        tier=tier,
        phase=phase,
        at=at,  # type: ignore[arg-type]
        as_of=as_of or date(year, 10, 10),
        value=Decimal(value),
    )


SEASON = _season(
    req("reqemma00000001", rnd(1, ask="4000", posted="1500"), rnd(2, ask="800", posted="300"), received_at=EARLY),
    req("reqliam00000001", rnd(1, ask="2000", posted="1000"), household=1000002, received_at=LATE),
    req(
        "reqnoah00000001", rnd(1, ask="3000", posted="900"), household=1000003, standing="cancelled", received_at=EARLY
    ),
    req(
        "reqolivia000001",
        rnd(1, ask="1000", posted="400", pool="weekend_pool"),
        household=1000004,
        pool="weekend_pool",
        table="family",
        received_at=None,
    ),
)


def test_a_priced_seasons_phase_row_splits_round_1_at_the_deadline_with_appeals_and_the_total() -> None:
    """RPT-1 (D155, ruled; replaces the pre-ruling test that expected phases 1 and 2 empty): the cut is the
    application deadline, so a season whose deadline is known shows all three phases."""
    season = replace(SEASON, deadline_instant=CUTOFF)
    row = next(r for r in committee_tables([season], []).phases if r.basis == "P")
    assert row.phases == (Decimal(1500), Decimal(1000), Decimal(300))
    assert row.total == Decimal(3200)  # 1,500 + 300 + 1,000 + 400; the cancelled 900 is out (D129)
    assert (row.budget, row.variance, row.side) == (Decimal(500000), Decimal(-496800), "under")
    assert row.total_pct_of_budget == Decimal("0.6")
    assert row.reconciliation == Decimal(400)  # Olivia has no received date: in no Round 1 phase
    assert row.gaps == ()


def test_a_typed_phase_row_computes_every_percent_and_shows_the_gap_and_the_band() -> None:
    """RPT-1 history: dollars typed, percentages computed; "total − Σ phases" shows any gap; the band is typed."""
    figures = [
        _typed("phase_awarded", "300000", phase=1, as_of=date(2026, 3, 2)),
        # The band reads As offered (owner N2 = C): the deck's phase 1 pull, so the position still has a figure.
        _typed("phase_awarded", "300000", phase=1, at="pull", as_of=date(2026, 3, 2)),
        _typed("phase_awarded", "100000", phase=2),
        _typed("phase_awarded", "50000", phase=3),
        _typed("awarded", "460000"),
        _typed("budget", "500000"),
        _typed("phase_band_low", "51", phase=1),
        _typed("phase_band_high", "55", phase=1),
    ]
    row = committee_tables([], figures).phases[0]
    assert (row.year, row.basis) == (2026, "r")
    assert row.pct_of_budget == (Decimal("60.0"), Decimal("20.0"), Decimal("10.0"))
    assert row.share_of_phases == (Decimal("66.7"), Decimal("22.2"), Decimal("11.1"))
    assert row.reconciliation == Decimal(10000)
    assert (row.variance, row.side) == (Decimal(-40000), "under")
    assert row.phase_as_of[0] == date(2026, 3, 2)
    band = row.bands[0]
    assert band is not None
    assert (band.low, band.high, band.position) == (Decimal("255000.00"), Decimal("275000.00"), "above")
    assert row.bands[1] is None


def test_applications_split_at_the_cutoff_by_received_date_per_pool_and_in_total() -> None:
    """RPT-2 / RPT-6: received (cancelled included) by the cutoff, since, and the season's end."""
    rows = [r for r in committee_tables([SEASON], []).applications if r.basis == "P"]
    camp = next(r for r in rows if r.pool == "camp_pool")
    assert camp.at_cutoff is not None
    assert camp.since is not None
    assert camp.season_end is not None
    assert (camp.at_cutoff.apps, camp.at_cutoff.asked) == (2, Decimal(7000))
    assert (camp.since.apps, camp.since.asked) == (1, Decimal(2000))
    assert (camp.season_end.apps, camp.season_end.asked, camp.season_end.average) == (
        3,
        Decimal(9000),
        Decimal("3000.00"),
    )
    headline = next(r for r in rows if r.kind == "headline")
    assert headline.season_end is not None
    assert headline.at_cutoff is not None
    assert (headline.season_end.apps, headline.at_cutoff.apps, headline.unknown_received) == (4, 2, 1)


def test_typed_pools_that_dont_sum_to_the_headline_get_a_reconciliation_row() -> None:
    """RPT-6: typed years show "headline − Σ pools" (O-930-14), never a silent mismatch."""
    figures = [
        _typed("r1_apps", "40", pool="camp_pool", at="pull", as_of=date(2026, 2, 3)),
        _typed("r1_apps", "8", pool="weekend_pool", at="pull", as_of=date(2026, 2, 3)),
        _typed("r1_apps", "50", at="pull", as_of=date(2026, 2, 3)),
        _typed("r1_apps", "60"),
    ]
    rows = committee_tables([], figures).applications
    assert [r.kind for r in rows] == ["pool", "pool", "headline", "reconciliation"]  # the reconciliation sorts last
    gap = next(r for r in rows if r.kind == "reconciliation")
    assert gap.at_cutoff is not None
    assert gap.at_cutoff.apps == 2
    headline = next(r for r in rows if r.kind == "headline")
    assert headline.since is not None
    assert headline.since.apps == 10


def test_a_pool_pull_with_no_headline_pull_that_day_still_shows_as_its_own_cutoff() -> None:
    """A blank stays blank, but a typed figure never vanishes: finance typed camp's deadline count and no headline that
    day, so the pull date is still a cutoff and camp's row shows it (the headline's at-cutoff reads blank)."""
    figures = [_typed("r1_apps", "40", pool="camp_pool", at="pull", as_of=date(2026, 2, 3)), _typed("r1_apps", "60")]
    rows = committee_tables([], figures).applications
    camp = next(r for r in rows if r.pool == "camp_pool" and r.kind == "pool")
    assert camp.cutoff == date(2026, 2, 3)
    assert camp.at_cutoff is not None
    assert camp.at_cutoff.apps == 40
    headline = next(r for r in rows if r.kind == "headline")
    assert (headline.cutoff, headline.at_cutoff) == (date(2026, 2, 3), None)


def test_the_season_end_changes_against_the_season_before() -> None:
    figures = [_typed("r1_apps", "3", pool="camp_pool"), _typed("r1_asked", "8000", pool="camp_pool")]
    rows = committee_tables([SEASON], figures).applications
    camp = next(r for r in rows if r.year == 2027 and r.pool == "camp_pool")
    assert (camp.change_apps, camp.change_asked) == (0, Decimal(1000))


def test_budget_against_actuals_per_pool_with_shares_and_the_rules_split_as_reference() -> None:
    """RPT-7 / RPT-24: Allocated is the pool's whole allocation (all rounds); awarded counts in the round's pool."""
    rows = [r for r in committee_tables([SEASON], []).budget if r.basis == "P"]
    camp = next(r for r in rows if r.pool == "camp_pool")
    assert (camp.budget, camp.awarded) == (Decimal(400000), Decimal(2800))
    assert (camp.pct_of_budget, camp.pool_share, camp.rules_split_pct) == (Decimal("0.7"), Decimal("87.5"), Decimal(80))
    total = next(r for r in rows if r.kind == "headline")
    assert (total.budget, total.awarded, total.side) == (Decimal(500000), Decimal(3200), "under")
    assert total.pool_share is None


def test_a_typed_season_over_its_budget_says_over() -> None:
    rows = committee_tables([], [_typed("budget", "500000"), _typed("awarded", "520000")]).budget
    assert len(rows) == 1
    assert (rows[0].variance, rows[0].side) == (Decimal(20000), "over")


def test_a_typed_seasons_pool_row_reads_its_own_budget_and_its_share_of_the_season() -> None:
    """RPT-7: a typed pool's budget is the pool's, not the season's, and its share is of the season's awarded money."""
    figures = [
        _typed("budget", "500000"),
        _typed("awarded", "400000"),
        _typed("budget", "300000", pool="camp_pool"),
        _typed("awarded", "100000", pool="camp_pool"),
    ]
    pool, headline = committee_tables([], figures).budget
    assert (pool.pool, pool.budget, pool.pct_of_budget) == ("camp_pool", Decimal(300000), Decimal("33.3"))
    assert (pool.pool_share, headline.pool_share) == (Decimal("25.0"), None)


def _sheet_awards(value: str, *, year: int = 2024, pool: str = "", metric: str = "total_awards") -> ReportedFigure:
    """A figure stored for the Development report: up to 2025, `total_awards` is this camp's own awards alone."""
    return replace(_typed(metric, value, year=year, pool=pool), view="development")


def test_a_past_seasons_awarded_is_the_camps_own_awards_the_development_report_stores() -> None:
    """Finance typed only a budget for these seasons. The stored awards fill Awarded, per pool and in total, and the
    money the season holds in no pool (a Family School award) has its own row, so the pools add up. Rounds stay blank."""
    figures = [
        _typed("budget", "500000", year=2024),
        _sheet_awards("400000"),
        _sheet_awards("300000", pool="camp_pool"),
        _sheet_awards("99000", pool="weekend_pool"),
    ]
    rows = committee_tables([], figures).budget
    assert [(r.year, r.basis, r.kind, r.pool, r.budget, r.awarded) for r in rows] == [
        (2024, "r", "pool", "camp_pool", None, Decimal(300000)),
        (2024, "r", "pool", "weekend_pool", None, Decimal(99000)),
        (2024, "r", "no_pool", None, None, Decimal(1000)),
        (2024, "r", "headline", None, Decimal(500000), Decimal(400000)),
    ]
    assert [r.pool_share for r in rows] == [Decimal("75.0"), Decimal("24.8"), Decimal("0.3"), None]
    assert (rows[3].variance, rows[3].side, rows[3].pct_of_budget) == (Decimal(-100000), "under", Decimal("80.0"))
    assert {(r.rounds, r.rounds_pct) for r in rows} == {(None, None)}


def test_a_past_season_whose_pools_hold_all_its_awards_has_no_no_pool_row() -> None:
    budget = _typed("budget", "500000", year=2024)
    even = [budget, _sheet_awards("400000"), _sheet_awards("400000", pool="camp_pool")]
    assert [r.kind for r in committee_tables([], even).budget] == ["pool", "headline"]
    # Pools above the season are a mistake in the stored figures, never a negative row (as Development reads them).
    above = [budget, _sheet_awards("400000"), _sheet_awards("400001", pool="camp_pool")]
    assert [r.kind for r in committee_tables([], above).budget] == ["pool", "headline"]
    # With no pool stored, nothing says which money is in none.
    unsplit = [budget, _sheet_awards("400000")]
    assert [r.kind for r in committee_tables([], unsplit).budget] == ["headline"]
    # One dollar outside the pools is still a row; a season with nothing stored keeps its budget, awarded blank.
    one_dollar = [budget, _sheet_awards("400000"), _sheet_awards("399999", pool="camp_pool")]
    assert [r.kind for r in committee_tables([], one_dollar).budget] == ["pool", "no_pool", "headline"]
    assert [(r.kind, r.awarded) for r in committee_tables([], [budget]).budget] == [("headline", None)]


def test_a_past_seasons_pools_without_a_season_total_have_no_no_pool_row() -> None:
    figures = [_typed("budget", "500000", year=2024), _sheet_awards("300000", pool="camp_pool")]
    pool, headline = committee_tables([], figures).budget
    assert (pool.awarded, pool.pool_share, headline.awarded) == (Decimal(300000), None, None)


def test_a_past_seasons_total_and_pools_come_from_its_latest_stored_set() -> None:
    """A corrected set stored under a later date stands beside the first (the date is part of the key), as Development's
    two columns do. The two are never mixed: a mix invents money in no pool, or keeps a pool the correction dropped."""
    later = date(2025, 3, 1)
    first = [
        _sheet_awards("400000"),
        _sheet_awards("300000", pool="camp_pool"),
        _sheet_awards("100000", pool="weekend_pool"),
    ]
    budget = _typed("budget", "500000", year=2024)
    corrected = [
        replace(_sheet_awards("410000"), as_of=later),
        replace(_sheet_awards("410000", pool="camp_pool"), as_of=later),
        # another Development figure on a later date still says nothing about the awards
        replace(_sheet_awards("7", metric="awards"), as_of=date(2025, 6, 1)),
    ]
    for figures in ([budget, *first, *corrected], [budget, *corrected, *first]):
        rows = committee_tables([], figures).budget
        assert [(r.kind, r.pool, r.awarded) for r in rows] == [
            ("pool", "camp_pool", Decimal(410000)),
            ("headline", None, Decimal(410000)),
        ]


def test_finances_own_awarded_figure_wins_over_the_stored_awards() -> None:
    """One season never mixes the two sources: with any awarded figure of finance's own, the stored awards stay out."""
    figures = [
        _typed("budget", "500000", year=2024),
        _typed("awarded", "390000", year=2024),
        _sheet_awards("400000"),
        _sheet_awards("300000", pool="camp_pool"),
    ]
    [row] = committee_tables([], figures).budget
    assert (row.kind, row.awarded) == ("headline", Decimal(390000))
    by_pool = [
        _typed("budget", "500000", year=2024),
        _typed("awarded", "290000", year=2024, pool="camp_pool"),
        _sheet_awards("400000"),
        _sheet_awards("99000", pool="weekend_pool"),
    ]
    rows = committee_tables([], by_pool).budget
    assert [(r.pool, r.awarded) for r in rows] == [("camp_pool", Decimal(290000)), (None, None)]


def test_a_season_after_the_rebuilt_ones_never_reads_developments_stored_awards() -> None:
    """From 2026 a stored `total_awards` is ALL money, outside grants included (D87), so it can't sit beside Posted."""
    figures = [
        *(_typed("budget", "500000", year=year) for year in (2025, 2026)),
        *(_sheet_awards("400000", year=year) for year in (2025, 2026)),
    ]
    rows = committee_tables([], figures).budget
    assert [(r.year, r.awarded) for r in rows] == [(2025, Decimal(400000)), (2026, None)]


def test_the_stored_awards_reach_the_budget_table_alone() -> None:
    """No other committee table reads Development's figures, and a season finance typed no figure for adds no row."""
    figures = [_typed("budget", "500000", year=2024), _sheet_awards("400000"), _sheet_awards("7", metric="awards")]
    tables = committee_tables([], figures)
    assert (tables.phases, tables.applications, tables.appeals, tables.round1_pct) == ((), (), (), ())
    assert committee_tables([], [_sheet_awards("400000")]).budget == ()


def test_a_pools_awarded_splits_by_round_and_each_round_carries_its_share_of_awarded() -> None:
    """#3542: how each pool's awarded money divided between Rounds 1, 2 and 3. The rounds sum to Awarded in every row."""
    rows = [r for r in committee_tables([SEASON], []).budget if r.basis == "P"]
    camp = next(r for r in rows if r.pool == "camp_pool")
    # Emma 1,500 + Liam 1,000 in Round 1, Emma's 300 in Round 2; Noah's 900 is cancelled, so it is in no round.
    assert camp.rounds == (Decimal(2500), Decimal(300), Decimal(0))
    assert camp.rounds_pct == (Decimal("89.3"), Decimal("10.7"), Decimal("0.0"))
    total = next(r for r in rows if r.kind == "headline")
    assert total.rounds == (Decimal(2900), Decimal(300), Decimal(0))
    assert total.rounds_pct == (Decimal("90.6"), Decimal("9.4"), Decimal("0.0"))
    for row in rows:
        assert row.rounds is not None
        assert sum(row.rounds) == row.awarded


def test_a_round_counts_in_the_pool_its_award_was_locked_in() -> None:
    """The split follows Awarded: a round counts in its own lock's pool, whatever pool the request sits in now."""
    season = _season(
        req("reqemma00000001", rnd(1, posted="1500"), rnd(3, posted="200", pool="weekend_pool"), received_at=EARLY),
        req("reqliam00000001", rnd(2, posted="100", pool=None), household=1000002, pool=None, received_at=EARLY),
    )
    rows = {(r.kind, r.pool): r for r in native_budget(season)}
    assert rows[("pool", "camp_pool")].rounds == (Decimal(1500), Decimal(0), Decimal(0))
    assert rows[("pool", "weekend_pool")].rounds == (Decimal(0), Decimal(0), Decimal(200))
    assert rows[("no_pool", None)].rounds == (Decimal(0), Decimal(100), Decimal(0))
    assert rows[("headline", None)].rounds == (Decimal(1500), Decimal(100), Decimal(200))


def test_a_pool_with_nothing_awarded_has_zero_rounds_and_no_shares() -> None:
    """A priced season's $0 is a real zero, and a share of nothing is blank."""
    rows = {r.pool: r for r in native_budget(SEASON) if r.kind == "pool"}
    assert rows["bmitzvah_pool"].rounds == (Decimal(0), Decimal(0), Decimal(0))
    assert rows["bmitzvah_pool"].rounds_pct == (None, None, None)


def test_a_typed_seasons_rounds_are_blank_never_zero() -> None:
    """#3542: seasons before the dashboard priced them have no rounds, even with an awarded total and phases typed."""
    rows = committee_tables(
        [],
        [
            _typed("budget", "500000"),
            _typed("awarded", "460000"),
            _typed("awarded", "420000", pool="camp_pool"),
            _typed("phase_awarded", "300000", phase=1),
            _typed("r1_awarded", "400000"),
        ],
    ).budget
    assert [(r.pool, r.awarded) for r in rows] == [("camp_pool", Decimal(420000)), (None, Decimal(460000))]
    assert [(r.rounds, r.rounds_pct) for r in rows] == [(None, None), (None, None)]


def test_appeals_and_the_rate_count_every_received_request() -> None:
    """RPT-8: applications = season-end requests, cancelled included; appeals = any Round 2+ ask."""
    tables = committee_tables([SEASON], [_typed("r1_apps", "50"), _typed("appeals", "10")])
    p = next(r for r in tables.appeals if r.basis == "P")
    assert (p.applications, p.appeals, p.rate) == (4, 1, Decimal("25.0"))
    r = next(r for r in tables.appeals if r.basis == "r")
    assert (r.year, r.applications, r.appeals, r.rate) == (2026, 50, 10, Decimal("20.0"))


def test_round_1_percent_of_ask_is_live_awards_over_live_asks() -> None:
    """RPT-13, end of season."""
    rows = [r for r in committee_tables([SEASON], []).round1_pct if r.basis == "P"]
    camp = next(r for r in rows if r.pool == "camp_pool")
    assert (camp.awarded, camp.asked, camp.pct_of_ask) == (Decimal(2500), Decimal(6000), Decimal("41.7"))
    every = rows[-1]
    assert (every.pool, every.awarded, every.asked) == (None, Decimal(2900), Decimal(7000))


def test_round_1_percent_of_ask_leaves_an_outside_budget_round_out_of_its_denominator() -> None:
    """Owner (c), RULED 2026-10-02: a D121 full-cost outside-funder round is never awarded, so its ask is not in RPT-13's
    denominator; `asked` still shows it."""
    season = _season(
        req("reqemma00000001", rnd(1, ask="4000", posted="1500"), received_at=EARLY),
        req("reqliam00000001", rnd(1, ask="3000", outside_budget=True), household=1000002, received_at=EARLY),
    )
    rows = [r for r in committee_tables([season], []).round1_pct if r.basis == "P"]
    camp = next(r for r in rows if r.pool == "camp_pool")
    assert (camp.awarded, camp.asked, camp.asked_in_budget, camp.pct_of_ask) == (
        Decimal(1500),
        Decimal(7000),
        Decimal(4000),
        Decimal("37.5"),
    )
    headline = rows[-1]
    assert (headline.asked, headline.asked_in_budget, headline.pct_of_ask) == (
        Decimal(7000),
        Decimal(4000),
        Decimal("37.5"),
    )


def _with_a_mistyped_ask() -> NativeSeason:
    """One ask keyed with extra digits, hundreds of times its session's cost, beside an ordinary one."""
    return _season(
        req("reqemma00000001", rnd(1, ask="1500000", posted="1500"), received_at=EARLY, cost="3000"),
        req("reqliam00000001", rnd(1, ask="2000", posted="1000"), household=1000002, received_at=LATE, cost="3000"),
    )


def test_a_round_1_ask_counts_at_most_its_sessions_cost_in_the_applications_table() -> None:
    """Owner ruling 2026-12-23: Year over year counts each family's Round 1 ask at no more than its session's cost,
    as Statistics does (A1/A5), so one mistyped ask can't swamp a season's Asked and Avg ask."""
    season = _with_a_mistyped_ask()
    headline = next(r for r in committee_tables([season], []).applications if r.kind == "headline")
    assert headline.at_cutoff is not None
    assert (headline.at_cutoff.asked, headline.at_cutoff.average) == (Decimal(3000), Decimal("3000.00"))
    assert headline.since is not None
    assert headline.since.asked == Decimal(2000)
    assert headline.season_end is not None
    assert (headline.season_end.asked, headline.season_end.average) == (Decimal(5000), Decimal("2500.00"))


def test_an_ask_frozen_at_the_cutoff_counts_at_most_the_cost_too() -> None:
    """The at-cutoff cell reads the ask as it stood that day: a slip corrected since is still capped there."""
    now = req("reqemma00000001", rnd(1, ask="2500", posted="1500"), received_at=EARLY, cost="3000")
    then = req("reqemma00000001", rnd(1, ask="2500000"), received_at=EARLY, cost="3000")
    season = replace(_season(now), cutoff_requests=(then,))
    headline = next(r for r in committee_tables([season], []).applications if r.kind == "headline")
    assert headline.at_cutoff is not None
    assert headline.season_end is not None
    assert (headline.at_cutoff.asked, headline.season_end.asked) == (Decimal(3000), Decimal(2500))


def test_round_1_percent_of_ask_counts_each_ask_at_most_its_sessions_cost() -> None:
    """Owner ruling 2026-12-23: 2,500 awarded of 5,000 asked is half, not the 0.2% a mistyped ask made it read. A
    round an outside funder pays in full stays out of the denominator, capped or not (owner (c))."""
    headline = committee_tables([_with_a_mistyped_ask()], []).round1_pct[-1]
    assert (headline.asked, headline.asked_in_budget, headline.pct_of_ask) == (
        Decimal(5000),
        Decimal(5000),
        Decimal("50.0"),
    )
    outside = req(
        "reqnoah00000001", rnd(1, ask="900000", outside_budget=True), household=1000003, received_at=EARLY, cost="3000"
    )
    season = _with_a_mistyped_ask()
    headline = committee_tables([replace(season, requests=(*season.requests, outside))], []).round1_pct[-1]
    assert (headline.asked, headline.asked_in_budget, headline.pct_of_ask) == (
        Decimal(8000),
        Decimal(5000),
        Decimal("50.0"),
    )


def test_an_appeals_ask_never_enters_the_round_1_figures() -> None:
    """Owner 49: Round 1 asks only. With a Round 2 ask on top, the request's whole need is 2,400 (the 1,500 award plus
    the 900 appeal); its Round 1 ask is still 2,000."""
    season = _season(
        req("reqemma00000001", rnd(1, ask="2000", posted="1500"), rnd(2, ask="900"), received_at=EARLY, cost="3000")
    )
    tables = committee_tables([season], [])
    end = next(r for r in tables.applications if r.kind == "headline").season_end
    assert end is not None
    assert end.asked == Decimal(2000)
    pct_row = tables.round1_pct[-1]
    assert (pct_row.asked, pct_row.asked_in_budget, pct_row.pct_of_ask) == (
        Decimal(2000),
        Decimal(2000),
        Decimal("75.0"),
    )


def test_year_over_years_round_1_figures_are_statistics_round_1_figures() -> None:
    """The two tabs read the same requests by the same rule, so they never disagree."""
    season = _with_a_mistyped_ask()
    tables = committee_tables([season], [])
    stats = statistics(season.requests, RULES, table=None, round_=1).total
    end = next(r for r in tables.applications if r.kind == "headline").season_end
    assert end is not None
    assert (end.asked, end.average) == (stats.asked, stats.average_ask)
    assert tables.round1_pct[-1].pct_of_ask == stats.pct_of_ask


def test_a_typed_seasons_asks_stay_as_typed() -> None:
    """Owner ruling 2026-12-23: the older typed seasons come from the decks and are never capped."""
    typed = [_typed("r1_apps", "2"), _typed("r1_asked", "1502000"), _typed("r1_awarded", "2500")]
    tables = committee_tables([_with_a_mistyped_ask()], typed)
    assert next(r for r in tables.round1_pct if r.basis == "r").asked == Decimal(1502000)


def test_a_typed_round_1_row_divides_by_its_typed_ask() -> None:
    row = committee_tables([], [_typed("r1_awarded", "100"), _typed("r1_asked", "400")]).round1_pct[0]
    assert (row.asked, row.asked_in_budget, row.pct_of_ask) == (Decimal(400), Decimal(400), Decimal("25.0"))


def test_rows_run_by_season_typed_before_priced() -> None:
    tables = committee_tables([SEASON], [_typed("awarded", "460000"), _typed("awarded", "400000", year=2025)])
    assert [(r.year, r.basis) for r in tables.phases] == [(2025, "r"), (2026, "r"), (2027, "P")]


def test_a_request_with_no_pool_gets_a_no_pool_row_so_the_pool_rows_sum_to_the_headline() -> None:
    """RPT-2 / RPT-13: the budget table already names a no-pool row; applications and Round 1 % must too."""
    season = _season(
        req("reqemma00000001", rnd(1, ask="4000", posted="1500"), received_at=EARLY),
        req(
            "reqliam00000001",
            rnd(1, ask="2000", posted="1000", pool=None),
            household=1000002,
            pool=None,
            received_at=EARLY,
        ),
    )
    tables = committee_tables([season], [])
    apps = [r for r in tables.applications if r.basis == "P"]
    parts = [r for r in apps if r.kind in ("pool", "no_pool")]
    headline = next(r for r in apps if r.kind == "headline")
    assert [r.kind for r in parts] == ["pool", "no_pool"]
    assert sum(r.season_end.apps or 0 for r in parts if r.season_end) == headline.season_end.apps == 2  # type: ignore[union-attr]
    pct_rows = [r for r in tables.round1_pct if r.basis == "P"]
    nopool = next(r for r in pct_rows if r.kind == "no_pool")
    assert (nopool.pool, nopool.awarded, nopool.asked) == (None, Decimal(1000), Decimal(2000))
    headline_pct = next(r for r in pct_rows if r.kind == "headline")
    assert (
        sum((r.awarded or Decimal(0) for r in pct_rows if r.kind in ("pool", "no_pool")), Decimal(0))
        == headline_pct.awarded
    )


def test_the_cutoff_is_strict_less_than_on_the_boundary_instant() -> None:
    """RPT-2: received before the cutoff instant counts at the cutoff; received at it is since."""
    season = _season(
        req("reqemma00000001", rnd(1, ask="4000"), received_at=CUTOFF - timedelta(seconds=1)),
        req("reqliam00000001", rnd(1, ask="2000"), household=1000002, received_at=CUTOFF),
    )
    headline = next(r for r in committee_tables([season], []).applications if r.kind == "headline")
    assert headline.at_cutoff is not None
    assert headline.since is not None
    assert (headline.at_cutoff.apps, headline.since.apps) == (1, 1)


def test_the_budget_and_cancelled_recipients_use_the_rounds_lock_pool_not_the_home_pool() -> None:
    """A request whose home pool is camp but whose round locked in the weekend pool counts money in the weekend pool."""
    season = _season(req("reqemma00000001", rnd(1, ask="4000", posted="1500", pool="weekend_pool"), pool="camp_pool"))
    budget = {r.pool: r.awarded for r in committee_tables([season], []).budget if r.basis == "P" and r.kind == "pool"}
    assert budget.get("weekend_pool") == Decimal(1500)
    assert budget.get("camp_pool", Decimal(0)) == Decimal(0)


# --- Task A6b: the frozen received-by asks (D155) ----------------------------------------------------------------


def test_the_at_cutoff_asks_are_the_frozen_ones_and_the_season_end_the_live_ones() -> None:
    """D155: the snapshot counts the same requests; their Round 1 asks are the ones the cutoff day had."""
    emma = SEASON.requests[0]
    then = replace(emma, rounds=tuple(replace(f, ask=Decimal(3500)) if f.round == 1 else f for f in emma.rounds))
    season = replace(SEASON, cutoff_requests=(then,), asks_basis="as_of_cutoff")
    camp = next(r for r in committee_tables([season], []).applications if r.basis == "P" and r.pool == "camp_pool")
    assert camp.at_cutoff is not None
    assert camp.season_end is not None
    assert (camp.at_cutoff.apps, camp.at_cutoff.asked) == (2, Decimal(6500))  # Emma 3,500 then + Noah 3,000
    assert camp.season_end.asked == Decimal(9000)  # the season's end keeps asks as they stand
    assert (camp.asks_basis, camp.asks_reason) == ("as_of_cutoff", None)


# --- Task A10 (RULED, D155): the phase boundary ----------------------------------------------------------------


def test_with_the_boundary_set_round_1_splits_by_received_date_at_the_deadline() -> None:
    """O-930-10, the plan's recommended boundary: phase 1 is Round 1 awarded on requests received by the application
    deadline, phase 2 on those received after it; a request with no received date is in neither, so the
    reconciliation line shows it."""
    season = replace(SEASON, deadline_instant=CUTOFF)
    row = native_phases(season, None, boundary="received_by_deadline")
    # Emma (by the deadline) 1,500; Liam (after) 1,000; Olivia (no received date) 400 sits in the gap.
    assert row.phases == (Decimal(1500), Decimal(1000), Decimal(300))
    assert row.reconciliation == Decimal(400)
    assert row.gaps == ()


def test_without_the_boundary_phases_1_and_2_stay_empty() -> None:
    row = native_phases(replace(SEASON, deadline_instant=CUTOFF), None, boundary=None)
    assert row.phases[:2] == (None, None)
    assert row.gaps == (PHASE_BOUNDARY_GAP,)


def test_an_on_time_request_posted_later_stays_in_phase_1() -> None:
    """D155: the cut is the received date, never the posting date. Emma was received before the deadline; her Round 1
    posted on April 20, well after the bulk posting, and still counts in phase 1."""
    late_post = req(
        "reqemma00000002", rnd(1, ask="4000", posted="1500", posted_on=date(2027, 4, 20)), received_at=EARLY
    )
    row = native_phases(replace(_season(late_post), deadline_instant=CUTOFF), None, boundary="received_by_deadline")
    assert row.phases[:2] == (Decimal(1500), Decimal(0))


def test_a_season_with_no_deadline_cut_leaves_phases_1_and_2_blank_never_zero() -> None:
    """No received dates (a P season before 2027, D138) or no deadline: phases 1 and 2 are blank and named."""
    row = native_phases(SEASON, None, boundary="received_by_deadline")  # SEASON has no deadline_instant
    assert row.phases[:2] == (None, None)
    assert row.gaps == (NO_DEADLINE_CUT_GAP,)


def test_a_typed_season_with_no_phase_figures_shows_them_blank() -> None:
    """S1 Q2: 2022 gets phase figures if the deck has them, else blank: no 0, no reconciliation, no band."""
    row = committee_tables([], [_typed("awarded", "300000", year=2022), _typed("budget", "400000", year=2022)]).phases[
        0
    ]
    assert (row.year, row.basis) == (2022, "r")
    assert row.phases == (None, None, None)
    assert (row.share_of_phases, row.reconciliation) == ((None, None, None), None)
    assert row.total_pct_of_budget == Decimal("75.0")


def test_a_budget_met_to_the_dollar_reads_on() -> None:
    rows = committee_tables([], [_typed("budget", "500000"), _typed("awarded", "500000")]).budget
    assert (rows[0].variance, rows[0].side) == (Decimal(0), "on")


def test_the_received_through_snapshot_counts_round_1_asks_only() -> None:
    """Owner 49 (RULED 2026-10-02): the snapshot is Round 1 (application) asks from applications received by the
    date; Round 2 and 3 asks (appeals) are excluded from it, not read "as they stand now"."""
    emma = req(
        "reqemma00000001", rnd(1, ask="4000", posted="1500"), rnd(2, ask="900"), rnd(3, ask="600"), received_at=EARLY
    )
    season = replace(SEASON, requests=(emma,), cutoff_requests=(emma,), asks_basis="as_of_cutoff")
    camp = next(r for r in committee_tables([season], []).applications if r.basis == "P" and r.pool == "camp_pool")
    assert camp.at_cutoff is not None
    assert (camp.at_cutoff.apps, camp.at_cutoff.asked, camp.at_cutoff.average) == (
        1,
        Decimal(4000),
        Decimal("4000.00"),
    )


# --- Task A13 (owner N2 = C, RULED 2026-10-02): RPT-1 carries "As offered" and "End of season" per phase ---------

DEADLINE = CUTOFF


def _n2_season(**changes: object) -> NativeSeason:
    """Emma: on time, Round 1 1,500 and an appeal 300, both live. Noah: on time, locked 900 then cancelled (appeal
    lock 200 too). Mia: on time, locked 800, since clawed back. Liam: after the deadline, 1,000. Zara: on time, a
    full-cost outside-funder round (D121): never in the budget, so in neither column."""
    emma = req("reqemma00000001", rnd(1, ask="4000", posted="1500"), rnd(2, ask="800", posted="300"), received_at=EARLY)
    noah = req(
        "reqnoah00000001",
        rnd(1, ask="3000", posted="900"),
        rnd(2, ask="500", posted="200"),
        household=1000003,
        standing="cancelled",
        received_at=EARLY,
    )
    mia = req(
        "reqmia000000001",
        rnd(1, ask="1200", posted="800", clawed_back=True),
        household=1000005,
        received_at=EARLY,
    )
    liam = req("reqliam00000001", rnd(1, ask="2000", posted="1000"), household=1000002, received_at=LATE)
    zara = req("reqzara00000001", rnd(1, ask="3000", outside_budget=True), household=1000006, received_at=EARLY)
    season = _season(emma, noah, mia, liam, zara)
    return replace(season, deadline_instant=DEADLINE, **changes)  # type: ignore[arg-type]


def _p_row(season: NativeSeason, figures: list[ReportedFigure] | None = None):  # type: ignore[no-untyped-def]
    return next(r for r in committee_tables([season], figures or []).phases if r.basis == "P")


def test_as_offered_keeps_a_lock_a_later_cancellation_or_clawback_takes_out_of_end_of_season() -> None:
    """Kindred seasons: As offered is the lock as posted, so it never shrinks; End of season is net."""
    row = _p_row(_n2_season())
    # As offered: phase 1 = Emma 1,500 + Noah 900 + Mia 800; phase 2 = Liam 1,000; phase 3 = Emma 300 + Noah 200.
    assert row.offered == (Decimal(3200), Decimal(1000), Decimal(500))
    assert row.offered_as_of == (date(2027, 4, 1),) * 3
    # End of season: the cancelled request and the clawed-back award are out.
    assert row.phases == (Decimal(1500), Decimal(1000), Decimal(300))


def test_a_round_outside_the_budget_is_in_neither_column() -> None:
    zara_only = _season(
        req("reqzara00000001", rnd(1, ask="3000", outside_budget=True), household=1000006, received_at=EARLY),
        req("reqemma00000001", rnd(1, ask="4000", posted="1500"), received_at=EARLY),
    )
    row = _p_row(replace(zara_only, deadline_instant=DEADLINE))
    assert row.offered[0] == Decimal(1500)
    assert row.phases[0] == Decimal(1500)


def test_each_column_has_its_own_percent_of_budget_and_share_of_phases() -> None:
    row = _p_row(_n2_season())
    assert row.pct_of_budget == (Decimal("0.3"), Decimal("0.2"), Decimal("0.1"))
    assert row.offered_pct_of_budget == (Decimal("0.6"), Decimal("0.2"), Decimal("0.1"))
    assert row.share_of_phases == (Decimal("53.6"), Decimal("35.7"), Decimal("10.7"))
    assert row.offered_share_of_phases == (Decimal("68.1"), Decimal("21.3"), Decimal("10.6"))


def test_a_season_with_no_deadline_cut_blanks_both_columns_but_appeals_still_count() -> None:
    row = _p_row(replace(_n2_season(), deadline_instant=None))
    assert row.offered == (None, None, Decimal(500))
    assert row.phases == (None, None, Decimal(300))
    assert row.offered_pct_of_budget[:2] == (None, None)


def test_end_of_season_reads_to_date_until_the_season_closes() -> None:
    assert _p_row(_n2_season()).to_date is True
    assert _p_row(_n2_season(season_closed=True)).to_date is False
    typed = committee_tables([], [_typed("phase_awarded", "300000", phase=1)]).phases[0]
    assert typed.to_date is False  # a typed row is as reported: no "to date"


def test_a_typed_row_fills_each_column_from_its_own_figure_and_never_from_the_other() -> None:
    pull = date(2026, 3, 2)

    def row(*figures: ReportedFigure) -> object:
        return committee_tables([], [*figures, _typed("budget", "500000")]).phases[0]

    both = row(
        _typed("phase_awarded", "250000", phase=1, at="pull", as_of=pull),
        _typed("phase_awarded", "300000", phase=1),
    )
    assert (both.offered[0], both.offered_as_of[0]) == (Decimal(250000), pull)  # type: ignore[attr-defined]
    assert both.phases[0] == Decimal(300000)  # type: ignore[attr-defined]
    assert both.offered_pct_of_budget[0] == Decimal("50.0")  # type: ignore[attr-defined]
    assert both.pct_of_budget[0] == Decimal("60.0")  # type: ignore[attr-defined]

    only_pull = row(_typed("phase_awarded", "250000", phase=1, at="pull", as_of=pull))
    assert only_pull.offered[:1] == (Decimal(250000),)  # type: ignore[attr-defined]
    assert (only_pull.phases[0], only_pull.pct_of_budget[0]) == (None, None)  # type: ignore[attr-defined]

    only_end = row(_typed("phase_awarded", "300000", phase=1))
    assert only_end.phases[:1] == (Decimal(300000),)  # type: ignore[attr-defined]
    assert (only_end.offered[0], only_end.offered_as_of[0], only_end.offered_pct_of_budget[0]) == (  # type: ignore[attr-defined]
        None,
        None,
        None,
    )

    neither = row(_typed("awarded", "460000"))
    assert neither.offered == (None, None, None)  # type: ignore[attr-defined]
    assert neither.phases == (None, None, None)  # type: ignore[attr-defined]


def test_a_phase_with_several_deck_pulls_offers_the_latest() -> None:
    row = committee_tables(
        [],
        [
            _typed("phase_awarded", "200000", phase=1, at="pull", as_of=date(2026, 2, 1)),
            _typed("phase_awarded", "250000", phase=1, at="pull", as_of=date(2026, 3, 2)),
            _typed("budget", "500000"),
        ],
    ).phases[0]
    assert (row.offered[0], row.offered_as_of[0]) == (Decimal(250000), date(2026, 3, 2))


def test_a_typed_row_with_only_an_as_offered_figure_is_still_a_row() -> None:
    row = committee_tables([], [_typed("phase_awarded", "250000", phase=2, at="pull")]).phases
    assert [(r.year, r.offered[1]) for r in row] == [(2026, Decimal(250000))]


def test_the_band_position_compares_the_as_offered_share_not_end_of_season() -> None:
    """Finance's phase targets are about what was offered by each phase: the band reads the As offered column."""
    figures = [
        _typed("budget", "500000"),
        _typed("phase_awarded", "250000", phase=1, at="pull"),  # 50% offered: below the 51-55 band
        _typed("phase_awarded", "300000", phase=1),  # 60% at the season's end: would read above
        _typed("phase_band_low", "51", phase=1),
        _typed("phase_band_high", "55", phase=1),
    ]
    band = committee_tables([], figures).phases[0].bands[0]
    assert band is not None
    assert band.position == "below"
    no_offer = committee_tables([], [f for f in figures if f.at != "pull"]).phases[0].bands[0]
    assert no_offer is not None
    assert no_offer.position is None  # no As offered figure: blank, never read from the other column


def test_a_pools_budget_is_its_allocation_to_the_cent() -> None:
    """Regression guard. §9.7: the pool's budget was the sum of its rounds' allocations; it is now the pool's
    allocation, and the two are equal to the cent. fictional_rules(): 500,000 x 80% = 400,000.00."""
    rows = native_budget(SEASON)
    by_pool = {row.pool: row for row in rows}
    assert by_pool["camp_pool"].budget == Decimal("400000.00")


def test_committee_awarded_counts_round_1s_match() -> None:
    """N4: the phase row's Round 1 money includes the camp's match (pins existing behaviour)."""
    season = replace(
        _season(
            req(
                "reqemma00000001",
                rnd(1, ask="600", posted="800", match="500", match_fund="riverbend_match"),
                received_at=EARLY,
            )
        ),
        deadline_instant=CUTOFF,
    )
    row = next(r for r in committee_tables([season], []).phases if r.basis == "P")
    assert (row.phases[0], row.total) == (Decimal(800), Decimal(800))


def test_the_camps_match_alone_is_no_application_and_no_ask_to_the_committee() -> None:
    """Owner 234: the applications and the appeal rate count families who applied; the match stays Awarded."""
    form = req("reqemma00000001", rnd(1, ask="4000", posted="1500"), rnd(2, ask="500"))
    match = replace(req("reqliam00000001", rnd(1, posted="450"), household=1000002), match_only=True)
    both, alone = _season(form, match), _season(form)
    assert native_applications(both) == native_applications(alone)
    assert native_appeals(both) == native_appeals(alone)
    headline = native_round1_pct(both)[-1]
    assert (headline.asked, headline.awarded) == (Decimal(4000), Decimal(1950))
