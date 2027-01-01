package sync

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// The tests in this file pin the request cleanup's attendee gate. Both request sweeps read "gone"
// off the attendees table: a CSV row counts only while its camper is enrolled there, and a
// hand-made request is kept only while its camper is. An attendee sync that came back short drops
// an enrolled camper's row, so on that night the sweeps must wait, as the cabin cleanup's deletes
// do (stranded_assignment_cleanup_attendee_gate_test.go).

const (
	gateYear = 2026
	// gateStayingCM is in the CSV and enrolled throughout.
	gateStayingCM = 9002
	// gateMissingCM is in the CSV but has no attendee row, and has both CSV answers and requests:
	// purgeOrphanedRequests' camper.
	gateMissingCM = 9001
	// gateZombieCM is the same, with requests but no CSV answers: purgeZombieBRs' camper.
	gateZombieCM = 9003
)

// requestGateFixture is a season with a stored CSV that names all three campers.
type requestGateFixture struct {
	app     core.App
	csvPath string
}

// newRequestImportTestApp is a season's tables as the whole CSV import (RunSync) reads and writes
// them: persons, attendees, both request tables and sync_runs with one clean attendee sync.
func newRequestImportTestApp(t *testing.T) core.App {
	t.Helper()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	persons, err := app.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatalf("find persons: %v", err)
	}
	attendees, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatalf("find attendees: %v", err)
	}
	attendees.Fields.Add(&core.TextField{Name: "status"})
	attendees.Fields.Add(&core.RelationField{Name: "person", CollectionId: persons.Id, MaxSelect: 1})
	sessions := core.NewBaseCollection("camp_sessions")
	sessions.Fields.Add(&core.TextField{Name: "session_type"}, &core.DateField{Name: "end_date"},
		&core.DateField{Name: CancelledAtField})
	if err := app.Save(sessions); err != nil {
		t.Fatalf("save camp_sessions: %v", err)
	}
	attendees.Fields.Add(&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
	if err := app.Save(attendees); err != nil {
		t.Fatalf("save attendees: %v", err)
	}
	return app
}

func newRequestGateFixture(t *testing.T) *requestGateFixture {
	t.Helper()
	app := newRequestImportTestApp(t)
	f := &requestGateFixture{app: app, csvPath: filepath.Join(t.TempDir(), "requests.csv")}

	saveRec(t, app, "persons", map[string]any{"cm_id": gateStayingCM})
	saveRec(t, app, "persons", map[string]any{"cm_id": gateZombieCM})
	seedOBR(t, app, gateMissingCM, gateYear)
	// The zombie's is from a question this file has no column for: a blank cell would withdraw it
	// whatever the attendee sync says (withdrawAnswer).
	for cmID, field := range map[int]string{gateMissingCM: "bunk_request_form", gateZombieCM: "internal_notes"} {
		seedZombieBR(t, app, cmID, gateYear, "manual", []string{"manual"})
		seedZombieBR(t, app, cmID, gateYear, field, []string{field})
	}
	f.enroll(t, gateStayingCM)

	csv := "PersonID,Last Name,First Name,Share Bunk With\n" +
		"9001,Birdsong,Pilar,wants to bunk with Quiana Voss\n" +
		"9002,Voss,Quiana,\n" +
		"9003,Castellanos,Tariq,\n"
	if err := os.WriteFile(f.csvPath, []byte(csv), 0o600); err != nil {
		t.Fatalf("write CSV: %v", err)
	}
	return f
}

// enroll adds the camper's attendee row, as a full CampMinder feed does.
func (f *requestGateFixture) enroll(t *testing.T, cmID int) {
	t.Helper()
	enrollInSeason(t, f.app, cmID, gateYear)
}

// enrollInSeason gives a stored person an active enrollment in one season.
func enrollInSeason(t *testing.T, app core.App, cmID, year int) {
	t.Helper()
	person, err := app.FindFirstRecordByData("persons", "cm_id", cmID)
	if err != nil {
		t.Fatalf("find person %d: %v", cmID, err)
	}
	saveRec(t, app, "attendees", map[string]any{
		"person_id": cmID, "person": person.Id, "year": year, "status": "enrolled", "status_id": 2,
	})
}

// night runs the whole bunk request sync over the stored CSV.
func (f *requestGateFixture) night(t *testing.T) *BunkRequestsSync {
	t.Helper()
	s := NewBunkRequestsSync(f.app, newParallelTestCampMinderClient(t, gateYear))
	if err := s.RunSync(f.csvPath, 0); err != nil {
		t.Fatalf("RunSync: %v", err)
	}
	if s.Stats.Errors != 0 {
		t.Fatalf("RunSync counted %d errors, want 0", s.Stats.Errors)
	}
	return s
}

func (f *requestGateFixture) wantRows(t *testing.T, when string, wantAnswers, wantOrphan, wantZombie int) {
	t.Helper()
	answers, err := f.app.FindRecordsByFilter("original_bunk_requests", "", "", 0, 0)
	if err != nil {
		t.Fatalf("query original requests: %v", err)
	}
	if len(answers) != wantAnswers {
		t.Errorf("%s: %d CSV answers left, want %d", when, len(answers), wantAnswers)
	}
	if got := countBRs(t, f.app, "requester_id = 9001"); got != wantOrphan {
		t.Errorf("%s: camper with answers has %d requests left, want %d", when, got, wantOrphan)
	}
	if got := countBRs(t, f.app, "requester_id = 9003"); got != wantZombie {
		t.Errorf("%s: camper without answers has %d requests left, want %d", when, got, wantZombie)
	}
}

// After an attendee sync that cannot be trusted, neither sweep deletes anything.
func TestBunkRequestsSync_CleanupWaitsForACompleteAttendeeSync(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		run  attendeeSyncRunSeed
	}{
		{"removed rows", attendeeSyncRunSeed{Deleted: 1}},
		{"counted an error", attendeeSyncRunSeed{Errors: 1}},
		{"rejected a record", attendeeSyncRunSeed{Rejected: 1}},
		{"failed", attendeeSyncRunSeed{Status: statusFailed}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newRequestGateFixture(t)
			tc.run.Year, tc.run.Started = gateYear, nightsAgo(2)
			addAttendeeSyncRun(t, f.app, tc.run)

			s := f.night(t)
			f.wantRows(t, "after the held night", 1, 2, 2)
			if s.Stats.Deleted != 0 {
				t.Errorf("Stats.Deleted = %d on a held night, want 0", s.Stats.Deleted)
			}
		})
	}
}

// With no attendee sync on record for the season there is nothing to trust either.
func TestBunkRequestsSync_CleanupWaitsWithNoAttendeeSyncOnRecord(t *testing.T) {
	t.Parallel()
	f := newRequestGateFixture(t)
	clearAttendeeSyncRuns(t, f.app)

	f.night(t)
	f.wantRows(t, "with no run on record", 1, 2, 2)
}

// The hold costs one sync, not the cleanup: a clean attendee sync that still leaves the campers
// out confirms they are gone, and both sweeps then run as before.
func TestBunkRequestsSync_CleanupRunsOnceACleanAttendeeSyncConfirms(t *testing.T) {
	t.Parallel()
	f := newRequestGateFixture(t)
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(2), Deleted: 2})
	f.night(t)
	f.wantRows(t, "after the held night", 1, 2, 2)

	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(1)})
	s := f.night(t)
	f.wantRows(t, "after the clean night", 0, 0, 0)
	if s.Stats.Deleted != 5 {
		t.Errorf("Stats.Deleted = %d, want 5 (one answer, four requests)", s.Stats.Deleted)
	}
}

// The case the gate exists for: the next full feed brings the campers back, and every request,
// hand-made ones included, is still there.
func TestBunkRequestsSync_ShortFeedLosesNothingOnceTheNextFeedIsFull(t *testing.T) {
	t.Parallel()
	f := newRequestGateFixture(t)
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(2), Deleted: 2})
	f.night(t)

	f.enroll(t, gateMissingCM)
	f.enroll(t, gateZombieCM)
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(1)})
	f.night(t)
	f.wantRows(t, "after the full feed", 1, 2, 2)
}

// A held cleanup must say so, and why, or a camper who really left looks like a cleanup bug.
func TestBunkRequestsSync_HeldCleanupSaysWhy(t *testing.T) {
	f := newRequestGateFixture(t)
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(2), Deleted: 2})
	logs := captureSweepLogs(t)

	f.night(t)
	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "level=WARN") && strings.Contains(line, "request cleanup held") {
			if !strings.Contains(line, "removed 2 attendee rows") {
				t.Errorf("the warning gives no reason: %s", line)
			}
			return
		}
	}
	t.Errorf("no warning that the request cleanup was held; got:\n%s", logs)
}
