package sync

import (
	"encoding/json"
	"log/slog"
	"slices"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// This file persists one row per completed sync run to the `sync_runs` collection.
//
// It exists because of the decision on kindred#2284. Stats.Rejected — a per-record transform
// failure, upstream data quality rather than a local fault — is warn-only for its first
// season *specifically so a real distribution can be collected and a threshold set from
// evidence later*. That is only true if the numbers survive: before this, the orchestrator's
// lastCompletedStatus was an in-memory map wiped on every container restart, and no table
// recorded sync history at all.
//
// One table, not one per job type. Every job — CampMinder API syncs, custom-value syncs,
// internal transforms, the request processor — satisfies the same three-method Service
// interface and returns the same Stats struct. The job-type distinction is a *scheduling*
// one; there is no kind/category concept anywhere in this package. Stats already carries the
// job-type-specific counters as omitempty fields, and the columns mirror that exactly.
//
// The rule for what gets a column is: store what cannot be reconstructed, derive what can.
// So there is deliberately no `kind` column — `household_demographics` is always a transform
// and `bunks` is always an API sync, so storing it would duplicate a static fact and create a
// second place for it to be wrong. `trigger` gets a column for the opposite reason: nothing
// in a finished row says whether it came from the 3am cron or an operator pressing a button.

const (
	// syncRunsCollection holds one row per completed run.
	// Schema: pb_migrations/1500000152_sync_runs.js.
	syncRunsCollection = "sync_runs"

	// SyncRunRetentionDays is how long a row is kept before the write path prunes it.
	//
	// Hardcoded rather than a `config` table knob, matching LogRetentionDays above it: this
	// is infrastructure retention, not a business rule anyone should be tuning from a GUI.
	//
	// The window is sized from real volume. The hourly cron runs four services for two seasons
	// on 22 ticks a day (epic #3207 PR 5), the 3am daily sweeps ~26 per season, and two small
	// weeklies run on Sunday — roughly 230 rows a day, so 90 days is about 21,000 rows. That
	// spans a whole summer season plus the shoulder either side, which is the period the
	// Rejected distribution has to be read over.
	SyncRunRetentionDays = 90

	// maxSyncRunErrorLen caps the stored error message, in runes, and matches the `error`
	// field's declared max in the migration.
	//
	// The write path truncates to it rather than trusting the message to be short.
	// PocketBase *rejects* an over-cap text write instead of truncating it, so an unusually
	// long message — an errors.Join of many failures, say — would not produce a clipped row,
	// it would produce no row at all. That loses the counters of exactly the run most worth
	// keeping.
	maxSyncRunErrorLen = 20000

	// syncRunPruneBatch caps how many out-of-retention rows a single write may delete.
	//
	// The prune runs on every write, which sounds excessive and is not: on an indexed
	// `started` column it returns nothing on all but the first write of the day. The cap is
	// there for the other case — a deployment that has been down long enough to accumulate a
	// backlog converges over several runs instead of stalling one sync behind a huge delete.
	syncRunPruneBatch = 500
)

// recordSyncRun persists one completed run.
//
// Every failure here is logged and swallowed. This table is observability for a warn-only
// counter, and a sync that ran correctly must not be reported as failed because its telemetry
// row could not be written — by this point the run's own stats are final and could not absorb
// the failure anyway.
func (o *Orchestrator) recordSyncRun(completed *Status) {
	if o.app == nil {
		return
	}

	col, err := o.app.FindCollectionByNameOrId(syncRunsCollection)
	if err != nil {
		slog.Warn("sync_runs collection unavailable, run not recorded",
			"syncType", completed.Type, "error", err)
		return
	}

	// Only consulted when the run does not name its own year: resolveRunYear discards the
	// season outright whenever Year > 0, and ParseSeasonYear reads the environment on every
	// write for a value that is then thrown away.
	seasonYear := 0
	if completed.Year == 0 {
		var seasonErr error
		if seasonYear, seasonErr = ParseSeasonYear(); seasonErr != nil {
			slog.Warn("Recording sync run against the wall-clock year",
				"syncType", completed.Type, "error", seasonErr)
		}
	}

	stats := completed.Summary

	rec := core.NewRecord(col)
	rec.Set("service", completed.Type)
	rec.Set("year", resolveRunYear(completed.Year, seasonYear, time.Now().Year()))
	rec.Set("status", completed.Status)
	rec.Set("trigger", completed.Trigger)
	// EMPTY MEANS EVERY WEEKEND (kindred#2617). Only the family-camp jobs are ever scoped, so
	// this is empty on the overwhelming majority of rows -- and that is the value the
	// per-weekend freshness query reads as "this run covered you", not as a gap.
	rec.Set("session", completed.Session)
	rec.Set("batch_id", completed.BatchID)
	// A dry run computes without writing. Labeled so Manage > Sync can say so and so no
	// freshness reader (LastRecordedRuns, the aid stale-input checks, FastAPI's) counts it.
	rec.Set("dry_run", completed.DryRun)
	// A forced request rebuild undoes staff corrections on what it re-reads; recorded so the
	// history can say which run did it.
	rec.Set("forced", completed.Forced)
	rec.Set("created_count", stats.Created)
	rec.Set("updated_count", stats.Updated)
	rec.Set("deleted_count", stats.Deleted)
	rec.Set("skipped_count", stats.Skipped)
	rec.Set("errors_count", stats.Errors)
	rec.Set("rejected_count", stats.Rejected)
	rec.Set("expanded_count", stats.Expanded)
	rec.Set("already_processed_count", stats.AlreadyProcessed)
	rec.Set("prod_audit_warnings_count", stats.ProdAuditWarnings)
	rec.Set("lodging_prod_audit_warnings_count", stats.LodgingProdAuditWarnings)
	rec.Set("aid_ledger_warnings_count", stats.AidLedgerWarnings)
	rec.Set("duration", stats.Duration)
	rec.Set("started", completed.StartTime)
	if completed.EndTime != nil {
		rec.Set("ended", *completed.EndTime)
	}
	rec.Set("error", truncateRunes(completed.Error, maxSyncRunErrorLen))
	if len(stats.SubStats) > 0 {
		rec.Set("sub_stats", stats.SubStats)
	}

	if err := o.app.Save(rec); err != nil {
		slog.Error("Failed to record sync run", "syncType", completed.Type, "error", err)
		return
	}

	// Deliberately no forceWALCheckpoint here, and this is a judgment call rather than an
	// exemption the existing rule already grants. pocketbase/CLAUDE.md § "Sync invariants" 4
	// requires one after database modifications in the Go sync layer and excuses only
	// migrations; its rationale (main.go:372) is durability across a docker stop/start, not
	// reader visibility.
	//
	// The call, as first made on kindred#2297: a wal_checkpoint(FULL) on every one of ~100
	// writes a day is not worth what it buys here.
	//
	// Be precise about what it WOULD buy, because "a checkpoint is not what makes a commit
	// durable" is true of SQLite in general and misleading in THIS configuration. PocketBase
	// connects with synchronous=NORMAL (core/db_connect.go), so the WAL is not fsynced per
	// commit — it is fsynced at checkpoint. A committed row therefore survives a process kill
	// and a docker stop regardless (the frames are in the file, and SQLite replays them on the
	// next open), but a HOST POWER LOSS can still lose it. The checkpoint is what closes that
	// last gap, and it is the only thing it closes here.
	//
	// The gap is already small and self-closing: this row is written after its service
	// finished, so the very next job's own checkpoint flushes it seconds later during a
	// nightly sweep, the next hourly run does so within the hour otherwise, and main.go
	// checkpoints on every boot. The exposed row is the LAST of a chain, for at most an hour.
	//
	// Visibility did not need it either, because nothing outside PocketBase read this table.
	//
	// ⚠️ THAT SECOND CLAUSE STOPPED BEING TRUE IN kindred#2617, and #2297 pre-registered this
	// exact moment: "if a reader for this table is added later, the checkpoint question is
	// worth reopening then — at that point it belongs on the read path's expectations, not on
	// every telemetry insert." Reopened, and the answer is unchanged, for a reason worth
	// stating rather than assuming:
	//
	//   - The new reader (api/services/lodging_repository.fetch_session_scoped_sync_ends) is
	//     an HTTP CLIENT OF POCKETBASE, not a second process opening data.db. PocketBase is
	//     still reading its own writes through its own connection, so the visibility argument
	//     survives intact. A reader that opened the file directly would NOT be covered by
	//     this, and would be a real reason to reopen it again.
	//   - What the read path may therefore expect is stated on that function. The residual
	//     durability edge — a host power loss, not a crash and not a docker stop — can only
	//     lose the newest rows, which makes a weekend's freshness UNDERSTATE itself and
	//     self-heal at the next covering run. Understating is the safe direction this whole
	//     feature is built on.
	//
	// The exception is recorded in pocketbase/CLAUDE.md so this reads as a decision and not an
	// omission — if that entry goes, this comment is wrong and the checkpoint belongs here.
	o.pruneSyncRuns()
}

// pruneSyncRuns deletes rows whose run started before the retention cutoff.
//
// It lives in the write path rather than on the scheduler so that retention holds without
// anything having to be scheduled — a deployment that never runs the daily cron still cannot
// grow this table without bound.
func (o *Orchestrator) pruneSyncRuns() {
	cutoff := syncRunPruneCutoff(time.Now())

	// `started != ''` is not redundant. The column is NOT NULL DEFAULT '' and SQLite
	// compares '' as less than any date string, so "started < cutoff" on its own also
	// matches every row with no start time, at any age. The write path always sets it, so
	// nothing reaches that state today — but the filter has to say what it means, or the
	// first row that does is deleted on the next write with nothing to show for it.
	stale, err := o.app.FindRecordsByFilter(
		syncRunsCollection,
		"started != '' && started < {:cutoff}",
		"started",
		syncRunPruneBatch,
		0,
		dbx.Params{"cutoff": cutoff},
	)
	if err != nil {
		slog.Warn("Failed to scan sync_runs for pruning", "cutoff", cutoff, "error", err)
		return
	}
	if len(stale) == 0 {
		return
	}

	// The run that says which upload a season's bunk notes came from is kept however old it is:
	// without it an old file on disk would be imported over them (bunk_upload_guard.go).
	uploads, err := uploadRuns(o.app, 0)
	if err != nil {
		slog.Warn("Failed to scan sync_runs for pruning", "cutoff", cutoff, "error", err)
		return
	}
	stale = slices.DeleteFunc(stale, func(rec *core.Record) bool {
		return slices.ContainsFunc(uploads, func(run uploadRun) bool { return run.ID == rec.Id })
	})
	if len(stale) == 0 {
		return
	}

	deleted := 0
	for _, rec := range stale {
		if err := o.app.Delete(rec); err != nil {
			slog.Warn("Failed to prune sync_run", "recordId", rec.Id, "error", err)
			continue
		}
		deleted++
	}

	slog.Info("Pruned old sync runs",
		"deleted", deleted, "found", len(stale), "retentionDays", SyncRunRetentionDays)
}

// syncRunPruneCutoff renders the retention cutoff in the layout PocketBase stores dates in.
//
// The filter binds this as a string and SQLite compares it lexicographically, so the layout is
// load-bearing rather than cosmetic. PocketBase writes "2026-05-15 10:00:00.000Z"; time.RFC3339
// writes a `T` where that has a space, and ' ' sorts before 'T' — so an RFC3339 cutoff makes
// every row sharing its calendar date compare less than it, pruning up to a day early
// regardless of the time on those rows.
func syncRunPruneCutoff(now time.Time) string {
	// types.DefaultDateLayout is exactly what DateTime.String() formats with, so this cannot
	// drift from what the writes produce.
	return now.AddDate(0, 0, -SyncRunRetentionDays).UTC().Format(types.DefaultDateLayout)
}

// resolveRunYear picks the year a persisted run is filed under.
//
// sync_runs.year is a required PocketBase number field, and PocketBase's required check
// rejects 0 (core/field_number.go, ValidateValue) — which is exactly how the orchestrator
// spells "the current season" on Status.Year. So the value has to be resolved rather than
// copied.
//
// Order: the run's own year, since a historical sync names its year explicitly; then the
// configured season; then the wall clock. The last is a guess and the caller logs when it is
// reached, but losing the row outright would be worse for a table whose only job is to
// accumulate a distribution.
//
// The season and wall-clock years are passed in rather than read here so this stays a pure
// function. Reading CAMPMINDER_SEASON_ID inside it would force every test that touches it to
// t.Setenv, and the package's parallelism guard (pocketbase/main_test_parallelism_test.go)
// exists to stop that spreading.
func resolveRunYear(statusYear, seasonYear, wallClockYear int) int {
	if statusYear > 0 {
		return statusYear
	}
	if seasonYear > 0 {
		return seasonYear
	}
	return wallClockYear
}

// truncateRunes clips s to at most n runes. Runes, not bytes, because that is what
// PocketBase's text field measures (utf8.RuneCountInString in TextField.ValidateValue) — a
// byte-wise cut would both under-fill the field and risk splitting a multi-byte character.
func truncateRunes(s string, n int) string {
	runes := []rune(s)
	if len(runes) <= n {
		return s
	}
	return string(runes[:n])
}

// syncRunRow is one `sync_runs` row, scanned raw.
//
// Dates are scanned as strings rather than types.DateTime: the column is text and a row
// carrying "" for `ended` is not something a date scanner accepts. Parsing per row lets an
// unparseable value degrade to "no end time" instead of failing the whole query — the same
// posture recordSyncRun takes on the write side.
type syncRunRow struct {
	Service                  string `db:"service"`
	Status                   string `db:"status"`
	Started                  string `db:"started"`
	Ended                    string `db:"ended"`
	Error                    string `db:"error"`
	Year                     int    `db:"year"`
	Trigger                  string `db:"trigger"`
	Session                  string `db:"session"`
	BatchID                  string `db:"batch_id"`
	Created                  int    `db:"created_count"`
	Updated                  int    `db:"updated_count"`
	Deleted                  int    `db:"deleted_count"`
	Skipped                  int    `db:"skipped_count"`
	Errors                   int    `db:"errors_count"`
	Rejected                 int    `db:"rejected_count"`
	Expanded                 int    `db:"expanded_count"`
	AlreadyProcessed         int    `db:"already_processed_count"`
	ProdAuditWarnings        int    `db:"prod_audit_warnings_count"`
	LodgingProdAuditWarnings int    `db:"lodging_prod_audit_warnings_count"`
	AidLedgerWarnings        int    `db:"aid_ledger_warnings_count"`
	Duration                 int    `db:"duration"`
	SubStats                 string `db:"sub_stats"`
}

// LastRecordedRuns returns the most recent SUCCESSFUL run per service, as Status values.
//
// THIS IS THE READ HALF OF kindred#2284, and it was missing. This file's header says the
// table exists because lastCompletedStatus "was an in-memory map wiped on every container
// restart" — but only the WRITE side was ever wired up. `GET /api/custom/sync/status` still
// answered purely from that map, so after any restart it reported every service `idle` with a
// full history sitting in the table. The app shell's freshness lines render off `end_time`
// ("Assignments synced …" on summer, "Housing synced …" on weekend), so they did not go
// stale — they DISAPPEARED, until the next sync repopulated memory. For a mid-morning deploy
// that means the 3am cron the following night.
//
// ONE QUERY, not one per service. The status endpoint asks about ~32 services and is polled
// every 3 s while any sync runs, so a per-service lookup would be 32 round trips a tick.
//
// Deliberately NOT called from GetStatus. That is on the hot path — runSyncAndWait polls it
// in a loop — and putting a query behind it would turn a mutex read into database traffic.
// The handler prefetches this once per request instead and fills its own gaps.
//
// Failure is logged and swallowed, matching recordSyncRun: this is a freshness readout, and a
// telemetry query that cannot run must not take the status endpoint down with it. The caller
// gets an empty map and falls back to `idle`, which is exactly the old behavior.
func (o *Orchestrator) LastRecordedRuns() map[string]*Status {
	return o.lastRecordedRuns(0)
}

// LastRecordedRunsForSeason is LastRecordedRuns over one season's rows (sync_runs.year), for the
// per-season status payload Manage > Sync reads: without the filter, the prior season's nightly
// run is every job's newest row and would stand in for the primary's after a restart.
func (o *Orchestrator) LastRecordedRunsForSeason(year int) map[string]*Status {
	return o.lastRecordedRuns(year)
}

// lastRecordedRuns is LastRecordedRuns, over every season's rows when year is 0.
func (o *Orchestrator) lastRecordedRuns(year int) map[string]*Status {
	out := make(map[string]*Status)
	if o.app == nil {
		return out
	}

	// NEVER A DRY RUN: it wrote nothing, so it made nothing fresh (sync_runs.dry_run).
	//
	// SUCCESSFUL RUNS ONLY, and that is the whole point rather than a filter for tidiness.
	// The caller renders "<noun> synced {N} ago" off EndTime, and only a run that succeeded
	// made anything fresh. Rehydrating the last run regardless of outcome would take a
	// nightly failure at 02:00, a restart, and a staff member opening the app at 09:00, and
	// tell them the data was refreshed seven hours ago when it never arrived — the same
	// class of lie as reporting a no-op CSV re-process as "Requests synced".
	//
	// The cost, stated so it is a decision: a failure that happened before the restart is not
	// resurrected here. That is acceptable because it is not actionable from this endpoint
	// once the process is gone, and `sync_runs` still holds it for anything that wants run
	// history rather than data freshness.
	//
	// ROW_NUMBER over (service ORDER BY started DESC) rather than a bare GROUP BY: SQLite's
	// bare-column-with-max() extension would also work, but it is a SQLite-specific guarantee
	// that silently returns an arbitrary row if the aggregate is ever changed. `id DESC`
	// breaks the tie for two rows sharing a `started` — stored timestamps are millisecond
	// precision and a fast transform can produce two within one.
	var rows []syncRunRow
	query := o.app.DB().NewQuery(`
		SELECT service, status, started, ended, error, year, trigger, batch_id,
		       -- COALESCE is DEFENSIVE here, unlike sub_stats' own, which is load-bearing:
		       -- PocketBase adds a text column as NOT NULL DEFAULT '', so 1500000175 left
		       -- all 934 pre-existing rows on the dev snapshot holding '' rather than NULL.
		       -- It stays because the cost of being wrong is total -- scanning a NULL into a
		       -- string fails the WHOLE query, and this function swallows that to an empty
		       -- map, so the freshness readout would degrade to "no history at all" without
		       -- a word. Empty is also the right reading of those rows: scoping did not
		       -- exist when they were written, so each one genuinely covered every weekend.
		       COALESCE(session, '') AS session,
		       created_count, updated_count, deleted_count, skipped_count, errors_count,
		       rejected_count, expanded_count, already_processed_count,
		       prod_audit_warnings_count, lodging_prod_audit_warnings_count, aid_ledger_warnings_count, duration,
		       -- COALESCE because the column is NULL on every run whose SubStats was
		       -- empty, which is most of them: recordSyncRun sets it only when non-empty.
		       -- Scanning NULL into a string fails the WHOLE query, and this function
		       -- swallows its error to an empty map -- so without this the fallback would
		       -- degrade silently to "no history at all" rather than failing loudly.
		       COALESCE(sub_stats, '') AS sub_stats
		FROM (
			SELECT *, ROW_NUMBER() OVER (PARTITION BY service ORDER BY started DESC, id DESC) AS rn
			FROM ` + syncRunsCollection + `
			WHERE status = {:success} AND dry_run = 0 AND ({:year} = 0 OR year = {:year})
		)
		WHERE rn = 1`).Bind(dbx.Params{"success": statusSuccess, "year": year})
	if err := query.All(&rows); err != nil {
		slog.Warn("Failed to read sync_runs history; status falls back to idle", "error", err)
		return out
	}

	// Indexed rather than `for _, row := range rows`: syncRunRow is 208 bytes and gocritic's
	// rangeValCopy flags the per-iteration copy.
	for i := range rows {
		row := &rows[i]
		status := &Status{
			Type:    row.Service,
			Status:  rehydratedStatus(row.Status),
			Error:   row.Error,
			Year:    row.Year,
			Trigger: row.Trigger,
			// Rehydrated so the field cannot mean two things either side of a restart: a
			// scoped run coming back without its weekend would read as having covered every
			// weekend, because an absent session is what the cron looks like.
			Session: row.Session,
			BatchID: row.BatchID,
			Summary: Stats{
				Created:                  row.Created,
				Updated:                  row.Updated,
				Deleted:                  row.Deleted,
				Skipped:                  row.Skipped,
				Errors:                   row.Errors,
				Rejected:                 row.Rejected,
				Expanded:                 row.Expanded,
				AlreadyProcessed:         row.AlreadyProcessed,
				ProdAuditWarnings:        row.ProdAuditWarnings,
				LodgingProdAuditWarnings: row.LodgingProdAuditWarnings,
				AidLedgerWarnings:        row.AidLedgerWarnings,
				Duration:                 row.Duration,
			},
		}
		// SubStats is the combined syncs' nested half — `persons` populates households
		// and reports them here. recordSyncRun persists it whenever non-empty, so
		// dropping it on the way back would rehydrate half a summary: the parent's
		// counters restored and the sub-entity's silently zero. Unmarshal failure is
		// swallowed to a nil map for the same reason the query's is: a malformed
		// telemetry blob must not take a freshness readout down.
		if row.SubStats != "" && row.SubStats != "null" {
			var subs map[string]Stats
			if err := json.Unmarshal([]byte(row.SubStats), &subs); err != nil {
				slog.Warn("Failed to decode sync_runs sub_stats", "service", row.Service, "error", err)
			} else if len(subs) > 0 {
				status.Summary.SubStats = subs
			}
		}
		if started, err := types.ParseDateTime(row.Started); err == nil && !started.IsZero() {
			status.StartTime = started.Time()
		}
		if ended, err := types.ParseDateTime(row.Ended); err == nil && !ended.IsZero() {
			at := ended.Time()
			status.EndTime = &at
		}
		out[row.Service] = status
	}

	return out
}

// lastRunFailures says, per service, whether its newest finished REAL run in sync_runs (dry runs
// skipped, any outcome) failed: a real run since the last success failed, so the count may hold its
// partial writes (Status.LastRunFailed). Over every season's rows when year is 0, else that
// season's, matching lastRecordedRuns. ONE query for every service, for the same reason.
//
// Failure is logged and swallowed to an empty map, like lastRecordedRuns: every entry then reads
// not-failed, which is what the payload said before this field existed.
func (o *Orchestrator) lastRunFailures(year int) map[string]bool {
	out := make(map[string]bool)
	if o.app == nil {
		return out
	}
	var rows []struct {
		Service string `db:"service"`
		Status  string `db:"status"`
	}
	query := o.app.DB().NewQuery(`
		SELECT service, status
		FROM (
			SELECT service, status,
			       ROW_NUMBER() OVER (PARTITION BY service ORDER BY started DESC, id DESC) AS rn
			FROM ` + syncRunsCollection + `
			WHERE dry_run = 0 AND ({:year} = 0 OR year = {:year})
		)
		WHERE rn = 1`).Bind(dbx.Params{"year": year})
	if err := query.All(&rows); err != nil {
		slog.Warn("Failed to read sync_runs for the last run's outcome", "error", err)
		return out
	}
	for _, row := range rows {
		// Through rehydratedStatus: a half-written row reads as failed, as it does on rehydration.
		out[row.Service] = rehydratedStatus(row.Status) == statusFailed
	}
	return out
}

// rehydratedStatus maps a stored status onto one safe to publish for a run that is over.
//
// A row can only be written by finishCompletedRun, from a finished run, so this is already
// terminal — but a process killed mid-write, or a future path that records differently, must
// not be able to resurrect a job as in-flight. The client polls every 3 s for as long as ANY
// service reads `running` or `pending` and stops otherwise, so a rehydrated "running" would
// poll forever against a job that ended before the restart and can never complete.
//
// Anything non-terminal is reported as failed rather than success: the run did not finish,
// and the honest reading of a half-written row is that it did not work.
func rehydratedStatus(stored string) string {
	switch stored {
	case statusRunning, statusPending, "":
		return statusFailed
	default:
		return stored
	}
}
