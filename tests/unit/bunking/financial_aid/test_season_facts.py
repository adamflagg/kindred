"""Season facts (#3236, #3048): the season's own deadline and session prices replace the document's, wholesale."""

from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal

from bunking.financial_aid.calculator import calculate
from bunking.financial_aid.rules.schema import AidRules, FamilyRate
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice, fees_used, with_season_facts
from tests.unit.bunking.financial_aid.fixtures import app, fictional_rules, req, with_lever

D = Decimal
MARKED = datetime(2027, 2, 1, tzinfo=UTC)


def _rules_with_deadline(deadline: str) -> AidRules:
    return with_lever(fictional_rules(), "milestones.application_deadline", deadline)


def _price(
    cm_id: int, price: str | None = None, standard: str | None = None, infant: str | None = None
) -> SessionPrice:
    return SessionPrice(
        cm_id=cm_id,
        price=None if price is None else D(price),
        family_rate_standard=None if standard is None else D(standard),
        family_rate_infant=None if infant is None else D(infant),
    )


def _facts(*prices: SessionPrice, deadline: date | None = None) -> SeasonFacts:
    return SeasonFacts(year=2027, application_deadline=deadline, prices={p.cm_id: p for p in prices})


def test_the_deadline_comes_from_the_facts() -> None:
    rules = _rules_with_deadline("2027-03-01")
    facts = SeasonFacts(year=rules.year, application_deadline=date(2027, 3, 15))
    result = with_season_facts(rules, facts)
    assert result.milestones.application_deadline == date(2027, 3, 15)


def test_a_blank_fact_blanks_the_document_deadline() -> None:
    rules = _rules_with_deadline("2027-03-01")
    facts = SeasonFacts(year=rules.year, application_deadline=None)
    result = with_season_facts(rules, facts)
    assert result.milestones.application_deadline is None


def test_nothing_else_moves() -> None:
    """Only the facts' own fields move: the deadline, and cost's tuition and family rates (#3048)."""
    rules = _rules_with_deadline("2027-03-01")
    facts = _facts(_price(1000101, "2100"), deadline=date(2027, 3, 15))
    result = with_season_facts(rules, facts)
    expected = rules.model_dump()
    expected["milestones"] = result.model_dump()["milestones"]
    expected["cost"]["tuition"] = result.model_dump()["cost"]["tuition"]
    expected["cost"]["family_rates"] = result.model_dump()["cost"]["family_rates"]
    assert result.model_dump() == expected  # the list of cancelled sessions is empty on both sides


def test_tuition_comes_from_the_sessions() -> None:
    result = with_season_facts(fictional_rules(), _facts(_price(1000101, "2100"), _price(1000102, "4250.50")))
    assert result.cost.tuition == {1000101: D("2100"), 1000102: D("4250.50")}


def test_a_price_dropped_from_the_record_does_not_survive_from_the_document() -> None:
    """Review Focus 4: the record replaces the document's tuition wholesale, never merges. The fixture prices
    1000103 at 6,000; a record with no price for it leaves it unpriced, as does a record that lists it blank."""
    rules = fictional_rules()
    assert rules.cost.tuition[1000103] == D("6000")
    result = with_season_facts(rules, _facts(_price(1000101, "2100"), _price(1000103)))
    assert 1000103 not in result.cost.tuition
    assert with_season_facts(rules, _facts()).cost.tuition == {}


def test_family_rates_come_from_the_sessions() -> None:
    """Both Family Camp rates, or neither (the endpoint refuses one alone). A session with a price and no rates gets
    no rate row, and the document's own rate for 1000201 does not survive."""
    rules = fictional_rules()
    assert [r.session_cm_id for r in rules.cost.family_rates] == [1000201]
    result = with_season_facts(rules, _facts(_price(1000202, standard="650", infant="325"), _price(1000101, "2100")))
    assert result.cost.family_rates == [FamilyRate(session_cm_id=1000202, standard=D("650"), infant=D("325"))]


def test_what_does_not_run_is_what_registration_marked_cancelled() -> None:
    """One mark (owner, 377): the sessions marked cancelled replace the document's own list, as the prices do. An
    approved version keeps what it says; only what pricing reads comes from the record."""
    rules = with_lever(fictional_rules(), "cost.not_running_session_cm_ids", [1000103])
    facts = replace(_facts(_price(1000101, "2100")), cancelled={1000102: MARKED, 1000101: MARKED})
    result = with_season_facts(rules, facts)
    assert result.cost.not_running_session_cm_ids == [1000101, 1000102]
    assert rules.cost.not_running_session_cm_ids == [1000103]
    assert with_season_facts(rules, _facts()).cost.not_running_session_cm_ids == []
    assert result.cost.override_reasons == rules.cost.override_reasons
    assert result.cost.infant_age_cutoff_months == rules.cost.infant_age_cutoff_months


def test_a_cancelled_session_moves_the_line_that_says_what_figures_were_priced_with() -> None:
    """A scenario priced before the mark is not shown as current after it; with nothing cancelled the line is the
    one stored figures already carry."""
    facts = _facts(_price(1000101, "2100"))
    assert fees_used(facts) == "fees 1000101:2100"
    assert fees_used(replace(facts, cancelled={1000102: MARKED})) == "fees 1000101:2100 cancelled 1000102"


def test_an_ag_session_without_a_price_takes_its_parents() -> None:
    """End to end through the calculator: the record prices the parent 1000101 and not its AG session 1000199, so the
    AG request's cost is the parent's record price, not the document's 2,000 for that parent."""
    rules = with_season_facts(fictional_rules(), _facts(_price(1000101, "2400"), _price(1000199)))
    result = calculate(
        app(), req(session_cm_id=1000199, ag_parent_cm_id=1000101, program_key="summer", ask="2400"), rules
    )
    assert result.cost == D("2400")


def test_a_session_with_only_one_rate_gets_no_rate_row() -> None:
    """Both or neither: the endpoint refuses one alone, and a half row read from storage never prices."""
    result = with_season_facts(
        fictional_rules(), _facts(_price(1000202, standard="650"), _price(1000203, infant="325"))
    )
    assert result.cost.family_rates == []


def test_the_fees_used_move_with_every_price_and_with_nothing_else() -> None:
    before = _facts(_price(1000001, "1000"), _price(1000002, standard="900", infant="100"), _price(1000003))
    same = _facts(
        _price(1000002, standard="900.00", infant="100.0"), _price(1000001, "1000.00"), deadline=date(2027, 3, 15)
    )
    assert fees_used(before) == "fees 1000001:1000 1000002:900/100"
    assert fees_used(before) == fees_used(same)  # order, trailing zeros, an unpriced session and the deadline: no move
    moved = [
        _facts(_price(1000001, "1001"), _price(1000002, standard="900", infant="100")),
        _facts(_price(1000001, "1000"), _price(1000002, standard="950", infant="100")),
        _facts(_price(1000001, "1000"), _price(1000002, standard="900", infant="150")),
        _facts(_price(1000001, "1000"), _price(1000002, standard="900", infant="100"), _price(1000003, "500")),
        _facts(_price(1000001, "1000")),
        _facts(),
    ]
    assert len({fees_used(before), *(fees_used(facts) for facts in moved)}) == 7
    assert fees_used(_facts()) == "fees"  # never "", which is "not recorded"
