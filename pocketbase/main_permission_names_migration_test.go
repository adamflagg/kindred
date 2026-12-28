//go:build !race

package main

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
)

// Needs newMigratedTestApp, which replays every JS migration and so is excluded under -race
// (see main_anonymous_access_test.go); CI runs this in the "Migrated-schema tests (no race
// detector)" step.
const permissionNamesMigration = "1500000294_permission_names.js"

// migrationNamed is one file of pb_migrations, to run up and down by itself.
func migrationNamed(t *testing.T, app core.App, file string) *core.Migration {
	t.Helper()
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: "pb_migrations", HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register jsvm migrations: %v", err)
	}
	for _, m := range core.AppMigrations.Items() {
		if filepath.Base(m.File) == file {
			return m
		}
	}
	t.Fatalf("%s is not among the registered migrations", file)
	return nil
}

func savePermissionWording(t *testing.T, app core.App, values map[string]any) (*core.Record, error) {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId("permission_descriptions")
	if err != nil {
		t.Fatal(err)
	}
	record := core.NewRecord(collection)
	record.Load(values)
	return record, app.Save(record) //nolint:wrapcheck // the tests read the refusal itself
}

// An admin's own words are in this table on production, so the change must leave every one of them
// as it was: here, one description as long as the field allows, written before the change.
func TestPermissionNamesMigrationKeepsEveryDescription(t *testing.T) {
	app := newMigratedTestApp(t)
	migration := migrationNamed(t, app, permissionNamesMigration)
	if err := migration.Down(app); err != nil {
		t.Fatalf("back to the old table: %v", err)
	}
	words, base := strings.Repeat("Who sees what.", 142), "See and edit the geographic data."
	old, err := savePermissionWording(t, app, map[string]any{
		"codename": "metrics.geo", "description": words, "base_description": base,
	})
	if err != nil {
		t.Fatalf("a row in the old table: %v", err)
	}

	for _, run := range []string{"first", "second"} { // a renumbered file runs again
		if err = migration.Up(app); err != nil {
			t.Fatalf("%s run: %v", run, err)
		}
		row, findErr := app.FindRecordById("permission_descriptions", old.Id)
		if findErr != nil {
			t.Fatalf("%s run: the row is gone: %v", run, findErr)
		}
		want := map[string]string{
			"codename": "metrics.geo", "description": words, "base_description": base,
			"name": "", "base_name": "",
		}
		for field, value := range want {
			if got := row.GetString(field); got != value {
				t.Errorf("%s run: %s = %q, want %q", run, field, got, value)
			}
		}
		for _, field := range []string{"created", "updated"} {
			if got, kept := row.GetString(field), old.GetString(field); got != kept {
				t.Errorf("%s run: %s = %q, want %q", run, field, got, kept)
			}
		}
	}
}

func TestPermissionNameCanChangeAloneAndIsHeldByOnePermission(t *testing.T) {
	app := newMigratedTestApp(t)
	save := func(codename, name string) error {
		_, err := savePermissionWording(t, app, map[string]any{"codename": codename, "name": name, "base_name": "Default"})
		return err
	}
	if err := save("financial_aid.view", strings.Repeat("é", 40)); err != nil {
		t.Errorf("a name of 40 letters, with no description: %v", err)
	}
	if err := save("metrics.geo", strings.Repeat("a", 41)); err == nil {
		t.Error("a name of 41 letters was saved")
	}
	if err := save("metrics.geo", "Maps"); err != nil {
		t.Errorf("a name: %v", err)
	}
	if err := save("sheets.export", "maps"); err == nil {
		t.Error("two permissions share a name")
	}
	// A reworded description alone leaves the name blank, and any number of rows may.
	for _, codename := range []string{"staff.hiring", "users.manage"} {
		if err := save(codename, ""); err != nil {
			t.Errorf("a second row with no name (%s): %v", codename, err)
		}
	}
}
