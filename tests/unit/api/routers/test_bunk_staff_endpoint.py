"""GET /api/metrics/bunk-staff: who staffed each cabin, for Staff Analysis (owner ruling 262).

People with Staff retention get the names and cabins the page draws and nothing else: the staff records hold pay,
contracts and why somebody left, and stay admin only. Fictional people, sessions and cabins, built in-test.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import metrics
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission
from tests.unit.rbac.permission_personas import (
    PERSONA_EXEC_WITHOUT_FINANCE,
    assert_persona_access,
    assert_requires_permission,
)

YEAR = 2025
URL = f"/api/metrics/bunk-staff?year={YEAR}"
MIGRATIONS = Path(__file__).resolve().parents[4] / "pocketbase" / "pb_migrations"

MAIN = SimpleNamespace(cm_id=9100002, name="Session A", session_type="main", parent_id=0)
ALL_GENDER = SimpleNamespace(cm_id=9100012, name="All-Gender Cabin-Session A", session_type="ag", parent_id=9100002)


def columns(table: str) -> set[str]:
    """Every column the table was created with."""
    (created,) = MIGRATIONS.glob(f"15000000[0-9][0-9]_{table}.js")
    named = set(re.findall(r'\bname: "([a-z0-9_]+)"', created.read_text())) - {table}
    assert len(named) > 10, named  # the premise: the scan finds the columns
    return named


def person(cm_id: int, first: str, last: str, preferred: str = "", retired: str = "") -> SimpleNamespace:
    filled = {name: f"persons-{name}" for name in columns("persons")}
    return SimpleNamespace(
        **filled
        | {
            "cm_id": cm_id,
            "first_name": first,
            "last_name": last,
            "preferred_name": preferred,
            "retired_at": retired,
        }
    )


def staff(pb_id: str, who: SimpleNamespace | None, status: str = "active") -> SimpleNamespace:
    """A whole staff record, every other column filled with a word that must not come out."""
    filled = {name: f"staff-{name}" for name in columns("staff")}
    return SimpleNamespace(**filled | {"person": pb_id, "status": status}, expand={"person": who} if who else {})


def assignment(pb_id: str, session: SimpleNamespace | None, bunk: str | None) -> SimpleNamespace:
    expand: dict[str, Any] = {}
    if session:
        expand["session"] = session
    if bunk:
        expand["bunk"] = SimpleNamespace(name=bunk)
    return SimpleNamespace(person=pb_id, expand=expand)


class FakePB:
    """Answers with whole records whatever `fields` asks, so what comes out is the route's own doing."""

    def __init__(self, **rows: list[Any]) -> None:
        self.rows = rows
        self.asked: list[tuple[str, dict[str, str]]] = []

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int = 100, *, query_params: dict[str, str]) -> list[Any]:
            self.asked.append((name, query_params))
            rows = self.rows.get(name, [])
            if name == "bunk_assignments":
                return [r for r in rows if f'person = "{r.person}"' in query_params["filter"]]
            return rows

        return SimpleNamespace(get_full_list=get_full_list)


PILAR = person(2000001, "Pilar", "Birdsong")
TARIQ = person(2000002, "Tariq", "Castellanos", preferred="Taz", retired="2026-11-03 18:00:00.000Z")


@pytest.fixture
def fake() -> Iterator[FakePB]:
    pb = FakePB(
        staff=[staff("p1", PILAR), staff("p2", TARIQ, status="dismissed"), staff("p3", None)],
        camp_sessions=[MAIN, ALL_GENDER],
        bunk_assignments=[
            assignment("p1", MAIN, "B-3"),
            assignment("p1", MAIN, "B-3"),
            assignment("p2", MAIN, "B-3"),
            assignment("p2", ALL_GENDER, "AG-8"),
            assignment("p1", None, "B-4"),
            assignment("p1", MAIN, None),
            assignment("camper", MAIN, "B-3"),
        ],
    )
    with patch.object(metrics, "pb", pb):
        yield pb


def read(*permissions: str, admin: bool = False) -> dict[str, Any]:
    user = AuthUser(username="u", email="u@example.com", display_name="U", groups=[], is_admin=admin)
    user.permissions = set(permissions)
    app = FastAPI()
    app.include_router(metrics.router)
    app.dependency_overrides[get_current_user] = lambda: user
    response = TestClient(app).get(URL)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def walk(value: Any) -> Iterator[tuple[str, Any]]:
    """Every key with its value, at any depth."""
    if isinstance(value, dict):
        for key, inner in value.items():
            yield key, inner
            yield from walk(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from walk(inner)


def test_only_staff_retention_opens_it(fake: FakePB) -> None:
    assert_requires_permission(metrics.get_bunk_staff, Permission.STAFF_HIRING)
    assert_persona_access(metrics.router, "GET", URL, allowed={PERSONA_EXEC_WITHOUT_FINANCE})


def test_names_who_staffed_each_cabin(fake: FakePB) -> None:
    """An all-gender cabin sits under its session, as the retention figures have it; a camper is nobody's staff."""
    pilar = {"person_id": 2000001, "name": "Pilar Birdsong"}
    taz = {"person_id": 2000002, "name": "Taz Castellanos", "retired_at": "2026-11-03 18:00:00.000Z"}
    assert read(Permission.STAFF_HIRING) == {
        "year": YEAR,
        "cabins": [
            {"session": "Session A", "bunk": "B-3", "staff": [pilar, taz]},
            {"session": "Session A", "bunk": "AG-8", "staff": [taz]},
        ],
    }


def test_a_holder_gets_nothing_else_of_a_staff_record(fake: FakePB) -> None:
    """The whole answer, keys and values: no pay, no contract, and not that somebody was let go."""
    seen = list(walk(read(Permission.STAFF_HIRING)))
    assert {key for key, _ in seen} == {"year", "cabins", "session", "bunk", "staff", "person_id", "name", "retired_at"}
    assert not {key for key, _ in seen} & columns("staff") - {"year", "person_id"}
    words = [str(value) for _, value in seen if not isinstance(value, dict | list)]
    assert [w for w in words if "staff-" in w or "persons-" in w or w in ("active", "dismissed")] == []


def test_an_admin_still_sees_who_left(fake: FakePB) -> None:
    body = read(admin=True)
    assert [s["status"] for s in body["cabins"][0]["staff"]] == ["active", "dismissed"]
    assert "salary" in columns("staff")
    assert not any("staff-" in str(value) for _, value in walk(body) if not isinstance(value, dict | list))


def test_asks_pocketbase_for_the_names_and_nothing_else(fake: FakePB) -> None:
    """Pay is never even read out of the staff table."""
    read(Permission.STAFF_HIRING)
    ((query,),) = [[q for name, q in fake.asked if name == "staff"]]
    assert query["filter"] == f"bunk_staff = true && year = {YEAR}"
    asked = {f for f in query["fields"].split(",") if not f.startswith("expand.")}
    assert asked == {"person", "status"}
    assert all(f"year = {YEAR}" in q["filter"] for _, q in fake.asked)


def test_every_read_is_paged_in_a_fixed_order(fake: FakePB) -> None:
    """The client asks for 100 rows at a time: with no order, a counselor past the first page can be skipped."""
    read(Permission.STAFF_HIRING)
    assert {name: q.get("sort") for name, q in fake.asked} == {
        "staff": "id",
        "camp_sessions": "id",
        "bunk_assignments": "id",
    }


def test_a_season_without_counselors_is_an_empty_list() -> None:
    with patch.object(metrics, "pb", FakePB()):
        assert read(Permission.STAFF_HIRING) == {"year": YEAR, "cabins": []}


def test_a_long_staff_list_is_asked_for_in_parts() -> None:
    """One filter naming every counselor would outgrow an address."""
    everybody = [staff(f"s{n}", person(3000000 + n, "Quiana", "Voss")) for n in range(120)]
    pb = FakePB(
        staff=everybody, camp_sessions=[MAIN], bunk_assignments=[assignment(s.person, MAIN, "G-1") for s in everybody]
    )
    with patch.object(metrics, "pb", pb):
        body = read(Permission.STAFF_HIRING)
    assert len(body["cabins"][0]["staff"]) == 120
    assert max(q["filter"].count("person = ") for name, q in pb.asked if name == "bunk_assignments") <= 50


def test_a_counselors_last_name_typed_into_the_nickname_prints_once() -> None:
    teddy = person(2000003, "Theodore", "Winterbourne", preferred="Teddy Winterbourne")
    pb = FakePB(staff=[staff("p1", teddy)], camp_sessions=[MAIN], bunk_assignments=[assignment("p1", MAIN, "B-3")])
    with patch.object(metrics, "pb", pb):
        (cabin,) = read(Permission.STAFF_HIRING)["cabins"]
    assert [member["name"] for member in cabin["staff"]] == ["Teddy Winterbourne"]
