package sync

import (
	"fmt"
	"maps"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// The tests in this file pin what an import does with an answer that changed, went blank or is
// missing from the file, and that a file leaving out most campers is refused.

// importCSV runs one more import, of a file staff uploaded just now.
func (f *uploadFixture) importCSV(t *testing.T, csv string) *BunkRequestsSync {
	t.Helper()
	f.putFile(t, uploadYear, csv, time.Now())
	return f.night(t, uploadYear)
}

// answer is one camper's stored answer to one question, nil when there is none.
func (f *uploadFixture) answer(t *testing.T, cmID int, field string) *core.Record {
	t.Helper()
	rows, err := f.app.FindRecordsByFilter("original_bunk_requests",
		"requester.cm_id = {:cm} && field = {:field}", "", 0, 0, dbx.Params{"cm": cmID, "field": field})
	if err != nil {
		t.Fatalf("query answers: %v", err)
	}
	if len(rows) == 0 {
		return nil
	}
	return rows[0]
}

// wantRequests checks how many of a camper's requests came from each question.
func (f *uploadFixture) wantRequests(t *testing.T, when string, cmID int, want map[string]int) {
	t.Helper()
	for field, n := range want {
		if got := countBRs(t, f.app, fmt.Sprintf("requester_id = %d && source_field = '%s'", cmID, field)); got != n {
			t.Errorf("%s: %d requests from %s, want %d", when, got, field, n)
		}
	}
}

// The processor replaces the old requests of an answer whose text changed, and only of those. So
// the import has to say which they are: a camper who switched session has unchanged answers read
// again too, and staff's work on their requests must stay.
func TestBunkRequestsSync_MarksOnlyAnswersWhoseTextChanged(t *testing.T) {
	t.Parallel()
	f := newUploadFixture(t)
	f.importCSV(t, newerCSV)
	for _, field := range []string{"bunk_request_form", "bunking_notes"} {
		a := f.answer(t, uploadStaysCM, field)
		if a.GetBool("content_changed") {
			t.Errorf("%s: a new answer replaces nothing, so it must not be marked changed", field)
		}
		a.Set("processed", "2026-10-01 10:00:00.000Z")
		if err := f.app.Save(a); err != nil {
			t.Fatal(err)
		}
	}

	f.importCSV(t, strings.Replace(newerCSV, "bottom bunk", "top bunk", 1))

	form, notes := f.answer(t, uploadStaysCM, "bunk_request_form"), f.answer(t, uploadStaysCM, "bunking_notes")
	if !notes.GetBool("content_changed") || notes.GetString("processed") != "" {
		t.Errorf("changed answer: content_changed=%v processed=%q, want it marked and waiting to be read",
			notes.GetBool("content_changed"), notes.GetString("processed"))
	}
	if form.GetBool("content_changed") || form.GetString("processed") == "" {
		t.Errorf("unchanged answer: content_changed=%v processed=%q, want it left alone",
			form.GetBool("content_changed"), form.GetString("processed"))
	}
}

// A family that clears an answer withdraws it (owner, 2026-12-23): the request goes, staff's edit of
// it included. One staff made by hand is not the family's to withdraw.
func TestBunkRequestsSync_AClearedAnswerTakesItsRequestsAlong(t *testing.T) {
	t.Parallel()
	f := newUploadFixture(t)
	f.importCSV(t, newerCSV)
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunk_request_form", []string{"bunk_request_form"})
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes", "manual"})
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "manual", []string{"manual"})
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear-1, "bunking_notes", []string{"bunking_notes"})
	seedZombieBR(t, f.app, uploadNewCM, uploadYear, "bunking_notes", []string{"bunking_notes"})

	s := f.importCSV(t, strings.Replace(newerCSV, "sleeps better on a bottom bunk", "", 1))

	if a := f.answer(t, uploadStaysCM, "bunking_notes"); a != nil {
		t.Errorf("the cleared answer is still stored: %q", a.GetString("content"))
	}
	f.wantRequests(t, "after the notes were cleared", uploadStaysCM, map[string]int{
		"bunk_request_form": 1, "manual": 1,
		"bunking_notes": 2, // last season's, and the one staff merged a hand-made request into
	})
	// The other camper's notes cell was blank all along, and the request made from it was left over.
	f.wantRequests(t, "with no answer left behind it", uploadNewCM, map[string]int{"bunking_notes": 0})
	if s.Stats.Deleted != 3 {
		t.Errorf("Deleted = %d, want 3: one answer and two requests", s.Stats.Deleted)
	}
}

// Two answers that ask for the same thing are saved as one request, under the stronger question, and
// so is a staff merge. When that answer changes or goes, the request goes with it, so the other
// answer has to be read again or what it asked for is lost for good.
func TestBunkRequestsSync_AnAnswerThatSharedARequestIsReadAgain(t *testing.T) {
	t.Parallel()
	const stored = csvHeader + "9002,Voss,Quiana,wants to bunk with Pilar Birdsong,do not split from Pilar\n"
	for _, shared := range []struct {
		name string
		row  map[string]any
	}{
		{"by the processor", map[string]any{"source_fields": []string{}, "metadata": map[string]any{
			"merged_sources": []map[string]any{{"source_field": "bunk_request_form"}, {"source_field": "bunking_notes"}},
		}}},
		{"by a staff merge", map[string]any{"source_fields": []string{"bunk_request_form", "bunking_notes"}}},
		{"by nobody", map[string]any{"source_fields": []string{"bunk_request_form"}}},
	} {
		for change, form := range map[string]string{"changed": "wants to bunk with Tariq Castellanos", "cleared": ""} {
			t.Run(shared.name+", "+change, func(t *testing.T) {
				t.Parallel()
				f := newUploadFixture(t)
				f.importCSV(t, stored)
				notes := f.answer(t, uploadStaysCM, "bunking_notes")
				notes.Set("processed", "2026-10-01 10:00:00.000Z")
				if err := f.app.Save(notes); err != nil {
					t.Fatal(err)
				}
				row := map[string]any{"requester_id": uploadStaysCM, "year": uploadYear, "source_field": "bunk_request_form"}
				maps.Copy(row, shared.row)
				saveRec(t, f.app, "bunk_requests", row)

				f.importCSV(t, strings.Replace(stored, "wants to bunk with Pilar Birdsong", form, 1))

				notes = f.answer(t, uploadStaysCM, "bunking_notes")
				if again := notes.GetString("processed") == ""; again != (shared.name != "by nobody") {
					t.Errorf("the notes are read again: %v, want %v", again, !again)
				}
				if notes.GetBool("content_changed") {
					t.Error("the notes were marked changed, so their own requests would be replaced")
				}
			})
		}
	}
}

// A report exported without a column says nothing about that question.
func TestBunkRequestsSync_AMissingColumnClearsNothing(t *testing.T) {
	t.Parallel()
	f := newUploadFixture(t)
	f.importCSV(t, newerCSV)
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})

	f.importCSV(t, "PersonID,Last Name,First Name,Share Bunk With\n"+
		"9001,Birdsong,Pilar,wants to bunk with Quiana Voss\n"+
		"9002,Voss,Quiana,wants to bunk with Pilar Birdsong\n")

	if f.answer(t, uploadStaysCM, "bunking_notes") == nil {
		t.Error("the stored notes were deleted because the file has no notes column")
	}
	f.wantRequests(t, "after a file with no notes column", uploadStaysCM, map[string]int{"bunking_notes": 1})
}

// A row that ends early says nothing about the questions after the cut either.
func TestBunkRequestsSync_ACutRowClearsNothing(t *testing.T) {
	t.Parallel()
	f := newUploadFixture(t)
	f.importCSV(t, newerCSV)
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})

	f.importCSV(t, csvHeader+"9001,Birdsong,Pilar,wants to bunk with Quiana Voss,\n"+
		"9002,Voss,Quiana,wants to bunk with Pilar Birdsong\n")

	if f.answer(t, uploadStaysCM, "bunking_notes") == nil {
		t.Error("the stored notes were deleted because their row was cut short")
	}
	f.wantRequests(t, "after a cut row", uploadStaysCM, map[string]int{"bunking_notes": 1})
}

// The socialize answer has a second source, a CampMinder field. When that was read and is blank the
// family cleared it, whether or not the file has the column.
func TestProcessRow_ABlankCampMinderSocializeFieldClearsTheAnswer(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		synced, want bool
	}{
		"blank in CampMinder":        {synced: true, want: true},
		"not synced for this camper": {synced: false, want: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newUploadFixture(t)
			person, err := f.app.FindFirstRecordByData("persons", "cm_id", uploadStaysCM)
			if err != nil {
				t.Fatal(err)
			}
			saveRec(t, f.app, "original_bunk_requests", map[string]any{
				"requester": person.Id, "year": uploadYear, "field": "socialize_with", "content": "older",
			})
			s := NewBunkRequestsSync(f.app, nil)
			s.validPersonIDs = map[int]string{uploadStaysCM: person.Id}
			s.csvPersonIDs = map[int]bool{}
			s.socializeWithByPerson = map[string]string{}
			if tc.synced {
				s.socializeWithByPerson[person.Id] = ""
			}
			if err := s.processRow([]string{"9002"}, map[string]int{"PersonID": 0}, uploadYear); err != nil {
				t.Fatal(err)
			}
			if cleared := f.answer(t, uploadStaysCM, "socialize_with") == nil; cleared != tc.want {
				t.Errorf("answer cleared: %v, want %v", cleared, tc.want)
			}
		})
	}
}

// The socialize answer comes from a CampMinder field when the file's cell is blank. A night that
// field cannot be read, blank means unknown, not withdrawn.
func TestBunkRequestsSync_AnUnreadSocializeAnswerIsNotAClearedOne(t *testing.T) {
	t.Parallel()
	f := newUploadFixture(t) // it has no custom-field tables, so that read fails
	person, err := f.app.FindFirstRecordByData("persons", "cm_id", uploadStaysCM)
	if err != nil {
		t.Fatal(err)
	}
	saveRec(t, f.app, "original_bunk_requests", map[string]any{
		"requester": person.Id, "year": uploadYear, "field": "socialize_with", "content": "older",
	})
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "socialize_with", []string{"socialize_with"})

	f.importCSV(t, "PersonID,Last Name,First Name,RetParent-Socializewithbest\n9002,Voss,Quiana,\n")

	if f.answer(t, uploadStaysCM, "socialize_with") == nil {
		t.Error("the socialize answer was deleted on a night its CampMinder field could not be read")
	}
	f.wantRequests(t, "after an unread night", uploadStaysCM, map[string]int{"socialize_with": 1})
}

// ── A file that leaves out most campers ────────────────────────────────────────────────────

// newFourAnswersFixture is a season where four enrolled campers have answers and requests.
func newFourAnswersFixture(t *testing.T) (f *uploadFixture, row func(cmIDs ...int) string) {
	t.Helper()
	f = newUploadFixture(t)
	for _, cmID := range []int{9004, 9005, 9006} {
		saveRec(t, f.app, "persons", map[string]any{"cm_id": cmID})
		enrollInSeason(t, f.app, cmID, uploadYear)
	}
	row = func(cmIDs ...int) string {
		csv := csvHeader
		for _, cmID := range cmIDs {
			csv += fmt.Sprintf("%d,Voss,Quiana,wants to bunk with Pilar Birdsong,\n", cmID)
		}
		return csv
	}
	all := []int{uploadStaysCM, 9004, 9005, 9006}
	f.importCSV(t, row(all...))
	for _, cmID := range all {
		seedZombieBR(t, f.app, cmID, uploadYear, "bunk_request_form", []string{"bunk_request_form"})
	}
	return f, row
}

// Owner, 2026-12-23: "refuse".
func TestBunkRequestsUpload_RefusesAFileThatLeavesOutMostCampers(t *testing.T) {
	t.Parallel()
	f, row := newFourAnswersFixture(t)
	before := storedUploadTime(t, f, uploadYear)

	resp := f.postUpload(t, uploadYear, row(uploadStaysCM, uploadNewCM, uploadZombieCM)) // one of the four
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("a file with one of four campers got %d, want 400: %s", resp.Code, resp.Body.String())
	}
	if !strings.Contains(resp.Body.String(), "1 of the 4 campers") {
		t.Errorf("the refusal does not say how much is missing: %s", resp.Body.String())
	}
	if after := storedUploadTime(t, f, uploadYear); !after.Equal(before) {
		t.Error("the refused file replaced the stored one")
	}

	if resp := f.postUpload(t, uploadYear, row(uploadStaysCM, 9004)); resp.Code != http.StatusOK {
		t.Errorf("a file with half the campers got %d, want 200: %s", resp.Code, resp.Body.String())
	}
}

// Campers who left are meant to be missing from the next report, so they do not count against it.
func TestBunkRequestsUpload_CampersWhoLeftDoNotCountAsMissing(t *testing.T) {
	t.Parallel()
	f, row := newFourAnswersFixture(t)
	for _, cmID := range []int{9004, 9005, 9006} {
		a, err := f.app.FindFirstRecordByData("attendees", "person_id", cmID)
		if err != nil {
			t.Fatal(err)
		}
		a.Set("status", "cancelled")
		a.Set("status_id", 4)
		if err := f.app.Save(a); err != nil {
			t.Fatal(err)
		}
	}
	if resp := f.postUpload(t, uploadYear, row(uploadStaysCM)); resp.Code != http.StatusOK {
		t.Errorf("a file with the one camper still enrolled got %d, want 200: %s", resp.Code, resp.Body.String())
	}
}

// A short file that is on disk already (cut short there, or uploaded before the check) must not
// delete anyone's requests either. The run still ends well: failing would fail it every night.
func TestBunkRequestsSync_AShortFileOnDiskDeletesNobody(t *testing.T) {
	t.Parallel()
	f, row := newFourAnswersFixture(t)
	s := f.importCSV(t, row(uploadStaysCM))
	if !s.SyncSuccessful || s.Stats.Errors != 0 {
		t.Errorf("successful=%v errors=%d, want a clean run", s.SyncSuccessful, s.Stats.Errors)
	}
	f.want(t, "after a file with one of four campers", uploadYear, 4, 4)
}

// ── The attendee hold, read before the enrolled list ───────────────────────────────────────

// The enrolled list is read at the start and the sweeps run at the end. A clean attendee sync that
// finishes in between says nothing about the list, which was read while the table was short.
func TestBunkRequestsSync_ASyncThatFinishesMidRunDoesNotReleaseTheCleanup(t *testing.T) {
	t.Parallel()
	f := newRequestGateFixture(t)
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: "2026-12-02 03:00:00.000Z", Deleted: 2})
	f.app.OnRecordAfterCreateSuccess("original_bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: "2026-12-02 04:00:00.000Z"})
		return e.Next()
	})
	csv := "PersonID,Last Name,First Name,Share Bunk With\n9002,Voss,Quiana,wants to bunk with Pilar Birdsong\n"
	if err := os.WriteFile(f.csvPath, []byte(csv), 0o600); err != nil {
		t.Fatal(err)
	}
	f.night(t)
	f.wantRows(t, "after a run that began on a short list", 2, 2, 2)
}
