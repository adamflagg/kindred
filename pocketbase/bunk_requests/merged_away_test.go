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
