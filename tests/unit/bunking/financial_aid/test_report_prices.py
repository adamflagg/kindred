"""Reports › Year over year: prices beside aid, a season to a row (kindred#3668). The mock is the spec: since 2022,
the average price a day first, aid as a share of ALL summer fees first among the shares, enrolled and waitlist beside
them. An unknown figure is None (a dash), never 0. Fictional ids only."""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal

from bunking.financial_aid.reports.prices import PricedSession, SeasonFigures, Stay, SummerAid, prices_rows

TWO_WEEKS, THREE_WEEKS, CABIN, QUEST = 1000101, 1000102, 1000103, 1000104
EMMA, LIAM, NOAH, AVA = 1000001, 1000002, 1000003, 1000004
HOME, OTHER_HOME, THIRD_HOME = 2000001, 2000002, 2000003

SESSIONS = {
    TWO_WEEKS: PricedSession("Session 2", camp=True, days=10, price=Decimal(3000)),
    THREE_WEEKS: PricedSession("Session 3", camp=True, days=20, price=Decimal(5000)),
    QUEST: PricedSession("River Quest", camp=False, days=10, price=Decimal(9000)),
}
STAYS = (
    Stay(EMMA, HOME, TWO_WEEKS),
    Stay(LIAM, HOME, THREE_WEEKS),
    Stay(NOAH, OTHER_HOME, THREE_WEEKS),
    Stay(AVA, THIRD_HOME, QUEST),
)
SEASON = SeasonFigures(
    year=2025,
    to_date=False,
    sessions=SESSIONS,
    stays=STAYS,
    enrolled=4,
    new=1,
    waitlisted=6,
    no_spot=2,
    aid=SummerAid(Decimal(4400), frozenset({EMMA, NOAH}), frozenset()),
    round1_posted=True,
)


def test_a_season_reads_prices_aid_enrolled_and_waitlist_side_by_side() -> None:
    (row,) = prices_rows([SEASON])
    assert (row.year, row.to_date) == (2025, False)
    # Camp sessions only: 3,000 + 5,000 + 5,000 over 10 + 20 + 20 days. The Quest is in the fees, not the average.
    assert row.price_per_day == Decimal("260.00")
    assert row.fees == Decimal(22000)
    assert row.aid == Decimal(4400)
    assert row.aid_pct_of_fees == Decimal("20.0")
    assert row.aid_pct_of_recipient_fees == Decimal("55.0")  # over Emma's 3,000 and Noah's 5,000
    assert row.pct_of_campers == Decimal("50.0")
    assert (row.enrolled, row.new, row.waitlisted, row.no_spot) == (4, 1, 6, 2)
    assert row.unpriced == ()


def test_the_change_is_against_the_season_before_and_the_first_one_shown_has_none() -> None:
    dearer = {k: replace(s, price=(s.price or Decimal(0)) * Decimal("1.05")) for k, s in SESSIONS.items()}
    cheaper = {k: replace(s, price=(s.price or Decimal(0)) * Decimal("0.98")) for k, s in SESSIONS.items()}
    first, second, third = prices_rows(
        [SEASON, replace(SEASON, year=2026, sessions=dearer), replace(SEASON, year=2027, sessions=cheaper)]
    )
    assert first.price_change_pct is None
    assert second.price_change_pct == Decimal("5.0")
    assert third.price_change_pct == Decimal("-6.7")


def test_the_average_a_day_reads_camp_sessions_wherever_a_quest_comes_in_the_list() -> None:
    (row,) = prices_rows([replace(SEASON, stays=tuple(reversed(STAYS)))])
    assert row.price_per_day == Decimal("260.00")


def test_half_a_cent_of_the_average_rounds_up() -> None:
    priced = SESSIONS | {TWO_WEEKS: replace(SESSIONS[TWO_WEEKS], price=Decimal("3000.25"))}
    (row,) = prices_rows([replace(SEASON, sessions=priced, stays=STAYS[:1])])
    assert row.price_per_day == Decimal("300.03")  # 300.025; rounding half to even would read 300.02


def test_a_season_after_one_with_no_price_shows_no_change() -> None:
    unknown = {k: replace(s, price=None) for k, s in SESSIONS.items()}
    _, second = prices_rows([replace(SEASON, sessions=unknown), replace(SEASON, year=2026)])
    assert second.price_change_pct is None


def test_until_round_1_is_posted_the_aid_shows_and_its_shares_stay_blank() -> None:
    (row,) = prices_rows([replace(SEASON, to_date=True, round1_posted=False)])
    assert row.to_date is True
    assert (row.fees, row.aid) == (Decimal(22000), Decimal(4400))
    assert (row.aid_pct_of_fees, row.aid_pct_of_recipient_fees, row.pct_of_campers) == (None, None, None)


def test_an_unknown_aid_total_is_blank_never_zero() -> None:
    (row,) = prices_rows([replace(SEASON, aid=None)])
    assert row.aid is None
    assert (row.aid_pct_of_fees, row.aid_pct_of_recipient_fees, row.pct_of_campers) == (None, None, None)
    assert row.fees == Decimal(22000)


def test_a_season_that_gave_no_aid_reads_zero() -> None:
    (row,) = prices_rows([replace(SEASON, aid=SummerAid(Decimal(0), frozenset(), frozenset()))])
    assert (row.aid, row.aid_pct_of_fees, row.pct_of_campers) == (Decimal(0), Decimal("0.0"), Decimal("0.0"))
    assert row.aid_pct_of_recipient_fees is None  # nobody's fees to divide by


def test_when_who_got_the_aid_is_not_known_only_the_share_of_all_fees_shows() -> None:
    (row,) = prices_rows([replace(SEASON, aid=SummerAid(Decimal(4400), None, frozenset()))])
    assert row.aid_pct_of_fees == Decimal("20.0")
    assert (row.aid_pct_of_recipient_fees, row.pct_of_campers) == (None, None)


def test_a_family_whose_grant_names_no_camper_counts_as_one_at_its_campers_average_fee() -> None:
    """The mock: "for a family we don't know which child the grant was for, so it counts as one camper"."""
    (row,) = prices_rows([replace(SEASON, aid=SummerAid(Decimal(4500), frozenset({NOAH}), frozenset({HOME})))])
    assert row.pct_of_campers == Decimal("50.0")  # Noah and one of Emma's family
    assert row.aid_pct_of_recipient_fees == Decimal("50.0")  # over 5,000 and (3,000 + 5,000) ÷ 2


def test_a_family_already_counted_by_a_named_camper_is_not_counted_again() -> None:
    (row,) = prices_rows([replace(SEASON, aid=SummerAid(Decimal(3000), frozenset({EMMA}), frozenset({HOME})))])
    assert row.pct_of_campers == Decimal("25.0")
    assert row.aid_pct_of_recipient_fees == Decimal("100.0")


def test_aid_on_somebody_not_enrolled_in_a_summer_program_adds_no_camper() -> None:
    (row,) = prices_rows(
        [replace(SEASON, aid=SummerAid(Decimal(4400), frozenset({EMMA, NOAH, 1000099}), frozenset({2000099})))]
    )
    assert row.pct_of_campers == Decimal("50.0")
    assert row.aid_pct_of_recipient_fees == Decimal("55.0")


def test_a_camper_in_two_sessions_pays_both_fees_and_counts_once() -> None:
    (row,) = prices_rows([replace(SEASON, stays=(*STAYS, Stay(EMMA, HOME, QUEST)))])
    assert row.fees == Decimal(31000)
    assert row.pct_of_campers == Decimal("50.0")
    assert row.aid_pct_of_recipient_fees == Decimal("25.9")  # 4,400 over 3,000 + 9,000 + 5,000


def test_an_enrolled_session_with_no_price_blanks_the_fees_and_is_named() -> None:
    """A total short of a session's fees would read as a real one."""
    unpriced = SESSIONS | {QUEST: replace(SESSIONS[QUEST], price=None)}
    (row,) = prices_rows([replace(SEASON, sessions=unpriced)])
    assert (row.fees, row.aid_pct_of_fees, row.aid_pct_of_recipient_fees) == (None, None, None)
    assert row.unpriced == ("River Quest",)
    assert row.price_per_day == Decimal("260.00")  # every camp session has its price
    assert row.pct_of_campers == Decimal("50.0")


def test_a_camp_session_with_no_price_blanks_the_average_too() -> None:
    unpriced = SESSIONS | {TWO_WEEKS: replace(SESSIONS[TWO_WEEKS], price=None)}
    (row,) = prices_rows([replace(SEASON, sessions=unpriced)])
    assert (row.price_per_day, row.fees, row.unpriced) == (None, None, ("Session 2",))


def test_a_camp_session_with_no_dates_blanks_the_average_and_not_the_fees() -> None:
    undated = SESSIONS | {TWO_WEEKS: replace(SESSIONS[TWO_WEEKS], days=None)}
    (row,) = prices_rows([replace(SEASON, sessions=undated)])
    assert (row.price_per_day, row.fees, row.unpriced) == (None, Decimal(22000), ())


def test_a_session_nobody_is_enrolled_in_needs_no_price() -> None:
    empty = SESSIONS | {CABIN: PricedSession("Session 4", camp=True, days=10, price=None)}
    (row,) = prices_rows([replace(SEASON, sessions=empty)])
    assert (row.fees, row.unpriced) == (Decimal(22000), ())


def test_a_season_with_nobody_enrolled_is_dashes_throughout_never_zeros() -> None:
    """2020, a season this database never loaded, or next season before it opens."""
    (row,) = prices_rows(
        [
            replace(
                SEASON,
                to_date=True,
                stays=(),
                enrolled=0,
                new=0,
                waitlisted=0,
                no_spot=0,
                aid=SummerAid(Decimal(0), frozenset(), frozenset()),
            )
        ]
    )
    assert (row.year, row.to_date) == (2025, True)
    assert {
        row.price_per_day,
        row.price_change_pct,
        row.fees,
        row.aid,
        row.aid_pct_of_fees,
        row.aid_pct_of_recipient_fees,
        row.pct_of_campers,
        row.enrolled,
        row.new,
        row.waitlisted,
        row.no_spot,
    } == {None}


def test_seasons_come_oldest_first_whatever_order_they_are_given_in() -> None:
    rows = prices_rows([replace(SEASON, year=2026), SEASON])
    assert [r.year for r in rows] == [2025, 2026]
