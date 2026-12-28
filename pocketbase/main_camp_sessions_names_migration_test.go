package main

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// A session carries the names Kindred calls it by. These tests RUN the migration against a hand-built camp_sessions
// collection.

var sessionNameFields = map[string]int{"short_name": 100, "tiny_name": 100, "names_given_for": 5000}

func TestCampSessionsNamesUpAddsThreeOptionalTexts(t *testing.T) {
	app := newCampSessionsApp(t)
	if err := loadCampSessionsMigration(t, app, "camp_sessions_names").Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	col, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	for name, limit := range sessionNameFields {
		f, ok := col.Fields.GetByName(name).(*core.TextField)
		if !ok {
			t.Fatalf("%s: want a text field, got %T", name, col.Fields.GetByName(name))
		}
		if f.Required {
			t.Errorf("%s must be optional", name)
		}
		if f.Max != limit {
			t.Errorf("%s: max %d, want %d", name, f.Max, limit)
		}
	}
}

func TestCampSessionsNamesDownRemovesExactlyTheThree(t *testing.T) {
	app := newCampSessionsApp(t)
	m := loadCampSessionsMigration(t, app, "camp_sessions_names")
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
	for name := range sessionNameFields {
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
