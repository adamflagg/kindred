package sync

import (
	"fmt"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	pbtests "github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/campminder"
)

// NG-02 = D (owner, 2026-12-08): "keep the Saturday all-seasons pass, but RETIRE stale
// closed-season attendee rows (OD-08's retired_at mark) instead of deleting them; every
// enrollment count skips retired rows". A closed season's enrollment CampMinder stopped
// returning keeps its row and its links with retired_at stamped; when CampMinder returns it
// again the next re-read clears the stamp. A live season's stale row is still deleted, which
// TestAttendeesOrphanSweep_SurvivesReplay covers.
func TestAttendeesSweepRetiresAClosedSeasonsStaleEnrollment(t *testing.T) {
	// Not t.Parallel(): t.Setenv (campminder.NewClient), listed in serialGroups.
	app, err := pbtests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	setupAttendeesReplayCollections(t, app)
	addAttendeesRetiredAt(t, app)

	// Closed: older than N-1 for every primary since the Oct 2025 rollover.
	const year = 2024
	const sessionCMID = 5501
	const kept, gone = 9100001, 9100002
	filter := fmt.Sprintf("year = %d", year)
	sessionPBID := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": sessionCMID, "year": year})
	for _, p := range []int{kept, gone} {
		saveRecord(t, app, "persons", map[string]any{"cm_id": p, "year": year})
	}
	staleID := saveRecord(t, app, "attendees", map[string]any{
		"person_id": gone, "session": sessionPBID, "status": "enrolled", "status_id": float64(2),
		"year": year,
	})

	t.Setenv("CAMPMINDER_PRIMARY_KEY", "test-subscription-key")
	client, err := campminder.NewClient(
		&campminder.Config{APIKey: "test-key", ClientID: "test-client", SeasonID: year})
	if err != nil {
		t.Fatalf("campminder.NewClient: %v", err)
	}
	enrollment := map[string]any{
		"SessionID": float64(sessionCMID), "StatusID": float64(2), "PostDate": "2024-01-05T00:00:00Z",
	}

	run := func(people ...int) {
		t.Helper()
		s := NewAttendeesSync(app, client)
		if loadErr := s.loadSessionIDs(); loadErr != nil {
			t.Fatalf("loadSessionIDs: %v", loadErr)
		}
		existing := attendeesExistingForReplay(t, s, filter)
		for _, p := range people {
			if procErr := s.processEnrollment(p, enrollment, existing); procErr != nil {
				t.Fatalf("processEnrollment(%d): %v", p, procErr)
			}
		}
		s.SyncSuccessful = true
		if sweepErr := s.deleteOrphans(); sweepErr != nil {
			t.Fatalf("deleteOrphans: %v", sweepErr)
		}
	}

	// CampMinder returns only `kept` this week.
	run(kept)
	stale, err := app.FindRecordById("attendees", staleID)
	if err != nil {
		t.Fatalf("the closed season's stale enrollment was deleted, want it kept and retired: %v", err)
	}
	if stale.GetDateTime(retiredAtField).IsZero() {
		t.Fatal("stale enrollment retired_at is empty, want the sweep's stamp")
	}
	if n := countRows(t, app, "attendees", liveRowsFilter(filter)); n != 1 {
		t.Errorf("live attendees = %d, want 1 (only the enrollment CampMinder still returns)", n)
	}

	// A later week CampMinder returns it again: the stamp clears, and the row is not duplicated.
	run(kept, gone)
	stale, err = app.FindRecordById("attendees", staleID)
	if err != nil {
		t.Fatalf("find: %v", err)
	}
	if !stale.GetDateTime(retiredAtField).IsZero() {
		t.Errorf("retired_at = %v after CampMinder returned the enrollment, want cleared",
			stale.GetDateTime(retiredAtField))
	}
	if n := countRows(t, app, "attendees", filter); n != 2 {
		t.Errorf("attendees = %d, want 2", n)
	}
}

// addAttendeesRetiredAt gives a fixture's attendees the column migration 1500000262 adds.
func addAttendeesRetiredAt(t *testing.T, app core.App) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatalf("find attendees: %v", err)
	}
	col.Fields.Add(&core.DateField{Name: retiredAtField})
	if saveErr := app.Save(col); saveErr != nil {
		t.Fatalf("save attendees: %v", saveErr)
	}
}
