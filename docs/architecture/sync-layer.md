# Sync Layer Architecture

## Overview

Data flows from CampMinder through a layered sync system:

```text
CampMinder API
    ↓
Go: Sync Services (pocketbase/sync/)
    ↓
PocketBase Tables (original_bunk_requests)
    ↓
Go: process_requests.go (thin wrapper)
    ↓
Python: bunk_request_processor/ (all 5 field types)
    • AI fields: bunk_with, not_bunk_with, bunking_notes, internal_notes
      → Three-phase: AI Parse → Local Match → AI Disambiguate
    • Direct parse: socialize_with (dropdown values, no AI needed)
    ↓
bunk_requests table
```

> **Deep dive:** See [`bunk-request-pipeline.md`](bunk-request-pipeline.md) for the complete end-to-end flow including delta detection, AI parsing, name resolution strategies, placeholder expansion, and all conditional branches.

## Go Sync Services (`pocketbase/sync/`)

| File                                              | Purpose                                        |
| ------------------------------------------------- | ---------------------------------------------- |
| `orchestrator.go`                                 | Coordinates sync sequence, dependency ordering |
| `scheduler.go`                                    | Automated sync scheduling                      |
| `api.go`                                          | HTTP API endpoints for sync status/triggers    |
| `bunk_requests.go`                                | CSV → `original_bunk_requests` table           |
| `process_requests.go`                             | Thin wrapper calling Python processor          |
| `sessions.go`, `attendees.go`, `persons.go`, etc. | Entity syncs                                   |

## Adding a New Sync Job (Complete Checklist)

When implementing a new sync job, ALL of these steps must be completed. Missing any step will result in partial functionality.

### 1. Go Sync Service (`pocketbase/sync/`)

| File                 | Action                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------- |
| `{job_name}.go`      | Create service struct embedding `BaseSyncService`, implement `Sync()` and `GetStats()` |
| `{job_name}_test.go` | Unit tests for parameter validation and stats parsing                                  |

⛔ **Do not add a `Name()` method.** It was deleted across all 43 implementations
(kindred#2607) and `TestNoNameMethodRemainsInSyncPackage` — a source scan over the
package's `.go` files, because the property is an ABSENCE — fails CI if one reappears.
`go build` still succeeds, so the first signal is a red Go Tests job, not a compile error. A service's identity is the name it is **registered** under in
`orchestrator.go`, not a method on its type — `Name()` returned the _type's_ name, and
two scoped family-camp instances share a type with their unrestricted counterparts, so
it could not tell them apart. Everything downstream (`sync_runs.service`, `runningJobs`,
`lastCompletedStatus`, the sync-status payload) already keys on the registered name.

### 2. Orchestrator Registration (`orchestrator.go`)

`syncJobMeta` is the single declaration every sync queue derives from — the daily cron, the
hourly cron, the weekly custom-values cron, an admin-triggered phase run, and a unified full
run are all _computed_ from this table's rows, not separately registered. The helpers that do
the deriving (`cadenceQueue`, `inPhaseWithTrigger`, `hasTrigger`, `available`, `orderQueue`)
live in `sync/registry.go`.

| Location                                 | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InitializeSyncServices()`               | Register service with `RegisterService()` in dependency order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `servicesForYear()` / `clientServices()` | Add the job's season instance to `servicesForYear` (every year-scoped job): the nightly N−1 pass, a historical replay and a staff run for N−1 all take their instances from it, and a job missing there is skipped for N−1 (`TestServicesForYearCoversEveryDailyAndWeeklyJob` fails). A client-backed job also goes in `clientServices`, so the Oct 15 rollover re-scopes it without a restart                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `syncJobMeta`                            | Add ONE row: `{ID, Phase, Description, Cadences, Triggers, SyncedSeasonsOnly, PrimaryOnly, Gate}` (plus `Base`/`Scope` for a scoped variant — see scope.go). `Cadences` puts the job on the crons it should run on (`CadenceDaily`, `CadenceHourly`, `CadenceWeeklyGlobal`, `CadenceWeeklyCustomValues` — a bitset, so a job can carry more than one). `Triggers` says which operator-facing entry points may start it (`TriggerIndividualRoute`, `TriggerPhaseRun`, `TriggerFullRun`). `SyncedSeasonsOnly: true` excludes it from a historical replay. `PrimaryOnly: true` marks a job that covers its own N−1..N+1 window from the primary pass, so the N−1 pass skips it (`financial_transactions`, `aid_postings`). `Gate` is an optional `func() bool` environment check (see `process_requests`' `IS_DOCKER` gate or `multi_workbook_export`'s `google.AutoExportAllowed` for the pattern). The crons and a full run read it; a job named on its own or run with its phase does not, so its route checks for itself. Anything that writes to Google must check `google.WritesAllowed`, so that only the live site writes. Physical position in the slice matters too — see §9 below. |

**Common mistake**: Registering the service but leaving its `syncJobMeta` row with no `Cadences`
and no `Triggers` set — `TestRegistryIntegrity` (`registry_test.go`) fails immediately ("no
cadence and no trigger -- nothing can ever run it"), which is loud, but it does not tell you
_which_ bits to set. Copy the shape of a comparable existing row rather than guessing; a normal
daily-cron, full-run-eligible job carries `Cadences: CadenceDaily, Triggers:
TriggerIndividualRoute | TriggerPhaseRun | TriggerFullRun`.

**`multi_workbook_export` is an ordinary queued job, not an epilogue.** As of Stage 4
(kindred#2606-series Task 13), it carries `Cadences: CadenceDaily | CadenceWeeklyGlobal` and
`Triggers: TriggerIndividualRoute | TriggerPhaseRun | TriggerFullRun` like any other row — the
hardcoded `RunSyncWithOptions` epilogue that used to run it after a unified run's service loop
is deleted. A full or historical run now produces a `sync_runs` row, a status transition, and a
completion toast for the export, same as any other job; the daily cron's changed-collections
skip now applies to every full or historical run's export, not only the daily one; and the
Sunday-2am global cron (`CadenceWeeklyGlobal`) now exports too, every tab, the four global tables it
just refreshed included, which nothing did before. The export button (`handleMultiWorkbookExport`)
registers its run the same way, so a second press while an export is running is refused (409). A
queue whose own export comes up while the button's is running waits for it (`waitForRunningExport`).

**The export is paused by default.** Its `Gate` is `google.AutoExportAllowed`: `google.WritesAllowed`
plus `GOOGLE_SHEETS_AUTO_EXPORT=true`. Without the switch the job stays registered but is in no nightly,
Sunday or full-run queue, for either season, and what this page says about those runs' exports applies only
with the switch on. It then runs when somebody asks: its own route, `?service=multi_workbook_export`, or the
export phase. Each of those is a run of one job, so it has no changed-collections filter and writes every
tab (`sync/google_auto_export_test.go`). A paused export's card shows its last run, or "Not run yet".

**Four exported tables, five global jobs — both numbers are right.** `GetReadableGlobalExports()`
returns four `ExportConfig`s (`person_tag_defs`, `custom_field_defs`, `financial_categories`,
`divisions`) while five jobs carry `CadenceWeeklyGlobal`. The gap is `staff_lookups`, which
refreshes positions, org categories and program areas — lookups nothing exports. That is
correct, not an omission: `TestEveryExportedCollectionHasASyncJob` pins the direction that
matters (every exported collection must be written by some job, or its sheet becomes
permanently unexportable), and deliberately does not pin the reverse.

**The five global definition tables are ordinary rows now.** `person_tag_defs`,
`custom_field_defs`, `staff_lookups`, `financial_lookups` and `divisions` are rows in
`syncJobMeta` like any other job as of Stage 3 — they no longer come from a hand-written list.
Four of the five carry only `Cadences: CadenceWeeklyGlobal, Triggers: TriggerIndividualRoute`
and nothing else: no `TriggerFullRun` (a historical replay must not re-sync current-year-client
global data against a past season), no `TriggerPhaseRun` (`PhaseGlobal` is a classification the
crons and `GetAllPhases()` use to group these rows, not something `Run Phase` can target — see
the `PhaseGlobal` doc comment in `orchestrator.go`), and no `Gate` (neither `IS_DOCKER` nor
`google.IsEnabled` has ever gated a global). `financial_lookups` is the exception: it also
carries `CadenceDaily` (campership SP1) and runs first in the daily queue. `GetWeeklySyncJobs()`
is now `jobsWithCadence(CadenceWeeklyGlobal)` over this same table rather than its own
hand-written list.

**Exception — a SCOPED VARIANT skips several steps below.** A scoped variant (`Base` + `Scope`
set, e.g. `person_custom_values_family_camp`) is a narrower-cohort instance of an existing
service, registered under `scopedID(base, scope)`. It is cron-driven only:

| Step                        | A scoped variant instead                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §2 `syncJobMeta` `Triggers` | **Leave unset (0).** Today's two scoped rows (the family-camp custom-values pair) carry no `Triggers` bits at all — no `TriggerFullRun` (must not appear in a full or historical run — the daily cron already covers it, and re-running the cohort burns rate-limited CampMinder quota for values that are already fresh, #2489), no `TriggerPhaseRun` (must not appear in an admin-triggered phase run either, #2489), no `TriggerIndividualRoute` (no Run button — see the route row below). This is a fact `TestScopedVariantContract` verifies about the current rows, not a structural guarantee the type system enforces — see that test's comment on the `TriggerPhaseRun` clause.                                                                                                                                                                                                |
| §2 `servicesForYear()`      | **Nothing to add by hand.** The `ScopedJobs(ScopeFamilyCamp)` loop in `servicesForYear` builds a season instance of every scoped variant, so a historical replay and the N−1 pass both run it against the season's client (#2608)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| §3 Register route           | **Omit — no individual POST route.** There is no Run button to call, and since the registry refactor's Stage 3 the server enforces that: `ResolveUnifiedSyncServices` whitelists an explicitly named `?service=` against `TriggerIndividualRoute` and returns `nil` for a job that does not declare it, which `handleUnifiedSync` answers **400** to (#2608). `POST /api/custom/sync/run?service=person_custom_values_family_camp` is therefore rejected rather than run. It used to be passed straight through, which is why `TestScopedVariantContract` and the frontend's `manualTrigger: false` guard were the only things holding the convention; both still matter — the test pins that no route is _registered_ in the first place, which the whitelist cannot see, and the frontend flag keeps the option out of the Full-mode dropdown so a user never has to discover the 400. |
| §3 Add to status endpoint   | **No longer a step.** `statusSyncTypes()` derives from `syncJobMeta` (`allJobIDs()`), so any row — scoped variant or not — is published on the status payload the moment it has one; there is nothing left to add by hand. The reason this mattered is unchanged: a targeted refresh sets no run-type flag, so the per-job status entry is the client's only completion signal (#2591) — it is just structural now instead of a step to remember.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| §5 `syncTypes.ts`           | Card still required, but with `manualTrigger: false` — pinned to the backend route table by `syncTypes.test.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

`TestScopedVariantContract` (`scope_test.go`) enforces the full-run/phase-run exclusion, route
and status rows, plus the `SyncJobToCollections` requirement below. The `syncTypes.ts` row is
enforced on the frontend side instead, by `syncTypes.test.ts`. The `servicesForYear` row needs no
enforcement of its own: the `ScopedJobs` loop covers every scoped variant.

It does still need its `SyncJobToCollections` entry, mapped to the **same collections as its
base**, or its writes are dropped from the export skip-optimisation (#2491).

### 2b. Orchestrator Test (`orchestrator_test.go`) — still needs updating, but registers nothing

`TestRunSyncWithOptionsPhaseOrdering` pins the unified historical job list **exhaustively** via
its `expectedOrder` slice (`isCurrentYear=false`). A new job carrying `TriggerFullRun` and no
`SyncedSeasonsOnly` still fails the suite with a job-count mismatch (`expected 22 jobs, got 23`)
until it is added there, in the position `GetDefaultUnifiedSyncJobs` derives for it.

Unlike before this branch, this is **not** a registration site — the `syncJobMeta` row's
`Triggers`/`SyncedSeasonsOnly` bits are what actually make the job run in a unified sync; this
test only asserts the derived result stays what it was. It is the same closed-suite pattern as
`TestDailyQueueDerivation` and `TestUnifiedRunDerivation` (`registry_test.go`) use for the
daily cron and the full run: skipping the update fails the suite, but nothing here wires
anything up.

### 3. API Endpoint (`api.go`)

| Action                 | Details                                                                                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add handler function   | `handle{JobName}Sync()` with query param validation                                                                                                                                                |
| Register route         | `POST /api/custom/sync/{job-name}` with `requireAdmin` wrapper; `requirePermission` only when a button outside Manage › Sync starts it                                                             |
| Add to status endpoint | **Nothing to do.** `statusSyncTypes()` derives from `syncJobMeta` via `allJobIDs()` — the §2 `syncJobMeta` row already publishes the job on the status payload; there is no separate list to edit. |

### 4. PocketBase Schema (if new table)

| File                                       | Action                                                   |
| ------------------------------------------ | -------------------------------------------------------- |
| `pb_migrations/1500000XXX_{table_name}.js` | Collection definition with fields, indexes, access rules |

### 5. Frontend Type Registration (`frontend/src/`)

| File                            | Action                                                                     |
| ------------------------------- | -------------------------------------------------------------------------- |
| `components/admin/syncTypes.ts` | Add to `YEAR_SYNC_TYPES` or `GLOBAL_SYNC_TYPES` with id, name, icon, color |

Every message about the job takes its name from this entry (`syncJobName`); there is no second list of names.

### 6. Frontend Special Handling (if needed)

**REQUIRED if API endpoint requires `year` parameter** (like `family_camp_derived`, `lodging_assignments`):

| File                           | Action                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `hooks/use{JobName}Sync.ts`    | Custom hook that passes year to endpoint: `createJobSync('job_name')`              |
| `components/admin/SyncTab.tsx` | Add conditional case: `syncType.id === 'job_name' ? ... : ...` with custom hook    |

Example pattern from `useFamilyCampDerivedSync.ts`:

- Hook accepts year, calls `/api/custom/sync/{job}?year=${year}`
- SyncTab.tsx uses `{jobName}Sync.mutate(currentYear)` instead of `runIndividualSync`

For jobs with other custom parameters (session, etc.), similar pattern applies.

### 7. Historical Sync Support (if year-specific)

> **Note**: All year-scoped sync types are automatically available for historical syncs unless marked with `syncedSeasonsOnly: true` in syncTypes.ts. No separate array registration needed.

| Consideration            | When to use `syncedSeasonsOnly: true`                                               |
| ------------------------ | ----------------------------------------------------------------------------------- |
| Synced-seasons-only jobs | Jobs like `bunk_requests` and `process_requests` that only make sense for N and N−1 |
| Normal year-scoped jobs  | Most jobs don't need this flag and work for any year                                |

### 8. Google Sheets Export (if needed)

| File                     | Action                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `sync/table_exporter.go` | Add table to `GetReadableYearExports()` or `GetReadableGlobalExports()` with column configs |
| `sync/table_exporter.go` | Add entry to `SyncJobToCollections` map (required for export skip optimization)             |

**Export skip optimization**: When a sync job has no changes (Created=0, Updated=0, Deleted=0, Errors=0), its corresponding sheet export is skipped. The `SyncJobToCollections` map links sync job names to their PocketBase collections so the export system knows which sheets can be skipped.

An export somebody asks for has no such filter and writes every tab. In the automatic runs (`GOOGLE_SHEETS_AUTO_EXPORT=true`), three exceptions rewrite a tab whose own job changed nothing. Sunday's 02:00 run writes every tab of both synced seasons and of the globals workbook: a job a staff member runs on its own saves its rows without exporting them, the nightly then finds nothing left to change, and this is what brings that tab up to date within a week. The tabs of every hourly job (sessions, attendees, persons and households, bunk assignments) are always written by a nightly or full run, because the hourly run has already saved the day's changes (`Orchestrator.exportFilter`). And when a workbook's `sheets_workbooks` row says `error`, or no export has filled the workbook yet, the next export writes every tab; the row goes back to `ok` only when all of them were written.

A session staff marked cancelled (`camp_sessions.cancelled_at`) is on no tab, nor are its sign-ups and cabin assignments; they are back with the next export after the mark is taken off.

**Removing a tab takes two edits.** The exporter never deletes a tab it stopped writing, so take the table out of the export configs and add the tab's exact name to `retiredExportTabs` (`sync/multi_workbook_export.go`). The next export of the current season deletes it from every season's workbook, the seasons it does not export included, even when nothing changed. While the export is paused no nightly does that, so press **Full Export** after the deploy; one season's own button on Manage > Sheets ("Export 2027") clears that season's workbook only (`SyncForYears`). `person_custom_values` and `household_custom_values` left this way and must not come back: their tabs copied every custom answer, unfiltered (`TestCustomValuesAreNeverExportedToSheets`). The Household Demographics tab left the same way, and its table went after it: `household_demographics` and its nightly job copied what families answered about their home and background, and nothing read the copy (migration `1500000299`). The answers themselves stay in the two custom-values tables. (The camper page's Congregation comes from the same CampMinder question, but through `persons.normalized_congregation`.)

**The two rows above are independent.** A job may need a `SyncJobToCollections` entry and **no**
export config at all — that is the correct shape for anything writing data that must never reach a
spreadsheet. `lodging_assignments` is the worked example: it is in the map so the skip optimisation
knows what it writes, and deliberately absent from `GetReadableYearExports()`, with
`sync/lodging_medical_narrative_test.go` asserting that membership in the map never implies an export.

Example for a new `widgets` sync that populates the `widgets` table:

```go
var SyncJobToCollections = map[string][]string{
    // ... existing entries ...
    "widgets": {"widgets"},  // Add your sync job → collection mapping
}
```

**Note**: Some syncs populate multiple collections (e.g., `persons` → `persons` + `households`). List all collections in the slice.

### 9. Computed/Derived Tables (if reading from other synced tables)

If your sync reads from tables populated by OTHER syncs (not CampMinder directly):

| Consideration                      | Action                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `syncJobMeta` declaration position | Place the new row AFTER all dependency syncs' rows — the daily and full-run queues both walk `syncJobMeta` in declaration order, so physical position IS execution order, subject to `orderQueue` (see below). Nothing sorts by phase at run time: the table is _grouped_ by phase as a convention, so a row placed in the wrong group runs in the wrong place (see the comment above the Source-phase block in `orchestrator.go`) |
| `orderQueue`'s one exception       | `stranded_assignment_cleanup` is moved to the END of every derived queue regardless of where its row sits, because it sweeps scenario drafts stranded by bunk-plan reorganizations and must run after `bunk_plans` is final (#1416, #1417). It is the only such exception; a second one means the registry ORDER is wrong and the rows should move instead                                                                         |
| Custom values dependency           | If needs `person_custom_values` or `household_custom_values`, these run weekly - sync will use existing data in daily runs                                                                                                                                                                                                                                                                                                         |
| Historical with custom values      | When `IncludeCustomValues=true`, ensure your row is declared AFTER the custom-values rows so `GetDefaultUnifiedSyncJobs` derives it in the right order                                                                                                                                                                                                                                                                             |

Example: `family_camp_derived` depends on `person_custom_values` and `household_custom_values`, so its `syncJobMeta` row is declared after theirs, and it is derived into the queue after them whenever `opts.IncludeCustomValues` is true.

### Quick Reference: Sync ID Conventions

- Go: `job_name` (snake_case, declared as the `ID` in `syncJobMeta`, maps to `job-name` endpoint)
- Frontend: `job_name` in syncTypes.ts (auto-converted to `job-name` for API)
- API: `/api/custom/sync/job-name` (kebab-case)

### Verification Checklist

After implementation, verify ALL of these work:

- [ ] `go build .` in pocketbase/ succeeds
- [ ] `npm run build` in frontend/ succeeds
- [ ] Job appears in Manage › Sync tab with correct icon/color
- [ ] Individual "Run" button triggers the sync
- [ ] Unified sync (current year) includes the job
- [ ] Unified sync (historical year) includes the job (unless `syncedSeasonsOnly: true`)
- [ ] Status shows created/updated/errors after completion

### Common Mistakes (Lessons Learned)

| Mistake                                                                   | Consequence                                                                  | Prevention                                                                                                                                                                                |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service registered but its `syncJobMeta` row has no `Cadences`/`Triggers` | Fails loud: `TestRegistryIntegrity` rejects it ("no cadence and no trigger") | Set at least one `Cadence` and the `Triggers` the job needs; copy a comparable row                                                                                                        |
| Missing from `handleSyncStatus()` syncTypes _(no longer possible)_        | —                                                                            | There is no `syncTypes` array to forget: `statusSyncTypes()` derives from `syncJobMeta` via `allJobIDs()`, so a job with a `syncJobMeta` row (§2) is on the status payload automatically. |
| Year-param endpoint without custom hook                                   | Frontend errors on "Run" button                                              | Check if API handler has `year` query param                                                                                                                                               |
| Missing from `servicesForYear()`                                          | Skipped by the nightly N−1 pass; a replay runs the primary's instance        | Add the job to `servicesForYear()` (and `clientServices()` if client-backed)                                                                                                              |
| Derived table before dependencies                                         | Empty results, relation errors                                               | Map dependency chain, place its `syncJobMeta` row after its deps' rows                                                                                                                    |
| Global table in historical sync                                           | Unnecessary re-sync of static data                                           | Check if table has `year` field - if not, it's global                                                                                                                                     |
| Missing `SyncJobToCollections` entry                                      | Sheet always re-exported even when no changes                                | Add sync job to mapping in `table_exporter.go`                                                                                                                                            |

## Reading Derived Informational Tables (Active-Enrollment Filtering)

A derived informational table must be filtered by **active enrollment at read time** — an `attendees`
row with `status_id = 2` for that person and that year — never swept by deletion. This is a read-side
rule, not a sync change: rows for a cancelled camper or a staffer who left mid-season stay in the
table by design. None of these tables has a history table behind it, so a delete is unrecoverable — a
re-registration, a correction, or a later re-enrollment cannot get a deleted row back.

⚠️ **The filter is per-(person, year) and must not be applied across years.** A staffer who worked a
prior session, or a camper attending a second session, keeps their historical rows — that is why a
read-side filter is correct where a delete is not: the filter is scoped to the view's own year, a
delete is not.

⛔ **`family_camp_registrations` must never be touched, swept, or filtered destructively.** Its
`cabin_assignment` column holds the cabins of 2022 through 2025 and is the only pre-2026 placement
history anywhere in the database.

**Which tables the predicate applies to:**

| Table                    | What it holds                                         | Grain                                                      | Predicate                                                                                                                                           |
| ------------------------ | ----------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `camper_dietary`         | Food and allergy answers                              | person × year                                              | applies — of the three enrollment-grain tables, this one carries the largest share of rows for people no longer enrolled                            |
| `camper_transportation`  | How a camper arrives and leaves                       | person × session                                           | applies                                                                                                                                             |
| `quest_registrations`    | Answers from the Quest registration form              | person × year                                              | applies                                                                                                                                             |
| `staff_skills`           | Skills and certifications staff report                | person, not enrollment                                     | does not apply — staff are not attendees                                                                                                            |

**The point worth stating plainly: a dashboard that reads `camper_dietary` unfiltered is wrong by enough
to matter, in both seasons measured.** That gap is the whole reason this rule exists: the three
enrollment-grain tables above (`camper_dietary`, `camper_transportation`, `quest_registrations`) each
carry stale rows for people no longer actively enrolled.

**No reader applies this filter today, because these three tables have no reader today.**
`table_exporter.go`'s `SyncJobToCollections` map is _not_ a reader — its own comment says it exists
only so the export-skip optimisation knows which collections a sync job writes; nothing there touches
a row. The one real live reader, `GetReadableYearExports()`, covers `staff_skills`: staff are not
attendees, so it genuinely has no enrollment to check.

This rule is written down for whoever builds the first reader of `camper_dietary`,
`camper_transportation`, or `quest_registrations` — a future staff dashboard or PDF export — so that
reader doesn't inherit the error above silently.

## Python Request Processor (`bunking/sync/bunk_request_processor/`)

Unified processor for all 5 bunk request field types:

| Directory                | Purpose                                                              |
| ------------------------ | -------------------------------------------------------------------- |
| `orchestrator/`          | Main coordination logic, routes AI vs direct parse                   |
| `services/`              | Phase 1 (AI Parse), Phase 2 (Local Match), Phase 3 (AI Disambiguate) |
| `integration/`           | AI providers, original_requests_loader                               |
| `resolution/strategies/` | Exact, fuzzy, phonetic, school-based matching                        |
| `data/repositories/`     | PocketBase data access layer                                         |
| `validation/`            | Request validation rules                                             |

**Field types and processing:**

- **AI fields** (`bunk_with`, `not_bunk_with`, `bunking_notes`, `internal_notes`): Three-phase AI pipeline
- **Direct parse** (`socialize_with`): Simple dropdown value mapping, no AI cost

**Entry point**: `process_requests.py`

```bash
# Run via Go API (recommended; TOKEN is an administrator's user token)
curl -X POST "http://localhost:8090/api/custom/sync/process-requests?session=all" -H "Authorization: $TOKEN"

# Run directly via Python (for debugging). --dry-run writes nothing, but still calls the paid AI
uv run --env-file .env python -m bunking.sync.bunk_request_processor.process_requests \
    --year 2025 --session all --dry-run --test-limit 5
```

**Session parameter**: `all` (or `0`) for every bunking session, or one session's CampMinder ID, which
brings its all-gender sessions with it

## Sync Dependencies (Order Matters)

**Sync Order Principle**: Source data syncs must complete before derived tables run.

| Category           | Services                                                                                                                 | Notes                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Source Data**    | session_groups → sessions → attendees → persons → bunks → bunk_plans → bunk_assignments → staff → financial_transactions | Fetched from CampMinder API                                                                                                                                                                                                                                |
| **Custom Values**  | person_custom_values → household_custom_values                                                                           | Expensive (1 API call per entity), run weekly or on-demand; plus a bounded daily pass (`*_family_camp` ids): persons are family-camp and adult-program attendees, households are family-camp only, and both add the financial-aid cohort (`aid_cohort.go`) |
| **Derived Tables** | family_camp_derived, lodging_assignments, staff_skills, aid_postings, …                                                  | Computed from synced source data + custom values                                                                                                                                                                                                           |
| **Processing**     | bunk_requests → process_requests                                                                                         | CSV import and AI processing                                                                                                                                                                                                                               |

If the financial-aid cohort fails to load, the daily pass still runs for the family-camp cohort
and logs an ERROR, but the run is **not** marked failed, so the admin card shows success — check
the logs.

**`sessions`** ends by asking FastAPI (`POST /api/internal/session-names/carry`) to give each session of the season that
nobody has named the short and tiny names of the session it continues, by Session Lineage, or by the same CampMinder
number where a type has no lineage (`bunking/session_names.py`). Only seasons after 2027 (for an earlier one FastAPI is not asked), and never over a name. When it
fails the run counts one error and keeps the sessions; the next run tries again.

**`aid_postings`** (campership ledger) reads `financial_transactions`, `camp_sessions`, `attendees`,
`persons`, `households`, `financial_aid_applications` and `aid_attribution_overrides`, and also writes
`aid_sources` and the auto rows of `aid_household_links`. It keeps every live aid row and, as dated
history, the credit leg of every reversed pair, so as-of totals can be read; a reversal updates a row
rather than deleting it. On the daily cron it covers seasons N−1, N and N+1. Who pays is **decided by staff
on Money › Funders**, never by the sync: a description CampMinder sends for the first time arrives as an
`aid_sources` row with no payer (undecided), its postings are flagged `unclassified_source`, and readers
list undecided lines but count them in no camp or outside total until staff decide them. The sync only ever
creates that undecided row and never writes to a row that exists, so a staff decision survives every run.
There is no classification file and no `PATCH /sources` endpoint any more; a fund's families and side come
from its `aid_fund_terms` row for the posting's season. Decisions never come from a migration, because the
camp's own descriptions name the camp.

**`grant_placements`** (campership 3c-2) runs right after `aid_postings`, for each synced season (the N−1
pass too: it is not `PrimaryOnly`), and never in a historical replay or a dry run. It writes nothing itself:
it POSTs the season to FastAPI's `/api/internal/financial-aid/grant-placements` (every internal call carries the shared `INTERNAL_API_SECRET` header, built by `fastapi.NewInternalRequest`), which records where the
grants register places each grant now (`aid_grant_placements`, appended only for a grant that moved), so a
past date in Camperships can replay it. Seasons before 2026 have no aid requests and are skipped. A failed
record fails the job's own card. FastAPI also records after each staff write; an interactive read never does
(owner ruling 2026-10-16).

**Key ordering rules:**

1. **Source → Derived**: All derived tables (`family_camp_derived`, `lodging_assignments`, …) run AFTER source data syncs
2. **Custom values → Derived**: When `IncludeCustomValues=true` (historical sync), custom values run BEFORE derived tables
3. **Sequential custom values**: Custom values syncs run sequentially (not parallel) to prevent context deadline issues from concurrent API rate limiting

### Which seasons each scheduled run covers

The primary season N comes from `PrimarySeason` (`sync/year.go`): next year from Oct 15 00:00
America/Los_Angeles, this year before it, or `CAMPMINDER_SEASON_ID` when set (an empty value is
unset). `SyncedSeasons` is `[N, N−1]`. Each run does the primary first, then a prior-season pass
(`runPriorSeasons`) over `secondarySeasonQueue`, which drops every `PrimaryOnly` job and every
global job, so an N−1 failure never costs the primary.

| Cron (`sync/scheduler.go`, container `TZ`) | Primary (N)                                            | N−1                                                                         |
| ------------------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------- |
| Hourly, `0 * * * *` (not 03:00 or 04:00)   | `sessions`, `attendees`, `persons`, `bunk_assignments` | the same four                                                               |
| Daily, `0 3 * * *`                         | every daily job                                        | every daily job except `financial_transactions`, `aid_postings` and globals |
| Sunday 02:00, `0 2 * * 0`                  | the global tables + export of every tab (same gate)    | `multi_workbook_export` only, every tab (when `google.AutoExportAllowed`)   |
| Sunday 04:00, `0 4 * * 0`                  | full person/household custom values                    | none: the scoped daily `*_family_camp` passes keep N−1 current              |

**The hourly run** (`RunHourlySync`, epic #3207 PR 5) keeps enrollments, people and sessions as fresh
as bunk assignments. It runs no derived job: `enrollment_snapshots` stays nightly, because it upserts one
row per session per UTC day and an hourly run would overwrite the 3 a.m. count with a mid-day one (the
nightly row is each day's stored point; "now" is the live `attendees` rows). The demographics,
transportation and geography transforms that read `persons` stay nightly too. Four rules keep it clear
of the other queues:

- **The nightly's window.** The scheduler skips the hourly cron's ticks between 02:55 and 04:30 local
  (`inNightlyWindow`), so 03:00 and 04:00. 03:00 races the nightly's own start, two cron goroutines with no
  order between them, and 04:00 falls in its N−1 pass.
- **It yields to a queue that runs the same jobs.** While the nightly or a staff full run
  (`dailySyncRunning`), a staff run of N−1 or a replay (`historicalSyncRunning`), or the all-seasons
  re-sync is running, it starts nothing (`errHourlySyncYielded`), and it checks again before its N−1
  pass. The weekly globals and the custom-values pass write other tables, so it runs beside them.
- **Its orphan sweeps are off.** Sessions, attendees and persons keep their orphans on an hourly run
  (`hourlyKeepOrphanJobs`, through `setKeepOrphans`, the all-seasons re-sync's mechanism) and sweep on
  every other run: the nightly and a staff run. A historical replay keeps the session-group,
  session, persons and households sweeps off too (below). A short but well-formed feed passes every sweep
  guard, and the cascade behind a deleted row takes locked group members, original bunk requests and a
  season's placements with it. The switch is set once the run holds the job's slot and cleared by the
  run itself (`startSingleSync`), so a refused start or a waiter that stops waiting cannot leave it on or
  clear it under a live run. `bunk_assignments` keeps its hourly sweep: nothing cascades from a placement
  row.
- **It holds a flag of its own** (`hourlySyncRunning`). The all-seasons re-sync waits on it before it
  starts, and the API's admission checks count it, so a staff press during the hourly run is queued
  instead of starting into its next job. Every run starts the staff queue when it ends (below).

Each hourly run clears FastAPI's caches per job as any run does: six of its eight jobs (sessions,
attendees, persons, each season) clear the Camperships, lodging, Form intake, development-history and
social-graph caches as well as metrics, and bunk_assignments clears metrics and the social graph. With
#3280 the background warms those clears start settle until 30 s after the last one, which keeps the hour's
cost to about one warm; without it each clear restarts the warm, about 3.6× the cost (#3199 bench).

**A run that wrote nothing skips its clear** (#3197). The skip covers only the five hourly jobs
(sessions, attendees, persons, bunk_assignments, aid_google_form_responses, named once in
`noOpSkipNotifyJobs`, `sync/api_cache_invalidation.go`), under any trigger, and only a run that
succeeded with `Stats.IsNoOp()`. A failed or panicked run, any run that wrote, and every other job
still clear. It rests on a write census of those five jobs: every write they make is counted in
`Created`, `Updated`, `Deleted` or `Errors`, on the service or one of its `SubStats`, and `IsNoOp` reads
both. Persons reports its households, the households its orphan sweep retires
(`households_retired`, never in the persons `updated_count`), the household relations it
re-points, the attendees.person back-fill and `households.aid_adults` as `SubStats`, and the
persons toast and Sync card name each one; the adult aid form pull reports its
`aid_google_forms` stamp there too, so it never fires the intake rebuild yet always clears. The run is
still recorded in `sync_runs` and published as before. **Adding a job to the list needs its own write
audit**: `aid_postings` and `financial_transactions` date the Camperships ledger through their
`sync_runs` rows, and the Jotform pull stamps `jotform_forms` uncounted, so neither is a no-op when
`IsNoOp` says so.

**Cancel, time limits and the staff queue** (`sync/run_controls.go`):

- **Cancel means "finish the job that is running, start nothing else".** No job is interrupted
  (`runJobToEnd`). The run keeps its running flag, and the staff queue waits, until that job ends, so
  two jobs never share CampMinder's rate limit because of a cancel. The nightly can be cancelled too:
  its later jobs and the N−1 pass do not start. Each run clears only its own entry
  (`SetActiveSyncCancel`) and running flag (`endDailyRunLocked`), because the nightly can start beside a
  staff run; one press cancels both.
  Manage > Sync shows the button when a full run is on and the payload's `_cancelable` is true. A
  cancelled nightly drops its list of changed tables, so the Sheets tabs of tables only the nightly
  writes wait for the next change to them, or for a press on the Sheets export card.
- **Time limits end a run the same way:** a full run gets 60 minutes, or 3 hours with custom values
  (those two passes alone take over an hour), and a phase 2 hours, pressed or queued. The job that is
  running at the limit still finishes, so a run can end later than its limit.
- **A full run that stopped early is remembered in memory only** (`recordStoppedRun`, the payload's
  `_stopped_runs`): the season, why, and the jobs that never ran. It is never written to `sync_runs`,
  where a row can only say success or failed: a failed `financial_transactions` row, for one, marks the
  aid ledger stale. The season's next full run to finish clears it, and so does a restart. Manage > Sync
  shows every stopped season in one closed row that counts the jobs; it opens to their names by season.
- **Jobs that go by enrollment wait for a complete `attendees` sync** (`enrollmentDeleteHoldReason`):
  the draft cleanup, the bunk request cleanup and the nightly's declines of requests for campers who
  left. Once they have waited three nights in a row, the payload's `_enrollment_hold` says so and
  Manage > Sync shows it on their cards (`enrollment_hold_notice.go`). The next complete
  nightly or manual sync clears it; the hourly ones do not count, because the jobs run after the nightly.
- **Dry run and debug belong to the job, not to the caller** (`switchRunOptionsOn`): on once the job
  holds its slot and off inside the run, so a dry run whose caller has gone stays dry to its last row.
- **The queue starts when the last run in flight ends** (`takeQueuedSync`), whichever run that is: a card,
  a phase, a refresh, an upload, Process Requests or a scheduled run. It never starts in the gap between
  two jobs of one run. A CSV upload that lands while requests are being imported or processed waits in
  the same queue (`bunk_upload_run.go`). Refresh Bunking, Refresh Housing, the upload's two jobs and Sunday's custom-values
  pass have no running flag, so they hold a queue slot for their whole length (`holdRunSlot`), which
  counts them without making them wait.

**Seasons older than N−1** get one more cron: **Saturday 05:00 (`0 5 * * 6`), the all-seasons re-sync**
(`sync/all_seasons_resync.go`). For each season from N−2 back to 2017, newest first, it re-runs
`session_groups → sessions → attendees → persons` (persons writes households) through `runSeasonPass`,
with that season's own instances. It runs nothing derived. It deletes nothing; its sweeps retire instead.
`attendees` retires a stale enrollment (owner ruling NG-02 = D), for example that of a person CampMinder
merged into another, which would otherwise count twice. `sessions` and `persons` (and persons'
households) retire a row CampMinder stopped returning **only when nothing references it**, and keep a
referenced one live, logging `Orphan kept: referenced by <collection.field>` (owner rulings 12-08 walk
#64 = A, 12-10 "173 A"; `retireUnreferencedOrphans`, `sync/record_references.go`). Each retired row is
logged with its entity, year and CampMinder id and counted on the run's stats, a dry run's would-retire
rows included. A retire is a save, so nothing cascades. `session_groups` has no `retired_at`, so it still
keeps its orphans (`setKeepOrphans`). The closed-season freeze also leaves to this sweep a stored
household CampMinder names only as a person's today's household after the freeze refused that re-point:
it is neither refreshed nor un-retired. A replay of a closed season follows the same rule. It waits while any other queue
or job runs (the nightly, the weekly globals, a staff full run or a replay, the hourly run), then **holds
the queues** until its last season is done (`holdQueuesForAllSeasons`): the quiet check and the hold are
one critical section, every queue that claims a running flag waits in `claimQueue` while the hold is
taken, a phase run or a job run on its own holds a queue slot for its length (`claimPhaseRun`,
`admitIndividualRun`), the hourly run yields, and the API queues a staff press (`IsAnyQueueBusy`), which
the scheduler starts when the pass ends. So a staff run can no longer land between two of the pass's jobs and collide on
a job id, and a season no longer finishes half-refreshed (PM-7 = A). Its runs
are filed as `historical`, under their own year. Each job it finishes clears FastAPI's caches as any sync
does, scoped by job rather than season, so the live seasons' metrics, lodging and Camperships caches are
cleared and re-warmed once per job that wrote, at most four a season and 36 each Saturday (a run that
wrote nothing skips its clear, above).

`financial_transactions` and `aid_postings` run once, from the primary pass, over their own
N−1..N+1 window. A staff-triggered run (`?year=`) runs the season being viewed when it is N or
N−1, and returns 400 for any other year (`viewedSeason`, `sync/api.go`); the unified
`/api/custom/sync/run` treats a year outside the pair as a historical replay. The sync status
payload reports the season as `_configured_year` (the primary), `_synced_years` and
`_season_source` (`rule` or `override`).

A historical replay differs from a synced season's run in three more ways:

- **It deletes or retires no session groups, sessions, persons or households** (`sync/replay_orphans.go`),
  the same keep set as the all-seasons re-sync below. Those sweeps scan read-only and log how many
  rows they kept ("Keeping orphans on a historical or closed-season run"). CampMinder's answer for an old season
  drifts from what Kindred stored (merges, purges, staff-only people the feed no longer returns),
  and a deleted session takes that season's bunk assignments, bunk plans and lodging rows with it,
  a deleted person its bunk assignments, aid applications, original bunk requests
  and custom values, a deleted household its `family_camp_*` rows.
- **A closed season (older than N−1, `isClosedSeason`) also keeps its custom values and what is
  derived from them** (owner ruling NOD-DB-6 = A): the `person_custom_values` and
  `household_custom_values` sweeps (scoped variants included), `family_camp_derived`'s adults,
  registrations and medical sweeps, and `financial_aid_applications`' sweep keep and count the
  same way (`closedSeasonKeepOrphanJobs`). CampMinder no longer returns some old answers, and the
  10-16 replay swept them and then the Family Camp adults rebuilt from them. This holds for a full
  replay and for a named single job of a closed year (`?service=X&year=<closed>`).
  `family_camp_derived` and `financial_aid_applications` also decide it from their own year, so
  their Manage > Sync cards and Run Phase transform keep too. The family-camp dry run reports these
  rows as `kept`, never `would_delete`. `camper_dietary`,
  `camper_transportation` and `quest_registrations` keep and count their sweeps the same way (see
  the next bullet). Every other sweep runs, the attendees sweep included.
  A duplicate adult slot (`dedupeAdultSlots`' loser) is kept on a closed season too: the newer
  "never delete on a closed season" ruling governs over August's "destroy the duplicate". Removing
  one is a hand operation.
- **A closed season's custom values, and every job built from them, create but never update**
  (owner ruling 2026-12-08, `sync/closed_season_create_only.go`). The set
  (`closedSeasonCreateOnlyJobs`): `person_custom_values` and `household_custom_values` (scoped
  variants included), `family_camp_derived`, `financial_aid_applications`,
  `camper_dietary`, `camper_transportation`, `quest_registrations`, `lodging_assignments`,
  `staff_skills`, `staff_applications` and `staff_vehicle_info`. CampMinder answers an old season
  with present-day values, so a missing row is created (an old season's aid-form rows or cabins
  can still be filled), but a stored row that now reads differently is left as stored. Each update
  left out is counted as `would_update` on the job's stats and logged ("Closed season: stored rows
  kept as they are, no updates"); `updated` stays 0. A closed-season dry run of these jobs
  classifies each row (`created`, `would_update`, `skipped`) and writes nothing. The two run
  wrappers (`startSingleSync`, `RunSingleSyncWithService`) decide it from the year the run is filed
  under, when each job starts; `family_camp_derived` and `financial_aid_applications` decide it in
  their own `Sync`. A lodging queue replay of a closed season's row is not create-only: it reads
  only stored values and the alias registry, so a move it makes is staff correcting the registry,
  and the season's next sync finds the stored placement matching.
  An answer whose value is unchanged but whose `last_updated` moved is skipped, not counted.
  **Nothing scheduled reaches it:** the nightly, hourly and weekly runs cover only
  N and N−1, and the all-seasons re-sync runs none of these jobs. Left alone on purpose: session
  groups, sessions, attendees and persons (the weekly re-sync converges them), financial
  transactions, bunks, bunk plans, bunk assignments and staff (CampMinder's record of the season),
  and Kindred's own transforms.
- **The Oct 15 rollover window (owner ruling, accepted):** the closed-season decision is made per
  job, when it starts, so a single job of N−1 that starts before the rollover and is still writing
  after it runs as an open season (it can update and sweep).
- **`skip=<job,job>` leaves jobs out**, on the immediate and the queued path alike (`subtractJobs`).
  Every name must be a registry job, or the request is a 400. The dry-run check judges the
  post-skip list, and the queue's dedupe key includes it. A run of N or N−1 refuses `skip=` with
  400: it is the live data's refresh and keeps its full job list.

**Before any historical or closed-season run (standing rule):** take a PocketBase backup, run it
first with `dry_run=true`, and go ahead only if the dry run reads zero would-deletes: every
`Dry run diff` line shows `would_delete=0`, and no `Deleting orphaned record` line appears. Read
each job's `would_update` too, from its "Closed season: stored rows kept as they are" log line or
the run's status (it is not kept in the `sync_runs` history): on a closed season those rows stay
as stored, which is expected, but a large count is worth knowing before the run. A job
that cannot dry-run makes the request a 400 naming it; leave it out with `skip=`, and leave it out
of the real run too, since nothing forecast it. `aid_postings`' dry run stops before its sweep, so
it forecasts no deletes either.

### Rows CampMinder stops returning: retire, not delete

Owner ruling OD-05 = B (PM-7 = A) keeps staff records after a staff member is fired, and owner
ruling OD-08 = (a) (2026-12-08) extends the same idea to people, households and sessions: the
nightly sync stops deleting what CampMinder stops returning.

- **`staff`, `staff_applications`, `staff_vehicle_info` and `staff_skills` have no orphan sweep**, in
  any season or run. A row the run did not find keeps its last values (`TestStaffSyncsHaveNoDeletePath`
  pins that none of the four files can delete).
- **Every person and every household is retired, never deleted.** Where the sweep runs (the nightly
  and a staff run of N or N−1), a row this run did not find gets `retired_at` stamped with the
  night Kindred first noticed it missing (`RetireOrphansGuarded` in `base_sync.go` for persons;
  `deleteHouseholdOrphans` in `persons.go` for households). Every guard the delete had still
  applies, and a row already retired keeps its first date. The row keeps every link: `staff.person`,
  bunk assignments, aid, custom values. A retire is a save, so none of the delete cascades
  (`normalized_mappings`, draft placements, custom values) fire.
- **A session is retired only when something still references it**, and deleted otherwise
  (`sweepOrphans` in `sessions.go`, `sync/session_references.go`). A reference is any relation
  field pointing at `camp_sessions` (found in the schema at run time: attendees, bunk assignments
  and plans, scenarios, the lodging tables...) or a listed CampMinder-id field of the same season
  (aid requests and postings, bunk requests, financial transactions, lodging, Jotform...). A fee on
  the session counts too, and so does a short or tiny name a person typed, told by its Audit Log entry:
  a name carried over from last season has none and keeps nothing. Rows the sync writes on its own do
  not count: a debug trace, and an enrollment snapshot that counted nobody (the nightly snapshot writes
  one for every session, enrolled or not). A session nothing references is a season-setup draft and is
  still deleted. If the reference check itself fails, the session is retired.
  **A session staff marked cancelled (`camp_sessions.cancelled_at`) is kept as it is**, in an open season and a
  closed one: neither deleted nor retired (`sessionFate`), so taking the mark off brings all of it back.
  `TestSessionReferenceListCoversTheBootedSchema` (CI's "Session reference list agreement" step) fails a
  new session-id field the list does not classify.
- **Un-retire is automatic.** A run that sees the row again clears `retired_at`, in an open season
  and a closed one alike (the closed-season freeze passes `retired_at` through).
- The runs that keep their orphans (hourly, a replay of a season that is not closed) neither delete
  nor retire persons, households or sessions.
- **A CLOSED season (the all-seasons re-sync, a replay of a closed season) never deletes** a person,
  household or session: an orphan nothing references is retired, and a referenced one (any relation
  to the row, or a `<kind>_id` / `<kind>_cm_id` / `*_<kind>_cm_id` field of the same season) is kept
  live with the reference logged.
- **`attendees` (NG-02 = D):** a stale enrollment of a CLOSED season (older than N−1: the all-seasons
  re-sync and a replay) is retired; one of N or N−1 is still deleted. Every Go reader that counts or
  lists enrollments reads only live rows, so a retired enrollment counts nowhere, exactly as a
  deleted one did: the enrollment snapshot, the bunk-assignment and bunk-request rosters, the
  weekend session indexes, party sizes and roster, the adult-weekend guests whose answers stay off a
  Family Camp card, aid attribution, the persons
  job's list of people to ask CampMinder for, the transportation, dietary, Quest and geographic
  transforms, the stranded-assignment check, and the session resolver. The upsert and the sweep
  still find a retired row (that is how it is un-retired), and the person-link backfill still links
  it. A run that retired rows holds the stranded-assignment draft deletes for a sync, as a run that
  deleted them does (`attendeesRetiredSince`).
- A retire is counted as an update, not a deletion, so it does not raise the run's
  `deleted_count`.

**What staff see.** `retired_at` is `''` for a live row, so every read decides for itself:

- **Hidden where staff choose something**, and search says nothing about a hidden match: session
  pickers and dropdowns (`liveOnly` in `frontend/src/utils/retired.ts`), the Camperships household
  search and `/` jump index, bunk-request name matching (`PersonRepository`), the weekend switcher
  and the Jotform admin tabs. A picker still keeps the selection being viewed (the board's session
  switcher, the Analytics session picker, the weekend switcher), or it would hold a value matching
  no option. A read of one record by id is never filtered, with one exception:
  `PersonRepository`'s by-id lookup (`find_by_cm_id`) resolves a requester
  or a named target for a match, so it never returns a retired person. A list other screens
  also look sessions up in stays whole and is filtered only where the options are drawn: the
  weekend list (a retired weekend still opens from its link and is marked on the lander), the
  sessions cache, Analytics' session groups, the solver session list and last year's sessions in
  Manage › Registration's Copy from last year. Aid rules validation does not ask staff to group or price a
  retired session or its AG sessions.
- **Marked where staff read what happened**, with the kit's `RetiredMark` ("Not in CM since <date>",
  the camp-time day): the camper page header (whose CampMinder link becomes "Not in
  CampMinder"), the Camperships household page (households, adults, form owners, request and grant
  rows, and a "no longer in CampMinder" history line from `system:campminder`), the weekends list,
  and Staff Analysis. The board's camper panel, the camper journey and the analytics drill-down rows
  wear no mark (owner, 2026-12-08); the panel's CampMinder link still becomes "Not in CampMinder", and
  the drill-down CSV has a "No longer in CampMinder since" column. The Google Sheets export has the
  same column on its persons, households, sessions and attendees tabs; the attendees tab keeps a
  retired enrollment as history.
- **Never filtered:** metrics, Staff Analysis counts and retention read retired persons,
  households and sessions as before, so no past number moves. A retired enrollment (an attendees
  row) is the exception: every count skips it, metrics included, as it skipped the deleted row it
  replaces (NG-02). This summer's bunking board and the solver are unaffected.

### A refused clean-up fails the run

When a season's list comes back empty or far shorter than what is stored, the sweep deletes nothing
(`OrphanSweepGuard`) and the job ends as failed: Manage › Sync shows "orphan sweep refused" with the
counts. The rows the run did receive are written. Three jobs still end as successful on a wholly empty
list that CampMinder also counts as empty, with nothing swept: `bunk_plans`, `bunk_assignments` and `sessions`.
`persons` does only for a season of fewer than ten people (next section). A sweep, or a pass that links rows after
they are written, whose own database read or write fails also fails the run: the sweep of a long list under
the same "orphan sweep refused" heading, the rest as a failed database operation. Refresh Bunking and
Refresh Housing stop at the first failed job, so a refused clean-up stops them. The hourly run doesn't
sweep, so its next success replaces a failure of `attendees` on the page; `sync_runs` keeps both.

The two form pulls (Jotform, the adult aid form) refuse in the same way but don't fail the run: the form's own
last-pull line says what was refused (`massVanish` in `sync/aid_google_form_responses.go`).

**The short lists have the same guard** (`sweepList`, `sync/base_sync.go`): tags, custom field definitions,
program areas, organizational categories, positions, financial categories, payment methods, divisions,
session groups and bunks. None of them is ever empty once it has rows, so an empty answer with rows stored
deletes nothing and fails the run. An empty answer into an empty table succeeds. With 20 rows or more
stored, an answer with fewer than half as many entries is refused too. Below 20 only an empty one is: a
table of four can really lose three. The guard compares the two counts, not which rows they are. Questions
Kindred no longer collects are in neither count (`uncollectedFieldCMIDs`): their definitions always stay.
The two jobs that fill several lists (`staff_lookups`, `financial_lookups`) store and sweep the other lists
before they end as failed.

If the camp really does remove more than half of a long list at once, the job stays failed and the old
rows stay, until enough new rows bring the list back above half.

**What goes with one removed entry.** The guard lets an ordinary removal through, so the schema decides what
goes with it. Only a bunk takes rows along: its season's `bunk_assignments` and `bunk_plans`. Everywhere else
the link is emptied and the row stays: a removed tag comes off its people in every season (`persons.tags`, whose
cascade 1500000302 turned off), a removed division leaves people, staff and transactions without one.
Tags are known by name, so a renamed tag is a removed one plus a new one. In a closed season a person left with
no tag gets CampMinder's current ones at the next all-seasons re-sync, as any blank field does; one who still has
another tag keeps just that.
An answer to a removed custom field stays without its field; where one person or household answered two
removed fields in a season, the second removal is refused (the answers' unique index).
`TestBootedSweepDeletesDoNotCollideOnABlankedUniqueRelation` fails on a new cascade from one of these lists.

Two sweeps have no such guard. `sessions` doesn't sweep on an empty list, but takes a shorter one as it is
when CampMinder's own count agrees (it retires a session something still references and deletes the rest).
The households one is in the next section.

### A refused CampMinder request stops `persons` and `bunk_assignments` before they write

Both ask for a list of ids, in several requests when one address can't hold it
(`docs/reference/go-sync-patterns.md` § "Asking CampMinder for a List of IDs"). They write after the last
answer is in. A refused request stores nothing, sweeps nothing and fails the run, with CampMinder's
answer as the error. The exception is `persons`' last step, the aid adults (`aid_adults.go`): it asks for
the relatives after the people and households are written and swept, so a refusal there fails the run but
leaves those in place.

**A part of the people that comes back with nobody is a refused request too.** CampMinder leaves out a
person it no longer has, so one missing person means "gone" and the row is retired. When a request names
ten people or more (`FewestPeopleNeverAllGone`, `campminder/client.go`) and the answer has no error and
nobody in it, `GetPersons` fails, and the run with it. The sweep's 50% guard doesn't catch that when most
of the season did come, and the household sweep has no such guard. Fewer than ten people can really all
be gone: ten is above one family whose records were merged or deleted together. `personBatches` never
leaves so few alone at the end of a long list, so an answer with nobody is only believed when the whole
list is that small. For a season's people the run then sweeps nothing; for the aid step's relatives it
clears the stored adults. A part that brings some of its people is taken as it is, unless CampMinder counts
more than it brought.

`bunk_assignments` has no such rule for a part. A bunk plan nobody is placed in yet brings nothing, so a
part that is empty from its first page, with a count of zero, is an ordinary answer. A wrongly empty one
only matters for a season whose plans and bunks take more than one request, and there the 50% guard is what
holds; the next run stores again what CampMinder still has.

**What none of these rules sees is a season with no placements at all**: a run for an old season that failed
and was never repeated, or one that got an empty list and said success. The cards show only the last two
seasons' runs and `sync_runs` keeps 90 days, so `GET /api/custom/sync/missing-cabins` (administrators,
`missing_cabins.go`) goes by the result instead. It reads every season for summer sessions (main, embedded,
all-gender) that have begun and where fewer than 9 in 10 of the enrolled campers have a `bunk_assignments` row.
Manage > Sync says it in one amber line per season on the Assignments card, and draws nothing when there is
nothing to say. A session counts from the end of the first nightly after its first day (04:30 the next
morning, camp time). It can only find a session most of whose campers are missing; a plan that loses a few
stays below it.

### A list that ends before CampMinder's count is a refused request

CampMinder gives a list's length (`TotalCount`) with every page. `readList` (`campminder/read_list.go`) reads
a list to its end, and when fewer rows came than that count the call fails with the list's name, the rows read
and the count. It makes no difference which page came short: an empty one, a middle one or the last. The job
has written nothing of that list by then and doesn't sweep its table, so the rows left out are not taken for
gone, and it ends as failed. (`staff_lookups` and `financial_lookups` read, write and sweep one list after the
other, so the lists before the short one are stored.) The exception is `persons`, which reads the staff list
too: as after any failed staff read, it goes on with the enrolled campers, and sweeps no people or households.
In the custom-answer jobs the list is one person's or household's: their stored answers stay as they were, the
others are stored, and the run ends as failed.

More rows than the count are never an error. A row added while a list is read moves the others along, and one
comes twice. The count of the latest page is the one that decides, because a list can change between two pages.
When it falls, a row was removed, and one that stays may have moved onto a page already read: `readList` then
reads the list again, once (`bunk_assignments` has its own loop, which doesn't). A list that gave rows, then an
empty page, and no count with either, fails. Rows that Kindred itself skips are counted as read.

This holds for enrollments, bunk plans, bunk assignments, people asked for by id, staff, sessions, session
groups, divisions, program areas, organizational categories, positions, financial categories, custom field
definitions and custom answers. For each of them the count was compared with the rows, for a season of now and
an old one where the list has seasons. Three lists have no such check:

- **bunks**: CampMinder counts a bunk once for every plan it is in, so the count is not the number of bunks.
  They are read until a page comes that is not full.
- **payment methods and tags**: they come whole, as a bare list without a count or pages.

The link to a next page can't take the count's place: CampMinder also sends one with a full page that is the
last.

### A read that fails before the writes stops the run

A job reads what it needs from Kindred's own tables before it writes: the rows it already holds, and
the lists its links point at. When one of those reads fails, the job stops there, writes nothing more
and ends as failed, with the table named on Manage › Sync. Going on would store new rows without their
links, or take every stored row for a new one (the unique indexes refuse those). In the jobs built from
custom answers (dietary, transportation, quests, the three staff ones) it left out the answers of a
person it could not look up, and the sweep of the first three could then delete that person's row.

Two reads don't stop the run, because what comes after them is still right; they are counted, so the run
is failed all the same: the `persons` job's second read of the households, which links people already
written, and the genders behind `enrollment_snapshots`, whose totals are kept (counts by gender that an
earlier run of the day stored stay too).

`attendees`, `bunk_plans` and `bunk_assignments` also look up what each row links to while they write.
A lookup that fails is not "Kindred has no such row": that one row is left as it was (a new one is not
stored), the others are written, and the run ends as failed with the first such lookup named. A row that
is truly missing goes on as before: a bunk plan is skipped, an enrollment is stored without its person,
an assignment without its bunk plan.

Three failures are only logged, and the job succeeds. When the `persons` job cannot read CampMinder's
staff list, the campers are synced and nobody is swept. When the daily custom answers jobs cannot read
the aid families, or the person job the people never fetched before, they go on without them, because
the weekend board needs the rest.

A division CampMinder no longer puts under another loses the stored `parent_division`, as a session
loses its `parent_id`. A run for a closed season keeps it, and so does a parent CampMinder still names
that Kindred doesn't hold. A session's stored `session_group` is still kept when CampMinder drops it.

### Financial transactions: rolling seasons and the one-off backfill

The daily cron's `financial_transactions` re-syncs seasons **N−1, N and N+1** around
the primary season, one `transactiondetails` call per season with no post-date bounds
(campership design §6.1). `year` is CampMinder's per-row season. A season whose response is
empty or far shorter than what is stored is **not swept**. The run fails with
"orphan sweep refused" instead. A historical replay and the `?year=` route sync one season only.

> **Owner note:** FA answers sync for the two synced seasons only (N and N−1). Every
> custom-values fetch sends its season to CampMinder. The primary season rolls over by itself
> on Oct 15 Pacific, so FA answers for the next season start syncing then, ahead of mid-November
> FA applications. `CAMPMINDER_SEASON_ID`, when set, overrides the primary and moves **every**
> season-scoped sync with it, not just FA.

**Backfill of the closed seasons, 2017 to N−2 (once, after the SP1 migrations deploy).** Use the existing
route, **one season at a time**. For a season that is not synced, the route runs it in a background
goroutine that is not registered as running, so parallel calls are not refused and would race each
other. **N and N−1 are not part of this loop**: for them the route is the Financial Transactions card on
Manage > Sync, which queues, shows as running and leaves a `sync_runs` row, and logs none of the lines
the loop waits for. Avoid
02:30–04:30 in the container's time zone (`TZ`, `America/Los_Angeles` by default), when the
daily cron's rolling run touches N−1.

The route is for administrators, read from an app **user** (`is_admin`). A `_superusers`
token is refused: `requireAdmin` checks the user record's field, which a superuser does not
have. Take an admin user's token from a logged-in browser session (the `pocketbase_auth`
entry in local storage), then:

```bash
TOKEN='<admin user token>'
BASE='http://127.0.0.1:8090'          # inside the host that runs kindred-pocketbase
# The loop runs in a subshell, so its `exit 1` stops the backfill without closing a pasted shell.
(
for y in $(seq 2017 2025); do   # stop at N−2; run N−1 and N from their cards
  # Capture the start time before the request, so a retry of a failed season (within the
  # same 10-minute window) can't match the PREVIOUS attempt's completed/failed line.
  START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! curl -fsS -X POST "$BASE/api/custom/sync/financial-transactions?year=$y" -H "Authorization: $TOKEN"; then
    echo "Season $y: the request itself failed (token or year?). Stopping the backfill." >&2
    exit 1
  fi
  echo
  # Wait for this season's completion OR failure line, logged after $START. A failure
  # stops the whole loop — re-run that season on its own before continuing. So does a
  # season that logs neither within 60 minutes: it may never have started.
  status=""
  waited=0
  while [ -z "$status" ]; do
    if [ "$waited" -ge 3600 ]; then
      echo "Season $y logged no completed/failed line within 60 minutes — it may never have started (e.g. \"baseClient is nil\"). Check the kindred-pocketbase logs since $START." >&2
      exit 1
    fi
    sleep 15
    waited=$((waited + 15))
    line=$(docker logs --since "$START" kindred-pocketbase 2>&1 \
        | grep -E "Financial transactions historical sync (completed|failed).*year=$y([[:space:]]|\$)" | tail -1)
    if [ -n "$line" ]; then
      case "$line" in
        *failed*) status="failed" ;;
        *completed*) status="completed" ;;
      esac
    fi
  done
  if [ "$status" = "failed" ]; then
    echo "Season $y failed — stopping the backfill. Re-run year=$y on its own, then resume from $((y + 1))." >&2
    exit 1
  fi
done
)
```

`docker logs --since` accepts this RFC3339 form. The `year=$y([[:space:]]|$)` anchor stops
`year=201` from matching `year=2017` — `year` is always followed by a space (another `key=value`
field) or end of line in both log lines (`api.go`'s `slog.Error`/`slog.Info` calls). The route
accepts seasons up to `max(calendar year, primary season) + 1` (`transactionBackfillYear`), so N+1
is still accepted after the primary rolls ahead of the calendar on Oct 15; later seasons are refused.
