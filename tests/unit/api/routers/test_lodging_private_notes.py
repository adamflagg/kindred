"""Weekend notes ask for the permission summer's camper notes ask for.

Owner ruling, 2026-12-24 (question 127): what families wrote on a weekend, and
what staff wrote about them, needs `bunking.manage`, "same as all private
summer camper notes". Summer's are `original_bunk_requests` and
`subject_notes`: both listed behind `bunking.manage`. The roster itself, its
names, cabins and counts, stays open to every signed-in user.

The real service runs here, over a PocketBase fake in which every column
families or staff write notes in holds a marked sentence. A caller without the
permission must get a payload with no mark in it, so a marked note that starts
to travel by a new field, or from a new GET, fails without anyone listing it. A
new note column has to be marked in `_tables()` first. CampMinder's cabin text
and the answers picked from a list are not marked: those stay open.
"""

import re
from collections.abc import Generator
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import ALL_PERMISSIONS, Permission

YEAR = 2026
FAMILY_WEEKEND = 1000001
ADULT_WEEKEND = 1000002
HOUSEHOLD = 2000001
PERSON = 1000011
WRITE_IN_KEY = "write-in-1"

# In every sentence below, and in nothing else.
MARK = "PRIVATE-NOTE"


def _note(where: str) -> str:
    return f"{MARK} {where}"


def _child() -> SimpleNamespace:
    return SimpleNamespace(
        id="person_1",
        cm_id=PERSON,
        first_name="Pilar",
        last_name="Birdsong",
        age=9,
        grade=4,
        household="hh_1",
        household_id=HOUSEHOLD,
        year=YEAR,
    )


def _registration_answer(field_cm_id: int, text: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"value_{field_cm_id}",
        value=text,
        person="person_1",
        year=YEAR,
        expand={"person": _child(), "field_definition": SimpleNamespace(cm_id=field_cm_id)},
    )


def _bunking_csv(field: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"csv_{field}", field=field, content=_note(field), year=YEAR, expand={"requester": _child()}
    )


def _write_in(record_id: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=record_id,
        unit="unit_1",
        occupant_name="Tariq Castellanos",
        note=_note("write-in"),
        party_size=2,
        session_cm_id=FAMILY_WEEKEND,
        year=YEAR,
        write_in_key=WRITE_IN_KEY,
    )


def _session(session_cm_id: int, name: str, session_type: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"sess_{session_cm_id}",
        cm_id=session_cm_id,
        name=name,
        session_type=session_type,
        start_date="2026-09-04",
        end_date="2026-09-07",
        year=YEAR,
    )


def _filing(record_id: str, **link: Any) -> SimpleNamespace:
    """A Jotform submission on the adult weekend: a guest's, or a write-in's."""
    return SimpleNamespace(
        **{"person_cm_id": 0, "write_in_key": "", **link},
        id=record_id,
        submission_id=record_id,
        form="form_1",
        session_cm_id=ADULT_WEEKEND,
        submitted_at="2026-08-31 09:00:00",
        jotform_status="ACTIVE",
    )


# The Jotform questions a guest answers in their own words.
JOTFORM_WORDS = {"bunking_request": "21", "accommodation_details": "22", "director_notes": "23"}


def _tables() -> dict[str, list[Any]]:
    """One written-in room on two weekends: a family's, and an adult guest's."""
    from api.services.lodging_rules import FAMILY_CAMP_REQUEST_TEXT_CM_IDS

    return {
        "jotform_forms": [SimpleNamespace(id="form_1", session_cm_id=ADULT_WEEKEND, field_map=JOTFORM_WORDS)],
        "jotform_submissions": [
            _filing("sub_guest", match_status="auto", person_cm_id=PERSON),
            _filing("sub_write_in", match_status="write_in", write_in_key=WRITE_IN_KEY),
        ],
        "jotform_answers": [
            SimpleNamespace(
                submission=submission,
                question_id=question_id,
                answer_text=_note(f"{submission} {role}"),
                answer_json=None,
            )
            for submission in ("sub_guest", "sub_write_in")
            for role, question_id in JOTFORM_WORDS.items()
        ],
        "camp_sessions": [
            _session(FAMILY_WEEKEND, "Family Camp 1", "family"),
            _session(ADULT_WEEKEND, "Adult Weekend 1", "adult"),
        ],
        "households": [
            SimpleNamespace(id="hh_1", cm_id=HOUSEHOLD, mailing_title="The Birdsong Family", greeting="", year=YEAR)
        ],
        "attendees": [
            SimpleNamespace(
                id="att_1",
                person_id=PERSON,
                status_id=2,
                year=YEAR,
                session=f"sess_{FAMILY_WEEKEND}",
                expand={"person": _child()},
            )
        ],
        "family_camp_registrations": [
            SimpleNamespace(
                id="reg_1",
                household="hh_1",
                year=YEAR,
                share_cabin_gate="yes_share",
                wants_with_named=True,
                needs_accommodation=True,
                request_text=_note("joined request"),
                notes=_note("anything else"),
                additional_adults=_note("additional adults"),
                special_occasions=_note("special occasion"),
                arrival_eta=_note("arrival"),
                goals=_note("goals"),
            )
        ],
        "family_camp_medical": [
            SimpleNamespace(
                id="med_1",
                household="hh_1",
                year=YEAR,
                allergy_info=_note("allergy"),
                accommodation_explain=_note("accommodation"),
            )
        ],
        "person_custom_values": [
            _registration_answer(cm_id, _note(label)) for cm_id, label in FAMILY_CAMP_REQUEST_TEXT_CM_IDS.items()
        ],
        "original_bunk_requests": [
            _bunking_csv(field) for field in ("bunk_request_form", "bunking_notes", "internal_notes")
        ],
        "lodging_units": [
            SimpleNamespace(
                id="unit_1",
                code="ridge-a",
                name="Ridge A",
                sleeps=4,
                is_active=True,
                is_confirmed=True,
                inventory_class="family",
                year=YEAR,
            )
        ],
        "lodging_availability": [
            SimpleNamespace(
                id="avail_1",
                unit="unit_1",
                family_available=True,
                note=_note("availability"),
                session_cm_id=FAMILY_WEEKEND,
                year=YEAR,
            )
        ],
        "lodging_write_ins": [_write_in("write_in_live")],
        "lodging_write_ins_draft": [_write_in("write_in_draft")],
    }


def _pb(tables: dict[str, list[Any]]) -> MagicMock:
    """Every read gets the whole table, except that one session's read gets that session."""

    def collection(name: str) -> MagicMock:
        def rows(*_: Any, query_params: dict[str, Any] | None = None, **__: Any) -> list[Any]:
            found = tables.get(name, [])
            asked = re.search(r"\bcm_id = (\d+)", (query_params or {}).get("filter", ""))
            if name == "camp_sessions" and asked:
                return [row for row in found if row.cm_id == int(asked[1])]
            return found

        handle = MagicMock()
        handle.get_full_list.side_effect = rows
        return handle

    client = MagicMock()
    client.collection.side_effect = collection
    return client


def _user(*permissions: str, is_admin: bool = False) -> AuthUser:
    user = AuthUser(
        username="TestStaff",
        email="staff@example.com",
        display_name="Test Staff",
        groups=[],
        is_admin=is_admin,
    )
    user.permissions = set(permissions)
    return user


NO_ROLE = _user()
EVERY_OTHER_PERMISSION = _user(*(ALL_PERMISSIONS - {Permission.BUNKING_MANAGE}))
BUNKING = _user(Permission.BUNKING_MANAGE)
ADMIN = _user(is_admin=True)


@pytest.fixture(autouse=True)
def _reset_lodging_cache() -> Generator[None]:
    from api.dependencies import lodging_cache

    lodging_cache.invalidate_all()
    yield
    lodging_cache.invalidate_all()


def _weekend_routers() -> list[Any]:
    from api.routers.jotform import router as jotform
    from api.routers.lodging import router as lodging
    from api.routers.lodging_friend_groups import router as friend_groups
    from api.routers.subject_notes import router as subject_notes

    return [lodging, friend_groups, jotform, subject_notes]


@contextmanager
def _serving(tables: dict[str, list[Any]]) -> Generator[Any]:
    fake = _pb(tables)
    with (
        patch("api.routers.lodging.pb", fake),
        patch("api.routers.lodging_friend_groups.pb", fake),
        patch("api.routers.jotform.pb", fake),
        patch("api.routers.subject_notes.pb", fake),
    ):

        def build(user: AuthUser) -> TestClient:
            app = FastAPI()
            for router in _weekend_routers():
                app.include_router(router)
            app.dependency_overrides[get_current_user] = lambda: user
            return TestClient(app)

        yield build


@pytest.fixture
def client_for() -> Generator[Any]:
    with _serving(_tables()) as build:
        yield build


@pytest.fixture
def client_for_two_filers() -> Generator[Any]:
    """The adult weekend's write-in stands for two people, with a form each."""
    tables = _tables()
    questions = {
        "housing_accommodation": "24",
        "accommodation_details": "22",
        "cpap": "25",
        "first_name": "31",
        "last_name": "32",
    }
    tables["jotform_forms"] = [SimpleNamespace(id="form_1", session_cm_id=ADULT_WEEKEND, field_map=questions)]
    filers = {"sub_one": ("Tariq", "Castellanos"), "sub_two": ("Pilar", "Birdsong")}
    tables["jotform_submissions"] = [
        _filing(submission, match_status="write_in", write_in_key=WRITE_IN_KEY) for submission in filers
    ]
    tables["jotform_answers"] = [
        SimpleNamespace(submission=submission, question_id=questions[role], answer_text=text, answer_json=None)
        for submission, (first, last) in filers.items()
        for role, text in {
            "housing_accommodation": "Yes",
            "accommodation_details": _note(f"{submission} housing"),
            "cpap": "Yes",
            "first_name": first,
            "last_name": last,
        }.items()
    ]
    with _serving(tables) as build:
        yield build


def _roster(client: TestClient, **params: Any) -> Any:
    response = client.get("/api/lodging/roster", params={"year": YEAR, "session_cm_id": FAMILY_WEEKEND, **params})
    assert response.status_code == 200
    return response.json()


def _marked(value: Any) -> set[str]:
    """Every marked sentence anywhere in a payload."""
    if isinstance(value, dict):
        return {text for item in value.values() for text in _marked(item)}
    if isinstance(value, list):
        return {text for item in value for text in _marked(item)}
    return {value} if isinstance(value, str) and MARK in value else set()


WITHOUT = [pytest.param(NO_ROLE, id="no role"), pytest.param(EVERY_OTHER_PERMISSION, id="every other permission")]
WITH = [pytest.param(BUNKING, id="bunking.manage"), pytest.param(ADMIN, id="admin")]
WEEKENDS = [pytest.param(FAMILY_WEEKEND, id="family"), pytest.param(ADULT_WEEKEND, id="adult")]
BOARDS = [pytest.param({}, id="live"), pytest.param({"scenario": "scn_1"}, id="scenario")]


@pytest.mark.parametrize("weekend", WEEKENDS)
@pytest.mark.parametrize("board", BOARDS)
@pytest.mark.parametrize("user", WITHOUT)
def test_the_roster_leaves_every_note_out_without_the_permission(
    client_for: Any, user: AuthUser, board: dict[str, str], weekend: int
) -> None:
    assert _marked(_roster(client_for(user), session_cm_id=weekend, **board)) == set()


@pytest.mark.parametrize("board", BOARDS)
@pytest.mark.parametrize("user", WITH)
def test_the_roster_carries_every_note_with_it(client_for: Any, user: AuthUser, board: dict[str, str]) -> None:
    """Also what proves the test above has something to find."""
    body = _roster(client_for(user), **board)
    party, unit = body["parties"][0], body["units"][0]
    share = party["share"]

    assert party["arrival_eta"] == _note("arrival")
    assert share["request_text"] == _note("joined request")
    assert share["anything_else"] == _note("anything else")
    assert share["additional_adults"] == _note("additional adults")
    assert share["special_occasions"] == _note("special occasion")
    assert {block["authorship"] for block in share["request_blocks"]} == {"family", "staff"}
    assert unit["reason"] == _note("write-in")
    assert [write_in["note"] for write_in in unit["write_ins"]] == [_note("write-in")]


@pytest.mark.parametrize("board", BOARDS)
@pytest.mark.parametrize("user", WITH)
def test_an_adult_weekend_carries_every_jotform_answer_with_it(
    client_for: Any, user: AuthUser, board: dict[str, str]
) -> None:
    """The guest's and the linked write-in's: the adult half of the control above."""
    body = _roster(client_for(user), session_cm_id=ADULT_WEEKEND, **board)

    assert _marked(body["parties"]) == {_note(f"sub_guest {role}") for role in JOTFORM_WORDS}
    assert _marked(body["units"][0]["write_ins"]) == {
        _note("write-in"),
        *(_note(f"sub_write_in {role}") for role in JOTFORM_WORDS),
    }


@pytest.mark.parametrize("board", BOARDS)
@pytest.mark.parametrize("user", WITH)
def test_each_persons_housing_answers_on_a_write_in_come_with_it(
    client_for_two_filers: Any, user: AuthUser, board: dict[str, str]
) -> None:
    body = _roster(client_for_two_filers(user), session_cm_id=ADULT_WEEKEND, **board)

    [write_in] = body["units"][0]["write_ins"]
    assert [
        (person["name"], person["accommodation"]["answer"], person["accommodation"]["details"], person["cpap"])
        for person in write_in["bunking_request"]["people"]
    ] == [
        ("Tariq Castellanos", "Yes", _note("sub_one housing"), "Yes"),
        ("Pilar Birdsong", "Yes", _note("sub_two housing"), "Yes"),
    ]


@pytest.mark.parametrize("board", BOARDS)
@pytest.mark.parametrize("user", WITHOUT)
def test_no_housing_answer_on_a_write_in_travels_without_it(
    client_for_two_filers: Any, user: AuthUser, board: dict[str, str]
) -> None:
    """The whole filing stays behind: a picked Yes to CPAP carries no mark to look for."""
    body = _roster(client_for_two_filers(user), session_cm_id=ADULT_WEEKEND, **board)

    assert [write_in["bunking_request"] for write_in in body["units"][0]["write_ins"]] == [None]
    assert _marked(body) == set()


def test_the_roster_itself_reads_the_same_without_the_permission(client_for: Any) -> None:
    """Names, cabins, counts, the share answers and the need icons stay open.

    Compared whole rather than field by field: blank the notes in what bunking
    staff get and it must equal what everyone else gets.
    """

    def blank(value: Any) -> Any:
        if isinstance(value, dict):
            return {key: [] if key == "request_blocks" else blank(item) for key, item in value.items()}
        if isinstance(value, list):
            return [blank(item) for item in value]
        return "" if isinstance(value, str) and MARK in value else value

    manager = _roster(client_for(BUNKING))
    assert _marked(manager)

    assert _roster(client_for(NO_ROLE)) == blank(manager)


def _get_paths() -> list[str]:
    return sorted(
        route.path
        for router in _weekend_routers()
        for route in router.routes
        if isinstance(route, APIRoute) and "GET" in (route.methods or ())
    )


@pytest.mark.parametrize("weekend", WEEKENDS)
@pytest.mark.parametrize("path", _get_paths())
def test_no_weekend_read_hands_a_note_to_a_person_with_no_role(client_for: Any, path: str, weekend: int) -> None:
    """Every GET, found from the routers, so a new one is covered on arrival."""
    url = path.format(household_cm_id=HOUSEHOLD, person_cm_id=PERSON)
    response = client_for(NO_ROLE).get(
        url,
        params={
            "year": YEAR,
            "session_cm_id": weekend,
            "scenario": "scn_1",
            "subject_kind": "household",
        },
    )

    assert response.status_code in {200, 403}
    if response.status_code == 200:
        assert _marked(response.json()) == set()
