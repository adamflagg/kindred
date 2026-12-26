package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"
)

// What a staff member can do to a running sync, and what a run that was cut short leaves behind:
// Cancel, the list of jobs a stopped run never reached, and the queue of presses waiting for the
// run ahead of them.
//
// Cancel means "finish the job that is running, start nothing else". A job is never interrupted,
// and a cancelled run keeps its running flag, and the staff queue waits, until that job ends.

// errJobNotStarted is runJobToEnd's answer when the run was cancelled, or ran out of time, before
// this job. It is wrapped with the context's own error. Nothing was started and nothing is
// recorded in sync_runs.
var errJobNotStarted = errors.New("not started: the run was stopped")

// runJobToEnd is runSyncAndWaitWithService for one job of a run whose ctx can end, by Cancel or by
// its time limit. Before the job, that starts nothing and returns errJobNotStarted. During the job,
// this waits on until the job ends: it runs on its own context either way, and returning would let
// the run drop its running flag and start the staff queue beside a job that is still going, with
// both on CampMinder's rate limit.
func (o *Orchestrator) runJobToEnd(
	ctx context.Context, syncType string, origin runOrigin, override Service,
) error {
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("%w: %w", errJobNotStarted, err)
	}
	if syncType == "multi_workbook_export" {
		if err := o.waitForRunningExport(ctx); err != nil {
			return fmt.Errorf("%w: %w", errJobNotStarted, err)
		}
	}
	return o.runSyncAndWaitWithService(context.WithoutCancel(ctx), syncType, origin, override)
}

// runningExportPoll is how often waitForRunningExport looks.
const runningExportPoll = 500 * time.Millisecond

// waitForRunningExport waits for an export the button started (handleMultiWorkbookExport), which
// no queue's flag holds off. Refused instead, this run's export would not be retried, and the
// tabs its batch changed would stay stale until Sunday's full one. It comes before the run's year
// and filter are set, because both runs share the registered export.
func (o *Orchestrator) waitForRunningExport(ctx context.Context) error {
	return o.waitWhile(ctx, "a run's Sheets export", "the export already running",
		exportButtonTimeout+time.Minute, runningExportPoll,
		func() bool { return o.runningJobs["multi_workbook_export"] != nil })
}

// Time limits. A run that reaches its limit finishes the job it is on and starts no more.
const (
	unifiedSyncTimeout = 60 * time.Minute
	// customValuesSyncTimeout is for a run that includes the full custom-values passes. They make
	// one CampMinder call per person and per household, and take over an hour between them before
	// the jobs built from those answers can start.
	customValuesSyncTimeout = 3 * time.Hour
	// phaseSyncTimeout is one phase's, pressed or queued.
	phaseSyncTimeout = 2 * time.Hour
)

// unifiedTimeout is a full run's time limit.
func unifiedTimeout(includeCustomValues bool) time.Duration {
	if includeCustomValues {
		return customValuesSyncTimeout
	}
	return unifiedSyncTimeout
}

// queuedTimeout is a dequeued sync's time limit: what the same press gets when nothing is running.
func queuedTimeout(qs *QueuedSync) time.Duration {
	if qs.Type == "phase" {
		return phaseSyncTimeout
	}
	return unifiedTimeout(qs.IncludeCustomValues)
}

// switchRunOptionsOn turns on the dry-run and debug switches origin asks for, and returns the
// func that turns them off again. The caller must hold the job's slot, and must call the func from
// the run itself, before the slot is freed: a registered instance is shared with every later run.
func switchRunOptionsOn(origin runOrigin, service Service) (off func()) {
	dryRunner, _ := service.(DryRunnable)
	if !origin.dryRun {
		dryRunner = nil
	}
	debugged, _ := service.(Debuggable)
	if !origin.debug {
		debugged = nil
	}
	if dryRunner != nil {
		dryRunner.SetDryRun(true)
	}
	if debugged != nil {
		debugged.SetDebug(true)
	}
	return func() {
		if dryRunner != nil {
			dryRunner.SetDryRun(false)
		}
		if debugged != nil {
			debugged.SetDebug(false)
		}
	}
}

// ── The nightly beside a staff run ─────────────────────────────────────────────────────────

// dailyRun is one run that reads as the season's full run (dailySyncRunning): the nightly, or a
// staff full run of the primary. Its address is its identity.
type dailyRun struct {
	queue []string
}

// startDailyRunLocked marks a full run of the primary as running. Two can be in flight, as
// activeCancels says, so each has its own entry. The page shows the newest. The caller holds o.mu.
func (o *Orchestrator) startDailyRunLocked(queue []string) *dailyRun {
	run := &dailyRun{queue: queue}
	o.dailyRuns = append(o.dailyRuns, run)
	o.dailySyncRunning = true
	o.dailySyncQueue = queue
	o.currentRunIndex = 0
	return run
}

// endDailyRunLocked takes back run's entry. While another is still going, the flag stays up and
// the queue is that run's: dropping the flag would hide its Cancel button and let the staff queue
// start between two of its jobs. The caller holds o.mu.
func (o *Orchestrator) endDailyRunLocked(run *dailyRun) {
	o.dailyRuns = slices.DeleteFunc(o.dailyRuns, func(r *dailyRun) bool { return r == run })
	o.currentRunIndex = 0
	if n := len(o.dailyRuns); n > 0 {
		o.dailySyncQueue = o.dailyRuns[n-1].queue
		return
	}
	o.dailySyncRunning = false
	o.dailySyncQueue = nil
}

// ── Cancel ─────────────────────────────────────────────────────────────────────────────────

// activeCancel is one cancelable run's entry. Its address is its identity: a func has none.
type activeCancel struct {
	cancel context.CancelFunc
}

// SetActiveSyncCancel makes a run cancelable. The returned func takes back that run's entry and no
// other's, so a run that ends beside another leaves the other's Cancel working. It is safe to call
// more than once, and after the run was cancelled.
func (o *Orchestrator) SetActiveSyncCancel(cancel context.CancelFunc) (clearCancel func()) {
	entry := &activeCancel{cancel: cancel}
	o.mu.Lock()
	defer o.mu.Unlock()
	o.activeCancels = append(o.activeCancels, entry)
	return func() {
		o.mu.Lock()
		defer o.mu.Unlock()
		o.activeCancels = slices.DeleteFunc(o.activeCancels, func(e *activeCancel) bool { return e == entry })
	}
}

// IsCancelable reports whether CancelRunningSync would stop anything. False as soon as Cancel was
// pressed, while the cancelled run is still finishing its last job.
func (o *Orchestrator) IsCancelable() bool {
	o.mu.RLock()
	defer o.mu.RUnlock()
	return len(o.activeCancels) > 0
}

// CancelRunningSync cancels every run that can be cancelled. Two are in flight only when the
// nightly started beside a staff run, and one press must not leave either going.
// Returns true if a sync was canceled, false if no sync was running.
func (o *Orchestrator) CancelRunningSync() bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.activeCancels) == 0 {
		return false
	}
	for _, entry := range o.activeCancels {
		entry.cancel()
	}
	o.activeCancels = nil
	// The full run's later jobs will not run: drop them, so the page stops listing them as next
	// and their cards stop reading as pending while the current job finishes.
	if n := o.currentRunIndex + 1; n < len(o.dailySyncQueue) {
		o.dailySyncQueue = o.dailySyncQueue[:n]
	}
	for _, run := range o.dailyRuns {
		run.queue = nil // nor may they come back when one of two cancelled runs ends first
	}
	if n := o.currentRunIndex + 1; n < len(o.historicalSyncQueue) {
		o.historicalSyncQueue = o.historicalSyncQueue[:n]
	}
	slog.Info("Canceled running sync")
	return true
}

// ── A run that stopped early ───────────────────────────────────────────────────────────────

const (
	stoppedByCancel    = "cancelled"
	stoppedByTimeLimit = "time_limit"
)

// StoppedRun is a season's full run that ended before its last job, for the status payload.
//
// It is kept in memory only, never as sync_runs rows for the jobs it names: a row can say only
// success or failed, and a failed one is read as a real failure (a failed financial_transactions
// row marks the aid ledger stale). A restart forgets it, which is fine.
type StoppedRun struct {
	Year      int       `json:"year"`
	Reason    string    `json:"reason"` // stoppedByCancel or stoppedByTimeLimit
	NeverRan  []string  `json:"never_ran"`
	StoppedAt time.Time `json:"stopped_at"`
}

// stoppedSeason is the season a run is remembered under: year, or the primary for 0.
func stoppedSeason(year int) int {
	if year == 0 {
		return statusPrimarySeason()
	}
	return year
}

// recordStoppedRun remembers that a full run of season year (0 = the primary) stopped before
// neverRan. cause is the run's context error. The season's next full run to finish clears it.
func (o *Orchestrator) recordStoppedRun(year int, neverRan []string, cause error) {
	if len(neverRan) == 0 {
		return
	}
	run := StoppedRun{
		Year: stoppedSeason(year), Reason: stoppedByTimeLimit,
		NeverRan: slices.Clone(neverRan), StoppedAt: time.Now(),
	}
	if errors.Is(cause, context.Canceled) {
		run.Reason = stoppedByCancel
	}
	slog.Warn("Sync run stopped early; these jobs never ran",
		"year", run.Year, "reason", run.Reason, "services", run.NeverRan)
	o.mu.Lock()
	defer o.mu.Unlock()
	o.stoppedRuns[run.Year] = run
}

// clearStoppedRun forgets season year's stopped run (0 = the primary): a later one finished.
func (o *Orchestrator) clearStoppedRun(year int) {
	season := stoppedSeason(year)
	o.mu.Lock()
	defer o.mu.Unlock()
	delete(o.stoppedRuns, season)
}

// StoppedRuns is every season whose last full run stopped early, newest season first. Never nil,
// so it serializes as [].
func (o *Orchestrator) StoppedRuns() []StoppedRun {
	o.mu.RLock()
	defer o.mu.RUnlock()
	out := make([]StoppedRun, 0, len(o.stoppedRuns))
	for _, run := range o.stoppedRuns {
		out = append(out, run)
	}
	slices.SortFunc(out, func(a, b StoppedRun) int { return b.Year - a.Year })
	return out
}

// passStoppedError is runSeasonPassWith's error: the pass was cancelled or ran out of time.
type passStoppedError struct {
	neverRan []string // the jobs it had not started
	cause    error    // the context's own error
}

func (e *passStoppedError) Error() string { return "season pass stopped: " + e.cause.Error() }
func (e *passStoppedError) Unwrap() error { return e.cause }

// ── The queue of staff presses ─────────────────────────────────────────────────────────────

// takeQueuedSync takes the next queued press to run now, or nil when there is none or when any run
// is in flight. Whichever run is still going starts the queue when it ends, so nothing is lost,
// and a press never starts beside it: a refresh that runs beside the hourly run must not have a
// queued job started between two of its steps just because the hourly run ended.
//
// The queue slot is taken in the same critical section as the check, so two runs that end together
// cannot each start a press. The caller calls release once the press has run.
//
// The all-seasons re-sync's hold does not count here: the press is taken, and then waits for the
// hold itself (claimQueue).
func (o *Orchestrator) takeQueuedSync() (qs *QueuedSync, release func()) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.pendingUnifiedSyncs) == 0 || o.runInFlightLocked() {
		return nil, nil
	}
	next := o.pendingUnifiedSyncs[0]
	o.pendingUnifiedSyncs = o.pendingUnifiedSyncs[1:]
	o.runSlots++
	return &next, o.runSlotRelease()
}

// holdRunSlot takes a queue slot for a run of several jobs that no running flag covers (Refresh
// Bunking, Refresh Housing, the CSV upload, Sunday's custom-values pass), so the gaps between its
// jobs read as busy. It only counts the run: it never waits and never refuses, because these may
// start beside the nightly or the hourly run. The caller releases it, then starts the queue.
func (o *Orchestrator) holdRunSlot() (release func()) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.runSlots++
	return o.runSlotRelease()
}
