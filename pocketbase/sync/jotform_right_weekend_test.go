package sync

import (
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/jotform"
	"github.com/pocketbase/pocketbase/core"
)

const jfRightSession = jfSession + 1

// seedRightWeekend adds the weekend the form belongs on. Olivia Chen is a guest of both weekends, Emma
// Johnson only of the first one (seedWeekend), Liam Garcia and Ava Kim only of this one.
func seedRightWeekend(t *testing.T, app core.App) {
	t.Helper()
	session := saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": jfRightSession, "name": "Men's Weekend", "session_type": "adult", "year": jfYear,
	})
	ava := saveRecord(t, app, "persons", map[string]any{
		"cm_id": 1000007, "year": jfYear, "first_name": "Ava", "last_name": "Kim",
	})
	for cmID, pid := range map[int]string{1000004: "", 1000006: "", 1000007: ava} {
		if pid == "" {
			person, err := app.FindFirstRecordByFilter("persons", "cm_id = {:id}", map[string]any{"id": cmID})
			if err != nil {
				t.Fatal(err)
			}
			pid = person.Id
		}
		saveRecord(t, app, "attendees", map[string]any{
			"person": pid, "person_id": cmID, "session": session, "status_id": 2, "year": jfYear,
		})
	}
}

// putFormOnRightWeekend saves the form on the weekend it belongs on, as the admin card does.
func putFormOnRightWeekend(t *testing.T, app core.App) (formRecordID string) {
	t.Helper()
	return saveRecord(t, app, "jotform_forms", map[string]any{
		"year": jfYear, "session_cm_id": jfRightSession, "form_id": jfFormID, "enabled": true,
	})
}

func setFiling(t *testing.T, app core.App, submissionID string, values map[string]any) {
	t.Helper()
	rec := subRecord(t, app, submissionID)
	for field, value := range values {
		rec.Set(field, value)
	}
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}
}

func pullStatus(t *testing.T, app core.App, formRecordID string) string {
	t.Helper()
	form, err := app.FindRecordById("jotform_forms", formRecordID)
	if err != nil {
		t.Fatal(err)
	}
	return form.GetString("last_pull_status")
}

// A form pulled under the wrong weekend, then switched off there and put on the right one.
func TestJotformFilingsMoveToTheWeekendTheFormIsOnNow(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	wrong := seedWeekend(t, app)
	seedRightWeekend(t, app)
	subs := []jotform.Submission{
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "Ava Kim"),
		submission("6600000000000000002", "2026-08-04 09:00:00", "Ava", "Kim", "Olivia Chen"),
		submission("6600000000000000003", "2026-08-05 09:00:00", "Emma", "Johnson", ""),
	}
	pullOne(t, app, subs...)
	firstID := subRecord(t, app, "6600000000000000001").Id
	updateJotformForm(t, app, wrong, map[string]any{"enabled": false})
	right := putFormOnRightWeekend(t, app)

	s, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{jfFormID: subs}})
	if err != nil {
		t.Fatalf("the pull of the right weekend failed: %v", err)
	}
	if s.Stats.Created != 0 || s.Stats.Deleted != 0 || s.Stats.Updated != 3 {
		t.Errorf("the three filings move, none is made anew or deleted: %+v", s.Stats)
	}
	if got := subRecord(t, app, "6600000000000000001").Id; got != firstID {
		t.Errorf("the filing's row was replaced: %s, was %s", got, firstID)
	}
	for id, want := range map[string]struct {
		status string
		person int
	}{
		"6600000000000000001": {matchStatusAuto, 1000004},
		"6600000000000000002": {matchStatusAuto, 1000007},
		"6600000000000000003": {matchStatusUnmatched, 0}, // a guest of the first weekend only
	} {
		got := subRecord(t, app, id)
		if got.GetString("form") != right || got.GetInt("session_cm_id") != jfRightSession ||
			got.GetString("match_status") != want.status || got.GetInt("person_cm_id") != want.person {
			t.Errorf("filing %s: want %+v on the right weekend, got %v", id, want, got.PublicExport())
		}
	}
	if got := pullStatus(t, app, right); !strings.HasPrefix(got, "ok · 3 submissions · 2 matched · 1 unmatched") ||
		!strings.Contains(got, "3 moved here from another weekend") {
		t.Errorf("last_pull_status = %q", got)
	}
}

// What staff did to a filing before it moved: what is about the filing stays, what names a guest or a
// write-in of the weekend it leaves goes back to matching, and the pull's line says how many.
func TestJotformMovedFilingsKeepWhatStaffSaidAboutThem(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	wrong := seedWeekend(t, app)
	seedRightWeekend(t, app)
	const (
		linkedGuestOfBoth  = "6600000000000000001"
		linkedGuestOfWrong = "6600000000000000002"
		ignored            = "6600000000000000003"
		writtenIn          = "6600000000000000004"
	)
	subs := []jotform.Submission{
		submission(linkedGuestOfBoth, "2026-08-03 09:00:00", "Livvy", "C", ""),
		submission(linkedGuestOfWrong, "2026-08-04 09:00:00", "Em", "J", ""),
		submission(ignored, "2026-08-05 09:00:00", "Ava", "Kim", ""),
		submission(writtenIn, "2026-08-06 09:00:00", "Liam", "Garcia", ""),
	}
	pullOne(t, app, subs...)
	link := map[string]any{"linked_by": "staff@example.com", "linked_at": "2026-08-07 10:00:00.000Z"}
	setFiling(t, app, linkedGuestOfBoth, link)
	setFiling(t, app, linkedGuestOfBoth, map[string]any{"match_status": matchStatusStaff, "person_cm_id": 1000004})
	setFiling(t, app, linkedGuestOfWrong, link)
	setFiling(t, app, linkedGuestOfWrong, map[string]any{"match_status": matchStatusStaff, "person_cm_id": 1000005})
	setFiling(t, app, ignored, link)
	setFiling(t, app, ignored, map[string]any{"match_status": matchStatusIgnored, "person_cm_id": 0})
	setFiling(t, app, writtenIn, link)
	setFiling(t, app, writtenIn, map[string]any{
		"match_status": matchStatusWriteIn, "person_cm_id": 0, "registration_status": "", "write_in_key": "k-liam",
	})
	writeIn := saveRecord(t, app, "lodging_write_ins", map[string]any{
		"session_cm_id": jfSession, "year": jfYear, "occupant_name": "Liam Garcia", "write_in_key": "k-liam",
	})
	updateJotformForm(t, app, wrong, map[string]any{"enabled": false})
	right := putFormOnRightWeekend(t, app)
	pullOne(t, app, subs...)

	for id, want := range map[string]struct {
		status   string
		person   int
		linkedBy string
	}{
		linkedGuestOfBoth:  {matchStatusStaff, 1000004, "staff@example.com"},
		linkedGuestOfWrong: {matchStatusUnmatched, 0, ""},
		ignored:            {matchStatusIgnored, 0, "staff@example.com"}, // though Ava Kim is a guest here
		writtenIn:          {matchStatusAuto, 1000006, ""},
	} {
		got := subRecord(t, app, id)
		if got.GetString("form") != right || got.GetInt("session_cm_id") != jfRightSession ||
			got.GetString("match_status") != want.status || got.GetInt("person_cm_id") != want.person ||
			got.GetString("linked_by") != want.linkedBy || got.GetString("write_in_key") != "" {
			t.Errorf("filing %s: want %+v on the right weekend, got %v", id, want, got.PublicExport())
		}
	}
	card, err := app.FindRecordById("lodging_write_ins", writeIn)
	if err != nil {
		t.Fatalf("the write-in left the first weekend's board: %v", err)
	}
	if card.GetInt("session_cm_id") != jfSession || card.GetString("occupant_name") != "Liam Garcia" {
		t.Errorf("the write-in changed: %v", card.PublicExport())
	}
	const note = "4 moved here from another weekend (2 links to its guests or write-ins undone, 1 still ignored)"
	if got := pullStatus(t, app, right); !strings.Contains(got, note) {
		t.Errorf("last_pull_status = %q, want it to say %q", got, note)
	}

	// The next pull has nothing to move and says nothing about it.
	pullOne(t, app, subs...)
	if got := pullStatus(t, app, right); strings.Contains(got, "moved here") {
		t.Errorf("last_pull_status still tells of the move: %q", got)
	}
}

// Two weekends had each other's form. The pull of the first one marks the filings it loses DELETED;
// the pull of the second brings them back, under itself.
func TestJotformFormsSwappedBetweenTwoWeekendsSwapTheirFilings(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	first := seedWeekend(t, app)
	seedRightWeekend(t, app)
	const otherFormID = "261700000000002"
	second := saveRecord(t, app, "jotform_forms", map[string]any{
		"year": jfYear, "session_cm_id": jfRightSession, "form_id": otherFormID, "enabled": true,
	})
	const ofFirstForm, ofOtherForm = "6600000000000000001", "6600000000000000002"
	fake := &fakeJotform{subs: map[string][]jotform.Submission{
		jfFormID:    {submission(ofFirstForm, "2026-08-03 09:00:00", "Ava", "Kim", "")},
		otherFormID: {submission(ofOtherForm, "2026-08-04 09:00:00", "Emma", "Johnson", "")},
	}}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	// What save_form writes when a weekend is pointed at a different form.
	updateJotformForm(t, app, first, map[string]any{
		"form_id": otherFormID, "field_map": nil, "field_map_meta": nil, "questions": nil,
	})
	updateJotformForm(t, app, second, map[string]any{
		"form_id": jfFormID, "field_map": nil, "field_map_meta": nil, "questions": nil,
	})
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]struct {
		form            string
		session, person int
	}{
		ofFirstForm: {second, jfRightSession, 1000007},
		ofOtherForm: {first, jfSession, 1000005},
	} {
		got := subRecord(t, app, id)
		if got.GetString("form") != want.form || got.GetInt("session_cm_id") != want.session ||
			got.GetInt("person_cm_id") != want.person || got.GetString("match_status") != matchStatusAuto ||
			got.GetString("jotform_status") != "ACTIVE" {
			t.Errorf("filing %s: want %+v, got %v", id, want, got.PublicExport())
		}
	}
}

// An automatic match to a guest of the first weekend must not stay on a filing whose new weekend
// cannot match yet.
func TestJotformMovedFilingDropsItsOldMatchWhenMatchingIsSkipped(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	wrong := seedWeekend(t, app)
	seedRightWeekend(t, app)
	sub := submission("6600000000000000001", "2026-08-03 09:00:00", "Emma", "Johnson", "")
	pullOne(t, app, sub)
	updateJotformForm(t, app, wrong, map[string]any{"enabled": false})
	putFormOnRightWeekend(t, app)
	fake := &fakeJotform{
		subs: map[string][]jotform.Submission{jfFormID: {sub}},
		questions: map[string][]jotform.FormQuestion{jfFormID: {
			{QuestionID: "21", Text: "Bunking request", Type: "control_textarea", Order: 21},
		}},
	}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	if got := subRecord(t, app, "6600000000000000001"); got.GetInt("session_cm_id") != jfRightSession ||
		got.GetString("match_status") != matchStatusUnmatched || got.GetInt("person_cm_id") != 0 ||
		got.GetInt("match_tier") != 0 {
		t.Errorf("the first weekend's match moved along: %v", got.PublicExport())
	}
}

// Filings are never taken from a weekend the form is still on, nor from an earlier season: the pull of
// the second one fails, as it did before, and the first keeps them as they are.
func TestJotformFilingsStayWhereTheirFormStillIs(t *testing.T) {
	t.Parallel()
	for name, other := range map[string]map[string]any{
		"the form is on both weekends":   {"enabled": true},
		"the form was last season's too": {"enabled": false, "year": jfYear - 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := newJotformTestApp(t)
			first := seedWeekend(t, app)
			seedRightWeekend(t, app)
			sub := submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "")
			pullOne(t, app, sub)
			updateJotformForm(t, app, first, other)
			if year, ok := other["year"]; ok {
				setFiling(t, app, sub.ID, map[string]any{"year": year})
			}
			putFormOnRightWeekend(t, app)

			_, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{jfFormID: {sub}}})
			if err == nil || !strings.Contains(err.Error(), "submission_id: Value must be unique") {
				t.Errorf("err = %v, want the second weekend's pull refused", err)
			}
			if got := subRecord(t, app, sub.ID); got.GetString("form") != first ||
				got.GetInt("session_cm_id") != jfSession || got.GetString("match_status") != matchStatusAuto ||
				got.GetInt("person_cm_id") != 1000004 {
				t.Errorf("the filing left its weekend: %v", got.PublicExport())
			}
		})
	}
}

// The pull decides with the form as it is now, not as it was when the pull began: a weekend staff took
// the form off while Jotform was being read takes no filing, and no staff link is undone for it.
func TestJotformFilingsStayWhenTheFormLeavesTheNewWeekendDuringThePull(t *testing.T) {
	t.Parallel()
	for name, edit := range map[string]map[string]any{
		"switched off":             {"enabled": false},
		"a different form instead": {"form_id": "261700000000002"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := newJotformTestApp(t)
			first := seedWeekend(t, app)
			seedRightWeekend(t, app)
			sub := submission("6600000000000000001", "2026-08-03 09:00:00", "Em", "J", "")
			pullOne(t, app, sub)
			setFiling(t, app, sub.ID, map[string]any{"match_status": matchStatusStaff, "person_cm_id": 1000005})
			updateJotformForm(t, app, first, map[string]any{"enabled": false})
			second := putFormOnRightWeekend(t, app)
			fake := &fakeJotform{
				subs:    map[string][]jotform.Submission{jfFormID: {sub}},
				onFetch: func() { updateJotformForm(t, app, second, edit) },
			}
			if _, err := runJotform(t, app, fake); err != nil {
				t.Fatal(err)
			}
			if got := subRecord(t, app, sub.ID); got.GetString("form") != first ||
				got.GetString("match_status") != matchStatusStaff || got.GetInt("person_cm_id") != 1000005 {
				t.Errorf("the filing left its weekend: %v", got.PublicExport())
			}
			if got := pullStatus(t, app, second); got != "stopped · the form link changed during the pull; pull again" {
				t.Errorf("last_pull_status = %q", got)
			}
		})
	}
}

// A pull that fails after some filings moved still tells staff of them: the next pull has nothing left
// to move and could not.
func TestJotformFailedPullStillTellsOfTheFilingsItMoved(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	wrong := seedWeekend(t, app)
	seedRightWeekend(t, app)
	moves := submission("6600000000000000001", "2026-08-03 09:00:00", "Em", "J", "")
	fails := submission("6600000000000000002", "2026-08-04 09:00:00", "Ava", "Kim", "")
	pullOne(t, app, moves, fails)
	setFiling(t, app, moves.ID, map[string]any{"match_status": matchStatusStaff, "person_cm_id": 1000005})
	setFiling(t, app, fails.ID, map[string]any{"year": jfYear - 1}) // an earlier season's is never taken
	updateJotformForm(t, app, wrong, map[string]any{"enabled": false})
	right := putFormOnRightWeekend(t, app)

	_, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{jfFormID: {moves, fails}}})
	if err == nil {
		t.Fatal("the pull should have failed on the second filing")
	}
	const note = "1 moved here from another weekend (1 links to its guests or write-ins undone)"
	if got := pullStatus(t, app, right); !strings.HasPrefix(got, "error: ") || !strings.HasSuffix(got, note) {
		t.Errorf("last_pull_status = %q, want the error and %q", got, note)
	}
}
