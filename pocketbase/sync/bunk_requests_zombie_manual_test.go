package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// newZombieSweepTestApp extends the purge fixture with the two columns the
// zombie sweep reads to tell a request staff made by hand from a machine one.
func newZombieSweepTestApp(t *testing.T) core.App {
	t.Helper()
	app := newBunkRequestsPurgeTestApp(t)
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	col.Fields.Add(&core.TextField{Name: "source_field"})
	col.Fields.Add(&core.JSONField{Name: "source_fields"})
	if err := app.Save(col); err != nil {
		t.Fatalf("save bunk_requests: %v", err)
	}
	return app
}

func seedZombieBR(t *testing.T, app core.App, requesterID, year int, sourceField string, sourceFields []string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("requester_id", requesterID)
	r.Set("year", year)
	r.Set("source_field", sourceField)
	r.Set("source_fields", sourceFields)
	if err := app.Save(r); err != nil {
		t.Fatalf("seed BR: %v", err)
	}
}

func countBRs(t *testing.T, app core.App, filter string) int {
	t.Helper()
	rows, err := app.FindRecordsByFilter("bunk_requests", filter, "", 0, 0)
	if err != nil {
		t.Fatalf("query BRs: %v", err)
	}
	return len(rows)
}

// A late enrollee has a request staff entered by hand, no CSV answers, and is
// not in the last export. The sweep must keep that request.
func TestPurgeZombieBRs_KeepsHandMadeRequest(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 2)
	seedZombieBR(t, app, 9001, 2026, "manual", []string{"manual"})

	s := NewBunkRequestsSync(app, nil)
	s.csvPersonIDs = map[int]bool{9002: true}
	if err := s.purgeZombieBRs(2026, map[int]bool{}); err != nil {
		t.Fatalf("purgeZombieBRs: %v", err)
	}
	if got := countBRs(t, app, "requester_id = 9001"); got != 1 {
		t.Errorf("hand-made request was swept: got %d rows, want 1", got)
	}
}

// A merged row whose primary source is another channel but which absorbed a
// hand-made request still carries staff work.
func TestPurgeZombieBRs_KeepsMergedRowContainingHandMade(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 2)
	seedZombieBR(t, app, 9001, 2026, "bunk_request_form", []string{"bunk_request_form", "manual"})

	s := NewBunkRequestsSync(app, nil)
	s.csvPersonIDs = map[int]bool{9002: true}
	if err := s.purgeZombieBRs(2026, map[int]bool{}); err != nil {
		t.Fatalf("purgeZombieBRs: %v", err)
	}
	if got := countBRs(t, app, "requester_id = 9001"); got != 1 {
		t.Errorf("merged row with a hand-made source was swept: got %d, want 1", got)
	}
}

// Machine-derived zombie rows are still deleted, and only they: a hand-made
// row of the same camper stays.
func TestPurgeZombieBRs_StillDeletesMachineRows(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 2)
	seedZombieBR(t, app, 9001, 2026, "bunk_request_form", []string{"bunk_request_form"})
	seedZombieBR(t, app, 9001, 2026, "bunking_notes", nil)
	seedZombieBR(t, app, 9001, 2026, "manual", []string{"manual"})

	s := NewBunkRequestsSync(app, nil)
	s.csvPersonIDs = map[int]bool{9002: true}
	if err := s.purgeZombieBRs(2026, map[int]bool{}); err != nil {
		t.Fatalf("purgeZombieBRs: %v", err)
	}
	if got := countBRs(t, app, "requester_id = 9001"); got != 1 {
		t.Errorf("want only the hand-made row left, got %d rows", got)
	}
	if got := countBRs(t, app, "requester_id = 9001 && source_field = 'manual'"); got != 1 {
		t.Errorf("the surviving row is not the hand-made one")
	}
}

// A camper gone from the CSV and no longer enrolled loses every row,
// hand-made included.
func TestPurgeOrphanedRequests_StillDeletesHandMadeForCancelledCamper(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app) // no enrollment row: the camper is gone
	seedOBR(t, app, 9001, 2026)
	seedZombieBR(t, app, 9001, 2026, "manual", []string{"manual"})
	seedZombieBR(t, app, 9001, 2026, "bunk_request_form", []string{"bunk_request_form"})

	s := NewBunkRequestsSync(app, nil)
	s.csvPersonIDs = map[int]bool{9002: true}
	if _, err := s.purgeOrphanedRequests(2026); err != nil {
		t.Fatalf("purgeOrphanedRequests: %v", err)
	}
	if got := countBRs(t, app, "requester_id = 9001"); got != 0 {
		t.Errorf("cancelled camper's rows survived the orphan purge: got %d", got)
	}
}

// An unreadable source_fields value cannot prove a row machine-made, so the
// sweep keeps it.
func TestIsHandMadeBunkRequest_UnreadableSourceFieldsKeeps(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	col, _ := app.FindCollectionByNameOrId("bunk_requests")
	r := core.NewRecord(col)
	r.Set("source_field", "bunk_request_form")
	r.Set("source_fields", `{"not":"an array"}`)
	if !isHandMadeBunkRequest(r) {
		t.Error("unparseable source_fields should be kept")
	}
}

// addEnrollmentTable adds the minimal attendees table the orphan purge
// reads to learn who is still enrolled.
func addEnrollmentTable(t *testing.T, app core.App) {
	t.Helper()
	att := core.NewBaseCollection("attendees")
	att.Fields.Add(&core.NumberField{Name: "person_id"})
	att.Fields.Add(&core.NumberField{Name: "year"})
	att.Fields.Add(&core.NumberField{Name: "status_id"})
	att.Fields.Add(&core.DateField{Name: retiredAtField})
	if err := app.Save(att); err != nil {
		t.Fatalf("save attendees: %v", err)
	}
}

func seedEnrollmentRow(t *testing.T, app core.App, personID, year, statusID int) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatalf("find attendees: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("person_id", personID)
	r.Set("year", year)
	r.Set("status_id", statusID)
	if err := app.Save(r); err != nil {
		t.Fatalf("seed attendee: %v", err)
	}
}

func runOrphanPurge(t *testing.T, app core.App) {
	t.Helper()
	s := NewBunkRequestsSync(app, nil)
	s.csvPersonIDs = map[int]bool{9002: true}
	if _, err := s.purgeOrphanedRequests(2026); err != nil {
		t.Fatalf("purgeOrphanedRequests: %v", err)
	}
}

// Missing from the CSV but still enrolled this year: the hand-made request
// stays, the machine row goes.
func TestPurgeOrphanedRequests_KeepsHandMadeForEnrolledCamper(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 2)
	seedOBR(t, app, 9001, 2026)
	seedZombieBR(t, app, 9001, 2026, "manual", []string{"manual"})
	seedZombieBR(t, app, 9001, 2026, "bunk_request_form", []string{"bunk_request_form"})

	runOrphanPurge(t, app)
	if got := countBRs(t, app, "requester_id = 9001"); got != 1 {
		t.Errorf("want only the hand-made row left, got %d", got)
	}
	if got := countBRs(t, app, "requester_id = 9001 && source_field = 'manual'"); got != 1 {
		t.Errorf("surviving row is not the hand-made one")
	}
}

// Withdrawn (status 3), enrolled only in another year, or no attendee row at
// all: not enrolled this year, so everything goes.
func TestPurgeOrphanedRequests_DeletesHandMadeWhenNotEnrolled(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 4) // withdrawn
	seedEnrollmentRow(t, app, 9003, 2025, 2) // enrolled, wrong year
	for _, id := range []int{9001, 9003, 9004} {
		seedOBR(t, app, id, 2026)
		seedZombieBR(t, app, id, 2026, "manual", []string{"manual"})
	}

	runOrphanPurge(t, app)
	if got := countBRs(t, app, "year = 2026"); got != 0 {
		t.Errorf("hand-made rows of non-enrolled campers survived: %d", got)
	}
}

// A machine-derived row is deleted even when the camper is enrolled.
func TestPurgeOrphanedRequests_DeletesMachineRowForEnrolledCamper(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 2)
	seedOBR(t, app, 9001, 2026)
	seedZombieBR(t, app, 9001, 2026, "bunk_request_form", []string{"bunk_request_form"})

	runOrphanPurge(t, app)
	if got := countBRs(t, app, "requester_id = 9001"); got != 0 {
		t.Errorf("machine row survived for enrolled camper: %d", got)
	}
}

// A camper who has since cancelled (or was never enrolled this year) loses a
// hand-made request in the zombie sweep too: one rule for both sweeps.
func TestPurgeZombieBRs_DeletesHandMadeWhenNotEnrolled(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 4) // withdrawn
	seedEnrollmentRow(t, app, 9003, 2025, 2) // enrolled, wrong year
	for _, id := range []int{9001, 9003, 9004} {
		seedZombieBR(t, app, id, 2026, "manual", []string{"manual"})
	}

	s := NewBunkRequestsSync(app, nil)
	s.csvPersonIDs = map[int]bool{9002: true}
	if err := s.purgeZombieBRs(2026, map[int]bool{}); err != nil {
		t.Fatalf("purgeZombieBRs: %v", err)
	}
	if got := countBRs(t, app, "year = 2026"); got != 0 {
		t.Errorf("hand-made rows of non-enrolled campers survived: %d", got)
	}
}

// The two sweeps in sequence: a camper who leaves the export while enrolled
// keeps the request through both, then loses it once they cancel.
func TestSweeps_HandMadeFollowsEnrollmentAcrossNights(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
	addEnrollmentTable(t, app)
	seedEnrollmentRow(t, app, 9001, 2026, 2)
	seedOBR(t, app, 9001, 2026)
	seedZombieBR(t, app, 9001, 2026, "manual", []string{"manual"})

	night := func() {
		s := NewBunkRequestsSync(app, nil)
		s.csvPersonIDs = map[int]bool{9002: true}
		obrIDs, err := s.purgeOrphanedRequests(2026)
		if err != nil {
			t.Fatalf("purgeOrphanedRequests: %v", err)
		}
		if err := s.purgeZombieBRs(2026, obrIDs); err != nil {
			t.Fatalf("purgeZombieBRs: %v", err)
		}
	}
	night()
	night()
	if got := countBRs(t, app, "requester_id = 9001"); got != 1 {
		t.Fatalf("enrolled camper lost the request: %d", got)
	}
	rows, _ := app.FindRecordsByFilter("attendees", "person_id = 9001", "", 0, 0)
	rows[0].Set("status_id", 4)
	if err := app.Save(rows[0]); err != nil {
		t.Fatal(err)
	}
	night()
	if got := countBRs(t, app, "requester_id = 9001"); got != 0 {
		t.Errorf("cancelled camper's request survived: %d", got)
	}
}
