"""Season facts (season-dates PR A, #3236): the season's own dates replace the document's, wholesale."""

from datetime import date

from bunking.financial_aid.rules.schema import AidRules
from bunking.financial_aid.rules.season_facts import SeasonFacts, with_season_facts
from tests.unit.bunking.financial_aid.fixtures import fictional_rules, with_lever


def _rules_with_deadline(deadline: str) -> AidRules:
    return with_lever(fictional_rules(), "milestones.application_deadline", deadline)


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
    rules = _rules_with_deadline("2027-03-01")
    facts = SeasonFacts(year=rules.year, application_deadline=date(2027, 3, 15))
    result = with_season_facts(rules, facts)
    expected = rules.model_dump()
    expected["milestones"] = result.model_dump()["milestones"]
    assert result.model_dump() == expected
