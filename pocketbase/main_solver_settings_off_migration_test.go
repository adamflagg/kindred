//go:build !race

// Applies every JS migration, so CI runs it in the non-race "Migrated-schema
// tests" step; see main_anonymous_access_test.go for why.

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

const solverSettingsOffMigration = "1500000305_solver_settings_off.js"

// solverSettingsThatLeave is what each of the seventeen came with. The last three are on older databases only.
var solverSettingsThatLeave = map[string]string{
	"constraint.level_progression.no_regression":               "1",
	"constraint.level_progression.no_regression_penalty":       "800",
	"objective.source_multipliers.socialize_preference":        "0.6",
	"objective..enable_first_boost":                            "1",
	"solver..auto_apply_enabled":                               "1",
	"solver..auto_apply_timeout":                               "0",
	"smart_local_resolution..enabled":                          "1",
	"smart_local_resolution..significant_connection_threshold": "5",
	"smart_local_resolution..min_connections_for_auto_resolve": "3",
	"smart_local_resolution..connection_score_weight":          "0.7",
	"smart_local_resolution..min_confidence_for_auto_resolve":  "0.85",
	"smart_local_resolution..mutual_request_bonus":             "10",
	"smart_local_resolution..common_friends_weight":            "1",
	"smart_local_resolution..historical_bunking_weight":        "0.8",
	"soft.grade_spread.penalty":                                "3000",
	"soft.age_spread.penalty":                                  "2500",
	"solver.time_limit.seconds":                                "60",
}

const (
	parentWeightKey  = "objective.source_multipliers.share_bunk_with"
	apartWeightKey   = "objective.source_multipliers.do_not_share_with"
	bunkingNotesKey  = "objective.source_multipliers.bunking_notes"
	internalNotesKey = "objective.source_multipliers.internal_notes"
	mutualBoostKey   = "objective..mutual_request_boost"
	ageBonusKey      = "constraint.age_spread.preferred_bonus"
	occupancyKey     = "constraint.cabin_minimum_occupancy.penalty"
)

// appBeforeSolverSettingsOff has every migration before this one applied.
func appBeforeSolverSettingsOff(t *testing.T) *tests.TestApp {
	t.Helper()
	files, err := filepath.Glob(filepath.Join("pb_migrations", "*.js"))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	for _, file := range files {
		if filepath.Base(file) >= solverSettingsOffMigration {
			continue
		}
		content, err := os.ReadFile(file) //nolint:gosec // G304: a checked-in migration
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, filepath.Base(file)), content, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return newTestAppMigratedFrom(t, dir)
}

func settingRow(t *testing.T, app *tests.TestApp, key string) *core.Record {
	t.Helper()
	parts := strings.Split(key, ".")
	row, err := app.FindFirstRecordByFilter("config",
		"category = {:category} && subcategory = {:subcategory} && config_key = {:key}",
		map[string]any{"category": parts[0], "subcategory": parts[1], "key": parts[2]})
	if err != nil {
		t.Fatalf("find %s: %v", key, err)
	}
	return row
}

// changeSetting gives a row these metadata entries, the rest as they are.
func changeSetting(t *testing.T, app *tests.TestApp, key string, changes map[string]any) {
	t.Helper()
	row := settingRow(t, app, key)
	metadata := configMetadata(t, row)
	for name, value := range changes {
		metadata[name] = value
	}
	row.Set("metadata", metadata)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
}

func setSettingValue(t *testing.T, app *tests.TestApp, key string, value any) {
	t.Helper()
	row := settingRow(t, app, key)
	row.Set("value", value)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
}

func addRecord(t *testing.T, app *tests.TestApp, collection string, fields map[string]any) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatal(err)
	}
	record := core.NewRecord(col)
	record.Load(fields)
	if err := app.Save(record); err != nil {
		t.Fatalf("add to %s: %v", collection, err)
	}
}

// makeOlder turns a new install into a database that was set up before its seeds were edited in place.
func makeOlder(t *testing.T, app *tests.TestApp) {
	t.Helper()
	changeSetting(t, app, occupancyKey, map[string]any{
		"display_order": 4, "tooltip": "Penalty weight for each spot below preferred occupancy"})
	changeSetting(t, app, ageBonusKey, map[string]any{
		"display_order": 23, "tooltip": "Has no effect when Preferred Age Spread is 0 or equals Max Age Difference."})
	changeSetting(t, app, internalNotesKey, map[string]any{"data_type": "float"})
	for _, old := range []struct {
		category, subcategory, key string
		value                      int
	}{{"soft", "grade_spread", "penalty", 3000}, {"soft", "age_spread", "penalty", 2500}, {"solver", "time_limit", "seconds", 60}} {
		addRecord(t, app, "config", map[string]any{
			"category": old.category, "subcategory": old.subcategory, "config_key": old.key, "value": old.value,
			"metadata": map[string]any{"default_value": old.value}})
	}
	heading, err := app.FindFirstRecordByData("config_sections", "section_key", "cabin-occupancy")
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Delete(heading); err != nil {
		t.Fatal(err)
	}
	for i, key := range []string{"ai-processing", "batch-processing", "penalties", "spread-controls", "system-settings"} {
		addRecord(t, app, "config_sections", map[string]any{"section_key": key, "title": key, "display_order": 20 + i})
	}
}

// addSeasonRow stores a row of Manage's Season setup. It has no metadata.
func addSeasonRow(t *testing.T, app *tests.TestApp) {
	t.Helper()
	addRecord(t, app, "config", map[string]any{
		"category": "session_availability", "subcategory": "2026", "config_key": "limited_threshold", "value": 75})
}

// settingsPage is all the page reads: each settings row with its words, and each heading.
func settingsPage(t *testing.T, app *tests.TestApp) map[string]string {
	t.Helper()
	out := map[string]string{}
	for collection, fields := range map[string][]string{
		"config":          {"value", "description", "metadata"},
		"config_sections": {"title", "description", "display_order", "expanded_by_default"},
	} {
		rows, err := app.FindAllRecords(collection)
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			key := row.GetString("section_key")
			if collection == "config" {
				key = row.GetString("category") + "." + row.GetString("subcategory") + "." + row.GetString("config_key")
			}
			var held []string
			for _, field := range fields {
				text := row.GetString(field)
				if field == "metadata" && text != "null" {
					sorted, err := json.Marshal(configMetadata(t, row)) // map keys come out in order
					if err != nil {
						t.Fatal(err)
					}
					text = string(sorted)
				}
				held = append(held, fmt.Sprintf("%s=%s", field, text))
			}
			out[key] = strings.Join(held, " | ")
		}
	}
	return out
}

func wantSamePage(t *testing.T, when string, got, want map[string]string) {
	t.Helper()
	for key, row := range want {
		if got[key] != row {
			t.Errorf("%s: %s is\n  %s\nwant\n  %s", when, key, got[key], row)
		}
	}
	for key := range got {
		if _, ok := want[key]; !ok {
			t.Errorf("%s: %s should not be there", when, key)
		}
	}
}

func TestSolverSettingsOffMigration(t *testing.T) {
	fresh := appBeforeSolverSettingsOff(t)
	older := appBeforeSolverSettingsOff(t)
	makeOlder(t, older)

	pages := map[string]map[string]string{}
	for name, app := range map[string]*tests.TestApp{"a new install": fresh, "an older database": older} {
		t.Run(name, func(t *testing.T) {
			addSeasonRow(t, app)
			setSettingValue(t, app, parentWeightKey, 2.4)
			setSettingValue(t, app, occupancyKey, 1500)

			m := loadOneMigration(t, app, solverSettingsOffMigration)
			if err := m.Up(app); err != nil {
				t.Fatalf("up: %v", err)
			}
			up := settingsPage(t, app)
			pages[name] = up
			wantTheSevenSettings(t, app, up)

			if err := m.Down(app); err != nil {
				t.Fatalf("down: %v", err)
			}
			wantTheSeventeenBack(t, app, up)

			// Back on the older version, somebody moves a setting that stays and one that will leave.
			setSettingValue(t, app, ageBonusKey, 700)
			setSettingValue(t, app, "objective..enable_first_boost", 0)
			moved := settingsPage(t, app)
			if err := m.Down(app); err != nil {
				t.Fatalf("down again: %v", err)
			}
			wantSamePage(t, "down again", settingsPage(t, app), moved)

			setSettingValue(t, app, ageBonusKey, 500)
			for _, when := range []string{"up again", "up a third time"} {
				if err := m.Up(app); err != nil {
					t.Fatalf("%s: %v", when, err)
				}
				wantSamePage(t, when, settingsPage(t, app), up)
			}
		})
	}
	wantSamePage(t, "an older database against a new install", pages["an older database"], pages["a new install"])
}

// wantTheSevenSettings checks what is left after the way up, and the words of it.
func wantTheSevenSettings(t *testing.T, app *tests.TestApp, page map[string]string) {
	t.Helper()
	var keys []string
	for key := range page {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	want := []string{
		"age-grade", "cabin-occupancy", ageBonusKey, occupancyKey, mutualBoostKey, bunkingNotesKey,
		apartWeightKey, internalNotesKey, parentWeightKey, "request-weighting", "session_availability.2026.limited_threshold",
	}
	slices.Sort(want)
	if !slices.Equal(keys, want) {
		t.Errorf("up: left\n  %v\nwant\n  %v", keys, want)
	}

	for key, value := range map[string]string{
		parentWeightKey: "2.4", occupancyKey: "1500", // as staff set them
		apartWeightKey: "1.5", bunkingNotesKey: "1", internalNotesKey: "1", mutualBoostKey: "2", ageBonusKey: "500",
		"session_availability.2026.limited_threshold": "75",
	} {
		if got := settingRow(t, app, key).GetString("value"); got != value {
			t.Errorf("up: %s holds %s, want %s", key, got, value)
		}
	}

	const shortOf10 = "Points lost for each camper a cabin in use is short of 10"
	for key, words := range map[string][2]string{
		ageBonusKey: {
			"Bonus for cabins whose campers are within 18 months of each other",
			"Points for each cabin whose campers are within 18 months of each other. " +
				"Higher makes the solver try harder for close ages. 0 turns it off.",
		},
		apartWeightKey: {
			"How much weight to give keep-apart requests from parents",
			"Staff keep-aparts do not go by this weight.",
		},
		parentWeightKey: {
			"How much weight to give parents' bunk-with requests",
			"One wish per family is kept whatever the weight, if it is possible.",
		},
		occupancyKey: {shortOf10, shortOf10},
	} {
		row := settingRow(t, app, key)
		if got := [2]string{row.GetString("description"), fmt.Sprint(configMetadata(t, row)["tooltip"])}; got != words {
			t.Errorf("up: %s says\n  %q\nwant\n  %q", key, got, words)
		}
	}

	// From 0.5 in steps of 0.1 a slider never stands on 1.75, the standard of the first.
	for _, key := range []string{parentWeightKey, apartWeightKey, bunkingNotesKey, internalNotesKey} {
		metadata := configMetadata(t, settingRow(t, app, key))
		drawn, ok := metadata["component_config"].(map[string]any)
		if !ok || metadata["component_type"] != drawnSlider || drawn["step"] != 0.05 {
			t.Errorf("up: %s is drawn as %v %v, want a slider with steps of 0.05", key, metadata["component_type"], drawn)
		}
	}
}

// wantTheSeventeenBack checks the way down: the seventeen rows and their headings are back, the rest is untouched.
func wantTheSeventeenBack(t *testing.T, app *tests.TestApp, up map[string]string) {
	t.Helper()
	page := settingsPage(t, app)
	for key, value := range solverSettingsThatLeave {
		row := settingRow(t, app, key)
		if got := row.GetString("value"); got != value {
			t.Errorf("down: %s holds %s, want %s", key, got, value)
		}
		metadata := configMetadata(t, row)
		if fmt.Sprint(metadata["default_value"]) != value || metadata["friendly_name"] == nil {
			t.Errorf("down: %s came back with %v", key, metadata)
		}
		if section := fmt.Sprint(metadata["section"]); page[section] == "" {
			t.Errorf("down: %s stands under %q, which has no heading", key, section)
		}
		delete(page, key)
	}
	for _, heading := range []string{"level-progression", "solver-execution", "smart-resolution"} {
		delete(page, heading)
	}
	wantSamePage(t, "down, the rest", page, up)
}

// What the way down puts back is what a new install had, words and all.
func TestSolverSettingsOffComesBackAsItWas(t *testing.T) {
	app := appBeforeSolverSettingsOff(t)
	before := settingsPage(t, app)
	m := loadOneMigration(t, app, solverSettingsOffMigration)
	if err := m.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	if err := m.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	after := settingsPage(t, app)
	compared := 0
	for key := range solverSettingsThatLeave {
		if row, ok := before[key]; ok {
			compared++
			if after[key] != row {
				t.Errorf("%s came back as\n  %s\nwas\n  %s", key, after[key], row)
			}
		}
	}
	if compared != 14 {
		t.Errorf("compared %d rows, want the 14 a new install has", compared)
	}
}
