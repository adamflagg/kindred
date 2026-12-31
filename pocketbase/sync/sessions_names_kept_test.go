package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// The sessions sync reads its rows before it asks CampMinder. A short name staff type in between must not be written
// back to what the row held when it was read.
func TestASessionsSyncKeepsANameTypedWhileItRuns(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	sessions, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	sessions.Fields.Add(&core.TextField{Name: "short_name"})
	if err = app.Save(sessions); err != nil {
		t.Fatal(err)
	}
	addSession(t, app, 1001, "Family Camp 2: Spring Weekend", "family", "", "", 2027)

	s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
	existing, err := s.PreloadRecords("camp_sessions", "year = 2027", func(r *core.Record) (any, bool) {
		return r.GetInt("cm_id"), true
	})
	if err != nil {
		t.Fatalf("preload: %v", err)
	}
	typed := findByCMID(t, app, "camp_sessions", 1001, 2027)
	typed.Set("short_name", "Family Camp 2")
	if err := app.Save(typed); err != nil {
		t.Fatal(err)
	}

	renamed := map[string]any{"cm_id": 1001, "name": "Family Camp 2: Fall Weekend", "year": 2027}
	if err := s.ProcessSimpleRecord("camp_sessions", 1001, renamed, existing, sessionCompareFields); err != nil {
		t.Fatal(err)
	}
	got := findByCMID(t, app, "camp_sessions", 1001, 2027)
	if got.GetString("name") != "Family Camp 2: Fall Weekend" {
		t.Errorf("name = %q, want CampMinder's new one", got.GetString("name"))
	}
	if got.GetString("short_name") != "Family Camp 2" {
		t.Errorf("short_name = %q, want the one staff typed", got.GetString("short_name"))
	}
}
