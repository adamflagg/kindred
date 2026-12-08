"""The backfill checker: recompute payers and 2017 fund terms from the old fields and compare to the DB."""

import sqlite3
from pathlib import Path

import pytest

from scripts.financial_aid.check_who_pays_backfill import check_db, main

T1 = "2026-01-01 00:00:00.000Z"
T2 = "2026-02-01 00:00:00.000Z"
T3 = "2026-03-01 00:00:00.000Z"


def build_db(path: Path, *, break_it: str = "") -> Path:
    con = sqlite3.connect(path)
    con.executescript(
        """
        CREATE TABLE aid_sources (id TEXT, description_key TEXT, funder_type TEXT, counts_as_aid BOOLEAN,
            grantor_key TEXT, implied_program_families JSON, incentive BOOLEAN, source_family TEXT,
            payer TEXT, decided_at TEXT, updated TEXT);
        CREATE TABLE aid_grantors (id TEXT, key TEXT, pays_after_camp_aid BOOLEAN, updated TEXT);
        CREATE TABLE aid_fund_terms (fund_key TEXT, year INT, side TEXT, by_request BOOLEAN,
            program_families JSON, incentive BOOLEAN, pays_after_camp_aid BOOLEAN, aid_form_question TEXT,
            changed_at TEXT);
        """
    )
    src = [
        ("a1", "camp_grant", "camp", 1, "", "[]", 0, "", "own_aid", T1, T1),
        ("a2", "camp_marker", "camp", 0, "", "[]", 0, "", "not_aid", T2, T2),
        ("a3", "fund_a_line", "outside", 1, "community_fund_a", '["alpha","beta"]', 0, "", "community_fund_a", T1, T1),
        ("a4", "fund_a_other", "outside", 1, "community_fund_a", "[]", 0, "", "community_fund_a", T3, T3),
        (
            "a5",
            "fund_b_line",
            "incentive",
            1,
            "community_fund_b",
            '["gamma"]',
            1,
            "one_happy_camper",
            "community_fund_b",
            T1,
            T1,
        ),
        ("a6", "unk", "unknown", 1, "", "null", 0, "", "", T2, T2),
    ]
    con.executemany("INSERT INTO aid_sources VALUES (?,?,?,?,?,?,?,?,?,?,?)", src)
    con.executemany(
        "INSERT INTO aid_grantors VALUES (?,?,?,?)",
        [("g1", "community_fund_a", 0, T2), ("g2", "community_fund_b", 1, T3), ("g3", "own_aid", 0, T1)],
    )
    terms = [
        ("own_aid", 2017, "camp", 1, "[]", 0, 0, "", T1),
        ("community_fund_a", 2017, "outside", 0, '["alpha","beta"]', 0, 0, "", T2),
        ("community_fund_b", 2017, "outside", 0, '["gamma"]', 1, 1, "one_happy_camper", T3),
    ]
    con.executemany("INSERT INTO aid_fund_terms VALUES (?,?,?,?,?,?,?,?,?)", terms)
    if break_it == "payer":
        con.execute("UPDATE aid_sources SET payer = 'not_aid' WHERE description_key = 'fund_a_line'")
    if break_it == "terms":
        con.execute("UPDATE aid_fund_terms SET side = 'camp' WHERE fund_key = 'community_fund_b'")
    if break_it == "missing_terms":
        con.execute("DELETE FROM aid_fund_terms WHERE fund_key = 'community_fund_a'")
    if break_it == "decided":
        con.execute("UPDATE aid_sources SET decided_at = '' WHERE description_key = 'unk'")
    if break_it == "repeated_family":
        con.execute(
            'UPDATE aid_sources SET implied_program_families = \'["beta","alpha","beta"]\' WHERE description_key = \'fund_a_other\''
        )
    if break_it == "stop":
        con.execute("UPDATE aid_sources SET grantor_key = '' WHERE description_key = 'fund_a_line'")
    con.commit()
    con.close()
    return path


def test_clean_db_has_no_mismatches(tmp_path: Path) -> None:
    assert check_db(build_db(tmp_path / "a.db")) == []


@pytest.mark.parametrize("kind", ["payer", "terms", "missing_terms", "decided", "stop"])
def test_each_kind_of_drift_is_reported(tmp_path: Path, kind: str) -> None:
    assert check_db(build_db(tmp_path / "a.db", break_it=kind))


def test_repeated_family_in_one_line_is_not_a_disagreement(tmp_path: Path) -> None:
    # One line lists a family twice, another once: the same set, so the fund is not stopped.
    assert check_db(build_db(tmp_path / "a.db", break_it="repeated_family")) == []


def test_main_exit_codes_and_wording(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main([str(build_db(tmp_path / "ok.db"))]) == 0
    assert "0 mismatches" in capsys.readouterr().out
    assert main([str(build_db(tmp_path / "bad.db", break_it="payer"))]) == 1
    assert "1 mismatches" in capsys.readouterr().out


def test_checker_opens_read_only(tmp_path: Path) -> None:
    path = build_db(tmp_path / "a.db")
    before = path.read_bytes()
    check_db(path)
    assert path.read_bytes() == before


def test_a_path_with_uri_characters_opens_that_file(tmp_path: Path) -> None:
    """The DB path goes into a SQLite file: URI, so a '?' or '#' in it must not be read as the URI's own syntax (which
    would open, or create, a different file)."""
    assert check_db(build_db(tmp_path / "copy?#1.db")) == []


# --- funds whose lines disagree on families: reported, never a mismatch (controller ruling on #3425) ----------------


def test_a_fund_whose_lines_disagree_on_families_is_reported_but_does_not_fail(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """After the migration, live edits store the union of a fund's lines' families when the lines disagree (who-pays
    PR 1). The check lists those funds in a section of their own, so PR 2's proof can surface them, and they are no
    mismatch: the exit code is still 0."""
    path = build_db(tmp_path / "a.db")
    con = sqlite3.connect(path)
    con.execute(
        "UPDATE aid_sources SET implied_program_families = '[\"gamma\"]' WHERE description_key = 'fund_a_other'"
    )
    con.execute(
        'UPDATE aid_fund_terms SET program_families = \'["alpha","beta","gamma"]\' WHERE fund_key = \'community_fund_a\''
    )
    con.commit()
    con.close()

    assert check_db(path) == []
    assert main([str(path)]) == 0
    out = capsys.readouterr().out
    assert "funds whose lines disagree on families" in out
    assert "community_fund_a" in out
    assert "community_fund_b" not in out.split("funds whose lines disagree on families", 1)[1]
    assert "0 mismatches" in out


def test_no_disagreement_section_when_every_fund_agrees(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main([str(build_db(tmp_path / "a.db"))]) == 0
    assert "disagree on families" not in capsys.readouterr().out


# --- --preflight: the migration's STOP rules against a PRE-migration DB (controller ruling on #3425) ----------------


def build_pre_db(path: Path, *, break_it: str = "") -> Path:
    """A database as it stands before 1500000258_aid_who_pays.js: no payer or decided_at column, no aid_fund_terms."""
    con = sqlite3.connect(path)
    con.executescript(
        """
        CREATE TABLE aid_sources (id TEXT, description_key TEXT, funder_type TEXT, counts_as_aid BOOLEAN,
            grantor_key TEXT, implied_program_families JSON, incentive BOOLEAN, source_family TEXT, updated TEXT);
        CREATE TABLE aid_grantors (id TEXT, key TEXT, pays_after_camp_aid BOOLEAN, updated TEXT);
        """
    )
    src = [
        ("a1", "camp_grant", "camp", 1, "", "[]", 0, "", T1),
        ("a2", "camp_marker", "camp", 0, "", "[]", 0, "", T2),
        ("a3", "fund_a_line", "outside", 1, "community_fund_a", '["alpha","beta"]', 0, "", T1),
        ("a4", "fund_a_other", "outside", 1, "community_fund_a", "[]", 0, "", T3),
        ("a5", "fund_b_line", "incentive", 1, "community_fund_b", '["gamma"]', 1, "one_happy_camper", T1),
        ("a6", "unk", "unknown", 1, "", "null", 0, "", T2),
        ("a7", "declined", "outside", 0, "", "[]", 0, "", T2),
    ]
    con.executemany("INSERT INTO aid_sources VALUES (?,?,?,?,?,?,?,?,?)", src)
    con.executemany(
        "INSERT INTO aid_grantors VALUES (?,?,?,?)",
        [("g1", "community_fund_a", 0, T2), ("g2", "community_fund_b", 1, T3)],
    )
    breaks = {
        "no_grantor": "UPDATE aid_sources SET grantor_key = '' WHERE description_key = 'fund_a_line'",
        "missing_grantor": "UPDATE aid_sources SET grantor_key = 'community_fund_z' WHERE description_key = 'fund_a_line'",
        "reserved_line": "UPDATE aid_sources SET grantor_key = 'not_aid' WHERE description_key = 'fund_a_line'",
        "camp_side_line": "UPDATE aid_sources SET grantor_key = 'own_aid' WHERE description_key = 'fund_a_line'",
        "reserved_grantor": "INSERT INTO aid_grantors VALUES ('g9', 'not_aid', 0, '')",
        "unknown_type": "UPDATE aid_sources SET funder_type = 'mystery' WHERE description_key = 'fund_a_line'",
        "not_a_list": "UPDATE aid_sources SET implied_program_families = '{\"a\": 1}' WHERE description_key = 'fund_a_line'",
        "families": "UPDATE aid_sources SET implied_program_families = '[\"gamma\"]' WHERE description_key = 'fund_a_other'",
        "incentive": "UPDATE aid_sources SET incentive = 1 WHERE description_key = 'fund_a_other'",
        "questions": "UPDATE aid_sources SET source_family = 'one_happy_camper' WHERE description_key = 'fund_a_line';"
        "UPDATE aid_sources SET source_family = 'synagogue_federation' WHERE description_key = 'fund_a_other'",
        "own_aid_exists": "INSERT INTO aid_grantors VALUES ('g8', 'own_aid', 0, '')",
        "repeated_family": 'UPDATE aid_sources SET implied_program_families = \'["beta","alpha","beta"]\' '
        "WHERE description_key = 'fund_a_other'",
    }
    if break_it:
        con.executescript(breaks[break_it])
    con.commit()
    con.close()
    return path


def test_preflight_on_a_clean_pre_migration_db_has_no_stops(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--preflight", str(build_pre_db(tmp_path / "pre.db"))]) == 0
    assert capsys.readouterr().out.strip().splitlines()[-1] == "preflight: 0 stops"


@pytest.mark.parametrize(
    ("kind", "names"),
    [
        ("no_grantor", "fund_a_line"),
        ("missing_grantor", "fund_a_line"),
        ("reserved_line", "fund_a_line"),
        ("camp_side_line", "fund_a_line"),
        ("reserved_grantor", "not_aid"),
        ("unknown_type", "fund_a_line"),
        ("not_a_list", "fund_a_line"),
        ("families", "community_fund_a"),
        ("incentive", "community_fund_a"),
        ("questions", "community_fund_a"),
        ("own_aid_exists", "own_aid"),
    ],
)
def test_preflight_lists_each_stop_and_exits_1(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], kind: str, names: str
) -> None:
    assert main(["--preflight", str(build_pre_db(tmp_path / "pre.db", break_it=kind))]) == 1
    out = capsys.readouterr().out.strip().splitlines()
    stops = [line for line in out if line.startswith("STOP: ")]
    assert len(stops) == 1, out
    assert names in stops[0]
    assert out[-1] == "preflight: 1 stops"


def test_preflight_dedups_a_family_repeated_in_one_line(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """As the migration: a line's families are compared as a sorted set, so ["beta","alpha","beta"] agrees with
    ["alpha","beta"]."""
    assert main(["--preflight", str(build_pre_db(tmp_path / "pre.db", break_it="repeated_family"))]) == 0


def test_preflight_opens_read_only(tmp_path: Path) -> None:
    path = build_pre_db(tmp_path / "pre.db")
    before = path.read_bytes()
    main(["--preflight", str(path)])
    assert path.read_bytes() == before
