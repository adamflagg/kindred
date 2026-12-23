"""A PocketBase that takes batches, for the lodging services that save through `bunking.pocketbase_batch`.

It runs the real `send_batch` against in-memory tables and does what PocketBase does to a batch: it applies the
requests in order, checks the unique index after each one, and puts everything back if any of them is refused.
So a test can read the rows that are left instead of the calls that were made. `tests/integration/pocketbase/`
runs the same operations against a real one.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable, Iterable, Mapping
from types import SimpleNamespace
from typing import Any

import httpx

type Row = dict[str, Any]

WRITE_INS = "lodging_write_ins"
PUSHES = "lodging_write_in_pushes"
GROUPS = "lodging_friend_groups"
MEMBERS = "lodging_friend_group_members"

# Migrations 1500000176 and 1500000146.
UNIQUE: dict[str, tuple[str, ...]] = {
    WRITE_INS: ("session_cm_id", "year", "unit", "occupant_name"),
    MEMBERS: ("group", "household_cm_id"),
}


class FakeBatchPocketBase:
    def __init__(self, tables: Mapping[str, Iterable[Any]] | None = None) -> None:
        self.tables: dict[str, dict[str, Row]] = {name: {} for name in (WRITE_INS, PUSHES, GROUPS, MEMBERS)}
        for name, rows in (tables or {}).items():
            self.tables[name] = {row.id: dict(vars(row)) for row in rows}
        # Every batch sent, refused ones included, as (method, table, record id, body) per request.
        self.batches: list[list[tuple[str, str, str, Row]]] = []
        # What another staff member does between this save's reads and its batch. Runs before every batch.
        self.before_batch: Callable[[], None] = lambda: None
        # Refuses the request at this position with this status, whatever it is.
        self.refuse_at: tuple[int, int] | None = None
        # The connection drops: no answer at all.
        self.unreachable = False
        self.base_url = "http://pocketbase.test"
        self.auth_store = SimpleNamespace(token="superuser-token")
        self.http_client = httpx.Client(transport=httpx.MockTransport(self._answer))
        self._made = 0

    def rows(self, table: str) -> list[Row]:
        return list(self.tables[table].values())

    def sent(self, method: str, table: str) -> list[tuple[str, Row]]:
        """(record id, body) of every request of this kind, in the order sent."""
        return [
            (record_id, body)
            for batch in self.batches
            for verb, name, record_id, body in batch
            if (verb, name) == (method, table)
        ]

    def _answer(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/batch"
        requests = []
        for item in json.loads(request.content)["requests"]:
            _, _, _, table, _, *record_id = item["url"].split("/")
            requests.append((item["method"], table, record_id[0] if record_id else "", item.get("body") or {}))
        self.batches.append(requests)
        if self.unreachable:
            raise httpx.ReadTimeout("no answer")
        self.before_batch()

        before = copy.deepcopy(self.tables)
        results: list[Row] = []
        for index, sub in enumerate(requests):
            refusal = self._refusal(index, *sub)
            if refusal is not None:
                self.tables = before
                failed = {"code": "batch_request_failed", "message": "Batch request failed.", "response": refusal}
                body = {"status": 400, "message": "Batch transaction failed.", "data": {"requests": {index: failed}}}
                return httpx.Response(400, json=body)
            results.append(self._apply(*sub))
        return httpx.Response(200, json=results)

    def _refusal(self, index: int, method: str, table: str, record_id: str, body: Row) -> Row | None:
        if self.refuse_at is not None and self.refuse_at[0] == index:
            return {"status": self.refuse_at[1], "message": "Something went wrong.", "data": {}}
        if method != "POST":
            if record_id not in self.tables[table]:
                return {"status": 404, "message": "The requested resource wasn't found.", "data": {}}
            return None
        key = UNIQUE.get(table, ())
        if key and any(all(row.get(f) == body[f] for f in key) for row in self.rows(table)):
            errors = {f: {"code": "validation_not_unique", "message": "Value must be unique."} for f in key}
            return {"status": 400, "message": "Failed to create record.", "data": errors}
        if table == MEMBERS and body["group"] not in self.tables[GROUPS]:
            errors = {"group": {"code": "validation_missing_rel_records", "message": "Failed to find the record."}}
            return {"status": 400, "message": "Failed to create record.", "data": errors}
        return None

    def _apply(self, method: str, table: str, record_id: str, body: Row) -> Row:
        if method == "DELETE":
            del self.tables[table][record_id]
            return {"status": 204, "body": None}
        if method == "POST":
            self._made += 1
            record_id = body.get("id") or f"made{self._made:011d}"
            self.tables[table][record_id] = {"id": record_id}
        self.tables[table][record_id].update(body)
        return {"status": 200, "body": self.tables[table][record_id]}
