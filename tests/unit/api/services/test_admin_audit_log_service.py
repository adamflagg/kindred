"""The admin audit log read service (spec 2026-09-26 §6): the filter, the
view-as merge and the person list. PocketBase is faked; the filter string is
asserted as PocketBase will receive it."""

from __future__ import annotations

from datetime import datetime
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.admin_audit_log_lines import _standing_alone, to_entry
from api.services.admin_audit_log_service import AdminAuditLogService, build_filter
from bunking.rbac.permissions import PERMISSION_INFO


def _row(**fields: Any) -> SimpleNamespace:
    base: dict[str, Any] = {
        "id": "r" + str(abs(hash(str(fields))) % 10**14).zfill(14),
        "created": datetime(2026, 9, 25, 16, 20, 7),
        "type": "settings",
        "action": "update",
        "actor_kind": "user",
        "actor_id": "u1",
        "actor_email": "alex.rivera@example.com",
        "actor_name": "Alex Rivera",
        "collection": "",
        "record_id": "",
        "target_label": "",
        "before": None,
        "after": None,
        "fields": "",
        "session_id": "",
        "detail": None,
        "ip": "10.0.20.5",
    }
    base.update(fields)
    return SimpleNamespace(**base)


class FakeCollection:
    def __init__(self, rows: list[SimpleNamespace], stops: list[SimpleNamespace] | None = None) -> None:
        self.rows = rows
        self.stops = stops or []
        self.list_calls: list[tuple[int, int, dict[str, Any]]] = []
        self.full_calls: list[dict[str, Any]] = []

    def get_list(self, page: int, per_page: int, query_params: dict[str, Any]) -> SimpleNamespace:
        self.list_calls.append((page, per_page, query_params))
        return SimpleNamespace(items=self.rows, total_items=42, page=page, per_page=per_page)

    def get_full_list(self, batch: int, query_params: dict[str, Any]) -> list[SimpleNamespace]:
        self.full_calls.append(query_params)
        return self.stops if "view_as_stop" in query_params["filter"] else self.rows


class FakePB:
    def __init__(self, collection: FakeCollection) -> None:
        self._collection = collection

    def collection(self, name: str) -> FakeCollection:
        assert name == "admin_audit_log"
        return self._collection


def test_default_filter_hides_sign_ins_and_view_as_stop_rows() -> None:
    assert build_filter(types=[], actor=None, sign_ins=False) == ("action != 'view_as_stop' && type != 'sign_in'")


def test_the_sign_ins_chip_shows_everything() -> None:
    assert build_filter(types=[], actor=None, sign_ins=True) == "action != 'view_as_stop'"


def test_type_buttons_combine_with_the_sign_ins_chip() -> None:
    assert build_filter(types=["roles", "access"], actor=None, sign_ins=True) == (
        "action != 'view_as_stop' && (type = 'access' || type = 'roles' || type = 'sign_in')"
    )


def test_actor_is_escaped() -> None:
    got = build_filter(types=["settings"], actor='o"brien@example.com', sign_ins=False)
    assert 'actor_email = "o\\"brien@example.com"' in got


def test_to_entry_splits_fields_and_formats_created() -> None:
    entry = to_entry(_row(fields="beds name", before={"beds": 8}, after={"beds": 10}))
    assert entry.fields == ["beds", "name"]
    assert entry.created == "2026-09-25T16:20:07Z"
    assert entry.before == {"beds": 8}


@pytest.mark.asyncio
async def test_list_page_passes_paging_and_newest_first() -> None:
    collection = FakeCollection([_row()])
    page = await AdminAuditLogService(FakePB(collection)).list_page(
        types=[], actor=None, q=None, sign_ins=False, page=3, per_page=15
    )
    assert collection.list_calls[0][:2] == (3, 15)
    assert collection.list_calls[0][2]["sort"] == "-created,-id"
    assert (page.page, page.per_page, page.total) == (3, 15, 42)


@pytest.mark.asyncio
async def test_a_view_as_session_is_one_line_with_its_end() -> None:
    start = _row(type="view_as", action="view_as_start", session_id="sess-0001", detail={"persona": "Registrar"})
    open_start = _row(type="view_as", action="view_as_start", session_id="sess-0002", detail={"persona": "Finance"})
    stop = _row(type="view_as", action="view_as_stop", session_id="sess-0001", created=datetime(2026, 9, 25, 16, 34, 0))
    collection = FakeCollection([start, open_start], stops=[stop])
    page = await AdminAuditLogService(FakePB(collection)).list_page(
        types=[], actor=None, q=None, sign_ins=False, page=1, per_page=10
    )
    by_session = {i.session_id: i for i in page.items}
    assert by_session["sess-0001"].ended == "2026-09-25T16:34:00Z"
    assert by_session["sess-0002"].ended is None  # a closed tab: no end recorded
    assert 'session_id = "sess-0001"' in collection.full_calls[0]["filter"]


class FakeSessions:
    """`camp_sessions`, answering every query with the same rows."""

    def __init__(self, rows: list[SimpleNamespace]) -> None:
        self.rows = rows
        self.calls: list[dict[str, Any]] = []

    def get_full_list(self, batch: int, query_params: dict[str, Any]) -> list[SimpleNamespace]:
        self.calls.append(query_params)
        return self.rows


async def _names(rows: list[SimpleNamespace], sessions: FakeSessions) -> list[str]:
    audit = FakeCollection(rows)
    pb = SimpleNamespace(collection=lambda name: {"admin_audit_log": audit, "camp_sessions": sessions}[name])
    page = await AdminAuditLogService(pb).list_page(types=[], actor=None, q=None, sign_ins=False, page=1, per_page=10)
    return [i.target_label for i in page.items]


@pytest.mark.asyncio
async def test_a_lineage_edit_is_given_its_sessions_name() -> None:
    """The row holds the session's year and id only."""
    edits = [
        _row(action="session_lineage", detail={"edit": "link", "subject": {"year": 2027, "cm_id": 9100002}}),
        _row(action="session_lineage", detail={"edit": "unlink", "subject": {"year": 2026, "cm_id": 9100002}}),
        _row(action="session_lineage", detail={"edit": "link", "subject": {"year": 2027, "cm_id": 9100009}}),
        _row(action="session_lineage", detail=None),
        _row(action="session_lineage", detail={"subject": {"year": "2027 || true", "cm_id": 1}}),
        _row(action="update", target_label="beds"),
    ]
    sessions = FakeSessions(
        [
            SimpleNamespace(year=2027, cm_id=9100002, name="Session B"),
            SimpleNamespace(year=2026, cm_id=9100002, name="Session B Early"),
        ]
    )
    assert await _names(edits, sessions) == ["Session B (2027)", "Session B Early (2026)", "", "", "", "beds"]
    assert [c["filter"] for c in sessions.calls] == [
        "(year = 2026 && cm_id = 9100002) || (year = 2027 && cm_id = 9100002) || (year = 2027 && cm_id = 9100009)"
    ]


@pytest.mark.asyncio
async def test_a_page_without_lineage_edits_reads_no_sessions() -> None:
    sessions = FakeSessions([])
    assert await _names([_row(target_label="beds")], sessions) == ["beds"]
    assert sessions.calls == []


@pytest.mark.asyncio
async def test_a_role_line_comes_with_its_permissions_names() -> None:
    """An admin's own name for a permission, else the code's, each with its area as on the Users page; a code nobody
    knows stays out."""
    role = _row(
        type="roles",
        collection="roles",
        fields="permissions",
        before={"permissions": ["financial_aid.view"]},
        after={"permissions": ["financial_aid.view", "financial_aid.rules", "later.permission"]},
    )
    given = FakeSessions([SimpleNamespace(codename="financial_aid.view", name="Aid details")])
    tables = {"admin_audit_log": FakeCollection([role, _row(target_label="beds")]), "permission_descriptions": given}
    page = await AdminAuditLogService(SimpleNamespace(collection=tables.__getitem__)).list_page(
        types=[], actor=None, q=None, sign_ins=False, page=1, per_page=10
    )
    names = {"financial_aid.view": "Camperships: aid details", "financial_aid.rules": "Camperships: rules and budget"}
    assert [(item.detail or {}).get("permission_names") for item in page.items] == [names, None]


@pytest.mark.asyncio
async def test_a_role_line_from_before_casework_was_one_permission_keeps_both_names() -> None:
    """The two were joined under the view code (ruling 310). A line that holds the old Casework code is from before, so
    each code reads as it did then, whatever an admin calls the joined one now."""
    role = _row(
        type="roles",
        collection="roles",
        fields="permissions",
        before={"permissions": ["financial_aid.view"]},
        after={"permissions": ["financial_aid.view", "financial_aid.casework"]},
    )
    given = FakeSessions([SimpleNamespace(codename="financial_aid.view", name="Work on aid")])
    tables = {"admin_audit_log": FakeCollection([role]), "permission_descriptions": given}
    page = await AdminAuditLogService(SimpleNamespace(collection=tables.__getitem__)).list_page(
        types=[], actor=None, q=None, sign_ins=False, page=1, per_page=10
    )
    names = {"financial_aid.view": "Camperships: family detail", "financial_aid.casework": "Camperships: casework"}
    assert (page.items[0].detail or {}).get("permission_names") == names


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "called"),
    [
        ("financial_aid.view", "Family detail"),
        ("financial_aid.casework", "Casework"),
        ("financial_aid.rules", "Rules and budget"),
    ],
)
async def test_a_reworded_permission_from_before_names_reads_as_it_was_called_then(code: str, called: str) -> None:
    """Such a line holds the code only, and is older than the join (ruling 310)."""
    row = _row(type="roles", collection="permission_descriptions", target_label=code, fields="description")
    page = await AdminAuditLogService(
        SimpleNamespace(collection={"admin_audit_log": FakeCollection([row])}.__getitem__)
    ).list_page(types=[], actor=None, q=None, sign_ins=False, page=1, per_page=10)
    assert (page.items[0].detail or {}).get("called") == called


@pytest.mark.parametrize(
    ("given", "shown"),
    [("Aid details", "aid details"), ("ZIP totals", "ZIP totals"), ("K-12 totals", "k-12 totals"), ("5th", "5th")],
)
def test_a_renamed_permission_reads_as_on_the_users_page(given: str, shown: str) -> None:
    """The same rule as `midSentence` in permissionNames.ts."""
    assert _standing_alone(PERMISSION_INFO["financial_aid.view"], given) == f"Camperships: {shown}"


@pytest.mark.asyncio
async def test_a_stop_from_a_different_actor_does_not_end_the_start() -> None:
    """One admin must not be able to end another admin's preview on screen: a
    stop with the same session_id but a different actor_id leaves the start
    open (matching by session_id alone would let it through)."""
    start = _row(
        type="view_as",
        action="view_as_start",
        session_id="sess-0003",
        actor_id="admin-1",
        detail={"persona": "Registrar"},
    )
    stop = _row(
        type="view_as",
        action="view_as_stop",
        session_id="sess-0003",
        actor_id="admin-2",
        created=datetime(2026, 9, 25, 16, 34, 0),
    )
    collection = FakeCollection([start], stops=[stop])
    page = await AdminAuditLogService(FakePB(collection)).list_page(
        types=[], actor=None, q=None, sign_ins=False, page=1, per_page=10
    )
    assert page.items[0].ended is None


@pytest.mark.asyncio
async def test_actors_are_distinct_newest_name_first_and_sorted() -> None:
    rows = [
        _row(actor_email="jordan.lee@example.com", actor_name="Jordan Lee"),
        _row(actor_email="alex.rivera@example.com", actor_name="Alex Rivera"),
        _row(actor_email="alex.rivera@example.com", actor_name="Alex R."),
        _row(actor_email="owner@example.com", actor_name=""),
    ]
    actors = (await AdminAuditLogService(FakePB(FakeCollection(rows))).list_actors()).actors
    assert [(a.email, a.name) for a in actors] == [
        ("alex.rivera@example.com", "Alex Rivera"),
        ("jordan.lee@example.com", "Jordan Lee"),
        ("owner@example.com", ""),
    ]
