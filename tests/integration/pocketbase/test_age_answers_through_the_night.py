"""A family can ask for older or younger kids in the form's text and in the dropdown. Both are approved, also when they
ask for the opposite, and what staff then do with them stays (owner, 2027-01-01). These tests run the nights that
follow: the real sync jobs (reconcile_request_lifecycle and the import of the uploaded file) on a real PocketBase, then
the real request processing. Only the AI's reading of the text is made up.

All campers go through the same nights together, one camper for each case, so the nights run once for the whole file.
"""

from __future__ import annotations

import asyncio
import csv
import os
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from itertools import count
from types import SimpleNamespace
from typing import Any

import httpx
import pytest

from tests._env import is_truthy_env
from tests.integration.pocketbase.conftest import ScratchPocketBase, require_binary, running_pocketbase

YEAR, SESSION = 2040, 1000002
FORM, DROPDOWN = "bunk_request_form", "socialize_with"
COLUMNS = {FORM: "Share Bunk With", DROPDOWN: "RetParent-Socializewithbest"}
OLDER, YOUNGER = "Kids their own grade and one grade above", "Kids their own grade and one grade below"
# The sync jobs start only with a CampMinder login. This one is made up, and every address outside this machine, and
# FastAPI's, is one where nothing listens.
NOWHERE = "http://127.0.0.1:9"
SETTINGS = {
    "CAMPMINDER_API_KEY": "made-up",
    "CAMPMINDER_PRIMARY_KEY": "made-up",
    "CAMPMINDER_CLIENT_ID": "1",
    "CAMPMINDER_SEASON_ID": str(YEAR),
    "API_URL": NOWHERE,
    "HTTP_PROXY": NOWHERE,
    "HTTPS_PROXY": NOWHERE,
}


def _wait(until: Callable[[], bool], else_say: str) -> None:
    deadline = time.monotonic() + 60
    while not until():
        assert time.monotonic() < deadline, else_say
        time.sleep(0.05)


class Season:
    """One session of campers, the file with their families' answers, and the staff who work on the requests."""

    def __init__(self, scratch: ScratchPocketBase, routes: Any) -> None:
        self.pb = scratch.pb
        self.routes = routes
        self.file = scratch.database.parent / "bunk_requests" / f"{YEAR}_latest.csv"
        self.file.parent.mkdir(exist_ok=True)
        self.answers: dict[int, dict[str, str]] = {}
        self._cm_ids = count(3000001)
        self._uploaded_at = time.time() - 3600
        self.session = self._create(
            "camp_sessions",
            cm_id=SESSION,
            name="Session 2",
            year=YEAR,
            start_date=f"{YEAR}-07-01",
            end_date=f"{YEAR}-07-20",
            session_type="main",
        )
        password = "made-up-password"
        admin = self._create(
            "users", email="staff@example.com", password=password, passwordConfirm=password, is_admin=True
        )
        # Staff sign in through Pocket ID, which is not here.
        signed_in = httpx.post(
            f"{self.pb.base_url}/api/collections/users/impersonate/{admin}",
            headers={"Authorization": self.pb.auth_store.token},
        )
        log = scratch.database.parents[1] / "serve.log"
        _wait(lambda: "scheduler started" in log.read_text(), "the sync jobs are not ready")
        self._staff = {"Authorization": signed_in.raise_for_status().json()["token"]}

    def _create(self, table: str, **body: Any) -> str:
        return str(self.pb.collection(table).create(body).id)

    def camper(self, **answers: str) -> int:
        cm_id = next(self._cm_ids)
        person = self._create("persons", cm_id=cm_id, year=YEAR, first_name="Pilar", last_name="Birdsong", grade=5)
        self._create(
            "attendees",
            person_id=cm_id,
            person=person,
            session=self.session,
            year=YEAR,
            status="enrolled",
            status_id=2,
        )
        self.answers[cm_id] = {FORM: "", DROPDOWN: "", **answers}
        return cm_id

    def upload(self) -> None:
        with self.file.open("w", newline="") as file:
            writer = csv.writer(file)
            writer.writerow(["PersonID", "Last Name", "First Name", *COLUMNS.values()])
            for cm_id, answers in self.answers.items():
                writer.writerow([cm_id, "Birdsong", "Pilar", *(answers[field] for field in COLUMNS)])
        # The import tells a newer file by its time, in whole seconds.
        self._uploaded_at += 1
        os.utime(self.file, (self._uploaded_at, self._uploaded_at))

    def night(self) -> None:
        """The process phase of the nightly run. Its last job calls FastAPI, which is not there; the processing it
        would have started runs here instead."""
        from tests.unit.sync.bunk_request_processor.test_form_and_dropdown_age import process_requests

        before = self._runs("process_requests")
        httpx.post(
            f"{self.pb.base_url}/api/custom/sync/run-phase",
            params={"year": YEAR, "phase": "process"},
            headers=self._staff,
        ).raise_for_status()
        _wait(lambda: self._runs("process_requests") > before, "the nightly jobs did not end")
        for job in ("reconcile_request_lifecycle", "bunk_requests"):
            runs = {"filter": f"service = '{job}' && year = {YEAR}", "sort": "-started"}
            last: list[Any] = self.pb.collection("sync_runs").get_list(1, 1, runs).items
            assert [(run.status, run.errors_count) for run in last] == [("success", 0)], job
        asyncio.run(process_requests(self.pb, YEAR, SESSION))

    def _runs(self, service: str) -> int:
        found = self.pb.collection("sync_runs").get_list(1, 1, {"filter": f"service = '{service}'"})
        return int(found.total_items)

    def rows(self, cm_id: int) -> list[Any]:
        return list(
            self.pb.collection("bunk_requests").get_full_list(
                query_params={"filter": f"requester_id = {cm_id}", "sort": "created"}
            )
        )

    def seen(self, cm_id: int) -> list[tuple[str, str, str]]:
        """What the review list shows: (question, older or younger, status), without what is merged away."""
        return sorted(
            (r.source_field, r.age_preference_target, r.status) for r in self.rows(cm_id) if not r.merged_into
        )

    def everything(self, cm_id: int) -> list[dict[str, Any]]:
        return [vars(r) for r in self.rows(cm_id)]

    def staff(self, cm_id: int, field: str, status: str) -> None:
        """Approve or Reject, as the review list saves it."""
        row = next(r for r in self.rows(cm_id) if r.source_field == field)
        httpx.patch(
            f"{self.pb.base_url}/api/collections/bunk_requests/records/{row.id}",
            json={"status": status, "staff_touched": True},
            headers=self._staff,
        ).raise_for_status()

    def read_again(self) -> None:
        """What the nightly does to a camper who moved: the answers are read again though no word changed."""
        answers = self.pb.collection("original_bunk_requests")
        for answer in answers.get_full_list():
            answers.update(answer.id, {"processed": ""})

    def merge(self, cm_id: int, keep: str) -> Any:
        rows = self.rows(cm_id)
        body = self.routes.MergeRequestsRequest(
            request_ids=[r.id for r in rows],
            keep_target_from=next(r.id for r in rows if r.source_field == keep),
            final_type="age_preference",
        )
        return asyncio.run(self.routes.merge_requests(body, SimpleNamespace()))

    def split(self, merged: Any) -> None:
        sources = [{"original_request_id": r} for r in merged.merged_request_ids]
        body = self.routes.SplitRequestsRequest.model_validate(
            {"request_id": merged.merged_request_id, "split_sources": sources}
        )
        asyncio.run(self.routes.split_requests(body, SimpleNamespace()))


def _merged_and_approved(season: Season, cm_id: int, keep: str) -> None:
    season.merge(cm_id, keep)
    season.staff(cm_id, keep, "resolved")


STAFF: dict[str, Callable[[Season, int], Any]] = {
    "did nothing": lambda season, cm_id: None,
    "merged": lambda season, cm_id: season.merge(cm_id, FORM),
    "merged to the form's, approved": lambda season, cm_id: _merged_and_approved(season, cm_id, FORM),
    "merged to the dropdown's, approved": lambda season, cm_id: _merged_and_approved(season, cm_id, DROPDOWN),
    "declined the form's": lambda season, cm_id: season.staff(cm_id, FORM, "declined"),
    "declined the dropdown's": lambda season, cm_id: season.staff(cm_id, DROPDOWN, "declined"),
    "approved the form's": lambda season, cm_id: season.staff(cm_id, FORM, "resolved"),
    "approved the dropdown's": lambda season, cm_id: season.staff(cm_id, DROPDOWN, "resolved"),
    "merged and split again": lambda season, cm_id: season.split(season.merge(cm_id, FORM)),
}
# The answer that came a night after the other, if one did.
LATER = {"the same night": None, "the form a night later": FORM, "the dropdown a night later": DROPDOWN}

WORDS = {FORM: "Older kids please", DROPDOWN: YOUNGER}
REWORDED, NOW_YOUNGER = {FORM: "Older kids please, as in past summers"}, {FORM: "Younger kids please"}
NOW_OLDER, EMPTIED, NO_FORM = {DROPDOWN: OLDER}, {DROPDOWN: ""}, {FORM: ""}


def _shown(form: str = "", dropdown: str = "") -> list[tuple[str, str, str]]:
    """("older pending", "younger resolved") as Season.seen gives it."""
    return [(field, *row.split()) for field, row in ((FORM, form), (DROPDOWN, dropdown)) if row]  # type: ignore[misc]


# What staff did, what the family says a while later, and what staff see the next morning. An answer that changed is
# read as a new one and its old request goes, with staff's work on it, as for every kind of request (owner, 2026-12-23).
# The other request keeps what staff did with it. Once the two ask for the same they are one request, the form's.
CHANGED_LATER = [
    ("did nothing", NOW_OLDER, _shown(form="older resolved")),
    ("did nothing", NOW_YOUNGER, _shown(form="younger resolved")),
    ("did nothing", REWORDED, _shown("older resolved", "younger resolved")),
    ("did nothing", EMPTIED, _shown(form="older resolved")),
    ("did nothing", NO_FORM, _shown(dropdown="younger resolved")),
    ("merged to the form's, approved", NOW_OLDER, _shown(form="older resolved")),
    ("merged to the form's, approved", EMPTIED, _shown(form="older resolved")),
    ("merged to the form's, approved", REWORDED, _shown("older resolved", "younger resolved")),
    ("merged to the dropdown's, approved", REWORDED, _shown("older resolved", "younger resolved")),
    ("merged to the dropdown's, approved", NOW_YOUNGER, _shown(form="younger resolved")),
    ("merged to the dropdown's, approved", NOW_OLDER, _shown(form="older resolved")),
    ("declined the form's", NOW_OLDER, _shown("older declined", "older resolved")),
    ("declined the form's", REWORDED, _shown("older resolved", "younger resolved")),
    ("declined the form's", EMPTIED, _shown(form="older declined")),
    ("declined the dropdown's", REWORDED, _shown("older resolved", "younger declined")),
    ("declined the dropdown's", EMPTIED, _shown(form="older resolved")),
    ("approved the form's", NOW_OLDER, _shown(form="older resolved")),
    ("approved the form's", EMPTIED, _shown(form="older resolved")),
    ("approved the dropdown's", REWORDED, _shown("older resolved", "younger resolved")),
    ("approved the dropdown's", NO_FORM, _shown(dropdown="younger resolved")),
]


@dataclass
class Nights:
    """What was stored after each night: of each camper of the first test, and of each row of CHANGED_LATER."""

    as_staff_left_it: dict[tuple[str, str], Any]
    after: dict[str, dict[tuple[str, str], Any]]
    changed: list[tuple[Any, Any]]  # the morning after the family's new answer, and a night later


@pytest.fixture(scope="module")
def nights(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Nights]:
    if is_truthy_env("SKIP_POCKETBASE_TESTS"):
        pytest.skip("SKIP_POCKETBASE_TESTS is set")
    require_binary()
    import bunking  # noqa: F401, I001 -- before any api module, and not at the top: see weekend.py's docstring
    import api.routers.requests as routes

    with (
        running_pocketbase(tmp_path_factory.mktemp("nights"), **SETTINGS) as scratch,
        pytest.MonkeyPatch.context() as patched,
    ):
        patched.setattr(routes, "pb", scratch.pb)
        season = Season(scratch, routes)
        stays = {
            (staff, when): season.camper(**{field: words for field, words in WORDS.items() if field != later})
            for staff in STAFF
            for when, later in LATER.items()
        }
        changes = [season.camper(**WORDS) for _ in CHANGED_LATER]
        season.upload()
        season.night()
        for cm_id in stays.values():
            season.answers[cm_id] = dict(WORDS)
        season.upload()
        season.night()
        for (staff, _), cm_id in stays.items():
            STAFF[staff](season, cm_id)
        for (staff, _, _), cm_id in zip(CHANGED_LATER, changes, strict=True):
            STAFF[staff](season, cm_id)

        def stored() -> dict[tuple[str, str], Any]:
            return {case: season.everything(cm_id) for case, cm_id in stays.items()}

        as_staff_left_it, after = stored(), {}
        season.night()
        after["the first night"] = stored()
        season.night()
        after["the second night"] = stored()
        season.upload()
        season.night()
        after["a new upload of the same words"] = stored()
        season.read_again()
        season.night()
        after["the same words read again"] = stored()

        for (_, answers, _), cm_id in zip(CHANGED_LATER, changes, strict=True):
            season.answers[cm_id] |= answers
        season.upload()
        season.night()
        next_morning = [season.seen(cm_id) for cm_id in changes]
        season.night()
        yield Nights(as_staff_left_it, after, list(zip(next_morning, map(season.seen, changes), strict=True)))


@pytest.mark.parametrize("when", LATER)
@pytest.mark.parametrize("staff", STAFF)
def test_what_staff_did_stays(nights: Nights, staff: str, when: str) -> None:
    left = nights.as_staff_left_it[staff, when]
    assert len(left) == 2
    for night, stored in nights.after.items():
        assert stored[staff, when] == left, night


@pytest.mark.parametrize("when", LATER)
def test_both_are_approved_when_they_disagree(nights: Nights, when: str) -> None:
    rows = nights.as_staff_left_it["did nothing", when]
    assert {(r["source_field"], r["status"], r["disposition_reason"]) for r in rows} == {
        (FORM, "resolved", "directional_preference"),
        (DROPDOWN, "resolved", "directional_preference"),
    }


@pytest.mark.parametrize("case", range(len(CHANGED_LATER)), ids=[f"{c[0]}, then {c[1]}" for c in CHANGED_LATER])
def test_the_family_changes_its_answer_later(nights: Nights, case: int) -> None:
    next_morning, a_night_later = nights.changed[case]
    assert next_morning == sorted(CHANGED_LATER[case][2])
    assert a_night_later == next_morning
