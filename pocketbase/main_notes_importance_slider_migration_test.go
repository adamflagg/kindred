package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"
)

// Summer Setup draws each setting as its row's metadata says. The settings seed drew any setting that
// starts at 0 or 1 as an on/off switch, so the weights of bunking notes and internal notes, which run
// from 0.5 to 3, became switches. These tests RUN the seed and the repair.

const (
	notesSliderMigration = "*_notes_importance_slider.js"
	drawnToggle          = "toggle"
	drawnSlider          = "slider"
)

// sourceImportanceSlider is how every weight of a request source is drawn.
func sourceImportanceSlider() map[string]any {
	return map[string]any{"min": 0.5, "max": 3.0, "step": 0.1, "showValue": true}
}

// configAppWithSeed runs the settings seed on an empty app.
func configAppWithSeed(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	if err := loadOneMigration(t, app, "1500000011_config.js").Up(app); err != nil {
		t.Fatalf("seed: %v", err)
	}
	return app
}

func loadOneMigration(t *testing.T, app *tests.TestApp, pattern string) *core.Migration {
	t.Helper()
	matches, err := filepath.Glob(filepath.Join("pb_migrations", pattern))
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/%s, got %v (err %v)", pattern, matches, err)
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

func sourceMultiplierRow(t *testing.T, app *tests.TestApp, key string) (row *core.Record, metadata map[string]any) {
	t.Helper()
	var err error
	row, err = app.FindFirstRecordByFilter("config",
		"category = 'objective' && subcategory = 'source_multipliers' && config_key = {:key}",
		map[string]any{"key": key})
	if err != nil {
		t.Fatalf("find %s: %v", key, err)
	}
	return row, configMetadata(t, row)
}

func configMetadata(t *testing.T, row *core.Record) map[string]any {
	t.Helper()
	metadata := map[string]any{}
	if err := json.Unmarshal([]byte(row.GetString("metadata")), &metadata); err != nil {
		t.Fatalf("metadata of %s: %v", row.GetString("config_key"), err)
	}
	return metadata
}

// drawAs stores a row as an existing database has it: this value, this default, this drawing.
func drawAs(t *testing.T, app *tests.TestApp, key string, value, defaultValue any, component string,
	cfg map[string]any,
) {
	t.Helper()
	row, metadata := sourceMultiplierRow(t, app, key)
	metadata["default_value"] = defaultValue
	metadata["component_type"] = component
	metadata["component_config"] = cfg
	row.Set("metadata", metadata)
	row.Set("value", value)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
}

func wantDrawn(t *testing.T, app *tests.TestApp, key, component string, cfg map[string]any) {
	t.Helper()
	_, metadata := sourceMultiplierRow(t, app, key)
	if metadata["component_type"] != component || !reflect.DeepEqual(metadata["component_config"], cfg) {
		t.Errorf("%s is drawn as %v %v, want %s %v",
			key, metadata["component_type"], metadata["component_config"], component, cfg)
	}
}

func TestConfigSeedDrawsOnlyOnOffSettingsAsSwitches(t *testing.T) {
	app := configAppWithSeed(t)
	for _, key := range []string{
		"share_bunk_with", "do_not_share_with", "bunking_notes", "internal_notes", "socialize_preference",
	} {
		wantDrawn(t, app, key, drawnSlider, sourceImportanceSlider())
	}

	rows, err := app.FindAllRecords("config")
	if err != nil {
		t.Fatal(err)
	}
	switches := map[string]bool{}
	for _, row := range rows {
		metadata := configMetadata(t, row)
		if metadata["component_type"] != drawnToggle {
			continue
		}
		switches[row.GetString("subcategory")+"."+row.GetString("config_key")] = true
		if highest, ranged := metadata["max_value"]; ranged && (highest != 1.0 || metadata["min_value"] != 0.0) {
			t.Errorf("%s runs from %v to %v but is drawn as a switch",
				row.GetString("config_key"), metadata["min_value"], highest)
		}
	}
	for _, key := range []string{"level_progression.no_regression", ".auto_apply_enabled", ".enabled"} {
		if !switches[key] {
			t.Errorf("%q is an on/off setting and must stay a switch", key)
		}
	}
}

func TestNotesImportanceSliderMigrationUpAndDown(t *testing.T) {
	app := configAppWithSeed(t)
	// A tuned weight and one a click on the switch turned to 0: both values are staff's, not ours.
	drawAs(t, app, "bunking_notes", 2.5, 1, drawnToggle, map[string]any{})
	drawAs(t, app, "internal_notes", 0, 1, drawnToggle, map[string]any{})
	m := loadOneMigration(t, app, notesSliderMigration)

	wantValues := func(when string) {
		t.Helper()
		for key, want := range map[string]string{"bunking_notes": "2.5", "internal_notes": "0"} {
			row, metadata := sourceMultiplierRow(t, app, key)
			if got := row.GetString("value"); got != want {
				t.Errorf("%s: value of %s = %s, want %s", when, key, got, want)
			}
			if metadata["friendly_name"] == nil || metadata["default_value"] != 1.0 || metadata["max_value"] != 3.0 {
				t.Errorf("%s: %s lost other metadata: %v", when, key, metadata)
			}
		}
	}

	for _, when := range []string{"up", "up again"} {
		if err := m.Up(app); err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		wantDrawn(t, app, "bunking_notes", drawnSlider, sourceImportanceSlider())
		wantDrawn(t, app, "internal_notes", drawnSlider, sourceImportanceSlider())
		wantValues(when)
	}
	if err := m.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	wantDrawn(t, app, "bunking_notes", drawnToggle, map[string]any{})
	wantDrawn(t, app, "internal_notes", drawnToggle, map[string]any{})
	wantValues("down")
}

// An older database seeded internal notes at 0.8, so it has been a slider all along: neither
// direction may touch it.
func TestNotesImportanceSliderMigrationLeavesASliderAlone(t *testing.T) {
	app := configAppWithSeed(t)
	own := map[string]any{"min": 0.5, "max": 3.0, "step": 0.05, "showValue": true}
	drawAs(t, app, "internal_notes", 1, 0.8, drawnSlider, own)
	m := loadOneMigration(t, app, notesSliderMigration)
	if err := m.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	wantDrawn(t, app, "internal_notes", drawnSlider, own)
	if err := m.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	wantDrawn(t, app, "internal_notes", drawnSlider, own)
}

func TestNotesImportanceSliderMigrationWithoutTheRows(t *testing.T) {
	app := configAppWithSeed(t)
	for _, key := range []string{"bunking_notes", "internal_notes"} {
		row, _ := sourceMultiplierRow(t, app, key)
		if err := app.Delete(row); err != nil {
			t.Fatal(err)
		}
	}
	m := loadOneMigration(t, app, notesSliderMigration)
	if err := m.Up(app); err != nil {
		t.Errorf("up without the rows: %v", err)
	}
	if err := m.Down(app); err != nil {
		t.Errorf("down without the rows: %v", err)
	}
}
