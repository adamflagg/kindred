"""The explorer's read and the edit plan, over a real SQLite file (fictional sessions, ids 9100001-9100099).

Builds a bare FastAPI app: importing api.main from a test poisons auth for the whole xdist run."""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import session_lineages
from api.services import metrics_sql_connection
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission

EXPLORER = "/api/session-lineages/explorer"
PLAN = "/api/session-lineages/plan"
VERSION = "2026-12-20 10:00:00.123Z"
LINK = {"action": "link", "year": 2027, "cm_id": 9100002, "target": {"year": 2026, "cm_id": 9100001}}


class Database:
    """A PocketBase file with the two tables, written by one connection and read by the API's own read-only one."""

    def __init__(self, path: Path) -> None:
        self.conn = sqlite3.connect(path)
        self.conn.execute("PRAGMA journal_mode=WAL")  # as PocketBase keeps it; the API's connection is read-only
        self.conn.executescript(
            """CREATE TABLE camp_sessions (year NUMERIC, cm_id NUMERIC, name TEXT, session_type TEXT, start_date TEXT,
                   end_date TEXT, parent_id NUMERIC, retired_at TEXT, cancelled_at TEXT);
               CREATE TABLE session_lineages (year NUMERIC, session_cm_id NUMERIC, lineage_key TEXT, role TEXT,
                   lineage_season NUMERIC DEFAULT 0, note TEXT DEFAULT '', reviewed_name TEXT DEFAULT '', updated TEXT);"""
        )

    def session(self, year: int, cm_id: int, name: str, type_: str = "main", start: str = "06-20") -> None:
        dates = (f"{year}-{start} 00:00:00.000Z", f"{year}-{start[:3]}28 00:00:00.000Z")
        self.conn.execute(
            "INSERT INTO camp_sessions VALUES (?, ?, ?, ?, ?, ?, 0, '', '')", (year, cm_id, name, type_, *dates)
        )
        self.conn.commit()

    def row(self, year: int, cm_id: int, key: str, role: str = "member", season: int = 0, at: str = VERSION) -> None:
        self.conn.execute(
            "INSERT INTO session_lineages VALUES (?, ?, ?, ?, ?, '', '', ?)", (year, cm_id, key, role, season, at)
        )
        self.conn.commit()


@pytest.fixture
def db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Database]:
    monkeypatch.setenv("PB_DATA_DIR", str(tmp_path))
    metrics_sql_connection.close_connection()  # one another test left open reads another file
    database = Database(tmp_path / "data.db")
    yield database
    metrics_sql_connection.close_connection()
    database.conn.close()


def client(*permissions: str, admin: bool = False) -> TestClient:
    user = AuthUser("editor", "editor@example.com", "Editor", [], admin)
    user.permissions = set(permissions)
    app = FastAPI()
    app.include_router(session_lineages.router)
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def plan(body: dict[str, Any]) -> Any:
    response = client(Permission.REGISTRATION_MANAGE).post(PLAN, json=body)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize(("method", "path"), [("get", EXPLORER), ("post", PLAN)])
def test_only_registration_manage_or_an_admin_gets_in(db: Database, method: str, path: str) -> None:
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    body = {"json": LINK} if method == "post" else {}

    def status(who: TestClient) -> int:
        return int(getattr(who, method)(path, **body).status_code)

    assert status(client()) == 403
    assert status(client(Permission.BUNKING_MANAGE)) == 403
    assert status(client(Permission.REGISTRATION_MANAGE)) == 200
    assert status(client(admin=True)) == 200


def test_the_explorer_reads_every_type_and_season(db: Database) -> None:
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100001, "Session A")
    db.session(2027, 9100020, "Class 1", "hebrew")
    body = client(Permission.REGISTRATION_MANAGE).get(EXPLORER).json()
    assert [(row["id"], row["state"], row["prev"]) for row in body["sessions"]] == [
        ("2026:9100001", "to_link", []),
        ("2027:9100001", "linked", ["2026:9100001"]),
    ]
    assert body["untracked"]["2027"] == {"hebrew": 1}
    assert (body["first_season"], body["newest_season"]) == (2022, 2027)


def _go_row_op_fields() -> set[str]:
    """The JSON names of the Go edit route's RowOp and the WireRow it embeds."""
    source = (Path(__file__).resolve().parents[4] / "pocketbase" / "lineage" / "edit.go").read_text()
    structs = [
        re.search(rf"^type {name} struct \{{\n(.*?)^\}}", source, re.MULTILINE | re.DOTALL)
        for name in ("RowOp", "WireRow")
    ]
    assert all(structs)
    return {name for found in structs if found for name in re.findall(r'json:"(\w+)"', found[1])}


def test_a_plan_answers_the_rows_the_go_route_takes(db: Database) -> None:
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    answer = plan(LINK)
    assert answer == {
        "rows": [
            {
                "op": "upsert",
                "year": 2027,
                "session_cm_id": 9100002,
                "lineage_key": "ID:9100001",
                "role": "member",
                "lineage_season": None,
                "note": "",
                "reviewed_name": "Session B",
                "expect": None,
            }
        ],
        "revision": "0:",
        "also_moves": [],
        "price_moves": [],
        "also_reviewed": [],
        "pairs": [[2026, 2027]],
    }
    assert set(answer["rows"][0]) == _go_row_op_fields()


def test_a_plan_that_moves_followers_answers_every_row(db: Database) -> None:
    db.session(2025, 9100001, "Session A")
    db.session(2026, 9100002, "Session B")
    db.session(2027, 9100003, "Session C")
    db.row(2026, 9100002, "SUM:b", at="2026-12-20 10:00:00.001Z")
    db.row(2027, 9100003, "SUM:b", at="2026-12-20 10:00:00.002Z")
    body = {"action": "link", "year": 2026, "cm_id": 9100002, "target": {"year": 2025, "cm_id": 9100001}}
    rows = plan(body)["rows"]
    assert [(row["year"], row["session_cm_id"], row["lineage_key"], row["expect"]) for row in rows] == [
        (2026, 9100002, "ID:9100001", "2026-12-20 10:00:00.001Z"),
        (2027, 9100003, "ID:9100001", "2026-12-20 10:00:00.002Z"),
    ]


def test_a_session_that_becomes_a_part_keeps_its_own_words(db: Database) -> None:
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    answer = plan(LINK)
    assert answer["also_moves"] == [
        {
            "id": "2027:9100001",
            "before": ["2026:9100001"],
            "after": ["2026:9100001"],
            "joins": ["2027:9100002"],
            "words": "Session A (2027) will count together with Session B as parts of one session",
        }
    ]


def test_a_move_may_name_sessions_two_seasons_back(db: Database) -> None:
    db.session(2025, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    db.row(2027, 9100002, "ID:9100001")
    answer = plan({"action": "mark_placeholder", "year": 2025, "cm_id": 9100001})
    assert answer["also_moves"] == [
        {"id": "2027:9100002", "before": ["2025:9100001"], "after": [], "joins": [], "words": ""}
    ]
    assert answer["price_moves"] == [{"id": "2025:9100001", "listed": False}]


def test_an_edit_that_is_already_true_answers_no_rows(db: Database) -> None:
    db.session(2027, 9100002, "Session B")
    assert plan({"action": "clear_marker", "year": 2027, "cm_id": 9100002})["rows"] == []


def test_other_sessions_a_link_reviews_are_named(db: Database) -> None:
    db.session(2026, 9100003, "Quest North", "quest")
    db.session(2027, 9100004, "Teen North", "teen")
    body = {"action": "link", "year": 2027, "cm_id": 9100004, "target": {"year": 2026, "cm_id": 9100003}}
    assert plan(body)["also_reviewed"] == ["2026:9100003"]


def test_a_season_setting_reaches_the_planner(db: Database) -> None:
    db.session(2028, 9100006, "Retreat", "teen", "01-14")
    answer = plan({"action": "set_season", "year": 2028, "cm_id": 9100006, "lineage_season": 2027})
    assert answer["rows"][0]["lineage_season"] == 2027


def test_a_refused_edit_is_422_with_the_words_staff_read(db: Database) -> None:
    db.session(2027, 9100002, "Session B")
    response = client(Permission.REGISTRATION_MANAGE).post(
        PLAN, json={"action": "undo_new", "year": 2027, "cm_id": 9100002}
    )
    assert response.status_code == 422
    assert response.json() == {"detail": "This session is not marked as new."}


def test_the_version_keeps_its_milliseconds(db: Database) -> None:
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    db.row(2027, 9100002, "SUM:b", at=VERSION)
    db.row(2026, 9100001, "ID:9100001", at="2026-12-20 10:00:00.122Z")
    answer = plan(LINK)
    assert answer["revision"] == f"2:{VERSION}"
    assert answer["rows"][0]["expect"] == VERSION


@pytest.mark.parametrize("enabled", ["true", "false"])
def test_both_endpoints_read_sqlite_whatever_the_metrics_switch_says(
    db: Database, monkeypatch: pytest.MonkeyPatch, enabled: str
) -> None:
    monkeypatch.setenv("METRICS_SQL_ENABLED", enabled)
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    db.row(2027, 9100002, "SUM:b", at=VERSION)
    assert plan(LINK)["revision"] == f"1:{VERSION}"
    assert len(client(admin=True).get(EXPLORER).json()["sessions"]) == 2


def test_a_plan_is_never_cached(db: Database) -> None:
    db.session(2026, 9100001, "Session A")
    db.session(2027, 9100002, "Session B")
    first = plan(LINK)
    db.row(2027, 9100002, "SUM:b", at=VERSION)
    second = plan(LINK)
    assert (first["rows"][0]["expect"], second["rows"][0]["expect"]) == (None, VERSION)
    assert (first["revision"], second["revision"]) == ("0:", f"1:{VERSION}")


def test_the_explorer_is_never_cached(db: Database) -> None:
    db.session(2027, 9100002, "Session B")
    who = client(Permission.REGISTRATION_MANAGE)
    with patch("api.dependencies.metrics_cache.set") as stored:
        assert who.get(EXPLORER).json()["sessions"][0]["state"] == "to_link"
        db.row(2027, 9100002, "SUM:b")
        assert who.get(EXPLORER).json()["sessions"][0]["state"] == "new"
    stored.assert_not_called()


@pytest.mark.parametrize(
    "change", [{"action": "rename"}, {"cm_id": 0}, {"year": 27}, {"target": {"year": 2026}}, {"extra": 1}]
)
def test_a_malformed_edit_is_refused_before_the_planner(db: Database, change: dict[str, Any]) -> None:
    with patch("api.routers.session_lineages.plan_edit") as planner:
        assert client(admin=True).post(PLAN, json=LINK | change).status_code == 422
    planner.assert_not_called()
