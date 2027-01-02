package bunkrequests

import (
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The Requests page says since when a request stands as it does. `updated` moves with every save, so the day its
// status last changed is kept with it, whoever changed it.
func TestStatusChangeKeepsItsDay(t *testing.T) {
	const earlier = "2026-05-14T18:00:00Z"
	for _, tc := range []struct {
		name   string
		stored map[string]any
		change func(r *core.Record)
		moved  bool
		want   string // when not moved
	}{
		{
			name: "another status", stored: map[string]any{"merged_from": []string{"abc"}},
			change: func(r *core.Record) { r.Set("status", "resolved") }, moved: true,
		},
		{
			name: "another status again", stored: map[string]any{StatusDayKey: earlier, "merged_from": []string{"abc"}},
			change: func(r *core.Record) { r.Set("status", "resolved") }, moved: true,
		},
		{
			name: "a writer that put its own metadata in the same save", stored: map[string]any{StatusDayKey: earlier},
			change: func(r *core.Record) {
				r.Set("status", "resolved")
				r.Set("metadata", map[string]any{"merged_from": []string{"abc"}})
			}, moved: true,
		},
		{
			name: "something else", stored: map[string]any{StatusDayKey: earlier, "merged_from": []string{"abc"}},
			change: func(r *core.Record) { r.Set("is_reciprocal", true) }, want: earlier,
		},
		{
			name: "a writer that put its own metadata and left the status", stored: map[string]any{StatusDayKey: earlier},
			change: func(r *core.Record) { r.Set("metadata", map[string]any{"merged_from": []string{"abc"}}) }, want: earlier,
		},
		{
			name: "something else, never changed before", stored: map[string]any{"merged_from": []string{"abc"}},
			change: func(r *core.Record) { r.Set("is_reciprocal", true) },
		},
		{
			name:   "staff undo a step",
			stored: map[string]any{StatusDayKey: "2026-06-01T18:00:00Z", "merged_from": []string{"abc"}},
			change: func(r *core.Record) {
				r.Set("status", "resolved")
				r.Set("metadata", map[string]any{
					StatusDayKey: "2026-06-01T18:00:00Z", StatusPutBackKey: earlier, "merged_from": []string{"abc"},
				})
			}, want: earlier,
		},
		{
			name: "staff undo the first step", stored: map[string]any{StatusDayKey: earlier, "merged_from": []string{"abc"}},
			change: func(r *core.Record) {
				r.Set("status", "resolved")
				r.Set("metadata", map[string]any{StatusDayKey: earlier, StatusPutBackKey: "", "merged_from": []string{"abc"}})
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testapp.FromTemplate(testing.TB(t), "setupStaffWritableRequests", setupStaffWritableRequests)
			defer app.Cleanup()
			wireHooks(app)
			saveSetAsideRequest(t, app, tc.stored)
			r, err := app.FindRecordById("bunk_requests", movedRequestID)
			if err != nil {
				t.Fatalf("find: %v", err)
			}
			tc.change(r)
			if err = app.Save(r); err != nil {
				t.Fatalf("save: %v", err)
			}
			got, err := app.FindRecordById("bunk_requests", movedRequestID)
			if err != nil {
				t.Fatalf("reload: %v", err)
			}
			metadata := map[string]any{}
			if err = got.UnmarshalJSONField("metadata", &metadata); err != nil {
				t.Fatalf("metadata: %v", err)
			}
			if metadata["merged_from"] == nil {
				t.Errorf("metadata = %v, lost what else was noted", metadata)
			}
			if _, there := metadata[StatusPutBackKey]; there {
				t.Errorf("metadata = %v, want no %s left", metadata, StatusPutBackKey)
			}
			day, _ := metadata[StatusDayKey].(string)
			if !tc.moved {
				if day != tc.want {
					t.Errorf("%s = %q, want %q", StatusDayKey, day, tc.want)
				}
				return
			}
			at, err := time.Parse(time.RFC3339, day)
			if err != nil || time.Since(at) > time.Minute {
				t.Errorf("%s = %q, want now", StatusDayKey, day)
			}
		})
	}
}
