#!/usr/bin/env bash
# Test for verify-no-hardcoded-lodging.sh
#
# Verifies the guard actually catches a leak (exit 1, naming file:line) and
# is quiet on a clean tree (exit 0).
#
# Probe filenames are chosen deliberately: a probe meant to test CODE hits
# must NOT match `_test.`, `.test.` or a `tests?/` path segment, because the
# guard exempts code hits in a test file (the exemption exists for fixture
# data, not as a loophole). A code probe planted with one of those names would
# report a false green regardless of what it contains. This happened once
# already during review of kindred#1867, which is exactly why this test exists
# (kindred#1869).
#
# COMMENT hits are a different matter since kindred#2512: they fail in a test
# file too, so the probes that deliberately DO carry a test-shaped name
# (TESTs 10, 12, 13, 18, 20, 21) plant comments and assert exit 1. The guard
# decides which bucket a hit lands in from the PATH FIELD alone -- TESTs 14-16
# pin that, after a first cut let a line's own text choose its bucket.

set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
GUARD_SCRIPT="$HERE/verify-no-hardcoded-lodging.sh"

if [[ ! -x "$GUARD_SCRIPT" ]]; then
  echo "FAIL: $GUARD_SCRIPT not executable or missing" >&2
  exit 1
fi

REPO_ROOT=$(git rev-parse --show-toplevel)

# kindred#2551: the guard now builds its needle list from the private
# registry when one is readable, and this worktree's config/lodging_registry.json
# is very likely a live symlink into kindred-local for local dev. Left alone,
# EVERY test below would silently start running against the real ~366-term
# registry instead of the committed FALLBACK_NEEDLES sample the probes were
# written against -- non-deterministic across registries, and coupling this
# self-test suite to private data that CI contributors without the deploy key
# don't have. Forcing a path that cannot exist pins every pre-existing test to
# fallback mode regardless of environment; TESTs 25-28 below override this
# per-test to exercise registry mode deliberately, on a small FICTIONAL
# registry, never the real one.
export LODGING_REGISTRY_PATH="does-not-exist-kindred2551-registry.json"

# Probe paths deliberately avoid the guard's own test-file exclusions (see
# header above) and sit directly under two of the six scanned trees
# (pocketbase/pb_hooks -- application JS -- and api -- Python).
JS_PROBE="$REPO_ROOT/pocketbase/pb_hooks/leak_probe_kindred1869.js"
PY_PROBE="$REPO_ROOT/api/leak_probe_kindred1869.py"

cleanup() { rm -f "$JS_PROBE" "$PY_PROBE"; }
trap cleanup EXIT INT TERM

if [[ -e "$JS_PROBE" || -e "$PY_PROBE" ]]; then
  echo "FAIL: probe path already exists; refusing to clobber" >&2
  exit 1
fi

echo "=== TEST 1: needles in application CODE should exit 1 and name file:line ==="
# Probes are code, not comments: spec 3.8 forbids the registry living in
# source, and a registry lives in string literals. Comments are covered by
# TEST 4, which since kindred#2512 requires the SAME result.
echo 'const UNITS = ["Tuolumne 1"]' > "$JS_PROBE"
echo 'UNITS = ["Manzanita 3"]' > "$PY_PROBE"

set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e

if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 with needles present, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "pocketbase/pb_hooks/leak_probe_kindred1869.js:1:" <<<"$OUT"; then
  echo "FAIL: output missing js probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "api/leak_probe_kindred1869.py:1:" <<<"$OUT"; then
  echo "FAIL: output missing py probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: both needles detected with file:line, exit 1"

echo
echo "=== TEST 2: clean tree should exit 0 ==="
rm -f "$JS_PROBE" "$PY_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
if [[ $rc -eq 0 ]]; then
  echo "PASS: clean tree returned 0"
else
  echo "FAIL: clean tree expected exit 0, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 3: probe filenames matching the guard's own test-file exclusion must NOT be used ==="
# Regression for the false-green this test exists to prevent: a leak file
# named like a test file is invisible to the guard by design (it exists to
# skip the guard's OWN fixtures), so asserting that here documents the trap
# rather than re-discovering it by hand next time.
TESTNAME_PROBE="$REPO_ROOT/pocketbase/pb_hooks/leak_probe_kindred1869_test.js"
cleanup2() { rm -f "$TESTNAME_PROBE"; }
trap 'cleanup2; cleanup' EXIT INT TERM
echo 'const UNITS = ["Tuolumne 1"]' > "$TESTNAME_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$TESTNAME_PROBE"
if [[ $rc -eq 0 ]]; then
  echo "PASS: confirmed a _test.js-named probe is excluded (exit 0) -- do not name real probes this way"
else
  echo "FAIL: expected the _test.js-named probe to be silently excluded (exit 0), got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 4: needles in comments and docstrings MUST fail the guard ==="
# ⚠️ THIS TEST WAS INVERTED IN kindred#2512. It asserted the opposite until
# then -- that prose naming a unit does NOT trip the guard -- and this is a
# REWRITE, not an adaptation: the specification changed, the implementation
# did not drift from it.
#
# The original reasoning (kindred#1891) was that a docstring naming two units
# to explain why merging changes bathroom privacy is "prose about a rule, not
# the registry living in code", and that failing on it opened an unrelated
# phase on a red that was not theirs.
#
# What that reasoning missed: a comment is source. It ships in the repo and a
# public repo leaks it exactly as a literal does. The exemption is how a real
# building name sat in an `api/` docstring, in three migration headers, in a
# `frontend/src/**` component comment and in eleven Go test comments while
# this guard reported OK -- eighteen hits, found only by widening the scan by
# hand. All were rewritten without losing their explanatory force, which is
# the point: prose can say what it needs to say without naming a building.
#
# The 1891 objection is spent -- that very docstring is one of the eighteen.
cat > "$PY_PROBE" <<'PROBE'
"""Module docstring naming Tuolumne 1 and Tuolumne 2 to explain a rule."""


def rule() -> str:
    """Wawona is a container row, which is why it is excluded.

    Tioga 1 and Tioga 2 are each shared until merged.
    """
    # Manzanita is mentioned here in a comment, deliberately.
    return "ok"
PROBE
cat > "$JS_PROBE" <<'PROBE'
// Le Shack is staff-default; this comment explains why.
/* Half Dome and El Cap are container rows.
   Bayit too. */
module.exports = { ok: true }
PROBE
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$JS_PROBE" "$PY_PROBE"
if [[ $rc -eq 1 ]]; then
  # Assert it names BOTH probes, not merely that something failed: a guard
  # that caught only the Python docstring and silently dropped the JS comment
  # would still exit 1 here and would still be half broken.
  if grep -q "leak_probe_kindred1869.py" <<<"$OUT" && grep -q "leak_probe_kindred1869.js" <<<"$OUT"; then
    echo "PASS: prose in comments and docstrings trips the guard, in both languages"
  else
    echo "FAIL: exit 1 but the report did not name both probes" >&2
    echo "$OUT" >&2
    exit 1
  fi
else
  echo "FAIL: expected exit 1 for comment/docstring mentions, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 5: a unit list in a MIGRATION should exit 1 ==="
# The registry used to live in pb_migrations/, so the guard used to skip that
# directory entirely. Now that the data lives in the private
# config/lodging_registry.json, the exclusion would be a hole in exactly the
# place a future seed would land -- this asserts it is gone. Prose in a
# migration is NO LONGER fine either (kindred#2512 inverted TEST 4); this
# probe is a literal, which has always failed.
MIG_PROBE="$REPO_ROOT/pocketbase/pb_migrations/9999999999_leak_probe_kindred1909.js"
cleanup3() { rm -f "$MIG_PROBE"; }
trap 'cleanup3; cleanup' EXIT INT TERM
echo 'const UNITS = ["Tuolumne 1", "Manzanita 3"]' > "$MIG_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$MIG_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a unit list in pb_migrations/, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "9999999999_leak_probe_kindred1909.js:1:" <<<"$OUT"; then
  echo "FAIL: output missing migration probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: a unit list in pb_migrations/ is caught"

echo
echo "=== TEST 6: a failed scan must exit 2, not report a clean tree ==="
# kindred#1867 flagged this on this script and it shipped unfixed: grep exits 2
# on an unreadable or missing search root, but stderr went to /dev/null and the
# pipeline ended in `|| true`, so the guard printed OK on a scan that never
# ran. A privacy tripwire that false-greens is worse than no tripwire, because
# the green is what gets trusted.
set +e
OUT=$(LODGING_SCAN_ROOTS="definitely_not_a_real_directory_kindred1909/" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
if [[ $rc -ne 2 ]]; then
  echo "FAIL: expected exit 2 when the scan root is missing, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q 'the scan did not run' <<<"$OUT"; then
  echo "FAIL: exit 2 but no explanation that the scan did not run" >&2
  echo "$OUT" >&2
  exit 1
fi
if grep -q 'verify-no-hardcoded-lodging: OK' <<<"$OUT"; then
  echo "FAIL: a failed scan still printed OK" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: a failed scan exits 2 and says so"

echo
echo "=== TEST 7: a needle on the CLOSING line of a multi-line JSX comment MUST fail ==="
# kindred#2181: this is the exact shape that carried a real unit name past
# review on `main` until #2178 scrubbed it at the source -- a two-line JSX
# {/* ... */} comment whose needle sits on the second line, alongside the
# closing */}. The dropper's line-level check used to require the WHOLE line
# to be blank once comment content was stripped, and a JSX comment's own
# `{`/`}` scaffolding survived that strip as leftover "code", so this needle
# never got dropped even though it sits in ordinary documentation prose.
#
# ⚠️ INVERTED IN kindred#2512, and the earlier rationale for the inversion was
# wrong -- corrected in that PR's review after instrumenting the guard. Since
# comments fail everywhere, a NON-test .tsx like this probe never reaches
# drop_comment_hits.py at all: the hit is reported straight out of the
# not-a-test bucket. So this test no longer covers the #2181 fused-brace
# parsing in any way, and it passes with that logic deleted -- measured, not
# assumed.
#
# What it does still prove is worth keeping: a needle sitting inside a
# multi-line JSX comment in an ordinary frontend component is REPORTED, which
# is the exact file shape and comment shape that carried a real unit name on
# `main` until #2178. TEST 21 is the one that covers the fused-brace
# classification, by planting the same shape in a TEST file so the hit has to
# go through the dropper to be seen.
TSX_PROBE="$REPO_ROOT/frontend/src/leak_probe_kindred2181.tsx"
cleanup4() { rm -f "$TSX_PROBE"; }
trap 'cleanup4; cleanup3; cleanup' EXIT INT TERM
cat > "$TSX_PROBE" <<'PROBE'
export function Probe() {
  return (
    <div>
      {/* The area, because the row it came from is now behind a
          backdrop and "which Tioga is this" is the first question. */}
      <span>hi</span>
    </div>
  );
}
PROBE
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$TSX_PROBE"
if [[ $rc -eq 1 ]] && grep -q "leak_probe_kindred2181.tsx" <<<"$OUT"; then
  echo "PASS: a needle on a JSX comment's closing */} line is reported"
else
  echo "FAIL: expected exit 1 naming the probe for a needle inside a multi-line JSX comment, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 8: scripts/ must be scanned by DEFAULT (no LODGING_SCAN_ROOTS override) ==="
# kindred#2223: SCAN_ROOTS never included scripts/, so a real leak
# (scripts/dev/import_master_housing.py) sat on `main`, tracked and public,
# with this guard reporting clean on every PR. That file has since been
# deleted — the widening it motivated has not, and this test is why: the next
# script to land under scripts/ gets scanned without anyone remembering to ask.
# This asserts the widening: a
# needle planted under scripts/ must be caught with NO env override at all --
# unlike TEST 6, which deliberately overrides LODGING_SCAN_ROOTS to prove a
# *missing* root fails loudly. This test proves scripts/ is a *default* root.
SCRIPTS_PROBE="$REPO_ROOT/scripts/dev/leak_probe_kindred2223.py"
cleanup5() { rm -f "$SCRIPTS_PROBE"; }
trap 'cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo 'UNITS = ["Tuolumne 1"]' > "$SCRIPTS_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$SCRIPTS_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a needle under scripts/ with no override, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "scripts/dev/leak_probe_kindred2223.py:1:" <<<"$OUT"; then
  echo "FAIL: output missing scripts/ probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: a needle under scripts/ is caught with no env override"

echo
echo "=== TEST 9: a .sh file must be scanned (kindred#2223 CodeRabbit finding) ==="
# The --include list never carried '*.sh', so a leak in a NEW shell script
# under any scan root -- most plausibly scripts/, now that it is scanned --
# would sail through invisibly. The guard's own two .sh files are exempted
# BY PATH already (see GUARD_OWN_FILES above), so widening --include to *.sh
# cannot re-trip on them.
SH_PROBE="$REPO_ROOT/scripts/dev/leak_probe_kindred2223_sh.sh"
cleanup6() { rm -f "$SH_PROBE"; }
trap 'cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# echo "Ridge Yurt 1"' > "$SH_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$SH_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a needle in a .sh file, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "scripts/dev/leak_probe_kindred2223_sh.sh:1:" <<<"$OUT"; then
  echo "FAIL: output missing .sh probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: a needle in a .sh file is caught"

echo
echo "=== TEST 10: a needle in a COMMENT inside a frontend/src/** test file should exit 1 ==="
# kindred#2367: the blanket test-file exemption (TEST 4's grep -v pattern)
# used to drop every hit in a test file, comment prose and fixture code alike
# -- so a real unit name in a test's explanatory comment sailed through the
# same way a fixture literal legitimately does. Catching needle terms in
# comments is strictly better than catching them only in production code;
# this asserts the widening for frontend/src/**, the surface it was scoped to
# (see the guard's own comment on why it stops there).
FE_TEST_PROBE="$REPO_ROOT/frontend/src/leak_probe_kindred2367.test.ts"
cleanup7() { rm -f "$FE_TEST_PROBE"; }
trap 'cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
cat > "$FE_TEST_PROBE" <<'PROBE'
// Regression comment naming Kitty to explain a fixture below.
export {}
PROBE
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$FE_TEST_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a needle in a frontend/src/** test comment, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "frontend/src/leak_probe_kindred2367.test.ts:1:" <<<"$OUT"; then
  echo "FAIL: output missing frontend test-comment probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: a needle in a frontend/src/** test file's comment is caught"

echo
echo "=== TEST 11: a needle in FIXTURE CODE inside a frontend/src/** test file must still exit 0 ==="
# The widening in TEST 10 targets comments only. A real unit name as a
# fixture literal is the exact, deliberate case the test-file exemption
# exists for (lodging_alias_resolver_test.go, LodgingUnitForm.test.tsx, and
# others hardcode real unit names on purpose) -- this proves TEST 10 did not
# also start failing that.
FE_TEST_CODE_PROBE="$REPO_ROOT/frontend/src/leak_probe_kindred2367_code.test.ts"
cleanup8() { rm -f "$FE_TEST_CODE_PROBE"; }
trap 'cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo 'export const UNIT = "Kitty"' > "$FE_TEST_CODE_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$FE_TEST_CODE_PROBE"
if [[ $rc -eq 0 ]]; then
  echo "PASS: a needle as fixture code in a frontend/src/** test file is still exempt"
else
  echo "FAIL: expected exit 0 for a needle as fixture code, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 12: a needle in a COMMENT inside a non-frontend test file MUST fail too ==="
# ⚠️ INVERTED IN kindred#2512. This asserted exit 0 until then, because #2367
# scoped its comment-scanning widening to frontend/src/** and said so:
# "leaves the pocketbase/ side for a future pass, rather than guessing at
# files another issue may be mid-edit on". This IS that future pass, so the
# scoping this test pinned is no longer the spec.
#
# It was not a hypothetical gap: eleven real comment hits were sitting in
# pocketbase/ Go test files, naming buildings and areas, with the guard green
# on every PR. They are scrubbed in the same change as this inversion.
#
# Fixture CODE in a test file remains exempt -- TEST 11 pins that for the
# frontend and the assertion below deliberately does not extend to it.
GO_TEST_PROBE="$REPO_ROOT/pocketbase/leak_probe_kindred2367_test.go"
cleanup9() { rm -f "$GO_TEST_PROBE"; }
trap 'cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
printf 'package pocketbase\n\n// Regression comment naming Kitty to explain a fixture below.\n' > "$GO_TEST_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$GO_TEST_PROBE"
if [[ $rc -eq 1 ]] && grep -q "leak_probe_kindred2367_test.go" <<<"$OUT"; then
  echo "PASS: a needle in a non-frontend test file's comment is caught"
else
  echo "FAIL: expected exit 1 naming the probe for a non-frontend test comment, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 13: a needle in a COMMENT under frontend/src/test/ (shared test helpers, not *.test.ts) must exit 1 too ==="
# A file directly under frontend/src/test/ -- the repo's real shared
# test-helper directory (mockData.ts, mocks/, testUtils.tsx, test-helpers.ts)
# -- has no '_test.' or '.test.' in its filename, so the guard's split can only
# recognise it as a test file through the 'tests?/' path-segment alternative
# ('/test/' is 'tests?' with the optional s absent). kindred#2367 added that
# alternative after a leak here fell through to the blanket code-hit exemption
# instead of the comment scan.
#
# The variable names this comment used to cite (FRONTEND_TEST_PATTERN,
# FRONTEND_TEST_RAW) went away with the frontend-only scoping in kindred#2512;
# the property they existed for is now carried by TEST_FILE_PATTERN's
# '^(.*/)?tests?/' alternative, and losing its '^' anchor is what TESTs 14-16
# exist to catch.
FE_TEST_DIR_PROBE="$REPO_ROOT/frontend/src/test/leak_probe_kindred2367_dir.ts"
cleanup10() { rm -f "$FE_TEST_DIR_PROBE"; }
trap 'cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
cat > "$FE_TEST_DIR_PROBE" <<'PROBE'
// Regression comment naming Kitty to explain a fixture below.
export {}
PROBE
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$FE_TEST_DIR_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a needle in a frontend/src/test/ comment, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "frontend/src/test/leak_probe_kindred2367_dir.ts:1:" <<<"$OUT"; then
  echo "FAIL: output missing frontend/src/test/ comment probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "PASS: a needle in a frontend/src/test/ file's comment is caught"

echo
echo "=== TEST 14: a needle in CODE in a NON-test file whose text contains 'tests/' must still fail ==="
# kindred#2512 review. The test/not-test split is matched against grep's whole
# `path:lineno:text` line, so before this was fixed a line's CONTENT could route
# its own file into the test bucket -- where code hits are exempt -- and the
# leak went unreported. The split now looks at the PATH FIELD ONLY.
CONTENT_TESTS_PROBE="$REPO_ROOT/api/leak_probe_kindred2512_content.py"
cleanup11() { rm -f "$CONTENT_TESTS_PROBE"; }
trap 'cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo 'FIXTURE = "tests/Tuolumne 1.json"' > "$CONTENT_TESTS_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$CONTENT_TESTS_PROBE"
if [[ $rc -eq 1 ]] && grep -q "api/leak_probe_kindred2512_content.py:1:" <<<"$OUT"; then
  echo "PASS: a 'tests/' substring in the LINE does not exempt a non-test file"
else
  echo "FAIL: expected exit 1 naming the probe; a line's text routed its file into the test bucket, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 15: 'latest/' in a line's text must not exempt a non-test file ==="
# The nastier half of TEST 14: 'latest/' CONTAINS 'test/', so the unanchored
# pattern fired on an ordinary version-path string with no test file in sight.
LATEST_PROBE="$REPO_ROOT/pocketbase/leak_probe_kindred2512_latest.go"
cleanup12() { rm -f "$LATEST_PROBE"; }
trap 'cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
printf 'package pocketbase\n\nvar Path = "latest/Manzanita 3"\n' > "$LATEST_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$LATEST_PROBE"
if [[ $rc -eq 1 ]] && grep -q "pocketbase/leak_probe_kindred2512_latest.go:3:" <<<"$OUT"; then
  echo "PASS: 'latest/' in a line's text does not exempt a non-test file"
else
  echo "FAIL: expected exit 1 naming the probe for a 'latest/' string, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 16: '_test.' inside a path-like STRING must not exempt a non-test file ==="
# Covers the other alternative of the split pattern. The needle itself sits
# inside the path-like literal here, which is how a fixture-path constant in
# production code would actually look.
STRPATH_PROBE="$REPO_ROOT/api/leak_probe_kindred2512_strpath.py"
cleanup13() { rm -f "$STRPATH_PROBE"; }
trap 'cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo 'FIXTURE = "golden/Tuolumne_1_test.json"' > "$STRPATH_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$STRPATH_PROBE"
if [[ $rc -eq 1 ]] && grep -q "api/leak_probe_kindred2512_strpath.py:1:" <<<"$OUT"; then
  echo "PASS: '_test.' inside a string literal does not exempt a non-test file"
else
  echo "FAIL: expected exit 1 naming the probe for a '_test.' string literal, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 17: the guard must never exit 1 with an empty report ==="
# kindred#2512 review. Under `set -euo pipefail` the test-bucket pipeline had
# no `|| true`: when its cityGeo/schoolGeo filter removed EVERY line of a
# non-empty test bucket, grep exited 1, pipefail propagated it and `set -e`
# killed the script mid-run -- exit 1 with nothing printed. A red guard with no
# message is worse than a wrong green, because there is nothing to act on.
# The scan root is narrowed so the planted comment is the only hit in the
# bucket; that is what makes the filter empty it.
SILENT_DIR="$REPO_ROOT/pocketbase/leak_probe_kindred2512_silent"
SILENT_PROBE="$SILENT_DIR/probe_test.go"
cleanup14() { rm -rf "$SILENT_DIR"; }
trap 'cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
mkdir -p "$SILENT_DIR"
printf 'package probe\n\n// See frontend/src/data/cityGeo.ts for why Tuolumne 1 matches there.\n' > "$SILENT_PROBE"
set +e
OUT=$(LODGING_SCAN_ROOTS="pocketbase/leak_probe_kindred2512_silent/" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -rf "$SILENT_DIR"
if [[ $rc -eq 1 && -z "${OUT//[[:space:]]/}" ]]; then
  echo "FAIL: the guard exited 1 and printed NOTHING -- a silent failure" >&2
  exit 1
fi
if [[ $rc -ne 0 ]]; then
  echo "FAIL: the only hit was filtered out, so the guard should report OK; got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q 'verify-no-hardcoded-lodging: OK' <<<"$OUT"; then
  echo "FAIL: expected the OK line, got: $OUT" >&2
  exit 1
fi
echo "PASS: a filter that empties the test bucket does not kill the guard"

echo
echo "=== TEST 18: a needle in a '#' COMMENT inside a test .sh file must fail ==="
# kindred#2512 review. The guard greps '*.sh', but drop_comment_hits.py knew
# only .py and the C-style suffixes and returned "no comment lines" for
# everything else -- so under --only-comments a shell comment was classified as
# code and silently exempted. The PR's own rule table said a test file's
# comment hits fail; for shell that was simply untrue.
SH_TEST_PROBE="$REPO_ROOT/scripts/dev/leak_probe_kindred2512_test.sh"
cleanup15() { rm -f "$SH_TEST_PROBE"; }
trap 'cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
printf '#!/usr/bin/env bash\n# Comment naming Tuolumne 1 to explain a fixture below.\n' > "$SH_TEST_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$SH_TEST_PROBE"
if [[ $rc -eq 1 ]] && grep -q "scripts/dev/leak_probe_kindred2512_test.sh:2:" <<<"$OUT"; then
  echo "PASS: a needle in a shell comment inside a test .sh file is caught"
else
  echo "FAIL: expected exit 1 naming the .sh test-comment probe, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 19: a needle in fixture CODE inside a test .sh file must still exit 0 ==="
# The mirror of TEST 18, and the reason TEST 18's fix had to teach the dropper
# shell comments rather than just exempt .sh wholesale: fixture code in a test
# file stays exempt in every language, shell included.
SH_TEST_CODE_PROBE="$REPO_ROOT/scripts/dev/leak_probe_kindred2512_code_test.sh"
cleanup16() { rm -f "$SH_TEST_CODE_PROBE"; }
trap 'cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
printf '#!/usr/bin/env bash\nUNITS="Manzanita 3"\n' > "$SH_TEST_CODE_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$SH_TEST_CODE_PROBE"
if [[ $rc -eq 0 ]]; then
  echo "PASS: a needle as fixture code in a test .sh file is still exempt"
else
  echo "FAIL: expected exit 0 for a needle as .sh fixture code, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 20: a needle in a comment inside an UNPARSEABLE .py test file must fail ==="
# kindred#2512 review. drop_comment_hits.py's docstring promises fail-OPEN --
# "a file that will not parse or read is treated as ALL CODE, so its hits
# survive" -- but under --only-comments "all code" means "all dropped", which
# is fail-CLOSED. A tokenize failure therefore made a real comment leak
# invisible. Unknown now means "keep the hit" in BOTH directions.
BROKEN_PY_PROBE="$REPO_ROOT/api/leak_probe_kindred2512_broken_test.py"
cleanup17() { rm -f "$BROKEN_PY_PROBE"; }
trap 'cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
printf '# Comment naming Manzanita to explain a fixture below.\nUNITS = (\n' > "$BROKEN_PY_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$BROKEN_PY_PROBE"
if [[ $rc -eq 1 ]] && grep -q "api/leak_probe_kindred2512_broken_test.py:1:" <<<"$OUT"; then
  echo "PASS: an unparseable test file keeps its hits instead of swallowing them"
else
  echo "FAIL: expected exit 1 naming the unparseable .py probe, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 21: a needle on the closing line of a JSX comment in a TEST .tsx file must fail ==="
# kindred#2512 review. TEST 7 plants the same shape in a NON-test file, which
# since #2512 never reaches drop_comment_hits.py at all -- so TEST 7 passes
# with the #2181 fused-brace logic deleted and cannot be the regression cover
# for it. This probe can: a test file's hits DO go through the dropper, and
# `*/}` on the closing line is exactly the shape the fusion exists to classify
# as comment rather than leftover code. Verified by mutation -- with the two
# `jsx and ...` branches disabled this probe reports exit 0 while TEST 7 still
# reports exit 1.
TSX_TEST_PROBE="$REPO_ROOT/frontend/src/leak_probe_kindred2512_jsx.test.tsx"
cleanup18() { rm -f "$TSX_TEST_PROBE"; }
trap 'cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
cat > "$TSX_TEST_PROBE" <<'PROBE'
export function Probe() {
  return (
    <div>
      {/* The area, because the row it came from is now behind a
          backdrop and "which Tioga is this" is the first question. */}
      <span>hi</span>
    </div>
  );
}
PROBE
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$TSX_TEST_PROBE"
if [[ $rc -eq 1 ]] && grep -q "frontend/src/leak_probe_kindred2512_jsx.test.tsx:5:" <<<"$OUT"; then
  echo "PASS: the JSX fused-brace classification is covered end-to-end"
else
  echo "FAIL: expected exit 1 naming line 5 of the JSX test probe, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 22: a LOWERCASE needle in a comment must fail ==="
# kindred#2512 review. The raw scan was case-sensitive, so the lowercase unit
# CODES the codebase actually uses in prose ("gt-<unit>", "<unit>-new-trailer")
# sailed past a needle list written in title case. Seven such comment hits were
# sitting in tracked source when this was found.
LOWER_PROBE="$REPO_ROOT/api/leak_probe_kindred2512_lower.py"
cleanup19() { rm -f "$LOWER_PROBE"; }
trap 'cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# comment naming manzanita in lowercase, deliberately.' > "$LOWER_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$LOWER_PROBE"
if [[ $rc -eq 1 ]] && grep -q "api/leak_probe_kindred2512_lower.py:1:" <<<"$OUT"; then
  echo "PASS: a lowercase needle in a comment is caught"
else
  echo "FAIL: expected exit 1 naming the lowercase probe, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 23: a needle in a COMMENT under tests/ must fail (kindred#2515) ==="
# kindred#2515: SCAN_ROOTS never included tests/, so nothing under the pytest
# tree was ever checked, in either column -- 17 real comment hits across two
# files sat there while this guard reported OK. This asserts the widening: a
# comment probe under tests/ must be caught with NO env override, the same way
# TEST 8 asserts scripts/ is a default root rather than an opt-in one.
TESTS_DIR_COMMENT_PROBE="$REPO_ROOT/tests/leak_probe_kindred2515.py"
cleanup20() { rm -f "$TESTS_DIR_COMMENT_PROBE"; }
trap 'cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# Regression comment naming Manzanita to explain a fixture below.' > "$TESTS_DIR_COMMENT_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$TESTS_DIR_COMMENT_PROBE"
if [[ $rc -eq 1 ]] && grep -q "tests/leak_probe_kindred2515.py:1:" <<<"$OUT"; then
  echo "PASS: a needle in a tests/ comment is caught with no env override"
else
  echo "FAIL: expected exit 1 naming the tests/ comment probe, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 24: under tests/, a COMMENT needle fails while FIXTURE CODE stays exempt ==="
# The mirror of TEST 23, and why kindred#2515 chose Option A over exempting
# tests/ wholesale: the existing test-file rule (TEST 11, TEST 19 for other
# roots) applies here unchanged -- a real unit name as fixture DATA is
# legitimate under tests/ exactly as it is under frontend/src/** or
# pocketbase/, so widening SCAN_ROOTS must not also start failing fixtures.
TESTS_DIR_CODE_PROBE="$REPO_ROOT/tests/leak_probe_kindred2515_code.py"
cleanup21() { rm -f "$TESTS_DIR_CODE_PROBE"; }
trap 'cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
# ONE probe carrying BOTH columns, not two probes carrying one each. An exit-0
# assertion over a code-only probe is an absence proof: it passes identically
# when tests/ is not scanned at all, so on its own it cannot tell "fixture code
# is exempt" from "this file was never read". Pairing the two columns in a
# single file forces the guard to exit 1 -- proving the file WAS scanned -- and
# then asserting the report names only the comment line proves the code line
# was seen and deliberately exempted. TEST 23 pins the same directory is
# scanned; this pins the split within it.
cat > "$TESTS_DIR_CODE_PROBE" <<'PROBE'
UNIT = "Manzanita 3"
# Manzanita 3
PROBE
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$TESTS_DIR_CODE_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 (the comment line must fail) for the mixed probe under tests/, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
probe_lines=$(echo "$OUT" | grep -c "leak_probe_kindred2515_code.py" || true)
if [[ $probe_lines -eq 1 ]] && echo "$OUT" | grep -q "leak_probe_kindred2515_code.py:2"; then
  echo "PASS: under tests/, the comment line fails and the fixture-code line stays exempt"
else
  echo "FAIL: expected exactly one reported line, the COMMENT at :2; got $probe_lines line(s)" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 25: registry-derived needles catch a hyphenated code AND an area name never in FALLBACK_NEEDLES (kindred#2551) ==="
# Option B (kindred#2551): when a registry is readable, NEEDLES is built from
# it -- name, code, and alias_string, for both units and areas -- rather than
# sampled by hand. This is a FICTIONAL two-unit, one-area registry, never the
# real one, so this suite stays reproducible with or without kindred-local
# checked out. It plants a hyphenated lowercase CODE in a comment -- the exact
# shape that was invisible under Option A's own reasoning, since a code-form
# needle now exists in the pattern as its own literal rather than needing a
# separator-tolerant rewrite of a space-form one.
FICTIONAL_REGISTRY=$(mktemp)
cat > "$FICTIONAL_REGISTRY" <<'REGISTRY'
{
  "_notes": ["fictional registry for kindred#2551 self-tests -- not real data"],
  "areas": [
    {"code": "quiet-loop", "name": "Quiet Loop"}
  ],
  "units": [
    {"area": "quiet-loop", "code": "north-ridge-3", "name": "North Ridge 3"},
    {"area": "quiet-loop", "code": "lantern", "name": "Lantern"}
  ],
  "aliases": []
}
REGISTRY
REGISTRY_CODE_PROBE="$REPO_ROOT/bunking/leak_probe_kindred2551_code.py"
cleanup22() { rm -f "$FICTIONAL_REGISTRY" "$REGISTRY_CODE_PROBE"; }
trap 'cleanup22; cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# See north-ridge-3 for the shape this handles.' > "$REGISTRY_CODE_PROBE"
set +e
OUT=$(LODGING_REGISTRY_PATH="$FICTIONAL_REGISTRY" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$REGISTRY_CODE_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a registry-derived hyphenated code, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "bunking/leak_probe_kindred2551_code.py:1:" <<<"$OUT"; then
  echo "FAIL: output missing the registry-code probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "needle source = registry" <<<"$OUT"; then
  echo "FAIL: expected the guard to announce registry mode, got: $OUT" >&2
  exit 1
fi
if ! grep -q "4 terms" <<<"$OUT"; then
  echo "FAIL: expected exactly 4 distinctive terms (the fictional registry's 2 multi-token names + 2 hyphenated codes; its 2 bare single tokens must be excluded), got: $OUT" >&2
  exit 1
fi
echo "PASS: a registry-derived hyphenated code is caught, and the guard announces registry mode with the right term count"

echo
echo "=== TEST 26: the distinctiveness filter excludes a bare single-token registry entry, even when it reads as an ordinary word (kindred#2551) ==="
# The other half of Option B's acceptance criterion: a registry value with no
# space and no hyphen is exactly the false-positive class this guard's own
# header warns about (measured against the real registry: 38 of 366 distinct
# terms), so it must never enter the pattern. Reuses the same fictional
# registry as TEST 25 -- "lantern" there is a bare single-token unit code AND
# name, deliberately chosen to also be ordinary English prose.
REGISTRY_WORD_PROBE="$REPO_ROOT/bunking/leak_probe_kindred2551_word.py"
cleanup23() { rm -f "$REGISTRY_WORD_PROBE"; cleanup22; }
trap 'cleanup23; cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# The lantern by the trailhead flickered all night.' > "$REGISTRY_WORD_PROBE"
set +e
OUT=$(LODGING_REGISTRY_PATH="$FICTIONAL_REGISTRY" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$REGISTRY_WORD_PROBE"
if [[ $rc -ne 0 ]]; then
  echo "FAIL: expected exit 0 -- a bare single-token registry entry must not become a needle, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "needle source = registry" <<<"$OUT" || ! grep -q "4 terms" <<<"$OUT"; then
  echo "FAIL: expected registry mode with 4 terms (proving the single-token entries were excluded, not just untested), got: $OUT" >&2
  exit 1
fi
echo "PASS: an ordinary-English-word single-token registry entry does not trip the guard"
rm -f "$FICTIONAL_REGISTRY"

echo
echo "=== TEST 27: with no registry available, the guard falls back to the committed sample and says so (kindred#2551) ==="
# Every test above this one already runs in forced-fallback mode (the
# LODGING_REGISTRY_PATH export near the top of this file points nowhere), so
# this is the first to actually ASSERT the announcement rather than only
# relying on the fallback behind the scenes. FALLBACK_NEEDLES carries 15
# pipe-separated terms today (verify-no-hardcoded-lodging.sh); this pins that
# the count in the announcement is computed, not stale, without hardcoding the
# sample's own content here.
FALLBACK_PROBE="$REPO_ROOT/bunking/leak_probe_kindred2551_fallback.py"
cleanup24() { rm -f "$FALLBACK_PROBE"; }
trap 'cleanup24; cleanup23; cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# comment naming Wawona to explain a fixture below.' > "$FALLBACK_PROBE"
set +e
OUT=$("$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$FALLBACK_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 for a FALLBACK_NEEDLES hit with no registry available, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "bunking/leak_probe_kindred2551_fallback.py:1:" <<<"$OUT"; then
  echo "FAIL: output missing the fallback probe file:line" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "needle source = fallback sample (15 terms)" <<<"$OUT"; then
  echo "FAIL: expected the guard to announce fallback mode with 15 terms, got: $OUT" >&2
  exit 1
fi
echo "PASS: an unreadable registry path falls back to the committed sample and announces it"

echo
echo "=== TEST 28: a present but MALFORMED registry falls back gracefully, never silently (kindred#2551) ==="
# A guard that silently degrades to a smaller needle list while still printing
# OK is worse than one that fails -- the owner's own framing for this
# decision. A malformed registry must not crash the script (set -euo pipefail
# makes an uncaught python traceback fatal) and must not produce an EMPTY
# pattern that matches nothing while reporting registry mode; it must fall
# back to FALLBACK_NEEDLES and say so, the same as a missing file.
MALFORMED_REGISTRY=$(mktemp)
echo '{ this is not valid json' > "$MALFORMED_REGISTRY"
MALFORMED_PROBE="$REPO_ROOT/bunking/leak_probe_kindred2551_malformed.py"
cleanup25() { rm -f "$MALFORMED_REGISTRY" "$MALFORMED_PROBE"; }
trap 'cleanup25; cleanup24; cleanup23; cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
echo '# comment naming Wawona to explain a fixture below.' > "$MALFORMED_PROBE"
set +e
OUT=$(LODGING_REGISTRY_PATH="$MALFORMED_REGISTRY" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$MALFORMED_REGISTRY" "$MALFORMED_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 (fallback still catches the sample needle), got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "needle source = fallback sample (15 terms)" <<<"$OUT"; then
  echo "FAIL: a malformed registry must fall back to the sample and announce it, got: $OUT" >&2
  exit 1
fi
echo "PASS: a malformed registry degrades to the fallback sample instead of crashing or silently passing"

echo
echo "=== TEST 29: stray stderr from the needle builder must NEVER dump the needle pattern (kindred#2573) ==="
# ⚠️ THIS IS A PRIVACY TEST, not a correctness one, and it guards a PUBLIC repo.
#
# The guard used to invoke build_lodging_needles.py with `2>&1`, merging the
# builder's stderr into the SAME variable that carries its stdout -- and its
# stdout IS the pattern: every unit name, area name, code and alias string in
# the registry, '|'-joined. Any stderr at all from an OTHERWISE SUCCESSFUL
# build then made `head -n1` non-numeric, and the "returned unexpected output"
# branch echoed that whole variable to stderr. On a public repo that is the
# entire registry printed into a world-readable Actions log -- and the guard
# still exited 0 and printed OK, so nothing about the run looked wrong.
#
# The trigger needs no bug in the builder. A DeprecationWarning, PYTHONDEVMODE,
# a sitecustomize/.pth print, or a diagnostic someone adds later all produce it.
# This test simulates exactly that shape: a sitecustomize.py on PYTHONPATH
# writing one line to stderr at interpreter startup.
#
# The registry here is FICTIONAL, so the suite proves the property without ever
# needing the real one -- what it asserts is that NO term from whichever
# registry was read reaches the guard's output.
STRAY_PYPATH=$(mktemp -d)
cat > "$STRAY_PYPATH/sitecustomize.py" <<'PYSTRAY'
import sys

print("kindred2573-stray-stderr", file=sys.stderr)
PYSTRAY

# Shared by TESTs 29 and 30. Six distinctive terms: two for the area
# (name + code), two for the plain unit, two for the parenthesised one. The
# bare single-token unit contributes none -- see TEST 26. The parenthesised
# name deliberately does NOT contain a shorter needle as a prefix: when it
# did, TEST 30's probe line matched that shorter needle instead and passed
# without the trailing-anchor fix ever being made.
ANCHOR_REGISTRY=$(mktemp)
cat > "$ANCHOR_REGISTRY" <<'REGISTRY'
{
  "_notes": ["fictional registry for kindred#2573 self-tests -- not real data"],
  "areas": [
    {"code": "quiet-loop", "name": "Quiet Loop"}
  ],
  "units": [
    {"area": "quiet-loop", "code": "north-ridge-3", "name": "North Ridge 3"},
    {"area": "quiet-loop", "code": "lantern-house-annex", "name": "Lantern House (Annex)"},
    {"area": "quiet-loop", "code": "lantern", "name": "Lantern"}
  ],
  "aliases": []
}
REGISTRY
cleanup26() { rm -rf "$STRAY_PYPATH"; rm -f "$ANCHOR_REGISTRY"; cleanup25; }
trap 'cleanup26; cleanup24; cleanup23; cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM

set +e
OUT=$(PYTHONPATH="$STRAY_PYPATH" LODGING_REGISTRY_PATH="$ANCHOR_REGISTRY" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e

# Prove the simulation actually fired before trusting what it proves. A
# sitecustomize that never got imported would make every assertion below pass
# vacuously -- the exact false-green shape this whole suite exists to prevent.
if ! grep -q "kindred2573-stray-stderr" <<<"$OUT"; then
  echo "FAIL: the stray-stderr simulation did not fire (no sitecustomize marker in the output), so this test proves nothing" >&2
  echo "$OUT" >&2
  exit 1
fi
leaked=0
for term in "Lantern House (Annex)" "lantern-house-annex" "North Ridge 3" "north-ridge-3" "Quiet Loop" "quiet-loop"; do
  if grep -qF -- "$term" <<<"$OUT"; then
    leaked=$((leaked + 1))
  fi
done
if [[ $leaked -ne 0 ]]; then
  # Deliberately does NOT echo $OUT: on a real registry that is the leak itself.
  echo "FAIL: $leaked registry term(s) reached the guard's output when the builder emitted stray stderr" >&2
  exit 1
fi
if [[ $rc -ne 0 ]]; then
  echo "FAIL: expected exit 0 on a clean tree, got $rc" >&2
  exit 1
fi
if ! grep -q "needle source = registry" <<<"$OUT"; then
  echo "FAIL: stray stderr must not even degrade the mode -- expected registry mode, got: $(grep 'needle source' <<<"$OUT")" >&2
  exit 1
fi
echo "PASS: builder stderr is captured apart from the pattern -- no registry term reaches the output, and the mode is unaffected"

echo
echo "=== TEST 30: a registry term ENDING in a non-word character must still be catchable (kindred#2573) ==="
# build_lodging_needles.py wrapped every term in \b...\b unconditionally. A
# TRAILING \b after a non-word character is UNSATISFIABLE: \b needs a word/
# non-word transition, and after ')' the next character is either end-of-line
# or punctuation/space -- never a word character. Every such needle sat in the
# pattern and could never match, which is a silent-clean hole, not a loud one.
# Measured on the real registry: ~30 of its 328 distinctive terms end in a
# non-word character.
#
# The fix anchors each EDGE only when that edge's own character is a word
# character -- it does NOT drop \b wholesale, which would re-open the
# false-positive class the leading anchor exists for. Line 1 of the probe below
# pins that half: an ordinary word that merely ENDS with a needle's text must
# still not match.
ANCHOR_PROBE="$REPO_ROOT/bunking/leak_probe_kindred2573_anchor.py"
cleanup27() { rm -f "$ANCHOR_PROBE"; cleanup26; }
trap 'cleanup27; cleanup24; cleanup23; cleanup21; cleanup20; cleanup19; cleanup18; cleanup17; cleanup16; cleanup15; cleanup14; cleanup13; cleanup12; cleanup11; cleanup10; cleanup9; cleanup8; cleanup7; cleanup6; cleanup5; cleanup4; cleanup3; cleanup' EXIT INT TERM
{
  echo '# Prose about a disquiet loop of thought -- must NOT match.'
  echo '# The layout mirrors Lantern House (Annex)'
} > "$ANCHOR_PROBE"
set +e
OUT=$(LODGING_REGISTRY_PATH="$ANCHOR_REGISTRY" "$GUARD_SCRIPT" 2>&1)
rc=$?
set -e
rm -f "$ANCHOR_PROBE"
if [[ $rc -ne 1 ]]; then
  echo "FAIL: expected exit 1 -- a needle ending in ')' must still be catchable, got $rc" >&2
  echo "$OUT" >&2
  exit 1
fi
if ! grep -q "6 terms" <<<"$OUT"; then
  echo "FAIL: expected 6 distinctive terms from the fictional registry, got: $(grep 'needle source' <<<"$OUT")" >&2
  exit 1
fi
probe_lines=$(grep -c "leak_probe_kindred2573_anchor.py" <<<"$OUT" || true)
if [[ $probe_lines -eq 1 ]] && grep -q "leak_probe_kindred2573_anchor.py:2:" <<<"$OUT"; then
  echo "PASS: the parenthesised needle is caught at :2, and the leading anchor still suppresses the :1 false positive"
else
  echo "FAIL: expected exactly one reported line, the one at :2; got $probe_lines line(s)" >&2
  echo "$OUT" >&2
  exit 1
fi

echo
echo "=== TEST 31: CI must ASSERT registry mode, not merely let the guard announce it (kindred#2573) ==="
# The announcement the guard prints is advisory: nothing in CI reads it. The
# clone-kindred-local action copies with `2>/dev/null || true`, so if the
# registry is renamed or moved in kindred-local the file simply never arrives,
# the guard prints "fallback sample", exits 0, CI Gate goes green -- and
# stays green forever, with the deploy-key cost paid for nothing. That is the
# kindred#1867 silent-clean class one level up.
#
# ⚠️ These are SOURCE-GREP anchors: the literals below must stay byte-identical
# in the `guards` job of .github/workflows/ci.yml, which runs this guard. If you
# reword that step or move the guard to another job, update this test. Scoped
# to that job's block: the registry path is also named in comments elsewhere in
# ci.yml, so an unscoped grep would stay green after the assertion is deleted.
CI_WORKFLOW="$REPO_ROOT/.github/workflows/ci.yml"
if [[ ! -f "$CI_WORKFLOW" ]]; then
  echo "FAIL: $CI_WORKFLOW not found" >&2
  exit 1
fi
GUARDS_JOB=$(awk '/^  guards:$/{f=1;print;next} /^  [a-z][a-z0-9_-]*:$/{f=0} f' "$CI_WORKFLOW")
if [[ -z "$GUARDS_JOB" ]]; then
  echo "FAIL: ci.yml has no 'guards' job -- where does the lodging guard run?" >&2
  exit 1
fi
if ! grep -q 'run: ./scripts/dev/verify-no-hardcoded-lodging.sh\|OUT=$(./scripts/dev/verify-no-hardcoded-lodging.sh' <<< "$GUARDS_JOB"; then
  echo "FAIL: ci.yml's guards job does not run the lodging guard" >&2
  exit 1
fi
if ! grep -q 'needle source = registry' <<< "$GUARDS_JOB"; then
  echo "FAIL: ci.yml never asserts the guard ran in registry mode -- a silent downgrade to the fallback sample would pass CI forever" >&2
  exit 1
fi
if ! grep -q '! -r config/lodging_registry.json' <<< "$GUARDS_JOB"; then
  echo "FAIL: ci.yml never asserts the registry file actually arrived from kindred-local" >&2
  exit 1
fi
echo "PASS: ci.yml asserts both that the registry arrived and that the guard consumed it"

echo
echo "All tests passed."
