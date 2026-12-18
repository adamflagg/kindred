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

// The orphan purge (camper gone from the CSV, OBRs present) is untouched:
// a cancelled camper loses every row, hand-made included.
func TestPurgeOrphanedRequests_StillDeletesHandMadeForCancelledCamper(t *testing.T) {
	t.Parallel()
	app := newZombieSweepTestApp(t)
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
