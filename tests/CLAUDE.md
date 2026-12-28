# tests/

Pytest for Python (`bunking/` + `api/`). See `frontend/CLAUDE.md` for Vitest. Layout: `unit/` (mirrors `api/`, `bunking/`, `scripts/`, …), `integration/` (`pocketbase/`, `solver/`, `sync/`), `e2e/`, `performance/`, plus `fixtures/` and `setup/`.

## Marker discipline — strict mode

`pyproject.toml` runs pytest with strict marker mode. **An unregistered marker is a failure.** When adding a marker, register it in `pyproject.toml` first.

### Skipped-in-CI tests

What actually gates a test out of CI and pre-push is the `SKIP_POCKETBASE_TESTS` env var (both set it), applied in conftests rather than by marker name:

| Gate | Effect |
|------|--------|
| `tests/integration/sync/` | Ignored when `SKIP_POCKETBASE_TESTS` is set (`tests/integration/conftest.py`). `integration/solver/` is pure Python and **always runs**. |
| `tests/integration/pocketbase/` | Skipped when `SKIP_POCKETBASE_TESTS` is true, so not in pre-push or the main Python job. CI runs it in a job of its own, `tests-pocketbase`, which builds the server. Locally it needs `cd pocketbase && go build -o pocketbase .`; without it, it skips, or fails if you set `SKIP_POCKETBASE_TESTS=false`. |
| `tests/e2e/`, `tests/performance/` | Ignored when `SKIP_POCKETBASE_TESTS` is set; they run in CD against the booted stack. |
| `requires_pb_db` (`tests/markers.py`) | A `skipif` on the same env var. Hits PocketBase's SQLite directly, so it needs a real `data.db`. Runs locally and in CD. |
| `ai_required`, `pocketbase_required` | Registered in `pyproject.toml` as labels (`pocketbase_required` is used once, in `tests/unit/sync/test_schema_validation.py`; `ai_required` by nothing yet). Neither skips anything by itself, so do not rely on them to keep a test out of CI. Run those tests locally with `AI_API_KEY` set / `./scripts/start_dev.sh` up. |

**CI passing does not mean these tests passed**, except `integration/pocketbase/`, which CI Gate reads. Verify locally before merging features that touch AI or DB paths.

## No live servers, no public network

A test may only connect to a server it started itself. Any other connection or name lookup (the dev PocketBase, a public API) is refused by `tests/_network_guard.py`, and the test fails even when the app catches the error. The failure names the address and the line that called it: mock that call.

Four folders are exempt because they need a server: `integration/sync/`, `integration/pocketbase/` (which starts its own), `e2e/` and `performance/`. A test that needs one goes there. Programs a test starts are not covered, so check those yourself.

## A warning fails the run

`filterwarnings` in `pyproject.toml` turns every warning into an error, ours and a library's, locally and in CI. Fix the cause. An `ignore` line is for a third-party warning that cannot be fixed, with the reason beside it.

- **`coroutine ... was never awaited`** is nearly always an `AsyncMock` standing in for something synchronous, often the value an unconfigured async method returns. Give that method a `return_value`, or use `MagicMock`. It can be reported against a later test than the one that made the mock; `PYTHONTRACEMALLOC=30` shows where it was made.
- **`ResourceWarning`** (an unclosed file, socket or SQLite connection) is printed but does not fail: it is raised whenever the garbage collector gets to the object. Close it anyway. `sqlite3`'s own `with` block commits and does not close.

## Test data — fictional only

NEVER use real camper/parent/staff/school names in tests, fixtures, comments, or assertions. Per `CLAUDE.md`:

- **People, schools, cities**: `tests/fixtures/fictional_people.json`. New tests, mocks, previews, docs, issues and PRs take their names from it.
- **Phone/email**: 555-0100, <test@example.com>
- **IDs**: 1000001, 1000002 (generic, not real CampMinder IDs)

If you find real names in existing tests, replace them in the same PR.

**What the list holds.** `people` is 96 `[first, last, fit]` rows, where `fit` is `f`, `m` or `x` (either). No two share a first name, a surname or initials, so a full board is easy to read. `edge_cases` keeps the awkward names apart: hyphens, accents, very long and short names, siblings, nickname pairs, two people with one name. Use those on purpose.

In a test, type a name from the list. A seeder or mock that needs many people loads the file, from the repo root:

```python
import json
from pathlib import Path

PEOPLE = json.loads(Path("tests/fixtures/fictional_people.json").read_text(encoding="utf-8"))["people"]
WOMEN = [p for p in PEOPLE if p[2] != "m"]  # men: p[2] != "f"

def person(i, pool=PEOPLE):
    """The i-th person: the same one every run, all different for the first len(pool) ** 2."""
    n = len(pool)
    return pool[i % n][0], pool[(i + i // n) % n][1]
```

For a family, give one person's surname to the next few first names. Don't pick at random, and don't copy a short list into the seeder.

**The old five** (Emma Johnson, Liam Garcia, Olivia Chen, Riley Sam, Samuel Johnson) and the old schools (Riverside Elementary, Oak Valley Middle, Hillcrest High) are still valid where tests already use them. Leave those tests alone, but don't use them in new work.

## TDD discipline

Write failing tests **first**, verify they fail (red phase), then implement. Tests and implementation can land in the same commit (squash merge), but the workflow must be tests-first. **Modifying tests to match implementation behavior is forbidden** — tests are the spec.

## Run commands

```bash
uv run pytest tests/                                # all (CI markers respected)
uv run pytest tests/path/test_file.py::test_name    # single test
uv run pytest tests/ -k "keyword"                   # by keyword
SKIP_POCKETBASE_TESTS=true uv run pytest tests/     # explicit skip even locally
```

Pre-push runs type checks and fast linters (mypy, tsc, go build, ruff, shellcheck, pb-js-lint, markdownlint, guide-facts and api-types freshness) **plus the full mockable Python suite** (`SKIP_POCKETBASE_TESTS=true uv run pytest tests/ -n auto`). Vitest, eslint and golangci-lint are CI-only — a clean pre-push does not cover them. DB/server-coupled tests (`requires_pb_db`, `integration/sync/`, `e2e/`, `performance/`) are skipped on both pre-push and CI — run them locally with a running dev server.

## Worktree gotcha

Worktrees don't have a running PocketBase by default. `integration/sync/` run with `SKIP_POCKETBASE_TESTS=false` will fail in a fresh worktree until `./scripts/start_dev.sh` is up. **Expected behavior, not a bug.** `requires_pb_db` tests (e.g. `test_metrics_retention.py`) need no server: they read the worktree's own `data.db`. Don't "fix" by mocking the DB — see the no-mock-DB rule in your reviewer's feedback.

## Coverage

`.coverage` is a generated binary artifact — never `Read` it as a file. Use `uv run coverage report` instead.

## Mutation gate (aid code)

CI's **Aid Mutation Gate** (`scripts/ci/mutation_gate.py`, owner's rule of 2026-12-07) runs mutmut on every PR that touches `bunking/financial_aid/`. It generates the mutants, runs only the ones on lines the PR changed, and fails if **any of them survives**. Old gaps in code you did not touch are not your PR's problem; a line you touch is.

- **When it fails**, the annotation names the line and the mutant. Read it with `uv run mutmut show <name>`, then write the test that tells the original from the mutant. That is usually the missing half of a condition (`a and b` tested only with both true) or a boundary (`<` vs `<=` never pinned).
- **When no test can tell them apart** (the mutant cannot change behaviour), mark the line `# pragma: no mutate  # <why>`. Say why; a bare pragma is a review finding.
- **Run it locally** before pushing aid work: `kheavy uv run python scripts/ci/mutation_gate.py --base origin/main`. It uses the CPUs it may run on, capped by kheavy's 12. A one-line change in `engine.calculate` took 78 s here on 2026-12-09 (3 mutants), against 178 s when the gate still ran all 300 of that function's mutants. Most of the fixed cost is mutmut's "which tests reach which function" pass over `tests/unit/bunking/financial_aid/` and `tests/unit/api/services/` (~8,500 tests, ~45 s on 12 xdist workers). The output streams, stamped with minutes since the start; CI also uploads the `.meta` verdicts as the `mutmut-verdicts` artifact, even for a failed or cancelled run.
- **mutmut never mutates** a decorated function (`@property`, pydantic `@model_validator`, `@computed_field`; a lone `@staticmethod`/`@classmethod` is fine), a Protocol method, or a module- or class-level line. The gate cannot check a change there, so **it fails** (owner, 2026-12-07), naming each such function. Move the logic into a plain module-level helper and call it from the decorated function; the gate mutates the helper. Module- and class-level lines (e.g. pydantic `Field(ge=, le=)` limits) are still unchecked and unflagged, since a flag there would fire on every import or docstring edit. The aid field limits are pinned instead by `tests/unit/bunking/financial_aid/test_field_limits.py`: a PR that changes a limit on purpose updates the pinned value there in the same PR.
- **String mutations are off** in `[tool.mutmut]`: they only reword messages. A string the logic compares is still covered through the `==` on its line.
- **A whole-package run** (`kheavy uv run mutmut run --max-children 12`) is 11,588 mutants as of 2026-12-09. At about 6,800, on 2026-12-07, it took about 20 minutes here and left 257 of 1,982 rules mutants and 865 of 4,783 calculator and decisions mutants alive; about half were message wording.
- Tests that read files from disk need those files in `also_copy`. Tests that scan the whole repo fail in mutmut's partial copy, or crawl through its ~100x inflated copy of the aid code; `--deselect` them in `pytest_add_cli_args` (tests-python still runs them). `test_mutation_gate.py` fails if a deselected test is renamed, since its `--deselect` would silently stop matching.
