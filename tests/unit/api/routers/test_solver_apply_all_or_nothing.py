"""POST /api/solver/apply/{run_id} -- the solver's cabins land in ONE all-or-nothing save.

It used to write one row at a time, so a failure partway left the scenario half solved, and a camper it could not
place was only a server-log line while the reply counted them as applied. These tests run the real route, id cache
and `send_batch` against the in-memory PocketBase of `test_scenario_assignment_moves.py`.
"""

from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from bunking.auth_middleware import get_current_user
from bunking.rbac.permissions import ALL_PERMISSIONS
from tests.unit.api.routers.test_scenario_assignment_moves import (
    AG8,
    DRAFT,
    EMMA,
    G9,
    G10,
    LIAM,
    MAIN,
    OLIVIA,
    RILEY,
    SAMUEL,
    SCENARIO,
    YEAR,
    FakePocketBase,
    _Collection,
    _user,
)

RUN = "11111111-2222-4333-8444-555555555555"
CABINS = {G9: "G-9", G10: "G-10", AG8: "AG-8"}
NAMES = {
    EMMA: ("Pilar", "Birdsong"),
    OLIVIA: ("Quiana", "Voss"),
    RILEY: ("Bianca", "Quesada"),
    SAMUEL: ("Tariq", "Castellanos"),
    LIAM: ("Jasper", "Delacroix"),
}


class _SolverCollection(_Collection):
    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
        if self.name in self.pb.failing_reads:  # type: ignore[attr-defined]
            raise ClientResponseError("down", url="", status=500, data={})
        expression = str((query_params or {})["filter"]).replace("''", '""')
        rows = super().get_full_list(batch, {**(query_params or {}), "filter": expression})
        if self.name == "attendees":
            for row in rows:
                row.expand = {"session": SimpleNamespace(**self.pb.tables["camp_sessions"][row.session])}
        return rows


class SolverPocketBase(FakePocketBase):
    def __init__(self) -> None:
        super().__init__()
        self.failing_reads: set[str] = set()
        for row in self.tables["bunks"].values():
            row["name"] = CABINS[row["cm_id"]]
        for row in self.tables["persons"].values():
            row["first_name"], row["last_name"] = NAMES[row["cm_id"]]
        self.tables["attendees"] = {
            f"attendee{cm_id:07d}": {
                "id": f"attendee{cm_id:07d}",
                "person_id": cm_id,
                "year": YEAR,
                "status": "enrolled",
                "session": "sessmain0000000",
                "retired_at": "",
            }
            for cm_id in NAMES
        }

    def collection(self, name: str) -> _Collection:
        return _SolverCollection(self, name)

    def cabins(self) -> dict[int, str | None]:
        return {cm_id: self.cabin_of(cm_id) for cm_id in NAMES}


class Board:
    def __init__(self) -> None:
        self.pb = SolverPocketBase()
        self.cache = MagicMock()

    def apply(self, assignments: dict[int, str]) -> Any:
        from api.routers.solver import router

        run = {
            "id": RUN,
            "status": "completed",
            "session_cm_id": MAIN,
            "scenario": SCENARIO,
            "config": {"year": YEAR},
            "results": {"assignments": {str(cm_id): cabin for cm_id, cabin in assignments.items()}},
        }
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_current_user] = lambda: _user(ALL_PERMISSIONS)
        with (
            patch("api.routers.solver.pb", self.pb),
            patch("api.routers.solver.graph_cache", self.cache),
            patch("api.routers.solver.solver_runs", {RUN: run}),
        ):
            return TestClient(app, raise_server_exceptions=False).post(f"/api/solver/apply/{RUN}")


@pytest.fixture
def board() -> Board:
    return Board()


# Olivia changes cabin, Samuel and Liam get their first.
RESULT = {OLIVIA: "G-10", SAMUEL: "G-9", LIAM: "G-10"}


def test_every_cabin_lands_in_one_batch(board: Board) -> None:
    resp = board.apply(RESULT)

    assert resp.status_code == 200, resp.text
    assert [item["method"] for batch in board.pb.batches for item in batch] == ["PATCH", "POST", "POST"]
    assert len(board.pb.batches) == 1
    assert board.pb.single_writes == 0
    assert board.pb.cabin_of(OLIVIA) == board.pb.cabin_of(LIAM) == f"bunk{G10:011d}"
    assert board.pb.cabin_of(SAMUEL) == f"bunk{G9:011d}"
    assert resp.json() == {"message": f"Applied 3 assignments to {DRAFT}", "applied": 3, "skipped": []}
    board.cache.invalidate_scenario.assert_called_once_with(MAIN, YEAR, SCENARIO)


def test_one_refused_row_saves_nobody(board: Board) -> None:
    before = board.pb.cabins()
    # Another staff member places Liam between this save's reads and its batch, so his row is a duplicate.
    liam = {**next(iter(board.pb.drafts.values())), "id": "draftrace000001", "person": f"person{LIAM:09d}"}
    board.pb.before_batch = lambda: board.pb.drafts.update({"draftrace000001": liam})

    resp = board.apply(RESULT)

    assert resp.status_code == 409, resp.text
    assert "Nothing was saved" in resp.json()["detail"]
    assert {**board.pb.cabins(), LIAM: None} == before
    board.cache.invalidate_scenario.assert_not_called()


def test_an_unconfirmed_save_says_so_and_drops_the_graph(board: Board) -> None:
    def lost() -> httpx.Response:
        raise httpx.ReadTimeout("no answer")

    board.pb.answer = lost

    resp = board.apply(RESULT)

    assert resp.status_code == 504, resp.text
    board.cache.invalidate_scenario.assert_called_once_with(MAIN, YEAR, SCENARIO)


@pytest.mark.parametrize("collection", ["bunks", "persons", DRAFT, "attendees", "bunk_plans"])
def test_a_read_that_fails_saves_nobody(board: Board, collection: str) -> None:
    """A camper whose rows could not be read is not a camper to skip: the save has not started."""
    board.pb.failing_reads = {collection}

    resp = board.apply(RESULT)

    assert resp.status_code == 502, resp.text
    assert board.pb.batches == []


def test_a_camper_with_a_row_in_each_session_keeps_the_row_of_the_session_saved_to(board: Board) -> None:
    """Moving the other session's row onto this one would break the unique index, and so refuse everyone's save."""
    main_row = next(row for row in board.pb.drafts.values() if row["person"] == f"person{OLIVIA:09d}")
    ag_row = {**main_row, "id": "draftag00000001", "session": "sessag000000000"}
    board.pb.tables[DRAFT] = {ag_row["id"]: ag_row, **board.pb.drafts}

    resp = board.apply({OLIVIA: "G-10"})

    assert resp.status_code == 200, resp.text
    ((item,),) = board.pb.batches
    assert item["url"].rsplit("/", 1)[-1] == main_row["id"]


def _unenroll(pb: SolverPocketBase, cm_id: int) -> None:
    pb.tables["attendees"][f"attendee{cm_id:07d}"]["status"] = "cancelled"


def _lose_person(pb: SolverPocketBase, cm_id: int) -> None:
    del pb.tables["persons"][f"person{cm_id:09d}"]


@pytest.mark.parametrize(
    ("cabin", "change", "name", "reason"),
    [
        pytest.param("G-11", None, "Tariq Castellanos", "cabin G-11 was not found", id="no-cabin"),
        pytest.param("G-9", _unenroll, "Tariq Castellanos", "not enrolled in this session", id="not-enrolled"),
        pytest.param("G-9", _lose_person, f"Camper {SAMUEL}", "no camper record this season", id="no-person"),
        # AG-8 has a plan for the all-gender session only.
        pytest.param("AG-8", None, "Tariq Castellanos", "cabin AG-8 is not set up for their session", id="no-plan"),
    ],
)
def test_a_camper_it_cannot_place_is_named_and_not_counted(
    board: Board, cabin: str, change: Any, name: str, reason: str
) -> None:
    if change is not None:
        change(board.pb, SAMUEL)

    resp = board.apply({**RESULT, SAMUEL: cabin})

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["applied"] == 2
    assert body["skipped"] == [{"person_cm_id": SAMUEL, "name": name, "reason": reason}]
    assert board.pb.cabin_of(SAMUEL) is None
    assert board.pb.cabin_of(LIAM) == f"bunk{G10:011d}"


def test_a_cabin_with_no_campminder_id_skips_its_campers_by_name(board: Board) -> None:
    board.pb.tables["bunks"][f"bunk{G9:011d}"]["cm_id"] = None

    resp = board.apply({SAMUEL: "G-9"})

    assert resp.json()["skipped"] == [
        {"person_cm_id": SAMUEL, "name": "Tariq Castellanos", "reason": "cabin G-9 was not found"}
    ]
    assert board.pb.batches == []
