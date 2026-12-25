"""Merging and splitting bunk requests saves everything or nothing, on a real PocketBase.

`tests/unit/api/request_store_fake.py` copies PocketBase's rules; here PocketBase itself checks the unique index, runs
the reciprocity hooks inside the batch, and does the rolling back.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from itertools import count
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException

from tests.integration.pocketbase.conftest import ScratchPocketBase

pytestmark = pytest.mark.asyncio

YEAR = 2025
SESSION = 1000002
TARGET, OTHER_TARGET = 3100001, 3100002
TABLES = ("bunk_requests", "bunk_request_sources")
_campers = count(3000001)


class Camper:
    """One camper's requests, and the two routes pointed at the scratch PocketBase. Each test gets its own."""

    def __init__(self, scratch: ScratchPocketBase, routes: Any) -> None:
        self.scratch = scratch
        self.pb = scratch.pb
        self.routes = routes
        self.cm_id = next(_campers)
        self.person = self.create("persons", cm_id=self.cm_id, year=YEAR, first_name="Pilar", last_name="Birdsong")

    def create(self, table: str, **body: Any) -> str:
        return str(self.pb.collection(table).create(body).id)

    def request(self, source_field: str, request_type: str, target: int = TARGET, **extra: Any) -> str:
        return self.create(
            "bunk_requests",
            requester_id=extra.pop("requester", self.cm_id),
            requestee_id=target,
            request_type=request_type,
            session_id=SESSION,
            year=YEAR,
            source_field=source_field,
            confidence_score=0.9,
            status="resolved",
            **extra,
        )

    def original(self, field: str) -> None:
        self.create("original_bunk_requests", requester=self.person, year=YEAR, field=field, content="as written")

    def row(self, request_id: str) -> Any:
        return self.pb.collection("bunk_requests").get_one(request_id)

    def everything(self) -> dict[str, dict[str, Any]]:
        """Every row in both tables, record ids and timestamps included."""
        return {t: {r.id: vars(r) for r in self.pb.collection(t).get_full_list(batch=500)} for t in TABLES}

    async def merge(self, *request_ids: str, final_type: str) -> Any:
        body = self.routes.MergeRequestsRequest(
            request_ids=list(request_ids), keep_target_from=request_ids[0], final_type=final_type
        )
        return await self.routes.merge_requests(body, SimpleNamespace())

    async def split(self, kept_id: str, *request_ids: str) -> Any:
        sources = [{"original_request_id": r} for r in request_ids]
        body = self.routes.SplitRequestsRequest.model_validate({"request_id": kept_id, "split_sources": sources})
        return await self.routes.split_requests(body, SimpleNamespace())

    @contextmanager
    def refusing(self, event: str, table: str, when: str) -> Iterator[None]:
        """While this is open, the database refuses the one write described."""
        self.scratch.sql(
            f"CREATE TRIGGER scratch_refusal BEFORE {event} ON {table} WHEN {when} "
            "BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"
        )
        try:
            yield
        finally:
            self.scratch.sql("DROP TRIGGER scratch_refusal")


@pytest.fixture
def camper(scratch_pocketbase: ScratchPocketBase, monkeypatch: pytest.MonkeyPatch) -> Camper:
    import api.routers.requests as routes
    import bunking  # noqa: F401 -- before any api module, and not at the top: see weekend.py's docstring

    monkeypatch.setattr(routes, "pb", scratch_pocketbase.pb)
    return Camper(scratch_pocketbase, routes)


async def test_a_merge_with_a_new_type_and_its_split(camper: Camper) -> None:
    for field in ("bunk_request_form", "bunking_notes"):
        camper.original(field)
    kept = camper.request("bunk_request_form", "bunk_with")
    note = camper.request("bunking_notes", "bunk_with", OTHER_TARGET)

    out = await camper.merge(kept, note, final_type="not_bunk_with")

    assert (out.merged_request_id, out.merged_request_ids) == (kept, [note])
    row = camper.row(kept)
    assert (row.request_type, row.staff_touched) == ("not_bunk_with", True)
    assert row.source_fields == ["bunk_request_form", "bunking_notes"]
    assert camper.row(note).merged_into == kept
    links: list[Any] = camper.pb.collection("bunk_request_sources").get_full_list(
        query_params={"filter": f'bunk_request = "{kept}"'}
    )
    assert sorted((r.source_field, r.is_primary) for r in links) == [
        ("bunk_request_form", True),
        ("bunking_notes", False),
    ]

    await camper.split(kept, note)

    assert camper.row(note).merged_into == ""
    assert camper.row(kept).source_fields == ["bunk_request_form"]
    assert camper.row(kept).metadata["merged_from"] == []


async def test_after_its_split_a_staff_note_is_a_staff_note_again(camper: Camper) -> None:
    """The second note is a merged-in one too, so only the kept note's own link says that it was a note."""
    for field in ("bunk_request_form", "bunking_notes"):
        camper.original(field)
    kept = camper.request("bunking_notes", "bunk_with")
    form = camper.request("bunk_request_form", "bunk_with", OTHER_TARGET)
    second = camper.request("bunking_notes", "bunk_with", OTHER_TARGET)
    await camper.merge(kept, form, second, final_type="bunk_with")
    assert camper.row(kept).source_field == "bunk_request_form"

    out = await camper.split(kept, form, second)

    assert out.updated_source_fields == ["bunking_notes"]
    assert (camper.row(kept).source_field, camper.row(kept).source_fields) == ("bunking_notes", ["bunking_notes"])


async def test_a_split_that_would_leave_the_same_request_twice(camper: Camper) -> None:
    kept = camper.request("bunking_notes", "bunk_with")
    form = camper.request("bunk_request_form", "bunk_with", OTHER_TARGET)
    await camper.merge(kept, form, final_type="bunk_with")
    camper.request("bunking_notes", "bunk_with")
    before = camper.everything()

    with pytest.raises(HTTPException) as exc:
        await camper.split(kept, form)

    assert exc.value.status_code == 409
    assert "then split again" in exc.value.detail
    assert camper.everything() == before


async def test_the_request_that_already_says_it_stays(camper: Camper) -> None:
    """The unique index would refuse turning the chosen one into it, merged away or not."""
    chosen = camper.request("bunk_request_form", "bunk_with")
    twin = camper.request("bunk_request_form", "not_bunk_with")

    out = await camper.merge(chosen, twin, final_type="not_bunk_with")

    assert out.merged_request_id == twin
    assert camper.row(twin).merged_into == ""
    assert camper.row(chosen).merged_into == twin


async def test_a_request_outside_the_merge_that_already_says_it(camper: Camper) -> None:
    kept = camper.request("bunk_request_form", "bunk_with")
    note = camper.request("bunking_notes", "bunk_with", OTHER_TARGET)
    camper.request("bunk_request_form", "not_bunk_with")
    before = camper.everything()

    with pytest.raises(HTTPException) as exc:
        await camper.merge(kept, note, final_type="not_bunk_with")

    assert exc.value.status_code == 409
    assert "already has a request" in exc.value.detail
    assert camper.everything() == before


async def test_a_merge_that_fails_part_way_changes_nothing(camper: Camper) -> None:
    """The other camper asks for the same thing back, so a type change also rewrites their row inside the batch."""
    for field in ("bunk_request_form", "bunking_notes"):
        camper.original(field)
    kept = camper.request("bunk_request_form", "bunk_with")
    back = camper.request("bunk_request_form", "bunk_with", camper.cm_id, requester=TARGET)
    note = camper.request("bunking_notes", "bunk_with", OTHER_TARGET)
    assert camper.row(back).is_reciprocal is True
    before = camper.everything()

    refusals = [
        ("UPDATE", "bunk_requests", f"NEW.id = '{note}' AND NEW.merged_into != ''"),
        ("INSERT", "bunk_request_sources", "NEW.source_field = 'bunking_notes'"),
    ]
    for refusal in refusals:
        with camper.refusing(*refusal), pytest.raises(HTTPException):
            await camper.merge(kept, note, final_type="not_bunk_with")
        assert camper.everything() == before

    await camper.merge(kept, note, final_type="not_bunk_with")
    assert camper.row(kept).request_type == "not_bunk_with"
    assert camper.row(back).is_reciprocal is False


async def test_a_split_that_fails_part_way_changes_nothing(camper: Camper) -> None:
    kept = camper.request("bunk_request_form", "bunk_with")
    note = camper.request("bunking_notes", "bunk_with", OTHER_TARGET)
    await camper.merge(kept, note, final_type="bunk_with")
    before = camper.everything()

    refusal = ("UPDATE", "bunk_requests", f"NEW.id = '{note}' AND NEW.merged_into = ''")
    with camper.refusing(*refusal), pytest.raises(HTTPException):
        await camper.split(kept, note)

    assert camper.everything() == before
    await camper.split(kept, note)
    assert camper.row(note).merged_into == ""
