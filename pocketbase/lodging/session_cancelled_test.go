package lodging

import (
	"errors"
	"maps"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// buildCancelledSchema is the two tables a weekend's mark is in until the pages read camp_sessions alone.
func buildCancelledSchema(t *testing.T, app core.App) {
	t.Helper()
	sessions := core.NewBaseCollection("camp_sessions")
	sessions.Fields.Add(&core.NumberField{Name: "cm_id"}, &core.NumberField{Name: "year"},
		&core.NumberField{Name: "parent_id"}, &core.TextField{Name: "session_type"}, &core.DateField{Name: "cancelled_at"})
	status := core.NewBaseCollection("lodging_session_status")
	status.Fields.Add(&core.NumberField{Name: "session_cm_id"}, &core.NumberField{Name: "year"},
		&core.TextField{Name: "status"},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
	for _, c := range []*core.Collection{sessions, status} {
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
	}
	for _, s := range []map[string]any{
		{"cm_id": 1001, "year": 2026, "session_type": "family"},
		{"cm_id": 1002, "year": 2026, "session_type": "family_adult", "parent_id": 1001},
		{"cm_id": 1003, "year": 2026, "session_type": "family"},
		{"cm_id": 1001, "year": 2027, "session_type": "family"},
		{"cm_id": 1002, "year": 2027, "session_type": "family_adult", "parent_id": 1001},
		{"cm_id": 1006, "year": 2026, "session_type": "main"},
		{"cm_id": 1007, "year": 2026, "session_type": "ag", "parent_id": 1006},
		{"cm_id": 1008, "year": 2026, "session_type": "embedded", "parent_id": 1006},
		{"cm_id": 1009, "year": 2026, "session_type": "family_adult", "parent_id": 9999},
	} {
		saveCancelledRow(t, app, "camp_sessions", s)
	}
}

func saveCancelledRow(t *testing.T, app core.App, collection string, values map[string]any) *core.Record {
	t.Helper()
	r := core.NewRecord(mustCollection(t, app, collection))
	r.Load(values)
	if err := app.Save(r); err != nil {
		t.Fatalf("save %s: %v", collection, err)
	}
	return r
}

// cancelWeekend is what the panel's Cancel writes for a weekend of 2026.
func cancelWeekend(t *testing.T, app core.App, cmID int) *core.Record {
	t.Helper()
	return saveCancelledRow(t, app, "lodging_session_status",
		map[string]any{"session_cm_id": cmID, "year": 2026, "status": "cancelled"})
}

// marked is every session that carries the mark, as year*10000+cm_id, with its date.
func marked(t *testing.T, app core.App) map[int]string {
	t.Helper()
	rows, err := app.FindRecordsByFilter("camp_sessions", "cancelled_at != ''", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	out := map[int]string{}
	for _, r := range rows {
		out[r.GetInt("year")*10000+r.GetInt("cm_id")] = r.GetString("cancelled_at")
	}
	return out
}

// Weekend > Setup's Cancel and Reinstate write lodging_session_status. Each of those writes sets the mark on the
// session with it, and on the sessions that take its answer.
func TestTodaysCancelPanelSetsTheMark(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "buildCancelledSchema", buildCancelledSchema)
	t.Cleanup(app.Cleanup)
	wireHooks(app)
	expect := func(step string, want map[int]string) {
		t.Helper()
		if got := marked(t, app); !maps.Equal(got, want) {
			t.Errorf("%s: marked = %v, want %v", step, got, want)
		}
	}

	row := cancelWeekend(t, app, 1001)
	at := row.GetString("updated")
	if at == "" {
		t.Fatal("the status row has no date")
	}
	expect("cancel", map[int]string{20261001: at, 20261002: at})

	row.Set("status", "active")
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	expect("set to active", map[int]string{})

	row.Set("status", "cancelled")
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	at = row.GetString("updated")
	expect("cancelled again", map[int]string{20261001: at, 20261002: at})

	if err := app.Delete(row); err != nil {
		t.Fatal(err)
	}
	expect("reinstate", map[int]string{})

	main := cancelWeekend(t, app, 1006)
	expect("a main session, with its all-gender one and without its embedded one",
		map[int]string{20261006: main.GetString("updated"), 20261007: main.GetString("updated")})

	// By itself an Adult Registration takes its weekend's answer; one whose weekend is not stored has its own.
	cancelWeekend(t, app, 1002)
	alone := cancelWeekend(t, app, 1009)
	expect("Adult Registrations by themselves", map[int]string{
		20261006: main.GetString("updated"), 20261007: main.GetString("updated"), 20261009: alone.GetString("updated"),
	})
}

// The audit log runs a page's write in a transaction: when that is undone, the mark is too.
func TestTheMarkIsUndoneWithTheStatusItCameFrom(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "buildCancelledSchema", buildCancelledSchema)
	t.Cleanup(app.Cleanup)
	wireHooks(app)
	errUndo := errors.New("undo")
	err := app.RunInTransaction(func(tx core.App) error {
		cancelWeekend(t, tx, 1003)
		if len(marked(t, tx)) != 1 {
			t.Error("the mark is not set inside the transaction")
		}
		return errUndo
	})
	if !errors.Is(err, errUndo) {
		t.Fatalf("transaction: %v", err)
	}
	if got := marked(t, app); len(got) != 0 {
		t.Errorf("marked = %v after the undo, want none", got)
	}
}
