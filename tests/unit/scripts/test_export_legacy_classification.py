"""The legacy classification export: the columns who-pays PR 4 drops, read-only from a DB, as JSON."""

import json
import sqlite3
from pathlib import Path

import pytest

from scripts.financial_aid.export_legacy_classification import export_db, main


def build_db(path: Path, *, migrated: bool = False) -> Path:
    """A PocketBase-shaped SQLite file holding the three collections with the columns PR 4 drops (bools as 0/1, json
    as text, as PocketBase stores them). `migrated` leaves those columns out, as the database looks after the drop."""
    con = sqlite3.connect(path)
    if migrated:
        con.executescript(
            """
            CREATE TABLE aid_sources (id TEXT, description_key TEXT, payer TEXT);
            CREATE TABLE aid_grantors (id TEXT, key TEXT, name TEXT);
            CREATE TABLE aid_postings (id TEXT, transaction_cm_id INT, amount REAL, year INT);
            """
        )
        con.commit()
        con.close()
        return path
    con.executescript(
        """
        CREATE TABLE aid_sources (id TEXT, description_key TEXT, payer TEXT, source_family TEXT, funder_type TEXT,
            counts_as_aid BOOLEAN, counts_toward_budget BOOLEAN, implied_program_families JSON, incentive BOOLEAN,
            grantor_key TEXT, classified_by TEXT);
        CREATE TABLE aid_grantors (id TEXT, key TEXT, name TEXT, aliases JSON, full_coverage BOOLEAN,
            covers_canteen TEXT, eligibility TEXT, contacts TEXT, pays_after_camp_aid BOOLEAN);
        CREATE TABLE aid_postings (id TEXT, transaction_cm_id INT, amount REAL, year INT, source_family TEXT,
            funder_type TEXT, counts_toward_budget BOOLEAN);
        """
    )
    con.executemany(
        "INSERT INTO aid_sources VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        [
            ("s1", "camp aid", "own_aid", "camp_fa", "camp", 1, 1, "[]", 0, "", "config_file"),
            (
                "s2",
                "community fund a grant",
                "community_fund_a",
                "other_outside",
                "outside",
                1,
                0,
                '["summer","quest"]',
                1,
                "community_fund_a",
                "staff",
            ),
            ("s3", "mystery", "", "unclassified", "unknown", 0, 0, None, 0, "", "unclassified"),
        ],
    )
    con.executemany(
        "INSERT INTO aid_grantors VALUES (?,?,?,?,?,?,?,?,?)",
        [
            ("g1", "community_fund_a", "Community Fund A", '["Fund A"]', 1, "yes", "Ages 8-17", "555-0100", 1),
            ("g2", "own_aid", "Camp's own aid", None, 0, "unknown", "", "", 0),
        ],
    )
    con.executemany(
        "INSERT INTO aid_postings VALUES (?,?,?,?,?,?,?)",
        [
            ("p1", 9001, -750.0, 2026, "camp_fa", "camp", 1),
            ("p2", 9002, -400.0, 2026, "other_outside", "outside", 0),
            ("p3", 9002, -400.0, 2027, "other_outside", "outside", 0),  # the same CampMinder id in another season
        ],
    )
    con.commit()
    con.close()
    return path


def test_each_collection_is_keyed_by_its_natural_key_with_the_values_typed(tmp_path: Path) -> None:
    out = export_db(build_db(tmp_path / "a.db"))
    assert out["aid_sources"]["community fund a grant"] == {
        "source_family": "other_outside",
        "funder_type": "outside",
        "counts_as_aid": True,
        "counts_toward_budget": False,
        "implied_program_families": ["summer", "quest"],
        "incentive": True,
        "grantor_key": "community_fund_a",
        "classified_by": "staff",
    }
    assert out["aid_sources"]["mystery"]["implied_program_families"] is None  # an unset json field stays unset
    assert out["aid_grantors"]["community_fund_a"] == {
        "aliases": ["Fund A"],
        "full_coverage": True,
        "covers_canteen": "yes",
        "eligibility": "Ages 8-17",
        "contacts": "555-0100",
        "pays_after_camp_aid": True,
    }
    assert sorted(out["aid_sources"]) == ["camp aid", "community fund a grant", "mystery"]
    assert sorted(out["aid_grantors"]) == ["community_fund_a", "own_aid"]


def test_a_postings_rows_sharing_a_campminder_id_are_all_kept_with_the_rest_of_their_key(tmp_path: Path) -> None:
    """aid_postings is unique on (transaction_cm_id, amount, year): the export keys by the CampMinder id and keeps
    each row's amount and year, so a reversed pair or a second season's row is never lost."""
    out = export_db(build_db(tmp_path / "a.db"))
    assert out["aid_postings"]["9001"] == [
        {
            "year": 2026,
            "amount": -750.0,
            "source_family": "camp_fa",
            "funder_type": "camp",
            "counts_toward_budget": True,
        }
    ]
    assert [(r["year"], r["amount"]) for r in out["aid_postings"]["9002"]] == [(2026, -400.0), (2027, -400.0)]


def test_the_export_opens_the_database_read_only(tmp_path: Path) -> None:
    path = build_db(tmp_path / "a.db")
    before = path.read_bytes()
    export_db(path)
    assert path.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["a.db"]  # no journal or -wal file left beside it


def test_a_path_with_uri_characters_opens_that_file(tmp_path: Path) -> None:
    """The path goes into a SQLite file: URI, so a '?' or '#' in it must not be read as the URI's own syntax."""
    assert sorted(export_db(build_db(tmp_path / "copy?#1.db"))["aid_grantors"]) == ["community_fund_a", "own_aid"]


def test_main_writes_the_json_and_prints_only_counts(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "legacy.json"
    assert main([str(build_db(tmp_path / "a.db")), str(out)]) == 0
    written = json.loads(out.read_text())
    assert set(written) == {"aid_sources", "aid_grantors", "aid_postings"}
    assert written == export_db(tmp_path / "a.db")
    printed = capsys.readouterr().out
    assert "3 aid_sources, 2 aid_grantors, 3 aid_postings rows" in printed
    assert "Community Fund A" not in printed  # no data on the console
    assert "community fund a grant" not in printed


def test_a_migrated_database_is_refused_and_nothing_is_written(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """After the drop the columns are gone: the export says which, and that it wants the backup from before it."""
    out = tmp_path / "legacy.json"
    assert main([str(build_db(tmp_path / "a.db", migrated=True)), str(out)]) == 1
    assert not out.exists()
    err = capsys.readouterr().err
    for column in ("aid_sources.source_family", "aid_grantors.aliases", "aid_postings.funder_type"):
        assert column in err
    assert "before" in err


def test_an_existing_output_is_never_overwritten(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "legacy.json"
    out.write_text("an earlier export")
    assert main([str(build_db(tmp_path / "a.db")), str(out)]) == 1
    assert out.read_text() == "an earlier export"
    assert "exists" in capsys.readouterr().err


@pytest.mark.parametrize("argv", [[], ["only-one.db"], ["a.db", "b.json", "extra"], ["--help", "x"]])
def test_bad_usage_exits_2(argv: list[str], capsys: pytest.CaptureFixture[str]) -> None:
    assert main(argv) == 2
    assert "usage:" in capsys.readouterr().err


def test_a_missing_database_exits_1_without_creating_it(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    missing = tmp_path / "nope.db"
    assert main([str(missing), str(tmp_path / "out.json")]) == 1
    assert not missing.exists()
    assert "nope.db" in capsys.readouterr().err


def test_a_file_that_is_not_sqlite_is_refused_without_a_traceback(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """The backup itself is a .zip: pointing the export at it must say to extract data.db, not raise."""
    backup = tmp_path / "backup.zip"
    backup.write_bytes(b"PK\x03\x04 this is a zip archive, not a database " * 20)
    out = tmp_path / "legacy.json"
    assert main([str(backup), str(out)]) == 1
    assert not out.exists()
    err = capsys.readouterr().err
    assert "not a SQLite database" in err
    assert "data.db" in err
    assert "Traceback" not in err


def test_a_missing_output_directory_is_refused_before_reading_anything(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "no-such-dir" / "legacy.json"
    assert main([str(build_db(tmp_path / "a.db")), str(out)]) == 1
    err = capsys.readouterr().err
    assert "no-such-dir" in err
    assert "directory" in err
    assert not out.parent.exists()
