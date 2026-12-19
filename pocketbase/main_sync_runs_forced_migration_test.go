package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
)

// sync_runs.forced marks a process_requests run an admin forced (a rebuild that undoes staff
// corrections). These tests RUN the migration's up/down against a small hand-built sync_runs.

func TestSyncRunsForcedMigrationUpAndDown(t *testing.T) {
	matches, err := filepath.Glob("pb_migrations/*_sync_runs_forced.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_sync_runs_forced.js, got %v (err %v)", matches, err)
	}
	content, err := os.ReadFile(matches[0])
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, filepath.Base(matches[0])), content, 0o600); err != nil {
		t.Fatal(err)
	}

	app, appErr := testapp.NewTestApp()
	if appErr != nil {
		t.Fatalf("NewTestApp: %v", appErr)
	}
	t.Cleanup(app.Cleanup)
	col := core.NewBaseCollection("sync_runs")
	col.Fields.Add(&core.TextField{Name: "service"}, &core.BoolField{Name: "dry_run"})
	if saveErr := app.Save(col); saveErr != nil {
		t.Fatal(saveErr)
	}

	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if regErr := jsvm.Register(app, jsvm.Config{MigrationsDir: dir, HooksDir: t.TempDir()}); regErr != nil {
		t.Fatalf("register migration: %v", regErr)
	}
	items := core.AppMigrations.Items()
	if len(items) != 1 {
		t.Fatalf("want 1 registered migration, got %d", len(items))
	}

	hasForced := func() *core.BoolField {
		c, err := app.FindCollectionByNameOrId("sync_runs")
		if err != nil {
			t.Fatal(err)
		}
		f, _ := c.Fields.GetByName("forced").(*core.BoolField)
		return f
	}
	if hasForced() != nil {
		t.Fatal("precondition: forced must not exist yet")
	}
	if err := items[0].Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	if hasForced() == nil {
		t.Fatal("up must add the forced bool field")
	}
	if err := items[0].Up(app); err != nil {
		t.Fatalf("up must be idempotent: %v", err)
	}
	if err := items[0].Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	if hasForced() != nil {
		t.Fatal("down must remove the forced field")
	}
}
