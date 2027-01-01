"""SeasonFactsRules: the pricing reads' rules, with the season's facts written over each version's document."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest

from api.services.financial_aid_rules_service import PRICING_SECTIONS
from api.services.season_facts_rules import SeasonFactsDevelopmentRules, SeasonFactsRules
from tests.unit.api.services.decisions_fakes import FakeRules, approved
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.season_facts_fakes import FakeFacts
from tests.unit.bunking.financial_aid.fixtures import with_lever

pytestmark = pytest.mark.asyncio

STORED = date(YEAR, 2, 1)
FACT = date(YEAR, 2, 15)
EARLY, LATE = datetime(YEAR, 3, 1, tzinfo=UTC), datetime(YEAR, 3, 2, tzinfo=UTC)


def _rules() -> FakeRules:
    return FakeRules(approved(with_lever(intake_rules(), "milestones.application_deadline", STORED.isoformat())))


async def test_latest_approved_reads_the_deadline_from_the_season_facts() -> None:
    inner = _rules()
    facts = FakeFacts({YEAR: FACT})
    found = await SeasonFactsRules(inner, facts).latest_approved(YEAR, PRICING_SECTIONS)
    assert found is not None
    assert inner.version is not None
    assert found.document.milestones.application_deadline == FACT
    assert (found.version, found.section_status) == (inner.version.version, inner.version.section_status)
    assert facts.calls == [YEAR]


async def test_a_blank_fact_blanks_the_stored_deadline() -> None:
    found = await SeasonFactsRules(_rules(), FakeFacts()).latest_approved(YEAR, PRICING_SECTIONS)
    assert found is not None
    assert found.document.milestones.application_deadline is None


async def test_no_approved_version_stays_none_and_reads_no_facts() -> None:
    facts = FakeFacts({YEAR: FACT})
    assert await SeasonFactsRules(FakeRules(None), facts).latest_approved(YEAR, PRICING_SECTIONS) is None
    assert facts.calls == []


async def test_approved_as_of_reads_the_deadline_from_the_season_facts() -> None:
    found = await SeasonFactsRules(_rules(), FakeFacts({YEAR: FACT})).approved_as_of(YEAR, PRICING_SECTIONS, EARLY)
    assert found is not None
    assert found.document.milestones.application_deadline == FACT


async def test_approved_as_of_each_reads_the_deadline_from_the_season_facts_once() -> None:
    inner = _rules()
    inner.as_of_version = approved(with_lever(intake_rules(), "milestones.application_deadline", "2027-01-05"))
    facts = FakeFacts({YEAR: FACT})
    found, unknown = await SeasonFactsRules(inner, facts).approved_as_of_each(YEAR, PRICING_SECTIONS, [EARLY, LATE])
    assert unknown == frozenset()
    assert {at: v.document.milestones.application_deadline for at, v in found.items() if v} == {EARLY: FACT, LATE: FACT}
    assert facts.calls == [YEAR]  # one read of the facts, however many instants


async def test_a_session_cancelled_later_still_ran_at_an_earlier_instant() -> None:
    """The mark has a date, as the rules' own list had through its versions; the prices and the deadline have none."""
    rules = SeasonFactsRules(_rules(), FakeFacts(cancelled={YEAR: {1000101: LATE}}))
    both, _ = await rules.approved_as_of_each(YEAR, PRICING_SECTIONS, [EARLY, LATE])
    one = [await rules.approved_as_of(YEAR, PRICING_SECTIONS, at) for at in (EARLY, LATE)]
    now = await rules.latest_approved(YEAR, PRICING_SECTIONS)
    found = [v.document.cost.not_running_session_cm_ids for v in (both[EARLY], both[LATE], *one, now) if v is not None]
    assert found == [[], [1000101], [], [1000101], [1000101]]


async def test_the_locks_pass_through_untouched() -> None:
    inner = _rules()
    wrapped = SeasonFactsRules(inner, FakeFacts({YEAR: FACT}))
    assert await wrapped.lock_writes(YEAR, 1, ["income"]) == await inner.lock_writes(YEAR, 1, ["income"])
    assert await wrapped.unlock_writes(YEAR, ["income"]) == await inner.unlock_writes(YEAR, ["income"])


async def test_developments_first_approved_budget_stays_raw() -> None:
    """The Budget row reads only the budget section: nothing the season facts fill."""
    inner = _rules()
    facts = FakeFacts({YEAR: FACT})
    wrapped = SeasonFactsDevelopmentRules(inner, facts)
    assert await wrapped.first_approved(YEAR, ["budget"]) is inner.first
    assert facts.calls == []
    found = await wrapped.latest_approved(YEAR, ["programs", "budget"])
    assert found is not None
    assert found.document.milestones.application_deadline == FACT
