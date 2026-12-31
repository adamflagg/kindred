package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// "Reset to Defaults" on Summer Setup writes each row's own metadata.default_value back as its value
// (frontend/src/hooks/useSolverConfigMutation.ts). 1500000104 moved two weights and not their stored
// defaults, so on a database older than it the button put the old weights back.

const (
	sourceDefaultsMigration = "*_source_weight_defaults.js"
	parentWeight            = "share_bunk_with"
	internalNotesWeight     = "internal_notes"
)

// storeWeight stores a row as a database has it: this value, this default, the rest as seeded.
func storeWeight(t *testing.T, app *tests.TestApp, key string, value, defaultValue float64) {
	t.Helper()
	row, metadata := sourceMultiplierRow(t, app, key)
	metadata["default_value"] = defaultValue
	row.Set("metadata", metadata)
	row.Set("value", value)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
}

// configRows is every settings row as it is stored, by its full key: the value, then the metadata.
func configRows(t *testing.T, app *tests.TestApp) map[string][2]string {
	t.Helper()
	rows, err := app.FindAllRecords("config")
	if err != nil {
		t.Fatal(err)
	}
	out := map[string][2]string{}
	for _, row := range rows {
		metadata, err := json.Marshal(configMetadata(t, row))
		if err != nil {
			t.Fatal(err)
		}
		key := row.GetString("category") + "." + row.GetString("subcategory") + "." + row.GetString("config_key")
		out[key] = [2]string{row.GetString("value"), string(metadata)}
	}
	return out
}

func wantConfigRows(t *testing.T, when string, got, want map[string][2]string) {
	t.Helper()
	if len(got) != len(want) {
		t.Errorf("%s: %d settings, want %d", when, len(got), len(want))
	}
	for key, row := range want {
		if !reflect.DeepEqual(got[key], row) {
			t.Errorf("%s: %s is\n  %v, want\n  %v", when, key, got[key], row)
		}
	}
}

func TestSourceWeightDefaultsMigrationUpAndDown(t *testing.T) {
	for _, tc := range []struct {
		name          string
		parent, notes float64
	}{
		{name: "values as shipped", parent: 1.75, notes: 1},
		{name: "values staff changed", parent: 2.5, notes: 0.6},
		{name: "values staff put back to the old ones", parent: 1.5, notes: 0.8},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := configAppWithSeed(t)
			// What the row must look like after: these values, and the defaults the seed ships.
			storeWeight(t, app, parentWeight, tc.parent, 1.75)
			storeWeight(t, app, internalNotesWeight, tc.notes, 1)
			mended := configRows(t, app)
			storeWeight(t, app, parentWeight, tc.parent, 1.5)
			storeWeight(t, app, internalNotesWeight, tc.notes, 0.8)
			old := configRows(t, app)

			m := loadOneMigration(t, app, sourceDefaultsMigration)
			for _, when := range []string{"up", "up again"} {
				if err := m.Up(app); err != nil {
					t.Fatalf("%s: %v", when, err)
				}
				wantConfigRows(t, when, configRows(t, app), mended)
			}
			for _, when := range []string{"down", "down again"} {
				if err := m.Down(app); err != nil {
					t.Fatalf("%s: %v", when, err)
				}
				wantConfigRows(t, when, configRows(t, app), old)
			}
		})
	}
}

func TestSourceWeightDefaultsMigrationLeavesOtherDefaultsAlone(t *testing.T) {
	t.Run("a new install", func(t *testing.T) {
		app := configAppWithSeed(t)
		before := configRows(t, app)
		if err := loadOneMigration(t, app, sourceDefaultsMigration).Up(app); err != nil {
			t.Fatalf("up: %v", err)
		}
		wantConfigRows(t, "up", configRows(t, app), before)
	})
	t.Run("a default that is neither the old nor the shipped one", func(t *testing.T) {
		app := configAppWithSeed(t)
		storeWeight(t, app, parentWeight, 1.75, 2)
		storeWeight(t, app, internalNotesWeight, 1, 1.5)
		before := configRows(t, app)
		m := loadOneMigration(t, app, sourceDefaultsMigration)
		if err := m.Up(app); err != nil {
			t.Fatalf("up: %v", err)
		}
		wantConfigRows(t, "up", configRows(t, app), before)
		if err := m.Down(app); err != nil {
			t.Fatalf("down: %v", err)
		}
		wantConfigRows(t, "down", configRows(t, app), before)
	})
	t.Run("without the rows", func(t *testing.T) {
		app := configAppWithSeed(t)
		for _, key := range []string{parentWeight, internalNotesWeight} {
			row, _ := sourceMultiplierRow(t, app, key)
			if err := app.Delete(row); err != nil {
				t.Fatal(err)
			}
		}
		m := loadOneMigration(t, app, sourceDefaultsMigration)
		if err := m.Up(app); err != nil {
			t.Errorf("up: %v", err)
		}
		if err := m.Down(app); err != nil {
			t.Errorf("down: %v", err)
		}
	})
}

// resetToDefaults sends what the button sends: it lists the settings, then patches each one's value
// with the default_value in its metadata.
func resetToDefaults(t *testing.T, app *tests.TestApp) {
	t.Helper()
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatal(err)
	}
	supers, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	admin := core.NewRecord(supers)
	admin.SetEmail("setup@example.com")
	admin.SetPassword("setup-password-1")
	if err = app.Save(admin); err != nil {
		t.Fatal(err)
	}
	token, err := admin.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	send := func(method, path, body string) []byte {
		req := httptest.NewRequest(method, "/api/collections/config/records"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body)
		}
		return rec.Body.Bytes()
	}

	var list struct {
		Items []struct {
			ID       string                     `json:"id"`
			Metadata map[string]json.RawMessage `json:"metadata"`
		} `json:"items"`
	}
	if err := json.Unmarshal(send(http.MethodGet, "?perPage=500", ""), &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Items) == 0 {
		t.Fatal("no settings to reset")
	}
	for _, item := range list.Items {
		if def, ok := item.Metadata["default_value"]; ok && string(def) != "null" {
			send(http.MethodPatch, "/"+item.ID, `{"value":`+string(def)+`}`)
		}
	}
}

func TestResetToDefaultsGivesTheShippedWeights(t *testing.T) {
	app := configAppWithSeed(t)
	storeWeight(t, app, parentWeight, 2.5, 1.5)
	storeWeight(t, app, internalNotesWeight, 0.6, 0.8)
	if err := loadOneMigration(t, app, sourceDefaultsMigration).Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}
	resetToDefaults(t, app)
	for key, want := range map[string]string{parentWeight: "1.75", internalNotesWeight: "1"} {
		row, _ := sourceMultiplierRow(t, app, key)
		if got := row.GetString("value"); got != want {
			t.Errorf("reset gives %s = %s, want %s", key, got, want)
		}
	}
}

var (
	touchesConfig   = regexp.MustCompile(`["'\x60]config["'\x60]|(?i:\bupdate\s+config\b)`)
	setsConfigValue = regexp.MustCompile(`\.set\(\s*["']value["']|(?is:\bset\s+(?:[^;\x60]*,\s*)?value\s*=)`)
	// A comment that says the default stays as it is does not set it.
	jsComment = regexp.MustCompile(`(?s:/\*.*?\*/)|(?m:(?:^|\s)//.*$)`)
)

// setsValueWithoutDefault says whether a migration's source sets a setting's value and never names
// its default.
func setsValueWithoutDefault(source string) bool {
	source = jsComment.ReplaceAllString(source, "")
	return touchesConfig.MatchString(source) && setsConfigValue.MatchString(source) &&
		!strings.Contains(source, "default_value")
}

func TestSetsValueWithoutDefaultReadsAMigration(t *testing.T) {
	const find = `const row = app.findFirstRecordByFilter("config", "x"); `
	for _, tc := range []struct {
		name, source string
		want         bool
	}{
		{"a record's value", find + `row.set("value", 2)`, true},
		{"SQL", "`UPDATE config\n SET value = {:new} WHERE config_key = {:key}`", true},
		{"SQL that sets another column first", "`UPDATE config SET updated = {:now}, value = {:new}`", true},
		{"only a block comment names the default",
			"/**\n * metadata.default_value stays.\n */\n" + find + `row.set("value", 2)`, true},
		{"only a line comment names the default", find + "row.set('value', 2) // default_value stays\n", true},
		{"both are set", find + `metadata.default_value = 2; row.set("metadata", metadata); row.set("value", 2)`, false},
		{"only the default is set", find + `metadata.default_value = 2; row.set("metadata", metadata)`, false},
		{"SQL that only looks for a value", "`UPDATE config SET updated = {:now} WHERE value = {:old}`", false},
		{"another table", `app.findFirstRecordByFilter("persons", "x").set("value", 2)`, false},
	} {
		if got := setsValueWithoutDefault(tc.source); got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}
}

// A migration that gives a setting a new value must give it the new default too, or Reset to Defaults
// undoes it on every database that already had the row. A new install cannot show this: there the seed
// has the new value and the migration finds nothing to change.
func TestAMigrationThatSetsASettingsValueSetsItsDefault(t *testing.T) {
	allowed := map[string]string{
		"1500000104_update_request_multipliers.js":      "the one that did not; *_source_weight_defaults.js mends it",
		"1500000094_drop_cabin_min_occupancy_config.js": "its way back makes rows with no default, and the reset skips those",
	}
	files, err := filepath.Glob(filepath.Join("pb_migrations", "*.js"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatal("no migrations found")
	}
	for _, file := range files {
		source, err := os.ReadFile(file) //nolint:gosec // G304: a checked-in migration
		if err != nil {
			t.Fatal(err)
		}
		name := filepath.Base(file)
		if _, ok := allowed[name]; !ok && setsValueWithoutDefault(string(source)) {
			t.Errorf("%s sets a setting's value and not its metadata.default_value, "+
				"so Reset to Defaults puts the old value back", name)
		}
	}
}
