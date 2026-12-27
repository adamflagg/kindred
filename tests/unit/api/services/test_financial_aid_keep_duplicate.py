"""Keep either request of a possible-duplicate pair, from either card (owner 2026-10-05)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal

import pytest

from api.services.financial_aid_casework_service import CaseworkValidationError, FinancialAidCaseworkService
from api.services.financial_aid_intake_service import FinancialAidIntakeService
from api.services.financial_aid_intake_types import RequestRecord
from bunking.financial_aid.decisions.rounds import DecisionEvent, EventKind
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row, seeded_store

ACTOR = "registrar@example.com"
OTHER_PARENT = 1000009


def application(store: FakeAidStore, record_id: str, household_cm_id: int) -> str:
    """Another household's application, cloned from an existing one (the twin refuses a dangling relation)."""
    template = next(iter(store.applications.values()))
    store.applications[record_id] = replace(template, id=record_id, household_cm_id=household_cm_id)
    return record_id


async def pair() -> tuple[FakeAidStore, FinancialAidCaseworkService, RequestRecord, RequestRecord]:
    """An active request and a duplicate_pending one for the same camper and session."""
    store = seeded_store()
    store.fa_rows.append(fa_row(1000015, 1000001, summer="Session 2 (All-Gender Cabin)", summer_ask=700.0))
    await FinancialAidIntakeService(store).build(YEAR)
    active = store.request_for(person=1000011, program="summer")
    extra = store.request_for(person=1000015, program="summer")
    own = application(store, "app0000pending01", OTHER_PARENT)
    pending = replace(
        extra,
        person_cm_id=1000011,
        household_cm_id=OTHER_PARENT,
        session_cm_id=active.session_cm_id,
        status="duplicate_pending",
        duplicate_of=active.id,
        application_id=own,  # the other parent's own application (spec 9.2)
    )
    store.requests[pending.id] = pending
    # Intake gives a share only to a live request: a duplicate_pending one has none.
    store.payer_shares = {k: v for k, v in store.payer_shares.items() if v.request_id != pending.id}
    store.operations.clear()
    store.change_log.clear()
    return store, FinancialAidCaseworkService(store), active, pending


def posted(store: FakeAidStore, request_id: str, round_: int = 1) -> None:
    store.decision_events.append(
        DecisionEvent(
            id=f"evt{len(store.decision_events):012d}",
            request_id=request_id,
            round=round_,
            kind="post",
            created=datetime(2027, 3, 9, tzinfo=UTC),
        )
    )


@pytest.mark.asyncio
async def test_keeping_the_pending_request_swaps_the_pair_in_one_operation() -> None:
    store, casework, active, pending = await pair()
    out = await casework.mark_duplicate(active.id, pending.id, "Keep the second parent's.", ACTOR)
    assert (out.id, out.status, out.duplicate_of) == (active.id, "duplicate", pending.id)
    kept = store.requests[pending.id]
    assert (kept.status, kept.duplicate_of) == ("active", "")
    assert (store.requests[active.id].status, store.requests[active.id].duplicate_of) == ("duplicate", pending.id)
    assert len(store.operations) == 1
    assert store.operations[0]["require_reason"] is True
    by_entity = {r["entity_id"]: r for r in store.change_log if r["entity"] == "aid_requests"}
    assert {r["action"] for r in by_entity.values()} == {"keep_duplicate"}
    assert by_entity[active.id]["after"] == {"status": "duplicate", "duplicate_of": pending.id}
    assert by_entity[pending.id]["after"] == {"status": "active", "duplicate_of": ""}
    assert {r["operation_id"] for r in store.change_log} == {store.change_log[0]["operation_id"]}
    assert {r["reason"] for r in store.change_log} == {"Keep the second parent's."}


@pytest.mark.asyncio
async def test_the_demotion_is_written_before_the_promotion() -> None:
    # PocketBase's partial unique index allows one active request per camper and session.
    store, casework, active, pending = await pair()
    await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    order = [w.record_id for w in store.operations[0]["writes"] if w.collection == "aid_requests"]
    assert order == [active.id, pending.id]


@pytest.mark.asyncio
async def test_the_kept_request_gets_its_default_share_when_it_has_none() -> None:
    store, casework, active, pending = await pair()
    assert not [s for s in store.payer_shares.values() if s.request_id == pending.id]
    out = await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    (share,) = [s for s in store.payer_shares.values() if s.request_id == pending.id]
    assert (share.household_cm_id, str(share.share_pct), share.source) == (OTHER_PARENT, "100", "intake_default")
    assert out.id == active.id
    assert any(r["entity"] == "aid_payer_shares" for r in store.change_log)


@pytest.mark.asyncio
async def test_a_kept_request_that_already_has_shares_gets_no_second_default() -> None:
    store, casework, active, pending = await pair()
    template = next(s for s in store.payer_shares.values() if s.request_id == active.id)
    store.payer_shares["keep00000000001"] = replace(
        template, id="keep00000000001", request_id=pending.id, household_cm_id=OTHER_PARENT
    )
    before = len(store.payer_shares)
    await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert len(store.payer_shares) == before


@pytest.mark.asyncio
async def test_an_active_request_with_a_posted_round_cannot_be_swapped_away() -> None:
    store, casework, active, pending = await pair()
    posted(store, active.id, 2)
    with pytest.raises(CaseworkValidationError, match="Round 2 is posted: keep this request, or undo Posted first"):
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert (store.operations, store.change_log) == ([], [])
    assert store.requests[active.id].status == "active"


@pytest.mark.asyncio
async def test_an_active_request_with_any_decision_on_record_cannot_be_swapped_away() -> None:
    # An unposted award or ask would be orphaned on the closed duplicate: no number moves but the swap.
    store, casework, active, pending = await pair()
    posted(store, active.id, 1)
    store.decision_events[0] = replace(store.decision_events[0], kind="award", amount=Decimal(100))
    with pytest.raises(CaseworkValidationError, match="Round 1 has a decision on record: keep this request"):
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_other_pending_requests_follow_the_kept_one() -> None:
    store, casework, active, pending = await pair()
    third = application(store, "app0000third0001", 1000033)
    sibling = replace(pending, id="sib000000000001", household_cm_id=1000033, application_id=third)
    store.requests[sibling.id] = sibling
    await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert (store.requests[sibling.id].status, store.requests[sibling.id].duplicate_of) == (
        "duplicate_pending",
        pending.id,
    )
    assert len(store.operations) == 1


@pytest.mark.asyncio
async def test_a_bare_post_then_undo_with_no_ask_or_award_does_not_block_the_swap() -> None:
    store, casework, active, pending = await pair()
    posted(store, active.id)
    store.decision_events.append(
        replace(
            store.decision_events[0], id="evt999999999999", kind="unpost", created=datetime(2027, 3, 10, tzinfo=UTC)
        )
    )
    out = await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert out.status == "duplicate"


@pytest.mark.asyncio
async def test_an_asked_then_posted_then_undone_round_still_refuses_for_its_ask() -> None:
    # Unpost clears only the posted and lock fields: the ask stays on the round.
    store, casework, active, pending = await pair()
    day = datetime(2027, 3, 9, tzinfo=UTC)
    kinds: tuple[EventKind, ...] = ("ask", "post", "unpost")
    for i, kind in enumerate(kinds):
        event = DecisionEvent(id=f"evt{i:012d}", request_id=active.id, round=1, kind=kind, created=day)
        store.decision_events.append(replace(event, amount=Decimal(500) if kind == "ask" else None))
    with pytest.raises(CaseworkValidationError, match="Round 1 has a decision on record"):
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_a_pending_survivor_of_some_other_request_is_refused() -> None:
    store, casework, active, pending = await pair()
    store.requests[pending.id] = replace(pending, duplicate_of="someoneelse0001")
    with pytest.raises(CaseworkValidationError, match="the request kept must be active"):
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["duplicate", "withdrawn", "unmatched_session"])
async def test_a_decided_or_closed_survivor_is_refused(status: str) -> None:
    store, casework, active, pending = await pair()
    store.requests[pending.id] = replace(pending, status=status)
    with pytest.raises(CaseworkValidationError):
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_other_camper_other_season_or_other_session_is_refused() -> None:
    store, casework, active, pending = await pair()
    for other in (
        replace(pending, person_cm_id=1000021),
        replace(pending, year=YEAR - 1),
        replace(pending, session_cm_id=1000105),
    ):
        store.requests[pending.id] = other
        with pytest.raises(CaseworkValidationError):
            await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_a_swap_needs_a_reason() -> None:
    store, casework, active, pending = await pair()
    with pytest.raises(CaseworkValidationError, match="reason"):
        await casework.mark_duplicate(active.id, pending.id, "  ", ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_marking_the_pending_one_a_duplicate_still_works_and_writes_no_share() -> None:
    store, casework, active, pending = await pair()
    out = await casework.mark_duplicate(pending.id, active.id, "r", ACTOR)
    assert (out.status, out.duplicate_of) == ("duplicate", active.id)
    assert [r["action"] for r in store.change_log] == ["mark_duplicate"]


def test_the_router_builds_its_casework_service_on_a_store_that_reads_decisions() -> None:
    # The swap reads a request's Posted ticks; a store without that read fails only at request time.
    from api.routers import financial_aid

    assert callable(getattr(financial_aid._casework()._store, "fetch_request_events", None))


def _match_event(
    store: FakeAidStore, request_id: str, kind: EventKind, amount: str, snapshot: dict[str, object]
) -> None:
    store.decision_events.append(
        DecisionEvent(
            id=f"evt{len(store.decision_events):012d}",
            request_id=request_id,
            round=1,
            kind=kind,
            created=datetime(2027, 3, 9, 0, len(store.decision_events), tzinfo=UTC),
            amount=Decimal(amount),
            snapshot=snapshot,
        )
    )


@pytest.mark.asyncio
async def test_an_active_request_with_a_recorded_match_cannot_be_swapped_away() -> None:
    store, casework, active, pending = await pair()
    _match_event(store, active.id, "match", "300", {"fund": "camp_match", "source": "staff"})
    with pytest.raises(CaseworkValidationError, match=r"Round 1 has a match on record: .*remove the match first"):
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert (store.operations, store.change_log) == ([], [])


@pytest.mark.asyncio
async def test_a_match_campminder_already_posted_is_refused_without_telling_staff_to_remove_it() -> None:
    """A converted lock carries the match and holds its CampMinder posting: staff can't remove it here."""
    store, casework, active, pending = await pair()
    _match_event(store, active.id, "match", "300", {"fund": "camp_match", "source": "campminder"})
    _match_event(store, active.id, "post", "300", {"regular_open": True, "match": "300", "match_fund": "camp_match"})
    with pytest.raises(CaseworkValidationError, match="already posted in CampMinder") as refused:
        await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert "remove" not in str(refused.value)
    assert store.operations == []


@pytest.mark.asyncio
async def test_a_removed_match_does_not_block_the_swap() -> None:
    store, casework, active, pending = await pair()
    _match_event(store, active.id, "match", "300", {"fund": "camp_match", "source": "staff"})
    _match_event(store, active.id, "match", "0", {"fund": "camp_match", "source": "staff"})
    out = await casework.mark_duplicate(active.id, pending.id, "r", ACTOR)
    assert out.status == "duplicate"
