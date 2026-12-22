"""The semantic checker for the session lineage file (spec §5): rows that match no live scope session, two members of
one lineage at one position; plus the length changes by lineage,
which are information, not problems. Fictional sessions and rows (ids 9100001+, "Session A")."""

from __future__ import annotations

import importlib.util
import json
import sqlite3
import sys
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from bunking.session_lineage import LineageRow

SCRIPT = Path(__file__).parents[3] / "scripts" / "check_session_lineages.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_session_lineages", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["check_session_lineages"] = module
    spec.loader.exec_module(module)
    return module


mod = _load()


class S:
    """A session-like object."""

    def __init__(
        self,
        year: int,
        cm_id: int,
        name: str = "Session A",
        session_type: str = "main",
        nights: int = 27,
        retired_at: str = "",
    ) -> None:
        from datetime import date, timedelta

        self.year, self.cm_id, self.name, self.session_type = year, cm_id, name, session_type
        start = date(year, 6, 20)
        self.start_date = start.isoformat()
        self.end_date = (start + timedelta(days=nights)).isoformat()
        self.retired_at = retired_at


def row(year: int, cm_id: int, key: str, role: str = "member", **extra: Any) -> LineageRow:
    return LineageRow(year=year, session_cm_id=cm_id, lineage_key=key, role=role, **extra)


# -- a clean file -----------------------------------------------------------------------------------------------------


def test_a_clean_file_has_no_problems() -> None:
    sessions = [
        S(2025, 9100001),
        S(2026, 9100002, "Session B"),
        S(2026, 9100010, "Weekend 2", "family", nights=2),
    ]
    rows = [
        row(2025, 9100001, "SUM:ALPHA"),
        row(2026, 9100002, "SUM:ALPHA"),
        row(2026, 9100010, "FC:2"),
    ]
    assert mod.check(rows, sessions) == []


# -- a row that matches no session ------------------------------------------------------------------------------------


def test_a_row_for_a_session_that_does_not_exist_is_a_problem() -> None:
    problems = mod.check([row(2026, 9100099, "SUM:ALPHA")], [S(2026, 9100002)])
    assert len(problems) == 1
    assert "9100099" in problems[0]
    assert "2026" in problems[0]
    assert "no session" in problems[0]


def test_a_row_for_the_right_id_in_the_wrong_year_is_a_problem() -> None:
    problems = mod.check([row(2025, 9100002, "SUM:ALPHA")], [S(2026, 9100002)])
    assert len(problems) == 1
    assert "no session" in problems[0]


def test_a_row_for_a_fold_type_session_says_it_is_not_a_lineage_type() -> None:
    problems = mod.check([row(2026, 9100003, "SUM:ALPHA")], [S(2026, 9100003, "Session A Extended", "ag")])
    assert len(problems) == 1
    assert "ag" in problems[0]
    assert "not a lineage type" in problems[0]


@pytest.mark.parametrize("marker", ["placeholder", "duplicate"])
def test_a_marker_row_on_an_out_of_scope_type_is_not_a_problem(marker: str) -> None:
    sessions = [S(2026, 9100003, "Holder", "other")]
    assert mod.check([row(2026, 9100003, "ID:9100003", role=marker)], sessions) == []


@pytest.mark.parametrize("role", ["member", "part"])
def test_a_lineage_row_on_an_out_of_scope_type_is_still_a_problem(role: str) -> None:
    problems = mod.check([row(2026, 9100003, "SUM:ALPHA", role=role)], [S(2026, 9100003, "Holder", "other")])
    assert len(problems) == 1
    assert "not a lineage type" in problems[0]


def test_a_marker_row_for_a_session_that_does_not_exist_is_still_a_problem() -> None:
    problems = mod.check([row(2026, 9100003, "ID:9100003", role="placeholder")], [])
    assert len(problems) == 1
    assert "no session" in problems[0]


def test_a_row_for_a_retired_session_says_it_is_retired() -> None:
    sessions = [S(2026, 9100002, retired_at="2026-09-01 04:00:00.000Z")]
    problems = mod.check([row(2026, 9100002, "SUM:ALPHA")], sessions)
    assert len(problems) == 1
    assert "retired" in problems[0]


@pytest.mark.parametrize("season", [2024, 2026, 2028])
def test_a_lineage_season_other_than_the_year_before_or_after_is_a_problem(season: int) -> None:
    problems = mod.check([row(2026, 9100002, "TEEN:RETREAT", lineage_season=season)], [S(2026, 9100002, "R", "teen")])
    assert len(problems) == 1
    assert "2026" in problems[0]
    assert "9100002" in problems[0]
    assert "lineage_season" in problems[0]


@pytest.mark.parametrize("season", [None, 0, 2025, 2027])
def test_a_blank_or_adjacent_lineage_season_is_fine(season: int | None) -> None:
    assert mod.check([row(2026, 9100002, "TEEN:RETREAT", lineage_season=season)], [S(2026, 9100002, "R", "teen")]) == []


def test_a_row_is_checked_in_every_season_not_only_the_audited_ones() -> None:
    problems = mod.check([row(2019, 9100099, "SUM:ALPHA")], [S(2026, 9100002)])
    assert len(problems) == 1


# -- two members of one lineage at one position -----------------------------------------------------------------------


def test_two_members_of_one_key_at_one_position_is_a_problem() -> None:
    sessions = [S(2026, 9100002), S(2026, 9100003, "Session B")]
    rows = [row(2026, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA")]
    problems = mod.check(rows, sessions)
    assert len(problems) == 1
    assert "SUM:ALPHA" in problems[0]
    assert "9100002" in problems[0]
    assert "9100003" in problems[0]
    assert "2026" in problems[0]


def test_a_member_pair_made_by_inheritance_is_caught_too() -> None:
    """9100002 keeps its id from 2025 (inherits SUM:ALPHA); a row then puts a second session in the same lineage."""
    sessions = [S(2025, 9100002), S(2026, 9100002), S(2026, 9100003, "Session B")]
    rows = [row(2025, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA")]
    problems = mod.check(rows, sessions)
    assert len(problems) == 1
    assert "9100002" in problems[0]
    assert "9100003" in problems[0]


def test_two_parts_at_one_position_are_not_a_problem() -> None:
    sessions = [S(2026, 9100002), S(2026, 9100003, "Session B")]
    rows = [row(2026, 9100002, "TLI:MAIN", "part"), row(2026, 9100003, "TLI:MAIN", "part")]
    assert mod.check(rows, sessions) == []


@pytest.mark.parametrize("shell_role", ["placeholder", "duplicate"])
def test_a_shell_beside_a_member_is_not_a_problem(shell_role: str) -> None:
    sessions = [S(2026, 9100002), S(2026, 9100003, "Session B")]
    rows = [row(2026, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA", shell_role)]
    assert mod.check(rows, sessions) == []


def test_the_same_key_in_two_positions_is_not_a_problem() -> None:
    sessions = [S(2025, 9100002), S(2026, 9100003, "Session B")]
    rows = [row(2025, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA")]
    assert mod.check(rows, sessions) == []


def test_a_lineage_season_that_lands_two_members_on_one_position_is_a_problem() -> None:
    sessions = [S(2025, 9100002), S(2026, 9100003, "Session B")]
    rows = [row(2025, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA", lineage_season=2025)]
    problems = mod.check(rows, sessions)
    assert len(problems) == 1
    assert "2025" in problems[0]


# -- the problem lines ------------------------------------------------------------------------------------------------


def test_problems_come_back_in_a_stable_order() -> None:
    rows = [row(2026, 9100099, "SUM:ZED"), row(2026, 9100050, "SUM:ZED"), row(2026, 9100001, "SUM:ZED")]
    problems = mod.check(rows, [S(2026, 9100002)])
    assert problems == sorted(problems)
    assert len(problems) == 3


# -- length changes (information) -------------------------------------------------------------------------------------


def test_a_lineage_whose_length_changed_is_listed_and_is_not_a_problem() -> None:
    sessions = [S(2025, 9100002, nights=27), S(2026, 9100003, "Session B", nights=13)]
    rows = [row(2025, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA")]
    assert mod.check(rows, sessions) == []
    lines = mod.length_changes(rows, sessions, 2026)
    assert len(lines) == 1
    assert "SUM:ALPHA" in lines[0]
    assert "27" in lines[0]
    assert "13" in lines[0]
    assert "2026" in lines[0]


def test_an_unchanged_length_is_not_listed() -> None:
    sessions = [S(2025, 9100002, nights=27), S(2026, 9100003, "Session B", nights=27)]
    rows = [row(2025, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA")]
    assert mod.length_changes(rows, sessions, 2026) == []


def test_a_season_long_session_within_the_calendar_tolerance_is_not_listed() -> None:
    sessions = [
        S(2025, 9100002, "Season Long", "adult", nights=271),
        S(2026, 9100002, "Season Long", "adult", nights=273),
    ]
    assert mod.length_changes([row(2025, 9100002, "AW:LONG")], sessions, 2026) == []


def test_a_length_change_before_the_audited_seasons_is_not_listed() -> None:
    sessions = [S(2024, 9100002, nights=27), S(2025, 9100002, nights=13)]
    assert mod.length_changes([row(2024, 9100002, "SUM:ALPHA")], sessions, 2026) == []


def test_a_session_with_no_earlier_season_has_no_length_change() -> None:
    assert mod.length_changes([], [S(2026, 9100002)], 2026) == []


def test_parts_compare_as_their_longest_part_and_are_listed_once() -> None:
    sessions = [
        S(2025, 9100002, "Route West", "tli", nights=14),
        S(2025, 9100003, "Route East", "tli", nights=7),
        S(2026, 9100004, "Route One", "tli", nights=10),
        S(2026, 9100005, "Route Two", "tli", nights=10),
    ]
    rows = [
        row(2025, 9100002, "TLI:MAIN", "part"),
        row(2025, 9100003, "TLI:MAIN", "part"),
        row(2026, 9100004, "TLI:MAIN", "part"),
        row(2026, 9100005, "TLI:MAIN", "part"),
    ]
    lines = mod.length_changes(rows, sessions, 2026)
    assert len(lines) == 1
    assert "14" in lines[0]
    assert "10" in lines[0]


def test_a_shell_has_no_length_change() -> None:
    sessions = [S(2025, 9100002, nights=27), S(2026, 9100003, "Session B", nights=13)]
    rows = [row(2025, 9100002, "SUM:ALPHA"), row(2026, 9100003, "SUM:ALPHA", "placeholder")]
    assert mod.length_changes(rows, sessions, 2026) == []


# -- a named key with nothing before it ---------------------------------------------------------------------------------


def test_a_named_key_row_whose_lineage_has_no_prior_is_listed() -> None:
    sessions = [S(2025, 9100002, "Session One"), S(2026, 9100003, "Session A")]
    rows = [row(2026, 9100003, "MAIN:session-a")]
    lines = mod.named_keys_without_prior(rows, sessions, 2026)
    assert len(lines) == 1
    assert "MAIN:session-a" in lines[0]
    assert "9100003" in lines[0]


def test_a_named_key_row_that_pairs_with_an_earlier_session_is_not_listed() -> None:
    sessions = [S(2025, 9100002, "Session One"), S(2026, 9100003, "Session A")]
    rows = [row(2025, 9100002, "MAIN:session-a"), row(2026, 9100003, "MAIN:session-a")]
    assert mod.named_keys_without_prior(rows, sessions, 2026) == []


def test_an_id_key_row_is_never_listed_as_a_named_key_without_a_prior() -> None:
    sessions = [S(2026, 9100003, "Session A")]
    assert mod.named_keys_without_prior([row(2026, 9100003, "ID:9100003")], sessions, 2026) == []


def test_a_named_key_row_before_the_audited_seasons_is_not_listed() -> None:
    sessions = [S(2025, 9100002, "Session One")]
    assert mod.named_keys_without_prior([row(2025, 9100002, "MAIN:session-a")], sessions, 2026) == []


def test_a_shell_row_is_not_listed_as_a_named_key_without_a_prior() -> None:
    sessions = [S(2026, 9100003, "Session A")]
    rows = [row(2026, 9100003, "MAIN:session-a", "placeholder")]
    assert mod.named_keys_without_prior(rows, sessions, 2026) == []


def test_the_command_prints_the_named_key_line_as_information_and_exits_zero(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    db = make_db(tmp_path / "data.db", [S(2025, 9100002, "Session One"), S(2026, 9100003, "Session A")])
    file = make_file(tmp_path / "lineages.json", [file_row(2026, 9100003, "MAIN:session-a")])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 0
    out = capsys.readouterr().out
    assert "INFO     named key without a prior: MAIN:session-a" in out
    assert "0 problems" in out


# -- the command ------------------------------------------------------------------------------------------------------


def make_db(path: Path, sessions: list[S], with_retired_column: bool = True) -> Path:
    conn = sqlite3.connect(path)
    retired = ", retired_at TEXT NOT NULL DEFAULT ''" if with_retired_column else ""
    conn.execute(
        "CREATE TABLE camp_sessions (id TEXT PRIMARY KEY, cm_id INTEGER NOT NULL, name TEXT, session_type TEXT, "
        f"start_date TEXT, end_date TEXT, year INTEGER NOT NULL{retired})"
    )
    for s in sessions:
        values: tuple[Any, ...] = (f"ses_{s.year}_{s.cm_id}", s.cm_id, s.name, s.session_type, s.start_date, s.end_date)
        if with_retired_column:
            conn.execute("INSERT INTO camp_sessions VALUES (?,?,?,?,?,?,?,?)", (*values, s.year, s.retired_at))
        else:
            conn.execute("INSERT INTO camp_sessions VALUES (?,?,?,?,?,?,?)", (*values, s.year))
    conn.commit()
    conn.close()
    return path


def add_rows(db: Path, *rows: LineageRow) -> None:
    """Create `session_lineages` with the migration's columns and insert these rows (an unset season is stored as 0)."""
    conn = sqlite3.connect(db)
    conn.execute(
        "CREATE TABLE session_lineages (id TEXT PRIMARY KEY, year INTEGER NOT NULL, session_cm_id INTEGER NOT NULL, "
        "lineage_key TEXT NOT NULL, role TEXT NOT NULL, lineage_season INTEGER, note TEXT, reviewed_name TEXT)"
    )
    for index, r in enumerate(rows):
        conn.execute(
            "INSERT INTO session_lineages VALUES (?,?,?,?,?,?,?,?)",
            (f"lin_{index}", r.year, r.session_cm_id, r.lineage_key, r.role, r.lineage_season or 0, r.note or "", ""),
        )
    conn.commit()
    conn.close()


def make_file(path: Path, rows: list[dict[str, Any]], **extra: Any) -> Path:
    path.write_text(json.dumps({"format_version": 1, "_notes": ["x"], **extra, "rows": rows}))
    return path


def file_row(year: int, cm_id: int, key: str, **extra: Any) -> dict[str, Any]:
    return {"year": year, "session_cm_id": cm_id, "lineage_key": key, "role": "member", **extra}


@pytest.fixture
def clean(tmp_path: Path) -> tuple[Path, Path]:
    db = make_db(
        tmp_path / "data.db",
        [S(2025, 9100001), S(2026, 9100002, "Session B"), S(2027, 9100002, "Session B")],
    )
    file = make_file(
        tmp_path / "lineages.json", [file_row(2025, 9100001, "SUM:ALPHA"), file_row(2026, 9100002, "SUM:ALPHA")]
    )
    return db, file


def test_a_clean_database_and_file_exit_zero(clean: tuple[Path, Path], capsys: pytest.CaptureFixture[str]) -> None:
    db, file = clean
    assert mod.main(["--db", str(db), "--file", str(file)]) == 0
    assert "0 problems" in capsys.readouterr().out


def test_a_problem_exits_one_and_is_printed(clean: tuple[Path, Path], capsys: pytest.CaptureFixture[str]) -> None:
    db, file = clean
    make_file(file, [file_row(2025, 9100001, "SUM:ALPHA"), file_row(2026, 9100099, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 1
    out = capsys.readouterr().out
    assert "9100099" in out
    assert "1 problem" in out


def _lengthening_db(tmp_path: Path) -> Path:
    """One id kept 2025-2027 whose length changes every season (11, 13, 20 nights)."""
    return make_db(
        tmp_path / "data.db",
        [
            S(2024, 9100001, nights=9),
            S(2025, 9100001, nights=11),
            S(2026, 9100001, nights=13),
            S(2027, 9100001, nights=20),
        ],
    )


def test_the_default_audit_season_is_one_before_the_latest_in_the_database(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    db = _lengthening_db(tmp_path)
    file = make_file(tmp_path / "f.json", [file_row(2024, 9100001, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 0
    out = capsys.readouterr().out
    assert "SUM:ALPHA at 2027" in out  # 2027 >= 2026
    assert "SUM:ALPHA at 2026" in out
    assert "SUM:ALPHA at 2025" not in out  # 2025 < 2026


def test_from_overrides_the_default(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    db = _lengthening_db(tmp_path)
    file = make_file(tmp_path / "f.json", [file_row(2024, 9100001, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file), "--from", "2027"]) == 0
    out = capsys.readouterr().out
    assert "SUM:ALPHA at 2027" in out
    assert "SUM:ALPHA at 2026" not in out


def test_length_changes_are_printed_but_do_not_fail_the_run(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    db = make_db(tmp_path / "data.db", [S(2025, 9100001, nights=27), S(2026, 9100002, "Session B", nights=13)])
    file = make_file(tmp_path / "f.json", [file_row(2025, 9100001, "SUM:ALPHA"), file_row(2026, 9100002, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file), "--from", "2026"]) == 0
    out = capsys.readouterr().out
    assert "SUM:ALPHA" in out
    assert "27" in out
    assert "13" in out
    assert "0 problems" in out


def test_blank_season_and_a_leftover_theme_in_the_file_are_accepted(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    db = make_db(tmp_path / "data.db", [S(2026, 9100010, "W", "family"), S(2026, 9100002)])
    file = make_file(
        tmp_path / "f.json",
        [
            file_row(2026, 9100010, "FC:2", lineage_season=0, theme=""),
            file_row(2026, 9100002, "SUM:ALPHA", lineage_season=None, theme="Theme Red", note=""),
        ],
    )
    assert mod.main(["--db", str(db), "--file", str(file), "--from", "2026"]) == 0  # a theme key is ignored
    assert "0 problems" in capsys.readouterr().out


def test_the_database_is_opened_read_only_and_never_changed(clean: tuple[Path, Path]) -> None:
    db, file = clean
    before = db.read_bytes()
    mod.main(["--db", str(db), "--file", str(file)])
    assert db.read_bytes() == before
    assert sorted(p.name for p in db.parent.iterdir()) == ["data.db", "lineages.json"]  # no -wal, -journal or copy


def test_the_connection_refuses_a_write(clean: tuple[Path, Path]) -> None:
    db, _ = clean
    conn = mod.open_readonly(db)
    try:
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            conn.execute("DELETE FROM camp_sessions")
    finally:
        conn.close()


def test_a_database_path_with_odd_characters_still_opens(tmp_path: Path) -> None:
    odd = tmp_path / "my data #1 ? copy"
    odd.mkdir()
    db = make_db(odd / "data.db", [S(2026, 9100002)])
    file = make_file(tmp_path / "f.json", [file_row(2026, 9100002, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 0


def test_a_missing_database_is_an_error_and_is_not_created(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    file = make_file(tmp_path / "f.json", [file_row(2026, 9100002, "SUM:ALPHA")])
    missing = tmp_path / "nope.db"
    assert mod.main(["--db", str(missing), "--file", str(file)]) == 2
    assert not missing.exists()
    assert "database" in capsys.readouterr().err


def test_a_database_with_no_sessions_is_an_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    db = make_db(tmp_path / "data.db", [])
    file = make_file(tmp_path / "f.json", [file_row(2026, 9100002, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 2
    assert "no sessions" in capsys.readouterr().err


def test_a_database_without_the_retired_column_still_reads(tmp_path: Path) -> None:
    db = make_db(tmp_path / "data.db", [S(2026, 9100002)], with_retired_column=False)
    file = make_file(tmp_path / "f.json", [file_row(2026, 9100002, "SUM:ALPHA")])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 0


@pytest.mark.parametrize("content", ["not json", "[]", '{"format_version": 1}', '{"rows": {}}', '{"rows": []}'])
def test_a_file_that_is_not_a_lineage_file_is_an_error(
    tmp_path: Path, content: str, capsys: pytest.CaptureFixture[str]
) -> None:
    db = make_db(tmp_path / "data.db", [S(2026, 9100002)])
    file = tmp_path / "f.json"
    file.write_text(content)
    assert mod.main(["--db", str(db), "--file", str(file)]) == 2
    assert "file" in capsys.readouterr().err


def test_a_missing_file_is_an_error(clean: tuple[Path, Path], capsys: pytest.CaptureFixture[str]) -> None:
    db, file = clean
    assert mod.main(["--db", str(db), "--file", str(file.with_name("nope.json"))]) == 2
    assert "file" in capsys.readouterr().err


def test_a_row_missing_a_field_names_its_index_and_the_field(
    clean: tuple[Path, Path], capsys: pytest.CaptureFixture[str]
) -> None:
    db, file = clean
    make_file(file, [file_row(2025, 9100001, "SUM:ALPHA"), {"year": 2026, "lineage_key": "SUM:ALPHA"}])
    assert mod.main(["--db", str(db), "--file", str(file)]) == 2
    err = capsys.readouterr().err
    assert "row 1" in err
    assert "session_cm_id" in err


def test_the_checker_opens_no_network_socket(clean: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch) -> None:
    import socket

    def refuse(*args: Any, **kwargs: Any) -> None:
        raise AssertionError("the checker opened a network socket")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    db, file = clean
    assert mod.main(["--db", str(db), "--file", str(file)]) == 0


def test_it_runs_by_file_path_from_any_directory(clean: tuple[Path, Path], tmp_path: Path) -> None:
    """`uv run python scripts/check_session_lineages.py` puts scripts/ on sys.path, not the repo root: the script puts the
    root there itself, or `bunking` fails to import `api`."""
    import subprocess

    db, file = clean
    done = subprocess.run(
        [sys.executable, str(SCRIPT), "--db", str(db), "--file", str(file)],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    assert "0 problems" in done.stdout


# -- reading the database's own rows (no --file) ----------------------------------------------------------------------


def test_with_no_file_the_checker_reads_the_databases_own_rows(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    db = make_db(tmp_path / "data.db", [S(2026, 9100001), S(2027, 9100002, "Session B")])
    add_rows(db, row(2026, 9100001, "SUM:ALPHA"), row(2027, 9100002, "SUM:ALPHA"))
    assert mod.main(["--db", str(db)]) == 0
    assert "0 problems" in capsys.readouterr().out


def test_a_problem_in_the_databases_rows_exits_1(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    db = make_db(tmp_path / "data.db", [S(2027, 9100001)])
    add_rows(db, row(2027, 9100099, "SUM:ALPHA"))
    assert mod.main(["--db", str(db)]) == 1
    assert "no session with that year and id" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("create", "words"), [(False, "no session_lineages table"), (True, "session_lineages is empty")]
)
def test_a_database_without_rows_is_an_input_error_not_a_pass(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], create: bool, words: str
) -> None:
    db = make_db(tmp_path / "data.db", [S(2027, 9100001)])
    if create:
        add_rows(db)
    assert mod.main(["--db", str(db)]) == 2
    assert words in capsys.readouterr().err


def test_a_stored_zero_lineage_season_reads_as_unset(tmp_path: Path) -> None:
    db = make_db(tmp_path / "data.db", [S(2027, 9100001)])
    add_rows(db, row(2027, 9100001, "SUM:ALPHA", lineage_season=0))
    assert mod.read_table_rows(db)[0].lineage_season is None


def test_a_non_numeric_field_in_the_database_is_an_input_error(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    db = make_db(tmp_path / "data.db", [S(2027, 9100001)])
    add_rows(db, row(2027, 9100001, "SUM:ALPHA"))
    conn = sqlite3.connect(db)
    conn.execute("UPDATE session_lineages SET session_cm_id = 'abc'")
    conn.commit()
    conn.close()
    assert mod.main(["--db", str(db)]) == 2
    assert "field session_cm_id is not a number" in capsys.readouterr().err


def test_a_null_season_and_note_in_the_database_read_as_unset_and_blank(tmp_path: Path) -> None:
    db = make_db(tmp_path / "data.db", [S(2027, 9100001)])
    add_rows(db, row(2027, 9100001, "SUM:ALPHA"))
    conn = sqlite3.connect(db)
    conn.execute("UPDATE session_lineages SET lineage_season = NULL, note = NULL")
    conn.commit()
    conn.close()
    found = mod.read_table_rows(db)[0]
    assert (found.lineage_season, found.note) == (None, "")
