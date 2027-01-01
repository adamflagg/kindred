package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/jotform"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

const jfYear = 2026
const jfSession = 1000002 // a fictional adult weekend

// fakeJotform serves canned submissions per form id, or an error, and each
// form's definition: its questions (defaultQuestions when none are set) and title.
type fakeJotform struct {
	subs      map[string][]jotform.Submission
	err       error
	questions map[string][]jotform.FormQuestion
	titles    map[string]string
	defErr    error
	// onFetch, when set, runs inside the pull after the job loaded its forms:
	// the seam for an admin edit made while a pull is in flight.
	onFetch func()
}

func (f *fakeJotform) FormSubmissions(_ context.Context, formID string) ([]jotform.Submission, error) {
	if f.onFetch != nil {
		f.onFetch()
	}
	if f.err != nil {
		return nil, f.err
	}
	return f.subs[formID], nil
}

func (f *fakeJotform) FormQuestions(_ context.Context, formID string) ([]jotform.FormQuestion, error) {
	if f.defErr != nil {
		return nil, f.defErr
	}
	if qs, ok := f.questions[formID]; ok {
		return qs, nil
	}
	return defaultQuestions(), nil
}

func (f *fakeJotform) FormTitle(_ context.Context, formID string) (string, error) {
	if f.defErr != nil {
		return "", f.defErr
	}
	return f.titles[formID], nil
}

// defaultQuestions is the definition of seedWeekend's form: every question
// its field_map names exists.
func defaultQuestions() []jotform.FormQuestion {
	return []jotform.FormQuestion{
		{QuestionID: "4", Text: "Name", Type: "control_fullname", Order: 4},
		{QuestionID: "5", Text: "Name for your nametag", Type: "control_textbox", Order: 5},
		{QuestionID: "21", Text: "Bunking request", Type: "control_textarea", Order: 21},
		{QuestionID: "40", Text: "Email", Type: "control_email", Order: 40},
		{QuestionID: "77", Text: "Are you bringing a CPAP machine?", Type: "control_radio", Order: 77},
	}
}

// newJotformTestApp extends the sync package's shared fixture with the three
// Jotform tables (shaped like migrations 1500000180 and 1500000181) and the persons email
// columns the email tiebreak reads.
func newJotformTestApp(t *testing.T) core.App {
	t.Helper()
	app := newSyncTestApp(t)

	persons, err := app.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"primary_email", "secondary_email"} {
		if persons.Fields.GetByName(name) == nil {
			persons.Fields.Add(&core.TextField{Name: name})
		}
	}
	saveCollection(t, app, persons)

	forms := core.NewBaseCollection("jotform_forms")
	forms.Fields.Add(&core.NumberField{Name: "year"})
	forms.Fields.Add(&core.NumberField{Name: "session_cm_id"})
	forms.Fields.Add(&core.TextField{Name: "form_id"})
	forms.Fields.Add(&core.JSONField{Name: "field_map"})
	forms.Fields.Add(&core.BoolField{Name: "enabled"})
	forms.Fields.Add(&core.DateField{Name: "last_pulled_at"})
	forms.Fields.Add(&core.TextField{Name: "last_pull_status"})
	forms.Fields.Add(&core.JSONField{Name: "field_map_meta"})
	forms.Fields.Add(&core.JSONField{Name: "questions"})
	forms.Fields.Add(&core.TextField{Name: "form_title"})
	saveCollection(t, app, forms)

	subs := core.NewBaseCollection("jotform_submissions")
	subs.Fields.Add(&core.TextField{Name: "submission_id"})
	subs.Fields.Add(&core.RelationField{Name: "form", CollectionId: forms.Id, MaxSelect: 1})
	subs.Fields.Add(&core.NumberField{Name: "year"})
	subs.Fields.Add(&core.NumberField{Name: "session_cm_id"})
	subs.Fields.Add(&core.TextField{Name: "submitted_at"})
	subs.Fields.Add(&core.TextField{Name: "updated_at"})
	subs.Fields.Add(&core.TextField{Name: "jotform_status"})
	subs.Fields.Add(&core.NumberField{Name: "person_cm_id"})
	subs.Fields.Add(&core.SelectField{
		Name: "match_status", Values: []string{"auto", "staff", "unmatched", "ignored", "cancelled", "write_in"},
		MaxSelect: 1,
	})
	subs.Fields.Add(&core.TextField{Name: "registration_status"})
	subs.Fields.Add(&core.TextField{Name: "write_in_key"})
	subs.Fields.Add(&core.NumberField{Name: "match_tier"})
	subs.Fields.Add(&core.TextField{Name: "linked_by"})
	subs.Fields.Add(&core.DateField{Name: "linked_at"})
	subs.AddIndex("idx_jotform_submissions_submission_id", true, "submission_id", "")
	saveCollection(t, app, subs)

	answers := core.NewBaseCollection("jotform_answers")
	answers.Fields.Add(&core.RelationField{Name: "submission", CollectionId: subs.Id, MaxSelect: 1, CascadeDelete: true})
	answers.Fields.Add(&core.TextField{Name: "question_id"})
	answers.Fields.Add(&core.TextField{Name: "question_text"})
	answers.Fields.Add(&core.TextField{Name: "question_type"})
	answers.Fields.Add(&core.TextField{Name: "answer_text"})
	answers.Fields.Add(&core.JSONField{Name: "answer_json"})
	answers.Fields.Add(&core.NumberField{Name: "order"})
	saveCollection(t, app, answers)

	// The attendee's status TEXT, which a `cancelled` match reports.
	attendees, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatal(err)
	}
	if attendees.Fields.GetByName("status") == nil {
		attendees.Fields.Add(&core.TextField{Name: "status"})
	}
	saveCollection(t, app, attendees)

	// The write-in tables, shaped like 1500000161 + 1500000182: only what the
	// pull reads to tell a live write-in link from a dropped one.
	for _, name := range []string{"lodging_write_ins", "lodging_write_ins_draft"} {
		c := core.NewBaseCollection(name)
		c.Fields.Add(&core.NumberField{Name: "session_cm_id"})
		c.Fields.Add(&core.NumberField{Name: "year"})
		c.Fields.Add(&core.TextField{Name: "occupant_name"})
		c.Fields.Add(&core.TextField{Name: "write_in_key"})
		if name == "lodging_write_ins_draft" {
			c.Fields.Add(&core.TextField{Name: "scenario"})
		}
		saveCollection(t, app, c)
	}
	return app
}

// seedWeekend creates the adult session, two enrolled guests and one cancelled
// guest, and one enabled form mapped fullname(4) + nametag(5) + email(40).
func seedWeekend(t *testing.T, app core.App) (formRecordID string) {
	t.Helper()
	sessionID := saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": jfSession, "name": "Women's Weekend", "session_type": "adult", "year": jfYear,
	})
	guest := func(cmID int, first, last string, status int) {
		pid := saveRecord(t, app, "persons", map[string]any{
			"cm_id": cmID, "year": jfYear, "first_name": first, "last_name": last,
		})
		saveRecord(t, app, "attendees", map[string]any{
			"person": pid, "person_id": cmID, "session": sessionID, "status_id": status, "year": jfYear,
		})
	}
	guest(1000004, "Olivia", "Chen", 2)
	guest(1000005, "Emma", "Johnson", 2)
	guest(1000006, "Liam", "Garcia", 4) // not enrolled
	return saveRecord(t, app, "jotform_forms", map[string]any{
		"year": jfYear, "session_cm_id": jfSession, "form_id": "261700000000001", "enabled": true,
		"field_map": map[string]string{
			"first_name": "4", "last_name": "4", "nametag_name": "5", "respondent_email": "40", "bunking_request": "21",
		},
	})
}

func submission(id, created, first, last, bunk string) jotform.Submission {
	name, _ := json.Marshal(map[string]string{"first": first, "last": last})
	req, _ := json.Marshal(bunk)
	return jotform.Submission{
		ID: id, FormID: "261700000000001", CreatedAt: created, Status: "ACTIVE",
		Answers: map[string]jotform.Answer{
			"4":  {Order: "4", Text: "Name", Type: "control_fullname", Answer: name},
			"21": {Order: "21", Text: "Bunking request", Type: "control_textarea", Answer: req},
		},
	}
}

func runJotform(t *testing.T, app core.App, fake *fakeJotform) (*JotformSubmissionsSync, error) {
	t.Helper()
	s := NewJotformSubmissionsSync(app)
	s.Year = jfYear
	s.Fetcher = fake
	err := s.Sync(context.Background())
	return s, err
}

func subRecord(t *testing.T, app core.App, submissionID string) *core.Record {
	t.Helper()
	rec, err := app.FindFirstRecordByFilter("jotform_submissions", "submission_id = {:id}",
		map[string]any{"id": submissionID})
	if err != nil {
		t.Fatalf("find submission %s: %v", submissionID, err)
	}
	return rec
}

func TestJotformPullStoresEveryAnswerAndMatches(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	fake := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "Emma Johnson"),
		submission("6600000000000000002", "2026-08-04 09:00:00", "Olivia", "Chenn", ""),
		submission("6600000000000000003", "2026-08-05 09:00:00", "Liam", "Garcia", "Olivia Chen"),
	}}}

	s, err := runJotform(t, app, fake)
	if err != nil {
		t.Fatal(err)
	}
	if s.Stats.Created != 3 {
		t.Errorf("Created = %d, want 3", s.Stats.Created)
	}
	if got := subRecord(t, app, "6600000000000000001"); got.GetString("match_status") != "auto" ||
		got.GetInt("person_cm_id") != 1000004 || got.GetInt("match_tier") != 1 {
		t.Errorf("exact name must auto-match tier 1: %v", got.PublicExport())
	}
	if got := subRecord(t, app, "6600000000000000002"); got.GetString("match_status") != "unmatched" ||
		got.GetInt("person_cm_id") != 0 {
		t.Errorf("a typo goes to staff: %v", got.PublicExport())
	}
	// Liam Garcia's attendee row is not enrolled (status 4): never an AUTO
	// match. Since the cancelled-registrations ruling (kindred#2759 follow-up)
	// it is recorded as a `cancelled` match to that registration instead of
	// sitting in the unmatched queue.
	if got := subRecord(t, app, "6600000000000000003"); got.GetString("match_status") != "cancelled" ||
		got.GetInt("person_cm_id") != 1000006 {
		t.Errorf("a non-enrolled registration must match as cancelled, never auto: %v", got.PublicExport())
	}
	answers, _ := app.FindRecordsByFilter("jotform_answers", "", "", 0, 0)
	// 3 names + 2 non-blank bunking answers; the blank one is not stored.
	if len(answers) != 5 {
		t.Errorf("stored %d answers, want 5", len(answers))
	}
	form, _ := app.FindFirstRecordByFilter("jotform_forms", "form_id = '261700000000001'")
	const wantStatus = "ok · 3 submissions · 1 matched · 1 unmatched · 1 cancelled"
	if !strings.HasPrefix(form.GetString("last_pull_status"), wantStatus) {
		t.Errorf("last_pull_status = %q", form.GetString("last_pull_status"))
	}
}

// kindred#3213 re-ruling (2026-10-14): an Adult Reg session (`family_adult`)
// takes Jotform intake as an adult weekend does. The pull never reads a
// session's type -- it pulls every enabled form and matches against that
// session's own registrations -- so this pins that an Adult Reg form is
// stored and auto-matched exactly like an adult weekend's.
func TestJotformPullMatchesAnAdultRegSessionLikeAnAdultWeekend(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	session, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = {:id}", map[string]any{"id": jfSession})
	if err != nil {
		t.Fatal(err)
	}
	session.Set("name", "Adult Reg: Family Camp 1")
	session.Set("session_type", sessionTypeFamilyAdult)
	if err = app.Save(session); err != nil {
		t.Fatal(err)
	}
	fake := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2027-03-03 09:00:00", "Olivia", "Chen", ""),
		submission("6600000000000000002", "2027-03-04 09:00:00", "Riley", "Sam", ""),
	}}}

	s, err := runJotform(t, app, fake)
	if err != nil {
		t.Fatal(err)
	}
	if s.Stats.Created != 2 {
		t.Errorf("Created = %d, want 2", s.Stats.Created)
	}
	if got := subRecord(t, app, "6600000000000000001"); got.GetString("match_status") != matchStatusAuto ||
		got.GetInt("person_cm_id") != 1000004 || got.GetInt("session_cm_id") != jfSession {
		t.Errorf("an Adult Reg guest's filing must auto-match: %v", got.PublicExport())
	}
	if got := subRecord(t, app, "6600000000000000002"); got.GetString("match_status") != matchStatusUnmatched {
		t.Errorf("a filer not registered for the session goes to staff: %v", got.PublicExport())
	}
}

func TestJotformPullIsIdempotent(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	fake := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "Emma Johnson"),
	}}}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	s, err := runJotform(t, app, fake)
	if err != nil {
		t.Fatal(err)
	}
	if s.Stats.Created != 0 || s.Stats.Updated != 0 || s.Stats.Skipped != 1 {
		t.Errorf("a re-pull of unchanged data must write nothing: %+v", s.Stats)
	}
	answers, _ := app.FindRecordsByFilter("jotform_answers", "", "", 0, 0)
	if len(answers) != 2 {
		t.Errorf("answers duplicated on re-pull: %d", len(answers))
	}
}

func TestJotformPullUpdatesAnEditedAnswerAndDropsAClearedOne(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	first := submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "Emma Johnson")
	if _, err := runJotform(t, app,
		&fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {first}}}); err != nil {
		t.Fatal(err)
	}
	edited := submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "")
	s, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {edited}}})
	if err != nil {
		t.Fatal(err)
	}
	if s.Stats.Updated != 1 {
		t.Errorf("Updated = %d, want 1", s.Stats.Updated)
	}
	if rows, _ := app.FindRecordsByFilter("jotform_answers", "question_id = '21'", "", 0, 0); len(rows) != 0 {
		t.Error("an answer cleared on Jotform must be removed, not left stale")
	}
}

func TestJotformDeletedSubmissionIsMarkedNotDeleted(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	both := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "Emma Johnson"),
		submission("6600000000000000002", "2026-08-04 09:00:00", "Emma", "Johnson", ""),
	}}}
	if _, err := runJotform(t, app, both); err != nil {
		t.Fatal(err)
	}
	one := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {both.subs["261700000000001"][0]}}}
	s, err := runJotform(t, app, one)
	if err != nil {
		t.Fatal(err)
	}
	if s.Stats.Deleted != 1 {
		t.Errorf("Deleted = %d, want 1", s.Stats.Deleted)
	}
	if got := subRecord(t, app, "6600000000000000002"); got.GetString("jotform_status") != "DELETED" {
		t.Errorf("vanished submission must be MARKED, got %q", got.GetString("jotform_status"))
	}
}

// An empty or a mostly missing answer from Jotform, for a form already pulled, deletes nothing: the filings
// stay on the board and the form's line says so, whichever way the rest of the pull ended.
func TestJotformAnswerMissingMostFilingsMarksNothingDeleted(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name             string
		stored, returned int
		fieldMap         map[string]string // nil keeps seedWeekend's
		questions        []jotform.FormQuestion
		wantDeleted      int
		wantStatus       string // the whole line, or its start when it ends in "…"
	}{
		{name: "an empty answer", stored: 6, wantStatus: "deletes refused: 6 of 6 filings missing · ok · 0 submissions · …"},
		{name: "an empty answer for one filing", stored: 1,
			wantStatus: "deletes refused: 1 of 1 filings missing · ok · 0 submissions · …"},
		{name: "under half", stored: 6, returned: 2,
			wantStatus: "deletes refused: 4 of 6 filings missing · ok · 2 submissions · …"},
		{name: "half", stored: 6, returned: 3, wantDeleted: 3, wantStatus: "ok · 3 submissions · …"},
		{name: "a small form", stored: 4, returned: 1, wantDeleted: 3, wantStatus: "ok · 1 submissions · …"},
		{name: "matching skipped", stored: 6, returned: 1, fieldMap: map[string]string{},
			questions:  []jotform.FormQuestion{{QuestionID: "21", Text: "Bunking request", Type: "control_textarea", Order: 21}},
			wantStatus: "deletes refused: 5 of 6 filings missing · ok · 1 submissions stored · matching skipped…"},
		{name: "matching held", stored: 30, returned: 10, fieldMap: map[string]string{},
			wantStatus: "deletes refused: 20 of 30 filings missing · ok · 10 submissions · matching held…"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newJotformTestApp(t)
			form := seedWeekend(t, app)
			if tc.fieldMap != nil {
				updateJotformForm(t, app, form, map[string]any{"field_map": tc.fieldMap})
			}
			fake := &fakeJotform{subs: map[string][]jotform.Submission{jfFormID: filings(0, tc.stored)}}
			if tc.questions != nil {
				fake.questions = map[string][]jotform.FormQuestion{jfFormID: tc.questions}
			}
			if _, err := runJotform(t, app, fake); err != nil {
				t.Fatal(err)
			}
			fake.subs[jfFormID] = filings(0, tc.returned)
			s, err := runJotform(t, app, fake)
			if err != nil {
				t.Fatal(err)
			}
			marked := countRows(t, app, "jotform_submissions", "jotform_status = 'DELETED'")
			if s.Stats.Deleted != tc.wantDeleted || marked != tc.wantDeleted {
				t.Errorf("Deleted = %d and %d marked, want %d", s.Stats.Deleted, marked, tc.wantDeleted)
			}
			rec, err := app.FindRecordById("jotform_forms", form)
			if err != nil {
				t.Fatal(err)
			}
			start := strings.TrimSuffix(tc.wantStatus, "…")
			if got := rec.GetString("last_pull_status"); !strings.HasPrefix(got, start) {
				t.Errorf("status = %q, want it to start %q", got, start)
			}
		})
	}
}

// The guard holds for as long as Jotform answers with nothing, its questions too, and a form whose stored question
// list is empty is not one "never pulled". Filings already marked DELETED are not counted.
func TestJotformEmptyAnswersInARowMarkNothingDeleted(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		questions []jotform.FormQuestion
	}{
		{"a form with its questions stored", defaultQuestions()},
		{"a form with an empty question list stored", []jotform.FormQuestion{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newJotformTestApp(t)
			form := seedWeekend(t, app)
			fake := &fakeJotform{
				subs:      map[string][]jotform.Submission{jfFormID: filings(0, 4)},
				questions: map[string][]jotform.FormQuestion{jfFormID: tc.questions},
			}
			pull := func() {
				t.Helper()
				if _, err := runJotform(t, app, fake); err != nil {
					t.Fatal(err)
				}
			}
			pull()
			fake.subs[jfFormID] = filings(0, 3) // one really deleted
			pull()
			fake.subs[jfFormID] = nil
			fake.questions[jfFormID] = []jotform.FormQuestion{}
			pull()
			pull()
			if n := countRows(t, app, "jotform_submissions", "jotform_status = 'DELETED'"); n != 1 {
				t.Errorf("%d filings marked deleted, want only the one before the empty answers", n)
			}
			rec, err := app.FindRecordById("jotform_forms", form)
			if err != nil {
				t.Fatal(err)
			}
			if got := rec.GetString("last_pull_status"); !strings.HasPrefix(got, "deletes refused: 3 of 3 filings missing · ") {
				t.Errorf("status = %q, want it to refuse 3 of 3", got)
			}
		})
	}
}

// The board reads a kept filing's name and requests through the form's field map, which is resolved from its
// questions: an answer with no questions must leave both as the last pull stored them, or every filing goes blank.
func TestJotformAnswerWithNoQuestionsKeepsTheMapping(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	form := seedWeekend(t, app)
	fake := &fakeJotform{subs: map[string][]jotform.Submission{jfFormID: filings(0, 3)}}
	stored := func() (questions, fieldMap string) {
		t.Helper()
		if _, err := runJotform(t, app, fake); err != nil {
			t.Fatal(err)
		}
		rec, err := app.FindRecordById("jotform_forms", form)
		if err != nil {
			t.Fatal(err)
		}
		return rec.GetString("questions"), rec.GetString("field_map")
	}
	wantQuestions, wantMap := stored()
	if !strings.Contains(wantMap, `"bunking_request":"21"`) {
		t.Fatalf("field_map = %s, want the bunking request mapped before the empty answer", wantMap)
	}
	fake.subs[jfFormID] = nil
	fake.questions = map[string][]jotform.FormQuestion{jfFormID: {}}
	questions, fieldMap := stored()
	if questions != wantQuestions {
		t.Errorf("questions = %s, want %s kept", questions, wantQuestions)
	}
	if fieldMap != wantMap {
		t.Errorf("field_map = %s, want %s kept", fieldMap, wantMap)
	}
}

// Staff point the weekend at another form: none of the old form's filings are in the new one, however many
// it has, and they must leave the board. The save clears what the last pull stored of the form
// (clear_definition in api/services/jotform_repository.py), which is how the pull knows.
func TestJotformFormChangedByStaffStillDropsTheOldFilings(t *testing.T) {
	t.Parallel()
	const newForm = "261700000000002"
	for _, tc := range []struct {
		name string
		news []jotform.Submission
	}{
		{"nobody filed the new form yet", nil},
		{"one filed it", filings(50, 1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newJotformTestApp(t)
			form := seedWeekend(t, app)
			fake := &fakeJotform{subs: map[string][]jotform.Submission{jfFormID: filings(0, 6), newForm: tc.news}}
			if _, err := runJotform(t, app, fake); err != nil {
				t.Fatal(err)
			}
			updateJotformForm(t, app, form, map[string]any{"form_id": newForm, "questions": nil, "form_title": ""})
			s, err := runJotform(t, app, fake)
			if err != nil {
				t.Fatal(err)
			}
			if s.Stats.Deleted != 6 {
				t.Errorf("Deleted = %d, want the old form's 6", s.Stats.Deleted)
			}
		})
	}
}

// filings returns n filings whose names match no guest, numbered from first.
func filings(first, n int) []jotform.Submission {
	var subs []jotform.Submission
	for i := first; i < first+n; i++ {
		subs = append(subs, submission(fmt.Sprintf("66000000000000001%02d", i), "2026-08-03 09:00:00",
			"Ava", fmt.Sprintf("Nobody%d", i), ""))
	}
	return subs
}

func updateJotformForm(t *testing.T, app core.App, id string, values map[string]any) {
	t.Helper()
	form, err := app.FindRecordById("jotform_forms", id)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range values {
		form.Set(k, v)
	}
	if err := app.Save(form); err != nil {
		t.Fatal(err)
	}
}

// Review Focus 2.
func TestJotformPullErrorMarksNothingDeleted(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	if _, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", "Emma Johnson"),
	}}}); err != nil {
		t.Fatal(err)
	}
	s, err := runJotform(t, app, &fakeJotform{err: errors.New("HTTP 500")})
	if err == nil {
		t.Fatal("a failed pull must fail the job")
	}
	if s.Stats.Deleted != 0 || subRecord(t, app, "6600000000000000001").GetString("jotform_status") == "DELETED" {
		t.Error("a failed pull must never mark anything deleted")
	}
	form, _ := app.FindFirstRecordByFilter("jotform_forms", "form_id = '261700000000001'")
	if !strings.HasPrefix(form.GetString("last_pull_status"), "error: ") {
		t.Errorf("last_pull_status = %q, want an error: prefix", form.GetString("last_pull_status"))
	}
}

// Review Focus 3.
func TestJotformStaffLinkSurvivesRepull(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	fake := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", ""),
		submission("6600000000000000002", "2026-08-04 09:00:00", "Olivia", "Chenn", ""),
	}}}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	// Staff link the exact-name submission to someone ELSE, and ignore the typo.
	linked := subRecord(t, app, "6600000000000000001")
	linked.Set("match_status", "staff")
	linked.Set("person_cm_id", 1000005)
	linked.Set("linked_by", "staff@example.com")
	if err := app.Save(linked); err != nil {
		t.Fatal(err)
	}
	ignored := subRecord(t, app, "6600000000000000002")
	ignored.Set("match_status", "ignored")
	if err := app.Save(ignored); err != nil {
		t.Fatal(err)
	}

	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	if got := subRecord(t, app, "6600000000000000001"); got.GetString("match_status") != "staff" ||
		got.GetInt("person_cm_id") != 1000005 {
		t.Errorf("a staff link was overwritten: %v", got.PublicExport())
	}
	if got := subRecord(t, app, "6600000000000000002"); got.GetString("match_status") != "ignored" {
		t.Errorf("an ignore was overwritten: %v", got.PublicExport())
	}
}

// Review Focus 5.
func TestJotformAutoMatchIsReevaluatedEachPull(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	fake := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", ""),
	}}}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	// Olivia cancels.
	att, err := app.FindFirstRecordByFilter("attendees", "person_id = 1000004")
	if err != nil {
		t.Fatal(err)
	}
	att.Set("status_id", 4)
	if err := app.Save(att); err != nil {
		t.Fatal(err)
	}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	// Withdrawn as an AUTO match; since the cancelled-registrations ruling the
	// same registration is what it now matches, as `cancelled`.
	if got := subRecord(t, app, "6600000000000000001"); got.GetString("match_status") != "cancelled" ||
		got.GetInt("person_cm_id") != 1000004 {
		t.Errorf("an auto match to a no-longer-enrolled guest must be withdrawn to cancelled: %v", got.PublicExport())
	}
}

// kindred#2828 changed this test's premise: an empty field_map no longer
// means "unmapped", because the pull now resolves roles itself. What still
// skips matching is a form where no tier resolves first AND last name.
func TestJotformFormWithNoResolvableNameStoresButSkipsMatching(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	form, _ := app.FindFirstRecordByFilter("jotform_forms", "form_id = '261700000000001'")
	form.Set("field_map", types.JSONRaw(`{}`))
	if err := app.Save(form); err != nil {
		t.Fatal(err)
	}
	if _, err := runJotform(t, app, &fakeJotform{
		subs: map[string][]jotform.Submission{"261700000000001": {
			submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", ""),
		}},
		questions: map[string][]jotform.FormQuestion{"261700000000001": {
			{QuestionID: "4", Text: "Who are you?", Type: "control_textbox", Order: 4},
			{QuestionID: "21", Text: "Bunking request", Type: "control_textarea", Order: 21},
		}},
	}); err != nil {
		t.Fatal(err)
	}
	if got := subRecord(t, app, "6600000000000000001"); got.GetString("match_status") != "unmatched" {
		t.Errorf("no mapping, no match: %v", got.PublicExport())
	}
	form, _ = app.FindFirstRecordByFilter("jotform_forms", "form_id = '261700000000001'")
	if !strings.Contains(form.GetString("last_pull_status"), "matching skipped") {
		t.Errorf("last_pull_status = %q", form.GetString("last_pull_status"))
	}
}

func TestJotformSyncWithoutAKeyFailsLoudly(t *testing.T) {
	// Not t.Parallel(): t.Setenv panics if the test may run in parallel.
	app := newJotformTestApp(t)
	t.Setenv("JOTFORM_API_KEY", "")
	s := NewJotformSubmissionsSync(app)
	s.Year = jfYear
	if err := s.Sync(context.Background()); !errors.Is(err, jotform.ErrNoAPIKey) {
		t.Errorf("err = %v, want ErrNoAPIKey", err)
	}
}

// A staff link made WHILE a pull runs must survive it too, not only one made
// between pulls: the job saves whole records, so a save built from a copy
// loaded before the link would write the stale match back (#2824 review).
func TestJotformStaffLinkMadeDuringThePullSurvives(t *testing.T) {
	t.Parallel()
	for _, phase := range []string{"upsert", "match"} {
		t.Run(phase, func(t *testing.T) {
			t.Parallel()
			app := newJotformTestApp(t)
			seedWeekend(t, app)
			ids := []string{"6600000000000000001", "6600000000000000002"}
			typo := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
				submission(ids[0], "2026-08-03 09:00:00", "Olivia", "Chenn", ""),
				submission(ids[1], "2026-08-04 09:00:00", "Emma", "Johnsonn", ""),
			}}}
			if _, err := runJotform(t, app, typo); err != nil {
				t.Fatal(err)
			}

			// Second pull: both guests fixed their names (so matching would now
			// auto-match both) and Jotform stamped an edit (so both rows re-save).
			fixed := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
				submission(ids[0], "2026-08-03 09:00:00", "Olivia", "Chen", ""),
				submission(ids[1], "2026-08-04 09:00:00", "Emma", "Johnson", ""),
			}}}
			for i := range fixed.subs["261700000000001"] {
				fixed.subs["261700000000001"][i].UpdatedAt = "2026-08-06 09:00:00"
			}

			// The first time the job saves one of the two rows in this phase,
			// a staff member links the OTHER one, which the job has not saved yet.
			var linkedID string
			app.OnRecordUpdate("jotform_submissions").BindFunc(func(e *core.RecordEvent) error {
				inPhase := e.Record.GetString("match_status") == matchStatusAuto
				if phase == "upsert" {
					inPhase = e.Record.GetString("updated_at") != ""
				}
				if linkedID != "" || !inPhase {
					return e.Next()
				}
				linkedID = ids[0]
				if e.Record.GetString("submission_id") == ids[0] {
					linkedID = ids[1]
				}
				other, err := e.App.FindFirstRecordByFilter("jotform_submissions",
					"submission_id = {:id}", map[string]any{"id": linkedID})
				if err != nil {
					return fmt.Errorf("finding the row to link: %w", err)
				}
				other.Set("match_status", matchStatusStaff)
				other.Set("person_cm_id", 1000006)
				if err := e.App.Save(other); err != nil {
					return fmt.Errorf("linking: %w", err)
				}
				return e.Next()
			})

			if _, err := runJotform(t, app, fixed); err != nil {
				t.Fatal(err)
			}
			if linkedID == "" {
				t.Fatal("the hook never fired, so this test exercised nothing")
			}
			if got := subRecord(t, app, linkedID); got.GetString("match_status") != matchStatusStaff ||
				got.GetInt("person_cm_id") != 1000006 {
				t.Errorf("a staff link made during the %s phase was overwritten: %v", phase, got.PublicExport())
			}
		})
	}
}

// An admin edit to a form made while a pull runs must survive the job's
// last-pull stamp, which is the only thing the job writes on jotform_forms.
func TestJotformPullStatusDoesNotRevertAConcurrentFormEdit(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	formID := seedWeekend(t, app)
	fake := &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission("6600000000000000001", "2026-08-03 09:00:00", "Olivia", "Chen", ""),
	}}}
	fake.onFetch = func() {
		form, err := app.FindRecordById("jotform_forms", formID)
		if err != nil {
			t.Error(err)
			return
		}
		form.Set("field_map", types.JSONRaw(
			`{"first_name":"4","last_name":"4","nametag_name":"5","respondent_email":"40","cpap":"77"}`))
		if err := app.Save(form); err != nil {
			t.Error(err)
		}
	}
	if _, err := runJotform(t, app, fake); err != nil {
		t.Fatal(err)
	}
	form, err := app.FindRecordById("jotform_forms", formID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(jsonFieldBytes(form.Get("field_map"))), `"cpap"`) {
		t.Errorf("the pull reverted a field_map edit made while it ran: %s", jsonFieldBytes(form.Get("field_map")))
	}
	if !strings.HasPrefix(form.GetString("last_pull_status"), "ok · ") {
		t.Errorf("last_pull_status = %q, want the ok stamp", form.GetString("last_pull_status"))
	}
}

// Marking a vanished submission DELETED must not revert a staff edit made to
// that row while the pull ran: the mark is written on a fresh copy too.
func TestJotformDeletedMarkKeepsAStaffEditMadeDuringThePull(t *testing.T) {
	t.Parallel()
	app := newJotformTestApp(t)
	seedWeekend(t, app)
	kept, vanished := "6600000000000000001", "6600000000000000002"
	if _, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{"261700000000001": {
		submission(kept, "2026-08-03 09:00:00", "Olivia", "Chen", ""),
		submission(vanished, "2026-08-04 09:00:00", "Emma", "Johnsonn", ""),
	}}}); err != nil {
		t.Fatal(err)
	}

	// Second pull: the kept row was edited on Jotform (so the job re-saves it),
	// and the other vanished. While the kept row saves, staff link the other.
	edited := submission(kept, "2026-08-03 09:00:00", "Olivia", "Chen", "")
	edited.UpdatedAt = "2026-08-06 09:00:00"
	fired := false
	app.OnRecordUpdate("jotform_submissions").BindFunc(func(e *core.RecordEvent) error {
		if fired || e.Record.GetString("submission_id") != kept {
			return e.Next()
		}
		fired = true
		other, err := e.App.FindFirstRecordByFilter("jotform_submissions",
			"submission_id = {:id}", map[string]any{"id": vanished})
		if err != nil {
			return fmt.Errorf("finding the row to link: %w", err)
		}
		other.Set("match_status", matchStatusStaff)
		other.Set("person_cm_id", 1000005)
		if err := e.App.Save(other); err != nil {
			return fmt.Errorf("linking: %w", err)
		}
		return e.Next()
	})
	if _, err := runJotform(t, app, &fakeJotform{subs: map[string][]jotform.Submission{
		"261700000000001": {edited},
	}}); err != nil {
		t.Fatal(err)
	}
	if !fired {
		t.Fatal("the hook never fired, so this test exercised nothing")
	}
	got := subRecord(t, app, vanished)
	if got.GetString("jotform_status") != jotformStatusDeleted {
		t.Errorf("the vanished row must still be marked DELETED: %v", got.PublicExport())
	}
	if got.GetString("match_status") != matchStatusStaff || got.GetInt("person_cm_id") != 1000005 {
		t.Errorf("marking it DELETED reverted a staff link made during the pull: %v", got.PublicExport())
	}
}
