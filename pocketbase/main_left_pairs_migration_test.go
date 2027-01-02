//go:build !race

package main

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

const leftPairsMigration = "1500000307_left_pairs.js"

// Staff read it with bunking.manage, as the sister tables. Nobody writes it over the record API: FastAPI does, as the
// service account, so the name on a row is always the signed-in person's.
func TestLeftPairsTable(t *testing.T) {
	app := newMigratedTestApp(t)
	table, err := app.FindCollectionByNameOrId("left_pairs")
	if err != nil {
		t.Fatalf("left_pairs: %v", err)
	}
	for name, rule := range map[string]*string{"list": table.ListRule, "view": table.ViewRule} {
		if rule == nil || *rule != staffBunkingManage {
			t.Errorf("%s rule = %v, want bunking.manage", name, rule)
		}
	}
	for name, rule := range map[string]*string{
		"create": table.CreateRule, "update": table.UpdateRule, "delete": table.DeleteRule,
	} {
		if rule != nil {
			t.Errorf("%s rule = %q, want none", name, *rule)
		}
	}

	full := map[string]any{
		"session_cm_id": 1000001, "year": 2026, "low_person_cm_id": 11, "high_person_cm_id": 12,
		"said": "0f", "left_by": "Robin Thistlewood",
	}
	save := func(change map[string]any) error {
		row := core.NewRecord(table)
		row.Load(full)
		row.Load(change)
		return app.Save(row)
	}
	if err := save(nil); err != nil {
		t.Fatalf("a pair: %v", err)
	}
	if save(map[string]any{"left_by": "Indigo Arakawa"}) == nil {
		t.Error("the same pair twice on one board was accepted")
	}
	for name, other := range map[string]any{
		"session_cm_id": 1000002, "year": 2025, "low_person_cm_id": 10, "high_person_cm_id": 13,
	} {
		if err := save(map[string]any{name: other}); err != nil {
			t.Errorf("another %s is another pair: %v", name, err)
		}
		if save(map[string]any{name: 0}) == nil {
			t.Errorf("a pair without %s was accepted", name)
		}
	}
	if save(map[string]any{"session_cm_id": 1000003, "said": ""}) == nil {
		t.Error("a pair without what was said was accepted")
	}
}

func TestLeftPairsMigrationGoesBack(t *testing.T) {
	app := newMigratedTestApp(t)
	if err := migrationNamed(t, app, leftPairsMigration).Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	if _, err := app.FindCollectionByNameOrId("left_pairs"); err == nil {
		t.Error("left_pairs is still there")
	}
}
