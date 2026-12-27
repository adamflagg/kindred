"""kindred#3526: a session's price in a season with no stored prices, from CampMinder's fee lines."""

from __future__ import annotations

from decimal import Decimal

from api.services.financial_aid_past_fees import Fee, FeeLine, camper_fees, weekend_fees

HOUSE = 9000001
CLEMENTINE, BARNABY = 1000001, 1000002
S2, S3, WEEKEND, OTHER_WEEKEND = 700002, 700003, 800004, 800006


def line(description: str, amount: float, *, person: int = 0, session: int = 0, quantity: float = 1) -> FeeLine:
    return FeeLine(HOUSE, person, session, description, Decimal(str(amount)), quantity)


# --- a camper's session ------------------------------------------------------------------------


def test_a_campers_price_is_the_session_fee_and_never_the_extras_beside_it() -> None:
    lines = [
        line("Camper Canteen", 75, person=CLEMENTINE, session=S2),
        line("Session 2", 6195, person=CLEMENTINE, session=S2),
        line("Occupancy Tax (S2)", 96.55, person=CLEMENTINE, session=S2),
        line("Session 2", 6195, person=BARNABY, session=S2),
    ]
    assert camper_fees(lines, CLEMENTINE, [S2]) == {S2: Fee(Decimal(6195))}


def test_a_session_with_only_canteen_or_tax_billed_has_no_price() -> None:
    lines = [
        line("Camper Canteen", 75, person=CLEMENTINE, session=S2),
        line("Occupancy Tax (S2)", 96.55, person=CLEMENTINE, session=S2),
    ]
    assert camper_fees(lines, CLEMENTINE, [S2]) == {}


def test_a_fee_that_names_no_session_prices_the_one_session_left_without_one() -> None:
    lines = [
        line("Session 2", 6195, person=CLEMENTINE, session=S2),
        line("Teen Program", 6995, person=CLEMENTINE),
        line("Teen Bus", 250, person=CLEMENTINE),
    ]
    assert camper_fees(lines, CLEMENTINE, [S2, S3]) == {S2: Fee(Decimal(6195)), S3: Fee(Decimal(6995))}


def test_two_like_sized_fees_with_no_session_are_not_guessed_between() -> None:
    lines = [line("Year 1", 3825, person=CLEMENTINE), line("Year 2", 3625, person=CLEMENTINE)]
    assert camper_fees(lines, CLEMENTINE, [S2]) == {}


def test_a_small_fee_that_names_no_session_is_never_its_price() -> None:
    """A ride or a card fee can be the only thing billed to somebody who came free."""
    for description, amount in (("Airport Transportation Fee", 40), ("A bus", 250), ("Lessons", 300)):
        assert camper_fees([line(description, amount, person=CLEMENTINE)], CLEMENTINE, [S2]) == {}


def test_a_weekends_child_fee_is_never_a_campers_session() -> None:
    """A Family Camp child line can name no session, and is a session's size."""
    child = line("Family Camp 4 - Child", 645, person=CLEMENTINE)
    assert camper_fees([child], CLEMENTINE, [S2]) == {}
    # Nor does it stand beside the camper's own fee as a second one.
    lines = [child, line("Teen Weekend", 1200, person=CLEMENTINE)]
    assert camper_fees(lines, CLEMENTINE, [S2]) == {S2: Fee(Decimal(1200))}


def test_two_sessions_without_a_fee_are_not_priced_by_one_fee() -> None:
    assert camper_fees([line("Teen Program", 6995, person=CLEMENTINE)], CLEMENTINE, [S2, S3]) == {}


def test_a_siblings_fee_never_prices_a_camper() -> None:
    lines = [line("Session 2", 6195, person=BARNABY, session=S2), line("Teen Program", 6995, person=BARNABY)]
    assert camper_fees(lines, CLEMENTINE, [S2]) == {}


# --- a Family Camp weekend ---------------------------------------------------------------------

WEEKENDS = {WEEKEND: "Family Camp 4: Labor Day Weekend", OTHER_WEEKEND: "Family Camp 6"}


def test_a_weekends_price_is_every_adult_child_and_infant_billed_for_it() -> None:
    lines = [
        line("Family Camp 4 - Adult", 1290, quantity=2),
        line("Family Camp 4 - Child", 645, person=CLEMENTINE, session=WEEKEND),
        line("Family Camp 4 - Infant", 385, person=BARNABY),
        line("Family Camp 4 Canteen Payment", 40),
        line("Occupancy Tax (FC4)", 17.21, person=CLEMENTINE, session=WEEKEND),
    ]
    assert weekend_fees(lines, WEEKENDS, [WEEKEND], {}) == {WEEKEND: Fee(Decimal(2320), 4)}


def test_a_tax_named_by_the_head_is_neither_a_price_nor_a_person() -> None:
    """A tax can be billed the way the fees are: an adult's, a child's."""
    lines = [
        line("Family Camp 4 - Adult", 645),
        line("Family Camp 4 - Child", 645, person=CLEMENTINE, session=WEEKEND),
        line("Occupancy Tax (FC4-Adult)", 11.36),
        line("Occupancy Tax (FC4-Child)", 11.36, person=CLEMENTINE, session=WEEKEND),
    ]
    assert weekend_fees(lines, WEEKENDS, [WEEKEND], {}) == {WEEKEND: Fee(Decimal(1290), 2)}


def test_a_family_with_only_a_baby_is_priced_by_the_weekends_name() -> None:
    """An infant's line names no session, so the words before the dash find the weekend."""
    lines = [
        line("Family Camp 4 - Adult", 1080, quantity=2),
        line("Family Camp 4 - Infant", 335, person=BARNABY),
    ]
    assert weekend_fees(lines, WEEKENDS, [WEEKEND], {}) == {WEEKEND: Fee(Decimal(1415), 3)}


def test_two_weekends_in_one_season_keep_their_own_lines() -> None:
    lines = [
        line("Family Camp 4 - Adult", 1290, quantity=2),
        line("Family Camp 4 - Child", 645, person=CLEMENTINE, session=WEEKEND),
        line("Family Camp 6 - Adult", 570, quantity=1),
        line("Family Camp 6 - Child", 570, person=CLEMENTINE, session=OTHER_WEEKEND),
    ]
    assert weekend_fees(lines, WEEKENDS, [WEEKEND, OTHER_WEEKEND], {}) == {
        WEEKEND: Fee(Decimal(1935), 3),
        OTHER_WEEKEND: Fee(Decimal(1140), 2),
    }


def test_a_weekend_renamed_since_its_fees_were_named_is_found_by_its_child_line() -> None:
    lines = [
        line("Spring Family Retreat-Adult", 930, quantity=2),
        line("Spring Family Retreat (Child)", 465, person=CLEMENTINE, session=WEEKEND),
    ]
    assert weekend_fees(lines, {WEEKEND: "Ready, Set, Camp"}, [WEEKEND], {}) == {WEEKEND: Fee(Decimal(1395), 3)}


def test_the_one_weekend_left_takes_the_one_set_of_fees_left() -> None:
    lines = [
        line("Spring Family Retreat-Adult", 930, quantity=2),
        line("Spring Family Retreat - Infant", 200, person=BARNABY),
    ]
    assert weekend_fees(lines, {WEEKEND: "Ready, Set, Camp", OTHER_WEEKEND: "Family Camp 6"}, [WEEKEND], {}) == {
        WEEKEND: Fee(Decimal(1130), 3)
    }


def test_an_adult_registered_on_their_own_adds_to_their_weekend() -> None:
    adult_reg = 810004
    lines = [
        line("Family Camp 4", 690, person=CLEMENTINE, session=adult_reg),
        line("Occupancy Tax (FC4)", 12.42, person=CLEMENTINE, session=adult_reg),
    ]
    assert weekend_fees(lines, WEEKENDS, [WEEKEND], {adult_reg: WEEKEND}) == {WEEKEND: Fee(Decimal(690), 1)}


def test_a_weekend_nobody_billed_has_no_price() -> None:
    assert weekend_fees([line("Session 2", 6195, person=CLEMENTINE, session=S2)], WEEKENDS, [WEEKEND], {}) == {}
