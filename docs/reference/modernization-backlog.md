# Modernization Backlog

Reference audit of modern language/tooling features available to Kindred but not yet adopted. Generated from a comprehensive audit across Python, Go, TypeScript/React, and infrastructure layers.

**Last checked against the tree: 2026-12-27.** Counts in the "Shipped", "Surveyed" and "Retired" tables are from the day of each audit and are kept as a record. Don't size new work from them.

**Status legend:** HIGH = real behavioral/robustness benefit, MEDIUM = readability/consistency win, LOW = polish / defer.

**What is open:**

| Section | Open |
|---|---|
| §1 Python | The docstring lint row. No language row until 3.15 |
| §2 Go | A pass for Go 1.27, which `go.mod` now requires. `encoding/json/v2` needs an owner decision first |
| §3 Frontend | One row: React Query `queryOptions` + `skipToken`. A pass is due for Node 26 and TypeScript 7 |
| §4 Infrastructure | A guard against two releases at once, plus optional items |

**Old forms come back.** The closed sections describe a sweep, not a rule that holds. Seven months later new code had brought back some `sort.Slice` and `interface{}` in Go, `range(0, len(x), n)` chunkers and `TypeVar` in Python, and `[...arr].sort()` and `<Context.Provider>` in the frontend. No lint rule stops them. If one matters, turn on a lint rule; don't sweep again.

**Execution model:** Work this backlog one layer at a time (one PR per language/concept) rather than a single mega-PR. There is no order between sections — pick by real-world signals (active PRs, blast radius, idle slot).

**Section lifecycle:** Open language sections start in single-table audit format. On the first execution loop they're restructured to §a/§b/§c per `modernization-prompts.md` Part A (concrete rewrites + honest survey status + ranked execution order). Once every row has shipped, been skipped or been deferred, the section collapses to a closeout summary: wins, deferrals, retired false positives, surveyed clean. §1 and §2 are there; §3 is there except for one row. §4 (Infrastructure) is a hardening checklist — different artifact, no lifecycle.

**Companion doc:** Ship rows by following `modernization-prompts.md` (Part B for execution, Part A for re-running an audit). It names the false-positive lesson explicitly — every grep hit must be inspected with surrounding context before it lands in §a.

---

## 0. Cross-cutting fixes (originating PR #972 + follow-ups)

All shipped, in PR #972 (Apr 2026) and its follow-ups:

- **Language versions** in `CLAUDE.md` and `README.md` match the toolchain files. The current versions live in `.python-version`, `pocketbase/go.mod`, `.nvmrc` and `frontend/package.json`; don't copy them here.
- **`ruff.toml`** — `target-version = "py314"`.
- **`ortools` from PyPI** (#1038), not a GitHub release URL. PyPI publishes cp314 wheels. Re-survey on the next ortools major bump.
- **`.coderabbit.yaml`** — path-scoped guidance per surface (Python 3.14, Go idioms including the `slog.SetDefault` false positive, PocketBase migration syntax, frontend conventions, solver invariants, fictional test data). The `docstrings`, `title`, `description` and `issue_assessment` pre-merge checks are deliberately off.
- **`AGENTS.md`** — **decided not to add.** The only consumers of agent-instruction files in this repo are Claude Code and CodeRabbit, and CodeRabbit already scans `**/CLAUDE.md`. AGENTS.md would duplicate the CLAUDE.md hierarchy without serving a distinct audience. Revisit if Codex / Cursor / Jules adoption ever happens.

---

## 1. Python — closed at 3.14 (May 2026)

**Toolchain at closeout:** Python 3.14.2 (`requires-python = ">=3.14"`, `.python-version` = `3.14`); `ruff.toml target-version = "py314"`.
**Idiom level pre-audit:** mixed 3.10–3.12 — 510 redundant `from __future__ import annotations`, 24 `range(0, len(x), n)` chunkers, 35 `asyncio.gather` sites, 1 explicit `T = TypeVar(...)`.
**Idiom level post-audit:** through 3.14 except the deferred + skipped rows below.
**Next-audit floor:** features added in Python 3.15+. Don't re-survey 3.10–3.14 — outcomes captured below.

Baseline was already strong at audit: Pydantic v2 everywhere, `from datetime import UTC` in 23 files (zero `timezone.utc` left), PEP 585 builtin generics (`dict[str, X]`) and PEP 604 `X | Y` unions throughout, `StrEnum` in 4 files, three functions already on PEP 695 scoped generics, f-strings clean, mypy `strict = true`, no `Union`/`Optional`/`Dict`/`List`/`Tuple` typing imports outside docstrings.

### Shipped

5 PRs landed 5 distinct rewrites across the `api/` and `bunking/` layers:

| PR | Rewrite | Scope |
|---|---|---|
| #1574 | PEP 695 scoped generic `[T]` + drop the module-level `TypeVar` (3.12) | `phase3_disambiguation_service.py` |
| #1575 | enable ruff `PLC0415` (`import-outside-toplevel`) + sweep 108 production import-hoists (+4 `# noqa` for genuine circular-import / test-monkeypatch cases); `tests/**` per-file-ignored | repo-wide |
| #1578 | drop redundant `from __future__ import annotations` (PEP 649, 3.14) — 467 deleted, **43 `if TYPE_CHECKING:` files kept** (load-bearing under PEP 649, *not* PEP 563) | repo-wide |
| #1579 | `dataclasses.replace` → `copy.replace` (3.13) — 3 callsites + spec-lock test | `bunking/` |
| #1582 | `range(0, len(x), n)` chunkers → `itertools.batched` (3.12) — 23 sites / 10 files, all `strict=False`, tuple-vs-slice inspected per site (3 helpers widened `list`→`Sequence`, 2 list-comp forms kept via `[list(b) for b in batched(...)]`) | `api/`, `bunking/` |

**Audit-count corrections found during execution** (counts decay — see Process lessons): `PLC0415` was 1,871 hits, not "1 known"; `__future__` redundancy was 467, not all 510; `itertools.batched` was 23 sites/10 files, not "24/12"; `asyncio.gather` was 35/13, not "35/11".

### Deferred

- **PEP 750 t-strings (3.14)** — `grep -rEn "f['\"](SELECT|INSERT|UPDATE|DELETE|CREATE TABLE|ALTER TABLE|DROP) " …` → 5 SQL f-strings in `scripts/setup/seed_from_prod.py` (3), `tests/test_seed_from_prod.py` (1), plus 2 multiline in `api/services/metrics_sql_repository.py`. None are user-input-driven (table/column identifiers only), and PocketBase/SQLite expose no t-string-aware API. Re-evaluate when a downstream library accepts `Template`.

### Skipped

- **`asyncio.gather` → `asyncio.TaskGroup` (3.11)** — 35 `gather` calls across **13 files** (the §a draft said "35 across 11"; it missed `comparison`/`day1`/`retention_trends` and listed `velocity_service`, which has none). **Skipped after in-context audit (Rule 1):** every site is a homogeneous `a, b = await gather(...)` positional-unpack fan-out with no local `try/except`. TaskGroup trades that one-liner for `create_task` + `.result()` boilerplate across ~34 sites to harden an error path that the global `@app.exception_handler(Exception)` (`api/main.py`) already collapses to the same generic 500 — `ExceptionGroup` ⊆ `Exception`, so client-facing behavior is unchanged. The only behavioral delta is direct-call tests asserting a concrete type (`pytest.raises(RuntimeError)`) that would have to become `ExceptionGroup`. Net: readability regression across ~34 sites > marginal sibling-cancellation gain on a rarely-hit error path for read-only fan-outs. The `return_exceptions=True` site at `batch_processor.py` was excluded regardless (different pattern — it deliberately collects exceptions). **That case has since appeared:** the weekend services (`api/services/lodging_roster_service.py`, `lodging_attribution_service.py`) use `TaskGroup` for fan-outs that open one group per weekend, or where one read may degrade while the others must not fail. New code of that shape follows them; the plain positional fan-outs stay on `gather`.

### Surveyed clean / dismissed (no candidates) — search expressions retained

Grepped at audit time; recorded so the next pass (3.15+) knows where this one stopped looking. Features found **already adopted** are folded into the baseline paragraph above (`datetime.UTC`, PEP 585/604, `StrEnum`, partial PEP 695).

| Feature | Status | Evidence |
|---|---|---|
| `match` statement (PEP 634, 3.10) | dismissed | `grep -rEn '^\s*match [a-zA-Z_(]' …` → 0 real `match X:`; the 16 hits were `match = regex.match(...)`. 18 `elif isinstance` candidates all 2-branch or mixed value/type predicates — see Retired |
| `tomllib` (3.11) | dismissed | `grep -rn 'import tomli\|import toml\b\|from tomli\|from toml ' …` → 0; no runtime TOML parsing |
| `typing.Self` (3.11) | dismissed | `grep -rln 'from typing import.*Self\b\|typing\.Self\b' …` → 0; `grep -rEn 'def [a-z_]+\(cls,?.*\) -> ["\047][A-Z]' …` → 0 awkward forward refs |
| `ExceptionGroup` / `except*` (3.11) | dismissed | `grep -rn 'ExceptionGroup\|except\*' …` → 0 (the `return_exceptions=True` site was the TaskGroup target — now skipped) |
| `typing.LiteralString` (3.11) | dismissed | `grep -rn 'LiteralString' …` → 0; no SQL-builder layer (raw SQL is in scripts/tests only) |
| PEP 695 `type` statement / `TypeAlias` (3.12) | dismissed | `grep -rn 'TypeAlias\b' …` → 0; `grep -rEn '^type [A-Z]' …` → 0; no aliases to migrate |
| `@override` decorator (3.12) | surveyed — not actionable | `grep -rn '@override' …` → 0; 289 inheritance lines (27 non-Pydantic/Enum/Protocol). A discipline policy + ruff-rule (`PLR6301`) decision, not a row |
| `typing.TypeIs` (3.13) | dismissed | `grep -rn 'TypeGuard' …` → 0 callers; nothing to migrate |
| `typing.ReadOnly` TypedDict fields (3.13) | surveyed — low value | `grep -rln 'TypedDict' …` → 6 files; none mutated cross-module in ways `ReadOnly` would catch. Re-survey if a TypedDict bug surfaces |
| PEP 696 TypeVar defaults (3.13) | dismissed | `grep -rn 'TypeVar.*default=' …` → 0 |
| PEP 702 `@deprecated` (3.13) | dismissed | `grep -rn '@deprecated' …` → 0; no `DeprecationWarning` discipline yet |
| `compression.zstd` (3.14) | dismissed | `grep -i 'zstd\|zstandard' pyproject.toml` → 0; no zstandard dep |
| `@dataclass(slots=True, kw_only=True, frozen=True)` | surveyed — not a campaign | `grep -rn '@dataclass' …` → 85 declarations, only 1 sets `slots=True` (hottest: `core/models.py`, 9 dataclasses). Apply opportunistically when touching a file, not a sweep |

### Retired as false positives (calibration for future audits)

These survived the regex pass in the previous (pre-§a/§b/§c) audit before being killed on inspection. Worth remembering because the same regexes will keep matching:

| Pattern | Where (prior audit's claim) | Why it failed |
|---|---|---|
| `match` statement replacing isinstance chains | "~15–20 hits across 4 files" | 18 `elif isinstance` hits exist but every one is either 2-branch (debug.py keywords/list-vs-str, campminder/client.py dict-vs-list, phase2 dict-vs-(int,str)) or mixes value comparison with type checks (metrics_repository.py: `elif status_filter == "enrolled"` between two `isinstance(…, list)` branches). The prompts doc's bar is ">2 branches"; none qualify. **Lesson: don't count `elif isinstance` lines — count distinct >2-branch type-only chains.** |
| Residual `Optional[X]` → `X \| None` | "3 hits in test_ranked_candidate_passthrough.py:65,67" | All 3 hits sit inside a docstring describing a refactor (`Optional[Tuple[int, float, str]]` is plain text, not an annotation). **Lesson: filter grep hits for `--include='*.py'` AND verify they're not inside `"""..."""`. Or add `--exclude-dir` for docstring-heavy files.** |
| `typing.ReadOnly` for `geo_normalizer/normalizer.py:20` | "1 hit" | The previous audit listed normalizer.py as a `ReadOnly` candidate; the actual line is an unrelated import. No TypedDict in the file would gain from `ReadOnly`. |
| "no SQL/HTML template builders that would benefit from PEP 750" (Not-applicable list) | (claimed clean) | 5–7 SQL f-strings exist in `scripts/setup/seed_from_prod.py`, `tests/test_seed_from_prod.py`, `api/services/metrics_sql_repository.py`. Moved to the **Deferred** section above — t-strings are real candidates, just not actionable without library support. **Lesson: "no candidates" claims need a search expression; the audit had none for PEP 750.** |

### Process lessons (carried into `modernization-prompts.md` Rules 1–3)

- **Counts decay between audits.** Previous audit said "~250 `__future__` files" — actually 510. "11 batched candidates" — actually 24. "41 `@dataclass`" — actually 85. Always re-grep before opening the PR; never reuse a stale count.
- **Docstring text matches Python regexes.** Both the `Optional[X]` and `Dict/List/Tuple` rows in the previous audit triggered on docstring contents. Either exclude docstrings or grep only at file-imports.
- **`elif isinstance` ≠ `match` candidate.** Most chains in this codebase are 2-branch, mixed-predicate, or `else`-terminated dictionary parsers. The `match` statement doesn't help any of them. Don't count regex hits; count >2-branch type-only chains.
- **Three functions already use PEP 695** scoped-generic syntax (`api/services/breakdown_calculator.py`, `api/services/retention_service.py`). The previous audit didn't notice. The remaining single `T = TypeVar` is the last holdout, not the lonely sentinel the prior audit framed it as.
- **`from __future__ import annotations` is NOT redundant in `if TYPE_CHECKING:` files (PEP 649 ≠ PEP 563).** Dropping it broke 43 files (#1578). Mechanism: under PEP 563 (the future import) `__annotations__` holds *strings* and `TYPE_CHECKING`-only names are never evaluated; under PEP 649 (3.14 default) *accessing* `__annotations__` **evaluates** bare annotations → `NameError` on names that only exist under `if TYPE_CHECKING:`. The triggers are everywhere annotations get read at runtime: `inspect.signature`, `unittest.mock` `Mock(spec=X)`, FastAPI endpoint/dependency introspection, dataclass field collection, `typing.get_type_hints()`. **Lesson for the next sweep: before deleting the import, exclude every file containing `if TYPE_CHECKING:` (any alias form too). The test suite only catches the subset that a `Mock(spec=)`/`inspect` path happens to exercise — the rest are latent landmines, so scope by the guard, not by the test failures.**
- **Reconcile §c against `gh pr list` on every pickup (Part B).** Stale/blank statuses spawned two duplicate PR pairs this round — #1579/#1581 (`copy.replace`) and #1580/#1582 (`itertools.batched`), same rows opened across sessions. The worse of each was closed; #1579 + #1582 shipped. Mark a row `PR open #N` the moment its PR opens; `gh pr list` is ground truth, the §c table is a lossy cache.

Survey scope: features added in Python 3.10–3.14. Re-run Part A after toolchain bumps to 3.15+.

### Open linting row — docstring presence (pydocstyle `D` subset) — supersedes #919

> A code-quality lint track, **separate from the closed 3.10–3.14 language-idiom audit above.** Tracked under §1 because ruff-rule expansion is repo-wide `ruff.toml` work (cf. `PLC0415` in #1575); the language-idiom closeout is unaffected.

**Why #919 is closed, not worked as written.** CodeRabbit's docstring pre-merge check is **off** (`.coderabbit.yaml` → `pre_merge_checks.docstrings.mode: "off"`), so #919's "⚠️ on every PR until resolved" premise is dead. Its coverage percentage was also a measurement artifact: a bare `interrogate .` walks other checkouts' `.venv/site-packages`. We do **not** chase an arbitrary coverage %; adopt a curated ruff `D` subset instead.

**Measured `D` surface** (`ruff check --select D100,D101,D103,D104 --statistics bunking api campminder`, 2026-12-27): **711** missing — D101 class 524 · D103 function 176 · D104 package 10 · D100 module 1. In May the same four codes stood at about 92 (with `scripts/` counted too), so this is no longer a bounded one-time sweep.

**§a — enable (high-value presence only).** Add to `ruff.toml` `[lint] select`: `D100` (module), `D101` (public class), `D103` (public function), `D104` (package). Aim for *domain-meaningful* docstrings (solver constraints, satisfaction policy, request pipeline), not filler. Selecting the four codes explicitly pulls in **zero** format rules and sidesteps the D203/D211 + D212/D213 convention conflicts (no `convention =` needed). Add `D1` to the existing `tests/**/*.py` and `scripts/**/*.py` entries in `[lint.per-file-ignores]`.

**§b — surveyed, deliberately skipped** (low value / filler-inducing; matches #919's own "non-obvious behavior, not trivial wrappers" bar):

- `D102` (every public method), `D107` (`__init__`), `D105` (magic) — the mypy-strict typed signature already documents these; enforcing yields `"Initialize the processor."` noise.
- `D417` (document every param) — high friction, restates the typed signature.
- D2xx/D4xx format rules — pure style, and most of the total. Not gated, not part of this row.

**Execution.** One package at a time: write its docstrings, and list the packages not done yet under `per-file-ignores`, so the rule already holds for finished ones. It ratchets through the existing ruff pre-push and CI checks — **no new tooling** (no `interrogate` gate).

---

## 2. Go — closed at 1.26 (May 2026)

**Toolchain at closeout:** Go 1.26.3 (toolchain pin `go 1.26.0`).
**Idiom level pre-audit:** pre-1.18 (`interface{}` everywhere, `sort.*`, no `slices`/`maps`/`cmp`).
**Idiom level post-audit:** through 1.25 except deferred row below.
**Next-audit floor:** features added in Go 1.27. **That pass is now due:** `pocketbase/go.mod` requires 1.27. Don't re-survey 1.18–1.26 — outcomes captured below.

### Shipped

10 PRs landed 14 distinct rewrites across the sync layer and supporting packages:

| PR | Rewrite | Scope |
|---|---|---|
| #1066 | `clear()` builtin + `sort.{Slice,Strings,Ints}` → `slices.{SortFunc,Sort}` (drops `"sort"` import) | `sync/`, `rbac/` |
| #1070 | `min`/`max` builtins + `cmp.Or` | `sync/`, `ratelimit/` |
| #1071 | `interface{}` → `any` (744 sites, single `gofmt -r` codemod) | repo-wide |
| #1074 | `log/slog` consolidation (drops `log.Printf` alongside `slog`) | `campminder/` |
| #1075 | manual chunkers → `slices.Chunk` (6 sites; deleted `splitIntoBatches` helper) | `sync/` |
| #1076 | `for i := 0; …` → `for i := range s` (closure-capture safety) | `sync/`, `ratelimit/`, tests |
| #1562 | `fmt.Sprintf` inside `slog.*` → structured key/value attrs | `sync/` |
| #1564 | `time.After` → reused `time.NewTimer` in retry loop | `sync/rate_limited_sheets_writer.go` |
| #1565 | `strings.Contains(err.Error(), ...)` → sentinel errors + `errors.Is`/`errors.As` | `sync/scheduler.go` + tests |
| #1566 | `testing/synctest` for time-based tests | `sync/`, `rbac/` |

### Deferred

- **`encoding/json/v2`** — deferred at 1.26, where it needed `GOEXPERIMENT=jsonv2`. **The technical blocker is gone:** in Go 1.27 the experiment is on by default, so a normal build can import the package. The hot path is `pocketbase/campminder/client.go`. Moving to it is still an owner decision (`.coderabbit.yaml` says so), so ask before writing code, and read the package's own notes on how its defaults differ from v1 before changing a parser.

### Retired as false positives (calibration for future audits)

These survived the regex pass to the brief stage before being killed. Worth remembering because the same regexes will keep matching:

| Pattern | Where | Why it failed |
|---|---|---|
| `strings.Index(x, y) != -1` → `strings.Contains` | `sync/base_sync.go:1084` | `idx` used as slice boundary (`result[:idx] + result[endIdx:]`); `Contains` discards the offset that the next 7 lines need. **Lesson: inspect surrounding lines, not just the predicate.** |
| `append(x, y...)` → `slices.Concat` | `multi_workbook_ordering.go:39`, `persons.go:1429`, `campminder/client.go:1020` | 2 of 3 hits are loop accumulators where `slices.Concat` allocates fresh on every iteration, losing `append`'s amortized growth. The 3rd is no clearer rewritten. **Lesson: filter `append(x, y...)` candidates for non-loop context.** |

In-bundle retired false positives (caught during execution, not surfaced as standalone retired rows): `min`/`max` candidates that were really early-return validators (`sheets_scheduling.go:60,63`, `persons.go:1029`), side-effecting `if` (`ratelimit.go:85`), error-size check (`feedback/handler.go:104`); `cmp.Or` candidates that were "if non-empty, do X" rather than first-non-zero fallbacks (`normalize_geographic.go:487`, `table_exporter.go:358`); `fmt.Sprintf` inside `slog` candidates that were literal `/12` denominators (`campminder/client.go:1116,1130`).

### Surveyed clean (no candidates / not applicable)

Grepped at audit time, yielded nothing worth shipping. Don't re-audit on a 1.27+ pass.

- **`math/rand/v2`** — already adopted in `sync/orchestrator.go`; `crypto/rand` used correctly elsewhere for jitter.
- **Range-over-func iterators (`for x := range fn`, 1.23)** — no callback-iteration patterns; `func(...) bool` only appeared as `sort.Slice` less-funcs (migrated in #1066).
- **Generic type aliases (1.24)** — no generic functions in the codebase (`func Foo[T ...]` returned 0 hits).
- **`os.Root` (1.24)** — all file ops use trusted internal paths (`s.App.DataDir()`, env-driven config); no untrusted-input candidates.
- **`context.WithoutCancel` / `context.AfterFunc` (1.21)** — no production patterns where a derived context outlives its parent.

### Drift / discoveries during execution (filed separately)

Modernization PRs surfaced unrelated pre-existing issues. All three are closed:

- **#1072** — dead branch in `normalizeToStringSlice` (surfaced during #1071 `interface{}` codemod review)
- **#1078** — unbounded recursion in `campminder/client.go` `authenticate()` 429 retry (surfaced during #1074 slog consolidation; constant `maxRequestRetries` extracted in same PR)
- **#1079** — inconsistent batch sizes (50/100/500) across sync services (surfaced during #1075 `slices.Chunk` work)

### Process lessons (carried into `modernization-prompts.md` Rules 1–3)

- **Inspect surrounding code, not just the regex** — see retired rows above.
- **`lll` lint required wrapping multi-attr slog calls** in #1076; caught only on CI because `golangci-lint` is not in `lefthook pre-push`. It stays out of pre-push for speed; `scripts/pre-push-verify.sh` runs it when Go files changed.
- **CodeRabbit flagged "bypasses logging contract" on #1562** — false positive; logging pkg installs default slog handler via `slog.SetDefault` and no `logging.Info` wrapper exists. ✓ Addressed in §0 — `.coderabbit.yaml` `pocketbase/**/*.go` block documents the `slog.SetDefault` default-handler pattern explicitly.

Survey scope: Go 1.18 through 1.26.

---

## 3. Frontend — closed at ES2024 / React 19 / TS 6.0 except one row (May 2026)

**Toolchain at audit:** Node 22, TypeScript 6.0, React 19.2, `@tanstack/react-query` 5, Tailwind 4, Vite 8, ESLint 10 (flat).
**Moved since:** builds run on Node 26 (`.nvmrc`; `package.json` still accepts 22.22+), and type checks run on native TypeScript 7, with 6.x kept for the lint tools (`frontend/CLAUDE.md` § "Two TypeScripts"). `tsconfig.json` `target`/`lib` = **ES2024**.
**Idiom level post-audit:** through ES2024, React 19 and TS 6.0.
**Next-audit floor:** ES2025+, TS 7. Not surveyed yet.

### 3a. Shipped

| PR | Rewrite | Scope |
|---|---|---|
| #1585 | `tsconfig` `target` + `lib` ES2022 → ES2024 (unblocked `toSorted` and `Object.groupBy`) | `frontend/tsconfig.json` |
| #1586 | `arr[arr.length - 1]` → `arr.at(-1)` | 27 sites |
| #1587 | `[...arr].sort()` → `arr.toSorted()` | 30 true-win sites / 22 files; Set and iterator spreads skipped (see Retired) |
| #1588 | `<Context.Provider value=>` → `<Context value=>` (React 19) | 18 sites |
| #1589 | grouping `reduce` → `Object.groupBy` | `LockGroupPanel.tsx`, `LockGroupContext.tsx` |
| #1591 | `as Type` config and route maps → `satisfies T` | targeted |
| #1592 + follow-up | `readonly` on cached and stored shapes | `types/graph.ts`, `types/app-types.ts` |

Error `cause` chaining was retired as a false positive (see Retired).

### Open row — React Query `queryOptions` + `skipToken`

| From | To | Impact | Size |
|---|---|---|---|
| `useQuery({ queryKey, queryFn, enabled: <bool> })` written out at each call | one shared `queryOptions(...)` definition per query, and `skipToken` in place of a conditional `enabled` | Type-safe shared definitions; the key, the fetcher and the data type can't drift apart | About 200 `useQuery` calls in about 140 files; neither helper is used anywhere yet |

It is the largest row and the only one that touches behavior. The keys are already central (`utils/queryKeys.ts`), which takes away part of the gain. So don't sweep: introduce it where the same query is defined in more than one place, or where a wrong `enabled` caused a bug, and split by area if it grows.

### 3b. Survey status (search expressions retained)

| Feature | Status | Evidence |
|---|---|---|
| optional chaining `?.` (ES2020) | already adopted | `\?\.` → 1,091 |
| nullish coalescing `??` (ES2020) | already adopted | `\?\?` → 1,198 |
| `React.lazy` + `Suspense` | **already adopted** | `App.tsx` lazy-loads ≈50 route components (incl. `MetricsLayout`, `ScenarioComparisonPage`, every metrics page) under 37 `<Suspense>` boundaries; `CamperDetailsPanel` lazy via `LazyCamperDetailsPanel.ts`; `FriendGroupsView`/`RightPanelContainer`/`BunkingBoardByArea` lazy. Lone possible remainder: `RequestReviewPanel` (low value). Prior doc's "only 2 lazy-load, candidates `MetricsLayout`/`CamperDetailsPanel`" was simply wrong — both are already lazy. |
| Tailwind 4 | **already adopted** | `tailwindcss ^4.3.0` + `@tailwindcss/vite ^4.2.2` |
| `String.replaceAll` (ES2021) | surveyed — low value | `\.replace\(/_/g` → 9 literal-`_` candidates; the other ≈47 `.replace(/…/g)` use real regex (anchors, classes, lookbehind, `\s+`) that can't become a string `replaceAll`. Converting only the 9 is inconsistent churn. |
| `structuredClone` (ES2022) | dismissed | `JSON\.parse\(JSON\.stringify` → 0; `structuredClone` → 0. No deep-clone sites. |
| `Array.findLast` / `findLastIndex` (ES2023) | dismissed | `\.findLast(Index)?\(` → 0; `\.reverse\(\)\.find\(` → 0 |
| `Promise.try` (ES2025) | dismissed | `Promise\.try` → 0; also beyond the current `lib`/`target` (ES2024) |
| React 19 `use()` hook | surveyed — **false premise, LOW** | `useContext\(` → 13/11 files; every wrapper is `if (!ctx) throw 'must be used within …'`. `use()` does **not** remove that guard (it only enables *conditional* context reads, which none of these need) — converting is pure churn. The prior HIGH "eliminates the throw-on-missing wrapper" claim is wrong about what `use()` does. |
| React 19 `useActionState` / `useFormStatus` | dismissed | `useActionState\|useFormStatus` → 0; no Server-Actions form pattern |
| RQ v5 `useSuspenseQuery` / `combine` | surveyed — deferred | both 0. `useSuspenseQuery` needs Suspense data boundaries (bigger change) — kept behind the open `queryOptions` row. |
| TS 5.0 `const` type params | dismissed | `<const [A-Za-z]` → 0; no generic fns to tighten |
| TS 5.0 decorators (stage 3) | dismissed | `^\s*@[A-Z]` → 0; `erasableSyntaxOnly` forbids them anyway |
| Temporal / `Intl.Segmenter` / regex `v` flag | not surveyed | no signals; revisit if a date/i18n/grapheme need arises |

### Retired as false positives (calibration for future audits)

| Pattern | Where (prior claim) | Why it failed |
|---|---|---|
| `[...].sort()` → `toSorted` | inflated count | `areas[area as BunkArea].sort(...)` (`BunkingBoardByArea.tsx:157`) is an **in-place** sort inside `forEach`; the `].sort(` matched an *index bracket*, not a spread. Converting changes behavior. **Lesson: confirm a `[...` or `.slice()` precedes `.sort(`.** |
| `[...ids].sort().join(',')` | `utils/queryKeys.ts:384` | Inside a doc **comment**, not code. **Lesson: filter comment lines.** |
| `[...set].sort()` / `[...map.entries()].sort()` → `toSorted` | 10 sites (`retentionTransforms.ts` ×2, `SessionBunkHeatmap.tsx` ×2, `useVelocityChartData.ts` ×2, `useStaffRetentionData.ts`, `PdfExport/familyRows.ts`, `PostValidationResultsModal.tsx`, `PdfExport/BunkPlanReport.tsx`) | When the spread *materializes* a `Set`/`Map`/iterator (which have no `.sort()`/`.toSorted()`), the spread is **load-bearing**, not a defensive copy of an array. `[...x].toSorted()` allocates a second throwaway array; `[...x].sort()` sorts the first in place. `toSorted` is only a win over a *named Array* (`[...arr].sort()` → `arr.toSorted()`). **Lesson (#1587): grep `[\.\.\.IDENT]` is not enough — confirm IDENT is an Array, not a Set/Map/iterator; also exclude array-literal-append spreads like `[...prev, n].sort()`.** |
| `use()` "eliminates throw-on-missing-provider wrapper" | prior HIGH row | `use(Context)` doesn't auto-throw or remove the null-guard; it only allows conditional reads. **Lesson: verify the feature's real semantics, not its reputation.** |
| inflated counts | "100+ useContext", "~1,800 as const", "240 type defs", "only 2 lazy" | actual 13 / 208 / ≈1,758 / ≈50-lazy. **Lesson: counts decay — re-grep every pass (carried from §1/§2).** |
| error `cause` chaining | prior **HIGH** row #6 — "catch-and-wrap subset of 93 catch blocks" | All 10 wrapping `catch` blocks re-throw the original verbatim (`throw error`); the lone genuine wrap (`useCamperMovement.ts:297`) **already** passes `{ cause }`. The audit conflated "93 `catch` blocks" with "catch-and-wrap-*without*-cause" — zero of the latter exist. **Lesson: `catch` count ≠ wrap-rethrow count; grep for `throw new Error(` *inside* a catch that drops the caught variable, not bare `catch (`.** |
| `satisfies` on array/tuple literals | 2 sites that wouldn't flip during #1591 | `[lat, lng] as LatLng` / `[...] as VelocityViewMode[]` can't become `… satisfies T`: a `satisfies`-checked array literal **widens** to `number[]`/`string[]`, losing the tuple / literal-union element type the `as` cast asserts. `satisfies` only helps object literals that already structurally conform. Two `as` casts that masked `exactOptionalPropertyTypes` mismatches were spun off as #1590 (closed). **Lesson: `satisfies` ≠ `as` for arrays/tuples — it can't narrow literal-union or tuple element types.** |

Survey scope: ES2020–ES2024 + React 19 + TS 6.0 + RQ v5.

---

## 4. Infrastructure + Caddy production hardening

> **Different artifact:** §4 is a hardening / CI gap checklist, not a language-version audit. The §a/§b/§c framing (idiom-floor, two-version columns, survey-status) does not apply — there is no compiler version, no idiom regression, no past-vs-modern axis to score against. Treat each item as a standalone task.

Exceptional baseline: Chainguard/Wolfi + distroless final images, `COPY --link` in the API, PocketBase and init images, a healthcheck in every long-running image, concurrency groups in CI/CD, path-filtered rebuilds, Trivy scanning, `uv` with `[dependency-groups]` (PEP 735), commitlint, git-cliff.

### 4a. Caddy hardening — done where it belongs to Caddy

**Context:** in production Kindred runs behind an upstream proxy that terminates TLS and owns rate limiting, compression, bot and WAF rules, IP reputation and access logs. Caddy does the internal routing, plus the parts that depend on knowing the app.

`docker/Caddyfile` now carries, with the reason for each written beside it:

- security headers, CORS for the allowed origins, and the `Server` header stripped
- `Cache-Control` for every route: `no-store` for the API and HTML, long-lived only for hashed bundles
- the real client address from the proxy, and an IP gate on the PocketBase admin UI and the superuser API
- `403` for `/api/internal/*` and no connection upgrades to the API
- the admin endpoint off

Three probes check these: `scripts/ci/probe-caddy-superuser-gate.sh`, `probe-caddy-cache-headers.sh` and `probe-caddy-api-upgrade.sh`. `frontend/Caddyfile` serves local development and stays smaller on purpose.

**Not set in Caddy:** a request body size cap, read timeouts, and an access log. They protect against an upload that eats memory, a connection that hangs, and a missing trail while debugging. Add one when there is a concrete driver, and measure the largest real upload before choosing a cap.

### 4b. Other infrastructure gaps

| Impact | Finding | File | Fix |
|--------|---------|------|-----|
| **MEDIUM** | Release workflow has no `concurrency:` group | `.github/workflows/release.yml` | Add `concurrency: { group: release, cancel-in-progress: false }` so two manual dispatches can't race |
| **LOW** | No ARM64 multi-arch builds | `cd.yml` | Only matters if deploying to Pi / Apple Silicon |
| **LOW** | Caddy binary comes from a major-only tag (`dhi.io/caddy:2`) | `docker/Dockerfile.caddy` | Pin to a minor, if a Caddy minor ever breaks a build. The tradeoff: a pin needs a person to raise it, and the major tag brings patches by itself |
| **LOW** | No SBOM/provenance attestation, no cosign image signing | `cd.yml` | Supply-chain nice-to-have |

### Already adopted (no action)

- `HEALTHCHECK` in every long-running image (`kindred-init` is one-shot and has none) ✓
- Multi-stage builds in all 4 Dockerfiles ✓
- Wolfi/distroless final images (api + init on `chainguard/wolfi-base`, pocketbase + caddy on `chainguard/static`) ✓
- `kindred-caddy` builds in CD like the other three images: on a change to its files, and all four every week for security patches ✓
- `pytest-xdist` in CI, pre-push and local runs ✓
- CodeQL through GitHub's **default setup** (actions, go, javascript-typescript, python; PRs + weekly), so there is no `codeql.yml` ✓
- Dependency review in CI Gate (#2846): fails a PR that adds a dependency with a high or critical advisory ✓
- Concurrency groups on CI and CD ✓
- Path filters in CD PR validation ✓
- Least-privilege `permissions: contents: read` on CI ✓
- Trivy scanning with weekly schedule + SARIF upload ✓
- `uv` + PEP 735 `[dependency-groups]` ✓
- mypy `strict = true` ✓
- Ruff as single linter (no black/autopep8 conflict) ✓
- commitlint enforced on PR titles (`Validate PR title`) ✓
- git-cliff changelog in release workflow ✓
- Gitleaks secret scanning in CI ✓

### Recommended infrastructure PR order

1. `ci: add release workflow concurrency group`
2. Optional: ARM64 multi-arch, SBOM/cosign — only if there's a concrete driver

---

## Review cadence

Revisit this doc quarterly or when bumping a major language/framework version. Keep the "already adopted" lists in each section so future audits don't rediscover the same wins.
