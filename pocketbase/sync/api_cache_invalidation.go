package sync

import (
	"context"
	"log/slog"
	"slices"
	"time"

	"github.com/camp/kindred/pocketbase/fastapi"
)

// defaultRunCompletedNotifyTimeout is how long a finished run waits on runCompletedNotifier
// before it publishes anyway. It sits one second past fastapi.InvalidateTimeout on purpose:
// the HTTP client's own timeout normally ends a wedged call first, with its precise error,
// and this bound is only the backstop for a notifier that ignores it. Either way a down API
// costs a sync at most this long per job, never a hang.
const defaultRunCompletedNotifyTimeout = fastapi.InvalidateTimeout + time.Second

// notifyAPIRunCompleted tells FastAPI that syncType finished, so it clears the server caches
// that job's writes could have made stale (kindred#2803): the metrics response cache, the
// weekend lodging year cache and the social graph cache, each when the job writes a table it
// reads (api/constants/sync_job_writes.py decides which).
//
// Before kindred#2803, only a browser tab that watched a sync finish made that call, so the
// hourly and nightly scheduled syncs -- which nobody watches -- left all three stale until
// their TTLs. The browser still makes it too; a second clear is harmless. A successful run of an
// audited hourly job that wrote nothing is not reported at all (skipsNotifyAsNoOp).
//
// SYNCHRONOUS ON PURPOSE. It used to fire and forget, and the orchestrator published the run
// first -- so a browser that refetches the moment end_time appears could beat the invalidate,
// be served the pre-sync cache, and keep it for its whole staleTime. The orchestrator now
// waits for this call (bounded by notifyRunCompleted) and only then publishes. It is bounded
// twice over: the HTTP client gives up after fastapi.InvalidateTimeout, and a failure costs
// one warning, never the run -- every cache still expires on its own TTL.
func notifyAPIRunCompleted(syncType string) error {
	if err := InvalidateAPICaches(syncType); err != nil {
		slog.Warn("Could not ask FastAPI to clear its caches after a sync",
			"syncType", syncType, "url", fastapi.BaseURL(), "error", err)
		return err
	}
	slog.Debug("FastAPI caches invalidated after sync", "syncType", syncType)
	return nil
}

// InvalidateAPICaches asks FastAPI to clear the server caches that writes by syncType could
// have made stale, waits for the answer, and returns any failure for the caller to log. It
// is bounded: the context ends the call at defaultRunCompletedNotifyTimeout even if the HTTP
// client's own InvalidateTimeout does not.
//
// Exported for writers that change a synced table OUTSIDE a sync run -- the lodging hook that
// replays a placement when staff resolve a queue row -- and therefore never reach the
// orchestrator's notifyRunCompleted. They pass the job id that owns the table.
func InvalidateAPICaches(syncType string) error {
	ctx, cancel := context.WithTimeout(context.Background(), defaultRunCompletedNotifyTimeout)
	defer cancel()
	return fastapi.InvalidateCaches(ctx, fastapi.BaseURL(), syncType)
}

// noOpSkipNotifyJobs are the jobs whose successful no-op runs leave FastAPI's caches alone
// (kindred#3197, fix 2). These five run every hour for two seasons, mostly finding nothing new,
// and each clear empties caches that the next read (or a background warm) must rebuild. What a
// quiet hour saves is those clears; since #3280 settles warms to about one per run, the warm
// saving is at most about one settled warm per quiet hour. The primary season's
// aid_google_form_responses run stamps its forms row on every pull, so it never skips.
//
// The skip is only safe for a job whose EVERY write is counted in Stats.Created, Updated,
// Deleted or Errors, on the service or one of its SubStats, because IsNoOp reads nothing else.
// For these five that census was done write by write (2026-12-08): the camp_sessions,
// attendees, persons and bunk_assignments upserts and sweeps; attendee_status_history, which
// only rides with a counted attendee update; persons' households, household relation re-points,
// the Camperships adults list on households and the attendees.person back-fill, counted through
// SubStats; and the
// aid_form_responses mirror plus its aid_google_forms season stamp, the stamp through SubStats
// so it never fires the intake rebuild. No hook, trigger or cascade writes behind them.
//
// ADDING A JOB HERE NEEDS ITS OWN WRITE AUDIT. Jobs outside the list are known to write
// something IsNoOp cannot see: aid_postings and financial_transactions date the Camperships
// ledger through their sync_runs rows, the Jotform pull stamps jotform_forms uncounted, and
// normalize_geographic moves a merge's campers in persons.normalized_* uncounted.
var noOpSkipNotifyJobs = []string{"sessions", "attendees", "persons", "bunk_assignments", "aid_google_form_responses"}

// skipsNotifyAsNoOp reports whether a finished run may skip telling FastAPI: a successful run of
// one of noOpSkipNotifyJobs that wrote nothing. A failed or panicked run always tells, since it
// may have written before it stopped, and so does a run of any other job. finishCompletedRun also
// tells when the job's last clear went unconfirmed (Orchestrator.clearOwed).
func skipsNotifyAsNoOp(completed *Status) bool {
	return completed.Status == statusSuccess &&
		slices.Contains(noOpSkipNotifyJobs, completed.Type) &&
		completed.Summary.IsNoOp()
}

// notifyRunCompleted calls runCompletedNotifier and waits for it to return, or for the
// notify timeout, whichever is first. A notifier still running at the timeout is left to
// finish on its own goroutine; the run publishes regardless and the warning says why.
//
// It reports whether FastAPI confirmed the clear in time. An error or a timeout reports false,
// and the job then owes a clear its next quiet run pays (Orchestrator.clearOwed).
func (o *Orchestrator) notifyRunCompleted(syncType string) bool {
	if o.runCompletedNotifier == nil {
		return true
	}
	timeout := o.runCompletedNotifyTimeout
	if timeout <= 0 {
		timeout = defaultRunCompletedNotifyTimeout
	}

	done := make(chan error, 1)
	go func() {
		done <- o.runCompletedNotifier(syncType)
	}()

	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case err := <-done:
		return err == nil
	case <-timer.C:
		slog.Warn("FastAPI did not confirm its cache clear in time; publishing the run anyway",
			"syncType", syncType, "timeout", timeout)
		return false
	}
}
