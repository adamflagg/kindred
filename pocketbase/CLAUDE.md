# pocketbase/

Go service: SQLite DB, auth, CampMinder sync. Entry: `main.go`. Module: `github.com/camp/kindred/pocketbase`.

## Subpackages

| Dir | Purpose |
|-----|---------|
| `sync/` + `campminder/` | CampMinder API → PocketBase sync jobs |
| `rbac/` | Role / permission rules (distinct from FastAPI's `bunking/rbac/`) |
| `bunk_requests/`, `feedback/`, `google/`, `ratelimit/`, `logging/` | Feature packages |
| `oidclogout/` | OIDC Back-Channel Logout endpoint: the identity provider signs a disabled user out of every session (rotates `tokenKey`) |
| `pb_hooks/` | JS hooks executed by PocketBase v0.23 runtime |
| `pb_migrations/` | Schema source of truth — JS migrations |

**Admin "view as" previews act as a stand-in user.** When a real admin's request carries `X-Kindred-View-As`, `rbac/view_as.go` points `e.Auth` at a `users` row standing in for that permission set (email `<id>@view-as.invalid`, `is_admin` false). A clone would not work: PocketBase resolves custom `@request.auth.*` fields in rules by joining `users` on `e.Auth.Id`. So during a preview, rules and writes see the stand-in's id, not the admin's. Never edit a stand-in or assign it roles — delete the row and the next preview recreates it.

## Admin audit log — every logged write runs in a transaction

`pocketbase/audit` binds record, collection and settings **request** hooks at priority -1000, so
it runs first and wraps the rest of the chain (rbac and lodging guards, the save itself) in
`e.App.RunInTransaction`, with `e.App` pointed at the transaction. Two consequences for any hook
you add:

- **Inside a request or model hook, write through `e.App`, never a captured `app`.** A captured
  app's write waits on the connection the transaction holds and deadlocks. `OnRecordAfter*Success`
  hooks are safe: PocketBase defers them until the commit and hands them the parent app.
- **An error from your hook rolls back the change AND its audit row.** That is the point: a
  logged change and its row commit together, and a failed audit write refuses the change.

Only Kindred's service superuser (`POCKETBASE_ADMIN_EMAIL`) and bunking/business collections
written by non-superusers skip the transaction. The service impersonating someone is still
logged, by the sign-in hook. So is a Settings change FastAPI makes for a person: put it behind a
route wrapped in `audit.RequireService`, and call `audit.WriteOnBehalf` in the write's own
transaction (`pocketbase/seasonfacts` is the model). Package doc: `pocketbase/audit/audit.go`.

## Migrations — read before writing any

**MANDATORY:** `docs/reference/pocketbase-migrations.md`. PocketBase v0.23 changed field property syntax; the old `options: {}` wrapper is **silently ignored** — fields fall back to PB defaults (text→5000 chars, json→1 MB) instead of your declared values, and over-cap writes are rejected (not truncated).

### Numbering rule

New migrations MUST use a number greater than the highest filename on `origin/main`:

```bash
HIGHEST=$(git ls-tree -r origin/main pocketbase/pb_migrations/ \
  | awk '{print $4}' | grep -oE '15000[0-9]{5}' | sort -u | tail -1)
NEXT=$((HIGHEST + 1))
```

Do not backfill gaps left by past consolidation runs — those numbers are "burned" to preserve a monotonically increasing record. Once merged to `main`, the file is frozen; if a competing PR landed and took your number, bump above the new HEAD.

⚠️ **Renumber BEFORE you first boot the branch, not after.** `_migrations` keys on the exact filename, so renaming a migration your dev database already applied makes PocketBase treat it as brand new: an ALTER silently re-runs and a CREATE fails the boot with `Collection name must be unique`. `scripts/dev/verify-migration-history.sh` catches it (and `start_dev.sh` runs it before every boot), but the recovery is manual and depends on whether the file's content changed too — see `docs/reference/pocketbase-migrations.md` § "Renumbering a migration you have already applied locally". Do not reach for the obvious drop-and-re-run; it destroys local data when the table is not empty.

### Every new migration needs a fixture refresh

CD's metrics suites read the committed synthetic fixture (`tests/fixtures/synthetic_pb/data.db.gz`) directly, and PR CI never runs them. `tests/setup/test_fixture_migration_pin.py` therefore fails PR CI while any file in `pb_migrations/` is missing from the fixture's `_migrations` table. After adding a migration, run, from the repo root:

```bash
uv run python -m scripts.setup.synthetic.migrate_fixture   # builds PocketBase from this tree, migrates, scrubs, leak-gates
```

and commit `tests/fixtures/synthetic_pb/data.db.gz` and `MANIFEST.json` with it. **A migration that adds a column to a table the fixture keeps (persons, households, attendees, camp_sessions, ...) must classify it** in `scripts/setup/synthetic/column_policy.py` `TABLE_POLICY` (`KEEP`, `BLANK`, `FAKE`, or a people-id or structure-id kind for a CampMinder id): until then the script blanks it and refuses to write, and a new table stays empty in the fixture unless it is listed there. **Two migration PRs in flight both rewrite the binary `.gz`**: the second to merge must rebase and re-run the script, never hand-merge the binary.

**Consolidating a table's migrations needs no fixture refresh, provided the merged CREATE keeps its exact filename** (the consolidate-migrations invariant). The fixture already lists that name, so the pin passes and `migrate up` skips it, as prod does. Rows for the deleted absorbed files linger in the fixture until the next refresh, where `migrate_fixture.py` runs `migrate history-sync`, the same step prod runs on boot. If the pin flags a CREATE filename after a consolidation, the file was renamed: restore the name. Do not refresh, since `migrate up` would fail with a table-already-exists error, exactly as prod's boot would.

### History-sync (why consolidation is safe)

`main.go` registers an `OnServe` hook that runs `migrate history-sync` on every server boot. It reconciles prod's `_migrations` table against the on-disk file list automatically — no per-round helper migrations needed when consolidating. Skill: `consolidate-migrations`.

### `pb_users_auth_` table

**Skip in consolidation rounds.** The gitignored `*_updated_users.js` outlier (e.g. `1769791931_updated_users.js`) makes clean consolidation impossible. Marked `[⏸]` in the tracking doc.

## Filter syntax — spaces around operators

PocketBase parses filters with strict whitespace requirements.

```text
✓ field = value          ✗ field=value
✓ field != ''            ✗ field!=''
✓ created >= '2026-01-01'
```

No spaces → silently returns wrong results. Applies to Go `dao.FindRecordsByFilter`, JS hooks, and HTTP `filter=` params.

## Spelling: "cancelled" (British)

Fields use British spelling: `cancelled_count`, `cancelled_at`. Allowed via `extra-words` in `.golangci.yml`. Don't "fix" to `canceled` — it'll break PocketBase column references.

## Year invariant

All CampMinder data tables include a required `year` field. **Cross-table relationships use CampMinder IDs, never PocketBase IDs.** Unique indexes include `year` (e.g., `person_id, year, session`).

Sync covers the primary season and the one before it (N, N−1). The primary rolls over every Oct 15 Pacific (`sync/year.go`); `CAMPMINDER_SEASON_ID` is an optional override, and an empty value counts as unset. The frontend year selector sets the season being viewed and never moves the primary. A staff-triggered sync runs for the viewed season when it is N or N−1, and any other year is refused with 400 (`viewedSeason` in `sync/api.go`). Older seasons (N−2 back to 2017) get a weekly re-sync of sessions, attendees and persons, Saturday 05:00, that deletes nothing: a stale attendees row of those closed seasons is retired (`retired_at`), and every enrollment count skips it (`sync/all_seasons_resync.go`, NG-02); a person, household or session CampMinder stopped returning is retired only when nothing references it, and kept live when something does.

## Build & test

```bash
cd pocketbase && go build ./...
cd pocketbase && go test ./...
cd pocketbase && go test ./sync/...     # one package
```

**Add `-race` only when you mean it.** The race detector costs about **4.5x** per test. Before
#2288 (kindred#2281) the tree had exactly one `t.Parallel()`, so every test in a package ran
serially and `-race` took `sync` from 60.8s to 298.2s and `lodging` from 35.1s to 136.6s. #2288
parallelised `sync/` and `lodging/`, which cut the wall-clock, but `-race` still recompiles the
whole tree. Reach for it when you touch `sync/orchestrator.go`, `sync/api.go`,
`sync/scheduler.go`, or anything else that spawns a goroutine, and leave it off for the ordinary
edit-test loop.

**A new top-level test in `sync/` or `lodging/` must call `t.Parallel()`.**
`main_test_parallelism_test.go` fails the suite otherwise. A test that cannot run in parallel
(it calls `t.Setenv`, or swaps a package-level variable) goes in that file's `serialGroups`,
under its reason.

**Get a test app from `internal/testapp`, never `tests.NewTestApp()`.** `testapp.NewTestApp()` /
`testapp.NewTestAppWithConfig(cfg)` clone an empty data dir bootstrapped once per test binary.
`tests.NewTestApp()` clones PocketBase's demo data, whose three view collections are re-derived on
every collection save (newSyncTestApp: 3.7s vs 0.9s under `-race`), and
`NewTestAppWithConfig(core.BaseAppConfig{DataDir: t.TempDir()})` re-bootstraps per test. A
`tests.ApiScenario` needs a `TestAppFactory`, or it falls back to the demo data. A package that
uses the helper needs `func TestMain(m *testing.M) { testapp.Main(m) }`.
`internal/testapp/guard_test.go` fails on all three.

**Capture logs with `testlog.Capture(t, w)` (`internal/testlog`), never your own `slog.SetDefault`.**
It leaves the time off each line, so a test that looks for a short id cannot match the clock. A test
that uses it runs serially. `internal/testlog/testlog_test.go` fails on a hand-written capture.

**A fixture that builds the same schema for every test uses `testapp.FromTemplate(t, key,
buildSchema)`.** `buildSchema` runs ONCE per test binary, on a clone of the empty base, and every
call returns a private clone of the result. It must do DB work only: collections, fields, indexes,
rules, seed rows. Hooks, routes and cron jobs live on the app object, not in the data dir, so a
clone never inherits one. Wire them on the clone after `FromTemplate` returns (`RegisterHooks`,
`wireHooks`, `audit.Register`), in the same place the old builder did. `FromTemplate` fails a
`buildSchema` that binds a hook or adds a cron job, and fails a template whose applied migrations
differ from the base's, which is what a build during `newMigratedTestApp`'s swap of
`core.AppMigrations` would produce. Converting a builder that registered hooks BEFORE or BETWEEN its
saves is not mechanical: those hooks fired during the build, so prove the result with
`testapp.RequireSameDB` (old per-test build vs clone) before converting it. Each converted fixture
has such a test (`*/fixture_templates_test.go`). One key is one fixture, so a fixture that takes
per-test parameters cannot be templated as-is; pass a named function, since the key check cannot
tell two instances of one closure apart. `buildSchema` runs under the first caller's `t`, so
`t.Cleanup`, `t.TempDir` and `t.Setenv` inside it are undone when that test ends, and in-memory
`app.Store()` or unsaved `app.Settings()` changes reach no clone: keep all of those out of it.

CI does run `-race` over everything, split across a three-way matrix (`tests-go` in
`.github/workflows/ci.yml`). One file is excluded: `main_anonymous_access_test.go` carries
`//go:build !race` (applying every JS migration under the race detector cost ~200s, and its
probes are serial), and the tests-migrations job runs it in a non-race step instead.

To reproduce one shard locally:

```bash
python3 scripts/ci/go_test_shard.py --shard 0 --total 3 -- -race   # from the repo root
```

The sharder reads its inventory live from `go test -list` and fails a shard if any test it
selected produced no result, so a `-run` regex can't silently drop coverage. It runs `go test
-json` and reads the structured per-test events, so that check does not depend on `-v`; the
readable transcript is rebuilt from the stream. The shards stay even with the suites parallel:
each one pays a ~100s `-race` compile floor, and the measurements behind three are in the
`tests-go` job's comment.

Pre-push runs: `go build` and `pb-js-lint` (ESLint on `pb_hooks/`/`pb_migrations/` JS).

**`golangci-lint` is NOT in pre-push** — `.lefthook.yml` moved it to CI-only for speed, so a
clean push tells you nothing about Go lint and CI goes red afterwards. Run it yourself before
pushing Go changes:

```bash
cd pocketbase && golangci-lint run --config ../.golangci.yml   # config lives at the repo root
```

**Fresh-worktree gotcha:** if `pb-js-lint` exits 2 with an ESLint config error, `pocketbase/node_modules` is empty. Fix: `cd pocketbase && npm install`.

## Logging

```go
import "github.com/camp/kindred/pocketbase/logging"
logging.Init("pocketbase")
```

Format: `2026-01-06T14:05:52Z [pocketbase] LEVEL message key=value...`. `LOG_LEVEL=INFO` (default) suppresses health-check noise; `DEBUG` for verbose.

Log people by CampMinder ID or PocketBase id, never by name: production logs sit outside the app's RBAC. The sync's orphan-deletion label (`getRecordName`) follows this.

## Sync invariants

1. **Sync order matters.** `syncJobMeta`'s declaration order in `sync/orchestrator.go` is the
   source of truth — the daily and full-run queues both walk it in that order (see
   `sync/registry.go`'s `cadenceQueue`/`GetDefaultUnifiedSyncJobs`), with one exception:
   `orderQueue` moves `stranded_assignment_cleanup` to the end of every queue regardless of
   where its row sits (#1416, #1417). Nothing sorts by phase at run time — the table is
   *grouped* by phase as a convention, so a row placed in the wrong group runs in the wrong
   place. The source phase runs `session_groups → sessions → attendees → persons → bunks →
   bunk_plans → bunk_assignments → staff → financial_transactions`, then the transform phase
   (derived tables), then `process_requests`. **`session_groups` runs first** — `sessions` reads it for the
   group-ID mapping, so a job inserted ahead of it sees no groups. Full phase table:
   `docs/architecture/sync-layer.md` § "Sync Dependencies".
2. **Year-aware:** sync covers the primary season and the one before it (N, N−1). The primary rolls over every Oct 15 Pacific (`sync/year.go`); `CAMPMINDER_SEASON_ID` is an optional override (see "Year invariant" above)
3. **Sessions 1–4 run sequentially** with independent history
4. **WAL checkpoint required** after database modifications — this scopes to the Go sync layer (e.g. `forceWALCheckpoint()` in `family_camp_derived.go`); migrations don't need their own, since `runHistorySync` in `main.go` checkpoints on every boot after migrations apply (see `pb_migrations/*.js` in `.coderabbit.yaml`). The rationale is durability across a `docker stop`/`start`, not reader visibility. **One deliberate exception:** `sync_runs` (`sync/sync_runs.go`) — a checkpoint on every one of ~230 writes a day is not worth what it buys. PocketBase connects `synchronous=NORMAL`, so the checkpoint is the WAL's fsync point: a committed row already survives a process kill and a `docker stop`, and the checkpoint would only close a **host power loss**. That gap is self-closing — the next job's own checkpoint flushes this row seconds later in a sweep, the next hourly run within the hour, and boot checkpoints too — so only the LAST row of a chain is exposed, for at most an hour. Visibility does not need it either: PocketBase reads its own writes through its own connection. **Reopened and re-affirmed in kindred#2617**, which added the first reader (`fetch_session_scoped_sync_ends`, driving the weekend "Housing synced" line) — #2297 said to revisit when one appeared. It holds because that reader is an *HTTP client of PocketBase*, not a second process opening `data.db`; **a reader that opens the file directly would break the visibility half and is grounds to reopen it again.** The residual edge is a host power loss, which can only make a weekend's freshness understate itself until the next covering run. Nothing else in the sync layer is exempt
5. **Family-camp data syncs alongside summer data** — summer-camp views must filter `session_type` against the configured valid-summer-session-types list

Read before touching sync code:

| Doc | Covers |
|-----|--------|
| `docs/architecture/sync-layer.md` | Architecture, phase/job order, the add-a-new-sync-job checklist |
| `docs/reference/go-sync-patterns.md` | Service structure, `BaseSyncService`, idempotent upserts, orphan-deletion safety, year-scoped vs global collections |
| `docs/reference/sync-id-conventions.md` | `PopulateRelations`, composite keys, why data fields hold CampMinder IDs and relation fields hold PocketBase IDs |
| `docs/reference/family-camp-field-provenance.md` | Which form asks each family-camp housing field, the question families read, what the CampMinder API can and cannot tell you, and why the adult slots drift |
| `docs/reference/family-camp-grain-collapse.md` | The 26 sites where family-camp person answers collapse to household grain, what each discards, and how #2257 and its siblings map onto them |

## DB file access

Don't `Read` `pb_data/data.db`, `*.db-wal`, or `*.db-shm` as files — they're binary and reading mid-write shows inconsistent state. To inspect:

```bash
sqlite3 pb_data/data.db ".schema collection_name"
sqlite3 pb_data/data.db "SELECT count(*) FROM persons WHERE year = 2026"
```

For data CRUD, prefer the HTTP API (auth pattern in `CLAUDE.local.md`).
