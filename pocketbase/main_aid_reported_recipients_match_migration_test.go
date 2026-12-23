package main

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"
)

// A past season's recipient can be matched by name (owner ruling 2026-12-22: the outside grant lists carry no ids).
// These tests RUN the migration against a hand-built collection holding a row, and check that up widens match to
// take the two name values and nothing else, and that neither direction touches a stored row.

var (
	recipientMatchesBefore = []string{"personal_id", "household_birthdate"}
	recipientMatchesAfter  = []string{"personal_id", "household_birthdate", "name_birthdate", "name_only"}
)

func loadRecipientNameMatchMigration(t *testing.T, app core.App) *core.Migration {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_aid_reported_recipients_name_match.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_aid_reported_recipients_name_match.js, got %v (err %v)", matches, err)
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

func saveRecipientMatch(t *testing.T, app core.App, match string) (*core.Record, error) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("aid_reported_recipients")
	if err != nil {
		t.Fatal(err)
	}
	record := core.NewRecord(col)
	record.Set("sheet_tab", "Grants")
	record.Set("match", match)
	if err := app.Save(record); err != nil {
		return nil, fmt.Errorf("save %s: %w", match, err)
	}
	return record, nil
}

// newRecipientMatchApp holds the collection as 1500000249 left it (the field under test and one beside it), with
// one stored row per old value.
func newRecipientMatchApp(t *testing.T) (app *tests.TestApp, stored map[string]string) {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	col := core.NewBaseCollection("aid_reported_recipients")
	col.Fields.Add(
		&core.TextField{Name: "sheet_tab"},
		&core.SelectField{Name: "match", Required: true, MaxSelect: 1, Values: slices.Clone(recipientMatchesBefore)},
	)
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}
	stored = map[string]string{}
	for _, match := range recipientMatchesBefore {
		record, err := saveRecipientMatch(t, app, match)
		if err != nil {
			t.Fatal(err)
		}
		stored[record.Id] = match
	}
	return app, stored
}

func checkRecipientMatchField(t *testing.T, app core.App, want []string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("aid_reported_recipients")
	if err != nil {
		t.Fatal(err)
	}
	f, ok := col.Fields.GetByName("match").(*core.SelectField)
	if !ok {
		t.Fatalf("match: want a select field, got %T", col.Fields.GetByName("match"))
	}
	if !slices.Equal(f.Values, want) {
		t.Errorf("match values = %v, want %v", f.Values, want)
	}
	if !f.Required || f.MaxSelect != 1 {
		t.Errorf("match must stay required and single: required %v, maxSelect %d", f.Required, f.MaxSelect)
	}
}

func checkRecipientRows(t *testing.T, app core.App, stored map[string]string) {
	t.Helper()
	for id, match := range stored {
		record, err := app.FindRecordById("aid_reported_recipients", id)
		if err != nil {
			t.Fatalf("row %s: %v", id, err)
		}
		if record.GetString("match") != match || record.GetString("sheet_tab") != "Grants" {
			t.Errorf("row %s changed: match %q, sheet_tab %q", id, record.GetString("match"), record.GetString("sheet_tab"))
		}
	}
}

func TestAidReportedRecipientsNameMatchUp(t *testing.T) {
	app, stored := newRecipientMatchApp(t)
	if _, err := saveRecipientMatch(t, app, "name_only"); err == nil {
		t.Fatal("name_only saved before the migration: the fixture proves nothing")
	}
	m := loadRecipientNameMatchMigration(t, app)
	if err := m.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	checkRecipientMatchField(t, app, recipientMatchesAfter)
	checkRecipientRows(t, app, stored)
	for _, match := range []string{"name_birthdate", "name_only"} {
		if _, err := saveRecipientMatch(t, app, match); err != nil {
			t.Errorf("%s: %v", match, err)
		}
	}
	if _, err := saveRecipientMatch(t, app, "name"); err == nil {
		t.Error("an unknown match value must be refused")
	}
}

func TestAidReportedRecipientsNameMatchDown(t *testing.T) {
	app, stored := newRecipientMatchApp(t)
	m := loadRecipientNameMatchMigration(t, app)
	if err := m.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	if err := m.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	checkRecipientMatchField(t, app, recipientMatchesBefore)
	checkRecipientRows(t, app, stored)
	if _, err := saveRecipientMatch(t, app, "name_only"); err == nil {
		t.Error("name_only must be refused after down")
	}
}
