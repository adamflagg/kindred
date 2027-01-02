"""Check Bunking reads last year's bunks for the session's campers only (kindred#3198).

`POST /api/validate-bunking` paged the WHOLE prior year of `bunk_assignments`
(2,204 rows, 23 pages on the #3198 bench) on every click, for a level-regression
check that only looks at the session's own campers. `fetch_prior_year_bunking`
reads just those campers' rows.

What must not move: `_validate_level_progression` keeps a camper's LAST prior
row (`prior_bunks[person] = ...` in a loop), so a camper with two rows last year
is compared against whichever came last. The year-wide read walked the
(year, person, session, bunk) unique index, so a camper's rows came in
(session, bunk) order; the narrowed read asks for that order explicitly.
"""

import re
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.bunking_reads import fetch_prior_year_bunking
from bunking.bunking_validator import HistoricalBunkingRecord

PRIOR = 2025


class FakePB:
    """`collection(name).get_full_list(batch=..., query_params=...)`, answered by `answer(name, params)`."""

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.calls: list[tuple[str, dict[str, Any], int | None]] = []

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int | None = None, query_params: dict[str, Any] | None = None) -> list[Any]:
            params = dict(query_params or {})
            self.calls.append((name, params, batch))
            return list(self.answer(name, params))

        return SimpleNamespace(get_full_list=get_full_list)

    def reads_of(self, name: str) -> list[dict[str, Any]]:
        return [params for collection, params, _ in self.calls if collection == name]


def _person(pb_id: str, cm_id: int) -> SimpleNamespace:
    return SimpleNamespace(id=pb_id, cm_id=cm_id)


def _assignment(person: SimpleNamespace, bunk: str | None, session_cm_id: int | None) -> SimpleNamespace:
    expand: dict[str, Any] = {"person": person}
    if bunk is not None:
        expand["bunk"] = SimpleNamespace(name=bunk)
    if session_cm_id is not None:
        expand["session"] = SimpleNamespace(cm_id=session_cm_id)
    return SimpleNamespace(id=f"a-{person.id}-{bunk}", person=person.id, expand=expand)


EMMA = _person("pemma0000000001", 1000001)
LIAM = _person("pliam0000000002", 1000002)
OLIVIA = _person("polivia00000003", 1000003)


def _db(rows: list[SimpleNamespace]) -> FakePB:
    persons = {p.cm_id: p for p in (EMMA, LIAM, OLIVIA)}

    def answer(name: str, params: dict[str, Any]) -> list[Any]:
        if name == "persons":
            return [p for cm, p in persons.items() if f"cm_id = {cm}" in params["filter"]]
        if name == "bunk_assignments":
            return [r for r in rows if f'person = "{r.person}"' in params["filter"]]
        raise AssertionError(f"unexpected read of {name}")

    return FakePB(answer)


@pytest.mark.asyncio
async def test_reads_only_the_given_campers_never_the_whole_year() -> None:
    pb = _db([_assignment(EMMA, "B-5", 1000010), _assignment(LIAM, "G-3", 1000010)])

    history = await fetch_prior_year_bunking(pb, [1000001], PRIOR)

    assert history == [
        HistoricalBunkingRecord(person_cm_id=1000001, bunk_name="B-5", year=PRIOR, session_cm_id=1000010)
    ]
    for params in pb.reads_of("bunk_assignments"):
        assert params["filter"] != f"year = {PRIOR}"
        assert f"year = {PRIOR}" in params["filter"]


@pytest.mark.asyncio
async def test_resolves_last_years_person_rows_then_reads_by_id_without_a_relation_filter() -> None:
    # Persons are year-scoped records: a 2025 assignment points at the camper's
    # 2025 person row, so its id is found first, by CampMinder id and year.
    pb = _db([_assignment(EMMA, "B-5", 1000010)])

    await fetch_prior_year_bunking(pb, [1000001, 1000002], PRIOR)

    (persons_read,) = pb.reads_of("persons")
    assert f"year = {PRIOR}" in persons_read["filter"]
    assert "cm_id = 1000001" in persons_read["filter"]
    assert "cm_id = 1000002" in persons_read["filter"]
    (assignments_read,) = pb.reads_of("bunk_assignments")
    assert 'person = "pemma0000000001"' in assignments_read["filter"]
    assert 'person = "pliam0000000002"' in assignments_read["filter"]
    assert "person.cm_id" not in assignments_read["filter"]
    assert assignments_read["expand"] == "bunk,person,session"


@pytest.mark.asyncio
async def test_keeps_the_year_wide_reads_row_order_for_a_camper() -> None:
    pb = _db([_assignment(EMMA, "B-5", 1000010)])

    await fetch_prior_year_bunking(pb, [1000001], PRIOR)

    (assignments_read,) = pb.reads_of("bunk_assignments")
    assert assignments_read["sort"] == "person,session,bunk,@rowid,id"


@pytest.mark.asyncio
async def test_a_camper_with_two_rows_last_year_keeps_both_in_the_order_read() -> None:
    first, second = _assignment(EMMA, "B-5", 1000010), _assignment(EMMA, "B-7", 1000011)
    pb = _db([first, second])

    history = await fetch_prior_year_bunking(pb, [1000001], PRIOR)

    assert [h.bunk_name for h in history] == ["B-5", "B-7"]


@pytest.mark.asyncio
async def test_rows_without_a_bunk_name_or_person_are_skipped_as_before() -> None:
    no_bunk = _assignment(EMMA, None, 1000010)
    blank_bunk = _assignment(LIAM, "", 1000010)
    no_session = _assignment(OLIVIA, "G-3", None)
    pb = _db([no_bunk, blank_bunk, no_session])

    history = await fetch_prior_year_bunking(pb, [1000001, 1000002, 1000003], PRIOR)

    assert history == [HistoricalBunkingRecord(person_cm_id=1000003, bunk_name="G-3", year=PRIOR, session_cm_id=None)]


@pytest.mark.asyncio
async def test_no_campers_reads_nothing() -> None:
    pb = _db([])

    assert await fetch_prior_year_bunking(pb, [], PRIOR) == []
    assert pb.calls == []


@pytest.mark.asyncio
async def test_campers_new_this_year_read_no_assignments() -> None:
    pb = _db([])

    assert await fetch_prior_year_bunking(pb, [1000099], PRIOR) == []
    assert pb.reads_of("bunk_assignments") == []


@pytest.mark.asyncio
async def test_large_sessions_are_read_in_chunks_that_stay_under_the_filter_limit() -> None:
    many = [_person(f"p{n:014d}", 2000000 + n) for n in range(250)]
    by_cm = {p.cm_id: p for p in many}

    def answer(name: str, params: dict[str, Any]) -> list[Any]:
        if name == "persons":
            return [by_cm[int(cm)] for cm in re.findall(r"cm_id = (\d+)", params["filter"])]
        return []

    pb = FakePB(answer)

    await fetch_prior_year_bunking(pb, list(by_cm), PRIOR)

    assert len(pb.reads_of("persons")) >= 3
    assert len(pb.reads_of("bunk_assignments")) >= 3
    for _, params, batch in pb.calls:
        assert len(params["filter"]) <= 3500  # PocketBase's MaxFilterLength
        assert batch is not None
        assert batch >= 100
