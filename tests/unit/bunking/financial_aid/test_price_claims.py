"""price_claims: the sessions a season's approved programs ask a price for, one answer for the validator and the
Manage > Registration screen."""

from __future__ import annotations

from bunking.financial_aid.rules.schema import AidRules
from bunking.financial_aid.rules.validation import SessionRef, ValidationContext, price_claims, validate_rules
from tests.unit.bunking.financial_aid.fixtures import fictional_rules, with_lever


def _context(*sessions: SessionRef) -> ValidationContext:
    return ValidationContext(sessions=list(sessions))


def _unpriced(rules: AidRules) -> AidRules:
    return with_lever(with_lever(rules, "cost.tuition", {}), "cost.family_rates", [])


def test_a_program_with_no_budget_pool_claims_nothing() -> None:
    rules = fictional_rules()
    program = rules.programs["summer"].model_copy(update={"budget_pool": None})
    rules = rules.model_copy(update={"programs": {**rules.programs, "summer": program}})
    claims = price_claims(rules, _context(SessionRef(cm_id=1000101, session_type="main")))
    assert 1000101 not in claims


def test_a_session_under_a_family_adult_parent_claims_as_validation_resolves_it() -> None:
    # validation resolves a session with no parent lookup, so the claim does the same.
    rules = fictional_rules()
    context = _context(
        SessionRef(cm_id=1000201, session_type="family"),
        SessionRef(cm_id=1000990, session_type="family_adult", parent_id=1000201),
    )
    assert 1000990 not in price_claims(rules, context)


def test_per_person_programs_claim_per_person() -> None:
    claims = price_claims(fictional_rules(), _context())
    assert claims[1000201] == "per_person"
    assert claims[1000101] == "catalog"
    assert 1000501 not in claims  # typed


def test_the_claims_are_the_sessions_validation_warns_about_when_unpriced() -> None:
    rules = _unpriced(fictional_rules())
    context = _context(
        SessionRef(cm_id=1000101, session_type="main"),
        SessionRef(cm_id=1000990, session_type="main"),
        SessionRef(cm_id=1000991, session_type="main", retired_at="2026-11-30 00:00:00.000Z"),
        SessionRef(cm_id=1000992, session_type="ag", parent_id=1000101),
        SessionRef(cm_id=1000993, session_type="family_adult", parent_id=1000201),
    )
    warned: set[int] = set()
    for issue in validate_rules(rules, context).warnings:
        if issue.code in {"tuition_missing", "family_rate_missing", "price_missing"}:
            warned |= set(issue.session_cm_ids)
    assert set(price_claims(rules, context)) == warned
    assert warned  # the fixture really leaves sessions unpriced
