package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
)

// Season record (#3048): a session carries its own price. These tests RUN the migration against a hand-built
// camp_sessions collection and check the three fields it adds, then that down removes exactly those three.

var sessionPriceFields = []string{"price", "family_rate_standard", "family_rate_infant"}

func loadCampSessionsPricesMigration(t *testing.T, app core.App) *core.Migration {
	t.Helper()
	return loadCampSessionsMigration(t, app, "camp_sessions_prices")
}

// loadCampSessionsMigration registers the one migration file with this name and gives it back.
func loadCampSessionsMigration(t *testing.T, app core.App, name string) *core.Migration {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_" + name + ".js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_%s.js, got %v (err %v)", name, matches, err)
	}
	content, err := os.ReadFile(matches[0])
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, filepath.Base(matches[0])), content, 0o600); err != nil {
		t.Fatal(err)
	}
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: dir, HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register migration: %v", err)
	}
	items := core.AppMigrations.Items()
	if len(items) != 1 {
		t.Fatalf("want 1 registered migration, got %d", len(items))
	}
	return items[0]
}

func newCampSessionsApp(t *testing.T) core.App {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	col := core.NewBaseCollection("camp_sessions")
	col.Fields.Add(&core.NumberField{Name: "cm_id"}, &core.TextField{Name: "name"})
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}
	return app
}

func TestCampSessionsPricesUpAddsOptionalMinZeroNumbers(t *testing.T) {
	app := newCampSessionsApp(t)
	m := loadCampSessionsPricesMigration(t, app)
	if err := m.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	col, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range sessionPriceFields {
		f, ok := col.Fields.GetByName(name).(*core.NumberField)
		if !ok {
			t.Fatalf("%s: want a number field, got %T", name, col.Fields.GetByName(name))
		}
		if f.Required {
			t.Errorf("%s must be optional (blank means no price)", name)
		}
		if f.OnlyInt {
			t.Errorf("%s must allow cents", name)
		}
		if f.Min == nil || *f.Min != 0 {
			t.Errorf("%s: want min 0, got %v", name, f.Min)
		}
		if f.Max != nil {
			t.Errorf("%s: want no max, got %v", name, *f.Max)
		}
	}
}

func TestCampSessionsPricesDownRemovesExactlyTheThree(t *testing.T) {
	app := newCampSessionsApp(t)
	m := loadCampSessionsPricesMigration(t, app)
	if err := m.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	if err := m.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	col, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range sessionPriceFields {
		if col.Fields.GetByName(name) != nil {
			t.Errorf("%s should be gone after down", name)
		}
	}
	for _, name := range []string{"cm_id", "name"} {
		if col.Fields.GetByName(name) == nil {
			t.Errorf("down removed %s, which it must not touch", name)
		}
	}
}
