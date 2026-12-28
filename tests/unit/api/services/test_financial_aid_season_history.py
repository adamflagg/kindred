"""Season › History (D49, §7.6): aid_change_log grouped by operation. Fictional only."""

from __future__ import annotations

import copy
from collections.abc import Collection, Mapping, Sequence
from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

import api.constants.collections as collections
from api.schemas.financial_aid_history import HistoryCountsInOut, HistoryEffectOut
from api.services.financial_aid_grant_placements import placement_json
from api.services.financial_aid_grants_register import RegisterRow, RequestShare
from api.services.financial_aid_intake_types import SessionRow
from api.services.financial_aid_rules_effect import RULES_EFFECT_ENTITY
from api.services.financial_aid_season_history import (
    ENTITY_KINDS,
    NOT_IN_HISTORY,
    Figures,
    HistoryFilter,
    HistoryNotFoundError,
    Operation,
    SeasonHistoryService,
    Subject,
    effect_out,
    entry_of,
    figures,
    for_reader,
    operation_out,
    operations,
    row_subject,
    subjects_from,
    summary_words,
    visible,
)
from bunking.financial_aid.decisions import DecisionEvent
from bunking.financial_aid.decisions.rounds import EventKind
from bunking.financial_aid.rules.lifecycle import initial_status, status_to_json
from bunking.financial_aid.rules.schema import SECTION_NAMES, AidRules
from tests.unit.api.services.decisions_fakes import grant_row
from tests.unit.api.services.financial_aid_fakes import SESSIONS, intake_rules
from tests.unit.bunking.financial_aid.fixtures import fictional_rules

REG, FIN = "registrar@example.com", "finance@example.com"


def _rec(
    rid: str,
    entity: str,
    entity_id: str,
    op: str,
    *,
    actor: str = REG,
    action: str = "update",
    reason: str = "",
    at: str = "2027-03-09 17:00:00.000Z",
) -> SimpleNamespace:
    return SimpleNamespace(
        id=rid,
        entity=entity,
        entity_id=entity_id,
        action=action,
        actor=actor,
        reason=reason,
        operation_id=op,
        created=at,
    )


def _ops(*records: SimpleNamespace) -> list[Operation]:
    return operations(e for r in records if (e := entry_of(r)) is not None)


OP_A, OP_B, OP_R, OP_I, OP_S = ("a" * 15, "b" * 15, "r" * 15, "i" * 15, "s" * 15)


def test_one_line_per_operation_newest_first_with_its_counts() -> None:
    ops = _ops(
        _rec("l1", "aid_decisions", "reqemma00000001:1", OP_A, action="post", at="2027-03-09 17:00:00.000Z"),
        _rec(
            "l2",
            "aid_decisions",
            "reqliam00000001:1",
            OP_A,
            action="post",
            reason="March offers",
            at="2027-03-09 17:00:01.000Z",
        ),
        _rec("l3", "aid_hold_events", "reqemma00000001:h", OP_B, action="release", at="2027-03-10 17:00:00.000Z"),
    )
    assert [(o.operation_id, o.kind, len(o.entries)) for o in ops] == [(OP_B, "holds", 1), (OP_A, "offers", 2)]
    out = operation_out(ops[1])
    assert (out.rows, out.reason, out.actor) == (2, "March offers", REG)
    assert [(c.entity, c.action, c.rows) for c in out.counts] == [("aid_decisions", "post", 2)]
    assert out.at.isoformat() == "2027-03-09T17:00:01+00:00"


def test_a_rules_operation_names_its_versions_and_sections() -> None:
    (op,) = _ops(
        _rec("l1", "aid_rules", "2027:3:budget", OP_R, actor=FIN, action="approve"),
        _rec("l2", "aid_rules", "2027:3:award_tables", OP_R, actor=FIN, action="approve"),
    )
    out = operation_out(op)
    assert (out.kind, out.rules_versions, out.rules_sections) == ("rules", [3], ["award_tables", "budget"])


def test_intake_is_its_own_kind_and_scenario_rows_never_show() -> None:
    ops = _ops(
        _rec("l1", "aid_requests", "reqemma00000001", OP_I, actor="system:intake", action="create"),
        _rec("l2", "aid_scenario_trail", "t1", OP_S, actor=FIN, action="create"),
        _rec("l3", "aid_rules", "2027:4", OP_R, actor=FIN, action="save"),
        _rec("l4", "aid_scenario_options", "o1", OP_R, actor=FIN, action="update"),
    )
    assert [(o.operation_id, o.kind, len(o.entries)) for o in ops] == [(OP_R, "rules", 1), (OP_I, "intake", 1)]


def test_every_aid_collection_has_a_kind_or_is_left_out_on_purpose() -> None:
    """A new aid_* collection fails here until History classifies it (Decision 8)."""
    aid = {v for k, v in vars(collections).items() if k.startswith("AID_") and isinstance(v, str)} - {"aid_change_log"}
    assert aid, "no AID_* constants found"
    assert aid <= set(ENTITY_KINDS) | NOT_IN_HISTORY
    assert not set(ENTITY_KINDS) & NOT_IN_HISTORY


def test_rules_operations_are_left_out_without_rules() -> None:
    ops = _ops(
        _rec("l1", "aid_rules", "2027:3", OP_R, actor=FIN, action="save"),
        _rec("l2", "aid_session_capacity", "cap1", OP_B, actor=FIN, action="set_capacity"),
        _rec("l3", "aid_decisions", "reqemma00000001:1", OP_A, action="post"),
    )
    assert [o.operation_id for o in ops if visible(o, HistoryFilter())] == [OP_A]
    assert {o.operation_id for o in ops if visible(o, HistoryFilter(rules=True))} == {OP_R, OP_B, OP_A}


def test_the_filters_by_kind_person_day_and_text() -> None:
    ops = _ops(
        _rec(
            "l1",
            "aid_decisions",
            "reqemma00000001:1",
            OP_A,
            action="post",
            reason="March offers",
            at="2027-03-09 17:00:00.000Z",
        ),
        _rec(
            "l2",
            "aid_hold_events",
            "reqliam00000001:h",
            OP_B,
            actor=FIN,
            action="release",
            at="2027-03-12 07:30:00.000Z",
        ),
        _rec(
            "l3",
            "aid_requests",
            "reqolivia000001",
            OP_I,
            actor="system:intake",
            action="create",
            at="2027-03-08 17:00:00.000Z",
        ),
    )

    def shown(**kw: object) -> list[str]:
        return [o.operation_id for o in ops if visible(o, HistoryFilter(**kw))]  # type: ignore[arg-type]

    assert shown() == [OP_B, OP_A]  # intake hidden unless asked
    assert shown(include_intake=True) == [OP_B, OP_A, OP_I]
    assert shown(kinds=frozenset({"holds"})) == [OP_B]
    assert shown(actor=REG) == [OP_A]
    assert shown(text="march") == [OP_A]  # reason, case-insensitive
    assert shown(text="REQLIAM") == [OP_B]  # an entity id
    # 07:30 UTC on Mar 12 is still Mar 11 in camp time (Pacific).
    assert shown(since=date(2027, 3, 11), until=date(2027, 3, 11)) == [OP_B]
    assert shown(until=date(2027, 3, 10)) == [OP_A]


def test_a_row_with_no_created_time_has_no_place_in_the_order() -> None:
    assert entry_of(_rec("l1", "aid_decisions", "x", OP_A, at="")) is None


class _Reads:
    """Season › History's reads over in-memory log rows. `subjects` is the season's (requests, applications,
    corrections, grants, household links) light rows; `versions` the stored rules versions by (year, version). Each
    read that History must batch counts its calls, and each year-scoped read records the season it was asked for
    (`years`), so a test can pin "one read, never one per row" and "the right season"."""

    def __init__(
        self,
        *records: SimpleNamespace,
        subjects: tuple[Sequence[Any], Sequence[Any], Sequence[Any], Sequence[Any], Sequence[Any]] = (
            (),
            (),
            (),
            (),
            (),
        ),
        versions: Mapping[tuple[int, int], SimpleNamespace] | None = None,
        decisions: Sequence[DecisionEvent] = (),
        sessions: Sequence[SessionRow] = (),
        pricing: AidRules | None = None,
    ) -> None:
        self.records = records
        self.subjects = subjects
        self.versions = dict(versions or {})
        self.decisions = list(decisions)
        self.sessions = list(sessions)
        self.pricing = pricing
        self.decision_calls: list[frozenset[str]] = []
        self.session_calls = 0
        self.pricing_calls: list[frozenset[datetime]] = []
        self.name_calls: list[tuple[frozenset[int], frozenset[int]]] = []
        self.recorded_calls: list[tuple[list[str], list[str]]] = []
        self.version_calls: list[tuple[int, int]] = []
        self.years: set[int] = set()  # the seasons the year-scoped reads were asked for

    async def fetch_season_log(self, year: int) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(**{k: v for k, v in vars(r).items() if k not in ("before", "after")}) for r in self.records
        ]

    async def fetch_operation(self, year: int, operation_id: str) -> list[SimpleNamespace]:
        return [r for r in self.records if r.operation_id == operation_id]

    async def fetch_subject_records(self, year: int) -> tuple[list[Any], list[Any], list[Any], list[Any], list[Any]]:
        self.years.add(year)
        requests, applications, corrections, grants, links = self.subjects
        return list(requests), list(applications), list(corrections), list(grants), list(links)

    async def fetch_recorded(
        self, year: int, operation_ids: Collection[str], entities: Collection[str]
    ) -> list[SimpleNamespace]:
        self.years.add(year)
        self.recorded_calls.append((sorted(operation_ids), sorted(entities)))
        return [r for r in self.records if r.operation_id in set(operation_ids) and r.entity in set(entities)]

    async def fetch_names(
        self, year: int, households: Collection[int], persons: Collection[int]
    ) -> tuple[dict[int, str], dict[int, str]]:
        self.years.add(year)
        self.name_calls.append((frozenset(households), frozenset(persons)))
        return (
            {h: n for h, n in HOUSEHOLD_NAMES.items() if h in households},
            {p: n for p, n in PERSON_NAMES.items() if p in persons},
        )

    async def fetch_rules_version(self, year: int, version: int) -> SimpleNamespace | None:
        self.version_calls.append((year, version))
        return self.versions.get((year, version))

    async def fetch_decision_events(self, year: int, request_ids: Collection[str]) -> list[DecisionEvent]:
        self.years.add(year)
        self.decision_calls.append(frozenset(request_ids))
        return [e for e in self.decisions if e.request_id in set(request_ids)]

    async def fetch_sessions(self, year: int) -> list[SessionRow]:
        self.years.add(year)
        self.session_calls += 1
        return list(self.sessions)

    async def fetch_pricing_rules_at(self, year: int, ats: Collection[datetime]) -> dict[datetime, AidRules | None]:
        self.years.add(year)
        self.pricing_calls.append(frozenset(ats))
        return dict.fromkeys(ats, self.pricing)


def _rules_save() -> SimpleNamespace:
    row = _rec("l9", "aid_rules", "2027:3", OP_R, actor=FIN, action="save")
    row.before = {"document": {"award_tables": {"camp": {"tiers": {"3": {"r1_pct": "74.5"}}}}}}
    row.after = '{"document": {"award_tables": {"camp": {"tiers": {"3": {"r1_pct": "72"}}}}}}'
    return row


def _post() -> SimpleNamespace:
    row = _rec("l1", "aid_decisions", "reqemma00000001:1", OP_A, action="post", at="2027-03-09 17:00:00.000Z")
    row.before, row.after = None, {"locked_amount": "1500"}
    return row


@pytest.mark.asyncio
async def test_a_page_counts_every_matching_operation_and_lists_the_people_the_reader_can_see() -> None:
    service = SeasonHistoryService(_Reads(_post(), _rules_save()))
    registrar = await service.page(2027, HistoryFilter(), page=1, per_page=1)
    assert (registrar.total, [o.operation_id for o in registrar.operations], registrar.actors) == (1, [OP_A], [REG])
    finance = await service.page(2027, HistoryFilter(rules=True), page=2, per_page=1)
    assert (finance.total, [o.operation_id for o in finance.operations]) == (2, [OP_A])  # page 2 of 2, newest first
    assert finance.actors == [FIN, REG]


@pytest.mark.asyncio
async def test_an_operation_expands_to_its_rows_and_their_field_diff() -> None:
    detail = await SeasonHistoryService(_Reads(_rules_save())).operation(2027, OP_R, rules=True)
    (row,) = detail.rows
    assert (detail.operation.kind, row.entity_id) == ("rules", "2027:3")
    (change,) = row.changes
    assert (change.path[-1], change.before, change.after) == ("r1_pct", "74.5", "72")


@pytest.mark.asyncio
async def test_a_registrar_cannot_open_a_rules_operation_and_an_unknown_one_is_not_found() -> None:
    service = SeasonHistoryService(_Reads(_rules_save(), _post()))
    with pytest.raises(HistoryNotFoundError):
        await service.operation(2027, OP_R, rules=False)
    with pytest.raises(HistoryNotFoundError):
        await service.operation(2027, "z" * 15, rules=True)
    assert (await service.operation(2027, OP_A, rules=False)).operation.kind == "offers"


def _tick_with_locks() -> list[SimpleNamespace]:
    """A round's first Posted tick: its decisions row and the rules sections it locks, in one operation."""
    return [
        _rec("l1", "aid_decisions", "reqemma00000001:1", OP_A, action="post", reason="March offers"),
        _rec("l2", "aid_rules", "2027:3:budget", OP_A, action="lock"),
        _rec("l3", "aid_rules", "2027:3:award_tables", OP_A, action="lock"),
    ]


def test_a_posted_tick_with_its_locks_is_offers_and_a_rules_only_operation_stays_rules() -> None:
    (mixed,) = _ops(*_tick_with_locks())
    assert mixed.kind == "offers"
    (rules_only,) = _ops(_rec("l1", "aid_rules", "2027:3", OP_R, actor=FIN, action="save"))
    assert rules_only.kind == "rules"


def test_a_reader_without_rules_sees_the_tick_minus_its_rules_rows() -> None:
    (mixed,) = _ops(*_tick_with_locks())
    seen = for_reader(mixed, rules=False)
    assert seen is not None
    assert [e.entity for e in seen.entries] == ["aid_decisions"]
    assert (seen.operation_id, seen.at, seen.actor, seen.kind, seen.reason) == (
        mixed.operation_id,
        mixed.at,
        mixed.actor,
        "offers",
        "March offers",
    )
    out = operation_out(seen)
    assert (out.rules_versions, out.rules_sections, out.rows) == ([], [], 1)
    assert [c.entity for c in out.counts] == ["aid_decisions"]


def test_for_reader_hides_a_rules_only_operation_and_leaves_a_rules_reader_whole() -> None:
    (rules_only,) = _ops(_rec("l1", "aid_rules", "2027:3", OP_R, actor=FIN, action="save"))
    assert for_reader(rules_only, rules=False) is None
    (mixed,) = _ops(*_tick_with_locks())
    assert for_reader(mixed, rules=True) is mixed


@pytest.mark.asyncio
async def test_the_page_and_detail_show_a_registrar_the_tick_without_the_locks() -> None:
    service = SeasonHistoryService(_Reads(*_tick_with_locks(), _rules_save()))
    page = await service.page(2027, HistoryFilter(), page=1, per_page=10)
    (op,) = page.operations
    assert (op.operation_id, op.kind, op.rows, op.rules_sections) == (OP_A, "offers", 1, [])
    detail = await service.operation(2027, OP_A, rules=False)
    assert [r.entity for r in detail.rows] == ["aid_decisions"]
    with pytest.raises(HistoryNotFoundError):
        await service.operation(2027, OP_R, rules=False)


@pytest.mark.asyncio
async def test_a_rules_reader_sees_the_tick_as_offers_with_every_row() -> None:
    service = SeasonHistoryService(_Reads(*_tick_with_locks()))
    (op,) = (await service.page(2027, HistoryFilter(rules=True), page=1, per_page=10)).operations
    assert (op.kind, op.rows, op.rules_sections) == ("offers", 3, ["award_tables", "budget"])
    detail = await service.operation(2027, OP_A, rules=True)
    assert sorted(r.entity for r in detail.rows) == ["aid_decisions", "aid_rules", "aid_rules"]


@pytest.mark.asyncio
async def test_a_search_for_a_stripped_rows_entity_id_finds_nothing_for_a_reader_without_rules() -> None:
    service = SeasonHistoryService(_Reads(*_tick_with_locks()))
    quiet = await service.page(2027, HistoryFilter(text="2027:3:budget"), page=1, per_page=10)
    assert quiet.total == 0
    loud = await service.page(2027, HistoryFilter(text="2027:3:budget", rules=True), page=1, per_page=10)
    assert loud.total == 1


# --- Back-end asks H1, H2, H4, H5 (fictional families only) -------------------------------------------------------

EMMA, SAMUEL, LIAM = "reqemma00000001", "reqsamuel000001", "reqliam00000001"
APP_JOHNSON, APP_GARCIA, COR_JOHNSON = "appjohnson00001", "appgarcia000001", "corjohnson00001"
JOHNSON, GARCIA = 1000001, 1000002
P_EMMA, P_SAMUEL, P_LIAM = 1000011, 1000012, 1000021
OP_T = "t" * 15
REQUEST_ROWS = (
    SimpleNamespace(id=EMMA, application=APP_JOHNSON, household_cm_id=JOHNSON, person_cm_id=P_EMMA),
    SimpleNamespace(id=SAMUEL, application=APP_JOHNSON, household_cm_id=JOHNSON, person_cm_id=P_SAMUEL),
    SimpleNamespace(id=LIAM, application=APP_GARCIA, household_cm_id=GARCIA, person_cm_id=P_LIAM),
)
APPLICATION_ROWS = (
    SimpleNamespace(id=APP_JOHNSON, household_cm_id=JOHNSON),
    SimpleNamespace(id=APP_GARCIA, household_cm_id=GARCIA),
)
CORRECTION_ROWS = (SimpleNamespace(id=COR_JOHNSON, application=APP_JOHNSON),)
GRANT_GARCIA, LINK_JOHNSON = "grantgarcia0001", "linkjohnson0001"
GRANT_ROWS = (SimpleNamespace(id=GRANT_GARCIA, household_cm_id=GARCIA),)
LINK_ROWS = (SimpleNamespace(id=LINK_JOHNSON, household_cm_id=JOHNSON),)
SEASON = (REQUEST_ROWS, APPLICATION_ROWS, CORRECTION_ROWS, GRANT_ROWS, LINK_ROWS)
HOUSEHOLD_NAMES = {JOHNSON: "The Johnson Family", GARCIA: "The Garcia Family"}
PERSON_NAMES = {P_EMMA: "Emma Johnson", P_SAMUEL: "Samuel Johnson", P_LIAM: "Liam Garcia"}
SUBJECTS = subjects_from(*SEASON)


def _row(
    rid: str,
    entity: str,
    entity_id: str,
    op: str,
    *,
    action: str = "update",
    actor: str = REG,
    reason: str = "",
    at: str = "2027-03-09 17:00:00.000Z",
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
) -> SimpleNamespace:
    row = _rec(rid, entity, entity_id, op, actor=actor, action=action, reason=reason, at=at)
    row.before, row.after = before, after
    return row


def _tick() -> list[SimpleNamespace]:
    """The March Posted tick in small: three requests of two families, one of them a real $0 (D74)."""
    return [
        _row("t1", "aid_decisions", f"{EMMA}:1", OP_T, action="post", reason="March offers", after={"amount": "1420"}),
        _row("t2", "aid_decisions", f"{SAMUEL}:1", OP_T, action="post", after={"amount": "980.50"}),
        _row("t3", "aid_decisions", f"{LIAM}:1", OP_T, action="post", after={"amount": "0"}),
    ]


def test_a_row_is_about_the_request_or_application_its_id_names() -> None:
    about = SUBJECTS.of
    assert about("aid_decisions", f"{EMMA}:1") == Subject(JOHNSON, P_EMMA, EMMA)
    assert about("aid_hold_events", f"{LIAM}:placeholder_income") == Subject(GARCIA, P_LIAM, LIAM)
    assert about("aid_cancellations", SAMUEL) == Subject(JOHNSON, P_SAMUEL, SAMUEL)
    assert about("aid_requests", EMMA) == Subject(JOHNSON, P_EMMA, EMMA)
    # A payer share's id names the request and the PAYING household; the row is about the camper's family.
    assert about("aid_payer_shares", f"{LIAM}:{JOHNSON}") == Subject(GARCIA, P_LIAM, LIAM)
    assert about("aid_application_corrections", f"{EMMA}:income") == Subject(JOHNSON, P_EMMA, EMMA)  # an override
    assert about("aid_application_corrections", COR_JOHNSON) == Subject(JOHNSON, 0, "")  # casework's correction
    assert about("aid_applications", APP_GARCIA) == Subject(GARCIA, 0, "")
    # Grants and household links are keyed by their own id; a commitment's placement by its grant's.
    assert about("aid_grants", GRANT_GARCIA) == Subject(GARCIA, 0, "")
    assert about("aid_household_links", LINK_JOHNSON) == Subject(JOHNSON, 0, "")
    assert about("aid_grant_placements", f"commitment:{GRANT_GARCIA}") == Subject(GARCIA, 0, "")
    assert about("aid_grant_placements", "ledger:9001") is None  # a ledger line's household is only in its own JSON
    assert about("aid_decisions", "reqnobody000001:1") is None  # not a request of this season
    assert about("aid_grantors", "regional_fund") is None


def test_a_rules_row_is_about_no_one_even_with_a_request_shaped_id() -> None:
    """Review Focus 1: a rules-class row never names a family, so stripping it (for_reader) leaves no name behind."""
    for entity in ("aid_rules", "aid_session_capacity"):
        assert SUBJECTS.of(entity, EMMA) is None
        assert SUBJECTS.of(entity, f"{EMMA}:1") is None
    entry = entry_of(_row("x1", "aid_session_capacity", EMMA, OP_R, actor=FIN))
    assert entry is not None
    assert row_subject(entry, SUBJECTS, None, {"household_cm_id": JOHNSON}) is None


def test_a_row_naming_no_request_is_about_the_household_it_recorded() -> None:
    entry = entry_of(_row("g1", "aid_grant_placements", "ledger:9001", OP_A, action="place"))
    assert entry is not None
    recorded = {"household_cm_id": GARCIA, "grant": "ledger:9001"}
    assert row_subject(entry, SUBJECTS, None, recorded) == Subject(GARCIA, 0, "")
    assert row_subject(entry, SUBJECTS, recorded, None) == Subject(GARCIA, 0, "")  # a delete records only `before`
    assert row_subject(entry, SUBJECTS, None, {"household_cm_id": True}) is None  # never a bool
    assert row_subject(entry, SUBJECTS, None, None) is None


def test_a_posted_tick_reads_its_requests_families_and_the_total_it_locked() -> None:
    rows = _tick()
    (op,) = _ops(*rows)
    f = figures(op, SUBJECTS, {r.id: r.after for r in rows})
    assert f == Figures(requests=3, families=2, locked=Decimal("2400.50"), round3_entered=None, asked=None)
    assert summary_words(f) == "3 requests · 2 families · $2,401 locked"


def test_each_amount_keeps_its_own_basis_and_none_is_added_to_another() -> None:
    """⚠ Number meaning (Note 6: D49, D20/D74, D80/D130): a lock, a Round 3 amount and an ask are three figures,
    never one. An `award` row counts as entered for Round 3 only when it is a staff Round 3 amount."""
    rows = [
        _row("a1", "aid_decisions", f"{EMMA}:3", OP_A, action="award", after={"amount": "780", "round": 3}),
        _row("a2", "aid_decisions", f"{EMMA}:2", OP_A, action="ask", after={"amount": "1200"}),
        _row("a3", "aid_decisions", f"{SAMUEL}:1", OP_A, action="post", after={"amount": "1500"}),
        # An `award` that is not a staff Round 3 amount (round 1, a discretionary decision type) adds no money.
        _row(
            "a4",
            "aid_decisions",
            f"{LIAM}:1",
            OP_A,
            action="award",
            after={"amount": "50", "round": 1, "decision_type": "x"},
        ),
    ]
    (op,) = _ops(*rows)
    f = figures(op, SUBJECTS, {r.id: r.after for r in rows})
    assert (f.locked, f.round3_entered, f.asked) == (Decimal(1500), Decimal(780), Decimal(1200))
    assert summary_words(f) == ("3 requests · 2 families · $1,500 locked · $780 entered for Round 3 · $1,200 asked")


def test_a_late_matchs_own_posted_tick_counts_as_locked() -> None:
    """A match recorded after Round 1 was posted is ticked Posted on its own (`match_post`) and added to the round's
    lock (rounds._apply_match_event), and the save's own total counts it: the History line says the same total."""
    rows = [
        _row("a1", "aid_decisions", f"{EMMA}:1", OP_A, action="post", after={"amount": "1500"}),
        _row("a2", "aid_decisions", f"{SAMUEL}:1", OP_A, action="match_post", after={"amount": "400"}),
        # A lowering records the round's NEW total and a recorded match is not posted yet: neither is added.
        _row("a3", "aid_decisions", f"{LIAM}:1", OP_A, action="lower", after={"amount": "900"}),
        _row("a4", "aid_decisions", f"{LIAM}:1", OP_A, action="match", after={"amount": "250"}),
    ]
    (op,) = _ops(*rows)
    f = figures(op, SUBJECTS, {r.id: r.after for r in rows})
    assert f.locked == Decimal(1900)
    assert summary_words(f) == "3 requests · 2 families · $1,900 locked"


DECISION_ROWS: tuple[tuple[str, str, int, dict[str, Any], str], ...] = (
    ("r3", "award", 3, {"amount": "780", "round": 3}, "award"),
    # A 2026 load writes the sheet's Round 1 and Round 2 amounts as `award` rows.
    ("r1", "award", 1, {"amount": "1200", "round": 1}, "award_round_1"),
    ("r2", "award", 2, {"amount": "300", "round": 2}, "award_round_2"),
    ("tp", "award", 1, {"amount": "0", "round": 1, "decision_type": "full_cost"}, "award_type"),
    # A type that carries an amount of its own is an amount entered for that round.
    ("ta", "award", 1, {"amount": "500", "round": 1, "decision_type": "full_cost"}, "award_round_1"),
    ("ms", "match", 1, {"amount": "400", "round": 1}, "match"),
    ("mr", "match", 1, {"amount": "0", "round": 1}, "match_removed"),
    ("po", "post", 1, {"amount": "0", "round": 1}, "post"),
)


@pytest.mark.parametrize(("rid", "logged", "n", "after", "shown"), DECISION_ROWS)
@pytest.mark.asyncio
async def test_a_decisions_line_and_its_opened_row_name_what_was_recorded_not_only_the_logs_code(
    rid: str, logged: str, n: int, after: dict[str, Any], shown: str
) -> None:
    """The log's one `award` code covers a Round 3 amount, a loaded Round 1 or 2 amount and an award type's mark:
    the list line and the opened row say which."""
    reads = _Reads(_row(rid, "aid_decisions", f"{EMMA}:{n}", OP_A, action=logged, after=after), subjects=SEASON)
    service = SeasonHistoryService(reads)
    (line,) = (await service.page(2027, HistoryFilter(), page=1, per_page=50)).operations
    assert [(c.entity, c.action, c.rows) for c in line.counts] == [("aid_decisions", shown, 1)]
    detail = await service.operation(2027, OP_A, rules=False)
    assert detail.operation.counts == line.counts
    assert [r.action for r in detail.rows] == [shown]


def test_a_zero_lock_is_a_real_zero_and_an_operation_without_money_says_none() -> None:
    zero = _row("z1", "aid_decisions", f"{LIAM}:1", OP_A, action="post", after={"amount": "0"})
    (op,) = _ops(zero)
    assert summary_words(figures(op, SUBJECTS, {"z1": zero.after})) == "1 request · 1 family · $0 locked"
    unpost = _row("u1", "aid_decisions", f"{LIAM}:1", OP_B, action="unpost", after={"note": "wrong family"})
    (op,) = _ops(unpost)
    f = figures(op, SUBJECTS, {"u1": unpost.after})
    assert (f.locked, summary_words(f)) == (None, "1 request · 1 family")
    (rules_op,) = _ops(_rec("r1", "aid_rules", "2027:3:budget", OP_R, actor=FIN, action="approve"))
    assert summary_words(figures(rules_op, SUBJECTS, {})) == ""


def test_a_recorded_amount_that_is_not_a_number_adds_no_money() -> None:
    rows = [
        _row("m1", "aid_decisions", f"{EMMA}:1", OP_A, action="post", after={"amount": "n/a"}),
        _row("m2", "aid_decisions", f"{SAMUEL}:1", OP_A, action="post", after={"amount": True}),
        _row("m3", "aid_decisions", f"{LIAM}:1", OP_A, action="post", after=None),
    ]
    (op,) = _ops(*rows)
    f = figures(op, SUBJECTS, {r.id: r.after for r in rows})
    assert (f.requests, f.families, f.locked) == (3, 2, None)


@pytest.mark.asyncio
async def test_the_list_and_the_opened_line_say_the_same_figures() -> None:
    reads = _Reads(*_tick(), _rules_save(), subjects=SEASON)
    page = await SeasonHistoryService(reads).page(2027, HistoryFilter(rules=True), page=1, per_page=50)
    line = next(o for o in page.operations if o.operation_id == OP_T)
    assert line.summary == "3 requests · 2 families · $2,401 locked"
    assert (line.figures.requests, line.figures.families, line.figures.locked) == (3, 2, 2400.5)
    assert next(o for o in page.operations if o.operation_id == OP_R).summary == ""
    # One recorded read for the whole page, and only for the lines that carry money rows.
    assert [ids for ids, _ in reads.recorded_calls] == [[OP_T]]
    detail = await SeasonHistoryService(reads).operation(2027, OP_T, rules=False)
    assert detail.operation.summary == line.summary
    assert detail.operation.figures == line.figures
    assert reads.years == {2027}  # every year-scoped read was for the season asked about


@pytest.mark.asyncio
async def test_a_registrar_reads_the_tick_with_its_locks_by_its_decisions_alone() -> None:
    """Regression guard: a rules row adds no family, request or money even unstripped, so what a registrar can't
    see never shows in the line's words or figures."""
    lock = _row("t4", "aid_rules", "2027:3:budget", OP_T, action="lock", after={"section_status": {}})
    service = SeasonHistoryService(_Reads(*_tick(), lock, subjects=SEASON))
    (registrar,) = (await service.page(2027, HistoryFilter(), page=1, per_page=50)).operations
    (finance,) = (await service.page(2027, HistoryFilter(rules=True), page=1, per_page=50)).operations
    assert registrar.summary == finance.summary == "3 requests · 2 families · $2,401 locked"
    assert (registrar.rows, finance.rows) == (3, 4)


@pytest.mark.asyncio
async def test_every_opened_row_names_its_family_and_camper_in_one_name_read() -> None:
    rows = [
        *_tick(),
        _row("t5", "aid_applications", APP_GARCIA, OP_T, after={"status": "complete"}),
        _row("t6", "aid_grant_placements", "ledger:9001", OP_T, action="place", after={"household_cm_id": GARCIA}),
        _row("t7", "aid_grantors", "regional_fund", OP_T, after={"note": "new address"}),
        _row("t8", "aid_grants", GRANT_GARCIA, OP_T, action="create", after={"household_cm_id": GARCIA}),
    ]
    reads = _Reads(*rows, subjects=SEASON)
    detail = await SeasonHistoryService(reads).operation(2027, OP_T, rules=False)
    named = {r.entity_id: (r.household_cm_id, r.household_name, r.camper_name) for r in detail.rows}
    assert named == {
        f"{EMMA}:1": (JOHNSON, "The Johnson Family", "Emma Johnson"),
        f"{SAMUEL}:1": (JOHNSON, "The Johnson Family", "Samuel Johnson"),
        f"{LIAM}:1": (GARCIA, "The Garcia Family", "Liam Garcia"),
        APP_GARCIA: (GARCIA, "The Garcia Family", None),
        "ledger:9001": (GARCIA, "The Garcia Family", None),  # from the row's own recorded household
        GRANT_GARCIA: (GARCIA, "The Garcia Family", None),  # from the grant's id
        "regional_fund": (None, None, None),
    }
    assert reads.name_calls == [(frozenset({JOHNSON, GARCIA}), frozenset({P_EMMA, P_SAMUEL, P_LIAM}))]
    assert reads.years == {2027}  # the name and subject reads were for the season asked about


def test_a_camper_placement_is_about_the_camper_request_and_session_it_recorded() -> None:
    entry = entry_of(_row("g2", "aid_grant_placements", "commitment:grantgarcia0001", OP_A, action="place"))
    assert entry is not None
    placement = {
        "household_cm_id": GARCIA,
        "person_cm_id": P_LIAM,
        "session_cm_id": 1234,
        "amount": "500",
        "requests": [{"request_id": LIAM, "amount": "500"}],
    }
    expected = Subject(GARCIA, P_LIAM, LIAM, 1234)
    assert row_subject(entry, SUBJECTS, None, {"placement": placement}) == expected
    assert row_subject(entry, SUBJECTS, {"placement": placement}, {"placement": None}) == expected  # a remove
    # A household-level placement (no camper) stays household-level.
    household_level = {**placement, "person_cm_id": 0, "requests": []}
    assert row_subject(entry, SUBJECTS, None, {"placement": household_level}) == Subject(GARCIA, 0, "")


@pytest.mark.asyncio
async def test_a_search_finds_a_family_or_a_camper_by_name() -> None:
    hold = _row("h1", "aid_hold_events", f"{LIAM}:income", OP_B, action="release", at="2027-03-10 17:00:00.000Z")
    reads = _Reads(*_tick(), hold, subjects=SEASON)
    service = SeasonHistoryService(reads)

    async def found(text: str) -> list[str]:
        page = await service.page(2027, HistoryFilter(text=text), page=1, per_page=50)
        return [o.operation_id for o in page.operations]

    # Each needle is in a name only, never in a reason, actor or entity id ("reqsamuel000001" holds no "johnson").
    assert await found("samuel johnson") == [OP_T]
    assert await found("GARCIA") == [OP_B, OP_T]  # Liam's hold, and his $0 lock in the tick
    assert await found("johnson family") == [OP_T]
    assert await found("olivia") == []
    assert len(reads.name_calls) == 4  # one batched read per search: never one per row or operation


@pytest.mark.asyncio
async def test_a_search_finds_a_grant_placement_by_the_camper_its_opened_line_names() -> None:
    """The opened line names a placement's camper from the placement it recorded, so `q` finds it by that name too;
    a ledger line's placement is found by the household it recorded. One recorded read per search, for the
    placement rows only."""
    placement = {
        "household_cm_id": GARCIA,
        "person_cm_id": P_LIAM,
        "session_cm_id": 1234,
        "amount": "500",
        "requests": [{"request_id": LIAM, "amount": "500"}],
    }
    camper = _row(
        "g1",
        "aid_grant_placements",
        f"commitment:{GRANT_GARCIA}",
        OP_A,
        action="place",
        after={"grant": f"commitment:{GRANT_GARCIA}", "household_cm_id": GARCIA, "placement": placement},
    )
    ledger = _row(
        "g2",
        "aid_grant_placements",
        "ledger:9001",
        OP_B,
        action="place",
        at="2027-03-10 17:00:00.000Z",
        after={"grant": "ledger:9001", "household_cm_id": JOHNSON, "placement": {**placement, "person_cm_id": 0}},
    )
    reads = _Reads(camper, ledger, subjects=SEASON)
    service = SeasonHistoryService(reads)

    async def found(text: str) -> list[str]:
        page = await service.page(2027, HistoryFilter(text=text), page=1, per_page=50)
        return [o.operation_id for o in page.operations]

    assert await found("liam") == [OP_A]  # the camper the opened line names
    assert await found("johnson family") == [OP_B]  # a ledger line's household, from its own recorded row
    detail = await service.operation(2027, OP_A, rules=False)
    assert detail.rows[0].camper_name == "Liam Garcia"  # the list and the opened line agree
    reads.recorded_calls.clear()
    await service.page(2027, HistoryFilter(text="liam"), page=1, per_page=50)
    assert reads.recorded_calls == [([OP_A, OP_B], ["aid_grant_placements"])]  # one read for the search


@pytest.mark.asyncio
async def test_no_search_reads_no_names() -> None:
    reads = _Reads(*_tick(), subjects=SEASON)
    service = SeasonHistoryService(reads)
    await service.page(2027, HistoryFilter(), page=1, per_page=50)
    await service.page(2027, HistoryFilter(kinds=frozenset({"offers"})), page=1, per_page=50)
    assert reads.name_calls == []


@pytest.mark.asyncio
async def test_a_name_search_never_surfaces_an_operation_the_reader_cannot_see() -> None:
    """Review Focus 1: a hidden intake run and a rules-only operation stay hidden whatever the name."""
    intake = _row("i1", "aid_requests", EMMA, OP_I, actor="system:intake", action="create")
    capacity = _row("c1", "aid_session_capacity", EMMA, OP_R, actor=FIN, action="set_capacity")  # no reason
    service = SeasonHistoryService(_Reads(intake, capacity, subjects=SEASON))
    needle = "johnson family"  # in a name only: never in a reason, actor, entity id or collection
    assert (await service.page(2027, HistoryFilter(text=needle), page=1, per_page=50)).total == 0
    shown = await service.page(2027, HistoryFilter(text=needle, include_intake=True), page=1, per_page=50)
    assert [o.operation_id for o in shown.operations] == [OP_I]  # the name channel is live for a visible op
    finance = await service.page(2027, HistoryFilter(text=needle, rules=True, include_intake=True), page=1, per_page=50)
    assert [o.operation_id for o in finance.operations] == [OP_I]  # a capacity row names no one, even for finance


@pytest.mark.asyncio
async def test_each_chip_counts_what_picking_it_alone_would_show() -> None:
    rows = [
        *_tick(),
        _row("h1", "aid_hold_events", f"{LIAM}:income", OP_B, action="release"),
        _rec("r1", "aid_rules", "2027:3", OP_R, actor=FIN, action="save"),
        _rec("i1", "aid_requests", EMMA, OP_I, actor="system:intake", action="create"),  # intake is no chip
    ]
    service = SeasonHistoryService(_Reads(*rows, subjects=SEASON))

    async def chips(f: HistoryFilter) -> list[tuple[str, int]]:
        return [(c.kind, c.operations) for c in (await service.page(2027, f, page=1, per_page=50)).kind_counts]

    everything = HistoryFilter(rules=True)
    assert await chips(everything) == [("rules", 1), ("offers", 1), ("money", 0), ("holds", 1), ("grants", 0)]
    # Picking a chip changes no chip's count; every other filter does.
    assert await chips(replace(everything, kinds=frozenset({"holds"}))) == await chips(everything)
    assert await chips(replace(everything, actor=FIN)) == [
        ("rules", 1),
        ("offers", 0),
        ("money", 0),
        ("holds", 0),
        ("grants", 0),
    ]
    assert await chips(replace(everything, include_intake=True)) == await chips(everything)
    assert await chips(replace(everything, text="emma")) == [
        ("rules", 0),
        ("offers", 1),
        ("money", 0),
        ("holds", 0),
        ("grants", 0),
    ]


@pytest.mark.asyncio
async def test_a_registrar_has_no_rules_chip_and_nothing_hidden_counts_anywhere() -> None:
    """Review Focus 1: no rules count, and neither a rules-only operation nor a stripped rules row counts anywhere."""
    rows = [
        *_tick(),
        _rec("t4", "aid_rules", "2027:3:budget", OP_T, action="lock"),
        _rec("r1", "aid_rules", "2027:3", OP_R, actor=FIN, action="save"),
    ]
    service = SeasonHistoryService(_Reads(*rows, subjects=SEASON))
    page = await service.page(2027, HistoryFilter(), page=1, per_page=50)
    assert [(c.kind, c.operations) for c in page.kind_counts] == [
        ("offers", 1),
        ("money", 0),
        ("holds", 0),
        ("grants", 0),
    ]
    searched = await service.page(2027, HistoryFilter(text="2027:3"), page=1, per_page=50)
    assert [c.operations for c in searched.kind_counts] == [0, 0, 0, 0]


def _doc(pct: str) -> dict[str, Any]:
    return {"award_tables": {"camp": {"tiers": {"3": {"r1_pct": pct}}}}}


def _created(rid: str, op: str, after: dict[str, Any], action: str = "save") -> SimpleNamespace:
    """A rules row that CREATED a version: no `before`, and the whole new version as `after`."""
    return _row(rid, "aid_rules", f"{after['year']}:{after['version']}", op, actor=FIN, action=action, after=after)


DRAFT = {"award_tables": {"state": "draft"}}
# The schema-drift test's defaulted key: `IncomeSection.basis` (default "gross"), a real field of today's AidRules.
SECTION, KEY = "income", "basis"


@pytest.mark.asyncio
async def test_a_created_version_lists_its_changes_against_the_version_it_came_from() -> None:
    v4 = _created(
        "v4",
        OP_R,
        {
            "year": 2027,
            "version": 4,
            "document": _doc("72"),
            "section_status": DRAFT,
            "parent_year": 2027,
            "parent_version": 3,
        },
    )
    v3 = SimpleNamespace(
        id="rules0000000003",
        year=2027,
        version=3,
        document=_doc("74.5"),
        section_status={"award_tables": {"state": "approved"}},
    )
    reads = _Reads(v4, versions={(2027, 3): v3})
    service = SeasonHistoryService(reads)
    with pytest.raises(HistoryNotFoundError):
        await service.operation(2027, OP_R, rules=False)  # a registrar can't open it, and nothing more is read
    assert reads.version_calls == []
    (row,) = (await service.operation(2027, OP_R, rules=True)).rows
    assert row.against_parent is not None
    assert (row.against_parent.year, row.against_parent.version) == (2027, 3)
    assert [(c.path, c.kind, c.before, c.after) for c in row.against_parent.changes] == [
        (["document", "award_tables", "camp", "tiers", "3", "r1_pct"], "changed", "74.5", "72"),
        (["section_status", "award_tables", "state"], "changed", "approved", "draft"),
    ]
    assert len(row.changes) > len(row.against_parent.changes)  # `changes` still lists the new version, all added
    assert reads.version_calls == [(2027, 3)]


@pytest.mark.asyncio
async def test_a_season_started_from_last_year_diffs_against_last_years_version() -> None:
    started = _created(
        "s1",
        OP_R,
        {
            "year": 2027,
            "version": 1,
            "document": _doc("72"),
            "section_status": DRAFT,
            "parent_year": 2026,
            "parent_version": 6,
        },
        action="start_from_last_year",
    )
    last = SimpleNamespace(
        id="rules2026000006",
        year=2026,
        version=6,
        document=_doc("72"),
        section_status={"award_tables": {"state": "locked"}},
    )
    reads = _Reads(started, versions={(2026, 6): last})
    (row,) = (await SeasonHistoryService(reads).operation(2027, OP_R, rules=True)).rows
    assert row.against_parent is not None
    assert (row.against_parent.year, row.against_parent.version) == (2026, 6)
    assert [(c.path, c.before, c.after) for c in row.against_parent.changes] == [
        (["section_status", "award_tables", "state"], "locked", "draft")
    ]


@pytest.mark.asyncio
async def test_a_first_version_a_save_in_place_and_a_lost_parent_have_no_parent_diff() -> None:
    first = _created(
        "v1",
        OP_A,
        {
            "year": 2027,
            "version": 1,
            "document": _doc("70"),
            "section_status": DRAFT,
            "parent_year": 0,
            "parent_version": 0,
        },
        action="create",
    )
    lost = _created(
        "v5",
        OP_B,
        {
            "year": 2027,
            "version": 5,
            "document": _doc("70"),
            "section_status": DRAFT,
            "parent_year": 2027,
            "parent_version": 2,
        },
    )
    reads = _Reads(first, lost, _rules_save())
    service = SeasonHistoryService(reads)
    for op in (OP_A, OP_B, OP_R):
        (row,) = (await service.operation(2027, op, rules=True)).rows
        assert row.against_parent is None
    assert reads.version_calls == [(2027, 2)]  # only a created version with a parent asks for one


@pytest.mark.asyncio
async def test_a_field_the_model_added_since_the_parent_was_stored_is_no_change() -> None:
    """The parent was stored under an older schema: it lacks a key the model has since added with a default. Diffed
    raw against the child's dump, that key would read "added" on every version made from it."""
    full = fictional_rules().model_dump(mode="json")
    stored = copy.deepcopy(full)
    del stored[SECTION][KEY]  # a defaulted key the parent predates (see below)
    status = status_to_json(initial_status())
    child = _created(
        "v4",
        OP_R,
        {
            "year": 2027,
            "version": 4,
            "document": full,
            "section_status": status,
            "parent_year": 2027,
            "parent_version": 3,
        },
    )
    parent = SimpleNamespace(id="rules0000000003", year=2027, version=3, document=stored, section_status=status)
    reads = _Reads(child, versions={(2027, 3): parent})
    (row,) = (await SeasonHistoryService(reads).operation(2027, OP_R, rules=True)).rows
    assert row.against_parent is not None
    assert row.against_parent.changes == []


# --- Back-end ask H3: a rules approval's recorded effect --------------------------------------------------------


def _approval(effect: dict[str, int] | None) -> list[SimpleNamespace]:
    rows = [
        _rec("p1", "aid_rules", "2027:4:income", OP_R, actor=FIN, action="approve", reason="Board, Jan 8"),
        _rec("p2", "aid_rules", "2027:4:budget", OP_R, actor=FIN, action="approve", reason="Board, Jan 8"),
    ]
    if effect is not None:
        rows.append(_row("p3", RULES_EFFECT_ENTITY, "2027:4", OP_R, actor=FIN, action="effect", after=effect))
    return rows


EFFECT = {"from_version": 3, "to_version": 4, "repriced": 41}


@pytest.mark.asyncio
@pytest.mark.parametrize("effect", [EFFECT, {**EFFECT, "flagged": 12}])
async def test_an_approval_line_says_what_it_re_priced_only(effect: dict[str, int]) -> None:
    """Owner 2026-10-05: no sent offer is flagged. An old row that still carries "flagged" reads the same: the key is
    ignored."""
    reads = _Reads(*_approval(effect))
    (line,) = (await SeasonHistoryService(reads).page(2027, HistoryFilter(rules=True), page=1, per_page=50)).operations
    assert line.summary == "v4 now prices the season · 41 unsent requests re-priced"
    assert line.effect == HistoryEffectOut(from_version=3, to_version=4, repriced=41)
    assert (line.rows, [(c.entity, c.action) for c in line.counts]) == (2, [("aid_rules", "approve")])
    detail = await SeasonHistoryService(reads).operation(2027, OP_R, rules=True)
    assert [r.entity for r in detail.rows] == ["aid_rules", "aid_rules"]  # the effect is not a record write
    assert detail.operation.effect == line.effect


@pytest.mark.asyncio
async def test_an_approval_that_moved_no_pricing_says_so_and_an_old_one_says_nothing() -> None:
    async def summary(effect: dict[str, int] | None) -> str:
        page = await SeasonHistoryService(_Reads(*_approval(effect))).page(
            2027, HistoryFilter(rules=True), page=1, per_page=50
        )
        return page.operations[0].summary

    assert await summary({"from_version": 3, "to_version": 3, "repriced": 0, "flagged": 0}) == (
        "v3 still prices the season: nothing re-priced"
    )
    assert await summary({"from_version": 0, "to_version": 0, "repriced": 0, "flagged": 0}) == (
        "no approved rules price the season yet: nothing re-priced"
    )
    assert await summary({"from_version": 0, "to_version": 1, "repriced": 0}) == (
        "v1 now prices the season: nothing re-priced"
    )
    assert await summary({"from_version": 0, "to_version": 1, "repriced": 1}) == (
        "v1 now prices the season · 1 unsent request re-priced"
    )
    assert await summary(None) == ""  # approved before the effect was recorded, or its measure failed


@pytest.mark.parametrize(
    "after",
    [
        None,
        {"from_version": 3, "to_version": 4},
        {"from_version": 3, "to_version": 4, "repriced": -1},
        {"from_version": 3, "to_version": 4, "repriced": True},
        {"from_version": 3, "to_version": "4", "repriced": 1},
    ],
)
def test_a_malformed_effect_row_reads_as_no_effect(after: dict[str, Any] | None) -> None:
    assert effect_out(after) is None


@pytest.mark.asyncio
async def test_a_registrar_never_sees_an_approvals_effect() -> None:
    """Review Focus 1: the effect row is a rules row: hidden with a rules-only approval, and stripped from any other
    operation a registrar may see."""
    service = SeasonHistoryService(_Reads(*_approval(EFFECT)))
    page = await service.page(2027, HistoryFilter(), page=1, per_page=50)
    assert (page.total, [c.kind for c in page.kind_counts]) == (0, ["offers", "money", "holds", "grants"])
    with pytest.raises(HistoryNotFoundError):
        await service.operation(2027, OP_R, rules=False)
    mixed = [*_tick(), _row("e1", RULES_EFFECT_ENTITY, "2027:4", OP_T, actor=FIN, action="effect", after=EFFECT)]
    (line,) = (
        await SeasonHistoryService(_Reads(*mixed, subjects=SEASON)).page(2027, HistoryFilter(), page=1, per_page=50)
    ).operations
    assert (line.effect, line.summary) == (None, "3 requests · 2 families · $2,401 locked")
    assert (line.rows, [c.entity for c in line.counts], line.figures.locked) == (3, ["aid_decisions"], 2400.5)
    assert ENTITY_KINDS[RULES_EFFECT_ENTITY] == "rules"
    # Nor can a registrar's search reach it, by the effect row's own text or by the family names beside it.
    mixed_reads = _Reads(*mixed, subjects=SEASON)
    for q, total in ((RULES_EFFECT_ENTITY, 0), ("2027:4", 0), ("johnson", 1)):
        found = await SeasonHistoryService(mixed_reads).page(2027, HistoryFilter(text=q), page=1, per_page=50)
        assert (q, found.total) == (q, total)
    opened = await SeasonHistoryService(mixed_reads).operation(2027, OP_T, rules=False)
    assert (opened.operation.effect, opened.operation.rows, [r.entity for r in opened.rows]) == (
        None,
        3,
        ["aid_decisions"] * 3,
    )


SESSION_ROWS = (
    SimpleNamespace(
        id=EMMA, application=APP_JOHNSON, household_cm_id=JOHNSON, person_cm_id=P_EMMA, session_cm_id=1000102
    ),
    SimpleNamespace(
        id=SAMUEL, application=APP_JOHNSON, household_cm_id=JOHNSON, person_cm_id=P_SAMUEL, session_cm_id=0
    ),
    SimpleNamespace(
        id=LIAM, application=APP_GARCIA, household_cm_id=GARCIA, person_cm_id=P_LIAM, session_cm_id=1000103
    ),
)
WITH_SESSIONS = (SESSION_ROWS, APPLICATION_ROWS, CORRECTION_ROWS, GRANT_ROWS, LINK_ROWS)


def test_a_request_subject_carries_its_session_and_an_unmatched_one_reads_zero() -> None:
    about = subjects_from(*WITH_SESSIONS).of
    assert about("aid_decisions", f"{EMMA}:1") == Subject(JOHNSON, P_EMMA, EMMA, 1000102)
    assert about("aid_decisions", f"{SAMUEL}:1") == Subject(JOHNSON, P_SAMUEL, SAMUEL, 0)
    assert about("aid_applications", APP_JOHNSON) == Subject(JOHNSON, 0, "", 0)


def test_a_season_read_without_session_ids_still_builds_subjects() -> None:
    """Regression guard: REQUEST_ROWS carry no session_cm_id (an older read); they read as unmatched."""
    assert subjects_from(*SEASON).of("aid_decisions", f"{EMMA}:1") == Subject(JOHNSON, P_EMMA, EMMA, 0)


@pytest.mark.asyncio
async def test_each_opened_row_names_its_request_and_session_and_a_family_row_names_neither() -> None:
    """§9.8: the compact table links the camper to #request-<id> and names the session."""
    family = _row("f1", "aid_applications", APP_JOHNSON, OP_T, after={"household_cm_id": JOHNSON})
    reads = _Reads(*_tick(), family, subjects=WITH_SESSIONS)
    detail = await SeasonHistoryService(reads).operation(2027, OP_T, rules=False)
    by_id = {r.entity_id: r for r in detail.rows}
    assert (by_id[f"{EMMA}:1"].request_id, by_id[f"{EMMA}:1"].session_cm_id) == (EMMA, 1000102)
    assert (by_id[f"{SAMUEL}:1"].request_id, by_id[f"{SAMUEL}:1"].session_cm_id) == (SAMUEL, None)
    assert (by_id[APP_JOHNSON].request_id, by_id[APP_JOHNSON].session_cm_id) == (None, None)


@pytest.mark.asyncio
async def test_a_rules_row_names_no_request_and_no_session() -> None:
    detail = await SeasonHistoryService(_Reads(_rules_save())).operation(2027, OP_R, rules=True)
    (row,) = detail.rows
    assert (row.request_id, row.session_cm_id) == (None, None)


@pytest.mark.asyncio
async def test_a_parent_stored_with_stages_diffs_cleanly_against_a_version_saved_after_the_cull() -> None:
    """Review Focus 1, §9.9: a version stored with `stages` (in its document and its status) still parses in History's
    diff, and a version saved after the cull, which carries neither, lists only what really changed."""
    status = {name: {"state": "approved"} for name in SECTION_NAMES}
    stored = fictional_rules().model_dump(mode="json") | {
        "stages": {"stages": [{"code": "r1_offered", "label": "Round 1 offered", "round": 1, "is_offer": True}]}
    }
    v3 = SimpleNamespace(
        id="rules0000000003",
        year=2027,
        version=3,
        document=stored,
        section_status=status | {"stages": {"state": "approved"}},
    )
    saved = fictional_rules().model_dump(mode="json")
    saved.pop("stages", None)  # what a save writes after the cull
    saved["awards"]["minimum"] = "150"
    v4 = _created(
        "v4",
        OP_R,
        {
            "year": 2027,
            "version": 4,
            "document": saved,
            "section_status": status | {"awards": {"state": "draft"}},
            "parent_year": 2027,
            "parent_version": 3,
        },
    )
    (row,) = (await SeasonHistoryService(_Reads(v4, versions={(2027, 3): v3})).operation(2027, OP_R, rules=True)).rows
    assert row.against_parent is not None
    assert [c.path for c in row.against_parent.changes] == [
        ["document", "awards", "minimum"],
        ["section_status", "awards", "state"],
    ]


def test_a_curve_load_stays_out_of_history() -> None:
    """Scenarios addendum §S11.7: the arrival curve is aggregate data, not a season operation staff read."""
    from api.services.financial_aid_season_history import NOT_IN_HISTORY

    assert "aid_arrival_curves" in NOT_IN_HISTORY


# --- The Round a grant placement counts in, as of when it was placed (owner 2026-10-10, option B) -----------------

ROUND_REQUESTS = (
    SimpleNamespace(id=EMMA, application=APP_JOHNSON, household_cm_id=JOHNSON, person_cm_id=P_EMMA,
                    session_cm_id=1000101),
    SimpleNamespace(id=SAMUEL, application=APP_JOHNSON, household_cm_id=JOHNSON, person_cm_id=P_SAMUEL,
                    session_cm_id=1000103),  # an AG session: summer by its own type
    SimpleNamespace(id=LIAM, application=APP_GARCIA, household_cm_id=GARCIA, person_cm_id=P_LIAM,
                    session_cm_id=1000201),  # Family Camp: the rules don't subtract grants there
)  # fmt: skip
ROUND_SEASON = (ROUND_REQUESTS, APPLICATION_ROWS, CORRECTION_ROWS, GRANT_ROWS, LINK_ROWS)
POSTED = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)  # Round 1's Posted tick
PLACED = "2027-03-21 17:00:00.000Z"  # the placement log row's own instant
PLACED_AT = datetime(2027, 3, 21, 17, 0, tzinfo=UTC)
OP_G = "g" * 15


def _known(row: RegisterRow, on: datetime, *shares: tuple[str, str]) -> RegisterRow:
    return replace(
        row,
        recorded_at=on,
        recorded_on=f"{on:%Y-%m-%d}",
        requests=tuple(RequestShare(r, Decimal(a)) for r, a in shares) or row.requests,
    )


def _placed(rid: str, row: RegisterRow, *, at: str = PLACED, action: str = "place") -> SimpleNamespace:
    grant = f"ledger:{row.transaction_cm_id}"
    after = {"grant": grant, "household_cm_id": row.household_cm_id, "event": action, "placement": placement_json(row)}
    return _row(rid, "aid_grant_placements", grant, OP_G, action=action, at=at, after=after)


def _decided(request_id: str, at: datetime = POSTED, n: int = 1, kind: EventKind = "post") -> DecisionEvent:
    return DecisionEvent(id=f"d{request_id[3:8]}{n}{kind}{at:%d}", request_id=request_id, round=n, kind=kind,
                         created=at, amount=Decimal(1000) if kind == "post" else None)  # fmt: skip


def _round_reads(
    *rows: SimpleNamespace, decisions: Sequence[DecisionEvent] = (), rules: AidRules | None = None
) -> _Reads:
    return _Reads(*rows, subjects=ROUND_SEASON, decisions=decisions, sessions=SESSIONS, pricing=rules or intake_rules())


def _counts(row: Any) -> list[tuple[str, str, int | None]]:
    return [(c.request_id, c.offsets, c.round) for c in row.counts_in or []]


EARLY_ON, LATE_ON = datetime(2027, 2, 10, 17, 0, tzinfo=UTC), datetime(2027, 3, 20, 17, 0, tzinfo=UTC)


@pytest.mark.asyncio
async def test_a_placement_row_names_the_round_its_grant_counts_in_as_of_when_it_was_placed() -> None:
    """R1 when the grant was known before Round 1 posted; "after the offer" when known after it (2027: an appeal
    subtracts no grants); none for a program the rules don't subtract grants from. The Register's rule, replayed."""
    early = _known(grant_row(EMMA, "500"), EARLY_ON)
    late = replace(_known(grant_row(EMMA, "300"), LATE_ON), transaction_cm_id=9002)
    family = replace(_known(grant_row(LIAM, "200"), EARLY_ON, (LIAM, "200")), transaction_cm_id=9003,
                     household_cm_id=GARCIA, person_cm_id=P_LIAM, session_cm_id=1000201)  # fmt: skip
    reads = _round_reads(_placed("p1", early), _placed("p2", late), _placed("p3", family), decisions=[_decided(EMMA)])
    detail = await SeasonHistoryService(reads).operation(2027, OP_G, rules=False)
    assert [_counts(r) for r in detail.rows] == [
        [(EMMA, "round", 1)],
        [(EMMA, "after_offer", None)],
        [(LIAM, "not_offset_program", None)],
    ]
    # One read of each, only for the placement shares' requests and instants.
    assert (reads.decision_calls, reads.session_calls, reads.pricing_calls) == (
        [frozenset({EMMA, LIAM})],
        1,
        [frozenset({PLACED_AT})],
    )
    assert reads.years == {2027}


@pytest.mark.asyncio
async def test_a_later_posted_tick_or_its_undo_never_rewrites_a_placements_round() -> None:
    late = _known(grant_row(EMMA, "300"), LATE_ON)
    posted_after = await SeasonHistoryService(
        _round_reads(_placed("p1", late), decisions=[_decided(EMMA, datetime(2027, 3, 25, tzinfo=UTC))])
    ).operation(2027, OP_G, rules=False)
    assert _counts(posted_after.rows[0]) == [(EMMA, "round", 1)]  # Round 1 was open when it was placed
    undone_after = await SeasonHistoryService(
        _round_reads(
            _placed("p1", late),
            decisions=[_decided(EMMA), _decided(EMMA, datetime(2027, 3, 25, tzinfo=UTC), kind="unpost")],
        )
    ).operation(2027, OP_G, rules=False)
    assert _counts(undone_after.rows[0]) == [(EMMA, "after_offer", None)]


@pytest.mark.asyncio
async def test_a_placement_split_across_requests_names_each_shares_round() -> None:
    split = _known(grant_row(EMMA, "600"), LATE_ON, (EMMA, "300"), (SAMUEL, "300"))
    reads = _round_reads(_placed("p1", split), decisions=[_decided(EMMA)])  # Samuel's Round 1 isn't posted
    (row,) = (await SeasonHistoryService(reads).operation(2027, OP_G, rules=False)).rows
    assert _counts(row) == [(EMMA, "after_offer", None), (SAMUEL, "round", 1)]


@pytest.mark.asyncio
async def test_where_the_rules_make_an_appeal_subtract_grants_a_late_grant_counts_in_round_2() -> None:
    rules = intake_rules().model_copy(
        update={"round2": intake_rules().round2.model_copy(update={"cap_subtracts_grants": True})}
    )
    late = _known(grant_row(EMMA, "300"), LATE_ON)
    reads = _round_reads(_placed("p1", late), decisions=[_decided(EMMA)], rules=rules)
    (row,) = (await SeasonHistoryService(reads).operation(2027, OP_G, rules=False)).rows
    assert _counts(row) == [(EMMA, "round", 2)]


@pytest.mark.asyncio
async def test_no_rules_then_or_no_program_names_no_round_and_says_so() -> None:
    early = _known(grant_row(EMMA, "500"), EARLY_ON)
    reads = _round_reads(_placed("p1", early))
    reads.pricing = None
    (row,) = (await SeasonHistoryService(reads).operation(2027, OP_G, rules=False)).rows
    assert _counts(row) == [(EMMA, "not_priced", None)]
    unknown = _known(grant_row("reqnobody000001", "500"), EARLY_ON, ("reqnobody000001", "500"))
    (row,) = (await SeasonHistoryService(_round_reads(_placed("p1", unknown))).operation(2027, OP_G, rules=False)).rows
    assert _counts(row) == [("reqnobody000001", "not_priced", None)]  # a request this season no longer holds


@pytest.mark.asyncio
async def test_only_an_opened_operation_with_placements_pays_for_the_round_reads() -> None:
    """The page list read never changes, and an opened line with no placement (or only a remove, or a placement on no
    request, or one too malformed to read back) reads nothing more and carries no round."""
    early = _known(grant_row(EMMA, "500"), EARLY_ON)
    reads = _round_reads(*_tick(), _placed("p1", early))
    service = SeasonHistoryService(reads)
    await service.page(2027, HistoryFilter(), page=1, per_page=50)
    await service.page(2027, HistoryFilter(text="emma"), page=1, per_page=50)
    tick = await service.operation(2027, OP_T, rules=False)
    assert all(r.counts_in is None for r in tick.rows)
    nowhere = replace(early, requests=())
    removed = _row("p3", "aid_grant_placements", "ledger:9001", OP_G, action="remove", after={"placement": None})
    malformed = _row("p4", "aid_grant_placements", "ledger:9004", OP_G, action="place",
                     after={"placement": {"requests": [{"request_id": EMMA, "amount": "5"}]}})  # fmt: skip
    quiet = SeasonHistoryService(_round_reads(_placed("p2", nowhere), removed, malformed))
    assert all(r.counts_in is None for r in (await quiet.operation(2027, OP_G, rules=False)).rows)
    assert (reads.decision_calls, reads.session_calls, reads.pricing_calls) == ([], 0, [])
    assert (quiet._reads.decision_calls, quiet._reads.session_calls, quiet._reads.pricing_calls) == ([], 0, [])  # type: ignore[attr-defined]


def test_counts_in_out_is_the_registers_share_vocabulary() -> None:
    assert HistoryCountsInOut(request_id=EMMA, offsets="round", round=1).model_dump() == {
        "request_id": EMMA,
        "offsets": "round",
        "round": 1,
    }


# -- staff-added requests (PR 1's add_request / remove_added_request rows; PR 3 makes them name their subject) ---------


def test_an_added_request_row_names_its_camper_household_session_and_request() -> None:
    addition_id, winter, added_request = "addemma00000001", 1000501, "reqemmaadded001"
    requests = (*REQUEST_ROWS, SimpleNamespace(id=added_request, application=APP_JOHNSON, household_cm_id=JOHNSON,
                                               person_cm_id=P_EMMA, session_cm_id=winter))  # fmt: skip
    additions = (
        SimpleNamespace(id=addition_id, household_cm_id=JOHNSON, person_cm_id=P_EMMA, session_cm_id=winter),
        SimpleNamespace(id="addgarciafc0001", household_cm_id=GARCIA, person_cm_id=0, session_cm_id=1000202),
    )
    about = subjects_from(requests, APPLICATION_ROWS, CORRECTION_ROWS, GRANT_ROWS, LINK_ROWS, additions).of
    assert about("aid_request_additions", addition_id) == Subject(JOHNSON, P_EMMA, added_request, winter)
    # A household (Family Camp) addition with no request found yet is still about its family and session.
    assert about("aid_request_additions", "addgarciafc0001") == Subject(GARCIA, 0, "", 1000202)
    assert about("aid_request_additions", "addunknown00001") is None
    # The five-read season (no additions read) still resolves everything else.
    assert subjects_from(*SEASON).of("aid_request_additions", addition_id) is None


@pytest.mark.asyncio
async def test_a_classification_that_writes_its_funds_terms_stays_a_money_operation() -> None:
    """Who-pays PR 1: classify, map and Set a Group write their funds' season terms in the line's own operation. Those
    edits were money before the terms existed, so the terms rows are money too and no chip count moves."""
    op = "w" * 15
    rows = [
        _row("w1", "aid_sources", "src000000000001", op, actor=FIN, after={"funder_type": "outside"}),
        _row("w2", "aid_fund_terms", "community_fund_a:2027", op, actor=FIN, action="create", after={"year": 2027}),
    ]
    page = await SeasonHistoryService(_Reads(*rows, subjects=SEASON)).page(
        2027, HistoryFilter(rules=True), page=1, per_page=50
    )
    assert [(c.kind, c.operations) for c in page.kind_counts] == [
        ("rules", 0),
        ("offers", 0),
        ("money", 1),
        ("holds", 0),
        ("grants", 0),
    ]
