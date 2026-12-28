"""The camp's match alone (owner 234, RULED 2026-12-27): a request that exists only because CampMinder posted the
camp's match is no application and asks nothing, on every report; its money stays in Awarded. Fictional only."""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal

import pytest

from api.services.financial_aid_reports_facts import report_requests
from bunking.financial_aid.reports.facts import is_application
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, log_seeded, seed_request
from tests.unit.api.services.reports_fakes import EARLY, posted, report_season
from tests.unit.api.services.test_financial_aid_reports_service import _service

pytestmark = pytest.mark.asyncio

YEAR = 2027
OLIVIA = "reqolivia000001"


def _season(*, match_alone: bool) -> FakeDecisionsStore:
    """Emma and Liam applied. With `match_alone`, CampMinder also posted the camp's 450 for Olivia, who never did:
    intake stores the match as her request's ask, since a request must hold one."""
    store = report_season()
    if not match_alone:
        return store
    seed_request(store, OLIVIA, household=1000003, person=1000031, ask=450.0)
    store.requests[OLIVIA] = replace(store.requests[OLIVIA], program_option_key="match:1000101")
    before = list(store.change_log)
    log_seeded(store, EARLY)
    store.change_log = [*before, *(r for r in store.change_log[len(before) :] if r.entity_id == OLIVIA)]
    store.events.append(posted("ev0000000000002", OLIVIA, 1, "450", 3))
    return store


async def test_the_match_stored_as_an_ask_is_no_ask_and_no_application() -> None:
    season = await _service(_season(match_alone=True))._decisions.season(YEAR)
    facts = {r.request_id: r for r in report_requests(season, received={}, corrections=[])}
    olivia = facts.pop(OLIVIA)
    assert (olivia.match_only, is_application(olivia), olivia.asked(), olivia.awarded()) == (
        True,
        False,
        None,
        Decimal(450),
    )
    assert {is_application(r) for r in facts.values()} == {True}


async def test_every_report_counts_the_money_and_no_application() -> None:
    base, service = _service(_season(match_alone=False)), _service(_season(match_alone=True))
    before, after = [await s.statistics(YEAR, table="camp", round_=1) for s in (base, service)]
    assert (after.total.apps, after.total.asks, after.total.asked) == (
        before.total.apps,
        before.total.asks,
        before.total.asked,
    )
    assert (before.total.awarded, after.total.awarded) == (1500.0, 1950.0)
    was, now = [await s.committee(YEAR) for s in (base, service)]
    assert [a.model_dump() for a in now.applications] == [a.model_dump() for a in was.applications]
    assert [a.model_dump() for a in now.appeals] == [a.model_dump() for a in was.appeals]
    apps = await service.statistics_request_ids(YEAR, part="total", table="camp", count="apps")
    awarded = await service.statistics_request_ids(YEAR, part="total", table="camp", count="awarded")
    assert (OLIVIA in apps.request_ids, OLIVIA in awarded.request_ids) == (False, True)
