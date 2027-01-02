"""A summer session staff marked cancelled is gone from the boards, and taking the mark off brings all of it back.

On a real PocketBase, because what leaves the session out is a filter PocketBase reads. Every test asks the same thing
twice: with the mark, where the session and its campers are not there, and without it, where the answer is the one from
before. All people are made up (tests/fixtures/fictional_people.json).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from itertools import count
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException

from tests.integration.pocketbase.conftest import ScratchPocketBase

YEAR = 2026
CANCELLED = "This session was cancelled, so its board can't be changed."
_ids = count(4000001)


class Summer:
    """One season with a session that runs and one that may be cancelled, each with last year's. Each test its own."""

    def __init__(self, scratch: ScratchPocketBase) -> None:
        self.pb = scratch.pb
        self.runs, self.runs_row = self.session("Session 1", YEAR)
        self.gone, self.gone_row = self.session("Session 2", YEAR)
        self.gone_ag, self.gone_ag_row = self.session("All-Gender 2", YEAR, "ag", self.gone)
        self.people: dict[int, int] = {}
        self.bunk_of: dict[tuple[str, int], str] = {}

    def create(self, table: str, **body: Any) -> str:
        return str(self.pb.collection(table).create(body).id)

    def row(self, table: str, record_id: str) -> Any:
        return self.pb.collection(table).get_one(record_id)

    def session(self, name: str, year: int, session_type: str = "main", parent: int = 0) -> tuple[int, str]:
        cm_id = next(_ids)
        row = self.create(
            "camp_sessions",
            cm_id=cm_id,
            name=name,
            year=year,
            start_date=f"{year}-07-01",
            end_date=f"{year}-07-14",
            session_type=session_type,
            parent_id=parent,
        )
        return cm_id, row

    def mark(self, *rows: str, on: bool = True) -> None:
        for row in rows or (self.gone_row, self.gone_ag_row):
            self.pb.collection("camp_sessions").update(row, {"cancelled_at": f"{YEAR}-05-01 12:00:00" if on else ""})

    def camper(self, name: str, *sessions: str, year: int = YEAR, cm_id: int = 0, gender: str = "F") -> tuple[int, str]:
        cm_id = cm_id or next(_ids)
        first, _, last = name.partition(" ")
        person = self.create(
            "persons", cm_id=cm_id, year=year, first_name=first, last_name=last, grade=5, gender=gender, age=10.02
        )
        for session in sessions:
            self.create(
                "attendees", person=person, person_id=cm_id, session=session, year=year, status="enrolled", status_id=2
            )
        return cm_id, person

    def place(self, person: str, session: str, bunk: str = "G-4", year: int = YEAR, scenario: str = "") -> str:
        """In a cabin of the session: CampMinder's, or a plan's."""
        if (bunk, year) not in self.bunk_of:
            self.bunk_of[bunk, year] = self.create("bunks", cm_id=next(_ids), name=bunk, year=year, gender="F")
        row = self.bunk_of[bunk, year]
        plan = self.create("bunk_plans", cm_id=next(_ids), bunk=row, session=session, year=year, name=bunk)
        placed = {"person": person, "session": session, "bunk": row, "bunk_plan": plan, "year": year}
        if scenario:
            return self.create("bunk_assignments_draft", scenario=scenario, **placed)
        return self.create("bunk_assignments", cm_id=next(_ids), **placed)

    def request(self, requester: int, requestee: int, session: int, **extra: Any) -> str:
        return self.create(
            "bunk_requests",
            **{
                "requester_id": requester,
                "requestee_id": requestee,
                "request_type": "bunk_with",
                "session_id": session,
                "year": YEAR,
                "source_field": "bunk_request_form",
                "confidence_score": 0.9,
                "status": "resolved",
            }
            | extra,
        )


@pytest.fixture
def summer(scratch_pocketbase: ScratchPocketBase) -> Summer:
    # Here, not at the top: api must not be imported before tests/unit/api/conftest.py has set AUTH_MODE.
    import bunking  # noqa: F401

    return Summer(scratch_pocketbase)


def sessions_repo(summer: Summer) -> Any:
    from bunking.sync.bunk_request_processor.data.repositories.session_repository import (
        SessionRepository,
    )

    return SessionRepository(summer.pb)


def attendees_repo(summer: Summer) -> Any:
    from bunking.sync.bunk_request_processor.data.repositories.attendee_repository import (
        AttendeeRepository,
    )

    return AttendeeRepository(summer.pb)


def marked_then_not(summer: Summer, ask: Callable[[], Any], *rows: str) -> tuple[Any, Any, Any]:
    """The answer before the mark, with it, and after it is taken off."""
    before = ask()
    summer.mark(*rows)
    during = ask()
    summer.mark(*rows, on=False)
    return before, during, ask()


# --- the session itself ------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_cancelled_sessions_own_address_is_a_404_that_says_it_was_cancelled(summer: Summer) -> None:
    from api.services.session_context import build_session_context

    async def answer(cm_id: int) -> Any:
        try:
            return (await build_session_context(cm_id, YEAR, summer.pb)).related_session_ids
        except HTTPException as refused:
            return refused.status_code, refused.detail

    assert await answer(999) == (404, "This session was not found for year 2026.")
    assert await answer(summer.gone) == [summer.gone, summer.gone_ag]
    summer.mark()
    assert await answer(summer.gone) == (404, CANCELLED)
    assert await answer(summer.gone_ag) == (404, CANCELLED)
    assert await answer(summer.runs) == [summer.runs]
    summer.mark(on=False)
    assert await answer(summer.gone) == [summer.gone, summer.gone_ag]


@pytest.mark.asyncio
async def test_a_plan_of_a_cancelled_session_cannot_be_changed_cleared_or_deleted(
    summer: Summer, monkeypatch: pytest.MonkeyPatch
) -> None:
    from api.routers import scenarios
    from bunking.models import ClearScenarioRequest, UpdateScenarioRequest

    monkeypatch.setattr(scenarios, "pb", summer.pb)
    user: Any = SimpleNamespace()
    plan = summer.create("saved_scenarios", name="Plan", session=summer.gone_row, year=YEAR, is_active=True)
    _, person = summer.camper("Pilar Birdsong", summer.gone_row)
    draft = summer.place(person, summer.gone_row, scenario=plan)
    summer.mark()

    for call in (
        lambda: scenarios.update_scenario(plan, UpdateScenarioRequest(name="Other"), user),
        lambda: scenarios.clear_scenario(plan, ClearScenarioRequest(year=YEAR), user),
        lambda: scenarios.delete_scenario(plan, user),
    ):
        with pytest.raises(HTTPException) as refused:
            await call()
        assert (refused.value.status_code, refused.value.detail) == (404, CANCELLED)

    summer.mark(on=False)
    assert summer.row("saved_scenarios", plan).name == "Plan"
    assert summer.row("bunk_assignments_draft", draft).person == person
    await scenarios.clear_scenario(plan, ClearScenarioRequest(year=YEAR), user)
    assert (
        summer.pb.collection("bunk_assignments_draft").get_full_list(query_params={"filter": f'scenario = "{plan}"'})
        == []
    )


@pytest.mark.asyncio
async def test_neither_graph_of_a_cancelled_session_is_drawn_not_even_from_memory(
    summer: Summer, monkeypatch: pytest.MonkeyPatch
) -> None:
    from api.routers import social_graph

    monkeypatch.setattr(social_graph, "pb", summer.pb)
    user: Any = SimpleNamespace(is_admin=True, has_permission=lambda _: True)
    one, person = summer.camper("Pilar Birdsong", summer.gone_row)
    two, other = summer.camper("Quiana Voss", summer.gone_row)
    summer.place(person, summer.gone_row)
    summer.place(other, summer.gone_row)
    summer.request(one, two, summer.gone)
    bunk = summer.row("bunks", summer.bunk_of["G-4", YEAR]).cm_id

    async def session_graph() -> Any:
        return await social_graph.get_session_social_graph(summer.gone, year=YEAR, scenario_id=None, user=user)

    async def bunk_graph() -> Any:
        return await social_graph.get_bunk_social_graph(
            bunk, session_cm_id=summer.gone, year=YEAR, scenario_id=None, cross_scope=False, user=user
        )

    for graph in (session_graph, bunk_graph):
        assert {node.id for node in (await graph()).nodes} == {one, two}  # and now it is kept in memory
    summer.mark()
    for graph in (session_graph, bunk_graph):
        with pytest.raises(HTTPException) as refused:
            await graph()
        assert (refused.value.status_code, refused.value.detail) == (404, CANCELLED)


# --- who is in a session, and last year ------------------------------------------------------------------------------


def test_the_enrolled_of_a_cancelled_session_are_not_counted(summer: Summer) -> None:
    from api.utils.enrolled import enrolled_person_cm_ids

    camper, _ = summer.camper("Pilar Birdsong", summer.gone_row)

    def ask() -> set[int]:
        return enrolled_person_cm_ids(summer.pb, f"session.cm_id = {summer.gone}", YEAR)

    assert marked_then_not(summer, ask) == ({camper}, set(), {camper})


@pytest.mark.asyncio
async def test_last_years_cabin_in_a_cancelled_session_was_never_slept_in(summer: Summer) -> None:
    from api.services.bunking_reads import fetch_prior_year_bunking
    from api.services.data_fetcher import fetch_historical_bunking
    from bunking.graph.social_graph_builder import SocialGraphBuilder
    from bunking.session_lineage import LineageRow, SessionLineages

    last, last_row = summer.session("Session 1", YEAR - 1)
    camper, person = summer.camper("Pilar Birdsong", last_row, year=YEAR - 1)
    summer.place(person, last_row, "G-3", YEAR - 1)
    lineages = SessionLineages(
        [LineageRow(YEAR - 1, last, "SUM:ONE"), LineageRow(YEAR, summer.runs, "SUM:ONE")],
        summer.pb.collection("camp_sessions").get_full_list(batch=500),
    )

    async def ask() -> tuple[Any, ...]:
        solver = await fetch_historical_bunking(summer.runs, YEAR, summer.pb, lineages)
        check = await fetch_prior_year_bunking(summer.pb, [camper], YEAR - 1)
        graph, all_read = SocialGraphBuilder(summer.pb)._read_last_year_history([camper], YEAR - 1)
        assert solver is not None
        assert all_read
        return [r.bunk_name for r in solver], [r.bunk_name for r in check], graph

    there = (["G-3"], ["G-3"], {camper: ("Session 1", "G-3")})
    assert await ask() == there
    summer.mark(last_row)
    assert await ask() == ([], [], {})
    summer.mark(last_row, on=False)
    assert await ask() == there


@pytest.mark.asyncio
async def test_a_cancelled_sessions_cabins_had_no_counselors(summer: Summer) -> None:
    from api.services.bunk_staff_service import bunk_staff

    year = YEAR - 2  # a season of its own: the read takes the whole year's staff
    _, row = summer.session("Session 1", year)
    _, person = summer.camper("Orson Marchetti", year=year)
    summer.create("staff", person=person, year=year, bunk_staff=True, status="active")
    summer.place(person, row, "G-3", year)

    async def ask() -> list[tuple[str, str]]:
        return [(c.session, c.bunk) for c in (await bunk_staff(summer.pb, year, with_status=False)).cabins]

    assert await ask() == [("Session 1", "G-3")]
    summer.mark(row)
    assert await ask() == []


# --- bunk requests -----------------------------------------------------------------------------------------------------


def test_a_cancelled_session_is_not_one_requests_are_read_for(summer: Summer) -> None:
    repo = sessions_repo(summer)

    def ask() -> tuple[bool, bool, list[int], Any]:
        valid = repo.get_valid_bunking_session_ids(YEAR)
        found = repo.find_by_cm_id(summer.gone)
        return summer.gone in valid, summer.gone_ag in valid, repo.resolve_session_cm_ids(str(summer.gone), YEAR), found

    before, during, after = marked_then_not(summer, ask)
    assert before[:3] == after[:3] == (True, True, [summer.gone, summer.gone_ag])
    assert during == (False, False, [summer.gone], None)


def test_a_friend_only_on_a_cancelled_session_reads_as_one_who_is_not_enrolled(summer: Summer) -> None:
    repo = attendees_repo(summer)
    friend, _ = summer.camper("Quiana Voss", summer.gone_row)
    nobody, _ = summer.camper("Bianca Quesada")
    both, _ = summer.camper("Pilar Birdsong", summer.gone_row, summer.runs_row)
    asked = [friend, nobody, both]

    summer.mark()
    assert repo.bulk_get_sessions_for_persons(asked, YEAR) == {both: summer.runs}
    assert repo.bulk_get_all_sessions_for_persons(asked, YEAR) == {both: [summer.runs]}
    assert set(repo.bulk_get_enrollment_for_persons(asked, YEAR)) == {both}
    assert repo.get_by_person_and_year(friend, YEAR) is None
    mapped = repo.build_person_session_mappings(YEAR, sessions_repo(summer).get_valid_bunking_session_ids(YEAR))
    assert mapped["all_person_sessions"].get(both) == [summer.runs]
    assert friend not in mapped["all_person_sessions"]

    summer.mark(on=False)
    assert repo.bulk_get_sessions_for_persons(asked, YEAR)[friend] == summer.gone
    assert repo.get_by_person_and_year(friend, YEAR)["session_cm_id"] == summer.gone


def test_last_years_cabin_mates_of_a_cancelled_session_are_nobodys(summer: Summer) -> None:
    from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import (
        TemporalNameCache,
    )

    _, last_row = summer.session("Session 1", YEAR - 1)
    one, person = summer.camper("Pilar Birdsong", last_row, year=YEAR - 1)
    two, other = summer.camper("Quiana Voss", last_row, year=YEAR - 1)
    summer.camper("Pilar Birdsong", summer.runs_row, cm_id=one)
    summer.camper("Quiana Voss", summer.runs_row, cm_id=two)
    summer.place(person, last_row, "G-3", YEAR - 1)
    summer.place(other, last_row, "G-3", YEAR - 1)

    def ask() -> tuple[Any, bool]:
        names = TemporalNameCache(summer.pb, YEAR)
        names.initialize()
        mates = attendees_repo(summer).find_prior_year_bunkmates(one, YEAR).get("cm_ids", [])
        return mates, names.verify_bunk_together(one, [two], YEAR - 1)[0]

    assert marked_then_not(summer, ask, last_row) == (([two], True), ([], False), ([two], True))


def test_the_name_list_does_not_place_a_camper_in_a_cancelled_session(summer: Summer) -> None:
    from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import (
        TemporalNameCache,
    )

    friend, _ = summer.camper("Quiana Voss", summer.gone_row)
    first_there, _ = summer.camper("Pilar Birdsong", summer.gone_row, summer.runs_row)
    first_here, _ = summer.camper("Bianca Quesada", summer.runs_row, summer.gone_row)

    def ask() -> tuple[set[int], set[int]]:
        names = TemporalNameCache(summer.pb, YEAR)
        names.initialize()
        return set(names.get_persons_in_session(summer.gone)), set(names.get_persons_in_session(summer.runs))

    everyone, staying = {friend, first_there, first_here}, {first_there, first_here}
    assert marked_then_not(summer, ask) == ((everyone, staying), (set(), staying), (everyone, staying))


def test_a_friend_only_on_a_cancelled_session_is_still_found_by_name(summer: Summer) -> None:
    """As one who withdrew is: the request is then declined as not enrolled, and a camper of the same name in the
    session that runs is not taken for the only one there is."""
    from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import (
        TemporalNameCache,
    )

    friend, _ = summer.camper("Quiana Voss", summer.gone_row)
    namesake, _ = summer.camper("Quiana Voss", summer.runs_row)

    def ask() -> tuple[set[int], set[int]]:
        names = TemporalNameCache(summer.pb, YEAR)
        names.initialize()
        # Other tests' campers of that name are in the same database.
        return (
            {p.cm_id for p in names.find_by_name("Quiana", "Voss")} & {friend, namesake},
            {p.cm_id for p in names.find_by_first_name("Quiana")} & {friend, namesake},
        )

    both = ({friend, namesake}, {friend, namesake})
    assert marked_then_not(summer, ask) == (both, both, both)


def test_the_answers_of_a_cancelled_session_wait_unread(summer: Summer) -> None:
    from bunking.sync.bunk_request_processor.integration.original_requests_loader import (
        OriginalRequestsLoader,
    )

    camper, person = summer.camper("Pilar Birdsong", summer.gone_row)
    answer = summer.create(
        "original_bunk_requests", requester=person, year=YEAR, field="bunk_request_form", content="Quiana Voss"
    )

    def ask() -> list[int]:
        loader = OriginalRequestsLoader(summer.pb, YEAR)
        loader.load_persons_cache()
        rows = loader.convert_to_orchestrator_input(loader.fetch_requests_needing_processing())
        return [r["requester_cm_id"] for r in rows if r["requester_cm_id"] == camper]

    assert marked_then_not(summer, ask) == ([camper], [], [camper])
    assert summer.row("original_bunk_requests", answer).processed in (None, "")


def test_debug_finds_no_camper_who_is_only_on_a_cancelled_session(
    summer: Summer, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    from api.routers import debug

    monkeypatch.setattr(debug, "pb", summer.pb)
    user: Any = SimpleNamespace()
    both, _ = summer.camper("Greta Nakagawa", summer.gone_row, summer.runs_row)
    summer.camper("Greta Ostrander", summer.gone_row)

    def ask() -> list[tuple[str, list[int]]]:
        found = asyncio.run(debug.search_persons(q="Greta", year=YEAR, user=user))
        return sorted((p.last_name, p.sessions) for p in found.items)

    everyone = [("Nakagawa", sorted([summer.runs, summer.gone])), ("Ostrander", [summer.gone])]
    assert marked_then_not(summer, ask) == (everyone, [("Nakagawa", [summer.runs])], everyone)


def test_a_mark_changes_no_stored_request(summer: Summer, monkeypatch: pytest.MonkeyPatch) -> None:
    """Taking the mark off could not bring staff's approval back, so the nightly check leaves such a request alone."""
    from bunking.sync.bunk_request_processor.orchestrator import target_enrollment_reconcile
    from bunking.sync.bunk_request_processor.orchestrator.target_enrollment_reconcile import (
        run_target_reconcile_phase,
    )

    monkeypatch.setattr(target_enrollment_reconcile, "pacific_today", lambda: date(YEAR, 3, 1))  # before the summer

    one, _ = summer.camper("Pilar Birdsong", summer.runs_row, summer.gone_row)
    friend, _ = summer.camper("Quiana Voss", summer.gone_row)
    left, _ = summer.camper("Bianca Quesada")
    both_there = summer.request(one, friend, summer.gone)
    apart = summer.request(
        one, friend, summer.runs, request_type="not_bunk_with", disposition_reason="cross_session_satisfied"
    )
    # Reads as if they were in two sessions. Without the mark only the reason would change.
    now_both = summer.request(
        one, friend, summer.gone, request_type="not_bunk_with", disposition_reason="cross_session_satisfied"
    )
    # Declined as for anyone not in the session. Nothing moves it to the cancelled one or opens it again.
    new = summer.request(
        one,
        friend,
        summer.runs,
        source_field="bunking_notes",
        request_type="not_bunk_with",
        status="declined",
        disposition_reason="target_not_enrolled",
    )
    real = summer.request(one, left, summer.runs)
    # A boy and a girl, declined for that with or without the mark: never as "not attending", which would open it again.
    boy, _ = summer.camper("Tariq Castellanos", summer.gone_row, gender="M")
    boy_and_girl = summer.request(
        one, boy, summer.gone, disposition_reason="exact_match", metadata={"target_name": "Tariq Castellanos"}
    )
    summer.mark()

    run_target_reconcile_phase(summer.pb, YEAR)

    def reads(request: str) -> tuple[str, str, int]:
        row = summer.row("bunk_requests", request)
        return row.status, row.disposition_reason, row.session_id

    assert reads(both_there) == ("resolved", "", summer.gone)
    assert reads(apart) == ("resolved", "cross_session_satisfied", summer.runs)
    assert reads(now_both) == ("resolved", "cross_session_satisfied", summer.gone)
    assert reads(new) == ("declined", "target_not_enrolled", summer.runs)
    assert reads(real) == ("declined", "target_not_attending", summer.runs)
    assert reads(boy_and_girl) == ("resolved", "exact_match", summer.gone)

    summer.mark(on=False)
    run_target_reconcile_phase(summer.pb, YEAR)
    assert reads(boy_and_girl) == ("declined", "boy_and_girl", summer.gone)


def test_a_friend_who_left_the_session_that_runs_is_not_held_there_by_the_cancelled_one(
    summer: Summer, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Without the mark the request would move to the other session they share. That one is cancelled, so it is
    declined, as for any friend who left: an approved one would stay on the board for somebody who is not there."""
    from bunking.sync.bunk_request_processor.orchestrator import target_enrollment_reconcile

    monkeypatch.setattr(target_enrollment_reconcile, "pacific_today", lambda: date(YEAR, 3, 1))  # before the summer
    one, _ = summer.camper("Pilar Birdsong", summer.runs_row, summer.gone_row)
    friend, _ = summer.camper("Quiana Voss", summer.gone_row)  # was in both
    left = summer.request(one, friend, summer.runs, disposition_reason="exact_match")
    summer.mark()

    target_enrollment_reconcile.run_target_reconcile_phase(summer.pb, YEAR)
    row = summer.row("bunk_requests", left)
    assert (row.status, row.disposition_reason, row.session_id) == ("declined", "target_not_attending", summer.runs)

    summer.mark(on=False)
    target_enrollment_reconcile.run_target_reconcile_phase(summer.pb, YEAR)
    row = summer.row("bunk_requests", left)
    assert (row.status, row.session_id) == ("pending", summer.gone)  # back for staff, where both are


def test_a_request_moves_out_of_a_cancelled_session_when_the_friend_changed_to_one_that_runs(
    summer: Summer, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both are in the session that runs, so it counts there, as it does without the mark. Left under the cancelled one,
    no board would read it."""
    from bunking.sync.bunk_request_processor.orchestrator import target_enrollment_reconcile

    monkeypatch.setattr(target_enrollment_reconcile, "pacific_today", lambda: date(YEAR, 3, 1))  # before the summer
    one, _ = summer.camper("Pilar Birdsong", summer.runs_row, summer.gone_row)
    friend, _ = summer.camper("Quiana Voss", summer.runs_row)  # was in the cancelled one
    asked = summer.request(one, friend, summer.gone, disposition_reason="exact_match")
    summer.mark()

    target_enrollment_reconcile.run_target_reconcile_phase(summer.pb, YEAR)
    row = summer.row("bunk_requests", asked)
    assert (row.status, row.disposition_reason, row.session_id) == ("resolved", "exact_match", summer.runs)


def test_a_camper_to_keep_apart_who_left_the_session_that_runs_is_declined(
    summer: Summer, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Resolved for two campers in one session, and one of them is in none that runs."""
    from bunking.sync.bunk_request_processor.orchestrator import target_enrollment_reconcile

    monkeypatch.setattr(target_enrollment_reconcile, "pacific_today", lambda: date(YEAR, 3, 1))  # before the summer
    one, _ = summer.camper("Pilar Birdsong", summer.runs_row)
    other, _ = summer.camper("Quiana Voss", summer.gone_row)  # was in both
    apart = summer.request(
        one, other, summer.runs, request_type="not_bunk_with", disposition_reason="auto_resolved", confidence_score=1
    )
    summer.mark()

    def reads_after_a_run() -> tuple[str, str]:
        target_enrollment_reconcile.run_target_reconcile_phase(summer.pb, YEAR)
        row = summer.row("bunk_requests", apart)
        return row.status, row.disposition_reason

    assert reads_after_a_run() == ("declined", "target_not_attending")
    summer.mark(on=False)
    assert reads_after_a_run() == ("resolved", "cross_session_satisfied")


@pytest.mark.asyncio
async def test_friends_from_a_cancelled_session_of_last_year_are_not_joined(summer: Summer) -> None:
    import networkx as nx

    from bunking.sync.bunk_request_processor.social.social_graph import SocialGraph

    _, last_row = summer.session("Session 1", YEAR - 1)
    one, person = summer.camper("Pilar Birdsong", last_row, year=YEAR - 1)
    two, other = summer.camper("Quiana Voss", last_row, year=YEAR - 1)
    summer.place(person, last_row, "G-3", YEAR - 1)
    summer.place(other, last_row, "G-3", YEAR - 1)

    async def ask() -> bool:
        graph: Any = nx.Graph()
        graph.add_nodes_from([one, two])
        await SocialGraph(summer.pb, YEAR)._add_historical_bunking_relationships(graph, summer.runs)
        return bool(graph.has_edge(one, two))

    assert await ask()
    summer.mark(last_row)
    assert not await ask()
    summer.mark(last_row, on=False)
    assert await ask()
