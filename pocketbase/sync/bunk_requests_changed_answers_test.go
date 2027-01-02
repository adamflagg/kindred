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

// What a family told us, typed in by hand, outlives every upload (owner, 2027-01-01). The form named the same
// friend, so the processor put the form's request in front of it. When the family empties the form, only the
// form's goes: the one typed in has a row of its own, and is shown again.
func TestBunkRequestsSync_AnUploadNeverTakesARequestTypedInByHand(t *testing.T) {
	t.Parallel()
	for name, form := range map[string]string{"other words": "Harriet Ramaswamy", "emptied": ""} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newUploadFixture(t)
			f.importCSV(t, newerCSV)
			seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "manual", []string{"manual"})
			saveRec(t, f.app, "bunk_requests", map[string]any{
				"requester_id": uploadStaysCM, "year": uploadYear, "source_field": "bunk_request_form",
				"source_fields": []string{"bunk_request_form", "manual"}, "staff_touched": true,
				"metadata": map[string]any{"merged_sources": []map[string]any{
					{"source_field": "bunk_request_form"}, {"source_field": "manual"},
				}},
			})

			words := f.answer(t, uploadStaysCM, "bunk_request_form").GetString("content")
			f.importCSV(t, strings.Replace(newerCSV, words, form, 1))

			left := map[string]int{"manual": 1, "bunk_request_form": 1} // the processor replaces it when it reads the words
			if form == "" {
				left["bunk_request_form"] = 0
			}
			f.wantRequests(t, "after the form came with "+name, uploadStaysCM, left)
		})
	}
}

// Once the camper's summer is over its requests are the record of it, and an answer often goes blank
// then only because the family signed up for something else. So a blank cell takes the answer along, as the
// words always follow the file (owner, 2026-12-27), but no request after the camper's session has ended
// (owner, 2026-12-24). An answer is not for one session, so with several it is the last one to end that
// counts; a weekend program has no bunk requests and does not count.
func TestBunkRequestsSync_AClearedAnswerKeepsItsRequestsOnceTheSessionHasEnded(t *testing.T) {
	t.Parallel()
	type session struct {
		kind, lastDay string
		statusID      int
	}
	const enrolled, canceled = 2, 4
	morning := time.Date(2026, 7, 20, 9, 0, 0, 0, campLocation())
	for name, tc := range map[string]struct {
		sessions []session
		now      time.Time
		stays    bool
	}{
		"before it ends": {[]session{{"main", "2026-08-01", enrolled}}, morning, false},
		// Already the next day in UTC.
		"the evening of its last day": {[]session{{"main", "2026-07-20", enrolled}}, morning.Add(12 * time.Hour), false},
		"the morning after":           {[]session{{"main", "2026-07-19", enrolled}}, morning, true},
		"an all-gender session":       {[]session{{"ag", "2026-07-19", enrolled}}, morning, true},
		"a short session":             {[]session{{"embedded", "2026-07-19", enrolled}}, morning, true},
		"one over, one to come": {
			[]session{{"main", "2026-07-10", enrolled}, {"main", "2026-08-01", enrolled}}, morning, false,
		},
		"both over": {
			[]session{{"main", "2026-07-10", enrolled}, {"embedded", "2026-07-19", enrolled}}, morning, true,
		},
		"over, with a weekend to come": {
			[]session{{"main", "2026-07-19", enrolled}, {"family", "2026-09-06", enrolled}}, morning, true,
		},
		"over, with a later one canceled": {
			[]session{{"main", "2026-07-19", enrolled}, {"main", "2026-08-01", canceled}}, morning, true,
		},
		"only a weekend, over": {[]session{{"family", "2026-07-10", enrolled}}, morning, false},
		// Staff marked these cancelled (camp_sessions.cancelled_at).
		"over, with a later session that camp cancelled": {
			[]session{{"main", "2026-07-19", enrolled}, {"main marked", "2026-08-01", enrolled}}, morning, true,
		},
		"only a session that camp cancelled, still to come": {
			[]session{{"main marked", "2026-08-01", enrolled}}, morning, false,
		},
		"only a session that camp cancelled, over": {
			[]session{{"main marked", "2026-07-19", enrolled}}, morning, true,
		},
		"one to come, with an earlier one that camp cancelled": {
			[]session{{"main", "2026-08-01", enrolled}, {"main marked", "2026-07-10", enrolled}}, morning, false,
		},
		"over, but one has no end date": {
			[]session{{"main", "2026-07-10", enrolled}, {"main", "", enrolled}}, morning, false,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newUploadFixture(t)
			f.now = tc.now
			f.importCSV(t, newerCSV)
			for _, s := range tc.sessions {
				kind, marked := strings.CutSuffix(s.kind, " marked")
				row := map[string]any{"session_type": kind, "end_date": s.lastDay}
				if marked {
					row[CancelledAtField] = markedAt
				}
				saved := saveRec(t, f.app, "camp_sessions", row)
				saveRec(t, f.app, "attendees", map[string]any{
					"person_id": uploadStaysCM, "year": uploadYear, "status_id": s.statusID, "session": saved.Id,
				})
			}
			seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})
			// Its answer went blank before this rule, so there is none behind it.
			seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "internal_notes", []string{"internal_notes"})

			cleared := "PersonID,Last Name,First Name,Share Bunk With,BunkingNotes Notes,Internal Bunk Notes\n" +
				"9001,Birdsong,Pilar,wants to bunk with Quiana Voss,,\n" +
				"9002,Voss,Quiana,wants to bunk with Pilar Birdsong,,\n"
			f.importCSV(t, cleared)
			s := f.night(t, uploadYear)

			want := 0
			if tc.stays {
				want = 1
			}
			f.wantRequests(t, "after two nights", uploadStaysCM,
				map[string]int{"bunking_notes": want, "internal_notes": want})
			if a := f.answer(t, uploadStaysCM, "bunking_notes"); a != nil {
				t.Errorf("the cleared answer is still stored: %q", a.GetString("content"))
			}
			if s.Stats.Deleted != 0 {
				t.Errorf("the second night deleted %d, want 0", s.Stats.Deleted)
			}
		})
	}
}

// A finished summer's requests are left alone in the other two cases as well (owner, 2026-12-26): an answer
// that reads differently in a later file, whose new words are stored but not read (owner, 2026-12-27),
// and a camper that file leaves out. During the season both still replace or remove what was stored.
func TestBunkRequestsSync_ALaterFileLeavesAFinishedSummersRequestsAlone(t *testing.T) {
	t.Parallel()
	const enrolled, canceled = 2, 4
	morning := time.Date(2026, 7, 20, 9, 0, 0, 0, campLocation())
	const over, toCome = "2026-07-19", "2026-08-01"
	for name, tc := range map[string]struct {
		sessions map[string]int // last day -> status
		now      time.Time
		stays    bool
	}{
		"before it ends": {map[string]int{toCome: enrolled}, morning, false},
		// Already the next day in UTC.
		"the evening of its last day":     {map[string]int{"2026-07-20": enrolled}, morning.Add(12 * time.Hour), false},
		"the morning after":               {map[string]int{over: enrolled}, morning, true},
		"one over, one to come":           {map[string]int{over: enrolled, toCome: enrolled}, morning, false},
		"over, with a later one canceled": {map[string]int{over: enrolled, toCome: canceled}, morning, true},
		"canceled, and it is over":        {map[string]int{over: canceled}, morning, false},
	} {
		// The camper with a changed answer, one the file leaves out, and one it leaves out with no answer stored.
		setup := func(t *testing.T) *uploadFixture {
			t.Helper()
			f := newUploadFixture(t)
			f.now = tc.now
			f.importCSV(t, newerCSV)
			for lastDay, status := range tc.sessions {
				session := saveRec(t, f.app, "camp_sessions", map[string]any{"session_type": "main", "end_date": lastDay})
				for _, cmID := range []int{uploadStaysCM, uploadNewCM, uploadZombieCM} {
					saveRec(t, f.app, "attendees", map[string]any{
						"person_id": cmID, "year": uploadYear, "status_id": status, "session": session.Id,
					})
				}
			}
			seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})
			f.seedRequests(t)
			return f
		}
		t.Run("a changed answer, "+name, func(t *testing.T) {
			t.Parallel()
			f := setup(t)
			before := f.answer(t, uploadStaysCM, "bunking_notes")
			before.Set("processed", "2026-07-01 10:00:00.000Z")
			if err := f.app.Save(before); err != nil {
				t.Fatal(err)
			}

			f.importCSV(t, strings.Replace(newerCSV, "bottom bunk", "top bunk", 1))

			after := f.answer(t, uploadStaysCM, "bunking_notes")
			if got := after.GetString("content"); got != "sleeps better on a top bunk" {
				t.Errorf("stored answer = %q, want the new words", got)
			}
			// Either of these has the processor replace the requests made from it.
			if after.GetBool("content_changed") == tc.stays || (after.GetString("processed") == "") == tc.stays {
				t.Errorf("content_changed = %v, processed = %q; want it read again: %v",
					after.GetBool("content_changed"), after.GetString("processed"), !tc.stays)
			}
			f.wantRequests(t, "after the import", uploadStaysCM, map[string]int{"bunking_notes": 1})
		})
		t.Run("a camper the file leaves out, "+name, func(t *testing.T) {
			t.Parallel()
			f := setup(t)

			f.importCSV(t, strings.Replace(newerCSV, "9001,Birdsong,Pilar,wants to bunk with Quiana Voss,\n", "", 1))
			s := f.night(t, uploadYear)

			want := 0
			if tc.stays {
				want = 1
			}
			if stays := f.answer(t, uploadNewCM, "bunk_request_form") != nil; stays != tc.stays {
				t.Errorf("the answer stays: %v, want %v", stays, tc.stays)
			}
			f.wantRequests(t, "after two nights", uploadNewCM, map[string]int{"bunk_request_form": want})
			f.wantRequests(t, "with no answer stored", uploadZombieCM, map[string]int{"bunk_request_form": want})
			if s.Stats.Deleted != 0 {
				t.Errorf("the second night deleted %d, want 0", s.Stats.Deleted)
			}
		})
	}
}

// The stored words follow the file in all five columns, whenever it is uploaded (owner, 2026-12-27): the
// weekend pages show them. Only a camper whose summer is not over has new words read into requests. For
// one whose summer is, signing up for another summer session has the words that came in since read then.
func TestBunkRequestsSync_TheWordsFollowTheFileInEveryColumn(t *testing.T) {
	t.Parallel()
	const read = "2026-07-01 10:00:00.000Z"
	file := func(column, words string) string {
		return "PersonID,Last Name,First Name," + column + "\n9002,Voss,Quiana," + words + "\n"
	}
	enroll := func(t *testing.T, f *uploadFixture, lastDay string) {
		t.Helper()
		session := saveRec(t, f.app, "camp_sessions", map[string]any{"session_type": "main", "end_date": lastDay})
		saveRec(t, f.app, "attendees", map[string]any{
			"person_id": uploadStaysCM, "year": uploadYear, "status_id": 2, "session": session.Id,
		})
	}
	for column, field := range csvFieldMap {
		for when, lastDay := range map[string]string{"summer over": "2026-07-19", "summer to come": "2026-08-01"} {
			over := when == "summer over"
			setup := func(t *testing.T) *uploadFixture {
				t.Helper()
				f := newUploadFixture(t)
				f.now = time.Date(2026, 7, 20, 9, 0, 0, 0, campLocation())
				enroll(t, f, lastDay)
				seedZombieBR(t, f.app, uploadStaysCM, uploadYear, field, []string{field})
				return f
			}
			// wantStored checks the words, and whether the processor will read them and replace the requests.
			wantStored := func(t *testing.T, f *uploadFixture, words string, toRead bool) {
				t.Helper()
				a := f.answer(t, uploadStaysCM, field)
				if a == nil {
					t.Fatalf("no answer stored, want %q", words)
				}
				if got := a.GetString("content"); got != words {
					t.Errorf("stored answer = %q, want %q", got, words)
				}
				if unread := a.GetString("processed") == ""; unread != toRead || a.GetBool("content_changed") != toRead {
					t.Errorf("processed = %q, content_changed = %v; want it read: %v",
						a.GetString("processed"), a.GetBool("content_changed"), toRead)
				}
				f.wantRequests(t, "after the import", uploadStaysCM, map[string]int{field: 1})
			}
			// signsUpAgain is the next import after the camper joined a later summer session.
			signsUpAgain := func(t *testing.T, f *uploadFixture, words string) {
				t.Helper()
				enroll(t, f, "2026-08-15")
				f.night(t, uploadYear)
				wantStored(t, f, words, true)
			}
			store := func(t *testing.T, f *uploadFixture, words string) {
				t.Helper()
				person, err := f.app.FindFirstRecordByData("persons", "cm_id", uploadStaysCM)
				if err != nil {
					t.Fatal(err)
				}
				saveRec(t, f.app, "original_bunk_requests", map[string]any{
					"requester": person.Id, "year": uploadYear, "field": field, "content": words,
					"content_hash": calculateContentHash(words), "processed": read,
				})
			}
			t.Run(field+", changed, "+when, func(t *testing.T) {
				t.Parallel()
				f := setup(t)
				store(t, f, "with Pilar Birdsong")

				s := f.importCSV(t, file(column, "with Tariq Castellanos"))

				wantStored(t, f, "with Tariq Castellanos", !over)
				if s.Stats.Updated != 1 {
					t.Errorf("Updated = %d, want 1", s.Stats.Updated)
				}
				if over {
					if s = f.night(t, uploadYear); s.Stats.Updated != 0 {
						t.Errorf("the second night updated %d, want 0", s.Stats.Updated)
					}
					signsUpAgain(t, f, "with Tariq Castellanos")
				}
			})
			t.Run(field+", first, "+when, func(t *testing.T) {
				t.Parallel()
				f := setup(t)

				s := f.importCSV(t, file(column, "with Tariq Castellanos"))

				wantStored(t, f, "with Tariq Castellanos", !over)
				if s.Stats.Created != 1 {
					t.Errorf("Created = %d, want 1", s.Stats.Created)
				}
				if over {
					signsUpAgain(t, f, "with Tariq Castellanos")
				}
			})
			t.Run(field+", unchanged, "+when, func(t *testing.T) {
				t.Parallel()
				f := setup(t)
				store(t, f, "with Pilar Birdsong")

				f.importCSV(t, file(column, "with Pilar Birdsong"))

				wantStored(t, f, "with Pilar Birdsong", false)
			})
			t.Run(field+", blank, "+when, func(t *testing.T) {
				t.Parallel()
				f := setup(t)
				store(t, f, "with Pilar Birdsong")

				f.importCSV(t, file(column, ""))

				answers, requests := 0, 0
				if over {
					requests = 1
				}
				if field == "socialize_with" {
					// This fixture can't read its CampMinder field, so a blank cell is not a cleared answer.
					answers, requests = 1, 1
				}
				f.want(t, "after the import", uploadYear, answers, requests)
			})
		}
	}
}

// An answer can still be waiting to be read when the summer ends: its run failed, or the camper's enrollment
// changed (reconcile_request_lifecycle). It is read only if its words came in during the summer. Words from
// after it never are, or the next run would turn them into requests for a summer that has ended.
func TestBunkRequestsSync_WordsFromAfterTheSummerAreNotReadThoughTheAnswerWaits(t *testing.T) {
	t.Parallel()
	const inSummer, after = "with Pilar Birdsong", "with Tariq Castellanos"
	for name, tc := range map[string]struct {
		stored, file string
		changed      bool
		waits        bool // still to be read after the import
	}{
		"the words change":                      {stored: inSummer, file: after},
		"the words change a second time":        {stored: inSummer, file: after, changed: true},
		"the words changed on an earlier night": {stored: after, file: after},
		"the words are still the summer's":      {stored: inSummer, file: inSummer, waits: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newFinishedSummer(t)
			f.storeNotes(t, map[string]any{
				"content": tc.stored, "content_hash": calculateContentHash(inSummer), "content_changed": tc.changed,
			})

			f.importCSV(t, notesFile(tc.file))

			f.wantNotes(t, tc.file, tc.waits)
			if tc.waits {
				return
			}
			if s := f.night(t, uploadYear); s.Stats.Updated != 0 {
				t.Errorf("the second night updated %d, want 0", s.Stats.Updated)
			}
			f.enrollUntil(t, "2026-08-15")
			f.night(t, uploadYear)
			f.wantNotes(t, tc.file, true)
			if !f.answer(t, uploadStaysCM, "bunking_notes").GetBool("content_changed") {
				t.Error("after another summer sign-up the answer is not marked changed, so its old requests would stay")
			}
		})
	}
}

// The camper signs up for another summer session, and the file is back to the words last read. They need no
// second reading, but the ones stored in between must not stay.
func TestBunkRequestsSync_WordsThatChangeBackAreStoredWithoutBeingRead(t *testing.T) {
	t.Parallel()
	f := newFinishedSummer(t)
	const read = "with Pilar Birdsong"
	f.storeNotes(t, map[string]any{
		"content": read, "content_hash": calculateContentHash(read), "processed": "2026-07-01 10:00:00.000Z",
	})
	f.importCSV(t, notesFile("with Tariq Castellanos"))
	f.enrollUntil(t, "2026-08-15")

	f.importCSV(t, notesFile(read))

	f.wantNotes(t, read, false)
}

// newFinishedSummer is a fixture where the staying camper's only summer session ended yesterday, with one
// request made from the notes.
func newFinishedSummer(t *testing.T) *uploadFixture {
	t.Helper()
	f := newUploadFixture(t)
	f.now = time.Date(2026, 7, 20, 9, 0, 0, 0, campLocation())
	f.enrollUntil(t, "2026-07-19")
	seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})
	return f
}

// enrollUntil enrolls the staying camper in one more summer session.
func (f *uploadFixture) enrollUntil(t *testing.T, lastDay string) {
	t.Helper()
	session := saveRec(t, f.app, "camp_sessions", map[string]any{"session_type": "main", "end_date": lastDay})
	saveRec(t, f.app, "attendees", map[string]any{
		"person_id": uploadStaysCM, "year": uploadYear, "status_id": 2, "session": session.Id,
	})
}

// notesFile is an upload with only the staying camper's notes.
func notesFile(words string) string {
	return "PersonID,Last Name,First Name,BunkingNotes Notes\n9002,Voss,Quiana," + words + "\n"
}

// storeNotes stores the staying camper's notes as an earlier import left them.
func (f *uploadFixture) storeNotes(t *testing.T, values map[string]any) {
	t.Helper()
	person, err := f.app.FindFirstRecordByData("persons", "cm_id", uploadStaysCM)
	if err != nil {
		t.Fatal(err)
	}
	row := map[string]any{"requester": person.Id, "year": uploadYear, "field": "bunking_notes"}
	maps.Copy(row, values)
	saveRec(t, f.app, "original_bunk_requests", row)
}

// wantNotes checks the staying camper's notes, whether they wait to be read, and that their request stands.
func (f *uploadFixture) wantNotes(t *testing.T, words string, waits bool) {
	t.Helper()
	a := f.answer(t, uploadStaysCM, "bunking_notes")
	if a == nil {
		t.Fatalf("no notes stored, want %q", words)
	}
	if got := a.GetString("content"); got != words {
		t.Errorf("stored notes = %q, want %q", got, words)
	}
	if got := a.GetString("processed") == ""; got != waits {
		t.Errorf("the notes wait to be read: %v, want %v", got, waits)
	}
	if !waits && a.GetBool("content_changed") {
		t.Error("the notes are marked changed, so the next reading would replace their request")
	}
	f.wantRequests(t, "after the import", uploadStaysCM, map[string]int{"bunking_notes": 1})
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

// A camper whom two answers only name has one request, from the first (processing/only_named.py). When that answer
// changes or goes, the other one is read again if it has the name, so that the name still waits for staff.
func TestBunkRequestsSync_ACamperASecondAnswerNamesIsNotLost(t *testing.T) {
	t.Parallel()
	const form = "Pilar Birdsong is in her class"
	named := func(more map[string]any) map[string]any {
		metadata := map[string]any{"only_named": true, "target_name": "Pilar Birdsong"}
		maps.Copy(metadata, more)
		return map[string]any{"status": "pending", "metadata": metadata}
	}
	declined := func(more map[string]any) map[string]any {
		row := named(more)
		row["status"], row["staff_touched"] = "declined", true
		return row
	}
	sessionLeft := map[string]any{"before_session_move": map[string]any{"status": "resolved"}}
	realRequest := map[string]any{"metadata": map[string]any{"target_name": "Pilar Birdsong"}}
	sweptDeclined := named(nil)
	sweptDeclined["status"] = "declined"
	for name, tc := range map[string]struct {
		notes string
		row   map[string]any
		// Whether the notes are read again when the form is changed, and when it is cleared
		changed, cleared bool
	}{
		"the notes have the name": {"was at school with Pilar Birdsong", named(nil), true, true},
		"by a nickname":           {"sat beside Pili Birdsong's sister", named(nil), true, true},
		"with an accent":          {"knows Pilar Bírdsong", named(nil), true, true},
		"they have another name":  {"knows Quiana Voss and the Birdsongers", named(nil), false, false},
		"a request the AI read":   {"knows Pilar Birdsong", realRequest, false, false},
		// The processor keeps a decline while an answer still only names the camper (delete_from_answer), so it has
		// to see the notes. A cleared answer takes its requests with it, and then staff would be asked again.
		"staff declined it":                  {"knows Pilar Birdsong", declined(nil), true, false},
		"declined for another session":       {"knows Pilar Birdsong", sweptDeclined, true, true},
		"declined as she left, not by staff": {"knows Pilar Birdsong", declined(sessionLeft), true, true},
	} {
		for change, after := range map[string]string{"changed": "anybody is fine", "cleared": ""} {
			want := tc.changed
			if change == "cleared" {
				want = tc.cleared
			}
			t.Run(name+", "+change, func(t *testing.T) {
				t.Parallel()
				stored := csvHeader + "9002,Voss,Quiana," + form + "," + tc.notes + "\n"
				f := newUploadFixture(t)
				f.importCSV(t, stored)
				notes := f.answer(t, uploadStaysCM, "bunking_notes")
				notes.Set("processed", "2026-10-01 10:00:00.000Z")
				if err := f.app.Save(notes); err != nil {
					t.Fatal(err)
				}
				row := map[string]any{"requester_id": uploadStaysCM, "year": uploadYear,
					"source_field": "bunk_request_form", "source_fields": []string{"bunk_request_form"}}
				maps.Copy(row, tc.row)
				saveRec(t, f.app, "bunk_requests", row)

				f.importCSV(t, strings.Replace(stored, form, after, 1))

				notes = f.answer(t, uploadStaysCM, "bunking_notes")
				if again := notes.GetString("processed") == ""; again != want {
					t.Errorf("the notes are read again: %v, want %v", again, want)
				}
				if notes.GetBool("content_changed") {
					t.Error("the notes were marked changed, so their own requests would be replaced")
				}
			})
		}
	}
}

// An answer cleared while the processor was reading it leaves its request behind. When the family
// answers again before the next import has cleaned that up, the new answer replaces it like a changed
// one. After the summer it stays, whatever a later file says (owner, 2026-12-24).
func TestBunkRequestsSync_ANewAnswerReplacesRequestsLeftFromAClearedOne(t *testing.T) {
	t.Parallel()
	for name, lastDay := range map[string]string{"before the session ends": "2026-08-01", "after": "2026-07-19"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newUploadFixture(t)
			f.now = time.Date(2026, 7, 20, 9, 0, 0, 0, campLocation())
			session := saveRec(t, f.app, "camp_sessions", map[string]any{"session_type": "main", "end_date": lastDay})
			saveRec(t, f.app, "attendees", map[string]any{
				"person_id": uploadStaysCM, "year": uploadYear, "status_id": 2, "session": session.Id,
			})
			seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})

			f.importCSV(t, newerCSV)

			want := lastDay == "2026-08-01"
			if got := f.answer(t, uploadStaysCM, "bunking_notes").GetBool("content_changed"); got != want {
				t.Errorf("content_changed = %v, want %v", got, want)
			}
			if f.answer(t, uploadStaysCM, "bunk_request_form").GetBool("content_changed") {
				t.Error("a new answer with no request behind it was marked changed")
			}
		})
	}
}

// A report exported without a column says nothing about that question, and a row that ends early nothing
// about the questions after the cut. Neither is a cleared answer, during the summer or after it.
func TestBunkRequestsSync_AMissingCellClearsNothing(t *testing.T) {
	t.Parallel()
	for name, file := range map[string]string{
		"no such column": "PersonID,Last Name,First Name,Share Bunk With\n" +
			"9001,Birdsong,Pilar,wants to bunk with Quiana Voss\n" +
			"9002,Voss,Quiana,wants to bunk with Pilar Birdsong\n",
		"a cut row": csvHeader + "9001,Birdsong,Pilar,wants to bunk with Quiana Voss,\n" +
			"9002,Voss,Quiana,wants to bunk with Pilar Birdsong\n",
	} {
		for when, lastDay := range map[string]string{"summer over": "2026-07-19", "summer to come": "2026-08-01"} {
			t.Run(name+", "+when, func(t *testing.T) {
				t.Parallel()
				f := newUploadFixture(t)
				f.now = time.Date(2026, 7, 20, 9, 0, 0, 0, campLocation())
				f.importCSV(t, newerCSV)
				session := saveRec(t, f.app, "camp_sessions", map[string]any{"session_type": "main", "end_date": lastDay})
				saveRec(t, f.app, "attendees", map[string]any{
					"person_id": uploadStaysCM, "year": uploadYear, "status_id": 2, "session": session.Id,
				})
				seedZombieBR(t, f.app, uploadStaysCM, uploadYear, "bunking_notes", []string{"bunking_notes"})

				f.importCSV(t, file)

				if f.answer(t, uploadStaysCM, "bunking_notes") == nil {
					t.Error("the stored notes were deleted, though the file says nothing about them")
				}
				f.wantRequests(t, "after the import", uploadStaysCM, map[string]int{"bunking_notes": 1})
			})
		}
	}
}

// The socialize answer has a second source, a CampMinder field. When that was read and is blank the
// family cleared it, whether or not the file has the column.
func TestProcessRow_ABlankCampMinderSocializeFieldClearsTheAnswer(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		synced, summerOver, want bool
	}{
		"blank in CampMinder":                         {synced: true, want: true},
		"blank in CampMinder, summer over":            {synced: true, summerOver: true, want: true},
		"not synced for this camper":                  {synced: false, want: false},
		"not synced for this camper, and summer over": {synced: false, summerOver: true, want: false},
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
			s.summerOver = map[int]bool{uploadStaysCM: tc.summerOver}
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
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // 2026 is one of the two seasons an upload may name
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
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // 2026 is one of the two seasons an upload may name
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
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(2), Deleted: 2})
	f.app.OnRecordAfterCreateSuccess("original_bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: gateYear, Started: nightsAgo(1)})
		return e.Next()
	})
	csv := "PersonID,Last Name,First Name,Share Bunk With\n9002,Voss,Quiana,wants to bunk with Pilar Birdsong\n"
	if err := os.WriteFile(f.csvPath, []byte(csv), 0o600); err != nil {
		t.Fatal(err)
	}
	f.night(t)
	f.wantRows(t, "after a run that began on a short list", 2, 2, 2)
}
