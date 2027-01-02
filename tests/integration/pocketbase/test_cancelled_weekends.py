"""A weekend marked cancelled is gone from every list and page, and back as it was when the mark is taken off.

Nothing but `camp_sessions.cancelled_at` changes: placements, groups, plans, write-ins and forms are never touched.
"""

from __future__ import annotations

from typing import Any

import pytest

from tests.integration.pocketbase.conftest import ScratchPocketBase

pytestmark = pytest.mark.asyncio

MARKED = "2026-05-01 12:00:00.000Z"
CANCELLED = "This weekend was cancelled, so its board can't be changed."


def _mark(weekend: Any, value: str = MARKED) -> None:
    from api.dependencies import lodging_cache

    weekend.pb.collection("camp_sessions").update(weekend.session, {"cancelled_at": value})
    lodging_cache.invalidate_all()


async def _look(weekend: Any) -> dict[str, Any]:
    """What the weekend's own pages show, or the error each answers with."""
    from api.dependencies import lodging_cache
    from api.services.lodging_compare_service import LodgingCompareService
    from api.services.lodging_repository import LodgingRepository

    repository = LodgingRepository(weekend.pb)
    lodging_cache.invalidate_all()
    reads = {
        "roster": weekend.roster,
        "plan": lambda: weekend.writes.preview_push(2026, weekend.cm_id, weekend.scenario),
        "compare": lambda: LodgingCompareService(repository).compare_scenario(2026, weekend.cm_id, weekend.scenario),
        "groups": weekend.saved_groups,
    }
    seen: dict[str, Any] = {}
    for name, read in reads.items():
        try:
            answer = await read()
            seen[name] = answer if isinstance(answer, list) else answer.model_dump()
        except Exception as exc:
            seen[name] = f"{type(exc).__name__}: {exc}"
    return seen


async def _listed(weekend: Any) -> tuple[bool, bool]:
    """Whether the switcher's list and Weekend > Sessions have it."""
    from api.services.lodging_repository import LodgingRepository
    from api.services.lodging_roster_service import LodgingRosterService

    service = LodgingRosterService(LodgingRepository(weekend.pb))
    switcher = {session.session_cm_id for session in (await service.list_sessions(2026)).sessions}
    lander = {entry.session.session_cm_id for entry in (await service.build_summary(2026)).weekends}
    return weekend.cm_id in switcher, weekend.cm_id in lander


async def test_mark_look_unmark(scratch_pocketbase: ScratchPocketBase) -> None:
    from tests.integration.pocketbase.weekend import Weekend, family_weekend

    weekend = family_weekend(scratch_pocketbase)
    other = Weekend(scratch_pocketbase)
    parties = [party.household_cm_id for party in (await weekend.roster()).parties]
    await weekend.group(*parties[:2])
    weekend.write_in("aspen", "Greta Nakagawa", scenario=True)
    before = await _look(weekend)
    rows = weekend.everything()
    assert await _listed(weekend) == (True, True)

    _mark(weekend)
    assert await _listed(weekend) == (False, False)
    assert await _listed(other) == (True, True)
    assert await _look(weekend) == dict.fromkeys(before, f"SessionNotFoundError: {CANCELLED}")
    with pytest.raises(LookupError, match=CANCELLED):
        await weekend.group(*parties[1:])

    _mark(weekend, "")
    assert await _look(weekend) == before
    assert weekend.everything() == rows
    assert await _listed(weekend) == (True, True)


async def test_the_button_on_registration_marks_and_unmarks_it(scratch_pocketbase: ScratchPocketBase) -> None:
    """Manage > Registration's own list still has the weekend while every other list is without it, or nobody could take
    the mark off. The Save goes to PocketBase's own route and clears the weekend cache: nothing here does it for it."""
    from api.dependencies import lodging_cache
    from api.services.season_cancellations_service import SeasonCancellationsRepository, SeasonCancellationsService
    from api.services.season_facts_repository import Editor
    from tests.integration.pocketbase.weekend import family_weekend

    weekend = family_weekend(scratch_pocketbase)
    button = SeasonCancellationsService(SeasonCancellationsRepository(weekend.pb), lodging_cache.invalidate_all)
    editor = Editor(email="staff@example.com", ip="127.0.0.1")

    async def marked() -> list[bool]:
        return [bool(s.cancelled_at) for s in (await button.read(2026)).sessions if s.cm_id == weekend.cm_id]

    assert (await marked(), await _listed(weekend)) == ([False], (True, True))
    await button.save(2026, {weekend.cm_id: True}, editor)
    assert (await marked(), await _listed(weekend)) == ([True], (False, False))
    await button.save(2026, {weekend.cm_id: False}, editor)
    assert (await marked(), await _listed(weekend)) == ([False], (True, True))


class _Past:
    """One family and one guest who came in 2025 and were signed up for a second weekend that year."""

    def __init__(self, scratch: ScratchPocketBase, number: int) -> None:
        self.pb = scratch.pb
        self.household_cm_id, self.child, self.guest = 2190000 + number, 3290000 + number, 3390000 + number
        self.household = self.create("households", cm_id=self.household_cm_id, year=2025, mailing_title="The Umbers")
        self.sessions: dict[str, str] = {}
        for person_cm_id, name in ((self.child, "Desmond Umber"), (self.guest, "Yolanda Wadsworth")):
            first, last = name.split()
            self.create(
                "persons",
                cm_id=person_cm_id,
                year=2025,
                first_name=first,
                last_name=last,
                household=self.household,
                household_id=self.household_cm_id,
            )

    def create(self, table: str, **body: Any) -> str:
        return str(self.pb.collection(table).create(body).id)

    def enrol(self, person_cm_id: int, cm_id: int, session_type: str, month: str) -> str:
        session = self.create(
            "camp_sessions",
            cm_id=cm_id,
            name=f"{session_type} {cm_id}",
            year=2025,
            start_date=f"2025-{month}-04",
            end_date=f"2025-{month}-07",
            session_type=session_type,
        )
        person = self.pb.collection("persons").get_first_list_item(f"cm_id = {person_cm_id} && year = 2025")
        self.create("attendees", person=person.id, person_id=person_cm_id, session=session, year=2025, status_id=2)
        return session


async def test_a_past_weekend_that_was_cancelled_is_nobodys_history(scratch_pocketbase: ScratchPocketBase) -> None:
    from api.dependencies import lodging_cache
    from api.services.camper_journey_service import CamperJourneyService
    from api.services.lodging_repository import LodgingRepository
    from api.services.lodging_roster_service import LodgingRosterService
    from api.services.person_housing_service import PersonHousingService

    past = _Past(scratch_pocketbase, 1)
    family = past.enrol(past.child, 1900001, "family", "06")
    adult = past.enrol(past.guest, 1900002, "adult", "06")
    summer = past.enrol(past.child, 1900003, "main", "07")
    past.create("family_camp_registrations", household=past.household, year=2025, cabin_assignment="Cedar")
    guest = past.pb.collection("persons").get_first_list_item(f"cm_id = {past.guest} && year = 2025")
    past.create(
        "person_custom_values",
        person=guest.id,
        field_definition=past.create("custom_field_defs", cm_id=223823, name="Cabin", partition=["Adult"]),
        year=2025,
        value="Aspen",
        last_updated="2025-05-01 12:00:00.000Z",
    )
    repository = LodgingRepository(past.pb)

    async def look() -> dict[str, Any]:
        lodging_cache.invalidate_all()
        journeys = CamperJourneyService(repository)
        household = await LodgingRosterService(repository).build_household_journey(past.household_cm_id)
        return {
            "family years": [(y.year, [s.name for s in y.sessions]) for y in household.years],
            "child": [r.session_name for r in (await journeys.build_camper_journey(past.child, 2026)).rows],
            "guest": [r.session_name for r in (await journeys.build_camper_journey(past.guest, 2026)).rows],
            "returning family": past.household_cm_id in await repository.fetch_prior_household_cm_ids(2026),
            "returning guest": past.guest in await repository.fetch_prior_adult_person_cm_ids(2026),
            "came last year": past.household_cm_id in await repository.fetch_family_enrolled_household_cm_ids(2025),
            "guest's cabins": [
                (w.session_cm_id, w.cabin_name)
                for w in (await PersonHousingService(repository).build_person_housing(past.guest)).weekends
            ],
        }

    before = await look()
    assert before == {
        "family years": [(2025, ["family 1900001"])],
        "child": ["family 1900001", "main 1900003"],
        "guest": ["adult 1900002"],
        "returning family": True,
        "returning guest": True,
        "came last year": True,
        "guest's cabins": [(1900002, "Aspen")],
    }

    sessions = past.pb.collection("camp_sessions")
    for session in (family, adult, summer):
        sessions.update(session, {"cancelled_at": MARKED})
    # The cabin typed before the cancellation is still there, and it is not a stay.
    assert await look() == {
        "family years": [],
        "child": [],
        "guest": [],
        "returning family": False,
        "returning guest": False,
        "came last year": False,
        "guest's cabins": [],
    }

    for session in (family, adult, summer):
        sessions.update(session, {"cancelled_at": ""})
    assert await look() == before


async def test_jotform_leaves_a_cancelled_weekend_out(scratch_pocketbase: ScratchPocketBase) -> None:
    from api.services.jotform_admin_service import JotformAdminService, JotformNotFoundError
    from api.services.jotform_repository import JotformRepository
    from tests.integration.pocketbase.weekend import adult_weekend

    weekend = adult_weekend(scratch_pocketbase)
    form = weekend.create(
        "jotform_forms",
        year=2026,
        session_cm_id=weekend.cm_id,
        form_id="240000000000001",
        field_map={"first_name": "1", "last_name": "2"},
        enabled=True,
    )
    filing = weekend.create(
        "jotform_submissions",
        year=2026,
        session_cm_id=weekend.cm_id,
        form=form,
        submission_id="6000000000000000001",
        jotform_status="ACTIVE",
        match_status="unmatched",
        submitted_at="2026-05-01 12:00:00.000Z",
    )
    jotform = JotformAdminService(JotformRepository(weekend.pb))

    async def look() -> tuple[bool, int, int]:
        forms = await jotform.build_forms(2026)
        queue = await jotform.build_queue(2026)
        return (
            weekend.cm_id in [row.session_cm_id for row in forms.rows],
            len([item for item in queue.unmatched if item.session_cm_id == weekend.cm_id]),
            len([guest for guest in queue.guests if guest.session_cm_id == weekend.cm_id]),
        )

    assert await look() == (True, 1, 4)
    own = await jotform.build_queue(2026, session_cm_id=weekend.cm_id)

    _mark(weekend)
    assert await look() == (False, 0, 0)
    with pytest.raises(JotformNotFoundError, match=CANCELLED):
        await jotform.build_queue(2026, session_cm_id=weekend.cm_id)

    _mark(weekend, "")
    assert await look() == (True, 1, 4)
    assert await jotform.build_queue(2026, session_cm_id=weekend.cm_id) == own
    stored: Any = weekend.pb.collection("jotform_submissions").get_one(filing)
    assert stored.match_status == "unmatched"


# What an open weekend board can send, (method, path, body). Refused, every one, while the weekend is cancelled: what a
# delete takes would not come back with the mark off.
_OWN_TABLES = (
    "lodging_assignments",
    "lodging_assignments_draft",
    "lodging_availability",
    "lodging_friend_groups",
    "lodging_friend_group_members",
    "lodging_slot_merges",
    "lodging_write_ins",
    "lodging_write_ins_draft",
    "lodging_write_in_pushes",
    "jotform_forms",
    "jotform_submissions",
    "saved_scenarios",
    "subject_notes",
)
# The rest of these routers' writes: a weekend board sends none of them.
_NOT_FROM_A_WEEKEND_BOARD = {
    # Renaming and deleting a scenario go to PocketBase (pocketbase/rbac/cancelled_session_guard.go).
    ("PUT", "/api/scenarios/{scenario_id}"),
    ("DELETE", "/api/scenarios/{scenario_id}"),
    # Summer's cabins.
    ("PUT", "/api/scenarios/{scenario_id}/assignments"),
    ("PUT", "/api/scenarios/{scenario_id}/assignments/batch"),
}


async def test_an_open_board_changes_nothing_on_a_cancelled_weekend(
    scratch_pocketbase: ScratchPocketBase, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi import FastAPI
    from fastapi.routing import APIRoute
    from fastapi.testclient import TestClient

    from api.dependencies import lodging_cache
    from api.routers import jotform, lodging, lodging_friend_groups, scenarios, subject_notes
    from bunking.auth_middleware import AuthUser, get_current_user
    from bunking.rbac.permissions import Permission
    from tests.integration.pocketbase.weekend import adult_weekend

    weekend = adult_weekend(scratch_pocketbase)
    routers = (jotform, lodging, lodging_friend_groups, scenarios, subject_notes)
    app = FastAPI()
    for module in routers:
        monkeypatch.setattr(module, "pb", weekend.pb)
        app.include_router(module.router)
    user = AuthUser(username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=False)
    user.permissions = {Permission.BUNKING_MANAGE}
    app.dependency_overrides[get_current_user] = lambda: user
    board = TestClient(app)

    guests = [party.person_cm_id for party in (await weekend.roster()).parties if party.person_cm_id]
    group = await weekend.group(2100901, 2100902)
    weekend.write_in("aspen", "Greta Nakagawa", scenario=True)
    pushed = (await weekend.push()).push_id
    form = weekend.create(
        "jotform_forms", year=2026, session_cm_id=weekend.cm_id, form_id="240000000000002", field_map={}, enabled=True
    )
    for number, status in ((2, "unmatched"), (3, "staff")):
        weekend.create(
            "jotform_submissions",
            year=2026,
            session_cm_id=weekend.cm_id,
            form=form,
            submission_id=f"600000000000000000{number}",
            jotform_status="ACTIVE",
            match_status=status,
            person_cm_id=guests[0] if status == "staff" else 0,
            submitted_at="2026-05-01 12:00:00.000Z",
        )
    here = {"year": 2026, "session_cm_id": weekend.cm_id}
    plan = {**here, "scenario": weekend.scenario}
    guest = {"grain": "person", "person_cm_id": guests[0]}
    note = {"subject_kind": "person", "subject_cm_id": guests[0], **plan}
    cedar, fern, aspen = (weekend.units[name] for name in ("cedar", "fern", "aspen"))
    assert board.put("/api/subject-notes", json={**note, "body": "Arrives late"}).status_code == 200
    waiting, linked = (f"/api/jotform/submissions/600000000000000000{number}" for number in (2, 3))
    writes: dict[tuple[str, str], tuple[str, Any]] = {
        ("PATCH", "/api/lodging/friend-groups/{group_id}"): (
            f"/api/lodging/friend-groups/{group}",
            {"household_cm_ids": [2100901, 2100903]},
        ),
        ("DELETE", "/api/lodging/friend-groups/{group_id}"): (f"/api/lodging/friend-groups/{group}", None),
        ("POST", "/api/lodging/friend-groups"): (
            "/api/lodging/friend-groups",
            {**here, "name": "New", "color": "#22c55e", "household_cm_ids": [2100904, 2100905]},
        ),
        ("POST", "/api/lodging/placements"): ("/api/lodging/placements", {**plan, **guest, "unit_ids": [cedar]}),
        ("DELETE", "/api/lodging/placements"): ("/api/lodging/placements", {**plan, **guest}),
        ("POST", "/api/lodging/swap"): ("/api/lodging/swap", {**plan, "unit_id": aspen, "with_unit_id": fern}),
        ("POST", "/api/lodging/placements/copy"): ("/api/lodging/placements/copy", plan),
        ("PUT", "/api/lodging/availability"): ("/api/lodging/availability", {**here, "unit_id": aspen}),
        ("DELETE", "/api/lodging/write-ins"): (
            "/api/lodging/write-ins",
            {**here, "unit_id": aspen, "occupant_name": "Greta Nakagawa"},
        ),
        ("PUT", "/api/lodging/merge"): ("/api/lodging/merge", {**here, "unit_id": cedar, "combined": True}),
        ("POST", "/api/lodging/push"): ("/api/lodging/push", {**plan, "digest": "any"}),
        ("POST", "/api/lodging/push/{push_id}/unpush"): (
            f"/api/lodging/push/{pushed}/unpush?year=2026&session_cm_id={weekend.cm_id}",
            None,
        ),
        ("PUT", "/api/subject-notes"): ("/api/subject-notes", {**note, "body": ""}),
        ("POST", "/api/subject-notes/promote"): ("/api/subject-notes/promote", note),
        ("POST", "/api/scenarios"): ("/api/scenarios", {"name": "Plan B", **here}),
        ("POST", "/api/scenarios/{scenario_id}/clear"): (
            f"/api/scenarios/{weekend.scenario}/clear",
            {"year": 2026},
        ),
        ("PUT", "/api/jotform/forms/{session_cm_id}"): (
            f"/api/jotform/forms/{weekend.cm_id}?year=2026",
            {"form_ref": "240000000000003"},
        ),
        ("POST", "/api/jotform/submissions/{submission_id}/link"): (f"{waiting}/link", {"person_cm_id": guests[0]}),
        ("POST", "/api/jotform/submissions/{submission_id}/ignore"): (f"{waiting}/ignore", None),
        ("POST", "/api/jotform/submissions/{submission_id}/unlink"): (f"{linked}/unlink", None),
        ("POST", "/api/jotform/submissions/{submission_id}/write-in"): (
            f"{waiting}/write-in",
            {"unit_id": aspen, "occupant_name": "Greta Nakagawa"},
        ),
    }
    offered = {
        (method, route.path)
        for module in routers
        for route in module.router.routes
        if isinstance(route, APIRoute)
        for method in (route.methods or set()) - {"GET"}
    }
    assert offered - _NOT_FROM_A_WEEKEND_BOARD == set(writes)

    def rows() -> dict[str, Any]:
        return {
            table: {row.id: vars(row) for row in weekend.pb.collection(table).get_full_list()} for table in _OWN_TABLES
        }

    def send(skip: frozenset[tuple[str, str]] = frozenset()) -> dict[tuple[str, str], tuple[int, str, list[str]]]:
        """Each write's status, the words staff read, and the tables it changed."""
        answers = {}
        before = rows()
        for sent, (path, body) in writes.items():
            if sent in skip:
                continue
            answer = board.request(sent[0], path, json=body)
            after = rows()
            words = answer.json().get("detail", "") if answer.content else ""
            answers[sent] = (
                answer.status_code,
                words,
                [table for table in _OWN_TABLES if after[table] != before[table]],
            )
            before = after
        return answers

    _mark(weekend)
    assert {sent: seen for sent, seen in send().items() if seen != (404, CANCELLED, [])} == {}

    # The number of a weekend of another season, cancelled there or not, was never cancelled in this one. Clear names a
    # plan, not a weekend.
    sessions = weekend.pb.collection("camp_sessions")
    sessions.update(weekend.session, {"year": 2025})
    lodging_cache.invalidate_all()
    not_there: list[tuple[int, str, list[str]]] = [
        (404, f"This {kind} was not found for year 2026.", []) for kind in ("weekend", "session")
    ]
    answers = send(skip=frozenset({("POST", "/api/scenarios/{scenario_id}/clear")}))
    assert {sent: seen for sent, seen in answers.items() if seen not in not_there} == {}
    sessions.update(weekend.session, {"year": 2026})

    _mark(weekend, "")
    path, body = writes["PATCH", "/api/lodging/friend-groups/{group_id}"]
    assert board.patch(path, json=body).status_code == 200
    assert await weekend.saved_groups() == [("Carpool", [2100901, 2100903])]
    assert board.delete(path).json()["deleted"] is True
    assert board.post(f"{linked}/unlink").status_code == 204
