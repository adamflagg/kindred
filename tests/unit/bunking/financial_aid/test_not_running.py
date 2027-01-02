"""A session finance marks not running this season (spec §7): its live requests are on hold, unreleasable, and a
posted round stands. Exercises the lever "cost.not_running_session_cm_ids". Fictional throughout."""

from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest

from bunking.financial_aid.calculator import CalcIssue, CalcResult, calculate
from bunking.financial_aid.decisions import (
    NO_HOLDS,
    PricedRequest,
    RequestToPrice,
    RoundState,
    fold_holds,
    price_request,
    releasable,
    with_holds,
)
from bunking.financial_aid.decisions.budget import Count, committed_money, outside_part, season_budget
from bunking.financial_aid.decisions.holds import HoldEvent
from bunking.financial_aid.rules import AidRules
from tests.unit.bunking.financial_aid.fixtures import app, fictional_rules, req, with_lever, with_levers

NOT_RUNNING = "cost.not_running_session_cm_ids"
MESSAGE = "This session was cancelled: cancel the request or move it to a session that runs"


def _codes(result: CalcResult) -> list[tuple[str, str]]:
    return [(i.code, i.severity) for i in result.issues]


def test_a_request_on_a_not_running_session_is_on_hold() -> None:
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    result = calculate(app(), req(), rules)  # req() is session 1000102
    assert ("session_not_running", "hold") in _codes(result)
    issue = next(i for i in result.issues if i.code == "session_not_running")
    assert (issue.message, issue.step) == (MESSAGE, "cost")


def test_an_ag_request_whose_parent_is_not_running_is_on_hold_too() -> None:
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000101])
    result = calculate(app(), req(session_cm_id=1000199, ag_parent_cm_id=1000101), rules)
    assert ("session_not_running", "hold") in _codes(result)


def test_a_request_with_no_income_on_a_not_running_session_is_still_on_hold() -> None:
    """Review Focus 1's sibling: the hold comes before the income step can return."""
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    result = calculate(app(prior_year_gross=None, current_year_gross=None), req(), rules)
    assert ("session_not_running", "hold") in _codes(result)


def test_a_running_session_is_untouched() -> None:
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000101])
    assert "session_not_running" not in {i.code for i in calculate(app(), req(), rules).issues}


def test_the_hold_cannot_be_released() -> None:
    issue = next(
        i
        for i in calculate(app(), req(), with_lever(fictional_rules(), NOT_RUNNING, [1000102])).issues
        if i.code == "session_not_running"
    )
    assert not releasable(issue)


def test_a_stored_document_without_the_list_loads_with_none_listed() -> None:
    """Spec §16 A2, the loader: every stored season predates the field."""
    data = fictional_rules().model_dump(mode="json")
    data["cost"].pop("not_running_session_cm_ids", None)
    assert AidRules.model_validate(data).cost.not_running_session_cm_ids == []


def _item(**overrides: Any) -> RequestToPrice:
    fields: dict[str, Any] = {
        "request_id": "req-emma",
        "household_cm_id": 1000001,
        "live": True,
        "application": app(),
        "request": req(),
        "blocked": "",
        "issues": (),
        "rounds": {},
        "r1_ask": Decimal(4000),
    }
    return RequestToPrice(**{**fields, **overrides})


def test_a_not_running_requests_unposted_round_is_held_and_leaves_needs_an_offer() -> None:
    """Pin. Passes on first run: the hold flows through price_request and the budget's held branch unchanged."""
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    priced = price_request(with_holds(_item(), NO_HOLDS), rules)
    view = priced.view(1)
    assert view is not None
    assert view.status == "held"
    camp = next(p for p in season_budget([priced], rules, outside_grants={}).pools if p.pool == "camp_pool")
    assert (camp.rounds[1].needs_offer, camp.below.held) == (Decimal(0), Count(1, 1))


def test_a_posted_round_on_a_not_running_session_stands() -> None:
    """Pin. Passes on first run: a posted round reads from its lock whatever the holds (D43)."""
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    posted = RoundState(
        round=1, posted=True, locked_amount=Decimal(3000), snapshot={"pool": "camp_pool", "counts_toward_budget": True}
    )
    priced = price_request(with_holds(_item(rounds={1: posted}), NO_HOLDS), rules)
    view = priced.view(1)
    assert view is not None
    assert (view.status, view.locked) == ("posted", Decimal(3000))


def test_a_release_event_never_lifts_it() -> None:
    """Pin. Passes on first run: released_holds already filters out every UNRELEASABLE code."""
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    released = HoldEvent(
        id="hev0001",
        request_id="req-emma",
        kind="release",
        code="session_not_running",
        created=datetime(2031, 12, 1, tzinfo=UTC),
        note="tried",
        actor="registrar@example.com",
    )
    priced = price_request(with_holds(_item(), fold_holds([released])["req-emma"]), rules)
    assert [h.code for h in priced.holds] == ["session_not_running"]


# --- the reason staff see is "not running" whatever else stops it (CodeRabbit on #3059) -------------------------


def test_a_not_running_session_in_a_closed_program_reads_not_running() -> None:
    rules = with_levers(fictional_rules(), {NOT_RUNNING: [1000102], "programs.summer.open_to_aid": False})
    codes = _codes(calculate(app(), req(), rules))  # req() is a summer request on 1000102
    assert codes[0] == ("session_not_running", "hold")
    assert ("program_closed", "error") in codes  # still never priced


def test_a_not_running_session_on_a_program_the_rules_lack_reads_not_running() -> None:
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    codes = _codes(calculate(app(), req(program_key="spring_rates"), rules))
    assert codes[0] == ("session_not_running", "hold")
    assert ("unknown_program", "error") in codes


def test_a_not_running_session_no_program_claims_reads_not_running() -> None:
    """The conversion path: no RequestInputs (nothing claims the session), so the calculator never runs."""
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
    item = _item(request=None, blocked="No program offers this session", session_cm_id=1000102)
    priced = price_request(with_holds(item, NO_HOLDS), rules)
    assert [h.code for h in priced.holds] == ["session_not_running", "not_priceable"]
    assert priced.holds[0].message == MESSAGE


def test_an_unclaimed_running_session_is_only_not_priceable() -> None:
    rules = with_lever(fictional_rules(), NOT_RUNNING, [1000101])
    item = _item(request=None, blocked="No program offers this session", session_cm_id=1000102)
    assert [h.code for h in price_request(with_holds(item, NO_HOLDS), rules).holds] == ["not_priceable"]


# --- aid CampMinder holds on a cancelled session (owner, 377: "if it didn't [get refunded] we should reflect it") ---

MARKED_RULES = with_lever(fictional_rules(), NOT_RUNNING, [1000102])
MATCH = RoundState(round=1, match=Decimal(400), match_fund="riverbend_match")
ROUND_1 = Decimal(3000)  # what _item's Round 1 works out to; a match is part of it


def _posted_1(**change: Any) -> RoundState:
    return RoundState(
        round=1,
        posted=True,
        locked_amount=ROUND_1,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
        **change,
    )


def _with_money(money: str, match_lines: str = "0", **change: Any) -> PricedRequest:
    item = _item(in_campminder=Decimal(money), match_lines=Decimal(match_lines), **change)
    return price_request(with_holds(item, NO_HOLDS), MARKED_RULES)


def _statuses(priced: PricedRequest) -> list[str]:
    return [view.status for view in priced.rounds]


def _committed(priced: PricedRequest) -> Decimal:
    return sum((committed_money(priced, view) for view in priced.rounds), Decimal(0))


def test_the_fixtures_round_1_is_what_these_tests_say() -> None:
    view = price_request(_item(), fictional_rules()).view(1)
    assert view is not None
    assert view.decided == ROUND_1


@pytest.mark.parametrize("money", ["0.01", "3000", "9000"])
def test_a_round_with_money_in_campminder_reads_as_if_the_session_ran(money: str) -> None:
    priced = _with_money(money)
    assert priced.rounds == price_request(_item(), fictional_rules()).rounds
    assert [h.code for h in priced.holds] == ["session_not_running"]  # the page still says it


@pytest.mark.parametrize("money", ["0", "-50"])
def test_a_round_with_no_money_in_campminder_is_held(money: str) -> None:
    assert _statuses(_with_money(money)) == ["held"]
    assert _statuses(_with_money(money, rounds={2: RoundState(round=2, ask=Decimal(300))})) == ["held", "held"]


@pytest.mark.parametrize(
    ("money", "statuses"),
    [("3000", ["needs_offer", "held"]), ("3000.01", ["needs_offer", "needs_offer"])],
)
def test_each_round_needs_money_beyond_the_rounds_before_it(money: str, statuses: list[str]) -> None:
    assert _statuses(_with_money(money, rounds={2: RoundState(round=2, ask=Decimal(300))})) == statuses


@pytest.mark.parametrize(("money", "second"), [("3000", "held"), ("3000.01", "needs_offer")])
def test_a_posted_rounds_money_is_its_own(money: str, second: str) -> None:
    rounds = {1: _posted_1(), 2: RoundState(round=2, ask=Decimal(300))}
    assert _statuses(_with_money(money, rounds=rounds)) == ["posted", second]


def test_an_amount_waiting_for_approval_uses_up_its_money_too() -> None:
    """Round 3 reads Pending approval where CampMinder has money for it, and held where it has none."""
    rounds = {1: _posted_1(), 3: RoundState(round=3, award=Decimal(200), approval="pending")}
    assert _statuses(_with_money("3000", rounds=rounds)) == ["posted", "held"]
    assert _statuses(_with_money("3200", rounds=rounds)) == ["posted", "pending_approval"]


def test_another_hold_still_holds_every_round() -> None:
    issue = CalcIssue(code="unmatched_session", severity="hold", message="Which session?", step="intake")
    assert _statuses(_with_money("3000", issues=(issue,))) == ["held"]


# --- the match ---


def _match_due(priced: PricedRequest) -> Decimal:
    view = priced.view(1)
    assert view is not None
    return view.late_match_due


@pytest.mark.parametrize(
    ("money", "lines", "due", "second"),
    [
        ("3000", "0", "0", "held"),  # not in CampMinder: owed no offer
        ("3399", "0", "0", "needs_offer"),  # short of the match, so a later round's money
        ("3400", "0", "400", "held"),  # the match's own money
        ("3401", "0", "400", "needs_offer"),
        ("3100", "100", "400", "held"),  # some of it on the match's own line: it waits for a person, no later round's
        ("3001", "1", "400", "held"),
        ("3150", "100", "400", "needs_offer"),  # and regular aid beside it, which is a later round's
        ("3000", "400", "400", "held"),  # all of it there, the regular part short
    ],
)
def test_a_match_recorded_after_round_1_posted(money: str, lines: str, due: str, second: str) -> None:
    rounds = {1: _posted_1(match=Decimal(400)), 2: RoundState(round=2, ask=Decimal(300))}
    priced = _with_money(money, lines, rounds=rounds)
    assert (_match_due(priced), _statuses(priced)) == (Decimal(due), ["posted", second])


@pytest.mark.parametrize(
    ("money", "lines", "status", "committed"),
    [
        ("400", "400", "held", "400"),  # the match alone counts; the rest of Round 1 is new aid
        ("150", "150", "held", "150"),
        ("400", "399", "needs_offer", "3000"),  # regular aid too: the round has money, short
        ("401", "401", "needs_offer", "3000"),  # more than the match recorded
        ("3000", "400", "needs_offer", "3000"),
    ],
)
def test_a_match_alone_in_campminder_counts_by_itself(money: str, lines: str, status: str, committed: str) -> None:
    rounds = {1: MATCH, 2: RoundState(round=2, ask=Decimal(300))}
    priced = _with_money(money, lines, rounds=rounds)
    assert (_statuses(priced), _committed(priced)) == ([status, "held"], Decimal(committed))


def test_the_match_alone_is_committed_money_on_no_list() -> None:
    priced = _with_money("400", "400", rounds={1: MATCH})
    camp = next(p for p in season_budget([priced], MARKED_RULES, outside_grants={}).pools if p.pool == "camp_pool")
    assert (camp.rounds[1].needs_offer, camp.rounds[1].committed) == (Decimal(400), Decimal(400))
    assert camp.rounds[1].needs_offer_count == Count(0, 0)
    assert camp.below.held == Count(1, 1)


def test_a_converted_match_lock_is_money_already_counted() -> None:
    """N10: Round 1 open again over a match CampMinder posted. Only money beyond that lock is Round 1's."""
    lock = RoundState(round=1, match=Decimal(400), match_in_lock=Decimal(400), match_fund="riverbend_match")
    held, open_ = _with_money("400", "400", rounds={1: lock}), _with_money("401", "400", rounds={1: lock})
    assert (_statuses(held), _committed(held)) == (["held"], Decimal(400))
    view = held.view(1)
    assert view is not None
    assert view.match_in_campminder == 0
    assert _statuses(open_) == ["needs_offer"]
    assert _statuses(_with_money("400", "0", rounds={1: lock})) == ["held"]
    more = _with_money("500", "500", rounds={1: replace(lock, match=Decimal(600))})
    assert (_statuses(more), _committed(more)) == (["held"], Decimal(500))


def test_a_converted_match_lock_is_no_money_for_a_later_round() -> None:
    lock = RoundState(round=1, match=Decimal(400), match_in_lock=Decimal(400), match_fund="riverbend_match")
    priced = _with_money("400", "400", rounds={1: lock, 2: RoundState(round=2, ask=Decimal(300))})
    assert (_statuses(priced), _committed(priced)) == (["held", "held"], Decimal(400))


def test_a_match_that_is_all_of_round_1_is_the_whole_round() -> None:
    """Nothing is left to offer, so the tick settles it as any round."""
    rules = with_lever(MARKED_RULES, "awards.minimum", "0")
    item = _item(in_campminder=ROUND_1, match_lines=ROUND_1, rounds={1: replace(MATCH, match=ROUND_1)})
    priced = price_request(item, rules)
    assert (_statuses(priced), _committed(priced)) == (["needs_offer"], ROUND_1)


@pytest.mark.parametrize(
    ("change", "inside", "below"),
    [
        ({"counts_toward_budget": False}, 0, 400),  # a type below the line takes its whole round there
        ({"counts_toward_budget": False, "extra_outside": True}, 400, 0),  # a full-cost fund's: the match is the camp's
    ],
)
def test_the_match_alone_follows_its_rounds_budget_treatment(change: dict[str, Any], inside: int, below: int) -> None:
    priced = _with_money("400", "400", rounds={1: MATCH})
    view = replace(priced.rounds[0], **change)
    priced = replace(priced, rounds=(view,))
    camp = next(p for p in season_budget([priced], MARKED_RULES, outside_grants={}).pools if p.pool == "camp_pool")
    assert (camp.rounds[1].needs_offer, camp.below.outside_budget) == (Decimal(inside), Decimal(below))
    assert outside_part(view) == below
