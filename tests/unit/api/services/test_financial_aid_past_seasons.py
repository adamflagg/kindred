"""kindred#3526: one season of one family, program by program. Invented figures; names never reach this layer."""
# The figures are Decimals and the expected ones whole dollars: equal, but mypy calls a tuple of each non-overlapping.
# mypy: disable-error-code="comparison-overlap"

from __future__ import annotations

from collections.abc import Mapping, Sequence
from decimal import Decimal
from typing import Any

import pytest

from api.schemas.financial_aid_past_seasons import PastProgramKey
from api.services.financial_aid_past_fees import Fee
from api.services.financial_aid_past_seasons import (
    FAMILY,
    AidLine,
    CamperAmount,
    CamperLine,
    FamilySeason,
    ProgramSeason,
    RequestPart,
    Rounds,
    Side,
    Stay,
    percents,
    season_lines,
    split_by_camper,
)

CLEMENTINE, BARNABY = 1000001, 1000002
S2, STARTER, YEAR_1, WEEKEND = 700002, 700001, 700010, 800004


def d(value: float) -> Decimal:
    return Decimal(str(value))


def camp(amount: float, program: PastProgramKey | None = "summer", person: int = 0, **kw: Any) -> AidLine:
    return AidLine("camp", d(amount), program, person_cm_id=person, **kw)


def grant(amount: float, program: PastProgramKey | None = "summer", person: int = 0, **kw: Any) -> AidLine:
    return AidLine("outside", d(amount), program, person_cm_id=person, **kw)


def of(program: PastProgramKey, person: int, amount: float) -> CamperAmount:
    return CamperAmount(program, person, d(amount))


TWO_CAMPERS = (Stay("summer", CLEMENTINE, S2), Stay("summer", BARNABY, STARTER))
FEES: Mapping[tuple[int, int], Fee] = {
    (CLEMENTINE, S2): Fee(d(6000)),
    (BARNABY, STARTER): Fee(d(2000)),
    (CLEMENTINE, YEAR_1): Fee(d(4000)),
    (FAMILY, WEEKEND): Fee(d(2500), 4),
}


def past(
    stays: Sequence[Stay] = (Stay("summer", CLEMENTINE, S2),),
    lines: Sequence[AidLine] = (),
    asks: Sequence[CamperAmount] = (),
    sheet: Mapping[Side, Sequence[CamperAmount]] | None = None,
    fees: Mapping[tuple[int, int], Fee] = FEES,
) -> FamilySeason:
    """A season before the dashboard had rounds."""
    return FamilySeason(2024, False, stays=stays, lines=lines, asks=asks, sheet=sheet or {}, fees=fees)


def request(
    person: int, session: int, cost: float | None, *rounds: float | None, program: PastProgramKey = "summer", **kw: Any
) -> RequestPart:
    a, b, c = (*(None if r is None else d(r) for r in rounds), None, None, None)[:3]
    slots: Rounds = (a, b, c)
    return RequestPart(program, person, session, None if cost is None else d(cost), kw.pop("people", 0), slots, **kw)


def priced(requests: Sequence[RequestPart], **kw: Any) -> FamilySeason:
    """A season with rounds."""
    return FamilySeason(2026, True, requests=requests, **{"fees": FEES, **kw})


def summer(season: FamilySeason) -> ProgramSeason:
    return season_lines(season).programs["summer"]


def camper(program: ProgramSeason, person: int) -> CamperLine:
    return next(c for c in program.campers if c.person_cm_id == person)


# --- shares of the price -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("price", "aid", "grants", "expected"),
    [
        (6000, 3000, 600, (50, 10, 40)),
        (3000, 1000, 1000, (34, 33, 33)),  # thirds: the spare percent goes to the first
        (7000, 1000, 0, (14, 0, 86)),
        (1000, 0, 0, (0, 0, 100)),
        (1000, 800, 400, (80, 20, 0)),  # grants past the price fill what is left of it
        (1000, 1200, 300, (100, 0, 0)),
    ],
)
def test_the_three_shares_always_add_to_a_hundred(
    price: float, aid: float, grants: float, expected: tuple[int, int, int]
) -> None:
    assert percents(d(price), d(aid), d(grants)) == expected


def test_a_free_session_has_no_shares() -> None:
    assert percents(d(0), d(0), d(0)) is None


# --- who each part was for ----------------------------------------------------------------------


def test_one_camper_takes_everything() -> None:
    assert split_by_camper([camp(800), camp(200)], [CLEMENTINE], []) == {CLEMENTINE: d(1000)}


def test_campminders_own_camper_wins_over_the_sheet() -> None:
    lines = [camp(800, person=CLEMENTINE), camp(200, person=BARNABY)]
    sheet = [of("summer", CLEMENTINE, 500), of("summer", BARNABY, 500)]
    assert split_by_camper(lines, [CLEMENTINE, BARNABY], sheet) == {CLEMENTINE: d(800), BARNABY: d(200)}


def test_the_sheet_splits_money_posted_to_the_family_when_it_adds_up() -> None:
    sheet = [of("summer", CLEMENTINE, 700), of("summer", BARNABY, 300)]
    assert split_by_camper([camp(1000)], [CLEMENTINE, BARNABY], sheet) == {CLEMENTINE: d(700), BARNABY: d(300)}


def test_a_sheet_rounded_to_the_dollar_still_adds_up_to_campminders_total() -> None:
    sheet = [of("summer", CLEMENTINE, 700), of("summer", BARNABY, 300)]
    assert split_by_camper([camp(1000.5)], [CLEMENTINE, BARNABY], sheet) == {CLEMENTINE: d(700.5), BARNABY: d(300)}


def test_a_sheet_that_disagrees_splits_nothing() -> None:
    sheet = [of("summer", CLEMENTINE, 700), of("summer", BARNABY, 200)]
    assert split_by_camper([camp(1000)], [CLEMENTINE, BARNABY], sheet) is None


def test_a_sheet_naming_somebody_else_splits_nothing() -> None:
    assert split_by_camper([camp(1000)], [CLEMENTINE, BARNABY], [of("summer", 1000099, 1000)]) is None


def test_a_line_on_somebody_not_there_leaves_the_split_to_the_sheet() -> None:
    lines = [camp(600, person=CLEMENTINE), camp(400, person=1000099)]
    assert split_by_camper(lines, [CLEMENTINE, BARNABY], []) is None


def test_no_money_is_no_money_for_everybody() -> None:
    assert split_by_camper([], [CLEMENTINE, BARNABY], []) == {CLEMENTINE: d(0), BARNABY: d(0)}


# --- a season before rounds -----------------------------------------------------------------------


def test_a_past_season_is_its_price_less_what_the_camp_and_others_gave() -> None:
    got = summer(past(lines=[camp(3000), grant(600)], asks=[of("summer", CLEMENTINE, 3500)]))
    assert (got.totals.price, got.totals.asked, got.totals.camp, got.totals.outside) == (6000, 3500, 3000, 600)
    assert (got.totals.family_share, got.totals.over_price, got.totals.shares) == (2400, 0, (50, 10, 40))
    assert got.totals.rounds is None  # not recorded, never three zeros
    assert camper(got, CLEMENTINE).figures == got.totals


def test_a_season_without_an_ask_says_none_and_a_season_without_aid_says_zero() -> None:
    got = summer(past()).totals
    assert (got.asked, got.camp, got.outside, got.shares) == (None, 0, 0, (0, 0, 100))


def test_a_camper_in_two_sessions_is_one_line_at_both_prices() -> None:
    stays = [Stay("summer", CLEMENTINE, S2), Stay("summer", CLEMENTINE, STARTER)]
    got = summer(past(stays, fees={(CLEMENTINE, S2): Fee(d(6000)), (CLEMENTINE, STARTER): Fee(d(2000))}))
    assert len(got.campers) == 1
    assert got.totals.price == 8000


def test_a_session_with_no_fee_leaves_the_price_and_the_shares_unknown() -> None:
    got = summer(past(TWO_CAMPERS, [camp(1000, person=CLEMENTINE)], fees={(CLEMENTINE, S2): Fee(d(6000))}))
    assert (got.totals.price, got.totals.family_share, got.totals.shares, got.totals.camp) == (None, None, None, 1000)
    assert camper(got, CLEMENTINE).figures.family_share == 5000
    assert camper(got, BARNABY).sessions == ((STARTER, None),)


def test_a_split_nobody_recorded_shows_the_total_only() -> None:
    got = summer(past(TWO_CAMPERS, [camp(4000), grant(500, person=BARNABY)]))
    assert (got.totals.camp, got.totals.outside, got.totals.family_share) == (4000, 500, 3500)
    assert got.camp_not_split == 4000
    assert got.outside_not_split == 0
    both = [camper(got, CLEMENTINE), camper(got, BARNABY)]
    assert [c.split_recorded for c in both] == [False, False]
    assert [(c.figures.camp, c.figures.family_share, c.figures.shares) for c in both] == [(None, None, None)] * 2
    assert [c.figures.price for c in both] == [6000, 2000]


def test_aid_above_the_price_leaves_the_family_nothing_and_names_the_extra() -> None:
    got = summer(past(lines=[camp(5000), grant(1500)])).totals
    assert (got.family_share, got.over_price, got.shares) == (0, 500, (83, 17, 0))


def test_an_over_covered_camper_never_lowers_a_siblings_share() -> None:
    lines = [camp(2300, person=BARNABY), camp(1000, person=CLEMENTINE)]
    got = summer(past(TWO_CAMPERS, lines)).totals
    assert (got.family_share, got.over_price) == (5000, 300)
    assert got.shares == (38, 0, 62)  # $3,000 of the $8,000 price: the extra $300 is no part of it


def test_a_family_camp_weekend_is_the_familys_one_line() -> None:
    stays = [Stay("family_camp", FAMILY, WEEKEND)]
    season = past(stays, [camp(900, "family_camp", person=CLEMENTINE)], [of("family_camp", FAMILY, 1000)])
    got = season_lines(season).programs["family_camp"]
    assert [(c.person_cm_id, c.sessions) for c in got.campers] == [(FAMILY, ((WEEKEND, Fee(d(2500), 4)),))]
    assert (got.totals.price, got.totals.asked, got.totals.camp, got.totals.family_share) == (2500, 1000, 900, 1600)


# --- programs never cross -------------------------------------------------------------------------

BOTH = (Stay("summer", CLEMENTINE, S2), Stay("family_camp", FAMILY, WEEKEND))


def test_each_programs_aid_stays_in_it() -> None:
    got = season_lines(past(BOTH, [camp(3000), camp(500, "family_camp"), grant(100, "family_camp")]))
    assert got.across is None
    assert got.programs["summer"].totals.camp == 3000
    assert got.programs["summer"].totals.outside == 0
    assert got.programs["family_camp"].totals.camp == 500
    assert got.programs["family_camp"].totals.outside == 100


def test_aid_with_no_program_goes_to_the_only_one_the_family_was_in() -> None:
    got = summer(past(lines=[camp(3000), camp(400, None, candidates=frozenset({"summer", "bmitzvah"}))]))
    assert (got.totals.camp, got.without_program, got.under_across) == (3400, 400, False)


def test_aid_that_could_only_be_for_one_of_the_familys_programs_goes_there() -> None:
    """CampMinder's line could be for two programs the page counts as one, or for one the family wasn't in."""
    got = season_lines(past(BOTH, [camp(3000, None, candidates=frozenset({"summer", "bmitzvah"}))]))
    assert got.across is None
    assert got.programs["summer"].totals.camp == 3000


def test_a_season_in_two_programs_with_aid_on_neither_shows_it_once_across_them() -> None:
    lines = [camp(3000, None), camp(500, "summer"), grant(250, "family_camp")]
    asks = [of("summer", CLEMENTINE, 3500), of("family_camp", FAMILY, 900)]
    got = season_lines(past(BOTH, lines, asks))
    assert got.across is not None
    assert (got.across.programs, got.across.without_program) == (("summer", "family_camp"), 3000)
    total = got.across.totals
    assert (total.price, total.asked, total.camp, total.outside, total.rounds) == (8500, 4400, 3500, 250, None)
    assert (total.family_share, total.shares) == (4750, (41, 3, 56))
    for program, price in (("summer", 6000), ("family_camp", 2500)):
        own = got.programs[program]  # type: ignore[index]
        assert own.under_across
        assert (own.totals.price, own.totals.camp, own.totals.outside) == (price, None, None)
        assert (own.totals.family_share, own.totals.shares) == (None, None)
        assert [c.figures.camp for c in own.campers] == [None]


def test_a_third_program_the_aid_could_not_be_for_keeps_its_own_line() -> None:
    stays = [*BOTH, Stay("bmitzvah", CLEMENTINE, YEAR_1)]
    lines = [camp(3000, None, candidates=frozenset({"summer", "family_camp"})), camp(700, "bmitzvah")]
    got = season_lines(past(stays, lines))
    assert got.across is not None
    assert got.across.programs == ("summer", "family_camp")
    assert got.across.totals.camp == 3000
    assert (got.programs["bmitzvah"].totals.camp, got.programs["bmitzvah"].under_across) == (700, False)


def test_an_ask_for_somebody_who_did_not_come_is_kept_apart_from_the_total() -> None:
    """The price is the campers' who came, so what was asked beside it is theirs too."""
    got = season_lines(past(asks=[of("summer", CLEMENTINE, 3500), of("summer", BARNABY, 1000)])).programs["summer"]
    assert (got.totals.asked, got.asked_not_here) == (3500, 1000)
    assert [c.figures.asked for c in got.campers] == [3500]


def test_an_ask_beside_aid_in_a_season_nobody_was_enrolled_is_one_for_nobody_there() -> None:
    got = season_lines(past((), [camp(300)], [of("summer", CLEMENTINE, 900)])).programs["summer"]
    assert (got.totals.asked, got.asked_not_here) == (None, 900)


def test_aid_in_a_season_nobody_was_enrolled_still_shows() -> None:
    got = season_lines(past((), [camp(400, None), camp(300, "summer")]))
    assert got.across is not None
    assert (got.across.programs, got.across.totals.camp, got.across.totals.price) == ((), 400, None)
    assert got.programs["summer"].campers == ()
    assert (got.programs["summer"].totals.camp, got.programs["summer"].totals.price) == (300, None)


# --- a season with rounds -------------------------------------------------------------------------


def test_rounds_add_up_to_the_camps_aid() -> None:
    lines = [camp(3200, person=CLEMENTINE), camp(850, person=BARNABY), grant(500, person=CLEMENTINE)]
    requests = [request(CLEMENTINE, S2, 6690, 2400, 500, 300), request(BARNABY, STARTER, 2180, 850)]
    got = summer(priced(requests, stays=TWO_CAMPERS, lines=lines))
    assert got.totals.rounds == (3250, 500, 300)
    assert (got.totals.price, got.totals.camp, got.totals.outside) == (8870, 4050, 500)
    assert (got.totals.family_share, got.totals.shares) == (4320, (46, 5, 49))
    assert camper(got, BARNABY).figures.rounds == (850, None, None)
    assert camper(got, CLEMENTINE).figures.outside == 500


def test_a_requests_cost_is_the_price_and_a_sibling_with_none_is_priced_by_the_fee() -> None:
    got = summer(priced([request(CLEMENTINE, S2, 6690, 2000)], stays=TWO_CAMPERS))
    assert camper(got, CLEMENTINE).figures.price == 6690
    assert (camper(got, BARNABY).figures.price, camper(got, BARNABY).figures.camp) == (2000, 0)


def test_a_request_with_no_cost_is_priced_by_the_fee() -> None:
    assert summer(priced([request(CLEMENTINE, S2, None, 2000)], stays=TWO_CAMPERS[:1])).totals.price == 6000


def test_an_unmatched_request_takes_the_campers_own_session() -> None:
    """A request matched to no session still belongs to its camper, whose registration says where they went."""
    got = summer(priced([request(CLEMENTINE, 0, None, 2000)], stays=TWO_CAMPERS[:1]))
    assert camper(got, CLEMENTINE).sessions == ((S2, Fee(d(6000))),)


def test_camp_money_campminder_holds_beyond_the_rounds_counts() -> None:
    lines = [camp(2000, person=CLEMENTINE), camp(300, person=CLEMENTINE)]
    got = summer(priced([request(CLEMENTINE, S2, 6000, 2000)], stays=TWO_CAMPERS, lines=lines))
    assert (got.totals.rounds, got.totals.camp) == ((2000, None, None), 2300)
    assert camper(got, CLEMENTINE).figures.camp == 2300


def test_extra_camp_money_on_no_camper_stays_on_the_total() -> None:
    lines = [camp(2000, person=CLEMENTINE), camp(300)]
    got = summer(priced([request(CLEMENTINE, S2, 6000, 2000)], stays=TWO_CAMPERS, lines=lines))
    assert (got.totals.camp, got.camp_not_split) == (2300, 300)
    assert (camper(got, CLEMENTINE).figures.camp, camper(got, BARNABY).figures.camp) == (2000, 0)
    assert camper(got, CLEMENTINE).split_recorded


def test_camp_money_beyond_the_rounds_is_said_on_the_total_and_on_its_camper() -> None:
    """A season's total that its rounds don't add up to says by how much, and for whom when CampMinder says so."""
    requests = [request(CLEMENTINE, S2, 6000, 2000), request(BARNABY, STARTER, 2000, 850)]
    on_a_camper = [camp(2300, person=CLEMENTINE), camp(850, person=BARNABY)]
    got = summer(priced(requests, stays=TWO_CAMPERS, lines=on_a_camper))
    assert got.totals.camp_beyond_rounds == 300
    assert [c.figures.camp_beyond_rounds for c in got.campers] == [300, 0]

    on_nobody = [camp(2000, person=CLEMENTINE), camp(850, person=BARNABY), camp(300)]
    got = summer(priced(requests, stays=TWO_CAMPERS, lines=on_nobody))
    assert got.totals.camp_beyond_rounds == 300
    assert [c.figures.camp_beyond_rounds for c in got.campers] == [0, 0]


def test_a_season_whose_rounds_add_up_or_were_never_recorded_has_nothing_beyond_them() -> None:
    even = summer(priced([request(CLEMENTINE, S2, 6000, 2000, 300)], stays=TWO_CAMPERS[:1]))
    assert even.totals.camp_beyond_rounds == 0
    assert summer(past(lines=[camp(2300)])).totals.camp_beyond_rounds == 0
    nothing_yet = summer(priced([request(CLEMENTINE, S2, 6000)], stays=TWO_CAMPERS[:1], so_far=True))
    assert nothing_yet.totals.camp_beyond_rounds == 0


def test_a_grant_on_no_camper_does_not_hide_the_campers_own_rounds() -> None:
    requests = [request(CLEMENTINE, S2, 6000, 2000), request(BARNABY, STARTER, 2000, 850)]
    got = summer(priced(requests, stays=TWO_CAMPERS, lines=[grant(500)]))
    assert [c.figures.camp for c in got.campers] == [2000, 850]
    assert [c.figures.outside for c in got.campers] == [None, None]
    assert (got.outside_not_split, got.totals.outside, got.totals.family_share) == (500, 500, 4650)


def test_a_round_posted_today_counts_before_campminder_shows_it() -> None:
    assert summer(priced([request(CLEMENTINE, S2, 6000, 2000)], stays=TWO_CAMPERS[:1])).totals.camp == 2000


def test_a_round_an_outside_funder_pays_is_outside_money_once() -> None:
    lines = [camp(6000, person=CLEMENTINE)]  # CampMinder posts it under the camp's own description
    got = summer(priced([request(CLEMENTINE, S2, 6000, outside_round=d(6000))], stays=TWO_CAMPERS[:1], lines=lines))
    assert (got.totals.camp, got.totals.outside, got.totals.shares) == (0, 6000, (0, 100, 0))


def test_a_line_with_no_program_that_a_request_already_holds_is_not_counted_twice() -> None:
    requests = [request(CLEMENTINE, S2, 6000, 2000), request(FAMILY, WEEKEND, 2500, 600, program="family_camp")]
    got = season_lines(priced(requests, stays=BOTH, lines=[camp(2600, None)]))
    assert got.across is None
    assert got.programs["summer"].totals.camp == 2000
    assert got.programs["family_camp"].totals.camp == 600


def test_an_outside_funders_round_posted_with_no_program_is_outside_money_once() -> None:
    requests = [
        request(CLEMENTINE, S2, 6000, outside_round=d(6000)),
        request(FAMILY, WEEKEND, 2500, 600, program="family_camp"),
    ]
    got = season_lines(priced(requests, stays=BOTH, lines=[camp(6000, None), camp(600, "family_camp")]))
    assert got.across is None
    assert (got.programs["summer"].totals.camp, got.programs["summer"].totals.outside) == (0, 6000)


def test_a_line_only_covers_the_rounds_of_a_program_it_could_be_for() -> None:
    """Year 1's round isn't in CampMinder yet. A line that could only be summer's or Family Camp's is not it."""
    requests = [
        request(CLEMENTINE, S2, 6000),
        request(FAMILY, WEEKEND, 2500, program="family_camp"),
        request(CLEMENTINE, YEAR_1, 4000, 700, program="bmitzvah"),
    ]
    stays = (*BOTH, Stay("bmitzvah", CLEMENTINE, YEAR_1))
    line = camp(700, None, candidates=frozenset({"summer", "family_camp"}))
    got = season_lines(priced(requests, stays=stays, lines=[line]))
    assert got.across is not None
    assert (got.across.programs, got.across.totals.camp) == (("summer", "family_camp"), 700)
    assert got.programs["bmitzvah"].totals.camp == 700


def test_a_request_for_somebody_not_enrolled_is_an_ask_apart_once_the_season_is_over() -> None:
    """As in the seasons before rounds: it has no session, so it would leave the whole family with no price."""
    requests = [request(CLEMENTINE, S2, 6000, 2000), request(BARNABY, 0, None)]
    asks = [of("summer", CLEMENTINE, 3000), of("summer", BARNABY, 1500)]
    over = summer(priced(requests, stays=TWO_CAMPERS[:1], asks=asks))
    assert [c.person_cm_id for c in over.campers] == [CLEMENTINE]
    assert (over.totals.price, over.totals.asked, over.asked_not_here) == (6000, 3000, 1500)
    assert (over.totals.family_share, over.totals.shares) == (4000, (33, 0, 67))
    # They can still enrol in an open season.
    still_open = summer(priced(requests, stays=TWO_CAMPERS[:1], asks=asks, so_far=True))
    assert [c.person_cm_id for c in still_open.campers] == [CLEMENTINE, BARNABY]


def test_a_request_for_somebody_not_enrolled_that_holds_money_is_kept() -> None:
    got = summer(priced([request(BARNABY, 0, None, 500)]))
    assert (got.totals.camp, got.totals.rounds) == (500, (500, None, None))


def test_across_a_season_with_rounds_keeps_its_rounds() -> None:
    requests = [request(CLEMENTINE, S2, 6000, 2000), request(FAMILY, WEEKEND, 2500, 600, 100, program="family_camp")]
    got = season_lines(priced(requests, stays=BOTH, lines=[camp(3000, None)]))
    assert got.across is not None
    assert (got.across.totals.rounds, got.across.totals.camp) == ((2600, 100, None), 3000)
    assert got.across.without_program == 300
    assert got.across.totals.camp_beyond_rounds == 300


def test_a_requested_family_camp_carries_its_headcount() -> None:
    got = season_lines(priced([request(FAMILY, WEEKEND, 2950, 600, program="family_camp", people=5)]))
    assert got.programs["family_camp"].campers[0].sessions == ((WEEKEND, Fee(d(2950), 5)),)


def test_nothing_posted_yet_is_not_zero() -> None:
    open_season = priced([request(CLEMENTINE, S2, 6000)], stays=TWO_CAMPERS[:1], so_far=True)
    got = summer(open_season).totals
    assert (got.camp, got.outside, got.family_share, got.shares) == (None, 0, None, None)


def test_a_season_that_is_over_reads_no_award_as_zero() -> None:
    got = summer(priced([request(CLEMENTINE, S2, 6000)], stays=TWO_CAMPERS[:1])).totals
    assert (got.camp, got.family_share) == (0, 6000)


def test_a_season_so_far_totals_what_is_posted() -> None:
    requests = [request(CLEMENTINE, S2, 6000, 2000), request(BARNABY, STARTER, 2000)]
    got = summer(priced(requests, stays=TWO_CAMPERS, so_far=True))
    assert (got.totals.camp, got.totals.family_share) == (2000, 6000)
    assert camper(got, BARNABY).figures.camp is None
