"""PUT /api/scenarios/{id}/assignments/batch -- several campers moved in ONE all-or-nothing save (kindred#2865).

The summer board's cabin swap and lock-group drag used to send one request per camper, so a failure partway
left a cabin half-swapped or a lock group split. These tests run the real route, service and `send_batch`
against `FakePocketBase`: an in-memory PocketBase that evaluates the filters it is sent, enforces the draft
table's unique index, and rolls a failed batch back.
"""

import copy
import json
import re
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import networkx as nx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.graph.graph_cache_manager import GraphCacheManager
from bunking.rbac.permissions import ALL_PERMISSIONS, Permission

YEAR = 2026
SCENARIO = "scnabc000000000"
MAIN = 1000001
AG = 1000002
AG_OLDER = 1000003  # A second all-gender session on the same main session's board.
G9, G10, AG8, AG10 = 9009, 9010, 9108, 9110
EMMA, OLIVIA, RILEY, SAMUEL, LIAM = 101, 102, 103, 104, 105

DRAFT = "bunk_assignments_draft"
RELATIONS = {"bunk": "bunks", "session": "camp_sessions", "person": "persons"}
UNIQUE = ("year", "session", "person", "scenario")

type Row = dict[str, Any]


def _tables() -> dict[str, dict[str, Row]]:
    def rows(*items: Row) -> dict[str, Row]:
        return {item["id"]: item for item in items}

    def person(cm_id: int) -> Row:
        return {"id": f"person{cm_id:09d}", "cm_id": cm_id, "year": YEAR}

    def draft(cm_id: int, bunk: int, session: str = "sessmain0000000", locked: bool = False) -> Row:
        return {
            "id": f"draft{cm_id:010d}",
            "scenario": SCENARIO,
            "person": f"person{cm_id:09d}",
            "bunk": f"bunk{bunk:011d}",
            "session": session,
            "bunk_plan": f"plan{bunk:011d}",
            "year": YEAR,
            "assignment_locked": locked,
        }

    return {
        "saved_scenarios": rows({"id": SCENARIO, "session": "sessmain0000000"}),
        "camp_sessions": rows(
            {"id": "sessmain0000000", "cm_id": MAIN, "year": YEAR, "session_type": "main", "parent_id": 0},
            {"id": "sessag000000000", "cm_id": AG, "year": YEAR, "session_type": "ag", "parent_id": MAIN},
            {"id": "sessagolder0000", "cm_id": AG_OLDER, "year": YEAR, "session_type": "ag", "parent_id": MAIN},
        ),
        "persons": rows(
            *(person(cm_id) for cm_id in (EMMA, OLIVIA, RILEY, SAMUEL, LIAM)),
            # CampMinder ids repeat across years: last year's row must never be picked.
            {"id": "personlastyear1", "cm_id": EMMA, "year": YEAR - 1},
        ),
        "bunks": rows(
            *(
                {"id": f"bunk{b:011d}", "cm_id": b, "year": YEAR, "name": name}
                for b, name in ((G9, "G-9"), (G10, "G-10"), (AG8, "AG-8"), (AG10, "AG-10"))
            )
        ),
        "bunk_plans": rows(
            {"id": f"plan{G9:011d}", "bunk": f"bunk{G9:011d}", "session": "sessmain0000000", "year": YEAR},
            {"id": f"plan{G10:011d}", "bunk": f"bunk{G10:011d}", "session": "sessmain0000000", "year": YEAR},
            {"id": f"plan{AG8:011d}", "bunk": f"bunk{AG8:011d}", "session": "sessag000000000", "year": YEAR},
            {"id": f"plan{AG10:011d}", "bunk": f"bunk{AG10:011d}", "session": "sessagolder0000", "year": YEAR},
        ),
        # Emma (locked) and Olivia in G-9, Riley in G-10; Samuel and Liam unassigned.
        DRAFT: rows(draft(EMMA, G9, locked=True), draft(OLIVIA, G9), draft(RILEY, G10)),
    }


class _Collection:
    def __init__(self, pb: FakePocketBase, name: str) -> None:
        self.pb, self.name = pb, name

    def _matches(self, row: Row, expression: str) -> bool:
        def value(field: str) -> Any:
            relation, _, target = field.partition(".")
            if not target:
                return row.get(field)
            return self.pb.tables[RELATIONS[relation]][row[relation]][target]

        assert len(expression) <= 3500, "PocketBase refuses a filter over 3,500 characters"
        python = re.sub(r'([\w.]+) = ("[^"]*"|-?\d+)', r"(value('\1') == \2)", expression)
        python = python.replace("&&", "and").replace("||", "or")
        return bool(eval(python, {"value": value}))  # noqa: S307 -- the route's own filter, in a test

    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
        expression = (query_params or {})["filter"]
        self.pb.reads.append((self.name, expression))
        table = self.pb.tables[self.name].values()
        return [SimpleNamespace(**row) for row in table if self._matches(row, expression)]

    def get_one(self, record_id: str, query_params: dict[str, Any] | None = None) -> Any:
        row = self.pb.tables[self.name].get(record_id)
        if row is None:
            raise ClientResponseError("not found", url="", status=404, data={})
        expand = {}
        if relation := (query_params or {}).get("expand"):
            expand[relation] = SimpleNamespace(**self.pb.tables[RELATIONS[relation]][row[relation]])
        return SimpleNamespace(**row, expand=expand)

    def create(self, body: Row) -> None:
        self.pb.single_writes += 1
        assert self.pb.apply("POST", self.name, "", body) is None

    def update(self, record_id: str, body: Row) -> None:
        self.pb.single_writes += 1
        assert self.pb.apply("PATCH", self.name, record_id, body) is None

    def delete(self, record_id: str) -> None:
        self.pb.single_writes += 1
        assert self.pb.apply("DELETE", self.name, record_id, {}) is None


class FakePocketBase:
    def __init__(self) -> None:
        self.tables = _tables()
        self.reads: list[tuple[str, str]] = []
        self.batches: list[list[Row]] = []
        self.single_writes = 0
        # What another staff member does between this save's reads and its batch.
        self.before_batch: Callable[[], None] = lambda: None
        # Replaces the whole batch answer (an outage, a lost connection).
        self.answer: Callable[[], httpx.Response] | None = None
        self.base_url = "http://pocketbase.test"
        self.auth_store = SimpleNamespace(token="superuser-token")
        self.http_client = httpx.Client(transport=httpx.MockTransport(self._batch))

    def collection(self, name: str) -> _Collection:
        return _Collection(self, name)

    @property
    def drafts(self) -> dict[str, Row]:
        return self.tables[DRAFT]

    def cabin_of(self, cm_id: int) -> str | None:
        return next((r["bunk"] for r in self.drafts.values() if r["person"] == f"person{cm_id:09d}"), None)

    def apply(self, method: str, name: str, record_id: str, body: Row) -> Row | None:
        """Apply one write; the error body PocketBase would answer, or None when it is accepted."""
        table = self.tables[name]
        if method != "POST" and record_id not in table:
            return {"status": 404, "message": "The requested resource wasn't found.", "data": {}}
        if method == "DELETE":
            del table[record_id]
            return None
        row = {**table.get(record_id, {}), **body}
        others = (other for other_id, other in table.items() if other_id != record_id)
        if any(all(other[f] == row[f] for f in UNIQUE) for other in others):
            taken = {"code": "validation_not_unique", "message": "Value must be unique."}
            return {"status": 400, "message": "Failed to create record.", "data": dict.fromkeys(UNIQUE, taken)}
        if method == "PATCH":
            table[record_id] = row
            return None
        new_id = f"new{len(table):012d}"
        table[new_id] = {"id": new_id, **body}
        return None

    def _batch(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/batch"
        items = json.loads(request.content)["requests"]
        self.batches.append(items)
        self.before_batch()
        if self.answer is not None:
            return self.answer()
        before = copy.deepcopy(self.tables)
        for index, item in enumerate(items):
            _, _, name, _, *rest = item["url"].strip("/").split("/")
            error = self.apply(item["method"], name, rest[0] if rest else "", item.get("body") or {})
            if error is not None:
                self.tables = before
                failure = {"code": "batch_request_failed", "message": "Batch request failed.", "response": error}
                return httpx.Response(
                    400,
                    json={
                        "status": 400,
                        "message": "Batch transaction failed.",
                        "data": {"requests": {str(index): failure}},
                    },
                )
        return httpx.Response(200, json=[{"status": 200, "body": {}} for _ in items])


class Harness:
    def __init__(self, user: AuthUser | None = None) -> None:
        self.pb = FakePocketBase()
        self.cache: Any = MagicMock()
        self.user = user or _user(ALL_PERMISSIONS)

    def put(self, path: str, body: Row) -> Any:
        return self.send("PUT", path, body)

    def clear(self) -> Any:
        return self.send("POST", f"/api/scenarios/{SCENARIO}/clear", {"year": YEAR})

    def send(self, method: str, path: str, body: Row) -> Any:
        from api.routers.scenarios import router

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_current_user] = lambda: self.user
        with patch("api.routers.scenarios.pb", self.pb), patch("api.routers.scenarios.graph_cache", self.cache):
            return TestClient(app, raise_server_exceptions=False).request(method, path, json=body)

    def move(self, *moves: Row, session: int = MAIN, scenario: str = SCENARIO) -> Any:
        body = {"session_cm_id": session, "year": YEAR, "moves": list(moves)}
        return self.put(f"/api/scenarios/{scenario}/assignments/batch", body)

    def move_one(self, move: Row) -> Any:
        return self.put(f"/api/scenarios/{SCENARIO}/assignments", {"year": YEAR, **move})


def _user(permissions: Any) -> AuthUser:
    user = AuthUser(username="staff", email="test@example.com", display_name="Test", groups=[], is_admin=False)
    user.permissions = set(permissions)
    return user


def _move(person: int, bunk: int | None, session: int = MAIN) -> Row:
    return {"person_id": person, "bunk_id": bunk, "session_cm_id": session}


SWAP = (_move(EMMA, G10), _move(OLIVIA, G10), _move(RILEY, G9))


@pytest.fixture
def board() -> Harness:
    return Harness()


# --- One save ---------------------------------------------------------------


def test_a_swap_moves_everyone_in_one_batch_call(board: Harness) -> None:
    resp = board.move(*SWAP)

    assert resp.status_code == 200, resp.text
    assert len(board.pb.batches) == 1
    assert len(board.pb.batches[0]) == 3
    assert board.pb.single_writes == 0
    assert [board.pb.cabin_of(p) for p in (EMMA, OLIVIA, RILEY)] == [
        f"bunk{G10:011d}",
        f"bunk{G10:011d}",
        f"bunk{G9:011d}",
    ]
    assert resp.json()["changed"] is True


def test_one_batch_can_create_update_and_unassign(board: Harness) -> None:
    resp = board.move(_move(EMMA, G10), _move(SAMUEL, G10), _move(RILEY, None))

    assert resp.status_code == 200, resp.text
    (batch,) = board.pb.batches
    assert sorted(item["method"] for item in batch) == ["DELETE", "PATCH", "POST"]
    assert board.pb.cabin_of(EMMA) == board.pb.cabin_of(SAMUEL) == f"bunk{G10:011d}"
    assert board.pb.cabin_of(RILEY) is None


def test_ids_are_resolved_in_bulk_not_per_camper(board: Harness) -> None:
    assert board.move(*SWAP).status_code == 200
    names = [name for name, _ in board.pb.reads]
    assert names.count("persons") == names.count("bunks") == names.count(DRAFT) == 1


def test_a_group_too_big_for_one_filter_is_still_one_save(board: Harness) -> None:
    """The fake refuses a filter over PocketBase's 3,500 characters."""
    people = range(2001, 2251)
    board.pb.tables["persons"].update(
        {f"person{p:09d}": {"id": f"person{p:09d}", "cm_id": p, "year": YEAR} for p in people}
    )
    resp = board.move(*(_move(p, G9) for p in people))

    assert resp.status_code == 200, resp.text
    assert [len(batch) for batch in board.pb.batches] == [250]


def test_nothing_to_change_sends_no_batch_and_keeps_the_cache(board: Harness) -> None:
    resp = board.move(_move(SAMUEL, None), _move(LIAM, None))

    assert resp.status_code == 200, resp.text
    assert resp.json()["changed"] is False
    assert board.pb.batches == []
    board.cache.invalidate_scenario.assert_not_called()


# --- The same rows the single endpoint leaves ---------------------------------


@pytest.mark.parametrize(
    "moves",
    [
        pytest.param(SWAP, id="updates, one of them locked"),
        pytest.param((_move(SAMUEL, G9), _move(LIAM, G10)), id="creates"),
        pytest.param((_move(SAMUEL, G9), _move(LIAM, AG8, AG)), id="creates in two sessions"),
        pytest.param((_move(EMMA, None), _move(RILEY, None), _move(LIAM, None)), id="unassigns"),
        pytest.param((_move(EMMA, G10), _move(SAMUEL, G9), _move(RILEY, None)), id="mixed"),
    ],
)
def test_rows_match_what_the_single_endpoint_leaves(moves: tuple[Row, ...]) -> None:
    def rows(harness: Harness) -> list[Row]:
        kept = ({k: v for k, v in row.items() if k != "id"} for row in harness.pb.drafts.values())
        return sorted(kept, key=lambda row: row["person"])

    one_by_one, together = Harness(), Harness()
    for move in moves:
        assert one_by_one.move_one(move).status_code == 200
    assert together.move(*moves).status_code == 200

    assert rows(together) == rows(one_by_one)


def test_the_single_endpoint_leaves_these_rows(board: Harness) -> None:
    """The two endpoints share one planner, so the parity test cannot see both drift together: this pins the rows."""
    before = copy.deepcopy(board.pb.drafts)
    for move in (_move(EMMA, G10), _move(OLIVIA, None), _move(LIAM, AG8, AG), _move(SAMUEL, None)):
        assert board.move_one(move).status_code == 200

    emma, olivia, riley = (f"draft{p:010d}" for p in (EMMA, OLIVIA, RILEY))
    # An update writes the cabin with its own plan, under the move's session; the lock stays as it was.
    assert board.pb.drafts.pop(emma) == {
        **before[emma],
        "bunk": f"bunk{G10:011d}",
        "session": "sessmain0000000",
        "bunk_plan": f"plan{G10:011d}",
    }
    assert board.pb.drafts.pop(riley) == before[riley]
    assert olivia not in board.pb.drafts
    (created,) = board.pb.drafts.values()
    assert {k: v for k, v in created.items() if k != "id"} == {
        "scenario": SCENARIO,
        "person": f"person{LIAM:09d}",
        "bunk": f"bunk{AG8:011d}",
        "session": "sessag000000000",
        "bunk_plan": f"plan{AG8:011d}",
        "year": YEAR,
        "assignment_locked": False,
    }


@pytest.mark.parametrize(("locked", "expected"), [(None, True), (False, False), (True, True)])
def test_the_single_endpoint_changes_a_lock_only_when_told_to(
    board: Harness, locked: bool | None, expected: bool
) -> None:
    assert board.move_one({**_move(EMMA, G10), "locked": locked}).status_code == 200
    assert board.pb.drafts[f"draft{EMMA:010d}"]["assignment_locked"] is expected


def test_a_camper_keeps_their_own_session_not_the_boards(board: Harness) -> None:
    """A main session's board also shows its all-gender campers, whose rows belong to the AG session."""
    assert board.move(_move(SAMUEL, G9), _move(LIAM, AG8, AG)).status_code == 200
    liam = next(r for r in board.pb.drafts.values() if r["person"] == f"person{LIAM:09d}")
    assert (liam["session"], liam["bunk_plan"]) == ("sessag000000000", f"plan{AG8:011d}")


def test_a_locked_row_stays_locked(board: Harness) -> None:
    assert board.move(*SWAP).status_code == 200
    assert board.pb.drafts[f"draft{EMMA:010d}"]["assignment_locked"] is True


# --- The camper's own session ---------------------------------------------------


def _place(board: Harness, person: int, bunk: int, session: str, row_id: str = "") -> str:
    """Put a row in the scenario as an earlier save left it."""
    row_id = row_id or f"draft{person:010d}"
    board.pb.drafts[row_id] = {
        "id": row_id,
        "scenario": SCENARIO,
        "person": f"person{person:09d}",
        "bunk": f"bunk{bunk:011d}",
        "session": session,
        "bunk_plan": f"plan{bunk:011d}",
        "year": YEAR,
        "assignment_locked": False,
    }
    return row_id


SAVES: list[Callable[[Harness, Row], Any]] = [lambda b, m: b.move_one(m), lambda b, m: b.move(m)]
either_save = pytest.mark.parametrize("save", SAVES, ids=["one camper", "a batch"])


@either_save
def test_another_sessions_all_gender_cabin_is_refused(board: Harness, save: Callable[[Harness, Row], Any]) -> None:
    """Two all-gender sessions can share a board. The nightly clean-up empties a cabin with no plan for the row's
    session, so a save there would be gone the next morning."""
    _place(board, SAMUEL, AG8, "sessag000000000")
    before = copy.deepcopy(board.pb.drafts)

    resp = save(board, _move(SAMUEL, AG10, AG))

    assert resp.status_code == 409, resp.text
    # Staff read this, so no CampMinder numbers.
    assert resp.json()["detail"] == "AG-10 is not set up for their session."
    assert board.pb.drafts == before


@either_save
@pytest.mark.parametrize(
    ("old", "old_session", "new", "new_session", "expected_session"),
    [
        pytest.param(G9, "sessmain0000000", AG8, AG, "sessag000000000", id="main to all-gender"),
        pytest.param(AG8, "sessag000000000", G9, MAIN, "sessmain0000000", id="all-gender to main"),
    ],
)
def test_a_camper_who_switched_session_is_saved_under_the_new_one(
    board: Harness,
    save: Callable[[Harness, Row], Any],
    old: int,
    old_session: str,
    new: int,
    new_session: int,
    expected_session: str,
) -> None:
    """The board reads rows by session: one left under the old session keeps the card in Unassigned."""
    row_id = _place(board, SAMUEL, old, old_session)

    assert save(board, _move(SAMUEL, new, new_session)).status_code == 200

    row = board.pb.drafts[row_id]
    assert (row["bunk"], row["session"], row["bunk_plan"]) == (f"bunk{new:011d}", expected_session, f"plan{new:011d}")


@either_save
@pytest.mark.parametrize("bunk", [AG8, None], ids=["place", "unassign"])
def test_the_row_already_under_the_moves_session_is_the_one_changed(
    board: Harness, save: Callable[[Harness, Row], Any], bunk: int | None
) -> None:
    """A second row written onto the same session would break the unique index, and refuse everyone in the batch."""
    other = _place(board, SAMUEL, G9, "sessmain0000000", "draftfirst00000")
    own = _place(board, SAMUEL, AG8, "sessag000000000", "draftsecond0000")
    before = copy.deepcopy(board.pb.drafts)

    assert save(board, _move(SAMUEL, bunk, AG)).status_code == 200

    assert board.pb.drafts[other] == before[other]
    assert board.pb.drafts.get(own) == (None if bunk is None else before[own])


# --- Refused before anything is written ---------------------------------------


@pytest.mark.parametrize(
    ("bad", "status", "names"),
    [
        pytest.param(_move(999, G10), 404, "999", id="unknown person"),
        pytest.param(_move(SAMUEL, 8888), 404, "8888", id="unknown bunk"),
        pytest.param(_move(SAMUEL, G10, 7777), 404, "7777", id="unknown session"),
        pytest.param(_move(SAMUEL, AG8), 409, "AG-8", id="no bunk plan in that session"),
    ],
)
def test_one_bad_move_writes_nothing(board: Harness, bad: Row, status: int, names: str) -> None:
    before = copy.deepcopy(board.pb.drafts)
    resp = board.move(_move(EMMA, G10), bad)

    assert resp.status_code == status, resp.text
    assert names in resp.json()["detail"]
    assert board.pb.batches == []
    assert board.pb.drafts == before
    board.cache.invalidate_scenario.assert_not_called()


def test_an_unknown_scenario_is_a_404(board: Harness) -> None:
    resp = board.move(*SWAP, scenario="scnmissing00000")
    assert (resp.status_code, resp.json()["detail"]) == (404, "Resource not found")
    assert board.pb.batches == []


@pytest.mark.parametrize(
    "moves",
    [
        pytest.param([_move(EMMA, G10), _move(EMMA, G9)], id="the same person twice"),
        pytest.param([_move(EMMA, G10), _move(EMMA, G10, AG)], id="the same person in two sessions"),
        pytest.param([], id="no moves"),
        # A forgotten field must not read as "unassign".
        pytest.param([{"person_id": EMMA, "session_cm_id": MAIN}], id="no bunk_id"),
        pytest.param([{"person_id": EMMA, "bunk_id": G10}], id="no session"),
    ],
)
def test_a_malformed_request_is_refused_before_any_read(board: Harness, moves: list[Row]) -> None:
    resp = board.move(*moves)
    assert resp.status_code == 422, resp.text
    assert board.pb.reads == []
    assert board.pb.batches == []


def test_it_needs_bunking_manage() -> None:
    harness = Harness(_user(set(ALL_PERMISSIONS) - {Permission.BUNKING_MANAGE}))
    assert harness.move(*SWAP).status_code == 403
    assert harness.pb.reads == []
    assert harness.pb.batches == []


# --- A batch PocketBase refuses -------------------------------------------------


def test_losing_a_race_to_place_a_camper_is_a_409_and_moves_nobody(board: Harness) -> None:
    """Someone placed Samuel after this save read the board: the unique index refuses the second row."""

    def someone_else_places_samuel() -> None:
        row = {**board.pb.drafts[f"draft{RILEY:010d}"], "id": "rivalrow0000000", "person": f"person{SAMUEL:09d}"}
        board.pb.drafts["rivalrow0000000"] = row

    board.pb.before_batch = someone_else_places_samuel
    resp = board.move(_move(EMMA, G10), _move(SAMUEL, G10))

    assert resp.status_code == 409, resp.text
    assert board.pb.cabin_of(EMMA) == f"bunk{G9:011d}"
    board.cache.invalidate_scenario.assert_not_called()


def test_losing_a_race_to_an_unassign_is_a_409_and_moves_nobody(board: Harness) -> None:
    def someone_else_unassigns_riley() -> None:
        del board.pb.drafts[f"draft{RILEY:010d}"]

    board.pb.before_batch = someone_else_unassigns_riley
    resp = board.move(*SWAP)

    assert resp.status_code == 409, resp.text
    assert board.pb.cabin_of(EMMA) == board.pb.cabin_of(OLIVIA) == f"bunk{G9:011d}"
    board.cache.invalidate_scenario.assert_not_called()


def test_a_pocketbase_fault_is_a_502_without_its_message(board: Harness) -> None:
    board.pb.answer = lambda: httpx.Response(500, json={"status": 500, "message": "disk I/O error", "data": {}})
    resp = board.move(*SWAP)

    assert resp.status_code == 502, resp.text
    assert "disk" not in resp.text
    board.cache.invalidate_scenario.assert_not_called()


def test_an_unknown_outcome_is_a_504_and_drops_the_cache(board: Harness) -> None:
    """The connection died mid-batch, so the save may have landed: a kept graph could be stale for 15 minutes."""

    def connection_lost() -> httpx.Response:
        raise httpx.ReadError("connection reset")

    board.pb.answer = connection_lost
    resp = board.move(*SWAP)

    assert resp.status_code == 504, resp.text
    assert "may" in resp.json()["detail"]
    board.cache.invalidate_scenario.assert_called_once_with(YEAR, SCENARIO)


# --- The graph cache --------------------------------------------------------------


def test_the_graph_cache_is_cleared_once_not_per_camper(board: Harness) -> None:
    assert board.move(*SWAP).status_code == 200
    board.cache.invalidate_scenario.assert_called_once_with(YEAR, SCENARIO)


BOTH_SESSIONS = (_move(EMMA, G10), _move(SAMUEL, AG8, AG), _move(LIAM, AG8, AG))


@pytest.mark.parametrize(
    "save",
    [lambda b: b.move(*BOTH_SESSIONS), lambda b: b.move_one(_move(SAMUEL, AG8, AG))],
    ids=["several campers", "one camper"],
)
def test_a_move_drops_the_graph_under_every_session(board: Harness, save: Callable[[Harness], Any]) -> None:
    """The main board opens an all-gender cabin's graph under ITS session, and a camper there moves under theirs."""
    board.cache = cache = GraphCacheManager()
    stored = [(session, scenario) for session in (MAIN, AG) for scenario in (SCENARIO, "scnother0000000", None)]
    for session, scenario in stored:
        cache.cache_bunk_graph(AG8, session, YEAR, nx.DiGraph([(SAMUEL, LIAM)]), scenario_id=scenario)

    assert save(board).status_code == 200

    kept = [(session, scn) for session, scn in stored if cache.get_bunk_graph(AG8, session, YEAR, scenario_id=scn)]
    assert kept == [(session, scenario) for session, scenario in stored if scenario != SCENARIO]


def test_a_graph_being_built_while_a_camper_moves_is_not_kept(board: Harness) -> None:
    """It may have been read before the move landed."""
    board.cache = cache = GraphCacheManager()
    assert cache.get_bunk_graph(AG8, MAIN, YEAR, scenario_id=SCENARIO) is None

    assert board.move_one(_move(SAMUEL, AG8, AG)).status_code == 200

    cache.cache_bunk_graph(AG8, MAIN, YEAR, nx.DiGraph([(LIAM, RILEY)]), scenario_id=SCENARIO)
    assert cache.get_bunk_graph(AG8, MAIN, YEAR, scenario_id=SCENARIO) is None


# --- Clearing the scenario ----------------------------------------------------------


def test_a_clear_empties_the_all_gender_cabins_too(board: Harness) -> None:
    """The board writes an all-gender camper's row under their own session, beside the main session's rows."""
    assert board.move(_move(SAMUEL, AG8, AG), _move(LIAM, G9)).status_code == 200
    row = next(iter(board.pb.drafts.values()))
    kept = {
        "another scenario": {**row, "id": "another scenario", "scenario": "scnother0000000"},
        "another year": {**row, "id": "another year", "year": YEAR - 1},
    }
    board.pb.drafts.update(kept)
    board.cache = cache = GraphCacheManager()
    for session in (MAIN, AG):
        cache.cache_bunk_graph(AG8, session, YEAR, nx.DiGraph([(SAMUEL, LIAM)]), scenario_id=SCENARIO)

    resp = board.clear()

    assert resp.status_code == 200, resp.text
    assert resp.json()["message"].startswith("Cleared 5 ")
    assert board.pb.drafts == kept
    assert [cache.get_bunk_graph(AG8, session, YEAR, scenario_id=SCENARIO) for session in (MAIN, AG)] == [None, None]


def test_a_clear_that_stops_partway_still_drops_the_graph(board: Harness) -> None:
    """Rows go one at a time, so the cabins emptied before the failure are already empty."""
    delete, started_with = _Collection.delete, len(board.pb.drafts)

    def refuse_the_second(collection: _Collection, record_id: str) -> None:
        if len(board.pb.drafts) < started_with:
            raise ClientResponseError("gone", url="", status=404, data={})
        delete(collection, record_id)

    with patch.object(_Collection, "delete", refuse_the_second):
        resp = board.clear()

    assert resp.status_code == 404, resp.text
    assert len(board.pb.drafts) == started_with - 1
    board.cache.invalidate_scenario.assert_called_once_with(YEAR, SCENARIO)
