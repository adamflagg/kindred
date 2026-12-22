"""The kit ratchet's baseline may not let any measure's total rise against main.

`frontend/src/kit/kitRatchet.guard.test.ts` holds every file to its count in
`kit-ratchet-baseline.json`, so a PR could raise its own allowance by editing
the JSON. `scripts/ci/check_kit_ratchet_baseline.py` compares the PR's baseline
with the base branch's and fails when a measure's TOTAL rises. Per-file paths
may change (owner ruling 2026-12-10: a rename or split that keeps the total is
fine), and the vitest guard keeps every file exact.
"""

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).parents[3]
SCRIPT = REPO_ROOT / "scripts" / "ci" / "check_kit_ratchet_baseline.py"


def _baseline(captured: list[str] | None = None, **measures: dict[str, int]) -> dict[str, object]:
    base: dict[str, object] = {
        "nativeSelect": {},
        "listboxImport": {},
        "rawTable": {},
        "csvBypass": {},
        "darkUnpaired": {},
        "nativeDetails": {},
        "rawKbd": {},
        "rawDl": {},
        "chartColor": {},
        "rawSpinner": {},
        "rawNavLink": {},
        "rawPageBand": {},
        "rawCard": {},
        "windowConfirm": {},
        "toastImport": {},
        "nativeCheck": {},
        "globalButtonClass": {},
        "rawSup": {},
        "rawDateFormat": {},
        "handStyledButton": {},
        "handStyledBox": {},
        "provisional": {},
        "capturedFamilies": captured if captured is not None else [],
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
            '"darkUnpaired": {}, "nativeDetails": {}, "rawKbd": {}, "rawDl": {}, "chartColor": {}, "rawSpinner": {}, '
            '"rawNavLink": {}, "rawPageBand": {}, "rawCard": {}, "windowConfirm": {}, "toastImport": {}, "nativeCheck": {}, '
            '"globalButtonClass": {}, "rawSup": {}, "rawDateFormat": {}, "handStyledButton": {}, '
            '"handStyledBox": {}, "provisional": {}, "capturedFamilies": []}',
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


def test_chart_color_joins_against_a_base_that_predates_it(tmp_path: Path) -> None:
    # The PR that adds chartColor (kit capture 11): main's baseline has no chartColor yet.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["chartColor"]
    head = _baseline(rawTable={"a.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: chartColor is new" in result.stdout


def test_a_head_without_chart_color_fails(tmp_path: Path) -> None:
    head = _baseline()
    del head["chartColor"]
    result = _run(tmp_path, _baseline(), head)
    assert result.returncode == 1
    assert "chartColor" in result.stdout


def test_measures_include_raw_spinner() -> None:
    spec = importlib.util.spec_from_file_location("check_kit_ratchet_baseline", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert "rawSpinner" in module.MEASURES


def test_raw_spinner_joins_against_a_base_that_predates_it(tmp_path: Path) -> None:
    # The PR that adds rawSpinner: main's baseline has the older measures only, and the head lands empty.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["rawSpinner"]
    head = _baseline(rawTable={"a.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: rawSpinner is new" in result.stdout
    assert "rawSpinner=0" in result.stdout


def test_measures_include_window_confirm_and_toast_import() -> None:
    spec = importlib.util.spec_from_file_location("check_kit_ratchet_baseline", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert "windowConfirm" in module.MEASURES
    assert "toastImport" in module.MEASURES


def test_window_confirm_and_toast_import_join_against_a_base_that_predates_them(tmp_path: Path) -> None:
    # The PR that adds both (kit capture 08): main's baseline has neither; the head lands windowConfirm
    # empty and toastImport with the test harness's own Toaster import.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["windowConfirm"]
    del base["toastImport"]
    head = _baseline(rawTable={"a.tsx": 1}, toastImport={"test/test-utils.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: windowConfirm is new" in result.stdout
    assert "::notice::kit ratchet: toastImport is new" in result.stdout
    assert "windowConfirm=0" in result.stdout
    assert "toastImport=1" in result.stdout


def test_measures_include_native_check() -> None:
    spec = importlib.util.spec_from_file_location("check_kit_ratchet_baseline", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert "nativeCheck" in module.MEASURES


def test_native_check_joins_against_a_base_that_predates_it(tmp_path: Path) -> None:
    # The PR that adds nativeCheck (kit capture 09a): main's baseline has no nativeCheck yet, and the head
    # lands it empty because every box outside the kit now draws from kit Checkbox / Radio.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["nativeCheck"]
    head = _baseline(rawTable={"a.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: nativeCheck is new" in result.stdout
    assert "nativeCheck=0" in result.stdout


def test_a_head_without_native_check_fails(tmp_path: Path) -> None:
    head = _baseline()
    del head["nativeCheck"]
    result = _run(tmp_path, _baseline(), head)
    assert result.returncode == 1
    assert "nativeCheck" in result.stdout


def test_measures_include_global_button_class_and_raw_sup() -> None:
    spec = importlib.util.spec_from_file_location("check_kit_ratchet_baseline", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert "globalButtonClass" in module.MEASURES
    assert "rawSup" in module.MEASURES


def test_global_button_class_and_raw_sup_join_against_a_base_that_predates_them(tmp_path: Path) -> None:
    # The PR that adds both (kit capture 12a): main's baseline has neither; the head lands both with counts.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["globalButtonClass"]
    del base["rawSup"]
    head = _baseline(rawTable={"a.tsx": 1}, globalButtonClass={"kit/buttonLooks.ts": 3}, rawSup={"b.tsx": 2})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: globalButtonClass is new" in result.stdout
    assert "::notice::kit ratchet: rawSup is new" in result.stdout
    assert "globalButtonClass=3" in result.stdout
    assert "rawSup=2" in result.stdout


def test_measures_include_raw_date_format() -> None:
    spec = importlib.util.spec_from_file_location("check_kit_ratchet_baseline", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert "rawDateFormat" in module.MEASURES


def test_raw_date_format_joins_against_a_base_that_predates_it(tmp_path: Path) -> None:
    # The PR that adds it (kit capture 12c): main's baseline lacks it; the head lands it with counts.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["rawDateFormat"]
    head = _baseline(rawTable={"a.tsx": 1}, rawDateFormat={"kit/dateFormats.ts": 6, "b.ts": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: rawDateFormat is new" in result.stdout
    assert "rawDateFormat=7" in result.stdout


def test_the_hand_styled_measures_join_then_hold(tmp_path: Path) -> None:
    # The PR that adds them (kindred#3596) starts their totals; after it, neither may rise.
    head = _baseline(handStyledButton={"a.tsx": 2}, handStyledBox={"b.tsx": 3})
    base = _baseline()
    del base["handStyledButton"]
    del base["handStyledBox"]
    joined = _run(tmp_path, base, head)
    assert joined.returncode == 0, joined.stdout + joined.stderr
    assert "handStyledButton=2 handStyledBox=3" in joined.stdout
    risen = _run(tmp_path, head, _baseline(handStyledButton={"a.tsx": 2, "c.tsx": 1}, handStyledBox={"b.tsx": 3}))
    assert risen.returncode == 1
    assert "handStyledButton total rose from 2 to 3" in risen.stdout


def test_a_head_that_drops_a_base_measure_fails(tmp_path: Path) -> None:
    base = _baseline()
    base["retiredMeasure"] = {"a.tsx": 1}
    result = _run(tmp_path, base, _baseline())
    assert result.returncode == 1
    assert "retiredMeasure" in result.stdout


def _prov(**counts: int) -> dict[str, int]:
    """Registry keys written as file_family=count, e.g. chips_chip=2 -> kit/registry/chips.tsx#chip."""
    return {f"kit/registry/{k.split('_')[0]}.tsx#{k.split('_')[1]}": v for k, v in counts.items()}


def test_provisional_may_rise_for_a_family_not_captured_on_main(tmp_path: Path) -> None:
    base = _baseline(provisional=_prov(tiles_tile=3))
    head = _baseline(provisional=_prov(tiles_tile=4))
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr


def test_provisional_may_rise_in_the_pr_that_captures_the_family(tmp_path: Path) -> None:
    base = _baseline(provisional=_prov(tiles_tile=3))
    head = _baseline(captured=["tile"], provisional=_prov(tiles_tile=4))
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr


def test_provisional_may_not_rise_for_a_family_captured_on_main(tmp_path: Path) -> None:
    base = _baseline(captured=["tile"], provisional=_prov(tiles_tile=3))
    head = _baseline(captured=["tile"], provisional=_prov(tiles_tile=4))
    result = _run(tmp_path, base, head)
    assert result.returncode == 1
    assert "captured family tile rose from 3 to 4" in result.stdout


def test_provisional_may_fall_for_a_captured_family(tmp_path: Path) -> None:
    base = _baseline(captured=["tile"], provisional=_prov(tiles_tile=3))
    head = _baseline(captured=["tile"], provisional=_prov(tiles_tile=1))
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr


def test_a_frozen_family_is_summed_across_registry_files(tmp_path: Path) -> None:
    base = _baseline(captured=["chip"], provisional=_prov(chips_chip=2))
    over = _baseline(captured=["chip"], provisional=_prov(chips_chip=1, **{"aid-unfold_chip": 2}))
    assert _run(tmp_path, base, over).returncode == 1
    even = _baseline(captured=["chip"], provisional=_prov(chips_chip=1, **{"aid-unfold_chip": 1}))
    result = _run(tmp_path, base, even)
    assert result.returncode == 0, result.stdout + result.stderr


def test_a_captured_family_may_not_be_dropped(tmp_path: Path) -> None:
    base = _baseline(captured=["tile"])
    result = _run(tmp_path, base, _baseline())
    assert result.returncode == 1
    assert "the head drops captured family tile" in result.stdout


def test_provisional_is_not_held_by_the_plain_totals_rule(tmp_path: Path) -> None:
    base = _baseline(provisional=_prov(tiles_tile=1))
    head = _baseline(provisional=_prov(tiles_tile=5))
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "total rose" not in result.stdout
    assert "provisional=5" in result.stdout


def test_the_head_must_list_captured_families(tmp_path: Path) -> None:
    head = _baseline()
    del head["capturedFamilies"]
    result = _run(tmp_path, _baseline(), head)
    assert result.returncode == 1


def test_captured_families_must_be_unique_strings(tmp_path: Path) -> None:
    for bad in (["tile", "tile"], [1], "tile"):
        head = _baseline()
        head["capturedFamilies"] = bad
        result = _run(tmp_path, _baseline(), head)
        assert result.returncode == 1, bad
        assert "capturedFamilies" in result.stdout


def test_a_provisional_key_must_name_a_registry_file_and_family(tmp_path: Path) -> None:
    for key in ("tiles.tsx", "kit/registry/tiles.tsx"):
        result = _run(tmp_path, _baseline(), _baseline(provisional={key: 1}))
        assert result.returncode == 1, key
        assert "provisional" in result.stdout


def test_a_base_that_predates_provisional_passes_with_a_notice(tmp_path: Path) -> None:
    base = _baseline()
    del base["provisional"]
    del base["capturedFamilies"]
    head = _baseline(provisional=_prov(tiles_tile=2))
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "provisional is new" in result.stdout


def test_details_kbd_and_dl_join_against_a_base_that_predates_them(tmp_path: Path) -> None:
    # Plan 13's PR: main's baseline has no nativeDetails, rawKbd or rawDl yet.
    base = _baseline(rawTable={"a.tsx": 1})
    for measure in ("nativeDetails", "rawKbd", "rawDl"):
        del base[measure]
    head = _baseline(rawTable={"a.tsx": 1}, nativeDetails={"b.tsx": 2}, rawKbd={}, rawDl={"c.tsx": 1})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    for measure in ("nativeDetails", "rawKbd", "rawDl"):
        assert f"::notice::kit ratchet: {measure} is new" in result.stdout


def test_a_raised_details_kbd_or_dl_total_fails(tmp_path: Path) -> None:
    for measure in ("nativeDetails", "rawKbd", "rawDl"):
        base, head = _baseline(), _baseline()
        base[measure] = {"a.tsx": 1}
        head[measure] = {"a.tsx": 2}
        result = _run(tmp_path, base, head)
        assert result.returncode == 1, measure
        assert measure in result.stdout


def test_nav_link_and_page_band_join_against_a_base_that_predates_them(tmp_path: Path) -> None:
    # Plan 10's PR: main's baseline has no rawNavLink or rawPageBand yet.
    base = _baseline(rawTable={"a.tsx": 1})
    for measure in ("rawNavLink", "rawPageBand"):
        del base[measure]
    head = _baseline(rawTable={"a.tsx": 1}, rawNavLink={}, rawPageBand={})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    for measure in ("rawNavLink", "rawPageBand"):
        assert f"::notice::kit ratchet: {measure} is new" in result.stdout


def test_a_raised_nav_link_or_page_band_total_fails(tmp_path: Path) -> None:
    for measure in ("rawNavLink", "rawPageBand"):
        base, head = _baseline(), _baseline()
        base[measure] = {"a.tsx": 1}
        head[measure] = {"a.tsx": 2}
        result = _run(tmp_path, base, head)
        assert result.returncode == 1, measure
        assert measure in result.stdout


def test_measures_include_raw_card() -> None:
    spec = importlib.util.spec_from_file_location("check_kit_ratchet_baseline", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert "rawCard" in module.MEASURES


def test_raw_card_joins_against_a_base_that_predates_it(tmp_path: Path) -> None:
    # Plan 02b's PR: main's baseline has no rawCard yet.
    base = _baseline(rawTable={"a.tsx": 1})
    del base["rawCard"]
    head = _baseline(rawTable={"a.tsx": 1}, rawCard={"b.tsx": 3})
    result = _run(tmp_path, base, head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::notice::kit ratchet: rawCard is new" in result.stdout
