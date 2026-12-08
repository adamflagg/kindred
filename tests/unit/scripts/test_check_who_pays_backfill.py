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
