package sync

import (
	"fmt"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The tests in this file pin UB-3327-3 (CodeRabbit's Major on #3327, owner yes 2026-12-07):
// the two enrollment-orphan deletes -- reconcileStrandedAssignments' summer draft delete and
// reconcileLodgingOrphans' lodging draft delete -- run only after a fully complete attendee
// sync for the season. "Not enrolled" is read off the attendees table, and an incomplete
// attendee sync can drop an enrolled camper's row from it: a person that errors before it is
// tracked (no PersonID) is swept as an orphan, and so is everyone a short CampMinder feed left
// out. The night that happens, the deletes wait. The bunk-plan unassign is not gated: it does
// not read enrollment at all.

// addStrandedSyncRunsCollection adds the sync_runs columns the attendee gate reads. The real
// schema is pb_migrations/1500000152_sync_runs.js (mirrored in full by newSyncRunsApp).
func addStrandedSyncRunsCollection(t *testing.T, app core.App) {
	t.Helper()
	runs := core.NewBaseCollection(syncRunsCollection)
	runs.Fields.Add(&core.TextField{Name: "service"})
	runs.Fields.Add(&core.NumberField{Name: "year"})
	runs.Fields.Add(&core.TextField{Name: "status"})
	runs.Fields.Add(&core.TextField{Name: "trigger"})
	runs.Fields.Add(&core.BoolField{Name: "dry_run"})
	runs.Fields.Add(&core.NumberField{Name: "errors_count"})
	runs.Fields.Add(&core.NumberField{Name: "rejected_count"})
	runs.Fields.Add(&core.NumberField{Name: "deleted_count"})
	runs.Fields.Add(&core.DateField{Name: "started"})
	runs.Fields.Add(&core.JSONField{Name: "sub_stats"})
	if err := app.Save(runs); err != nil {
		t.Fatalf("create sync_runs: %v", err)
	}
}

// attendeeSyncRunSeed is one recorded attendees run. The zero value of every counter, and an
// empty Status (read as success), is a clean run.
type attendeeSyncRunSeed struct {
	Year                      int
	Started                   string
	Status                    string
	Trigger                   string // empty: the nightly
	DryRun                    bool
	Errors, Rejected, Deleted int
}

func addAttendeeSyncRun(t *testing.T, app core.App, seed attendeeSyncRunSeed) {
	t.Helper()
	status := seed.Status
	if status == "" {
		status = statusSuccess
	}
	trigger := seed.Trigger
	if trigger == "" {
		trigger = triggerDaily
	}
	saveRec(t, app, syncRunsCollection, map[string]any{
		"service": serviceNameAttendees, "year": seed.Year, "status": status, "trigger": trigger,
		"dry_run": seed.DryRun, "errors_count": seed.Errors, "rejected_count": seed.Rejected,
		"deleted_count": seed.Deleted, "started": seed.Started,
	})
}

// clearAttendeeSyncRuns removes every recorded run, for the "nothing on record" case.
func clearAttendeeSyncRuns(t *testing.T, app core.App) {
	t.Helper()
	runs, err := app.FindRecordsByFilter(syncRunsCollection, "id != ''", "", 0, 0)
	if err != nil {
		t.Fatalf("list sync_runs: %v", err)
	}
	for _, r := range runs {
		if err := app.Delete(r); err != nil {
			t.Fatalf("delete sync_runs row: %v", err)
		}
	}
}

// laterNight is newer than the clean run setupStrandedCollections seeds.
const laterNight = "2026-12-02 03:00:00.000Z"

func TestEnrollmentDeleteHoldReason(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name     string
		run      *attendeeSyncRun
		wantHold bool
		wantText string
	}{
		{"no run on record", nil, true, "no attendee sync"},
		{"clean run", &attendeeSyncRun{Status: statusSuccess}, false, ""},
		{"failed run", &attendeeSyncRun{Status: statusFailed}, true, "failed"},
		{"errored rows", &attendeeSyncRun{Status: statusSuccess, Errors: 1}, true, "error"},
		{"rejected rows", &attendeeSyncRun{Status: statusSuccess, Rejected: 2}, true, "rejected"},
		{"removed rows", &attendeeSyncRun{Status: statusSuccess, Deleted: 3}, true, "removed"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := enrollmentDeleteHoldReason(tc.run)
			if (got != "") != tc.wantHold {
				t.Fatalf("enrollmentDeleteHoldReason = %q, want hold=%v", got, tc.wantHold)
			}
			if tc.wantText != "" && !strings.Contains(got, tc.wantText) {
				t.Errorf("reason %q does not say %q", got, tc.wantText)
			}
		})
	}
}

// gateFixture seeds, in one season, a summer draft of a camper who is no longer enrolled, a
// lodging draft of a household that is no longer enrolled, and a still-enrolled camper's draft
// in a bunk that lost its plan.
type gateFixture struct {
	orphanBunkDraft, orphanLodgingDraft, strandedDraft *core.Record
}

func newGateFixture(t *testing.T, app core.App) gateFixture {
	t.Helper()
	f := newStrandedFixture(t, app)
	var g gateFixture
	g.orphanBunkDraft = f.draft(t, app, f.camper(t, app, 9001, 32), f.plannedBunk)
	g.strandedDraft = f.draft(t, app, f.camper(t, app, 9002, 2), f.planlessBunk)

	fc := addLodgingSession(t, app, 200, "family", 2026)
	unit := addLodgingUnit(t, app, "ridge-a")
	fcScenario := saveRec(t, app, "saved_scenarios", map[string]any{"name": "May", "session": fc.Id, "year": 2026})
	gone := saveRec(t, app, "persons", map[string]any{"cm_id": 9101, "household_id": 5001, "year": 2026})
	stays := saveRec(t, app, "persons", map[string]any{"cm_id": 9102, "household_id": 5002, "year": 2026})
	saveRec(t, app, "attendees", map[string]any{
		"person": gone.Id, "person_id": 9101, "session": fc.Id, "status_id": 32, "year": 2026,
	})
	saveRec(t, app, "attendees", map[string]any{
		"person": stays.Id, "person_id": 9102, "session": fc.Id, "status_id": 2, "year": 2026,
	})
	g.orphanLodgingDraft = saveRec(t, app, "lodging_assignments_draft", map[string]any{
		"session": fc.Id, "session_cm_id": 200, "year": 2026, "scenario": fcScenario.Id,
		"units": []string{unit.Id}, "household_cm_id": 5001, "source": "campminder_sync",
	})
	return g
}

// After any incomplete attendee sync, neither enrollment-orphan delete runs -- summer or
// lodging, wet or dry -- while the still-enrolled camper in a planless bunk is still unassigned.
func TestStrandedAssignmentCleanup_IncompleteAttendeeSyncHoldsEnrollmentDeletes(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name  string
		setup func(t *testing.T, app core.App)
	}{
		{"failed run", func(t *testing.T, app core.App) {
			addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, Status: statusFailed})
		}},
		{"a row errored (no PersonID)", func(t *testing.T, app core.App) {
			addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, Errors: 1})
		}},
		{"a row was rejected", func(t *testing.T, app core.App) {
			addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, Rejected: 1})
		}},
		{"rows CampMinder stopped returning were removed", func(t *testing.T, app core.App) {
			addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, Deleted: 4})
		}},
		{"no attendee sync on record", clearAttendeeSyncRuns},
		{"only a dry run on record", func(t *testing.T, app core.App) {
			clearAttendeeSyncRuns(t, app)
			addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, DryRun: true})
		}},
		{"the clean run was another season's", func(t *testing.T, app core.App) {
			clearAttendeeSyncRuns(t, app)
			addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2027, Started: laterNight})
		}},
	}
	for _, tc := range cases {
		for _, dryRun := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/dry=%v", tc.name, dryRun), func(t *testing.T) {
				t.Parallel()
				app := testapp.FromTemplate(t, "setupStrandedCollections", setupStrandedCollections)
				defer app.Cleanup()
				g := newGateFixture(t, app)
				tc.setup(t, app)

				svc := runStrandedCleanup(t, app, dryRun)

				if !recordExists(t, app, "bunk_assignments_draft", g.orphanBunkDraft.Id) {
					t.Error("summer draft deleted after an incomplete attendee sync")
				}
				if !recordExists(t, app, "lodging_assignments_draft", g.orphanLodgingDraft.Id) {
					t.Error("lodging draft deleted after an incomplete attendee sync")
				}
				if svc.Stats.Deleted != 0 {
					t.Errorf("Stats.Deleted = %d, want 0 (dry=%v): a held delete is not counted", svc.Stats.Deleted, dryRun)
				}
				if svc.Stats.Updated != 1 {
					t.Errorf("Stats.Updated = %d, want 1: the planless-bunk unassign is not gated", svc.Stats.Updated)
				}
				if !dryRun {
					got, err := app.FindRecordById("bunk_assignments_draft", g.strandedDraft.Id)
					if err != nil {
						t.Fatalf("reload stranded draft: %v", err)
					}
					if got.GetString("bunk") != "" {
						t.Errorf("still-enrolled camper's planless bunk was kept (%q); want it unassigned", got.GetString("bunk"))
					}
				}
			})
		}
	}
}

// The gate reads the NEWEST real run for the season: a failed night followed by a clean one
// deletes again, and an older failure does not hold a clean night's deletes forever.
func TestStrandedAssignmentCleanup_CleanAttendeeSyncAfterAFailureDeletes(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupStrandedCollections", setupStrandedCollections)
	defer app.Cleanup()
	g := newGateFixture(t, app)
	addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, Status: statusFailed, Errors: 2})
	addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: "2026-12-03 03:00:00.000Z"})
	// A newer dry run, however bad its counters, is not a sync and does not hold anything.
	addAttendeeSyncRun(t, app, attendeeSyncRunSeed{
		Year: 2026, Started: "2026-12-03 09:00:00.000Z", DryRun: true, Status: statusFailed, Errors: 9,
	})
	// Another season's failure does not hold this season's deletes.
	addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2027, Started: "2026-12-03 10:00:00.000Z", Status: statusFailed})

	svc := runStrandedCleanup(t, app, false)

	if recordExists(t, app, "bunk_assignments_draft", g.orphanBunkDraft.Id) {
		t.Error("summer orphan draft survived a clean attendee sync")
	}
	if recordExists(t, app, "lodging_assignments_draft", g.orphanLodgingDraft.Id) {
		t.Error("lodging orphan draft survived a clean attendee sync")
	}
	if svc.Stats.Deleted != 2 {
		t.Errorf("Stats.Deleted = %d, want 2", svc.Stats.Deleted)
	}
}

// A draft flagged by both reasons -- its bunk lost its plan AND its camper reads as no longer
// enrolled -- is deleted on a clean night (TestStrandedAssignmentCleanup_DraftFlaggedByBothReasonsIsDeleted).
// On a held night its enrollment is unknown but its bunk is certainly gone, so it is unassigned,
// exactly as a still-enrolled camper's would be.
func TestStrandedAssignmentCleanup_HeldOrphanInPlanlessBunkIsUnassigned(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupStrandedCollections", setupStrandedCollections)
	defer app.Cleanup()
	f := newStrandedFixture(t, app)
	draft := f.draft(t, app, f.camper(t, app, 9001, 32), f.planlessBunk)
	addAttendeeSyncRun(t, app, attendeeSyncRunSeed{Year: 2026, Started: laterNight, Errors: 1})

	svc := runStrandedCleanup(t, app, false)

	got, err := app.FindRecordById("bunk_assignments_draft", draft.Id)
	if err != nil {
		t.Fatalf("draft deleted on a held night: %v", err)
	}
	if got.GetString("bunk") != "" {
		t.Errorf("want the planless bunk cleared, got %q", got.GetString("bunk"))
	}
	if svc.Stats.Deleted != 0 || svc.Stats.Updated != 1 {
		t.Errorf("Stats Deleted=%d Updated=%d, want 0 and 1", svc.Stats.Deleted, svc.Stats.Updated)
	}
}
