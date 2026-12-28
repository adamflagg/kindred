//go:build !race

package main

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Excluded under -race for the reason main_permission_names_migration_test.go gives.
const oneCaseworkPermissionMigration = "1500000297_one_casework_permission.js"

const (
	aidView     = "financial_aid.view"
	aidCasework = "financial_aid.casework"
	aidGrantors = "financial_aid.grantors"
	aidRules    = "financial_aid.rules"
	aidSummary  = "financial_aid.summary"
)

// Each list a role or a user can hold: as stored, after the change, and after the way back.
var caseworkLists = map[string]struct{ stored, joined, back []string }{
	"both": {
		[]string{"sheets.export", aidView, aidCasework, aidRules}, []string{"sheets.export", aidView, aidRules},
		[]string{"sheets.export", aidView, aidCasework, aidRules},
	},
	"casework-first": {
		[]string{aidCasework, aidSummary, aidView}, []string{aidSummary, aidView},
		[]string{aidSummary, aidView, aidCasework},
	},
	"casework-alone": {[]string{aidCasework}, []string{aidView}, []string{aidView, aidCasework}},
	"casework-without-view": {
		[]string{"metrics.geo", aidCasework, "users.manage"}, []string{"metrics.geo", aidView, "users.manage"},
		[]string{"metrics.geo", aidView, aidCasework, "users.manage"},
	},
	"casework-twice": {
		[]string{aidCasework, aidRules, aidCasework}, []string{aidView, aidRules},
		[]string{aidView, aidCasework, aidRules},
	},
	"view-alone": {[]string{aidView}, []string{aidView}, []string{aidView, aidCasework}},
	// Development: no family may come with it.
	"grantors": {
		[]string{aidSummary, aidGrantors}, []string{aidSummary, aidGrantors}, []string{aidSummary, aidGrantors},
	},
	"rules-alone": {[]string{aidRules}, []string{aidRules}, []string{aidRules}},
	"none":        {[]string{}, []string{}, []string{}},
}

func asStored(t *testing.T, list []string) string {
	t.Helper()
	text, err := json.Marshal(list)
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

// setCell writes past the model, which refuses an empty role and would tidy a list.
func setCell(t *testing.T, app core.App, table, column, id, value string) {
	t.Helper()
	if _, err := app.DB().Update(table, dbx.Params{column: value}, dbx.HashExp{"id": id}).Execute(); err != nil {
		t.Fatal(err)
	}
}

// Every column of every row stays as it was, `updated` too, but for the lists that held Casework.
func TestOneCaseworkPermissionJoinsTheTwoAndLeavesTheRest(t *testing.T) {
	app := newMigratedTestApp(t)
	columns := map[string]string{"roles": "permissions", "users": "cached_permissions"}
	ids := map[string]map[string]string{"roles": {}, "users": {}} // table, row id: which list
	for name := range caseworkLists {
		role := saveNew(t, app, "roles", map[string]any{
			"name": "Role " + name, "slug": name, "description": "Kept", "permissions": []string{"sheets.export"},
		})
		user := saveNew(t, app, "users", map[string]any{
			"email": name + "@example.com", "password": "password12345",
		})
		ids["roles"][role.Id], ids["users"][user.Id] = name, name
		setCell(t, app, "roles", "permissions", role.Id, asStored(t, caseworkLists[name].stored))
		setCell(t, app, "users", "cached_permissions", user.Id, asStored(t, caseworkLists[name].stored))
	}
	// An admin's "View as": the row's id is made from its list, so the two must keep matching.
	saveNew(t, app, "users", map[string]any{
		"email": "va0123456789abc@view-as.invalid", "password": "password12345",
		"cached_permissions": []string{aidCasework, aidView},
	})
	unreadable := saveNew(t, app, "roles", map[string]any{
		"name": "Broken", "slug": "broken", "permissions": []string{aidCasework},
	})
	setCell(t, app, "roles", "permissions", unreadable.Id, `["`+aidCasework)

	want := func(pick func(name string) []string) map[string]map[string]map[string]string {
		out := map[string]map[string]map[string]string{}
		for table, column := range columns {
			out[table] = storedRows(t, app, table)
			for id, name := range ids[table] {
				out[table][id][column] = asStored(t, pick(name))
			}
		}
		return out
	}
	joined := want(func(name string) []string { return caseworkLists[name].joined })
	back := want(func(name string) []string { return caseworkLists[name].back })
	// The roles a new database starts with: the migrations joined theirs already.
	for id, row := range storedRows(t, app, "roles") {
		if ids["roles"][id] == "" && id != unreadable.Id && strings.Contains(row["permissions"], `"`+aidView+`"`) {
			back["roles"][id]["permissions"] = strings.Replace(row["permissions"],
				`"`+aidView+`"`, `"`+aidView+`","`+aidCasework+`"`, 1)
		}
	}
	check := func(step string, want map[string]map[string]map[string]string) {
		t.Helper()
		for table := range columns {
			for id, got := range storedRows(t, app, table) {
				if !reflect.DeepEqual(got, want[table][id]) {
					t.Errorf("%s: %s %s = %v, want %v", step, table, ids[table][id], got, want[table][id])
				}
			}
		}
	}

	migration := migrationNamed(t, app, oneCaseworkPermissionMigration)
	for _, run := range []string{"first run", "second run"} { // a renumbered file runs again
		if err := migration.Up(app); err != nil {
			t.Fatalf("%s: %v", run, err)
		}
		check(run, joined)
	}
	for _, run := range []string{"way back", "way back again"} {
		if err := migration.Down(app); err != nil {
			t.Fatalf("%s: %v", run, err)
		}
		check(run, back)
	}
}

// An admin's own name or words for either half would call the joined permission by half of what it does.
func TestOneCaseworkPermissionDropsTheNamesOfTheHalves(t *testing.T) {
	app := newMigratedTestApp(t)
	for code, name := range map[string]string{aidView: "Look at aid", aidCasework: "Work on aid", aidGrantors: "Funders"} {
		saveNew(t, app, "permission_descriptions", map[string]any{
			"codename": code, "name": name, "description": "Ours: " + name + ".",
		})
	}
	kept := storedRows(t, app, "permission_descriptions")
	for id, row := range kept {
		if row["codename"] != aidGrantors {
			delete(kept, id)
		}
	}
	if err := migrationNamed(t, app, oneCaseworkPermissionMigration).Up(app); err != nil {
		t.Fatal(err)
	}
	if got := storedRows(t, app, "permission_descriptions"); len(kept) != 1 || !reflect.DeepEqual(got, kept) {
		t.Errorf("permission_descriptions = %v, want %v", got, kept)
	}
}

// The roles a new install starts with: an earlier migration still gives Finance and Registrar both.
func TestAFreshDatabaseHasOneCaseworkPermission(t *testing.T) {
	app := newMigratedTestApp(t)
	holders := []string{}
	for _, row := range storedRows(t, app, "roles") {
		if strings.Contains(row["permissions"], aidCasework) {
			t.Errorf("%s = %s", row["slug"], row["permissions"])
		}
		if n := strings.Count(row["permissions"], `"`+aidView+`"`); n > 0 {
			holders = append(holders, fmt.Sprintf("%s %d", row["slug"], n))
		}
	}
	slices.Sort(holders)
	if want := []string{"finance 1", "registrar 1"}; !slices.Equal(holders, want) {
		t.Errorf("holders of the joined permission = %v, want %v", holders, want)
	}
}
