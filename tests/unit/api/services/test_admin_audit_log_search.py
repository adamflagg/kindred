"""The Audit Log's search finds the words on screen (Manage > Audit Log).

tests/fixtures/audit_log_lines.json holds one stored row per kind of line with
the sentence the screen shows for it; auditSentences.test.ts holds the screen
to the same file. PocketBase is faked by a table that evaluates the filter and
sends back only the columns asked for."""

from __future__ import annotations

import asyncio
import json
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.admin_audit_log import AuditLogPage
from api.services import admin_audit_log_lines
from api.services.admin_audit_log_lines import AuditLogLines
from api.services.admin_audit_log_service import AdminAuditLogService
from api.services.admin_audit_log_words import SYNC_NAME, SYNC_PHASE
from tests.fixtures.pb_projection import project

SHARED = json.loads((Path(__file__).parents[3] / "fixtures" / "audit_log_lines.json").read_text())
LINES: list[dict[str, Any]] = SHARED["lines"]

LODGING_TABLES = ("lodging_areas", "lodging_units", "lodging_unit_aliases")

_BLANK: dict[str, Any] = {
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
_CLAUSE = re.compile(r"""([\w.]+) (!=|=|~) (\d+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')""")


def _holds(row: dict[str, Any], clause: re.Match[str]) -> str:
    field, op, literal = clause.groups()
    want = re.sub(r"\\(.)", r"\1", literal[1:-1]) if literal[0] in "\"'" else literal
    have = str(row[field])
    return str(want.lower() in have.lower() if op == "~" else (have == want) is (op == "="))


def _as_the_sdk_reads(row: dict[str, Any]) -> dict[str, Any]:
    """The SDK cuts `created` to the second. PocketBase sorts on the whole of it."""
    return row | {"created": row["created"].replace(microsecond=0)} if "created" in row else row


class FakeTable:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self.rows = rows
        self.calls: list[dict[str, Any]] = []

    def _read(self, query: dict[str, Any]) -> list[SimpleNamespace]:
        self.calls.append(query)
        kept = []
        for row in self.rows:
            said = _CLAUSE.sub(lambda clause, row=row: _holds(row, clause), query.get("filter", "True"))  # type: ignore[misc]
            assert re.fullmatch(r"(True|False|&&|\|\||[ ()])+", said), said
            if eval(said.replace("&&", "and").replace("||", "or")):  # noqa: S307
                kept.append(row)
        for key in reversed(query.get("sort", "").split(",")):
            if key:
                kept.sort(key=lambda row, key=key: row[key.lstrip("-")], reverse=key.startswith("-"))  # type: ignore[misc]
        return [SimpleNamespace(**project(_as_the_sdk_reads(row), query.get("fields"))) for row in kept]

    def get_list(self, page: int, per_page: int, query_params: dict[str, Any]) -> SimpleNamespace:
        rows = self._read(query_params)
        return SimpleNamespace(items=rows[(page - 1) * per_page : page * per_page], total_items=len(rows))

    def get_full_list(self, batch: int, query_params: dict[str, Any]) -> list[SimpleNamespace]:
        return self._read(query_params)


class FakePB:
    def __init__(
        self,
        rows: list[dict[str, Any]],
        sessions: list[dict[str, Any]] | None = None,
        settings: list[dict[str, Any]] | None = None,
        **lodging: list[dict[str, Any]],
    ) -> None:
        self.tables = {
            "admin_audit_log": FakeTable(rows),
            "camp_sessions": FakeTable(sessions or []),
            "config": FakeTable(settings or []),
            "permission_descriptions": FakeTable([]),
            **{name: FakeTable(lodging.get(name, [])) for name in LODGING_TABLES},
        }

    def collection(self, name: str) -> FakeTable:
        return self.tables[name]


def _stored(line: dict[str, Any], row_id: str) -> list[dict[str, Any]]:
    row = _BLANK | SHARED["base"] | line["row"] | {"id": row_id}
    row["created"] = datetime.fromisoformat(row["created"]).replace(tzinfo=None)
    if "ended" not in line:
        return [row]
    stop = row | {"id": f"{row_id}-stop", "action": "view_as_stop", "detail": None}
    stop["created"] = datetime.fromisoformat(line["ended"]).replace(tzinfo=None)
    return [row, stop]


def _whole_log() -> FakePB:
    """Every kind of line in one log, each under its name in the shared file."""
    sessions = {
        (subject["year"], subject["cm_id"]): line["session_name"]
        for line in LINES
        if "session_name" in line
        for subject in [line["row"]["detail"]["subject"]]
    }
    settings = []
    for line in LINES:
        code = line["row"].get("target_label", "")
        if "called" not in line or line["row"].get("collection") != "config":
            continue
        if season := re.fullmatch(r"\w+\.(\d{4})\.(?:session_)?(\d+)", code):
            sessions[(int(season[1]), int(season[2]))] = line["called"]
        elif not re.search(r"\.\d{4}\.", code):
            category, *middle, key = code.split(".")
            metadata = {"friendly_name": line["called"]}
            settings.append(
                {"category": category, "subcategory": ".".join(middle), "config_key": key, "metadata": metadata}
            )
    return FakePB(
        [row for line in LINES for row in _stored(line, line["name"])],
        [{"year": year, "cm_id": cm_id, "name": name} for (year, cm_id), name in sessions.items()],
        settings,
    )


async def _page(pb: FakePB, q: str | None, **asked: Any) -> AuditLogPage:
    state: dict[str, Any] = {"types": [], "actor": None, "sign_ins": True, "page": 1, "per_page": 25} | asked
    return await AdminAuditLogService(pb).list_page(q=q, **state)


async def _found(q: str, pb: FakePB | None = None, **asked: Any) -> list[str]:
    """The names of every line `q` finds, all pages together."""
    pb = pb or _whole_log()
    names: list[str] = []
    for page in range(1, 100):
        got = await _page(pb, q, page=page, **asked)
        names += [item.id for item in got.items]
        if len(names) >= got.total:
            assert len(names) == got.total == len(set(names))
            return names
    raise AssertionError("the pages never reached the total")


def _words_on_screen(line: dict[str, Any]) -> list[str]:
    sentence = line["sentence"]
    for value in line.get("values", []):
        sentence = sentence.replace(value, " ")
    return [word for word in sentence.split() if re.search(r"\w", word)]


@pytest.mark.asyncio
@pytest.mark.parametrize("line", LINES, ids=[line["name"] for line in LINES])
async def test_every_word_of_a_line_finds_it(line: dict[str, Any]) -> None:
    pb = _whole_log()
    words = _words_on_screen(line)
    for typed in [*words, " ".join(words), SHARED["type_labels"][line["row"]["type"]]]:
        assert line["name"] in await _found(typed, pb), typed


@pytest.mark.asyncio
async def test_fee_finds_the_fee_lines_and_nothing_else() -> None:
    wanted = {line["name"] for line in LINES if re.search(r"\bfee\b", line["sentence"])}
    assert set(await _found("fee")) == wanted
    assert set(await _found("infant fee")) == {line["name"] for line in LINES if "infant fee" in line["sentence"]}


@pytest.mark.asyncio
async def test_words_match_in_any_order_and_across_who_and_what() -> None:
    assert await _found("Fee Session 2 cleared") == ["fee cleared"]
    assert await _found("pilar birdsong cleared session 2's fee") == ["fee cleared"]


@pytest.mark.asyncio
async def test_a_number_matches_only_itself() -> None:
    """ "2" is on a Session 2 line, and is not "2027"."""
    assert await _found("weekend status 2") == []
    assert "both weekend fees changed" not in await _found("fee 2")


@pytest.mark.asyncio
async def test_a_time_matches_only_its_own_hour() -> None:
    """The screen writes no leading zero (owner, 2026-12-26), so "1:20" is inside "11:20"."""
    preview = next(line for line in LINES if line["name"] == "an open preview")
    [afternoon], [night] = _stored(preview, "1:20 PM"), _stored(preview, "11:20 PM")
    afternoon |= {"session_id": "a", "created": datetime(2026, 9, 25, 20, 20)}
    night |= {"session_id": "b", "created": datetime(2026, 9, 26, 6, 20)}
    pb = FakePB([afternoon, night])
    assert await _found("1:20 PM", pb) == ["1:20 PM"]
    assert await _found("11:20 PM", pb) == ["11:20 PM"]
    assert await _found("from 1:2", pb) == ["1:20 PM"]  # half typed


@pytest.mark.asyncio
async def test_a_morning_time_does_not_find_the_afternoon() -> None:
    """ "am" is inside every "example.com", so it is looked for right after its clock, not anywhere on the line."""
    preview = next(line for line in LINES if line["name"] == "an open preview")
    [morning], [afternoon] = _stored(preview, "1:20 AM"), _stored(preview, "1:20 PM")
    morning |= {"session_id": "a", "created": datetime(2026, 9, 25, 8, 20)}
    afternoon |= {"session_id": "b", "created": datetime(2026, 9, 25, 20, 20)}
    pb = FakePB([morning, afternoon])
    assert await _found("1:20 AM", pb) == ["1:20 AM"]
    assert await _found("registrar from 1:20 am, (no end", pb) == ["1:20 AM"]
    assert await _found("1:20pm", pb) == ["1:20 PM"]
    assert set(await _found("1:20", pb)) == {"1:20 AM", "1:20 PM"}


@pytest.mark.asyncio
async def test_a_digit_inside_a_record_id_is_not_that_number() -> None:
    """Record ids are random letters and digits, and about one in five holds a digit on its own."""
    fee = next(line for line in LINES if line["name"] == "fee changed")
    [second], [third] = _stored(fee, "second"), _stored(fee, "third")
    pb = FakePB([second, third | {"target_label": "Session 3", "record_id": "kqxwab2cdefghij"}])
    assert await _found("session 2 fee", pb) == ["second"]
    assert await _found("fee kqxwab2cdefghij", pb) == ["third"]


@pytest.mark.asyncio
async def test_the_words_follow_what_the_line_says_happened() -> None:
    assert set(await _found("cleared fee")) == {"fee cleared", "both weekend fees cleared"}
    assert set(await _found("no end recorded")) == {"an open preview", "a preview with no name"}
    assert set(await _found("made admin", types=["access"])) == {"made an admin"}


@pytest.mark.asyncio
async def test_a_role_name_finds_who_was_given_it_and_who_previewed_it() -> None:
    found = set(await _found("Registrar"))
    assert found == {"role given", "role changed", "a whole preview", "an open preview"}


@pytest.mark.asyncio
@pytest.mark.parametrize("value", ["3,200", "3200", "$550", "Mar 15", "2027-03-15", "Walter Ravenscroft", "false"])
async def test_before_and_after_values_are_never_searched(value: str) -> None:
    pb = _whole_log()
    assert await _found(value, pb) == []
    for query in pb.collection("admin_audit_log").calls:
        assert not {"before", "after"} & set(query.get("fields", "before").split(",")), query


@pytest.mark.asyncio
async def test_what_a_preview_was_allowed_to_do_is_not_searched() -> None:
    """The rest of `detail` is not on screen."""
    detail = {"persona": "Finance", "permissions": ["bunking.manage"]}
    line = {"row": {"type": "view_as", "action": "view_as_start", "session_id": "preview-0009", "detail": detail}}
    assert await _found("bunking.manage", FakePB(_stored(line, "preview"))) == []


@pytest.mark.asyncio
async def test_what_search_found_before_it_still_finds() -> None:
    """The stored names, though the screen shows other words for them."""
    assert "fee changed" in await _found("sessiontwo00001")
    assert "fee changed" in await _found("camp_sessions")
    assert "infant fee changed" in await _found("family_rate_infant")
    assert "deadline moved" in await _found("registration.2027.aid_application_deadline")
    assert len(await _found("pilar.birdsong@example.com")) == len(LINES)


@pytest.mark.asyncio
async def test_a_season_setup_line_is_found_by_its_words_and_by_its_code() -> None:
    assert set(await _found("session 2's goal")) >= {"goal changed", "goal set", "goal cleared"}
    assert await _found("lowest grade") == ["grades and Max changed"]
    assert "goal changed" in await _found("budget.2027.session_9100011")
    assert await _found("Adult Aid Form") == ["one job by its route"]


@pytest.mark.asyncio
async def test_a_figure_of_zero_is_a_figure_and_a_grade_of_zero_is_none() -> None:
    """A Max of 0 is an all-gender cabin nobody will sleep in; a grade of 0 is a blank box."""
    line = next(line for line in LINES if line["name"] == "Max set")
    [row] = _stored(line, "row")
    zero = {"before": {"value": {"max_grade": 0}}, "after": {"value": {"max_grade": 5, "capacity_override": 0}}}
    pb = FakePB([row | zero])
    assert await _found("set highest grade", pb) == ["row"]
    assert await _found("set max", pb) == ["row"]
    assert await _found("changed", pb) == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("typed", "name"),
    [
        ("bunk assignments", "one service"),
        ("bunk_assignments", "one service"),
        ("source", "a phase"),
        ("aid-google-form-responses", "one job by its route"),
        ("google form", "one job by its route"),
    ],
)
async def test_a_sync_is_still_found_by_the_name_its_code_gives_it(typed: str, name: str) -> None:
    assert name in await _found(typed)


@pytest.mark.asyncio
@pytest.mark.parametrize(("field", "words"), SHARED["field_words"].items())
async def test_a_field_is_found_by_the_words_on_screen_and_by_its_own_name(field: str, words: str) -> None:
    [row] = _stored(next(line for line in LINES if line["name"] == "permission renamed"), "row")
    assert await _found(words, FakePB([row | {"fields": field}])) == ["row"]
    assert await _found(field, FakePB([row | {"fields": field}])) == ["row"]
    # PB Admin lines show the table's own name.
    assert await _found(words, FakePB([row | {"fields": field, "type": "pb_admin", "detail": None}])) == []


@pytest.mark.asyncio
@pytest.mark.parametrize(("field", "words"), SHARED["lodging_field_words"].items())
async def test_a_lodging_field_is_found_by_the_words_on_screen_and_by_its_own_name(field: str, words: str) -> None:
    [row] = _stored(next(line for line in LINES if line["name"] == "one field of a lodging unit"), "row")
    for fields in (field, f"{field} sleeps"):
        assert await _found(words, FakePB([row | {"fields": fields}])) == ["row"]
        assert await _found(field, FakePB([row | {"fields": fields}])) == ["row"]
    assert await _found(f"ridge a: {words}", FakePB([row | {"fields": field}])) == ["row"]
    if words not in field:
        assert await _found(words, FakePB([row | {"fields": field, "type": "pb_admin"}])) == []


def _lodging(collection: str, before: dict[str, Any], after: dict[str, Any], **more: Any) -> dict[str, Any]:
    line = {"type": "settings", "action": "update", "collection": collection, "fields": " ".join(before)}
    [row] = _stored({"row": line | {"before": before, "after": after} | more}, "row")
    return row


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("row", "names"),
    [
        (
            _lodging("lodging_units", {"area": "area0000000000a"}, {"area": "area0000000000b"}),
            {"area0000000000a": "Ridge", "area0000000000b": "a removed area"},
        ),
        (
            _lodging("lodging_units", {"parent_unit": ""}, {"parent_unit": "unit0000000000a"}),
            {"unit0000000000a": "Ridge A"},
        ),
        (
            _lodging(
                "lodging_unit_aliases",
                {"member_units": ["unit0000000000a", "unit0000000000z"]},
                {"member_units": ["unit0000000000a", "unit0000000000b"]},
            ),
            {"unit0000000000a": "Ridge A", "unit0000000000b": "Ridge B", "unit0000000000z": "a removed unit"},
        ),
        (
            _lodging("lodging_ingest_issues", {"resolved_alias": "alias000000000z"}, {"resolved_alias": ""}),
            {"alias000000000z": "a removed alias"},
        ),
        # A list too long for the log is a note, not an id.
        (_lodging("lodging_unit_aliases", {"member_units": "[truncated: 5000 bytes]"}, {"member_units": []}), None),
        (_lodging("lodging_units", {"sleeps": 4}, {"sleeps": 5}), None),
        # Behind the app a line stays as the table has it.
        (_lodging("lodging_units", {"area": "area0000000000a"}, {"area": ""}, type="pb_admin"), None),
    ],
    ids=["area", "parent", "alias units", "alias of an issue", "cut short", "no id", "PB Admin"],
)
async def test_a_lodging_line_comes_with_the_names_of_the_records_it_holds(
    row: dict[str, Any], names: dict[str, str] | None
) -> None:
    pb = FakePB(
        [row],
        lodging_areas=[{"id": "area0000000000a", "name": "Ridge"}],
        lodging_units=[{"id": "unit0000000000a", "name": "Ridge A"}, {"id": "unit0000000000b", "name": "Ridge B"}],
    )
    [item] = (await _page(pb, None)).items
    assert (item.detail or {}).get("record_names") == names
    if names is None:
        assert not any(pb.tables[name].calls for name in LODGING_TABLES)


@pytest.mark.asyncio
async def test_many_units_stay_inside_pocketbases_filter_limits() -> None:
    units = [{"id": f"unit{n:011}", "name": f"Ridge {n}"} for n in range(250)]
    pb = FakePB(
        [_lodging("lodging_unit_aliases", {"member_units": [unit["id"] for unit in units]}, {"member_units": []})],
        lodging_units=units,
    )
    [item] = (await _page(pb, None)).items
    assert (item.detail or {})["record_names"] == {unit["id"]: unit["name"] for unit in units}
    for query in pb.tables["lodging_units"].calls:
        assert len(query["filter"]) <= 3500
        assert len(_CLAUSE.findall(query["filter"])) <= 200


@pytest.mark.asyncio
async def test_a_setting_that_is_a_switch_says_so() -> None:
    def setting(key: str, control: str) -> dict[str, Any]:
        metadata = {"component_type": control}
        return {"category": "solver", "subcategory": "", "config_key": key, "metadata": metadata}

    line = next(line for line in LINES if line["name"] == "setting changed")
    rows = [_stored(line, key)[0] | {"target_label": f"solver.{key}"} for key in ("auto_apply", "spare_beds", "gone")]
    pb = FakePB(rows, settings=[setting("auto_apply", "toggle"), setting("spare_beds", "number")])
    items = (await _page(pb, None)).items
    assert {item.id: (item.detail or {}).get("on_off") for item in items} == {
        "auto_apply": True,
        "spare_beds": None,
        "gone": None,
    }


@pytest.mark.asyncio
async def test_a_setting_that_left_summer_setup_keeps_its_name() -> None:
    """Migration 1500000305 deleted the rows that held the names of seventeen settings."""
    line = next(line for line in LINES if line["name"] == "setting changed")
    codes = {
        "solver.auto_apply_enabled": ("Auto-Apply Results", True),
        "constraint.level_progression.no_regression_penalty": ("Regression Penalty", None),
        "smart_local_resolution.enabled": ("Enable Smart Name Resolution", True),
    }
    pb = FakePB([_stored(line, code)[0] | {"target_label": code} for code in codes])
    details = {item.id: item.detail or {} for item in (await _page(pb, None)).items}
    assert {code: (held.get("called"), held.get("on_off")) for code, held in details.items()} == codes
    assert [item.id for item in (await _page(pb, "regression penalty")).items] == [
        "constraint.level_progression.no_regression_penalty"
    ]


def test_the_sync_names_are_the_cards_names() -> None:
    assert SHARED["sync_names"] == SYNC_NAME
    assert SHARED["sync_phases"] == SYNC_PHASE


@pytest.mark.asyncio
async def test_a_line_comes_with_the_name_its_code_stands_for() -> None:
    """The page is given it in `detail`; the code stays the line's label."""
    pb = _whole_log()
    lines = {line["name"]: line for line in LINES if "called" in line}
    items = [item for page in range(1, 10) for item in (await _page(pb, None, page=page)).items]
    called = {item.id: (item.detail or {}).get("called") for item in items if item.id in lines}
    assert called == {name: line["called"] for name, line in lines.items()}
    assert {item.target_label for item in items if item.id in lines} == {
        line["row"]["target_label"] for line in lines.values()
    }


@pytest.mark.asyncio
async def test_search_keeps_to_the_other_filters() -> None:
    assert await _found("PocketBase", sign_ins=False) == ["server settings"]
    assert set(await _found("PocketBase", types=["access"], sign_ins=True)) == {"signed in behind the app"}
    assert await _found("fee", actor="somebody.else@example.com") == []


@pytest.mark.asyncio
async def test_search_covers_every_page_newest_first() -> None:
    """The counts are the whole log's, and a page past the end is empty."""
    fee = next(line for line in LINES if line["name"] == "fee changed")
    alias = next(line for line in LINES if line["name"] == "cabin alias removed")
    rows = []
    for n in range(80):
        [row] = _stored(fee if n % 2 else alias, f"row{n:03}")
        rows.append(row | {"created": datetime(2026, 9, 1) + timedelta(hours=n)})
    pb = FakePB(rows)
    first, last, past = [await _page(pb, "fee", page=page, per_page=15) for page in (1, 3, 4)]
    assert [first.total, last.total, past.total] == [40, 40, 40]
    assert [item.id for item in first.items] == [f"row{n:03}" for n in range(79, 49, -2)]
    assert [item.id for item in last.items] == [f"row{n:03}" for n in range(19, 0, -2)]
    assert past.items == []


@pytest.mark.asyncio
async def test_a_found_line_comes_back_whole() -> None:
    """Search reads a few columns; the page still shows them all."""
    pb = _whole_log()
    [item] = (await _page(pb, "session 2 changed fee")).items
    assert (item.before, item.after, item.ip) == ({"price": 3000}, {"price": 3200}, "10.0.20.5")
    [preview] = (await _page(pb, "previewed 14 min")).items
    assert preview.ended == "2026-09-25T16:34:07Z"
    [link] = (await _page(pb, "undid session b")).items
    assert link.target_label == "Session B (2027)"


@pytest.mark.asyncio
async def test_many_linked_sessions_stay_inside_pocketbases_filter_limits() -> None:
    """PocketBase refuses a filter past 200 clauses or 3,500 characters."""
    line = next(line for line in LINES if line["name"] == "session link: link")
    rows, sessions = [], []
    for n in range(250):
        [row] = _stored(line, f"row{n:03}")
        rows.append(row | {"detail": {"edit": "link", "subject": {"year": 2027, "cm_id": 9100000 + n}}})
        sessions.append({"year": 2027, "cm_id": 9100000 + n, "name": f"Weekend {n}"})
    pb = FakePB(rows, sessions)
    assert await _found("linked weekend 249", pb) == ["row249"]
    for table in pb.tables.values():
        for query in table.calls:
            asked = query.get("filter", "")
            assert len(asked) <= 3500
            assert len(_CLAUSE.findall(asked)) <= 200


@pytest.mark.asyncio
async def test_without_a_search_the_log_is_read_a_page_at_a_time() -> None:
    pb = _whole_log()
    page = await _page(pb, "  ")
    assert (len(page.items), page.total) == (25, len(LINES))
    listed = pb.collection("admin_audit_log").calls[0]
    assert "fields" not in listed


def _log_of(count: int) -> list[dict[str, Any]]:
    fee = next(line for line in LINES if line["name"] == "fee changed")
    return [
        row | {"created": datetime(2026, 9, 1) + timedelta(hours=n)}
        for n in range(count)
        for row in _stored(fee, f"row{n:03}")
    ]


async def _search(pb: FakePB, lines: AuditLogLines, q: str = "fee") -> list[str]:
    page = await AdminAuditLogService(pb, lines).list_page(
        types=[], actor=None, q=q, sign_ins=False, page=1, per_page=25
    )
    assert len(page.items) == min(page.total, 25)
    return [item.id for item in page.items]


@pytest.mark.asyncio
async def test_only_the_first_search_reads_the_whole_log(monkeypatch: pytest.MonkeyPatch) -> None:
    """The log only grows, so later searches read its newest rows."""
    monkeypatch.setattr(admin_audit_log_lines, "READ_SIZE", 5)
    pb, lines = FakePB(_log_of(18)), AuditLogLines()
    table = pb.collection("admin_audit_log")

    def reads() -> int:
        return len([call for call in table.calls if call.get("fields") == admin_audit_log_lines.COLUMNS])

    assert len(await _search(pb, lines)) == 18
    assert reads() == 4
    table.rows.append(_log_of(19)[18])
    assert (await _search(pb, lines))[0] == "row018"
    assert reads() == 5


@pytest.mark.asyncio
async def test_a_row_saved_late_is_still_found_in_its_place(monkeypatch: pytest.MonkeyPatch) -> None:
    """A slow save can commit after newer rows were read: the count says one is missing."""
    monkeypatch.setattr(admin_audit_log_lines, "READ_SIZE", 5)
    rows, lines = _log_of(18), AuditLogLines()
    pb = FakePB([*rows[:3], *rows[4:]])
    assert "row003" not in await _search(pb, lines)
    pb.collection("admin_audit_log").rows = rows
    assert await _search(pb, lines) == [f"row{n:03}" for n in range(17, -1, -1)]


@pytest.mark.asyncio
async def test_another_database_replaces_what_was_read() -> None:
    lines = AuditLogLines()
    assert len(await _search(FakePB(_log_of(9)), lines)) == 9
    assert await _search(FakePB(_log_of(2)), lines) == ["row001", "row000"]


@pytest.mark.asyncio
async def test_a_preview_ended_since_the_last_search_reads_as_ended() -> None:
    start, stop = _stored(next(line for line in LINES if line["name"] == "a whole preview"), "preview")
    pb, lines = FakePB([start]), AuditLogLines()
    assert await _search(pb, lines, "no end recorded") == ["preview"]
    pb.collection("admin_audit_log").rows.append(stop)
    assert await _search(pb, lines, "no end recorded") == []
    assert await _search(pb, lines, "for 14 min") == ["preview"]


@pytest.mark.asyncio
async def test_a_stop_by_somebody_else_does_not_end_a_preview() -> None:
    start, stop = _stored(next(line for line in LINES if line["name"] == "a whole preview"), "preview")
    pb = FakePB([start, stop | {"actor_id": "user00000000002"}])
    assert await _search(pb, AuditLogLines(), "no end recorded") == ["preview"]


@pytest.mark.asyncio
async def test_part_of_a_stored_number_still_finds_it() -> None:
    assert "deadline moved" in await _found("registration.202")
    assert "fee changed" in await _found("0000")


@pytest.mark.asyncio
async def test_lines_from_the_same_second_keep_the_logs_order() -> None:
    first, second = _log_of(2)
    at = datetime(2026, 9, 1, 8)
    pb = FakePB(
        [
            first | {"id": "zzz", "created": at + timedelta(milliseconds=100)},
            second | {"id": "aaa", "created": at + timedelta(milliseconds=900)},
        ]
    )
    listed = [item.id for item in (await _page(pb, None)).items]
    assert listed == ["aaa", "zzz"]
    assert await _search(pb, AuditLogLines()) == listed


@pytest.mark.asyncio
async def test_searches_waiting_for_the_first_read_hold_no_thread(monkeypatch: pytest.MonkeyPatch) -> None:
    """The whole API shares the thread pool, and a big log takes seconds to read the first time."""
    pb, lines, go = FakePB(_log_of(3)), AuditLogLines(), threading.Event()
    read = FakeTable.get_list

    def slow(self: FakeTable, *args: Any, **kwargs: Any) -> SimpleNamespace:
        go.wait(10)
        return read(self, *args, **kwargs)

    monkeypatch.setattr(FakeTable, "get_list", slow)
    asyncio.get_running_loop().set_default_executor(ThreadPoolExecutor(2))
    searches = [asyncio.create_task(_search(pb, lines)) for _ in range(3)]
    try:
        await asyncio.sleep(0.05)
        await asyncio.wait_for(asyncio.to_thread(int), 2)
    finally:
        go.set()
        found = await asyncio.gather(*searches)
    assert found == [["row002", "row001", "row000"]] * 3
