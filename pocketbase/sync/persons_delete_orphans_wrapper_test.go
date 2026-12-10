package sync

import (
	"errors"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The tests in this file pin kindred#2347's persons.go correction: the two
// updateRelationsAndCleanup call sites downgraded a real error from
// deleteOrphans / deleteHouseholdOrphans to slog.Warn and dropped it, so a
// query failure that aborted the sweep never touched Stats.Errors and the
// persons run still reported success. Each site is forced to fail by omitting
// the collection its query targets -- a real error from a real PocketBase
// call, not a mock.

// newMinimalPersonsTestApp returns a test app with only a "persons"
// collection, holding the fields the two queries this file drives touch:
// `year` (the sweep's filter) and the three relation-shaped fields
// updatePersonHouseholdRelations filters on. No "households" collection.
func newMinimalPersonsTestApp(t *testing.T) core.App {
	t.Helper()

	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	col := core.NewBaseCollection("persons")
	col.Fields.Add(&core.NumberField{Name: "cm_id"})
	col.Fields.Add(&core.NumberField{Name: "year"})
	col.Fields.Add(&core.DateField{Name: retiredAtField})
	for _, f := range []string{"household", "primary_childhood_household", "alternate_childhood_household"} {
		col.Fields.Add(&core.TextField{Name: f})
	}
	if saveErr := app.Save(col); saveErr != nil {
		t.Fatalf("save persons: %v", saveErr)
	}

	return app
}

// TestUpdateRelationsAndCleanupCountsHouseholdSweepFailure drives
// updateRelationsAndCleanup with a "persons" collection but no "households"
// collection, so deleteHouseholdOrphans's own query fails for real
// (FindRecordsByFilter against a collection that does not exist).
func TestUpdateRelationsAndCleanupCountsHouseholdSweepFailure(t *testing.T) {
	t.Parallel()

	app := newMinimalPersonsTestApp(t)
	s := &PersonsSync{BaseSyncService: BaseSyncService{
		App:            app,
		ProcessedKeys:  map[string]bool{},
		SyncSuccessful: true,
	}}

	s.updateRelationsAndCleanup(2026, map[int]*core.Record{}, map[int]personHouseholdIDs{}, map[int]bool{})

	if s.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want 1 -- deleteHouseholdOrphans's query failed for real "+
			"and must not be downgraded to a Warn that reaches nothing", s.Stats.Errors)
	}
}

// TestUpdateRelationsAndCleanupCountsPersonSweepFailure drives
// updateRelationsAndCleanup with a "households" collection but no "persons"
// collection, so deleteOrphans's underlying scan fails for real (the shared
// base_sync.go sweep queries "persons", which does not exist).
func TestUpdateRelationsAndCleanupCountsPersonSweepFailure(t *testing.T) {
	t.Parallel()

	app := newHouseholdsTestApp(t) // defined in orphan_rejection_test.go; no "persons" collection
	s := &PersonsSync{BaseSyncService: BaseSyncService{
		App:            app,
		ProcessedKeys:  map[string]bool{},
		SyncSuccessful: true,
	}}

	s.updateRelationsAndCleanup(2026, map[int]*core.Record{}, map[int]personHouseholdIDs{}, map[int]bool{})

	if s.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want 1 -- deleteOrphans's scan failed for real "+
			"and must not be downgraded to a Warn that reaches nothing", s.Stats.Errors)
	}
}

// TestDeleteHouseholdOrphansCountsBlockedRetireAsError drives the household
// sweep's own write loop (persons.go's deleteHouseholdOrphans), not the
// wrapper -- a blocked save of the retire stamp must increment Stats.Errors even
// though the function still returns nil (the row is a genuine orphan; only the
// write failed). Since OD-08 = (a) that write is a retire, not a delete.
func TestDeleteHouseholdOrphansCountsBlockedRetireAsError(t *testing.T) {
	t.Parallel()

	app := newHouseholdsTestApp(t)
	seedHousehold(t, app, 900, 2026) // a genuine orphan -- not in processedIDs below
	app.OnRecordUpdate("households").BindFunc(func(*core.RecordEvent) error {
		return errors.New("forced save failure")
	})

	s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}

	if err := s.deleteHouseholdOrphans(2026, map[int]bool{}); err != nil {
		t.Fatalf("deleteHouseholdOrphans: %v", err)
	}

	if s.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want 1 -- a blocked household retire must count as a failure",
			s.Stats.Errors)
	}
	if s.Stats.Updated != 0 {
		t.Errorf("Stats.Updated = %d, want 0 -- a failed retire wrote nothing", s.Stats.Updated)
	}
	if retired, ok := s.GetStats().SubStats["households_retired"]; ok {
		t.Errorf("households_retired = %+v, want absent -- a failed retire wrote nothing", retired)
	}
}
