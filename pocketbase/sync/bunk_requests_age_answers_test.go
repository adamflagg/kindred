package sync

import (
	"maps"
	"reflect"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	bunkrequests "github.com/camp/kindred/pocketbase/bunk_requests"
)

// A family can ask for older or younger kids in the form and in the dropdown, and while the two disagree
// both requests wait for staff (settle_age_answers in Python). These tests pin what the import does with
// the one that is left when the family empties the other.

const (
	ageForm, ageDropdown, ageNote = "bunk_request_form", "socialize_with", "bunking_notes"

	ageFile = "PersonID,Last Name,First Name,Share Bunk With,BunkingNotes Notes,RetParent-Socializewithbest\n" +
		"9002,Voss,Quiana,older kids please,doing well,one grade below\n" +
		"9001,Birdsong,Pilar,older kids please,,\n"
)

func newAgeFixture(t *testing.T) *uploadFixture {
	t.Helper()
	f := newUploadFixture(t)
	// The dropdown's other source, a CampMinder field. It is read and has no value for anybody.
	defs := core.NewBaseCollection("custom_field_defs")
	defs.Fields.Add(&core.NumberField{Name: "cm_id"})
	if err := f.app.Save(defs); err != nil {
		t.Fatal(err)
	}
	f.importCSV(t, ageFile)
	return f
}

// waiting stores an older or younger of uploadStaysCM's that waits because the other answer disagrees.
func (f *uploadFixture) waiting(t *testing.T, field, age string, extra map[string]any) *core.Record {
	t.Helper()
	row := map[string]any{
		"requester_id": uploadStaysCM, "year": uploadYear, "source_field": field, "source_fields": []string{field},
		"request_type": "age_preference", "age_preference_target": age, "metadata": map[string]any{},
		"status": "pending", "disposition_reason": "form_and_dropdown_disagree",
	}
	maps.Copy(row, extra)
	return saveRec(t, f.app, "bunk_requests", row)
}

func TestBunkRequestsSync_AnEmptiedAgeAnswerLetsTheOtherGo(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ emptied, words, left, age string }{
		"the dropdown": {ageDropdown, "one grade below", ageForm, "older"},
		"the form":     {ageForm, "older kids please", ageDropdown, "younger"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newAgeFixture(t)
			f.waiting(t, ageForm, "older", nil)
			f.waiting(t, ageDropdown, "younger", nil)
			unclear := f.waiting(t, ageNote, "", map[string]any{"disposition_reason": "undirected_preference"})
			friend := f.waiting(t, ageNote, "", map[string]any{
				"request_type": "bunk_with", "requestee_id": 9001, "disposition_reason": "needs_review"})
			declined := f.waiting(t, ageNote, "older", map[string]any{"disposition_reason": "needs_review", "session_id": 9})
			other := f.waiting(t, ageForm, "older", map[string]any{"requester_id": uploadNewCM})
			lastYear := f.waiting(t, ageForm, "older", map[string]any{"year": uploadYear - 1})

			f.importCSV(t, strings.Replace(ageFile, tc.words, "", 1))

			rows, err := f.app.FindRecordsByFilter("bunk_requests",
				"requester_id = {:cm} && year = {:year} && request_type = 'age_preference' && source_field != {:note}",
				"", 0, 0, dbx.Params{"cm": uploadStaysCM, "year": uploadYear, "note": ageNote})
			if err != nil || len(rows) != 1 {
				t.Fatalf("%d older or younger requests are left (%v), want 1", len(rows), err)
			}
			if got := rows[0].GetString("source_field"); got != tc.left {
				t.Errorf("the request left is from %s, want %s", got, tc.left)
			}
			if got := rows[0].GetString("age_preference_target"); got != tc.age {
				t.Errorf("it asks for %s, want %s", got, tc.age)
			}
			assertRequest(t, f.app, rows[0], "resolved", "directional_preference")
			assertRequest(t, f.app, unclear, "pending", "undirected_preference")
			assertRequest(t, f.app, friend, "pending", "needs_review")
			assertRequest(t, f.app, declined, "pending", "needs_review") // staff declined the same: not about the other answer
			assertRequest(t, f.app, other, "pending", "form_and_dropdown_disagree")
			assertRequest(t, f.app, lastYear, "pending", "form_and_dropdown_disagree")
		})
	}
}

// Read without the form, the dropdown's answer is merged into the staff note's request.
func TestBunkRequestsSync_AnEmptiedDropdownLeavesAStaffNotesRequest(t *testing.T) {
	t.Parallel()
	f := newAgeFixture(t)
	sources := func(fields ...string) map[string]any {
		merged := make([]any, 0, len(fields))
		for _, field := range fields {
			merged = append(merged, map[string]any{"source_field": field, "original_text": "as written"})
		}
		return map[string]any{"metadata": map[string]any{"merged_sources": merged, "parse_notes": "kept"}}
	}
	form := f.waiting(t, ageForm, "older", nil)
	note := f.waiting(t, ageNote, "younger", sources(ageNote, ageDropdown))

	f.importCSV(t, strings.Replace(ageFile, "one grade below", "", 1))

	assertRequest(t, f.app, form, "resolved", "directional_preference")
	assertRequest(t, f.app, note, "resolved", "directional_preference")
	got, want := requestMetadata(reloadMoved(t, f.app, note)), sources(ageNote)["metadata"]
	if !reflect.DeepEqual(got, want) {
		t.Errorf("metadata = %v, want %v", got, want)
	}
}

func TestBunkRequestsSync_AnEmptiedDropdownLeavesStaffWorkAlone(t *testing.T) {
	t.Parallel()
	work := staffWork()
	delete(work, "hand-made") // its own question, so it never waits for an answer
	work["merged and split again"] = map[string]any{"metadata": map[string]any{"merged_from": []string{}}}
	work["joined by the processor and split"] = map[string]any{"metadata": map[string]any{"split_apart": true}}
	for name, extra := range work {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newAgeFixture(t)
			form := reloadMoved(t, f.app, f.waiting(t, ageForm, "older", extra))

			f.importCSV(t, strings.Replace(ageFile, "one grade below", "", 1))

			if got := reloadMoved(t, f.app, form); !reflect.DeepEqual(got.FieldsData(), form.FieldsData()) {
				t.Errorf("the request is now %v, want it as staff left it: %v", got.FieldsData(), form.FieldsData())
			}
		})
	}
}

// A camper who changed session has the old session's requests declined with a note of what they were, and
// restoreAfterReturn puts them back as the note says.
func TestBunkRequestsSync_AnEmptiedAgeAnswerLetsARequestSetAsideGo(t *testing.T) {
	t.Parallel()
	f := newAgeFixture(t)
	setAside := func(field, age, reason string) *core.Record {
		before := map[string]any{"status": "pending", "disposition_reason": reason}
		return f.waiting(t, field, age, map[string]any{"status": "declined", "disposition_reason": "session_mismatch",
			"metadata": map[string]any{bunkrequests.SessionMoveKey: before}})
	}
	form := setAside(ageForm, "older", "form_and_dropdown_disagree")
	unclear := setAside(ageNote, "", "undirected_preference")
	setAside(ageDropdown, "younger", "form_and_dropdown_disagree")

	f.importCSV(t, strings.Replace(ageFile, "one grade below", "", 1))

	for _, br := range []*core.Record{form, unclear} {
		assertRequest(t, f.app, br, "declined", "session_mismatch")
		if _, err := restoreAfterReturn(f.app, reloadMoved(t, f.app, br)); err != nil {
			t.Fatal(err)
		}
	}
	assertRequest(t, f.app, form, "resolved", "directional_preference")
	assertRequest(t, f.app, unclear, "pending", "undirected_preference")
}
