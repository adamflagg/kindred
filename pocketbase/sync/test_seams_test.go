package sync

import (
	"context"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// The helpers below are how this package's tests drive or read live code. Nothing in production
// calls them, so they live here rather than beside the code they reach into.

// RunSingleSync starts a registered service as a manual batch of one and returns as soon as it
// runs. waitForSyncToFinish is the wait.
func (o *Orchestrator) RunSingleSync(ctx context.Context, syncType string) error {
	_, err := o.startSingleSync(ctx, syncType, newBatch(triggerManual), nil, false)
	return err
}

// MarkSyncRunning marks the primary season's run of a job as running without starting it, as the
// process_requests handlers do.
func (o *Orchestrator) MarkSyncRunning(syncType string) error {
	return o.markSyncRunningForYear(syncType, 0)
}

// IsAnyJobRunning reports whether any sync job is running.
func (o *Orchestrator) IsAnyJobRunning() bool {
	o.mu.RLock()
	defer o.mu.RUnlock()
	return o.anyJobRunningLocked()
}

// SetJobSpacing sets the time to wait between jobs in a sequence.
func (o *Orchestrator) SetJobSpacing(duration time.Duration) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.jobSpacing = duration
}

// EnqueueUnifiedSync queues a unified sync that leaves no job out.
func (o *Orchestrator) EnqueueUnifiedSync(
	year int, service string, includeCustomValues, debug, dryRun bool, requestedBy string,
) (*QueuedSync, error) {
	return o.EnqueueUnifiedSyncWithSkip(year, service, includeCustomValues, debug, dryRun, nil, requestedBy)
}

// GetQueueLength returns the number of items in the queue.
func (o *Orchestrator) GetQueueLength() int {
	return len(o.GetQueuedSyncs())
}

// runCustomValuesPass runs the Sunday 04:00 custom-values cron's pass on o.
func (o *Orchestrator) runCustomValuesPass() {
	(&Scheduler{orchestrator: o}).runCustomValuesSync()
}

// jobsWithTrigger returns every registered job that declares trigger t.
func jobsWithTrigger(t Trigger) []string {
	var ids []string
	for _, m := range syncJobMeta {
		if hasTrigger(m.ID, t) {
			ids = append(ids, m.ID)
		}
	}
	return ids
}

// exportSheetNames returns the tab names of a set of export configs.
func exportSheetNames(configs []ExportConfig) []string {
	names := make([]string, len(configs))
	for i := range configs {
		names[i] = configs[i].SheetName
	}
	return names
}

// buildHouseholdSessionIndex maps household CampMinder id -> the sessions that household is
// actively enrolled in: its ENROLMENT reading (see sessionIndexes).
func buildHouseholdSessionIndex(app core.App, year int, sessionTypes []string) (map[int][]SessionWindow, error) {
	idx, err := buildSessionIndexes(app, year, sessionTypes, true, allParties)
	return idx.Enrolment, err
}

// buildPersonSessionIndex is buildHouseholdSessionIndex per person CampMinder id.
func buildPersonSessionIndex(app core.App, year int, sessionTypes []string) (map[int][]SessionWindow, error) {
	idx, err := buildSessionIndexes(app, year, sessionTypes, false, allParties)
	return idx.Enrolment, err
}

// aidProgramFamilies is every program family a posting can carry.
var aidProgramFamilies = []string{
	programFamilySummer, programFamilyQuest, programFamilyTeen, programFamilyBMitzvah,
	programFamilyFamilyCamp, programFamilyAdultWeekend, programFamilyFamilySchool, programFamilyOther,
}
