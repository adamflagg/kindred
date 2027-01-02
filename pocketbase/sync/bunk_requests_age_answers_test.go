package sync

import (
	"maps"
	"reflect"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// A family can ask for older or younger kids in the form and in the dropdown, and neither answer says anything
// about the other's request. These tests pin that the one that is left stays as it is when the family empties
// the other, and that an emptied dropdown leaves the lists it is on.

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

// asks stores an older or younger of uploadStaysCM's.
func (f *uploadFixture) asks(t *testing.T, field, age string, extra map[string]any) *core.Record {
	t.Helper()
	row := map[string]any{
		"requester_id": uploadStaysCM, "year": uploadYear, "source_field": field, "source_fields": []string{field},
		"request_type": "age_preference", "age_preference_target": age, "metadata": map[string]any{},
		"status": "resolved", "disposition_reason": "directional_preference",
	}
	maps.Copy(row, extra)
	return saveRec(t, f.app, "bunk_requests", row)
}

func TestBunkRequestsSync_AnEmptiedAgeAnswerLeavesTheOther(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ emptied, words, left string }{
		"the dropdown": {ageDropdown, "one grade below", ageForm},
		"the form":     {ageForm, "older kids please", ageDropdown},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newAgeFixture(t)
			both := map[string]*core.Record{
				ageForm: f.asks(t, ageForm, "older", nil), ageDropdown: f.asks(t, ageDropdown, "younger", nil),
			}
			waits := f.asks(t, ageNote, "older", map[string]any{"status": "pending", "disposition_reason": "needs_review"})
			left := reloadMoved(t, f.app, both[tc.left])

			f.importCSV(t, strings.Replace(ageFile, tc.words, "", 1))

			if _, err := f.app.FindRecordById("bunk_requests", both[tc.emptied].Id); err == nil {
				t.Errorf("the request from %s is still there", tc.emptied)
			}
			if got := reloadMoved(t, f.app, left); !reflect.DeepEqual(got.FieldsData(), left.FieldsData()) {
				t.Errorf("the other request is now %v, want it as it was: %v", got.FieldsData(), left.FieldsData())
			}
			assertRequest(t, f.app, waits, "pending", "needs_review")
		})
	}
}

// Before every answer kept a request of its own (2027-01-01), the dropdown's was only on the staff note's list.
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
	note := f.asks(t, ageNote, "younger", sources(ageNote, ageDropdown))

	f.importCSV(t, strings.Replace(ageFile, "one grade below", "", 1))

	assertRequest(t, f.app, note, "resolved", "directional_preference")
	got, want := requestMetadata(reloadMoved(t, f.app, note)), sources(ageNote)["metadata"]
	if !reflect.DeepEqual(got, want) {
		t.Errorf("metadata = %v, want %v", got, want)
	}
}

func TestBunkRequestsSync_AnEmptiedDropdownLeavesStaffWorkAlone(t *testing.T) {
	t.Parallel()
	work := staffWork()
	work["merged and split again"] = map[string]any{"metadata": map[string]any{"merged_from": []string{}}}
	work["joined by the processor and split"] = map[string]any{"metadata": map[string]any{"split_apart": true}}
	for name, extra := range work {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newAgeFixture(t)
			metadata := map[string]any{"merged_sources": []any{map[string]any{"source_field": ageDropdown}}}
			if own, ok := extra["metadata"].(map[string]any); ok {
				maps.Copy(metadata, own)
			}
			row := maps.Clone(extra)
			row["metadata"] = metadata
			form := reloadMoved(t, f.app, f.asks(t, ageForm, "older", row))

			f.importCSV(t, strings.Replace(ageFile, "one grade below", "", 1))

			if got := reloadMoved(t, f.app, form); !reflect.DeepEqual(got.FieldsData(), form.FieldsData()) {
				t.Errorf("the request is now %v, want it as staff left it: %v", got.FieldsData(), form.FieldsData())
			}
		})
	}
}
