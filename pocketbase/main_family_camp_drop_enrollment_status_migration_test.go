package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
)

// family_camp_* keep one row per family per year, and nothing read their enrollment_status
// (kindred#2561, owner ruling 2026-12-23). These tests RUN the migration that added the column and the
// one that drops it over hand-built tables holding a row each.

const familyCampEnrollmentStatusField = "enrollment_status"

var familyCampDerivedTables = []string{"family_camp_adults", "family_camp_registrations", "family_camp_medical"}

// familyCampEnrollmentStatusMigrations returns the migration that added the column and the one that drops it.
func familyCampEnrollmentStatusMigrations(t *testing.T, app core.App) (add, drop *core.Migration) {
	t.Helper()
	dir := t.TempDir()
	for _, pattern := range []string{"*_family_camp_enrollment_status.js", "*_family_camp_drop_enrollment_status.js"} {
		matches, err := filepath.Glob("pb_migrations/" + pattern)
		if err != nil || len(matches) != 1 {
			t.Fatalf("want exactly one pb_migrations/%s, got %v (err %v)", pattern, matches, err)
		}
		content, err := os.ReadFile(matches[0])
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, filepath.Base(matches[0])), content, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: dir, HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register migrations: %v", err)
	}
	items := core.AppMigrations.Items()
	if len(items) != 2 {
		t.Fatalf("want 2 registered migrations, got %d", len(items))
	}
	return items[0], items[1]
}

// newFamilyCampTablesApp builds the three tables with the unique index each keeps, runs the migration that
// added the column, and writes one row a table with the column filled.
func newFamilyCampTablesApp(t *testing.T) (app core.App, drop *core.Migration) {
	t.Helper()
	testApp, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(testApp.Cleanup)
	for _, name := range familyCampDerivedTables {
		col := core.NewBaseCollection(name)
		col.Fields.Add(&core.TextField{Name: "household"}, &core.NumberField{Name: "year"},
			&core.TextField{Name: "answer"})
		col.AddIndex("idx_"+name+"_unique", true, "household, year", "")
		if err := testApp.Save(col); err != nil {
			t.Fatal(err)
		}
	}
	add, drop := familyCampEnrollmentStatusMigrations(t, testApp)
	if err := add.Up(testApp); err != nil {
		t.Fatalf("up %s: %v", add.File, err)
	}
	for _, name := range familyCampDerivedTables {
		col, err := testApp.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		row := core.NewRecord(col)
		row.Set("household", "hh_001")
		row.Set("year", 2026)
		row.Set("answer", "Friday around 4pm")
		row.Set(familyCampEnrollmentStatusField, "enrolled")
		if err := testApp.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	return testApp, drop
}

func TestFamilyCampDropEnrollmentStatusKeepsEveryRow(t *testing.T) {
	app, drop := newFamilyCampTablesApp(t)
	if err := drop.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	for _, name := range familyCampDerivedTables {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		if col.Fields.GetByName(familyCampEnrollmentStatusField) != nil {
			t.Errorf("%s still has %s", name, familyCampEnrollmentStatusField)
		}
		if col.GetIndex("idx_"+name+"_unique") == "" {
			t.Errorf("%s lost its one-row-per-family-per-year index", name)
		}
		rows, err := app.FindAllRecords(name)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].GetString("household") != "hh_001" || rows[0].GetInt("year") != 2026 ||
			rows[0].GetString("answer") != "Friday around 4pm" {
			t.Errorf("%s rows changed: %v", name, rows)
		}
	}
}

// The values are not restored: they were worked out from enrollments, which still hold them.
func TestFamilyCampDropEnrollmentStatusDownRestoresTheColumn(t *testing.T) {
	app, drop := newFamilyCampTablesApp(t)
	before := map[string]core.TextField{}
	for _, name := range familyCampDerivedTables {
		before[name] = familyCampEnrollmentStatusDefinition(t, app, name)
	}
	if err := drop.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	if err := drop.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	for _, name := range familyCampDerivedTables {
		if got := familyCampEnrollmentStatusDefinition(t, app, name); got != before[name] {
			t.Errorf("%s: down gives %+v, want %+v", name, got, before[name])
		}
	}
}

// familyCampEnrollmentStatusDefinition is the column as the table declares it, without its generated id.
func familyCampEnrollmentStatusDefinition(t *testing.T, app core.App, table string) core.TextField {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(table)
	if err != nil {
		t.Fatal(err)
	}
	field, ok := col.Fields.GetByName(familyCampEnrollmentStatusField).(*core.TextField)
	if !ok {
		t.Fatalf("%s.%s: want a text field, got %T", table, familyCampEnrollmentStatusField,
			col.Fields.GetByName(familyCampEnrollmentStatusField))
	}
	definition := *field
	definition.Id = ""
	return definition
}
