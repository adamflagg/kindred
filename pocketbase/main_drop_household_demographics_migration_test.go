//go:build !race

package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/camp/kindred/pocketbase/sync"
)

// Excluded under -race for the reason main_permission_names_migration_test.go gives.
const (
	dropHouseholdDemographicsMigration = "1500000299_drop_household_demographics.js"
	householdDemographicsTable         = "household_demographics"
)

// newAppMigratedBefore is a database as it stood just before one migration: every earlier file has run.
func newAppMigratedBefore(t *testing.T, file string) *tests.TestApp {
	t.Helper()
	files, err := filepath.Glob("pb_migrations/*.js")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	for _, path := range files {
		if filepath.Base(path) >= file {
			continue
		}
		content, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if writeErr := os.WriteFile(filepath.Join(dir, filepath.Base(path)), content, 0o600); writeErr != nil {
			t.Fatal(writeErr)
		}
	}
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: dir, HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register jsvm migrations: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("apply the migrations before %s: %v", file, err)
	}
	return app
}

// storedTables is every row of every table but one.
func storedTables(t *testing.T, app core.App, except string) map[string]map[string]map[string]string {
	t.Helper()
	collections, err := app.FindAllCollections()
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]map[string]map[string]string{}
	for _, collection := range collections {
		if collection.Name != except {
			out[collection.Name] = storedRows(t, app, collection.Name)
		}
	}
	return out
}

// familyWithBackgroundAnswers is one camper and household, and the two questions about their background.
func familyWithBackgroundAnswers(t *testing.T, app core.App) (household, person, forCamper, forHousehold *core.Record) {
	t.Helper()
	household = saveNew(t, app, "households", map[string]any{"cm_id": 9400010, "year": 2026})
	person = saveNew(t, app, "persons", map[string]any{
		"cm_id": 9400001, "first_name": "Pilar", "last_name": "Birdsong", "year": 2026, "household": household.Id,
	})
	forCamper = saveNew(t, app, "custom_field_defs", map[string]any{
		"cm_id": 34485, "name": "HH-Name of Congregation", "data_type": "String", "partition": []string{"Camper"},
	})
	forHousehold = saveNew(t, app, "custom_field_defs", map[string]any{
		"cm_id": 940002, "name": "Custody Issues", "data_type": "String", "partition": []string{"Family"},
	})
	return household, person, forCamper, forHousehold
}

// The one table goes, with its rows, and no other row in the database changes. The way back makes the
// table as it was, empty: same fields, limits, rules and indexes.
func TestDropHouseholdDemographicsTakesOneTableAndTheWayBackMakesItAgain(t *testing.T) {
	app := newAppMigratedBefore(t, dropHouseholdDemographicsMigration)
	household, person, forCamper, forHousehold := familyWithBackgroundAnswers(t, app)
	saveNew(t, app, "person_custom_values", map[string]any{
		"person": person.Id, "field_definition": forCamper.Id, "value": "Riverside Synagogue", "year": 2026,
	})
	saveNew(t, app, "household_custom_values", map[string]any{
		"household": household.Id, "field_definition": forHousehold.Id, "value": "Shared, week by week", "year": 2026,
	})
	saveNew(t, app, householdDemographicsTable, map[string]any{
		"household": household.Id, "person": person.Id, "person_id": 9400001, "year": 2026,
		"congregation_summer": "Riverside Synagogue",
	})
	settings, fields := schemaOf(t, app, householdDemographicsTable)
	delete(settings, "created")
	others := storedTables(t, app, householdDemographicsTable)
	if len(others["person_custom_values"]) != 1 || len(others["household_custom_values"]) != 1 {
		t.Fatal("the raw answers were not stored")
	}

	migration := migrationNamed(t, app, dropHouseholdDemographicsMigration)
	up := func(run string) {
		t.Helper()
		if err := migration.Up(app); err != nil {
			t.Fatalf("%s run: %v", run, err)
		}
	}
	for _, run := range []string{"first", "second"} {
		up(run)
		// An older version started on this database forgets the migration (runHistorySync), so the next one
		// runs it again with the table already gone.
		up(run + ", again")
		if _, err := app.FindCollectionByNameOrId(householdDemographicsTable); err == nil {
			t.Errorf("%s run: the table is still there", run)
		}
		if got := storedTables(t, app, householdDemographicsTable); !reflect.DeepEqual(got, others) {
			t.Errorf("%s run: another table changed", run)
		}

		if err := migration.Down(app); err != nil {
			t.Fatalf("%s way back: %v", run, err)
		}
		gotSettings, gotFields := schemaOf(t, app, householdDemographicsTable)
		delete(gotSettings, "created")
		if !reflect.DeepEqual(gotSettings, settings) {
			t.Errorf("%s way back: the table says\n%v\nwant\n%v", run, gotSettings, settings)
		}
		if !reflect.DeepEqual(gotFields, fields) {
			t.Errorf("%s way back: fields\n%v\nwant\n%v", run, gotFields, fields)
		}
		if rows := storedRows(t, app, householdDemographicsTable); len(rows) != 0 {
			t.Errorf("%s way back: %d rows, want an empty table", run, len(rows))
		}
		if got := storedTables(t, app, householdDemographicsTable); !reflect.DeepEqual(got, others) {
			t.Errorf("%s way back: another table changed", run)
		}
	}
}

// answersFromCampMinder answers the client's calls in place of the network.
type answersFromCampMinder map[string][]map[string]any

func (a answersFromCampMinder) RoundTrip(r *http.Request) (*http.Response, error) {
	var body any = map[string]any{"Token": "made-up"}
	if !strings.HasSuffix(r.URL.Path, "/auth/apikey") {
		body = map[string]any{"result": []map[string]any{}}
		for path, answers := range a {
			if strings.HasSuffix(r.URL.Path, path) {
				body = map[string]any{"totalCount": len(answers), "result": answers}
			}
		}
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	return &http.Response{
		StatusCode: http.StatusOK, Header: http.Header{}, Request: r, Body: io.NopCloser(strings.NewReader(string(raw))),
	}, nil
}

// The table was a copy. Its source is not: on a database without it, the two custom-values jobs still
// ask CampMinder for what families answer about their background, and store every word.
func TestFamiliesBackgroundAnswersAreStillCollected(t *testing.T) {
	app := newMigratedTestApp(t)
	if _, err := app.FindCollectionByNameOrId(householdDemographicsTable); err == nil {
		t.Error("a new database still has the table")
	}
	household, person, forCamper, forHousehold := familyWithBackgroundAnswers(t, app)

	network := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = network })
	http.DefaultTransport = answersFromCampMinder{
		"/persons/9400001/custom-fields": {{"id": 34485, "value": "Riverside Synagogue"}},
		"/persons/households/9400010/custom-fields": {
			{"id": 940002, "value": "Shared, week by week"},
		},
	}
	t.Setenv("CAMPMINDER_PRIMARY_KEY", "made-up")
	client, err := campminder.NewClient(&campminder.Config{APIKey: "made-up", ClientID: "1", SeasonID: 2026})
	if err != nil {
		t.Fatal(err)
	}
	for name, job := range map[string]sync.Service{
		"person_custom_values":    sync.NewPersonCustomFieldValuesSync(app, client),
		"household_custom_values": sync.NewHouseholdCustomFieldValuesSync(app, client),
	} {
		if err := job.Sync(context.Background()); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if stats := job.GetStats(); stats.Created != 1 || stats.Errors != 0 {
			t.Errorf("%s: %+v, want one answer stored", name, stats)
		}
	}
	for table, want := range map[string]map[string]string{
		"person_custom_values": {
			"person": person.Id, "field_definition": forCamper.Id, "value": "Riverside Synagogue", "year": "2026",
		},
		"household_custom_values": {
			"household": household.Id, "field_definition": forHousehold.Id, "value": "Shared, week by week", "year": "2026",
		},
	} {
		rows := storedRows(t, app, table)
		if len(rows) != 1 {
			t.Errorf("%s holds %d rows, want 1", table, len(rows))
		}
		for _, row := range rows {
			for column, value := range want {
				if row[column] != value {
					t.Errorf("%s.%s = %q, want %q", table, column, row[column], value)
				}
			}
		}
	}
}
