package lineage

import (
	"bytes"
	"log/slog"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// newLineageApp is a test app with the session_lineages collection, built to mirror
// migration 1500000273 field for field (JS migrations do not run under NewTestApp). If
// the migration changes, change this with it: the reconcile tests are only as faithful
// as this copy.
func newLineageApp(t testing.TB) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("new test app: %v", err)
	}
	t.Cleanup(app.Cleanup)

	col := core.NewBaseCollection("session_lineages")
	authed := `@request.auth.id != ""`
	col.ListRule = &authed
	col.ViewRule = &authed
	col.Fields.Add(
		&core.NumberField{Name: "year", Required: true, Min: floatPtr(2000), Max: floatPtr(2100), OnlyInt: true},
		&core.NumberField{Name: "session_cm_id", Required: true, Min: floatPtr(1), OnlyInt: true},
		&core.TextField{
			Name: "lineage_key", Required: true, Presentable: true, Min: 1, Max: 64,
			Pattern: "^[A-Z][A-Z0-9]*:[A-Za-z0-9-]+$",
		},
		&core.SelectField{
			Name: "role", Required: true, MaxSelect: 1,
			Values: []string{"member", "part", "placeholder", "duplicate"},
		},
		&core.NumberField{Name: "lineage_season", OnlyInt: true},
		&core.TextField{Name: "note", Max: 500},
		&core.TextField{Name: "reviewed_name", Max: 200},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	col.AddIndex("idx_session_lineages_year_cm", true, "`year`, `session_cm_id`", "")
	if err := app.Save(col); err != nil {
		t.Fatalf("save session_lineages: %v", err)
	}
	return app
}

func floatPtr(f float64) *float64 { return &f }

// seedRow writes one row straight to the collection, bypassing Reconcile.
func seedRow(t testing.TB, app core.App, r *Row) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("session_lineages")
	if err != nil {
		t.Fatal(err)
	}
	rec := core.NewRecord(col)
	setRow(rec, r)
	if err := app.Save(rec); err != nil {
		t.Fatalf("seed row: %v", err)
	}
}

// tableRows reads the table back as Rows (stored 0 lineage_season reads as nil).
func tableRows(t *testing.T, app core.App) map[[2]int]Row {
	t.Helper()
	recs, err := app.FindAllRecords("session_lineages")
	if err != nil {
		t.Fatal(err)
	}
	out := map[[2]int]Row{}
	for _, rec := range recs {
		r := rowFromRecord(rec)
		out[[2]int{r.Year, r.SessionCMID}] = r
	}
	return out
}

func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	buf := &bytes.Buffer{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return buf
}
