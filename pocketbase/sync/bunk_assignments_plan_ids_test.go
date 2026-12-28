package sync

import (
	"context"
	"net/http"
	"slices"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// planIDRecorder answers like fakeCampMinder and keeps the plan numbers of each request
// for bunk assignments.
type planIDRecorder struct {
	fakeCampMinder
	sent [][]string
}

func (r *planIDRecorder) RoundTrip(req *http.Request) (*http.Response, error) {
	if ids, ok := req.URL.Query()["bunkplanids"]; ok {
		r.sent = append(r.sent, ids)
	}
	return r.fakeCampMinder.RoundTrip(req)
}

// A bunk plan has one bunk_plans row per bunk and session it covers. Sending its number once
// per row made one season's request so long that CampMinder answered with an error and the
// job stored nothing. The request names each plan once, lowest first, on every page.
//
// Not parallel: it replaces the process-wide http.DefaultTransport, as serveCampMinder does.
func TestBunkAssignmentsSync_SendsEachPlanNumberOnce(t *testing.T) {
	app := testapp.FromTemplate(t, "setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)
	t.Cleanup(app.Cleanup)

	const year = 2026
	const personCMID = 9300011
	const sessionCMID, otherSessionCMID = 5411, 5412
	const bunkACMID, bunkBCMID = 6411, 6412
	const lowPlanCMID, highPlanCMID = 8411, 8412

	saveRecord(t, app, "persons", map[string]any{"cm_id": personCMID, "year": year})
	session := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": sessionCMID, "year": year})
	otherSession := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": otherSessionCMID, "year": year})
	bunkA := saveRecord(t, app, "bunks", map[string]any{"cm_id": bunkACMID, "name": "Cabin 1", "year": year})
	bunkB := saveRecord(t, app, "bunks", map[string]any{"cm_id": bunkBCMID, "name": "Cabin 2", "year": year})
	saveRecord(t, app, "attendees", map[string]any{
		"person_id": personCMID, "session": session, "status_id": 2, "year": year})

	// The higher plan is saved last, so the newest-first read of bunk_plans meets it first.
	for _, plan := range []int{lowPlanCMID, highPlanCMID} {
		for _, bunk := range []string{bunkA, bunkB} {
			for _, sess := range []string{session, otherSession} {
				saveRecord(t, app, "bunk_plans", map[string]any{
					"cm_id": plan, "bunk": bunk, "session": sess, "year": year})
			}
		}
	}

	campMinder := &planIDRecorder{fakeCampMinder: fakeCampMinder{
		"bunks/assignments": {{
			"BunkID": bunkBCMID, "BunkPlanID": lowPlanCMID,
			"Assignments": []map[string]any{{"ID": 740011, "PersonID": personCMID}},
		}},
	}}
	prev := http.DefaultTransport
	http.DefaultTransport = campMinder
	t.Cleanup(func() { http.DefaultTransport = prev })

	s := NewBunkAssignmentsSync(app, newTestCampMinderClient(t, year))
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}

	if len(campMinder.sent) != 2 {
		t.Fatalf("asked CampMinder for %d pages, want 2 (the assignments, then an empty page)", len(campMinder.sent))
	}
	want := []string{"8411", "8412"}
	for i, got := range campMinder.sent {
		if !slices.Equal(got, want) {
			t.Errorf("page %d sent plan numbers %v, want %v", i+1, got, want)
		}
	}

	// The rows left out of the request still place the camper: the mapping from plan and bunk
	// to sessions is built from every bunk_plans row, not from the numbers sent.
	rows := bunkAssignmentsForYear(t, app, year)
	if len(rows) != 1 {
		t.Fatalf("stored %d assignments, want 1", len(rows))
	}
	if rows[0].GetString("bunk") != bunkB || rows[0].GetString("session") != session {
		t.Errorf("stored bunk %q session %q, want %q %q",
			rows[0].GetString("bunk"), rows[0].GetString("session"), bunkB, session)
	}
}
