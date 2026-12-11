"""Reports › Development for one season (clean spec §5.7, §5.10, §5.11, §9.4; D87–D94, D99, D101, D103, D142): all
money, campers who attended, need, appeals. Fictional families, sources and figures only."""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from bunking.financial_aid.money import ZERO
from bunking.financial_aid.reports.development import (
    ADULT,
    AGE_UNKNOWN,
    CAMP_SOURCE,
    NOT_GIVEN,
    NOT_RECORDED_REASON,
    NOT_REPORTED,
    SELF_DESCRIBED,
    TEEN,
    YOUTH,
    Attendance,
    DevelopmentColumn,
    DevelopmentInputs,
    DevGroup,
    FundCredit,
    GrantMoney,
    GroupFigures,
    Person,
    SourceLine,
    development_column,
    gender_label,
)
from bunking.financial_aid.reports.facts import ReportRequest, is_capped, need
from tests.unit.bunking.financial_aid.report_fixtures import req, rnd

CAMP = DevGroup("camp_pool", "Camp", "summer")
WEEKEND = DevGroup("weekend_pool", "Weekends", "families")
BMITZVAH = DevGroup("bmitzvah_pool", "B'mitzvah", "campers")
GROUPS = (CAMP, WEEKEND, BMITZVAH)
EMMA, LIAM, SAMUEL, OLIVIA = 1000011, 1000021, 1000031, 1000041
SESSION_START = date(2027, 6, 20)


def _went(person: int, household: int, group: str = "camp_pool", start: date = SESSION_START) -> Attendance:
    return Attendance(person, household, group, start)


def _inputs(**change: object) -> DevelopmentInputs:
    base = DevelopmentInputs(
        groups=GROUPS,
        requests=(),
        grants=(),
        attendance=(_went(EMMA, 1000001), _went(LIAM, 1000002)),
        persons={
            EMMA: Person(EMMA, date(2013, 7, 1), "Girl/woman"),  # 13 on June 20, 2027; 14 on July 1
            LIAM: Person(LIAM, date(2016, 1, 5), "Boy/man"),
        },
        earlier_summer=frozenset({LIAM}),
        earlier_family_households={},
    )
    return replace(base, **change)  # type: ignore[arg-type]


def _camp(column: DevelopmentColumn) -> GroupFigures:
    return next(g for g in column.groups if g.group == "camp_pool")


def test_all_money_counts_the_camps_awards_and_every_outside_grant_together() -> None:
    """D87: one basis; every outside grant is an award; a household-level line counts in money and families only."""
    column = development_column(
        _inputs(
            requests=(req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),),
            grants=(
                GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(500)),
                GrantMoney("congregation grant", 1000002, 0, "camp_pool", Decimal(300)),
            ),
        )
    )
    camp = _camp(column)
    assert (camp.total_awards, camp.camp_awards, camp.outside_awards) == (Decimal(2300), Decimal(1500), Decimal(800))
    # item 32: Emma's camp aid and her grant are one camper's award; the household-level line is the other
    assert (camp.awards, camp.camp_award_count, camp.outside_award_count) == (2, 1, 2)
    assert camp.average_award == Decimal("1150.00")
    assert (camp.recipients, camp.families) == (1, 2)
    assert (camp.household_level.lines, camp.household_level.households, camp.household_level.amount) == (
        1,
        1,
        Decimal(300),
    )
    assert column.by_source == (
        SourceLine(CAMP_SOURCE, "camp_pool", Decimal(1500), 1),
        SourceLine("congregation grant", "camp_pool", Decimal(300), 1),
        SourceLine("regional grant", "camp_pool", Decimal(500), 1),
    )


def test_a_camper_who_did_not_attend_is_not_counted_and_neither_is_their_money() -> None:
    """D92: campers who attended (status 2); a cancelled camper is not counted."""
    column = development_column(
        _inputs(
            requests=(req("reqsamuel000001", rnd(1, ask="4000", posted="1500"), person=SAMUEL, household=1000003),),
            grants=(GrantMoney("regional grant", 1000003, SAMUEL, "camp_pool", Decimal(500)),),
        )
    )
    camp = _camp(column)
    assert (camp.total_awards, camp.awards, camp.recipients, camp.total_requests) == (Decimal(0), 0, 0, Decimal(0))


def test_need_takes_the_highest_ask_over_the_rounds_with_the_awards_before_it() -> None:
    """§5.10's worked example: Round 1 ask 5,000 award 3,000; appeal ask 4,000 → need 7,000; Round 2 award 2,000;
    a Round 3 ask of 500 gives 5,500 on its own, so need stays 7,000."""
    request = req(
        "reqemma00000001",
        rnd(1, ask="5000", posted="3000"),
        rnd(2, ask="4000", posted="2000"),
        rnd(3, ask="500"),
        person=EMMA,
    )
    assert need(request) == Decimal(7000)
    assert need(req("reqemma00000002", rnd(1, ask="2000", posted="1450"), person=EMMA)) == Decimal(2000)


def test_percent_of_need_met_caps_each_camper_at_their_need() -> None:
    """D91: Σ min(all money, need) ÷ Σ need. Emma: need 7,000, money 6,000; Liam: need 1,000, money 1,500 → capped."""
    column = development_column(
        _inputs(
            requests=(
                req(
                    "reqemma00000001", rnd(1, ask="5000", posted="3000"), rnd(2, ask="4000", posted="2000"), person=EMMA
                ),
                req("reqliam00000001", rnd(1, ask="1000", posted="1000"), person=LIAM, household=1000002),
            ),
            grants=(
                GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(1000)),
                GrantMoney("regional grant", 1000002, LIAM, "camp_pool", Decimal(500)),
            ),
        )
    )
    camp = _camp(column)
    assert camp.total_requests == Decimal(8000)
    assert camp.pct_need_met == Decimal("87.5")  # (6,000 + 1,000) ÷ 8,000


def test_a_family_group_counts_households_and_their_first_weekend() -> None:
    """D92: Weekend counts families; D99's default: a family's first weekend program."""
    column = development_column(
        _inputs(
            attendance=(_went(0, 1000005, "weekend_pool"), _went(0, 1000006, "weekend_pool")),
            requests=(
                req(
                    "reqfam000000005",
                    rnd(1, ask="900", posted="600", pool="weekend_pool"),
                    person=0,
                    household=1000005,
                    pool="weekend_pool",
                    table="family",
                ),
            ),
            grants=(GrantMoney("family incentive", 1000006, 0, "weekend_pool", Decimal(250)),),
            earlier_family_households={"weekend_pool": frozenset({1000005})},
        )
    )
    weekend = next(g for g in column.groups if g.group == "weekend_pool")
    assert (weekend.recipients, weekend.families, weekend.total_awards) == (2, 2, Decimal(850))
    assert (weekend.first_time, weekend.returning) == (1, 1)
    assert weekend.household_level.lines == 0  # a family group's grant is its household's, never "unplaced"


def test_ages_are_on_the_first_day_of_the_campers_first_session_in_the_group() -> None:
    """D103 (supersedes one date per season): Emma is 13 on June 20 (14 on July 1), so a teen."""
    column = development_column(
        _inputs(
            attendance=(
                _went(EMMA, 1000001),
                _went(EMMA, 1000001, start=date(2027, 7, 25)),
                _went(LIAM, 1000002),
                _went(OLIVIA, 1000004),
            ),
            persons={
                EMMA: Person(EMMA, date(2013, 7, 1), "Girl/woman"),
                LIAM: Person(LIAM, date(2016, 1, 5), "Boy/man"),
                OLIVIA: Person(OLIVIA, None, "Girl/woman"),
            },
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req("reqliam00000001", rnd(1, ask="4000", posted="1500"), person=LIAM, household=1000002),
                req("reqolivia000001", rnd(1, ask="4000", posted="1500"), person=OLIVIA, household=1000004),
            ),
        )
    )
    assert _camp(column).ages == {TEEN: 1, YOUTH: 1, AGE_UNKNOWN: 1}
    assert ADULT not in _camp(column).ages


def test_first_time_and_gender_are_the_summer_groups_lines() -> None:
    column = development_column(
        _inputs(
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req("reqliam00000001", rnd(1, ask="4000", posted="1500"), person=LIAM, household=1000002),
            ),
            attendance=(_went(EMMA, 1000001), _went(LIAM, 1000002), _went(SAMUEL, 1000003)),
            persons={
                EMMA: Person(EMMA, None, "Girl/woman"),
                LIAM: Person(LIAM, None, SELF_DESCRIBED),
                SAMUEL: Person(SAMUEL, None, NOT_GIVEN),
            },
        )
    )
    camp = _camp(column)
    assert (camp.first_time, camp.returning) == (1, 1)  # Liam was at camp in an earlier season
    assert camp.gender_recipients == {"Girl/woman": 1, SELF_DESCRIBED: 1}
    assert camp.gender_enrolled == {"Girl/woman": 1, SELF_DESCRIBED: 1, NOT_GIVEN: 1}
    bmitzvah = next(g for g in column.groups if g.group == "bmitzvah_pool")
    assert (bmitzvah.first_time, bmitzvah.gender_recipients, bmitzvah.pct_need_met) == (None, {}, None)


def test_gender_label_reads_the_write_in_first() -> None:
    """D94: a write-in shows as "self-described" and a blank as "not given"; no fallback to the binary field."""
    assert gender_label("", "my own words") == SELF_DESCRIBED
    assert gender_label("", "") == NOT_GIVEN
    assert gender_label("Non-binary", "") == "Non-binary"


def test_appeals_count_once_per_request_in_full_or_in_part_and_declines_include_non_attenders() -> None:
    """D101: approved = posted Round 2+ money above $0; declined for insufficient aid is the one count that includes
    campers who did not attend."""
    column = development_column(
        _inputs(
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), rnd(2, ask="800", posted="800"), person=EMMA),
                req(
                    "reqliam00000001",
                    rnd(1, ask="4000", posted="1500"),
                    rnd(2, ask="800", posted="300"),
                    rnd(3, ask="200"),
                    person=LIAM,
                    household=1000002,
                ),
                req(
                    "reqsamuel000001",
                    rnd(1, ask="4000", posted="1500"),
                    person=SAMUEL,
                    household=1000003,
                    standing="cancelled",
                    reason="aid_not_enough",
                ),
                req(
                    "reqolivia000001",
                    rnd(1, ask="4000", posted="1500"),
                    rnd(2, ask="500", posted="500"),
                    rnd(3, ask="200"),
                    person=OLIVIA,
                    household=1000004,
                ),
            ),
            attendance=(_went(EMMA, 1000001), _went(LIAM, 1000002), _went(OLIVIA, 1000004)),
        )
    )
    appeals = _camp(column).appeals
    # Olivia's Round 2 was granted in full but her Round 3 ask wasn't: in part, as Liam's.
    assert (appeals.submitted, appeals.approved_in_full, appeals.approved_in_part) == (3, 1, 2)
    assert appeals.declined_insufficient_aid == 1


def test_the_caption_counts_households_that_share_an_aid_family_and_their_campers() -> None:
    """D93: "N households, including H households that share C campers" (aid_household_links)."""
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001), _went(LIAM, 1000002)),
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req("reqliam00000001", rnd(1, ask="4000", posted="1500"), person=LIAM, household=1000002),
            ),
            grants=(GrantMoney("regional grant", 1000009, EMMA, "camp_pool", Decimal(200)),),
            family_of={1000001: "hh-1000001", 1000009: "hh-1000001", 1000002: "hh-1000002"},
        )
    )
    assert (column.families, column.shared_households, column.shared_campers) == (3, 2, 1)


def test_incentive_sources_are_a_detail_line_inside_the_total() -> None:
    """D88: an incentive-flagged source's money is shown as a detail line, never the headline."""
    column = development_column(
        _inputs(
            grants=(GrantMoney("years-at-camp grant", 1000001, EMMA, "camp_pool", Decimal(400)),),
            incentive_sources=frozenset({"years-at-camp grant"}),
        )
    )
    camp = _camp(column)
    assert (camp.total_awards, camp.incentive_awards) == (Decimal(400), Decimal(400))


def test_the_column_totals_add_the_groups() -> None:
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001), _went(0, 1000005, "weekend_pool")),
            requests=(req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),),
            grants=(GrantMoney("family incentive", 1000005, 0, "weekend_pool", Decimal(250)),),
        )
    )
    assert (column.total_awards, column.awards, column.recipients, column.families) == (Decimal(1750), 2, 2, 2)


def test_money_no_group_holds_is_in_the_total_and_its_own_line_never_dropped() -> None:
    """D100's "needs a group" and a non-reported program (Family School): the money is all-money (D87), so it counts
    in Total Awards Granted and the families; it is shown as "not in a group", and in no camper cut."""
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001), _went(OLIVIA, 1000004, NOT_REPORTED)),
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req(
                    "reqolivia000001",
                    rnd(1, ask="900", posted="600"),
                    person=OLIVIA,
                    household=1000004,
                    pool=NOT_REPORTED,
                ),
            ),
            grants=(
                GrantMoney("ungrouped grant", 1000001, EMMA, None, Decimal(250)),
                GrantMoney("ungrouped grant", 1000099, 0, None, Decimal(70)),  # nobody there attended: not counted
            ),
        )
    )
    assert (column.not_in_group.camp, column.not_in_group.outside, column.not_in_group.awards) == (
        Decimal(600),
        Decimal(250),
        2,
    )
    assert (column.total_awards, column.awards, column.families) == (Decimal(2350), 3, 2)
    assert _camp(column).recipients == 1  # Olivia is in no camper cut
    assert SourceLine("ungrouped grant", NOT_REPORTED, Decimal(250), 1) in column.by_source


def test_tli_and_scit_stay_a_program_line_of_the_summer_group() -> None:
    """§5.11, D89: teens are by age; TLI + SCIT stays a program line."""
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001), Attendance(LIAM, 1000002, "camp_pool", SESSION_START, teen_program=True)),
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req("reqliam00000001", rnd(1, ask="4000", posted="1500"), person=LIAM, household=1000002),
            ),
        )
    )
    assert _camp(column).teen_programs == 1


def test_every_cancel_reason_counts_every_cancelled_request_attended_or_not() -> None:
    """D158 (amends D101): development sees every reason; each counts every cancelled aid request in its group,
    awarded or not, attended or not. A cancellation with no reason given is "not recorded"."""
    column = development_column(
        _inputs(
            requests=(
                req("reqemma00000001", rnd(1, ask="4000"), person=EMMA, standing="cancelled", reason="medical"),
                req(
                    "reqliam00000001",
                    rnd(1, ask="4000", posted="1500"),
                    person=LIAM,
                    household=1000002,
                    standing="cancelled",
                    reason="aid_not_enough",
                ),
                req("reqsamuel000001", rnd(1, ask="4000"), person=SAMUEL, household=1000003, standing="cancelled"),
                req("reqolivia000001", rnd(1, ask="4000", posted="1500"), person=OLIVIA, household=1000004),
            ),
            attendance=(_went(OLIVIA, 1000004),),
        )
    )
    camp = _camp(column)
    assert camp.cancelled_by_reason == {"medical": 1, "aid_not_enough": 1, NOT_RECORDED_REASON: 1}
    assert camp.appeals.declined_insufficient_aid == 1  # the aid_not_enough line keeps its own count


def test_camp_aid_and_an_outside_grant_on_the_same_camper_session_are_one_award() -> None:
    column = development_column(
        _inputs(
            requests=(req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA, session=1000101),),
            grants=(GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(500), session_cm_id=1000101),),
        )
    )
    camp = _camp(column)
    assert (camp.total_awards, camp.awards) == (Decimal(2000), 1)
    assert camp.average_award == Decimal(2000)
    assert (column.awards, column.total_awards / column.awards) == (1, Decimal(2000))


def test_the_same_camper_in_two_sessions_with_aid_is_two_awards() -> None:
    column = development_column(
        _inputs(
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA, session=1000101),
                req("reqemma00000002", rnd(1, ask="4000", posted="500"), person=EMMA, session=1000102),
            ),
            grants=(GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(500), session_cm_id=1000102),),
        )
    )
    camp = _camp(column)
    assert (camp.awards, camp.recipients) == (2, 1)
    assert camp.average_award == Decimal("1250.00")


def test_a_cancelled_request_is_no_award() -> None:
    column = development_column(
        _inputs(
            requests=(
                req(
                    "reqemma00000001",
                    rnd(1, ask="4000", posted="1500"),
                    person=EMMA,
                    standing="cancelled",
                    reason="aid_not_enough",
                ),
            ),
        )
    )
    assert (_camp(column).awards, column.awards) == (0, 0)


def test_a_families_group_household_with_camp_aid_and_a_grant_is_one_award() -> None:
    column = development_column(
        _inputs(
            attendance=(_went(0, 1000005, "weekend_pool"),),
            requests=(
                req(
                    "reqfam000000005",
                    rnd(1, ask="900", posted="600"),
                    person=0,
                    household=1000005,
                    pool="weekend_pool",
                    session=1000201,
                ),
            ),
            grants=(GrantMoney("family incentive", 1000005, 0, "weekend_pool", Decimal(250), session_cm_id=1000201),),
        )
    )
    weekend = next(g for g in column.groups if g.group == "weekend_pool")
    assert (weekend.awards, weekend.total_awards) == (1, Decimal(850))


def test_a_grant_with_no_session_joins_the_campers_award_rather_than_adding_one() -> None:
    """Most ledger lines carry no session: the camper's one request is the combo they belong to."""
    column = development_column(
        _inputs(
            requests=(req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA, session=1000101),),
            grants=(GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(500)),),
        )
    )
    assert _camp(column).awards == 1


def test_a_grant_with_no_session_and_no_other_aid_is_one_award() -> None:
    column = development_column(
        _inputs(grants=(GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(500)),))
    )
    assert _camp(column).awards == 1


# --- a request that is not live is out of the need and appeal figures (29b: attended requests only) -------------


def _emma_with_a_second_request(standing: str, reason: str | None = None) -> DevelopmentColumn:
    """Emma attended session 1000101 (live, ask 4,000, awarded 1,500) and holds a second request on session 1000102
    in the same group, with an appeal, that is not live. Her attendance of the first must not carry the second."""
    return development_column(
        _inputs(
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req(
                    "reqemma00000002",
                    rnd(1, ask="3000"),
                    rnd(2, ask="800", posted="200"),
                    person=EMMA,
                    session=1000102,
                    standing=standing,  # type: ignore[arg-type]
                    reason=reason,
                ),
            ),
            attendance=(_went(EMMA, 1000001),),
        )
    )


@pytest.mark.parametrize("standing", ["cancelled", "closed"])
def test_a_request_that_is_not_live_is_not_counted_because_the_camper_attended_another_session(standing: str) -> None:
    camp = _camp(_emma_with_a_second_request(standing, "medical" if standing == "cancelled" else None))
    assert camp.total_requests == Decimal(4000)
    assert camp.pct_need_met == Decimal("37.5")  # 1,500 ÷ 4,000: the second request's 3,000 is not in the need
    assert camp.appeals.submitted == 0


def test_a_cancelled_request_still_counts_in_the_cancel_reasons_though_it_is_out_of_the_need() -> None:
    camp = _camp(_emma_with_a_second_request("cancelled", "medical"))
    assert camp.cancelled_by_reason == {"medical": 1}


# --- Rule M: a request's asks count at most its session's cost (owner 10-08, per request) --------------------------


def test_a_request_above_its_session_cost_counts_at_the_cost() -> None:
    """Rule M (owner 10-08): "if someone asks above the session cost just cap it at the session cost". Emma's Round 1
    ask of 40,000 on a 4,000 session makes her need 40,000 uncapped; it counts as 4,000."""
    typo = req("reqemma00000001", rnd(1, ask="40000", posted="1500"), rnd(2, ask="1000"), person=EMMA, cost="4000")
    assert need(typo) == Decimal(4000)
    assert is_capped(typo)


def test_the_cap_is_on_the_whole_request() -> None:
    """The cap is per REQUEST (owner 10-08): its asks together count at most its session's cost. The 1,500 posted
    before an appeal's 5,000 ask makes 6,500 uncapped; on a 4,000 session it counts 4,000, not 1,500 + 4,000."""
    appeal = req("reqemma00000001", rnd(1, ask="2000", posted="1500"), rnd(2, ask="5000"), person=EMMA, cost="4000")
    assert need(appeal) == Decimal(4000)
    assert is_capped(appeal)


def test_asks_each_within_the_cost_are_capped_when_they_add_up_to_more() -> None:
    """The owner's example: a 3,000 Round 1 (posted 3,000) plus a 1,000 appeal on a 3,500 session counts 3,500 in
    total, though neither ask alone is above the cost."""
    appeal = req("reqemma00000001", rnd(1, ask="3000", posted="3000"), rnd(2, ask="1000"), person=EMMA, cost="3500")
    assert need(appeal) == Decimal(3500)
    assert is_capped(appeal)


def test_a_need_equal_to_the_cost_or_with_no_cost_known_counts_as_typed() -> None:
    """Only a need ABOVE the cost is capped; a request the season couldn't price (no cost) counts as typed (Rule M:
    "A missing cost -> counted as typed")."""
    full = req("reqemma00000001", rnd(1, ask="3000", posted="3000"), rnd(2, ask="1000"), person=EMMA, cost="4000")
    unpriced = req("reqemma00000002", rnd(1, ask="40000"), person=EMMA)
    assert (need(full), is_capped(full)) == (Decimal(4000), False)
    assert (need(unpriced), is_capped(unpriced)) == (Decimal(40000), False)


def test_the_column_counts_the_requests_it_capped_in_total_requests_and_need_met() -> None:
    """The footnote's count ("N requests above their session's cost counted at the cost"): per group and for the
    column.
    Emma counts 4,000, Liam's 2,000 stays. % of need met moves with it: (1,500 + 0) / (4,000 + 2,000)."""
    column = development_column(
        _inputs(
            requests=(
                req(
                    "reqemma00000001",
                    rnd(1, ask="40000", posted="1500"),
                    rnd(2, ask="1000"),
                    person=EMMA,
                    cost="4000",
                ),
                req("reqliam00000001", rnd(1, ask="2000"), person=LIAM, household=1000002, cost="4000"),
            )
        )
    )
    camp = _camp(column)
    assert camp.total_requests == Decimal(6000)
    assert camp.pct_need_met == Decimal("25.0")
    assert (camp.requests_capped, column.requests_capped) == (1, 1)


def test_a_request_out_of_demand_never_counts_as_capped() -> None:
    """The count is of requests capped in Total Requests: a cancelled request (29b) or a camper who didn't attend
    (D92) was never in it, above the cost or not."""
    column = development_column(
        _inputs(
            requests=(
                req("reqemma00000001", rnd(1, ask="40000"), person=EMMA, cost="4000", standing="cancelled"),
                req("reqsamuel000001", rnd(1, ask="40000"), person=SAMUEL, household=1000003, cost="4000"),
            )
        )
    )
    assert column.requests_capped == 0


def test_a_request_with_two_asks_above_its_cost_counts_once() -> None:
    """The footnote counts REQUESTS (owner 10-08): two asks above the cost on one request are one request capped."""
    column = development_column(
        _inputs(
            requests=(
                req(
                    "reqemma00000001",
                    rnd(1, ask="40000", posted="1500"),
                    rnd(2, ask="50000"),
                    person=EMMA,
                    cost="4000",
                ),
            )
        )
    )
    assert _camp(column).total_requests == Decimal(4000)
    assert column.requests_capped == 1


def test_development_shares_the_one_need_function_statistics_caps_asked_with() -> None:
    """Owner A2 (2026-10-09): Statistics' All-rounds Asked is Development's need, one function in facts, never a
    copy, so the two can't drift. Development's figures don't move."""
    from bunking.financial_aid.reports import development, facts

    assert vars(development)["need"] is facts.need
    assert vars(development)["is_capped"] is facts.is_capped


# --- a line grouped by its funder (owner ruling 2026-12-08): placement first, else the funder's one group ----------


def test_a_line_grouped_by_its_funder_counts_in_that_group_as_household_level() -> None:
    """Owner ruling 2026-12-08: a household line nobody placed takes its funder's group. It counts in the money and
    the families there, never as a recipient (no camper is invented for it)."""
    column = development_column(
        _inputs(grants=(GrantMoney("regional grant", 1000002, 0, "camp_pool", Decimal(300), from_fund=True),))
    )
    camp = _camp(column)
    assert (camp.outside_awards, camp.families, camp.recipients) == (Decimal(300), 1, 0)
    assert (camp.household_level.lines, camp.household_level.amount) == (1, Decimal(300))
    assert column.not_in_group.outside == Decimal(0)


def test_a_funder_grouped_line_whose_household_attended_only_another_group_stays_in_no_group() -> None:
    """The guard: the household attended, but not its funder's group. Its money stays in no group (still in the
    totals and the families) rather than being dropped."""
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001), _went(SAMUEL, 1000003, "bmitzvah_pool")),
            grants=(GrantMoney("regional grant", 1000003, 0, "camp_pool", Decimal(400), from_fund=True),),
        )
    )
    assert (column.not_in_group.outside, column.not_in_group.households) == (Decimal(400), 1)
    assert _camp(column).outside_awards == Decimal(0)
    assert (column.total_awards, column.families) == (Decimal(400), 1)
    assert SourceLine("regional grant", NOT_REPORTED, Decimal(400), 1) in column.by_source


def test_a_placed_line_whose_household_did_not_attend_its_group_is_dropped_not_moved_to_no_group() -> None:
    """A placement is the line's group: when its household didn't attend that group, the line is not development's
    money (D92), even though the household attended another group. Only a funder's group falls back."""
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001), _went(SAMUEL, 1000003, "bmitzvah_pool")),
            grants=(GrantMoney("regional grant", 1000003, 0, "camp_pool", Decimal(400)),),
        )
    )
    assert column.not_in_group.outside == Decimal(0)
    assert column.total_awards == Decimal(0)


def test_a_funder_grouped_line_of_a_household_that_attended_nothing_counts_nowhere() -> None:
    column = development_column(
        _inputs(grants=(GrantMoney("regional grant", 1000099, 0, "camp_pool", Decimal(400), from_fund=True),))
    )
    assert (column.total_awards, column.families, column.not_in_group.outside) == (Decimal(0), 0, Decimal(0))


def test_incentive_money_in_no_group_is_tallied_there() -> None:
    """ "Of which incentive grants" must reconcile with the incentive money by source: an incentive line no group
    claims is counted in the no-group bucket's own incentive, a need-based one is not."""
    column = development_column(
        _inputs(
            grants=(
                GrantMoney("ungrouped incentive", 1000001, EMMA, None, Decimal(250)),
                GrantMoney("ungrouped incentive", 1000002, LIAM, None, Decimal(40)),
                GrantMoney("ungrouped grant", 1000002, LIAM, None, Decimal(90)),
            ),
            incentive_sources=frozenset({"ungrouped incentive"}),
        )
    )
    assert (column.not_in_group.outside, column.not_in_group.incentive) == (Decimal(380), Decimal(290))
    assert _camp(column).incentive_awards == Decimal(0)


def test_a_cancelled_request_in_no_group_is_counted_by_its_reason_there() -> None:
    """D158: every cancelled aid request counts by reason, the ones no group holds too (in no group's own tally)."""
    column = development_column(
        _inputs(
            requests=(
                req(
                    "reqolivia000001",
                    rnd(1, ask="900"),
                    person=OLIVIA,
                    household=1000004,
                    pool=NOT_REPORTED,
                    standing="cancelled",
                    reason="schedule",
                ),
            )
        )
    )
    assert column.not_in_group.cancelled_by_reason == {"schedule": 1}
    assert _camp(column).cancelled_by_reason == {}


def _osc_request(**change: Any) -> ReportRequest:
    return req(
        "reqemma00000001",
        rnd(1, ask="7000", outside_budget=True, outside_posted="6770", outside_funder="fictional_fund"),
        person=EMMA,
        **change,
    )


def test_an_outside_budget_round_is_outside_money_of_its_funder() -> None:
    """A round outside the budget is its funder's money: it counts like that funder's own grant line would."""
    column = development_column(
        _inputs(
            requests=(_osc_request(),),
            round_funders={"fictional_fund": FundCredit("fictional_fund", False)},
        )
    )
    camp = _camp(column)
    assert (camp.outside_awards, camp.camp_awards, camp.total_awards) == (Decimal(6770), ZERO, Decimal(6770))
    assert (camp.outside_award_count, camp.awards, camp.recipients) == (1, 1, 1)
    assert camp.money_by_recipient == {EMMA: Decimal(6770)}
    assert SourceLine("fictional_fund", "camp_pool", Decimal(6770), 1) in column.by_source


def test_an_outside_budget_round_credited_to_an_incentive_fund_is_incentive_money() -> None:
    column = development_column(
        _inputs(
            requests=(_osc_request(),),
            round_funders={"fictional_fund": FundCredit("fictional_fund", True)},
        )
    )
    assert _camp(column).incentive_awards == Decimal(6770)


def test_an_outside_budget_round_with_no_known_funder_is_not_credited() -> None:
    column = development_column(_inputs(requests=(_osc_request(),), round_funders={}))
    camp = _camp(column)
    assert (camp.outside_awards, camp.recipients, camp.awards) == (ZERO, 0, 0)


def test_an_outside_budget_round_of_a_request_not_attended_is_not_credited() -> None:
    column = development_column(
        _inputs(
            attendance=(_went(LIAM, 1000002),),
            requests=(_osc_request(),),
            round_funders={"fictional_fund": FundCredit("fictional_fund", False)},
        )
    )
    camp = _camp(column)
    assert (camp.outside_awards, camp.recipients, camp.awards) == (ZERO, 0, 0)


def test_an_outside_budget_round_of_a_request_in_no_group_counts_in_not_in_a_group() -> None:
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001, NOT_REPORTED),),
            requests=(_osc_request(pool=NOT_REPORTED),),
            round_funders={"fictional_fund": FundCredit("fictional_fund", False)},
        )
    )
    assert (column.not_in_group.outside, column.not_in_group.awards) == (Decimal(6770), 1)
    assert SourceLine("fictional_fund", NOT_REPORTED, Decimal(6770), 1) in column.by_source


def test_the_round_credit_skips_when_that_funds_own_line_is_on_the_request() -> None:
    """Review focus 5: the funder's own ledger line on the same camper and session is the money; the round must not
    count it a second time."""
    column = development_column(
        _inputs(
            requests=(_osc_request(),),
            grants=(
                GrantMoney(
                    "fictional grant",
                    1000001,
                    EMMA,
                    "camp_pool",
                    Decimal(6770),
                    session_cm_id=1000101,
                    fund_key="fictional_fund",
                ),
            ),
            round_funders={"fictional_fund": FundCredit("fictional_fund", False)},
        )
    )
    camp = _camp(column)
    assert (camp.outside_awards, camp.outside_award_count) == (Decimal(6770), 1)
    assert SourceLine("fictional grant", "camp_pool", Decimal(6770), 1) in column.by_source
    assert not any(line.source_key == "fictional_fund" for line in column.by_source)


def test_a_fund_line_its_own_gate_skipped_does_not_suppress_the_rounds_credit() -> None:
    """The same-fund guard is for money that was counted: a line placed in a group nobody of that household attended
    is skipped, so the round's outside money is the only record of it and must still count."""
    skipped = GrantMoney(
        "fictional grant", 1000001, EMMA, "weekend_pool", Decimal(100), session_cm_id=1000101, fund_key="fictional_fund"
    )
    column = development_column(
        _inputs(
            requests=(_osc_request(),),
            grants=(skipped,),
            round_funders={"fictional_fund": FundCredit("fictional_fund", False)},
        )
    )
    assert _camp(column).outside_awards == Decimal(6770)


def _funded(fund: str = "fictional_fund", incentive: bool = False) -> dict[str, FundCredit]:
    return {fund: FundCredit(fund, incentive)}


def _osc_round(posted: str | None = "6770", *, n: int = 1, funder: str | None = "fictional_fund") -> Any:
    return rnd(n, ask="7000", outside_budget=True, outside_posted=posted, outside_funder=funder)


def test_an_outside_round_skips_a_round_with_no_known_funder_and_credits_a_later_one() -> None:
    unknown = _osc_round("100", funder="unlisted_fund")
    known = _osc_round("6770", n=2)
    column = development_column(
        _inputs(requests=(req("reqemma00000001", unknown, known, person=EMMA),), round_funders=_funded())
    )
    camp = _camp(column)
    assert (camp.outside_awards, camp.outside_award_count) == (Decimal(6770), 1)


def test_an_outside_round_with_nothing_posted_is_not_a_credit_and_one_dollar_is() -> None:
    nothing = development_column(
        _inputs(requests=(req("reqemma00000001", _osc_round(None), person=EMMA),), round_funders=_funded())
    )
    assert (_camp(nothing).outside_award_count, _camp(nothing).awards, _camp(nothing).recipients) == (0, 0, 0)
    assert not any(line.source_key == "fictional_fund" for line in nothing.by_source)
    one = development_column(
        _inputs(requests=(req("reqemma00000001", _osc_round("1"), person=EMMA),), round_funders=_funded())
    )
    assert (_camp(one).outside_awards, _camp(one).outside_award_count) == (Decimal(1), 1)


def test_an_outside_round_of_a_camper_with_id_one_is_the_campers_own_money() -> None:
    column = development_column(
        _inputs(
            attendance=(_went(1, 1000001),),
            requests=(req("reqcamper0000001", _osc_round(), person=1),),
            round_funders=_funded(),
        )
    )
    camp = _camp(column)
    assert (camp.recipients, camp.household_level.lines) == (1, 0)
    assert camp.money_by_recipient == {1: Decimal(6770)}


def test_outside_rounds_in_a_family_group_are_the_households_money_and_one_award_per_session() -> None:
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000005, "weekend_pool"), _went(LIAM, 1000005, "weekend_pool")),
            requests=(
                req("reqfam000000001", _osc_round(), person=EMMA, household=1000005, pool="weekend_pool"),
                req("reqfam000000002", _osc_round(), person=LIAM, household=1000005, pool="weekend_pool"),
            ),
            round_funders=_funded(),
            earlier_family_households={"weekend_pool": frozenset({1000005})},
        )
    )
    weekend = next(g for g in column.groups if g.group == "weekend_pool")
    assert weekend.awards == 1  # one household at one session, whoever's request it was
    assert weekend.money_by_recipient == {1000005: Decimal(13540)}
    assert (weekend.recipients, weekend.first_time, weekend.returning) == (1, 0, 1)


def test_household_level_grants_in_a_camper_group_tally_lines_households_and_money() -> None:
    column = development_column(
        _inputs(
            grants=(
                GrantMoney("fictional grant", 1000001, 0, "camp_pool", Decimal(100)),
                GrantMoney("fictional grant", 1000001, 0, "camp_pool", Decimal(50)),
                GrantMoney("fictional grant", 1000002, 0, "camp_pool", Decimal(30)),
            ),
        )
    )
    camp = _camp(column)
    assert (camp.household_level.lines, camp.household_level.households) == (3, 2)
    assert camp.household_level.amount == Decimal(180)
    assert camp.household_level_by_household == {1000001: Decimal(150), 1000002: Decimal(30)}


def test_an_outside_round_counts_its_household_once_beside_the_camps_own_money() -> None:
    camp_round = rnd(1, ask="7000", posted="500")
    column = development_column(
        _inputs(
            requests=(req("reqemma00000001", camp_round, _osc_round(n=2), person=EMMA),),
            round_funders=_funded(),
        )
    )
    camp = _camp(column)
    assert (camp.camp_awards, camp.outside_awards, camp.families) == (Decimal(500), Decimal(6770), 1)


def test_an_ungrouped_outside_round_of_a_household_level_request_counts_its_household_and_incentive() -> None:
    camp_round = rnd(1, ask="7000", posted="500", pool=NOT_REPORTED)
    column = development_column(
        _inputs(
            attendance=(_went(0, 1000001, NOT_REPORTED),),
            requests=(
                req(
                    "reqhouse0000001",
                    camp_round,
                    rnd(2, ask="7000", outside_budget=True, outside_posted="6770", outside_funder="fictional_fund"),
                    person=0,
                    pool=NOT_REPORTED,
                ),
            ),
            round_funders=_funded(incentive=True),
        )
    )
    group = column.not_in_group
    assert (group.camp, group.outside, group.incentive) == (Decimal(500), Decimal(6770), Decimal(6770))
    assert (group.households, column.families) == (1, 1)


def _helped(column: DevelopmentColumn) -> dict[tuple[str, str], frozenset[int]]:
    return {(line.source_key, line.group): line.helped for line in column.by_source}


def test_each_source_line_knows_who_its_money_helped_as_recipients_counts_them() -> None:
    """CSTATE-CSS-X2 (owner 12-08, A): Today's funder key counts campers helped, so each source line carries who its
    money helped (internal, never in a response): the camper; the household (negated) in a family group or for a
    household-level line; a camper in no group too."""
    column = development_column(
        _inputs(
            attendance=(
                _went(EMMA, 1000001),
                _went(LIAM, 1000002),  # his household's congregation grant names no camper
                _went(1, 1000003),  # the smallest person id there is: still a camper
                _went(0, 1000005, "weekend_pool"),
                _went(0, 1000006, "weekend_pool"),
                _went(OLIVIA, 1000004, NOT_REPORTED),
            ),
            requests=(
                req("reqemma00000001", rnd(1, ask="4000", posted="1500"), person=EMMA),
                req("reqfirst0000001", rnd(1, ask="900", posted="300"), person=1, household=1000003),
                req(
                    "reqfam000000005",
                    rnd(1, ask="900", posted="600", pool="weekend_pool"),
                    person=1000051,  # a family request may name a person: the family group still counts the household
                    household=1000005,
                    pool="weekend_pool",
                    table="family",
                ),
                req(
                    "reqolivia000001",
                    rnd(1, ask="900", posted="600"),
                    person=OLIVIA,
                    household=1000004,
                    pool=NOT_REPORTED,
                ),
            ),
            grants=(
                GrantMoney("regional grant", 1000001, EMMA, "camp_pool", Decimal(500)),
                GrantMoney("congregation grant", 1000002, 0, "camp_pool", Decimal(300)),  # household-level
                GrantMoney("family incentive", 1000006, 0, "weekend_pool", Decimal(250)),
            ),
        )
    )
    assert _helped(column) == {
        (CAMP_SOURCE, "camp_pool"): frozenset({EMMA, 1}),
        (CAMP_SOURCE, "weekend_pool"): frozenset({-1000005}),
        (CAMP_SOURCE, NOT_REPORTED): frozenset({OLIVIA}),
        ("regional grant", "camp_pool"): frozenset({EMMA}),
        ("congregation grant", "camp_pool"): frozenset({-1000002}),
        ("family incentive", "weekend_pool"): frozenset({-1000006}),
    }
    assert column.total_requests == Decimal(4000 + 900 + 900)  # the groups' need; Olivia's is in no group


def _matched(posted: str = "800", match: str = "500", fund: str = "riverbend_match", **change: object) -> Any:
    return req(
        "reqemma00000001",
        rnd(1, ask="1000", posted=posted, match=match, match_fund=fund),
        person=EMMA,
        **change,  # type: ignore[arg-type]
    )


def _match_fund(incentive: bool = False) -> dict[str, FundCredit]:
    return {"riverbend_match": FundCredit("riverbend_match", incentive)}


def test_round_1s_match_part_is_the_camps_money_under_its_fund() -> None:
    """N5: the camp's tally is unchanged (regular 300 + match 500 = 800); the sources name the match fund for its part."""
    column = development_column(_inputs(requests=(_matched(),), match_funds=_match_fund()))
    camp = _camp(column)
    assert (camp.camp_awards, camp.outside_awards, camp.total_awards) == (Decimal(800), ZERO, Decimal(800))
    assert (camp.camp_award_count, camp.outside_award_count, camp.awards) == (1, 0, 1)
    assert camp.money_by_recipient == {EMMA: Decimal(800)}
    assert SourceLine(CAMP_SOURCE, "camp_pool", Decimal(300), 1) in column.by_source
    assert SourceLine("riverbend_match", "camp_pool", Decimal(500), 1) in column.by_source
    assert camp.incentive_awards == ZERO


def test_an_incentive_match_fund_counts_in_of_which_incentive() -> None:
    column = development_column(_inputs(requests=(_matched(),), match_funds=_match_fund(incentive=True)))
    camp = _camp(column)
    assert (camp.total_awards, camp.incentive_awards) == (Decimal(800), Decimal(500))


def test_a_match_alone_leaves_no_camp_source_line() -> None:
    column = development_column(_inputs(requests=(_matched(posted="500"),), match_funds=_match_fund()))
    assert not any(line.source_key == CAMP_SOURCE for line in column.by_source)
    assert SourceLine("riverbend_match", "camp_pool", Decimal(500), 1) in column.by_source
    assert _camp(column).camp_awards == Decimal(500)


def test_a_match_fund_missing_from_the_season_credits_only_the_camp_source() -> None:
    column = development_column(_inputs(requests=(_matched(),), match_funds={}))
    assert _camp(column).camp_awards == Decimal(800)
    assert SourceLine(CAMP_SOURCE, "camp_pool", Decimal(800), 1) in column.by_source
    assert [line.source_key for line in column.by_source] == [CAMP_SOURCE]


def test_a_late_match_counts_once_posted() -> None:
    """Round 1 posted at 300 holds no match; once the late match is ticked Posted its 500 is the fund's part."""
    before = development_column(
        _inputs(requests=(_matched(posted="300", match="0", fund=""),), match_funds=_match_fund(True))
    )
    assert [(line.source_key, line.amount) for line in before.by_source] == [(CAMP_SOURCE, Decimal(300))]
    assert _camp(before).incentive_awards == ZERO
    after = development_column(_inputs(requests=(_matched(),), match_funds=_match_fund(True)))
    assert (_camp(after).camp_awards, _camp(after).incentive_awards) == (Decimal(800), Decimal(500))


def test_a_clawed_back_round_1_credits_no_match_and_no_money() -> None:
    clawed = req(
        "reqemma00000001",
        rnd(1, ask="1000", posted="800", clawed_back=True, match="500", match_fund="riverbend_match"),
        person=EMMA,
    )
    column = development_column(_inputs(requests=(clawed,), match_funds=_match_fund(True)))
    assert (_camp(column).camp_awards, _camp(column).incentive_awards, column.by_source) == (ZERO, ZERO, ())


def test_a_match_in_no_group_is_the_funds_money_in_no_group_and_its_incentive() -> None:
    request = _matched(pool=NOT_REPORTED)
    column = development_column(
        _inputs(
            attendance=(_went(EMMA, 1000001, NOT_REPORTED),),
            requests=(replace(request, rounds=(replace(request.rounds[0], pool=NOT_REPORTED),)),),
            match_funds=_match_fund(True),
        )
    )
    assert (column.not_in_group.camp, column.not_in_group.incentive) == (Decimal(800), Decimal(500))
    assert SourceLine("riverbend_match", NOT_REPORTED, Decimal(500), 1) in column.by_source
    assert SourceLine(CAMP_SOURCE, NOT_REPORTED, Decimal(300), 1) in column.by_source


# ---- mutation gate: the match split's guards ----


def test_a_recorded_match_fund_with_no_match_posted_leaves_only_the_camp_source() -> None:
    """The fund is on the round, but the lock holds no match: no zero-dollar line under the fund's name."""
    request = _matched(posted="300", match="0", fund="riverbend_match")
    column = development_column(_inputs(requests=(request,), match_funds=_match_fund(True)))
    assert [(line.source_key, line.amount) for line in column.by_source] == [(CAMP_SOURCE, Decimal(300))]
    assert _camp(column).incentive_awards == ZERO


def test_a_match_under_a_dollar_still_goes_under_its_fund() -> None:
    column = development_column(
        _inputs(requests=(_matched(posted="300", match="0.50"),), match_funds=_match_fund(True))
    )
    assert SourceLine("riverbend_match", "camp_pool", Decimal("0.50"), 1) in column.by_source
    assert SourceLine(CAMP_SOURCE, "camp_pool", Decimal("299.50"), 1) in column.by_source
    assert _camp(column).incentive_awards == Decimal("0.50")


def test_incentive_matches_add_up_across_requests() -> None:
    emma = _matched()
    liam = req(
        "reqliam000000001",
        rnd(1, ask="1000", posted="700", match="400", match_fund="riverbend_match"),
        person=LIAM,
        household=1000002,
    )
    column = development_column(_inputs(requests=(emma, liam), match_funds=_match_fund(True)))
    assert _camp(column).incentive_awards == Decimal(900)


def test_a_request_not_live_has_no_match_awarded() -> None:
    assert _matched(standing="cancelled").match_awarded() == ZERO
    assert _matched().match_awarded() == Decimal(500)


def test_awards_count_by_the_day_each_first_stood() -> None:
    """#3156: the same distinct attendee-and-session count, read as it stood on a day. The earlier day of one
    combination is the one that counts, and an undated award has stood from the start."""
    from datetime import date

    from bunking.financial_aid.reports.development import Awards

    awards = Awards()
    awards.add(None, 11, 1, 101, date(2027, 3, 30))
    awards.add(None, 11, 1, 101, date(2027, 3, 10))  # the same combination, earlier: that day stands
    awards.add(None, 12, 2, 101, date(2027, 3, 30))
    awards.add(None, 13, 3, 101)  # undated
    assert [awards.count(date(2027, 3, d)) for d in (9, 10, 29, 30)] == [1, 2, 2, 3]
    assert awards.count() == 3


# --- #3156: every award carries the day it first stood ---------------------------------------------------------------

_MAR = lambda d: date(2027, 3, d)  # noqa: E731


def test_an_award_stands_from_the_earliest_posted_round() -> None:
    """The day a camp award first stood: its earliest round with money posted; a round posting nothing never dates it."""
    from bunking.financial_aid.reports.development import awarded_since

    two = req(
        "reqemma00000001",
        rnd(1, ask="4000", posted="1000", posted_on=_MAR(10)),
        rnd(2, posted="500", posted_on=_MAR(1)),
    )
    assert awarded_since(two) == _MAR(1)
    nothing_first = req(
        "reqemma00000001", rnd(1, posted="0", posted_on=_MAR(1)), rnd(2, posted="1000", posted_on=_MAR(10))
    )
    assert awarded_since(nothing_first) == _MAR(10)
    one_dollar = req("reqemma00000001", rnd(1, posted="1", posted_on=_MAR(5)))
    assert awarded_since(one_dollar) == _MAR(5)


def test_an_award_with_no_posted_round_or_no_day_has_stood_from_the_start() -> None:
    from bunking.financial_aid.reports.development import awarded_since

    assert awarded_since(req("reqemma00000001", rnd(1, ask="4000"))) == date.min
    assert awarded_since(req("reqemma00000001", rnd(1, posted="1000"))) == date.min


def test_an_award_with_no_session_counts_by_its_earliest_day_too() -> None:
    """A line naming no session stands as the attendee's one award: the earlier day wins whichever came first."""
    from bunking.financial_aid.reports.development import Awards

    earlier_first = Awards()
    earlier_first.add(None, 11, 1, 0, _MAR(10))
    earlier_first.add(None, 11, 1, 0, _MAR(30))
    later_first = Awards()
    later_first.add(None, 11, 1, 0, _MAR(30))
    later_first.add(None, 11, 1, 0, _MAR(10))
    for awards in (earlier_first, later_first):
        assert [awards.count(_MAR(d)) for d in (9, 10, 29, 30)] == [0, 1, 1, 1]


def test_an_outside_award_counts_from_the_day_its_round_posted() -> None:
    """An outside-budget round is an award from the day CampMinder posted it; one with no day has stood from the start."""
    dated = rnd(
        1, ask="7000", outside_budget=True, outside_posted="6770", outside_funder="fictional_fund", posted_on=_MAR(10)
    )
    undated = rnd(1, ask="7000", outside_budget=True, outside_posted="6770", outside_funder="fictional_fund")
    for pool in ("camp_pool", ""):  # in a group; and in none (a session that is not a reported program)
        column = development_column(
            _inputs(requests=(req("reqemma00000001", dated, person=EMMA, pool=pool),), round_funders=_funded())
        )
        assert [column.awards_by(_MAR(d)) for d in (9, 10)] == [0, 1], pool
        column = development_column(
            _inputs(requests=(req("reqemma00000001", undated, person=EMMA, pool=pool),), round_funders=_funded())
        )
        assert column.awards_by(date(2027, 1, 1)) == 1, pool


def test_an_outside_award_with_an_incentive_fund_is_still_dated() -> None:
    dated = rnd(
        1, ask="7000", outside_budget=True, outside_posted="6770", outside_funder="fictional_fund", posted_on=_MAR(10)
    )
    column = development_column(
        _inputs(requests=(req("reqemma00000001", dated, person=EMMA),), round_funders=_funded(incentive=True))
    )
    assert _camp(column).incentive_awards == Decimal(6770)
    assert [column.awards_by(_MAR(d)) for d in (9, 10)] == [0, 1]


def test_two_campers_of_one_family_award_once_in_a_families_group_by_day() -> None:
    """A families group counts a household, not its campers: the dated count agrees with the headline's."""
    first = rnd(1, ask="4000", posted="1000", posted_on=_MAR(10))
    column = development_column(
        _inputs(
            requests=(
                req("reqemma00000001", first, person=EMMA, household=1000001, pool="weekend_pool"),
                req("reqemma00000002", first, person=LIAM, household=1000001, pool="weekend_pool"),
            ),
            attendance=(_went(EMMA, 1000001, "weekend_pool"), _went(LIAM, 1000001, "weekend_pool")),
        )
    )
    assert next(g for g in column.groups if g.group == "weekend_pool").awards == 1
    assert [column.awards_by(_MAR(d)) for d in (9, 10)] == [0, 1]


def test_a_camp_award_in_no_reported_group_counts_from_its_posted_day() -> None:
    first = rnd(1, ask="4000", posted="1000", posted_on=_MAR(10))
    column = development_column(_inputs(requests=(req("reqemma00000001", first, person=EMMA, pool=""),)))
    assert column.not_in_group.awards == 1
    assert [column.awards_by(_MAR(d)) for d in (9, 10)] == [0, 1]
