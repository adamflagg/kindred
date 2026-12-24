"""CS-18 / CSTATE-CSS-U8: undoing the last Posted tick of a round lifts the rules-section locks that round's first
tick took (ROUND_SECTIONS), in the same operation as the undo.

A tick locks the sections its round read, so the season's rules stop moving under a posted amount. When the tick was a
mistake and no request is left with that round posted, nothing has read those sections, so they go back to approved.
This runs the real decisions service against the real rules service (as the budget-total lock test does): the rules
writes the decisions service builds are applied to the real rules store, so what is asserted is the stored status.
Fictional only."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.constants.collections import AID_RULES
from api.schemas.financial_aid_decisions import UnpostIn
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_rules_service import ROUND_SECTIONS, FinancialAidRulesService
from bunking.financial_aid.change_log import AidOperationResult, AidWrite
from bunking.financial_aid.decisions import DecisionEvent
from bunking.financial_aid.rules.schema import SECTION_NAMES, SectionName
from tests.unit.api.services.decisions_fakes import ACTOR, EMMA, FakeDecisionsStore, seed_request, tick
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.rules_fakes import FakeStore

T0 = datetime(2027, 3, 9, 18, 0, tzinfo=UTC)
FINANCE = "finance@example.com"
LIAM = "reqliam00000001"


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


class _TwinStore(FakeDecisionsStore):
    """The decisions fake whose aid_rules writes land in the real rules store too, as one operation's batch does."""

    def __init__(self, rules_store: FakeStore) -> None:
        super().__init__()
        self.rules_store = rules_store
        self.committed: list[list[AidWrite]] = []  # every commit's whole batch, rules writes included

    async def commit(self, writes: Sequence[AidWrite], **kwargs: Any) -> AidOperationResult:
        self.committed.append(list(writes))
        rules = [w for w in writes if w.collection == AID_RULES]
        others = [w for w in writes if w.collection != AID_RULES]
        result = await super().commit(others, **kwargs)
        if rules:
            await self.rules_store.commit(rules, actor=kwargs["actor"])
        return result


class _World:
    def __init__(self) -> None:
        self.rules_store = FakeStore()
        self.rules = FinancialAidRulesService(self.rules_store, clock=lambda: T0)
        self.store = _TwinStore(self.rules_store)
        seed_request(self.store, EMMA)
        seed_request(self.store, LIAM, household=1000002, person=1000021)

        async def no_register(year: int) -> list[Any]:
            return []

        self.service = FinancialAidDecisionsService(self.store, self.rules, no_register, clock=lambda: T0)

    async def start(self) -> None:
        await self.rules.create_version(intake_rules(), actor=FINANCE)
        await self.rules.approve_sections(YEAR, 1, list(SECTION_NAMES), actor=FINANCE, note="Board")

    def ask_round_two(self, request_id: str) -> None:
        self.store.events.append(
            DecisionEvent(
                id=f"ev{len(self.store.events):013d}",
                request_id=request_id,
                round=2,
                kind="ask",
                created=T0,
                amount=Decimal(400),
                effective_on=date(2027, 3, 1),
            )
        )

    async def states(self, version: int = 1) -> dict[SectionName, str]:
        loaded = await self.rules.load(YEAR, version)
        return {name: loaded.section_status[name].state for name in SECTION_NAMES}

    async def undo(self, request_id: str, n: int) -> Any:
        return await self.service.undo_posted(YEAR, UnpostIn(request_id=request_id, round=n, reason="Wrong box"), ACTOR)


def _locked(states: dict[SectionName, str]) -> set[str]:
    return {name for name, state in states.items() if state == "locked"}


@pytest.mark.asyncio
async def test_undoing_the_only_round_one_post_lifts_every_round_one_lock_back_to_approved() -> None:
    world = await _started()
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500")), ACTOR)
    assert _locked(await world.states()) == set(ROUND_SECTIONS[1])
    await world.undo(EMMA, 1)
    states = await world.states()
    assert _locked(states) == set()
    assert all(states[name] == "approved" for name in ROUND_SECTIONS[1])  # approved again, not back to draft
    assert (await world.rules.load(YEAR)).section_status["income"].locked_at is None


@pytest.mark.asyncio
async def test_the_unlock_rides_in_the_same_commit_as_the_undo() -> None:
    world = await _started()
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500")), ACTOR)
    out = await world.undo(EMMA, 1)
    batch = world.store.committed[-1]
    assert [w.collection for w in batch].count(AID_RULES) == len(ROUND_SECTIONS[1])
    assert {w.log_action for w in batch if w.collection == AID_RULES} == {"unlock"}
    assert out.written == 1  # one decision row; the unlocks are not counted as decisions
    assert out.operation_id != ""
    unlocked = [row for op in world.rules_store.operations for row in op if row["action"] == "unlock"]
    assert {row["entity_id"] for row in unlocked} == {f"{YEAR}:1:{name}" for name in ROUND_SECTIONS[1]}


@pytest.mark.asyncio
async def test_another_request_still_posted_in_the_round_keeps_the_locks() -> None:
    world = await _started()
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500"), (LIAM, 1, "1500")), ACTOR)
    await world.undo(EMMA, 1)
    assert _locked(await world.states()) == set(ROUND_SECTIONS[1])
    assert all(w.collection != AID_RULES for w in world.store.committed[-1])
    await world.undo(LIAM, 1)  # the last one out lifts them
    assert _locked(await world.states()) == set()


@pytest.mark.asyncio
async def test_undoing_round_two_lifts_only_round_twos_section() -> None:
    world = await _started()
    world.ask_round_two(EMMA)
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500"), (EMMA, 2, "300")), ACTOR)
    assert _locked(await world.states()) == {*ROUND_SECTIONS[1], *ROUND_SECTIONS[2]}
    await world.undo(EMMA, 2)
    assert _locked(await world.states()) == set(ROUND_SECTIONS[1])  # Round 1 is still posted


@pytest.mark.asyncio
async def test_the_locks_lift_on_every_version_that_holds_them() -> None:
    world = await _started()
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500")), ACTOR)
    await world.rules.new_version(YEAR, 1, actor=FINANCE)  # v2 branches and carries every lock
    assert _locked(await world.states(2)) == set(ROUND_SECTIONS[1])
    await world.undo(EMMA, 1)
    assert _locked(await world.states(1)) == set()
    assert _locked(await world.states(2)) == set()


@pytest.mark.asyncio
async def test_a_section_the_draft_never_locked_stays_as_it_was() -> None:
    """Only locks come off: an approved or draft section on any version is not touched."""
    world = await _started()
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500")), ACTOR)
    await world.undo(EMMA, 1)
    states = await world.states()
    assert states["budget"] == "approved"  # D119: never locked by a tick, so never written by the undo
    assert states["quality_checks"] == "approved"


@pytest.mark.asyncio
async def test_undoing_a_round_that_was_never_posted_still_writes_nothing() -> None:
    world = await _started()
    out = await world.undo(EMMA, 1)
    assert (out.written, out.unchanged, out.operation_id) == (0, 1, "")
    assert world.store.committed == []


def _post_round_one(
    world: _World, request_id: str, amount: str, snapshot: dict[str, Any], *, lock_source: str = "campminder_added"
) -> None:
    world.store.events.append(
        DecisionEvent(
            id=f"ev{len(world.store.events):013d}",
            request_id=request_id,
            round=1,
            kind="post",
            created=T0,
            amount=Decimal(amount),
            effective_on=date(2027, 1, 5),
            lock_source=lock_source,
            snapshot=snapshot,
        )
    )


@pytest.mark.asyncio
async def test_a_round_one_that_is_only_the_camps_match_does_not_keep_the_locks() -> None:
    """The ledger sync posted Liam's Round 1 from CampMinder's match line: nothing priced it, so it took no lock, and
    it keeps none on."""
    world = await _started()
    _post_round_one(world, LIAM, "500", {"round": 1, "result": None, "match": "500", "match_fund": "camp_match"})
    assert _locked(await world.states()) == set()
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500")), ACTOR)
    assert _locked(await world.states()) == set(ROUND_SECTIONS[1])
    await world.undo(EMMA, 1)
    assert _locked(await world.states()) == set()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("snapshot", "lock_source"),
    [
        # priced by the rules, and the match covers all of it
        ({"round": 1, "result": {"r1": "0"}, "match": "500", "match_fund": "camp_match"}, "tick"),
        # the camp's own aid, recorded from CampMinder by Add a Request…
        ({"round": 1, "result": None, "campminder": "500"}, "campminder_added"),
    ],
)
async def test_the_camps_own_round_one_still_keeps_the_locks(snapshot: dict[str, Any], lock_source: str) -> None:
    world = await _started()
    _post_round_one(world, LIAM, "500", snapshot, lock_source=lock_source)
    await world.service.tick_posted(YEAR, tick((EMMA, 1, "1500")), ACTOR)
    await world.undo(EMMA, 1)
    assert _locked(await world.states()) == set(ROUND_SECTIONS[1])


async def _started() -> _World:
    world = _World()
    await world.start()
    return world
