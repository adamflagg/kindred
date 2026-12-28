"""The aid_decisions history folded into per-round state (sub-project 10a). Fictional throughout."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from bunking.financial_aid.decisions import DecisionEvent, EventKind, RoundState, fold_rounds, needs_finance
from bunking.financial_aid.decisions.rounds import (
    PRICED_AS_OF,
    decided_at,
    late_match_due,
    offers_nothing,
    only_a_match,
)
from tests.unit.bunking.financial_aid.fixtures import fictional_rules, with_lever

T0 = datetime(2031, 3, 1, 17, 0, tzinfo=UTC)


def ev(kind: EventKind, round_: int = 1, *, hour: int = 0, request: str = "req-emma", **fields: Any) -> DecisionEvent:
    return DecisionEvent(
        id=f"ev{hour:04d}{kind}{round_}",
        request_id=request,
        round=round_,
        kind=kind,
        created=T0 + timedelta(hours=hour),
        **fields,
    )


def test_no_events_is_no_rounds() -> None:
    assert fold_rounds([]) == {}


def test_the_latest_ask_wins_and_keeps_its_day() -> None:
    rounds = fold_rounds(
        [
            ev("ask", 2, hour=0, amount=Decimal(500), effective_on=date(2031, 3, 20)),
            ev("ask", 2, hour=1, amount=Decimal(400), effective_on=date(2031, 3, 22)),
        ]
    )
    state = rounds["req-emma"][2]
    assert (state.ask, state.asked_on) == (Decimal(400), date(2031, 3, 22))


def test_a_post_locks_the_round_with_its_amount_version_and_snapshot() -> None:
    state = fold_rounds(
        [
            ev(
                "post",
                1,
                amount=Decimal(3000),
                effective_on=date(2031, 3, 9),
                lock_source="tick",
                rules_version=2,
                snapshot={"pool": "camp_pool"},
            )
        ]
    )["req-emma"][1]
    assert state.posted
    assert state.locked_amount == Decimal(3000)
    assert (state.locked_at, state.posted_on, state.rules_version) == (T0, date(2031, 3, 9), 2)
    assert state.snapshot == {"pool": "camp_pool"}


def test_a_post_that_locked_an_earlier_days_price_was_decided_then() -> None:
    """Bug 86: a grant known after that day was not in the price, whenever the tick was made."""
    then = T0 - timedelta(days=2)
    post = ev("post", amount=Decimal(3000), snapshot={"pool": "camp_pool", PRICED_AS_OF: then.isoformat()})
    state = fold_rounds([post])["req-emma"][1]
    assert (decided_at(state), state.locked_at) == (then, T0)
    # Undone, there is no lock and no decision.
    undone = fold_rounds([post, ev("unpost", hour=1)])["req-emma"][1]
    assert decided_at(undone) is None


def test_an_ordinary_post_was_decided_when_it_was_recorded() -> None:
    for snapshot in (None, {"pool": "camp_pool"}):
        state = fold_rounds([ev("post", amount=Decimal(3000), snapshot=snapshot)])["req-emma"][1]
        assert decided_at(state) == T0


def test_undoing_a_post_clears_the_lock_and_the_accepted_tick() -> None:
    state = fold_rounds(
        [
            ev("post", 1, hour=0, amount=Decimal(3000)),
            ev("accept", 1, hour=1),
            ev("unaccept", 1, hour=2),
            ev("unpost", 1, hour=3),
        ]
    )["req-emma"][1]
    assert state == RoundState(round=1)


def test_the_accepted_tick_records_when() -> None:
    state = fold_rounds([ev("post", 1, hour=0, amount=Decimal(3000)), ev("accept", 1, hour=2)])["req-emma"][1]
    assert state.accepted
    assert state.accepted_at == T0 + timedelta(hours=2)


def test_as_of_folds_only_what_was_recorded_by_then() -> None:
    events = [ev("post", 1, hour=0, amount=Decimal(3000)), ev("accept", 1, hour=5)]
    state = fold_rounds(events, as_of=T0 + timedelta(hours=1))["req-emma"][1]
    assert state.posted
    assert not state.accepted


def test_events_apply_in_recorded_order_whatever_order_they_arrive_in() -> None:
    events = [ev("unpost", 1, hour=3), ev("post", 1, hour=0, amount=Decimal(3000))]
    assert not fold_rounds(events)["req-emma"][1].posted


def test_a_round_3_amount_above_the_limit_waits_then_finance_answers() -> None:
    keyed = ev("award", 3, hour=0, amount=Decimal(900), needs_approval=True)
    assert fold_rounds([keyed])["req-emma"][3].approval == "pending"
    assert fold_rounds([keyed, ev("approve", 3, hour=1)])["req-emma"][3].approval == "approved"
    assert fold_rounds([keyed, ev("refuse", 3, hour=1)])["req-emma"][3].approval == "refused"
    rekeyed = ev("award", 3, hour=2, amount=Decimal(300), needs_approval=False)
    state = fold_rounds([keyed, ev("refuse", 3, hour=1), rekeyed])["req-emma"][3]
    assert (state.award, state.approval) == (Decimal(300), "not_needed")


def test_discretionary_money_is_kept_apart_from_the_round_3_amount() -> None:
    state = fold_rounds(
        [
            ev("award", 3, hour=0, amount=Decimal(300)),
            ev("award", 3, hour=1, amount=Decimal(250), decision_type="discretionary"),
        ]
    )["req-emma"][3]
    assert (state.award, state.discretionary, state.discretionary_type) == (
        Decimal(300),
        Decimal(250),
        "discretionary",
    )


def test_rounds_are_kept_per_request_and_round() -> None:
    rounds = fold_rounds(
        [
            ev("post", 1, amount=Decimal(3000), request="req-emma"),
            ev("ask", 2, hour=1, amount=Decimal(400), request="req-emma"),
            ev("post", 1, amount=Decimal(1200), request="req-liam"),
        ]
    )
    assert set(rounds) == {"req-emma", "req-liam"}
    assert set(rounds["req-emma"]) == {1, 2}
    assert rounds["req-liam"][1].locked_amount == Decimal(1200)


def test_every_round_3_amount_waits_for_finance_when_the_season_sets_no_limit() -> None:
    rules = fictional_rules()
    assert rules.round3.registrar_limit is None
    assert needs_finance(Decimal(1), rules)


def test_the_registrars_limit_is_a_rules_setting() -> None:
    rules = with_lever(fictional_rules(), "round3.registrar_limit", "400")
    assert not needs_finance(Decimal(400), rules)
    assert needs_finance(Decimal(401), rules)


# --- the CampMinder axis (owner ruling 2026-09-30): a Posted tick counts from its CampMinder post day ---

CUT = T0 + timedelta(hours=1)  # the recorded cut: the end of D
D = date(2031, 3, 1)  # the as-of day; T0 falls on it


def _backdated_post(hour: int, on: date | None = D) -> DecisionEvent:
    """A tick keyed after the cut whose CampMinder post day is `on`."""
    return ev("post", 1, hour=hour, amount=Decimal(3000), effective_on=on)


def test_a_tick_recorded_after_the_cut_counts_from_its_campminder_post_day() -> None:
    events = [_backdated_post(hour=48)]
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].posted
    assert fold_rounds(events, as_of=CUT) == {}  # the recorded axis never sees it


def test_a_tick_posted_in_campminder_after_the_day_does_not_count() -> None:
    events = [_backdated_post(hour=48, on=D + timedelta(days=1))]
    assert fold_rounds(events, as_of=CUT, posted_by=D) == {}


def test_a_tick_with_no_campminder_post_day_keeps_the_recorded_cut() -> None:
    assert fold_rounds([_backdated_post(hour=48, on=None)], as_of=CUT, posted_by=D) == {}


def test_a_back_dated_tick_later_undone_by_a_person_does_not_count() -> None:
    """The ruling: an undo of a back-dated tick applies whenever it was recorded, up to now. The tick
    was a mistake, and its undo is necessarily recorded after the cut too."""
    events = [_backdated_post(hour=48), ev("unpost", 1, hour=72)]
    assert fold_rounds(events, as_of=CUT, posted_by=D) == {}


def test_a_back_dated_tick_undone_then_ticked_again_back_dated_counts_once_as_the_standing_tick() -> None:
    events = [
        _backdated_post(hour=48),
        ev("unpost", 1, hour=50),
        ev("post", 1, hour=52, amount=Decimal(2500), effective_on=D),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.posted, state.locked_amount) == (True, Decimal(2500))


def test_a_tick_recorded_by_the_cut_and_undone_after_it_still_counts_on_both_axes() -> None:
    """The CampMinder axis only adds back-dated ticks to the recorded cut; what the recorded axis showed
    on D stays shown."""
    events = [ev("post", 1, hour=0, amount=Decimal(3000), effective_on=D), ev("unpost", 1, hour=72)]
    assert fold_rounds(events, as_of=CUT)["req-emma"][1].posted
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].posted


def test_an_accept_recorded_after_the_cut_has_no_campminder_day_and_keeps_the_recorded_cut() -> None:
    events = [_backdated_post(hour=48), ev("accept", 1, hour=50)]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.posted, state.accepted) == (True, False)


def test_decisions_and_asks_recorded_after_the_cut_stay_out_on_the_campminder_axis() -> None:
    events = [
        ev("ask", 2, hour=48, amount=Decimal(500), effective_on=D),
        ev("award", 3, hour=48, amount=Decimal(900), needs_approval=True),
    ]
    assert fold_rounds(events, as_of=CUT, posted_by=D) == {}


def test_a_back_dated_re_tick_on_a_posted_round_does_not_inherit_the_old_acceptance() -> None:
    """Fix round 1: posted and accepted by the cut, then unaccepted, undone and re-ticked back-dated after
    it. The new tick supersedes the old offer; the family accepted the old amount, not this one."""
    events = [
        ev("post", 1, hour=0, amount=Decimal(3000), effective_on=D),
        ev("accept", 1, hour=1),  # both recorded by the cut (hour 1 is the cut itself)
        ev("unaccept", 1, hour=48),
        ev("unpost", 1, hour=49),
        ev("post", 1, hour=50, amount=Decimal(2500), effective_on=D),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.posted, state.locked_amount, state.accepted, state.accepted_at) == (True, Decimal(2500), False, None)


def test_a_round_remembers_who_ticked_it_and_forgets_on_undo() -> None:
    """Slice 1's receipt label (§4.7): "locked Mar 9 by <the person>'s Posted tick"."""
    posted = fold_rounds([ev("post", 1, amount=Decimal(3000), lock_source="tick", actor="registrar@example.com")])
    assert posted["req-emma"][1].posted_by == "registrar@example.com"
    undone = fold_rounds(
        [
            ev("post", 1, hour=0, amount=Decimal(3000), lock_source="tick", actor="registrar@example.com"),
            ev("unpost", 1, hour=1, actor="registrar@example.com"),
        ]
    )
    assert undone["req-emma"][1].posted_by == ""


def test_a_round_3_amount_names_who_decided_it_finance_once_it_approves() -> None:
    """§4.7: staff-decided money names who decided it; above the registrar's limit that is finance (D79)."""
    keyed = fold_rounds([ev("award", 3, amount=Decimal(900), needs_approval=True, actor="registrar@example.com")])
    assert keyed["req-emma"][3].decided_by == "registrar@example.com"
    approved = fold_rounds(
        [
            ev("award", 3, hour=0, amount=Decimal(900), needs_approval=True, actor="registrar@example.com"),
            ev("approve", 3, hour=1, actor="finance@example.com"),
        ]
    )
    assert approved["req-emma"][3].decided_by == "finance@example.com"


# ---- the camp's match is part of Round 1 (One Happy Camper) ----


def _match(hour: int, amount: str, *, round_: int = 1, fund: str = "ohc") -> DecisionEvent:
    return ev("match", round_, hour=hour, amount=Decimal(amount), snapshot={"fund": fund, "source": "staff"})


def _post1(hour: int = 5, *, snapshot: dict[str, Any] | None = None, amount: str = "300") -> DecisionEvent:
    return ev("post", 1, hour=hour, amount=Decimal(amount), effective_on=D, lock_source="tick", snapshot=snapshot or {})


def test_a_recorded_match_sits_on_round_1() -> None:
    state = fold_rounds([_match(1, "500")])["req-emma"][1]
    assert state.match == Decimal(500)
    assert state.match_fund == "ohc"
    assert state.match_recorded_at == T0 + timedelta(hours=1)
    assert not state.posted  # recording a match does not post the round


def test_the_latest_match_wins_and_stamps_its_own_recorded_time() -> None:
    state = fold_rounds([_match(1, "500"), _match(3, "250", fund="other")])["req-emma"][1]
    assert (state.match, state.match_fund, state.match_recorded_at) == (Decimal(250), "other", T0 + timedelta(hours=3))


def test_a_round_with_no_match_event_has_no_match() -> None:
    state = fold_rounds([ev("ask", 1, amount=Decimal(100))])["req-emma"][1]
    assert (state.match, state.match_fund, state.match_recorded_at) == (None, "", None)
    assert (state.match_in_lock, state.late_match_posted, state.late_match_locked) == (Decimal(0), False, Decimal(0))
    assert (state.late_match_posted_on, state.late_match_lock_source) == (None, "")


def test_a_zero_match_event_removes_the_match() -> None:
    state = fold_rounds([_match(1, "500"), _match(2, "0")])["req-emma"][1]
    assert (state.match, state.match_fund, state.match_recorded_at) == (None, "", None)


def test_a_match_with_no_fund_in_its_snapshot_keeps_no_fund() -> None:
    bare = ev("match", 1, hour=1, amount=Decimal(500))
    assert fold_rounds([bare])["req-emma"][1].match_fund == ""


def test_a_match_event_on_any_other_round_is_ignored() -> None:
    """The match belongs to Round 1: the fold leaves rounds 2 and 3 exactly as they were."""
    rounds = fold_rounds([_match(1, "500", round_=2), _match(2, "700", round_=3)])["req-emma"]
    for n in (2, 3):
        assert rounds[n] == RoundState(round=n)


def test_a_match_post_or_unpost_on_another_round_is_ignored() -> None:
    events = [
        ev("post", 2, hour=1, amount=Decimal(300), effective_on=D),
        ev("match_post", 2, hour=2, amount=Decimal(500), effective_on=D, lock_source="tick"),
    ]
    state = fold_rounds(events)["req-emma"][2]
    assert (state.locked_amount, state.late_match_posted) == (Decimal(300), False)
    after = fold_rounds([*events, ev("match_unpost", 2, hour=3)])["req-emma"][2]
    assert after.locked_amount == Decimal(300)


def test_a_post_records_the_match_its_lock_held() -> None:
    state = fold_rounds([_match(1, "500"), _post1(snapshot={"match": "500"}, amount="800")])["req-emma"][1]
    assert state.match_in_lock == Decimal(500)
    assert state.locked_amount == Decimal(800)


def test_a_post_whose_snapshot_has_no_match_key_holds_no_match() -> None:
    state = fold_rounds([_post1(snapshot={"pool": "camp_pool"})])["req-emma"][1]
    assert state.match_in_lock == Decimal(0)
    assert fold_rounds([_post1(snapshot=None)])["req-emma"][1].match_in_lock == Decimal(0)


def test_a_match_recorded_after_round_1_posted_is_due() -> None:
    state = fold_rounds([_post1(5), _match(9, "500")])["req-emma"][1]
    assert state.posted
    assert state.match_recorded_at is not None
    assert state.locked_at is not None
    assert state.match_recorded_at > state.locked_at
    assert late_match_due(state) == Decimal(500)


def test_no_late_match_is_due_while_round_1_is_not_posted() -> None:
    assert late_match_due(fold_rounds([_match(1, "500")])["req-emma"][1]) == Decimal(0)


def test_no_late_match_is_due_when_the_lock_held_a_match() -> None:
    state = fold_rounds([_match(1, "500"), _post1(snapshot={"match": "500"}, amount="800")])["req-emma"][1]
    assert late_match_due(state) == Decimal(0)


def test_no_late_match_is_due_when_there_is_no_match_or_it_was_removed() -> None:
    assert late_match_due(fold_rounds([_post1()])["req-emma"][1]) == Decimal(0)
    removed = fold_rounds([_post1(5), _match(6, "500"), _match(7, "0")])["req-emma"][1]
    assert late_match_due(removed) == Decimal(0)


def _late(extra: list[DecisionEvent] | None = None) -> RoundState:
    events = [
        _post1(5),
        _match(6, "500"),
        ev("match_post", 1, hour=7, amount=Decimal(500), effective_on=date(2031, 3, 12), lock_source="ledger"),
        *(extra or []),
    ]
    return fold_rounds(events)["req-emma"][1]


def test_match_post_adds_the_late_match_to_round_1s_locked_amount() -> None:
    state = _late()
    assert state.locked_amount == Decimal(800)  # 300 + 500
    assert state.late_match_posted
    assert state.late_match_locked == Decimal(500)
    assert state.late_match_posted_on == date(2031, 3, 12)
    assert state.late_match_lock_source == "ledger"
    assert state.posted_on == D  # Round 1's own post day is untouched
    assert state.lock_source == "tick"
    assert late_match_due(state) == Decimal(0)  # a match_post stands


def test_match_unpost_takes_it_back_off() -> None:
    state = _late([ev("match_unpost", 1, hour=8, note="mis-tick")])
    assert state.locked_amount == Decimal(300)
    assert not state.late_match_posted
    assert state.late_match_locked == Decimal(0)
    assert (state.late_match_posted_on, state.late_match_lock_source) == (None, "")
    assert state.match == Decimal(500)  # the match itself still stands
    assert late_match_due(state) == Decimal(500)  # and is due again


def test_unposting_round_1_clears_the_match_in_lock_and_the_late_match() -> None:
    held = fold_rounds([_match(1, "500"), _post1(snapshot={"match": "500"}, amount="800")])["req-emma"][1]
    assert held.match_in_lock == Decimal(500)
    state = _late([ev("unpost", 1, hour=8)])
    assert (state.posted, state.locked_amount) == (False, None)
    assert (state.match_in_lock, state.late_match_posted, state.late_match_locked) == (Decimal(0), False, Decimal(0))
    assert (state.late_match_posted_on, state.late_match_lock_source) == (None, "")
    cleared = fold_rounds([_match(1, "500"), _post1(snapshot={"match": "500"}, amount="800"), ev("unpost", 1, hour=8)])[
        "req-emma"
    ][1]
    assert cleared.match_in_lock == Decimal(0)
    assert cleared.match == Decimal(500)


def _backdated_match_post(hour: int, on: date | None = D) -> DecisionEvent:
    return ev("match_post", 1, hour=hour, amount=Decimal(500), effective_on=on, lock_source="ledger")


def test_a_backdated_match_post_counts_on_the_campminder_axis() -> None:
    events = [_post1(0), _match(0, "500"), _backdated_match_post(48)]
    cm = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (cm.late_match_posted, cm.locked_amount) == (True, Decimal(800))
    recorded = fold_rounds(events, as_of=CUT)["req-emma"][1]
    assert (recorded.late_match_posted, recorded.locked_amount) == (False, Decimal(300))


def test_a_match_post_posted_in_campminder_after_the_day_does_not_count() -> None:
    events = [_post1(0), _backdated_match_post(48, on=D + timedelta(days=1))]
    assert not fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].late_match_posted


def test_a_match_post_with_no_campminder_day_keeps_the_recorded_cut() -> None:
    events = [_post1(0), _backdated_match_post(48, on=None)]
    assert not fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].late_match_posted


def test_a_backdated_match_post_later_unposted_does_not_count() -> None:
    events = [_post1(0), _backdated_match_post(48), ev("match_unpost", 1, hour=72)]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.late_match_posted, state.locked_amount) == (False, Decimal(300))


def test_a_backdated_match_post_unposted_before_a_second_one_counts_the_second() -> None:
    events = [
        _post1(0),
        _backdated_match_post(48),
        ev("match_unpost", 1, hour=50),
        ev("match_post", 1, hour=52, amount=Decimal(400), effective_on=D, lock_source="tick"),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.late_match_locked, state.locked_amount) == (Decimal(400), Decimal(700))


def test_an_unpost_of_round_1_after_a_backdated_match_post_drops_it() -> None:
    events = [_post1(0), _backdated_match_post(48), ev("unpost", 1, hour=72)]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.late_match_posted, state.locked_amount) == (False, Decimal(300))


def test_a_plain_unpost_does_not_undo_a_backdated_match_post_recorded_after_it() -> None:
    events = [_post1(0), ev("unpost", 1, hour=10), _post1(11), _backdated_match_post(48)]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert state.late_match_posted


def test_a_match_unpost_does_not_undo_a_backdated_round_post() -> None:
    events = [_backdated_post(hour=48), ev("match_unpost", 1, hour=72)]
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].posted


def test_a_backdated_match_post_does_not_reset_the_accepted_offer() -> None:
    events = [_post1(0), ev("accept", 1, hour=1), _backdated_match_post(48)]
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].accepted


# ---- review round 1: a late match stays consistent across re-ticks ----


def test_a_post_over_a_standing_late_match_resets_the_late_match_fields() -> None:
    """Reachable on the CampMinder axis: the first lock and its late match stand at the cut, their undos
    are recorded after it, and a back-dated post that already holds the match arrives after them."""
    events = [
        _post1(0),
        _match(0, "500"),
        ev("match_post", 1, hour=0, amount=Decimal(500), effective_on=D, lock_source="ledger"),
        ev("match_unpost", 1, hour=48),
        ev("unpost", 1, hour=49),
        ev("post", 1, hour=50, amount=Decimal(800), effective_on=D, snapshot={"match": "500"}),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.locked_amount, state.match_in_lock) == (Decimal(800), Decimal(500))
    assert (state.late_match_posted, state.late_match_locked) == (False, Decimal(0))
    assert (state.late_match_posted_on, state.late_match_lock_source) == (None, "")


def test_a_second_post_over_a_late_match_resets_it_on_the_recorded_axis() -> None:
    state = fold_rounds(
        [_post1(0), ev("match_post", 1, hour=1, amount=Decimal(500), effective_on=D, lock_source="tick"), _post1(2)]
    )["req-emma"][1]
    assert (state.late_match_posted, state.late_match_locked, state.locked_amount) == (False, Decimal(0), Decimal(300))
    assert (state.late_match_posted_on, state.late_match_lock_source) == (None, "")


def test_a_match_post_or_unpost_on_an_unposted_round_1_changes_nothing() -> None:
    bare = fold_rounds([_match(0, "500"), ev("match_unpost", 1, hour=1)])["req-emma"][1]
    assert bare.locked_amount is None
    assert bare.late_match_posted is False
    stray = fold_rounds([_match(0, "500"), _backdated_match_post(1)])["req-emma"][1]
    assert (stray.posted, stray.locked_amount, stray.late_match_posted) == (False, None, False)
    assert (stray.late_match_locked, stray.late_match_posted_on, stray.late_match_lock_source) == (Decimal(0), None, "")


def test_a_backdated_match_post_whose_post_does_not_count_by_the_cut_is_dropped() -> None:
    events = [
        _backdated_post(hour=48, on=D + timedelta(days=1)),
        _backdated_match_post(49),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.posted, state.locked_amount, state.late_match_posted) == (False, None, False)


def test_a_match_post_over_a_post_with_no_amount_locks_just_the_match() -> None:
    events = [ev("post", 1, hour=0, effective_on=D), _backdated_match_post(1)]
    state = fold_rounds(events)["req-emma"][1]
    assert (state.locked_amount, state.late_match_locked) == (Decimal(500), Decimal(500))
    gone = fold_rounds([*events, ev("match_unpost", 1, hour=2)])["req-emma"][1]
    assert gone.locked_amount == Decimal(0)


def test_a_match_post_with_no_amount_locks_nothing() -> None:
    state = fold_rounds([_post1(0), ev("match_post", 1, hour=1, effective_on=D, lock_source="tick")])["req-emma"][1]
    assert (state.locked_amount, state.late_match_locked, state.late_match_posted) == (Decimal(300), Decimal(0), True)


def test_a_backdated_match_post_is_dropped_by_the_later_of_its_two_undos() -> None:
    """A match_unpost and a round unpost both follow it: whichever is later, it does not count."""
    for first, second in (("match_unpost", "unpost"), ("unpost", "match_unpost")):
        events = [_post1(0), _backdated_match_post(48), ev(first, 1, hour=50), ev(second, 1, hour=51)]  # type: ignore[arg-type]
        state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
        assert state.late_match_posted is False, (first, second)


def test_a_backdated_match_post_after_both_undos_counts() -> None:
    events = [
        _post1(0),
        ev("match_unpost", 1, hour=40),
        ev("unpost", 1, hour=41),
        ev("post", 1, hour=42, amount=Decimal(300), effective_on=D),
        _backdated_match_post(48),
    ]
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].late_match_posted


def test_a_falsy_match_in_a_post_snapshot_is_no_match() -> None:
    for held in (None, "", 0):
        state = fold_rounds([_post1(snapshot={"match": held})])["req-emma"][1]
        assert state.match_in_lock == Decimal(0), held


def test_a_repeated_match_post_replaces_the_last_one_instead_of_stacking() -> None:
    events = [
        _post1(0),
        ev("match_post", 1, hour=1, amount=Decimal(500), effective_on=D, lock_source="tick"),
        ev("match_post", 1, hour=2, amount=Decimal(400), effective_on=D, lock_source="ledger"),
    ]
    state = fold_rounds(events)["req-emma"][1]
    assert (state.locked_amount, state.late_match_locked) == (Decimal(700), Decimal(400))
    assert state.late_match_lock_source == "ledger"
    undone = fold_rounds([*events, ev("match_unpost", 1, hour=3)])["req-emma"][1]
    assert undone.locked_amount == Decimal(300)


def test_only_round_1_holds_a_match_in_its_lock() -> None:
    posted = ev("post", 2, hour=1, amount=Decimal(400), effective_on=D, snapshot={"match": "500"})
    assert fold_rounds([posted])["req-emma"][2].match_in_lock == Decimal(0)


def test_a_converted_match_lock_holds_the_match_but_posts_nothing() -> None:
    """N10 (Task 6 fix round 1): the match lock a form's request takes over from a match-only request is held as Round
    1's match lock, but Round 1 is not posted: its regular part was never offered. Every reader of `posted` (the
    grant offsets' decided time, the appeal's refusal, past reads, Form intake's Round 1) then sees an open Round 1.
    The next Posted tick locks the whole of it."""
    converted = ev(
        "post",
        hour=1,
        amount=Decimal(400),
        snapshot={"match": "400", "match_fund": "riverbend_match", "regular_open": True},
    )
    state = fold_rounds([ev("match", amount=Decimal(400), snapshot={"fund": "riverbend_match"}), converted])[
        "req-emma"
    ][1]
    assert (state.posted, state.locked_amount, state.locked_at, state.match_in_lock) == (
        False,
        None,
        None,
        Decimal(400),
    )
    assert late_match_due(state) == Decimal(0)
    whole = ev("post", hour=2, amount=Decimal(1500), snapshot={"match": "400"})
    after = fold_rounds([ev("match", amount=Decimal(400)), converted, whole])["req-emma"][1]
    assert (after.posted, after.locked_amount, after.match_in_lock) == (True, Decimal(1500), Decimal(400))


# ---- mutation gate: the match fold's remaining branches ----


def test_a_match_whose_snapshot_names_no_fund_keeps_no_fund() -> None:
    state = fold_rounds([ev("match", 1, hour=1, amount=Decimal(500), snapshot={"source": "staff"})])["req-emma"][1]
    assert (state.match, state.match_fund) == (Decimal(500), "")


def test_a_match_unpost_on_a_post_with_no_amount_leaves_zero_not_a_residue() -> None:
    events = [ev("post", 1, hour=0, effective_on=D), ev("match_unpost", 1, hour=1)]
    assert fold_rounds(events)["req-emma"][1].locked_amount == Decimal(0)


def test_a_converted_match_lock_over_a_standing_late_match_resets_the_late_match() -> None:
    converted = ev(
        "post", 1, hour=9, amount=Decimal(400), effective_on=D, snapshot={"match": "400", "regular_open": True}
    )
    before = [_post1(5), _match(6, "500"), _backdated_match_post(7)]
    assert fold_rounds(before)["req-emma"][1].late_match_posted is True  # control: it stood before the converted lock
    after = fold_rounds([*before, converted])["req-emma"][1]
    assert (after.match_in_lock, after.late_match_posted, after.late_match_locked) == (Decimal(400), False, Decimal(0))
    assert (after.late_match_posted_on, after.late_match_lock_source) == (None, "")


def test_unposting_forgets_every_field_the_lock_set() -> None:
    events = [
        ev(
            "post",
            1,
            hour=0,
            amount=Decimal(800),
            effective_on=D,
            lock_source="tick",
            rules_version=3,
            snapshot={"pool": "camp_pool", "match": "500"},
            actor="registrar",
        ),
        ev("accept", 1, hour=1),
        ev("unpost", 1, hour=2),
    ]
    assert fold_rounds(events)["req-emma"][1] == RoundState(round=1)


def test_a_late_undo_before_a_back_dated_tick_does_not_hide_the_other_kind_of_undo_after_it() -> None:
    """The match_unpost came before the tick; the round's unpost came after it: the later of the two cancels it."""
    events = [
        _post1(0),
        ev("match_unpost", 1, hour=40),
        _backdated_match_post(48),
        ev("unpost", 1, hour=72),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert state.late_match_posted is False


def test_a_post_recorded_exactly_at_the_cut_is_not_a_back_dated_tick() -> None:
    """It is inside the recorded cut, so it re-ticks as recorded and the family's acceptance is not reset."""
    events = [_post1(0), ev("accept", 1, hour=0), ev("post", 1, hour=1, amount=Decimal(300), effective_on=D)]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert state.accepted is True


# --- an award lowered for the cost in CampMinder (owner answer to Q1, 2026-12-16) ----------------------------------


def _locked_r1(**fields: Any) -> DecisionEvent:
    return ev(
        "post",
        1,
        hour=0,
        amount=Decimal(5000),
        effective_on=date(2031, 3, 9),
        lock_source="tick",
        rules_version=2,
        snapshot={"pool": "camp_pool"},
        actor="users:registrar",
        **fields,
    )


def test_a_lower_event_lowers_the_lock_and_keeps_everything_else_the_post_recorded() -> None:
    """The decision time (locked_at) stays the post's: moving it would re-price which grants Round 1 counted."""
    state = fold_rounds(
        [_locked_r1(), ev("accept", 1, hour=1), ev("lower", 1, hour=48, amount=Decimal(4500), effective_on=D)]
    )["req-emma"][1]
    assert (state.posted, state.locked_amount, state.lowered) == (True, Decimal(4500), Decimal(500))
    assert (state.locked_at, state.posted_on, state.lock_source, state.rules_version) == (
        T0,
        date(2031, 3, 9),
        "tick",
        2,
    )
    assert (state.snapshot, state.posted_by, state.accepted) == ({"pool": "camp_pool"}, "users:registrar", True)


def test_two_lowerings_add_up() -> None:
    state = fold_rounds(
        [
            _locked_r1(),
            ev("lower", 1, hour=48, amount=Decimal(4500)),
            ev("lower", 1, hour=72, amount=Decimal(4400)),
        ]
    )["req-emma"][1]
    assert (state.locked_amount, state.lowered) == (Decimal(4400), Decimal(600))


def test_a_lower_event_on_a_round_not_posted_changes_nothing() -> None:
    state = fold_rounds([ev("ask", 2, hour=0, amount=Decimal(500)), ev("lower", 2, hour=1, amount=Decimal(100))])[
        "req-emma"
    ][2]
    assert (state.posted, state.locked_amount, state.lowered) == (False, None, Decimal(0))


def test_a_new_post_or_an_undo_clears_the_lowering() -> None:
    lowered = [_locked_r1(), ev("lower", 1, hour=48, amount=Decimal(4500))]
    reposted = fold_rounds([*lowered, ev("unpost", 1, hour=50), ev("post", 1, hour=52, amount=Decimal(4000))])
    assert (reposted["req-emma"][1].locked_amount, reposted["req-emma"][1].lowered) == (Decimal(4000), Decimal(0))
    undone = fold_rounds([*lowered, ev("unpost", 1, hour=50)])["req-emma"][1]
    assert (undone.posted, undone.lowered) == (False, Decimal(0))


def test_a_late_match_ticked_after_a_lowering_adds_on_top_of_the_lowered_lock() -> None:
    state = fold_rounds(
        [
            _locked_r1(),
            ev("lower", 1, hour=48, amount=Decimal(4500)),
            ev("match", 1, hour=49, amount=Decimal(300), snapshot={"fund": "match_fund"}),
            ev("match_post", 1, hour=50, amount=Decimal(300)),
        ]
    )["req-emma"][1]
    assert (state.locked_amount, state.lowered) == (Decimal(4800), Decimal(500))


def test_a_lowering_recorded_after_the_cut_counts_from_its_campminder_day() -> None:
    """The CampMinder axis: the lowering counts from the day CampMinder lowered the award, as a tick does."""
    events = [
        ev("post", 1, hour=0, amount=Decimal(3000), effective_on=D),
        ev("lower", 1, hour=48, amount=Decimal(2500), effective_on=D),
    ]
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].locked_amount == Decimal(2500)
    assert fold_rounds(events, as_of=CUT)["req-emma"][1].locked_amount == Decimal(3000)  # recorded axis: not yet
    later = [events[0], ev("lower", 1, hour=48, amount=Decimal(2500), effective_on=D + timedelta(days=1))]
    assert fold_rounds(later, as_of=CUT, posted_by=D)["req-emma"][1].locked_amount == Decimal(3000)


def test_a_back_dated_lowering_keeps_the_familys_acceptance() -> None:
    events = [
        ev("post", 1, hour=0, amount=Decimal(3000), effective_on=D),
        ev("accept", 1, hour=1),
        ev("lower", 1, hour=48, amount=Decimal(2500), effective_on=D),
    ]
    state = fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1]
    assert (state.locked_amount, state.accepted) == (Decimal(2500), True)


def test_a_back_dated_lowering_undone_later_does_not_count() -> None:
    events = [
        ev("post", 1, hour=0, amount=Decimal(3000), effective_on=D),
        ev("lower", 1, hour=48, amount=Decimal(2500), effective_on=D),
        ev("unpost", 1, hour=72),
    ]
    assert fold_rounds(events, as_of=CUT, posted_by=D)["req-emma"][1].locked_amount == Decimal(3000)


def test_a_re_tick_on_a_lowered_round_starts_from_its_own_amount() -> None:
    state = fold_rounds(
        [_locked_r1(), ev("lower", 1, hour=48, amount=Decimal(4500)), ev("post", 1, hour=50, amount=Decimal(4800))]
    )["req-emma"][1]
    assert (state.locked_amount, state.lowered) == (Decimal(4800), Decimal(0))


def test_a_lower_event_with_no_amount_or_on_a_lock_with_none_changes_nothing() -> None:
    no_amount = fold_rounds([_locked_r1(), ev("lower", 1, hour=48)])["req-emma"][1]
    assert (no_amount.locked_amount, no_amount.lowered) == (Decimal(5000), Decimal(0))
    no_lock = fold_rounds([ev("post", 1, hour=0), ev("lower", 1, hour=48, amount=Decimal(4500))])["req-emma"][1]
    assert (no_lock.posted, no_lock.locked_amount, no_lock.lowered) == (True, None, Decimal(0))


# --- a request's award type marked, and unmarked (CS-5) --------------------------------------------------------------


def _typed(hour: int = 0, **fields: Any) -> DecisionEvent:
    return ev("award", 1, hour=hour, amount=Decimal(0), decision_type="full_cost_program", **fields)


def test_an_award_with_a_type_marks_the_round_and_keeps_who_when_and_the_note() -> None:
    state = fold_rounds([_typed(actor="users:registrar", note="on the partner's list")])["req-emma"][1]
    assert state.discretionary_type == "full_cost_program"
    assert (state.discretionary_by, state.discretionary_at, state.discretionary_note) == (
        "users:registrar",
        T0,
        "on the partner's list",
    )


def test_an_unmark_clears_the_type_the_amount_and_the_receipt() -> None:
    state = fold_rounds([_typed(actor="users:registrar", note="x"), ev("unmark", 1, hour=1)])["req-emma"][1]
    assert (state.discretionary, state.discretionary_type) == (None, "")
    assert (state.discretionary_by, state.discretionary_at, state.discretionary_note) == ("", None, "")


def test_an_unmark_with_no_type_changes_nothing() -> None:
    before = fold_rounds([ev("ask", 1, hour=0, amount=Decimal(900))])["req-emma"][1]
    after = fold_rounds([ev("ask", 1, hour=0, amount=Decimal(900)), ev("unmark", 1, hour=1)])["req-emma"][1]
    assert after == before


def test_a_type_can_be_marked_again_after_an_unmark() -> None:
    state = fold_rounds([_typed(), ev("unmark", 1, hour=1), _typed(hour=2)])["req-emma"][1]
    assert state.discretionary_type == "full_cost_program"


def test_an_unmark_never_changes_a_posted_round() -> None:
    posted = [_typed(), _locked_r1()]
    state = fold_rounds([*posted, ev("unmark", 1, hour=2)])["req-emma"][1]
    assert (state.posted, state.locked_amount) == (True, Decimal(5000))
    assert state.discretionary_type == "full_cost_program"


def test_a_mark_never_changes_a_posted_round() -> None:
    # Spec: a posted round is never changed by a mark or an unmark. The route refuses a mark once Round 1 is posted, and
    # the fold holds the same line, so a mark that races the Posted tick cannot re-type the posted money.
    state = fold_rounds([_locked_r1(), _typed(hour=1, actor="users:registrar", note="late")])["req-emma"][1]
    assert (state.posted, state.locked_amount) == (True, Decimal(5000))
    assert (state.discretionary, state.discretionary_type, state.discretionary_by) == (None, "", "")


def test_a_mark_before_the_post_stands_on_the_posted_round() -> None:
    state = fold_rounds([_typed(), ev("post", 1, hour=1, amount=Decimal(5000))])["req-emma"][1]
    assert (state.posted, state.discretionary_type) == (True, "full_cost_program")


def _round_1(amount: str, snapshot: dict[str, Any] | None) -> RoundState:
    return fold_rounds([ev("post", 1, amount=Decimal(amount), snapshot=snapshot)])["req-emma"][1]


def test_a_round_1_nothing_priced_that_is_all_match_is_only_a_match() -> None:
    assert only_a_match(_round_1("500", {"result": None, "match": "500"}))
    assert only_a_match(_round_1("0.75", {"result": None, "match": "0.75"}))


def test_a_round_1_with_the_camps_own_part_in_it_is_not_only_a_match() -> None:
    assert not only_a_match(_round_1("500", {"result": {"r1": "0"}, "match": "500"}))  # priced, the match covers it all
    assert not only_a_match(_round_1("800", {"result": None, "match": "500"}))
    assert not only_a_match(_round_1("500", {"result": None}))


def test_a_zero_round_1_with_no_match_is_not_only_a_match() -> None:
    assert not only_a_match(_round_1("0", {"result": None}))
    assert not only_a_match(_round_1("0", None))


def test_a_post_of_the_camps_match_alone_offers_the_family_nothing() -> None:
    """Two posts the nightly match job writes are no offer: a match-only request's (nothing priced it, all of it is the
    match) and a converted Round 1's match lock (`regular_open`)."""
    assert offers_nothing(ev("post", amount=Decimal(500), snapshot={"result": None, "match": "500"}))
    assert offers_nothing(ev("post", amount=Decimal("0.75"), snapshot={"match": "0.75"}))
    assert offers_nothing(ev("post", amount=Decimal(500), snapshot={"match": "500", "regular_open": True}))


def test_a_converted_match_lock_offers_nothing_whatever_amount_it_carries() -> None:
    """The conversion copies the match-only round's lock and its recorded match apart, so they can differ (a lock lowered
    for the cost). The mark alone says it: Round 1 is still to be offered."""
    lowered = {"match": "500", "regular_open": True}
    assert offers_nothing(ev("post", amount=Decimal(300), snapshot=lowered))


def test_a_post_with_the_camps_own_part_or_a_price_is_an_offer() -> None:
    priced = {"result": {"r1": "0"}, "match": "500"}
    assert not offers_nothing(ev("post", amount=Decimal(500), snapshot=priced))  # the match covers a priced Round 1
    assert not offers_nothing(ev("post", amount=Decimal(800), snapshot={"result": None, "match": "500"}))
    assert not offers_nothing(ev("post", amount=Decimal(500), snapshot={"result": None}))
    assert not offers_nothing(ev("post", amount=Decimal(0), snapshot=None))


def test_only_a_round_1_post_can_be_the_match_alone() -> None:
    """A late match's own tick is an offer posted (spec A v2), and no later round holds the camp's match."""
    match = {"result": None, "match": "500", "regular_open": True}
    assert not offers_nothing(ev("match_post", amount=Decimal(500), snapshot=match))
    assert not offers_nothing(ev("post", 2, amount=Decimal(500), snapshot=match))
