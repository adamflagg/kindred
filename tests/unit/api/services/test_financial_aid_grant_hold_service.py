"""CS-30 through the decisions service: a grant the family had before its Round 1 offer, on no one, holds the offer
(owner rulings 2026-12-08 option A, D3-D6 2026-12-17). Fictional only; figures as in decisions_fakes: Session 2 costs
2,000, so a tier-2 family's Round 1 is 1,500."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace

import pytest

from api.schemas import financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import GridRowOut
from api.schemas.financial_aid_intake import IssueOut
from api.services.financial_aid_decisions_service import TODO_LOWER_AWARD, DecisionRefusedError
from api.services.financial_aid_grant_hold import GRANT_NOT_ATTACHED, GrantHoldFacts
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_intake_types import UNKNOWN_EQUITY
from api.services.financial_aid_scenario_pricing import capture_season, decode_snapshot, encode_snapshot, price_document
from bunking.financial_aid.decisions import DecisionEvent
from tests.unit.api.services.decisions_fakes import (
    ACTOR,
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    log_seeded,
    seed_line,
    seed_request,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.test_financial_aid_decisions_as_of_priced import SEEDED, _placed
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _posted, _service
from tests.unit.api.services.test_financial_aid_holds_service import _release
from tests.unit.bunking.financial_aid.fixtures import with_lever

LIAM = "reqliam00000001"
HOUSEHOLD, LINKED = 1000001, 1000002
FEB = datetime(2027, 2, 10, 17, 0, tzinfo=UTC)  # before Round 1 posted (T0, Mar 9)
APR = datetime(2027, 4, 1, 18, 0, tzinfo=UTC)  # after it


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


def _unattached(**over: object) -> RegisterRow:
    """An outside grant on the household, on no one: Grants lists it as needing a camper."""
    fields: dict[str, object] = {
        "person_cm_id": 0,
        "camper_basis": "none",
        "session_cm_id": 0,
        "program_family": "",
        "counts": False,
        "recorded_at": FEB,
    }
    fields.update(over)
    return replace(grant_row(EMMA, "500", on_request=False), **fields)  # type: ignore[arg-type]


def _codes(row: GridRowOut) -> set[str]:
    return {h.code for h in row.holds}


async def _rows(store: FakeDecisionsStore, register: list[RegisterRow], year: int = YEAR) -> dict[str, GridRowOut]:
    return {r.request_id: r for r in (await _service(store, register=register).grid(year)).rows}


@pytest.mark.asyncio
async def test_an_unattached_grant_on_file_before_the_offer_holds_round_1() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    row = (await _rows(store, [_unattached()]))[EMMA]
    assert GRANT_NOT_ATTACHED in _codes(row)
    assert row.rounds[0].status == "held"
    (hold,) = [h for h in row.holds if h.code == GRANT_NOT_ATTACHED]
    assert hold.message.startswith("An outside grant the family had before this Round 1 offer")


@pytest.mark.asyncio
async def test_the_same_grant_placed_on_the_camper_releases_the_offer() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    row = (await _rows(store, [grant_row(EMMA, "500")]))[EMMA]
    assert GRANT_NOT_ATTACHED not in _codes(row)
    assert row.rounds[0].status != "held"


@pytest.mark.asyncio
async def test_a_grant_on_a_linked_household_holds_the_family() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    store.links = [
        SimpleNamespace(household_cm_id=HOUSEHOLD, family_key="fam-a", excluded=False),
        SimpleNamespace(household_cm_id=LINKED, family_key="fam-a", excluded=False),
    ]
    row = (await _rows(store, [_unattached(household_cm_id=LINKED)]))[EMMA]
    assert GRANT_NOT_ATTACHED in _codes(row)


@pytest.mark.asyncio
async def test_an_excluded_link_does_not_join_the_family() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    store.links = [
        SimpleNamespace(household_cm_id=HOUSEHOLD, family_key="fam-a", excluded=False),
        SimpleNamespace(household_cm_id=LINKED, family_key="fam-a", excluded=True),
    ]
    row = (await _rows(store, [_unattached(household_cm_id=LINKED)]))[EMMA]
    assert GRANT_NOT_ATTACHED not in _codes(row)


@pytest.mark.asyncio
async def test_a_family_whose_round_1_is_zero_without_the_hold_is_not_held() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, income=900000.0)  # above the income ceiling: Round 1 is decided at $0
    rules = FakeRules(approved(with_lever(intake_rules(), "tiers.income_ceiling", "100000")))
    rows = {r.request_id: r for r in (await _service(store, rules, register=[_unattached()]).grid(YEAR)).rows}
    row = rows[EMMA]
    assert row.rounds[0].status != "held"
    assert GRANT_NOT_ATTACHED not in _codes(row)


@pytest.mark.asyncio
async def test_a_2026_season_reads_no_families_and_holds_nothing() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    rows = await _rows(store, [_unattached()], year=2026)
    assert all(GRANT_NOT_ATTACHED not in _codes(r) for r in rows.values())
    assert store.grant_hold_fact_reads == []


@pytest.mark.asyncio
async def test_a_2027_season_reads_the_hold_facts_once() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    await _rows(store, [])
    assert store.grant_hold_fact_reads == [YEAR]


@pytest.mark.asyncio
async def test_the_hold_cannot_be_released_and_says_how_it_clears() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    with pytest.raises(DecisionRefusedError, match=r"place the grant on a camper, an adult, or the family"):
        await _service(store, register=[_unattached()]).set_hold_release(EMMA, _release(GRANT_NOT_ATTACHED), ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_a_posted_round_1_is_never_held_or_changed() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    row = (await _rows(store, [_unattached()]))[EMMA]
    assert GRANT_NOT_ATTACHED not in _codes(row)
    assert row.total_posted == 1500.0


@pytest.mark.asyncio
async def test_a_grant_recorded_after_the_familys_first_post_does_not_hold_a_later_request() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, LIAM, person=1000021, session=1000102)
    _posted(store, EMMA, 1, "1500")  # the family's first Round 1 post, at T0
    rows = await _rows(store, [_unattached(recorded_at=APR)])
    assert GRANT_NOT_ATTACHED not in _codes(rows[LIAM])
    held = await _rows(store, [_unattached(recorded_at=FEB)])
    assert GRANT_NOT_ATTACHED in _codes(held[LIAM])


# --- a sibling whose Round 1 is only the camp's match -----------------------------------------------------------

DEC = datetime(2026, 12, 11, 18, 0, tzinfo=UTC)  # the ledger sync posted the sibling's match


def _match_only_sibling(store: FakeDecisionsStore) -> None:
    """Liam's request exists only for the camp's match CampMinder posted (`_match_only_round1`'s two rows)."""
    seed_request(store, LIAM, person=1000021, session=1000102)
    request = store.requests[LIAM]
    store.requests[LIAM] = replace(request, program_option_key=f"match:{request.session_cm_id}")
    amount = Decimal(400)
    for kind, lock_source, snapshot in (
        ("match", "", {"fund": "camp_match", "source": "campminder"}),
        (
            "post",
            "campminder_added",
            {"round": 1, "result": None, "inputs": None, "match": "400", "match_fund": "camp_match"},
        ),
    ):
        store.events.append(
            DecisionEvent(
                id=f"ev{len(store.events):013d}",
                request_id=LIAM,
                round=1,
                kind=kind,  # type: ignore[arg-type]
                created=DEC,
                amount=amount,
                effective_on=date(2026, 12, 10) if kind == "post" else None,
                lock_source=lock_source,
                snapshot=snapshot,
            )
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("recorded", [datetime(2026, 12, 1, 18, 0, tzinfo=UTC), FEB])
async def test_a_siblings_match_only_round_1_is_not_the_familys_first_offer(recorded: datetime) -> None:
    """Nobody offered the family anything yet, so a grant on file on either side of the match's post holds Emma. The
    match-only request itself is never held."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _match_only_sibling(store)
    rows = await _rows(store, [_unattached(recorded_at=recorded)])
    assert rows[LIAM].match_only is True
    assert (GRANT_NOT_ATTACHED in _codes(rows[EMMA]), rows[EMMA].rounds[0].status) == (True, "held")
    assert (GRANT_NOT_ATTACHED in _codes(rows[LIAM]), rows[LIAM].rounds[0].status) == (False, "posted")


@pytest.mark.asyncio
@pytest.mark.parametrize("recorded", [datetime(2026, 12, 1, 18, 0, tzinfo=UTC), FEB])
async def test_a_past_date_reads_a_siblings_match_only_round_1_the_same_way(recorded: datetime) -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _match_only_sibling(store)
    for request_id, request in store.requests.items():
        store.requests[request_id] = replace(request, equity=UNKNOWN_EQUITY)
    log_seeded(store, SEEDED)
    row = _unattached(recorded_at=recorded)
    _placed(store, row, recorded)
    rows = await _past_rows(store, [row], date(2027, 3, 1))
    assert (GRANT_NOT_ATTACHED in _codes(rows[EMMA]), rows[EMMA].rounds[0].status) == (True, "held")
    assert GRANT_NOT_ATTACHED not in _codes(rows[LIAM])


@pytest.mark.asyncio
async def test_a_reporting_group_holds_only_its_programs_requests() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)  # Session 2: summer
    seed_request(store, LIAM, person=1000021, session=1000106)  # a quest
    store.grant_hold_facts = GrantHoldFacts(fund_groups={"regional_fund": ("quest",)})
    rows = await _rows(store, [_unattached()])
    assert GRANT_NOT_ATTACHED not in _codes(rows[EMMA])
    assert GRANT_NOT_ATTACHED in _codes(rows[LIAM])


@pytest.mark.asyncio
async def test_an_unplaced_camp_match_line_holds_the_family() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, LIAM, person=1000021, session=1000102)
    seed_line(store, 7001, "250", person=0, posted=FEB, fund="camp_match")  # two requests: it places on neither
    service = _service(store)
    season = await service.season(YEAR)
    assert [ln.transaction_cm_id for ln in season.ledger.unplaced_lines_by_household[HOUSEHOLD]] == [7001]
    rows = {r.request_id: r for r in (await service.grid(YEAR)).rows}
    (hold,) = [h for h in rows[EMMA].holds if h.code == GRANT_NOT_ATTACHED]
    assert hold.message.startswith("A camp match line")
    assert GRANT_NOT_ATTACHED in _codes(rows[LIAM])


@pytest.mark.asyncio
async def test_a_match_line_placed_on_a_request_holds_nothing() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_line(store, 7001, "250", posted=FEB, fund="camp_match")  # posted to Emma: it places on her request
    row = (await _rows(store, []))[EMMA]
    assert GRANT_NOT_ATTACHED not in _codes(row)


# --- D5: a late grant ------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_late_grant_tied_by_rule_leaves_the_posted_offer_and_names_the_excess() -> None:
    """D5: the register ties a late line to the sole camper (test_financial_aid_grants_register); here it lands on
    the posted request. The posted Round 1 stands, no hold is raised, and the lower-the-award to-do names the excess."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    late = replace(grant_row(EMMA, "1000"), camper_basis="sole_camper", recorded_on="2027-04-01", recorded_at=APR)
    row = (await _rows(store, [late]))[EMMA]
    assert row.total_posted == 1500.0
    assert GRANT_NOT_ATTACHED not in _codes(row)
    (todo,) = [t for t in row.todos or [] if t.code == TODO_LOWER_AWARD]
    assert todo.amount == 500.0


# --- a past date and a scenario hold what the live season holds ---------------------------------------------------


def _past_store(*seeded: str) -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    if LIAM in seeded:
        seed_request(store, LIAM, person=1000021, session=1000102)
    for request_id, request in store.requests.items():
        store.requests[request_id] = replace(request, equity=UNKNOWN_EQUITY)  # as intake recorded them by then
    log_seeded(store, SEEDED)
    return store


async def _past_rows(store: FakeDecisionsStore, register: list[RegisterRow], day: date) -> dict[str, GridRowOut]:
    return {r.request_id: r for r in (await _service(store, register=register).grid(YEAR, as_of=day)).rows}


@pytest.mark.asyncio
async def test_a_past_date_holds_the_offer_a_grant_on_no_one_held_then() -> None:
    """past_season prices exactly as live prices: a grant on file by the date, on no one, holds the Round 1."""
    store = _past_store()
    row = _unattached()
    _placed(store, row, FEB)
    emma = (await _past_rows(store, [row], date(2027, 3, 1)))[EMMA]
    assert GRANT_NOT_ATTACHED in _codes(emma)
    assert emma.rounds[0].status == "held"


@pytest.mark.asyncio
async def test_a_past_date_before_the_grant_was_recorded_holds_nothing() -> None:
    store = _past_store()
    row = _unattached(recorded_at=datetime(2027, 3, 5, 18, 0, tzinfo=UTC))
    _placed(store, row, row.recorded_at)  # type: ignore[arg-type]
    emma = (await _past_rows(store, [row], date(2027, 3, 1)))[EMMA]
    assert GRANT_NOT_ATTACHED not in _codes(emma)
    assert emma.rounds[0].status != "held"


@pytest.mark.asyncio
async def test_a_past_date_holds_the_family_on_an_unplaced_camp_match_line() -> None:
    store = _past_store(LIAM)
    seed_line(store, 7001, "250", person=0, posted=FEB, fund="camp_match")  # two requests: it places on neither
    rows = await _past_rows(store, [], date(2027, 3, 1))
    (hold,) = [h for h in rows[EMMA].holds if h.code == GRANT_NOT_ATTACHED]
    assert hold.message.startswith("A camp match line")
    assert GRANT_NOT_ATTACHED in _codes(rows[LIAM])


async def _as_if_unposted(store: FakeDecisionsStore, register: list[RegisterRow]) -> dict[str, str]:
    async def rows(year: int) -> list[RegisterRow]:
        return register

    snapshot = decode_snapshot(
        json.loads(json.dumps(encode_snapshot(await capture_season(store, rows, FakeRules(approved()), YEAR))))
    )
    priced = await price_document(snapshot, intake_rules(), approved(), as_if_unposted=True)
    return {rid: p.view(1).status for rid, p in priced.season.priced.items()}  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_a_scenario_priced_as_if_nothing_is_posted_holds_what_the_live_season_holds() -> None:
    """Lead default, the owner may change it: as_if_unposted sets the posts aside for pricing, but the hold reads the
    real ones, so a grant recorded after the family's first post holds no one, and a posted request is never held."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, LIAM, person=1000021, session=1000102)
    _posted(store, EMMA, 1, "1500")  # the family's first Round 1 post, at T0
    assert await _as_if_unposted(store, [_unattached(recorded_at=APR)]) == {EMMA: "needs_offer", LIAM: "needs_offer"}
    assert await _as_if_unposted(store, [_unattached(recorded_at=FEB)]) == {EMMA: "needs_offer", LIAM: "held"}


def _causes(row: GridRowOut) -> list[str]:
    (hold,) = [h for h in row.holds if h.code == GRANT_NOT_ATTACHED]
    return list(hold.causes)


@pytest.mark.asyncio
async def test_the_hold_names_its_causes_so_the_banner_links_to_where_each_is_placed() -> None:
    """An outside line is placed on a camper from Grants; a camp match line in To place. The hold says which wait."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, LIAM, person=1000021, session=1000102)
    assert _causes((await _rows(store, [_unattached()]))[EMMA]) == ["outside"]
    seed_line(store, 7001, "250", person=0, posted=FEB, fund="camp_match")  # two requests: it places on neither
    assert _causes((await _rows(store, []))[EMMA]) == ["match"]
    assert _causes((await _rows(store, [_unattached()]))[EMMA]) == ["outside", "match"]


def test_every_other_issue_names_no_cause() -> None:
    assert IssueOut(code="manual_hold", severity="hold", message="Held").causes == []
