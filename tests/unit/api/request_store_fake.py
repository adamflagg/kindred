"""Bunk requests in memory, for the merge and split routes: real repositories, a real `send_batch`, a fake PocketBase.

It is `lodging_batch_fake.FakeBatchPocketBase` (all or nothing, in order, unique indexes) with the reads these routes
make and the unique indexes these tables have. So a test reads the rows that are left, not the calls that were made.
`tests/integration/pocketbase/test_request_saves_are_atomic.py` runs the same operations against a real one.
"""

from __future__ import annotations

import copy
import re
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.errors import ClientResponseError

import api.routers.requests as requests_router
from bunking.auth_middleware import AuthUser, get_current_user
from tests.unit.api.services.lodging_batch_fake import FakeBatchPocketBase, Row

REQUESTS = "bunk_requests"
LINKS = "bunk_request_sources"
ORIGINALS = "original_bunk_requests"
PEOPLE = "persons"

# Migrations 1500000018 and 1500000026. A merged-away row still holds its place in the first one.
UNIQUE: dict[str, tuple[str, ...]] = {
    REQUESTS: ("requester_id", "requestee_id", "request_type", "year", "session_id", "source_field"),
    LINKS: ("bunk_request", "original_request"),
}

REQUESTER = 12345
TARGET = 67890
OTHER_TARGET = 67891
SESSION = 1000002
YEAR = 2025

_TERM = re.compile(r"""^(\w+) = (?:"([^"]*)"|(-?\d+))$""")


def record_id(name: str) -> str:
    """A 15-character record id that still reads as its name."""
    return name.ljust(15, "0")


class _Collection:
    def __init__(self, store: FakeRequestStore, table: str) -> None:
        self._store = store
        self._table = table

    def _matching(self, query_params: dict[str, Any] | None) -> list[SimpleNamespace]:
        rows = self._store.rows(self._table)
        for term in filter(None, (query_params or {}).get("filter", "").split(" && ")):
            match = _TERM.match(term)
            assert match, f"the fake cannot read this filter: {term}"
            name, text, number = match.groups()
            wanted: Any = text if number is None else int(number)
            rows = [row for row in rows if row.get(name) == wanted]
        return [SimpleNamespace(**copy.deepcopy(row)) for row in rows]

    def _reachable(self) -> None:
        if self._table in self._store.unreadable:
            raise ClientResponseError("unavailable", status=503, data={})

    def get_one(self, row_id: str) -> SimpleNamespace:
        self._reachable()
        row = self._store.tables[self._table].get(row_id)
        if row is None:
            raise ClientResponseError("not found", status=404, data={})
        return SimpleNamespace(**copy.deepcopy(row))

    def get_list(self, page: int = 1, per_page: int = 30, query_params: dict[str, Any] | None = None) -> Any:
        self._reachable()
        found = self._matching(query_params)
        return SimpleNamespace(items=found[(page - 1) * per_page : page * per_page], total_items=len(found))

    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[SimpleNamespace]:
        self._reachable()
        return self._matching(query_params)


class FakeRequestStore(FakeBatchPocketBase):
    def __init__(self) -> None:
        super().__init__()
        self.tables = {name: {} for name in (REQUESTS, LINKS, ORIGINALS, PEOPLE)}
        # Tables whose reads fail.
        self.unreadable: set[str] = set()

    def collection(self, name: str) -> _Collection:
        return _Collection(self, name)

    def _refusal(self, index: int, method: str, table: str, record_id: str, body: Row) -> Row | None:
        refusal = super()._refusal(index, method, table, record_id, body)
        if refusal is not None or method == "DELETE":
            return refusal
        fields = UNIQUE[table]
        saved = {**self.tables[table].get(record_id, {}), **body}
        if any(row["id"] != record_id and all(row[f] == saved[f] for f in fields) for row in self.rows(table)):
            errors = {f: {"code": "validation_not_unique", "message": "Value must be unique."} for f in fields}
            return {"status": 400, "message": "Failed to update record.", "data": errors}
        return None

    # -- what a test puts in, and reads back ----------------------------------------------------------------------

    def request(self, name: str, source_field: str, request_type: str = "bunk_with", **extra: Any) -> str:
        """A live, resolved request from REQUESTER about TARGET, with a source link to its own original."""
        row_id = record_id(name)
        linked = extra.pop("linked", True)
        self.tables[REQUESTS][row_id] = {
            "id": row_id,
            "requester_id": REQUESTER,
            "requestee_id": TARGET,
            "request_type": request_type,
            "session_id": SESSION,
            "year": YEAR,
            "source_field": source_field,
            "source_fields": None,
            "confidence_score": 0.9,
            "csv_position": 1,
            "is_first_requested": False,
            "priority_keyword_detected": False,
            "status": "resolved",
            "metadata": {},
            "merged_into": "",
            "staff_touched": False,
            **extra,
        }
        if linked:
            self.link(row_id, self.original(source_field), source_field, is_primary=True)
        return row_id

    def original(self, field: str) -> str:
        """What the family or staff wrote in ``field`` about REQUESTER, made once."""
        self.tables[PEOPLE].setdefault("person", {"id": "person", "cm_id": REQUESTER, "year": YEAR})
        original_id = record_id("o" + field.replace("_", ""))[:15]
        self.tables[ORIGINALS].setdefault(original_id, {"id": original_id, "requester": "person", "field": field})
        return original_id

    def link(self, request_id: str, original_id: str, source_field: str, *, is_primary: bool) -> None:
        link_id = f"link{len(self.tables[LINKS]):011d}"
        self.tables[LINKS][link_id] = {
            "id": link_id,
            "bunk_request": request_id,
            "original_request": original_id,
            "source_field": source_field,
            "is_primary": is_primary,
            "parse_notes": f"notes on {source_field}",
        }

    def row(self, row_id: str) -> Row:
        return self.tables[REQUESTS][row_id]

    def live(self) -> list[str]:
        """The ids of the requests staff see and the solver obeys."""
        return [row["id"] for row in self.rows(REQUESTS) if not row["merged_into"]]

    def links_of(self, request_id: str) -> list[tuple[str, bool]]:
        """(source field, is primary) of every original behind a request."""
        return sorted((r["source_field"], r["is_primary"]) for r in self.rows(LINKS) if r["bunk_request"] == request_id)

    def everything(self) -> dict[str, dict[str, Row]]:
        return copy.deepcopy(self.tables)


def client_for(store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """The requests router over ``store``, signed in as an admin."""
    monkeypatch.setattr(requests_router, "pb", store)
    app = FastAPI()
    app.include_router(requests_router.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="TestAdmin", email="test@example.com", display_name="Test Admin", groups=["admin"], is_admin=True
    )
    return TestClient(app)


def merge(client: TestClient, *request_ids: str, final_type: str = "bunk_with", keep: str | None = None) -> Any:
    """Merge the requests, keeping the first one's target unless told otherwise."""
    body = {"request_ids": list(request_ids), "keep_target_from": keep or request_ids[0], "final_type": final_type}
    return client.post("/api/requests/merge", json=body)


def split(client: TestClient, kept_id: str, *absorbed_ids: str) -> Any:
    sources = [{"original_request_id": r, "new_type": "bunk_with", "new_target_id": None} for r in absorbed_ids]
    return client.post("/api/requests/split", json={"request_id": kept_id, "split_sources": sources})
