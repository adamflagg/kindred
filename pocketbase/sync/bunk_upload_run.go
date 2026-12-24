package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// What follows a bunk-request CSV upload: import the season's stored file, then process the answers
// that are new or changed. Neither job can run twice at once, so an upload that lands while either is
// going, for any season, is queued as one item that does both. The file is on disk by then, so two
// uploads for one season share an item, and the newest file is the one read.

// queuedTypeUpload is a queued upload's type in the staff queue (QueuedSync.Type). Its Service is
// bunk_requests, the job it starts with.
const queuedTypeUpload = "csv_upload"

// uploadProcesses is the queued item's option: process the requests after the import.
const uploadProcesses = "process_requests"

// uploadImportTimeout is how long an upload's import may wait to start its job.
const uploadImportTimeout = 10 * time.Minute

// errSyncInProgress is a job id's refusal to start while it is running.
var errSyncInProgress = errors.New("sync already in progress")

// startUpload runs an upload's jobs in the background and reports false, or queues them and reports
// true when one of those jobs is running already. The check and the claim are one critical section,
// so the answer the page gets is what happens.
func (o *Orchestrator) startUpload(app core.App, year int, process bool, requestedBy string) (queued bool) {
	release, started := o.claimUpload(year, process, requestedBy)
	if !started {
		return true
	}
	go func() {
		defer processQueuedSyncs(o)
		defer release()
		ctx, cancel := context.WithTimeout(context.Background(), uploadImportTimeout)
		defer cancel()
		o.runUpload(ctx, app, year, process, requestedBy)
	}()
	return false
}

// claimUpload takes the upload's slot and a queue slot, so the staff queue waits for both its jobs.
// When an upload, an import or a processing run is in the way it queues the upload instead.
func (o *Orchestrator) claimUpload(year int, process bool, requestedBy string) (release func(), started bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	busy := o.uploadRunning
	for _, job := range []string{"bunk_requests", "process_requests"} {
		if status := o.runningJobs[job]; status != nil && status.Status == statusRunning {
			busy = true
		}
	}
	if busy {
		o.enqueueUploadLocked(year, process, requestedBy)
		return nil, false
	}
	o.uploadRunning = true
	o.runSlots++
	releaseSlot := o.runSlotRelease()
	return func() {
		o.endUpload()
		releaseSlot()
	}, true
}

func (o *Orchestrator) endUpload() {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.uploadRunning = false
}

// enqueueUploadLocked queues an upload, or adds to the one its season already has waiting. The
// caller holds o.mu.
func (o *Orchestrator) enqueueUploadLocked(year int, process bool, requestedBy string) {
	for i := range o.pendingUnifiedSyncs {
		if waiting := &o.pendingUnifiedSyncs[i]; waiting.Type == queuedTypeUpload && waiting.Year == year {
			if process {
				waiting.Options[uploadProcesses] = true
			}
			return
		}
	}
	qs := QueuedSync{
		ID: generateQueueID(), Year: year, Type: queuedTypeUpload, Service: "bunk_requests",
		Options: map[string]any{uploadProcesses: process}, QueuedAt: time.Now(), RequestedBy: requestedBy,
	}
	o.pendingUnifiedSyncs = append(o.pendingUnifiedSyncs, qs)
	slog.Info("Enqueued CSV upload", "id", qs.ID, "year", year, "position", len(o.pendingUnifiedSyncs))
}

// runQueuedUpload runs a queued upload once nothing else is in flight (takeQueuedSync, which also
// holds the queue slot).
func (o *Orchestrator) runQueuedUpload(ctx context.Context, qs *QueuedSync) {
	if err := o.claimQueue(ctx, "a queued CSV upload", func() { o.uploadRunning = true }); err != nil {
		slog.Error("Queued CSV upload abandoned while waiting for the queues", "id", qs.ID, "error", err)
		return
	}
	defer o.endUpload()
	process, _ := qs.Options[uploadProcesses].(bool)
	o.runUpload(ctx, o.app, qs.Year, process, qs.RequestedBy)
}

// runUpload runs an upload's two jobs. The nightly and the hourly run do not wait for an upload, so
// either job can still find its slot taken; the upload then goes back in the queue, which that run
// starts when it ends. Its answers were read before this file's, so its run does not cover them.
func (o *Orchestrator) runUpload(ctx context.Context, app core.App, year int, process bool, requestedBy string) {
	err := o.importUpload(ctx, year)
	if err == nil && process && !errors.Is(ctx.Err(), context.Canceled) {
		err = o.processUpload(app, year)
	}
	switch {
	case errors.Is(err, errSyncInProgress):
		o.mu.Lock()
		o.enqueueUploadLocked(year, process, requestedBy)
		o.mu.Unlock()
	case err != nil:
		slog.Warn("CSV upload did not finish", "year", year, "error", err)
	}
}

// importUpload imports the season's stored file. An upload is an operator action, so a manual batch
// of one. A prior season's runs that season's own instance, which reads <year>_latest.csv; the
// registered one would import the primary's file.
func (o *Orchestrator) importUpload(ctx context.Context, year int) error {
	primary, err := ParseSeasonYear()
	if err != nil {
		return err
	}
	if year == primary {
		return o.runJobToEnd(ctx, "bunk_requests", newBatch(triggerManual), nil)
	}
	svc := o.seasonInstance("bunk_requests", year, false)
	if svc == nil {
		return fmt.Errorf("no %d instance for bunk_requests", year)
	}
	return o.runForSeason(ctx, "bunk_requests", year, svc)
}

// processUpload processes the season's unread answers. It does not ask for a clear: the processor
// replaces the requests of each answer the import marked changed, and an answer read again for
// another reason keeps what staff did with its requests (reconcile_request_lifecycle).
func (o *Orchestrator) processUpload(app core.App, year int) error {
	primary, err := ParseSeasonYear()
	if err != nil {
		return err
	}
	processor := NewRequestProcessor(app)
	processor.CollectTraces = true // the page's "Import complete" line reads the run's trace
	processor.Trigger = "upload"
	processor.Year = seasonYear(year, primary)
	if err := o.markSyncRunningForYear("process_requests", processor.Year); err != nil {
		return err
	}
	defer func() {
		if r := recover(); r != nil {
			slog.Error("process_requests panicked", "panic", r)
			o.FinalizeSyncStatus("process_requests", Stats{}, fmt.Errorf("panic: %v", r))
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), getProcessRequestsTimeout())
	defer cancel()
	syncErr := processor.Sync(ctx) // its outcome is on the job's card and in sync_runs
	o.FinalizeSyncStatus("process_requests", processor.GetStats(), syncErr)
	return nil
}
