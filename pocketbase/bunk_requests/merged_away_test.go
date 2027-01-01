package bunkrequests

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// saveMergeable stores a request with the fields a merge writes.
func saveMergeable(t *testing.T, app core.App, id, field string, fields []string, into string, from ...string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.Set("id", id)
	r.Set("status", "resolved")
	r.Set("source_field", field)
	r.Set("source_fields", fields)
	r.Set("merged_into", into)
	r.Set("metadata", map[string]any{"merged_from": from})
	if err := app.Save(r); err != nil {
		t.Fatalf("save %s: %v", id, err)
	}
}

// A merge hides one request behind another. When either goes because the family changed or cleared
// its answer, the other answer still stands: it must not stay hidden behind a row that is gone, and
// the row that is left must not go on counting the one that is gone.
func TestDeletingAMergedRequestFreesTheOther(t *testing.T) {
	const kept, absorbed, inner = "keptrequest0001", "absorbedreq0001", "innerrequest001"
	newApp := func(t *testing.T) core.App {
		t.Helper()
		app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
		wireHooks(app)
		// The notes request was merged into the form's. It had absorbed the socialize one earlier.
		saveMergeable(t, app, kept, "bunk_request_form",
			[]string{"bunk_request_form", "bunking_notes", "socialize_with"}, "", absorbed)
		saveMergeable(t, app, absorbed, "bunking_notes", []string{"bunking_notes", "socialize_with"}, kept, inner)
		saveMergeable(t, app, inner, "socialize_with", []string{"socialize_with"}, absorbed)
		return app
	}
	remove := func(t *testing.T, app core.App, id string) {
		t.Helper()
		r, err := app.FindRecordById("bunk_requests", id)
		if err != nil {
			t.Fatal(err)
		}
		if err := app.Delete(r); err != nil {
			t.Fatalf("delete %s: %v", id, err)
		}
	}
	read := func(t *testing.T, app core.App, id string) (into string, fields, from []string) {
		t.Helper()
		r, err := app.FindRecordById("bunk_requests", id)
		if err != nil {
			t.Fatal(err)
		}
		var metadata struct {
			MergedFrom []string `json:"merged_from"`
		}
		_ = r.UnmarshalJSONField("source_fields", &fields)
		_ = r.UnmarshalJSONField("metadata", &metadata)
		return r.GetString("merged_into"), fields, metadata.MergedFrom
	}

	t.Run("the kept one goes", func(t *testing.T) {
		app := newApp(t)
		remove(t, app, kept)
		if into, _, _ := read(t, app, absorbed); into != "" {
			t.Errorf("the notes request is still hidden behind %q, which is gone", into)
		}
		if into, _, _ := read(t, app, inner); into != absorbed {
			t.Errorf("the socialize request is behind %q, want it still behind the notes request", into)
		}
	})

	t.Run("the absorbed one goes", func(t *testing.T) {
		app := newApp(t)
		remove(t, app, absorbed)
		_, fields, from := read(t, app, kept)
		if !slices.Equal(fields, []string{"bunk_request_form", "socialize_with"}) {
			t.Errorf("the kept request says it came from %v, want the notes gone and the rest kept", fields)
		}
		if !slices.Equal(from, []string{inner}) {
			t.Errorf("merged_from = %v, want [%s]", from, inner)
		}
		if into, _, _ := read(t, app, inner); into != kept {
			t.Errorf("the socialize request is behind %q, want the kept one", into)
		}
	})

	// One camper's requests are read together and then deleted one by one, so the second still says it
	// is behind the first.
	t.Run("both go", func(t *testing.T) {
		app := newApp(t)
		second, err := app.FindRecordById("bunk_requests", absorbed)
		if err != nil {
			t.Fatal(err)
		}
		remove(t, app, kept)
		if err := app.Delete(second); err != nil {
			t.Fatalf("delete the absorbed one: %v", err)
		}
		if into, _, _ := read(t, app, inner); into != "" {
			t.Errorf("the socialize request is behind %q, which is gone", into)
		}
	})

	// The same, the other way round: the first delete has moved the second behind the kept one.
	t.Run("both that were behind it go", func(t *testing.T) {
		app := newApp(t)
		second, err := app.FindRecordById("bunk_requests", inner)
		if err != nil {
			t.Fatal(err)
		}
		remove(t, app, absorbed)
		if err := app.Delete(second); err != nil {
			t.Fatalf("delete the inner one: %v", err)
		}
		if _, fields, from := read(t, app, kept); !slices.Equal(fields, []string{"bunk_request_form"}) || len(from) != 0 {
			t.Errorf("the kept request says it came from %v and holds %v, want the form alone", fields, from)
		}
	})

	t.Run("one nobody merged", func(t *testing.T) {
		app := newApp(t)
		saveMergeable(t, app, "plainrequest001", "bunking_notes", []string{"bunking_notes"}, "")
		remove(t, app, "plainrequest001")
		if _, fields, _ := read(t, app, kept); len(fields) != 3 {
			t.Errorf("the kept request changed: %v", fields)
		}
	})
}

// A request the processor made of several answers gives back what it took from the one that goes, also
// when it is itself behind another. test_one_request_comes_apart.py does the same with real runs.
func TestDeletingAJoinedRequestTakesItsPartBack(t *testing.T) {
	const top, middle, gone = "toprequest00001", "middlerequest01", "gonerequest0001"
	source := func(field string, confidence float64) map[string]any {
		return map[string]any{"source_field": field, "confidence_score": confidence}
	}
	all := []any{source("bunk_request_form", 0.7), source("bunking_notes", 0.8), source("internal_notes", 0.9)}
	app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
	wireHooks(app)
	names := []string{"bunk_request_form", "bunking_notes", "internal_notes"}
	saveMergeable(t, app, top, names[0], names, "")
	saveMergeable(t, app, middle, names[1], names[1:], top)
	saveMergeable(t, app, gone, names[2], names[2:], middle)
	for id, metadata := range map[string]map[string]any{
		top: {
			"merged_sources": all, "parse_notes": "said there", "keywords_found": "kept",
			BeforeJoinKey: map[string]any{"added": map[string]any{
				"parse_notes": "internal_notes", "keywords_found": "bunking_notes",
			}},
		},
		middle: {"merged_sources": all[1:], "is_merged_duplicate": true},
		gone:   {},
	} {
		r, err := app.FindRecordById("bunk_requests", id)
		if err != nil {
			t.Fatal(err)
		}
		r.Set("metadata", metadata)
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
	}
	r, err := app.FindRecordById("bunk_requests", gone)
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Delete(r); err != nil {
		t.Fatal(err)
	}

	stored := func(id string) (fields []string, metadata map[string]any) {
		r, err := app.FindRecordById("bunk_requests", id)
		if err != nil {
			t.Fatal(err)
		}
		if err := r.UnmarshalJSONField("metadata", &metadata); err != nil {
			t.Fatal(err)
		}
		return sourceFields(r), metadata
	}
	if fields, metadata := stored(middle); len(fields) != 1 || len(metadata) != 0 {
		t.Errorf("the one it was behind is %v with %v, want only its own answer and no trace of a join", fields, metadata)
	}
	fields, metadata := stored(top)
	if !slices.Equal(fields, names[:2]) {
		t.Errorf("the top one still counts %v", fields)
	}
	if sources, _ := metadata["merged_sources"].([]any); len(sources) != 2 {
		t.Errorf("the top one still lists %v", metadata["merged_sources"])
	}
	if metadata["parse_notes"] != nil || metadata["keywords_found"] != "kept" {
		t.Errorf("it keeps %v, want only what the staying answer brought", metadata)
	}
}
