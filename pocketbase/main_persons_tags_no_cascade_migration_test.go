//go:build !race

package main

import (
	"reflect"
	"testing"
)

// Excluded under -race for the reason main_permission_names_migration_test.go gives.
const personsTagsNoCascadeMigration = "1500000302_persons_tags_no_cascade.js"

// One setting of one field changes: every other setting of the people table, and every stored row,
// the tags on people included, is as it was. The way back restores the setting.
func TestPersonsTagsMigrationTurnsOffTheCascadeAndNothingElse(t *testing.T) {
	app := newAppMigratedBefore(t, personsTagsNoCascadeMigration)
	alumni := saveNew(t, app, "person_tag_defs", map[string]any{"name": "Alumni"})
	volunteer := saveNew(t, app, "person_tag_defs", map[string]any{"name": "Volunteer"})
	for i, tags := range [][]string{{alumni.Id}, {alumni.Id, volunteer.Id}, {}} {
		saveNew(t, app, "persons", map[string]any{
			"cm_id": 9400001 + i, "first_name": "Emma", "last_name": "Johnson", "year": 2026, "tags": tags,
		})
	}

	settings, before := schemaOf(t, app, "persons")
	_, after := schemaOf(t, app, "persons")
	tags, ok := after["tags"].(map[string]any)
	if !ok || tags["cascadeDelete"] != true || tags["maxSelect"] != float64(999) || tags["required"] != false {
		t.Fatalf("tags before = %v, want a cascading, optional list of up to 999", after["tags"])
	}
	tags["cascadeDelete"] = false
	rows := storedTables(t, app, "")

	check := func(step string, want map[string]any) {
		t.Helper()
		gotSettings, got := schemaOf(t, app, "persons")
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s: fields\n%v\nwant\n%v", step, got, want)
		}
		if !reflect.DeepEqual(gotSettings, settings) {
			t.Errorf("%s: the table says\n%v\nwant\n%v", step, gotSettings, settings)
		}
		if !reflect.DeepEqual(storedTables(t, app, ""), rows) {
			t.Errorf("%s: a stored row changed", step)
		}
	}
	migration := migrationNamed(t, app, personsTagsNoCascadeMigration)
	for _, step := range []string{"first run", "run again"} {
		if err := migration.Up(app); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
		check(step, after)
	}
	if err := migration.Down(app); err != nil {
		t.Fatalf("way back: %v", err)
	}
	check("way back", before)
}
