"""The kit ratchet's baseline may not let any measure's total rise against main.

`frontend/src/kit/kitRatchet.guard.test.ts` holds every file to its count in
`kit-ratchet-baseline.json`, so a PR could raise its own allowance by editing
the JSON. `scripts/ci/check_kit_ratchet_baseline.py` compares the PR's baseline
with the base branch's and fails when a measure's TOTAL rises. Per-file paths
may change (owner ruling 2026-12-10: a rename or split that keeps the total is
fine), and the vitest guard keeps every file exact.
"""

import json
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).parents[3]
SCRIPT = REPO_ROOT / "scripts" / "ci" / "check_kit_ratchet_baseline.py"


def _baseline(**measures: dict[str, int]) -> dict[str, dict[str, int]]:
    base: dict[str, dict[str, int]] = {
        "nativeSelect": {},
        "listboxImport": {},
        "rawTable": {},
        "csvBypass": {},
        "darkUnpaired": {},
    }
    base.update(measures)
    return base


def _run(tmp_path: Path, base: object | None, head: object) -> subprocess.CompletedProcess[str]:
    base_path = tmp_path / "base.json"
    head_path = tmp_path / "head.json"
    if base is not None:
        base_path.write_text(json.dumps(base) if not isinstance(base, str) else base)
    head_path.write_text(json.dumps(head) if not isinstance(head, str) else head)
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--base", str(base_path), "--head", str(head_path)],
        capture_output=True,
        text=True,
        check=False,
    )


def test_equal_totals_pass(tmp_path: Path) -> None:
    b = _baseline(rawTable={"a.tsx": 2})
    result = _run(tmp_path, b, b)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "rawTable=2" in result.stdout


def test_a_lowered_total_and_a_renamed_path_pass(tmp_path: Path) -> None:
    base = _baseline(nativeSelect={"a.tsx": 2}, rawTable={"old.tsx": 1, "x.tsx": 1})
    head = _baseline(nativeSelect={"b.tsx": 2}, rawTable={"x.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr


def test_a_raised_total_fails_and_names_the_measure(tmp_path: Path) -> None:
    base = _baseline(csvBypass={"a.tsx": 1})
    head = _baseline(csvBypass={"a.tsx": 1, "b.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 1
    assert "csvBypass total rose from 1 to 2" in result.stdout


def test_a_missing_base_skips_with_a_notice(tmp_path: Path) -> None:
    result = _run(tmp_path, None, _baseline())
    assert result.returncode == 0
    assert "::notice::" in result.stdout


def test_a_malformed_head_fails(tmp_path: Path) -> None:
    result = _run(tmp_path, _baseline(), "{not json")
    assert result.returncode == 1


def test_a_boolean_count_fails(tmp_path: Path) -> None:
    # JSON true is a Python bool, and bool is an int subclass; a count of true is not a count.
    for label, base, head in (
        (
            "head",
            _baseline(),
            '{"nativeSelect": {"a.tsx": true}, "listboxImport": {}, "rawTable": {}, "csvBypass": {}, '
            '"darkUnpaired": {}}',
        ),
        ("base", '{"nativeSelect": {"a.tsx": true}}', _baseline()),
    ):
        result = _run(tmp_path, base, head)
        assert result.returncode == 1, label
        assert f"nativeSelect in the {label} baseline must map paths to positive counts" in result.stdout


def test_a_head_missing_a_measure_fails(tmp_path: Path) -> None:
    head = _baseline()
    del head["rawTable"]
    result = _run(tmp_path, _baseline(), head)
    assert result.returncode == 1
    assert "rawTable" in result.stdout


def test_an_unknown_measure_fails(tmp_path: Path) -> None:
    head = _baseline()
    head["somethingElse"] = {}
    result = _run(tmp_path, _baseline(), head)
    assert result.returncode == 1


def test_a_measure_new_to_head_passes_with_a_notice(tmp_path: Path) -> None:
    # A PR that adds a measure lists it in its own head baseline and its own script;
    # main's base baseline cannot have it yet, so it counts as new, not as a rise.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["csvBypass"]
    head = _baseline(rawTable={"a.tsx": 1}, csvBypass={"b.tsx": 3})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::" in result.stdout
    assert "csvBypass" in result.stdout


def test_dark_unpaired_joins_against_a_base_that_predates_it(tmp_path: Path) -> None:
    # The PR that adds darkUnpaired: main's baseline has the four older measures only.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["darkUnpaired"]
    head = _baseline(rawTable={"a.tsx": 1}, darkUnpaired={"b.tsx": 4})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: darkUnpaired is new" in result.stdout
    assert "darkUnpaired=4" in result.stdout


def test_a_head_that_drops_a_base_measure_fails(tmp_path: Path) -> None:
    base = _baseline()
    base["retiredMeasure"] = {"a.tsx": 1}
    result = _run(tmp_path, base, _baseline())
    assert result.returncode == 1
    assert "retiredMeasure" in result.stdout
