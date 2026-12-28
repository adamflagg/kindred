//go:build !race

package main

import (
	"encoding/json"
	"maps"
	"reflect"
	"slices"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Excluded under -race for the reason main_permission_names_migration_test.go gives.
const rolesDropIsSystemMigration = "1500000295_roles_drop_is_system.js"

// storedRows is every column of every row of a table as SQLite holds it, by record id.
func storedRows(t *testing.T, app core.App, table string) map[string]map[string]string {
	t.Helper()
	var rows []dbx.NullStringMap
	if err := app.DB().Select("*").From(table).All(&rows); err != nil {
		t.Fatalf("read %s: %v", table, err)
	}
	out := make(map[string]map[string]string, len(rows))
	for _, row := range rows {
		columns := make(map[string]string, len(row))
		for name, value := range row {
			columns[name] = value.String
		}
		out[columns["id"]] = columns
	}
	return out
}

// schemaOf is what the collection says about itself: its rules, indexes and fields by name.
func schemaOf(t *testing.T, app core.App, name string) (settings, fields map[string]any) {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId(name)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(collection)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &settings); err != nil {
		t.Fatal(err)
	}
	list, ok := settings["fields"].([]any)
	if !ok {
		t.Fatalf("%s has no field list", name)
	}
	fields = map[string]any{}
	for _, item := range list {
		field, isMap := item.(map[string]any)
		if !isMap {
			t.Fatalf("%s: field %v", name, item)
		}
		fields[field["name"].(string)] = field
	}
	delete(settings, "fields")
	delete(settings, "updated")
	return settings, fields
}

func saveNew(t *testing.T, app core.App, collection string, values map[string]any) *core.Record {
	t.Helper()
	c, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatal(err)
	}
	record := core.NewRecord(c)
	record.Load(values)
	if err = app.Save(record); err != nil {
		t.Fatalf("save a %s row: %v", collection, err)
	}
	return record
}

// The "system" mark goes and nothing else does: no role, no permission of a role, and nobody's roles.
// The old table is made by the migration's own way back, then holds roles with the mark and without.
func TestRolesDropIsSystemKeepsEveryRoleAndEverybodysRoles(t *testing.T) {
	app := newMigratedTestApp(t)
	migration := migrationNamed(t, app, rolesDropIsSystemMigration)
	if err := migration.Down(app); err != nil {
		t.Fatalf("back to the old table: %v", err)
	}
	unmarked := saveNew(t, app, "roles", map[string]any{
		"name": "Hiring Team", "slug": "hiring-team", "description": "Hires", "permissions": []string{"staff.hiring"},
		"is_system": false,
	})
	marked, err := app.FindFirstRecordByData("roles", "slug", "finance")
	if err != nil {
		t.Fatal(err)
	}
	if !marked.GetBool("is_system") || unmarked.GetBool("is_system") {
		t.Fatal("the old table should hold one role with the mark and one without")
	}
	holder := saveNew(t, app, "users", map[string]any{
		"email": "emma@example.com", "password": "password12345",
		"cached_permissions": []string{"metrics.financial", "staff.hiring"},
	})
	for _, role := range []*core.Record{marked, unmarked} {
		saveNew(t, app, "user_roles", map[string]any{"user": holder.Id, "role": role.Id})
	}

	tables := []string{"roles", "user_roles", "users"}
	want := map[string]map[string]map[string]string{}
	for _, table := range tables {
		want[table] = storedRows(t, app, table)
	}
	for _, row := range want["roles"] {
		delete(row, "is_system")
	}
	wantSettings, wantFields := schemaOf(t, app, "roles")
	delete(wantFields, "is_system")

	for _, run := range []string{"first", "second"} { // an older release forgets the file ran, so it runs again
		if err = migration.Up(app); err != nil {
			t.Fatalf("%s run: %v", run, err)
		}
		for _, table := range tables {
			if got := storedRows(t, app, table); !reflect.DeepEqual(got, want[table]) {
				t.Errorf("%s run: %s = %v, want %v", run, table, got, want[table])
			}
		}
		settings, fields := schemaOf(t, app, "roles")
		if !reflect.DeepEqual(settings, wantSettings) {
			t.Errorf("%s run: roles settings = %v, want %v", run, settings, wantSettings)
		}
		if !reflect.DeepEqual(fields, wantFields) {
			t.Errorf("%s run: roles fields = %v, want %v", run,
				slices.Sorted(maps.Keys(fields)), slices.Sorted(maps.Keys(wantFields)))
		}
	}
}

// 1500000185's way back deletes the Development role only while it carries the mark.
func TestRolesDropIsSystemWayBackMarksTheRolesTheMigrationsMade(t *testing.T) {
	app := newMigratedTestApp(t)
	saveNew(t, app, "roles", map[string]any{
		"name": "Hiring Team", "slug": "hiring-team", "permissions": []string{"staff.hiring"},
	})
	before := storedRows(t, app, "roles")
	if err := migrationNamed(t, app, rolesDropIsSystemMigration).Down(app); err != nil {
		t.Fatal(err)
	}

	marks := map[string]string{}
	after := storedRows(t, app, "roles")
	for _, row := range after {
		marks[row["slug"]] = row["is_system"]
		delete(row, "is_system")
	}
	want := map[string]string{
		"bunking-staff": "1", "registrar": "1", "finance": "1", "development": "1", "hiring-team": "0",
	}
	if !maps.Equal(marks, want) {
		t.Errorf("is_system by role = %v, want %v", marks, want)
	}
	if !reflect.DeepEqual(after, before) {
		t.Errorf("roles = %v, want %v", after, before)
	}
}
