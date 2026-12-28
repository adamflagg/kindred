//go:build !race

package main

import (
	"maps"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Excluded under -race for the reason main_permission_names_migration_test.go gives.
const dropMetricsFinancialMigration = "1500000296_drop_metrics_financial.js"

const metricsFinancial = "metrics.financial"

// rolesWithTheOldPermission is the table as production has it before the change: the permission in roles
// staff made as well as in a seeded one, in the order each was saved, and roles without it.
func rolesWithTheOldPermission(t *testing.T, app core.App) map[string]*core.Record {
	t.Helper()
	out := map[string]*core.Record{}
	for slug, permissions := range map[string][]string{
		"front-office": {"sheets.export", metricsFinancial, "bunking.manage"},
		"only-this":    {metricsFinancial},
		"without":      {"staff.hiring", "metrics.geo"},
	} {
		out[slug] = saveNew(t, app, "roles", map[string]any{
			"name": "Role " + slug, "slug": slug, "description": "Kept", "permissions": permissions,
		})
	}
	return out
}

// Every column of every row stays as it was, `updated` too, but for the one entry in the lists that held it.
func TestDropMetricsFinancialTakesOneEntryAndLeavesTheRest(t *testing.T) {
	app := newMigratedTestApp(t)
	roles := rolesWithTheOldPermission(t, app)
	user := func(email string, cached ...string) *core.Record {
		return saveNew(t, app, "users", map[string]any{
			"email": email, "password": "password12345", "cached_permissions": cached,
		})
	}
	holder := user("pilar@example.com", "bunking.manage", metricsFinancial, "sheets.export")
	user("tariq@example.com", "metrics.geo", "staff.hiring")
	// A row whose roles are gone still goes by its own list.
	user("quiana@example.com", metricsFinancial)
	// An admin's "View as": the row's id is made from its list, so the two must keep matching.
	user("va0123456789abc@view-as.invalid", metricsFinancial)
	saveNew(t, app, "user_roles", map[string]any{"user": holder.Id, "role": roles["front-office"].Id})
	saveNew(t, app, "permission_descriptions", map[string]any{"codename": metricsFinancial, "description": "Ours."})
	unreadable := saveNew(t, app, "roles", map[string]any{
		"name": "Broken", "slug": "broken", "permissions": []string{metricsFinancial},
	})
	if _, err := app.DB().NewQuery("UPDATE roles SET permissions = {:p} WHERE id = {:id}").
		Bind(dbx.Params{"p": `["` + metricsFinancial, "id": unreadable.Id}).Execute(); err != nil {
		t.Fatal(err)
	}

	tables := map[string]string{
		"roles": "permissions", "users": "cached_permissions", "user_roles": "", "permission_descriptions": "",
	}
	want := map[string]map[string]map[string]string{}
	for table, column := range tables {
		want[table] = storedRows(t, app, table)
		for _, row := range want[table] {
			if column == "" || row["id"] == unreadable.Id || strings.HasSuffix(row["email"], "@view-as.invalid") {
				continue
			}
			list := strings.ReplaceAll(row[column], `"`+metricsFinancial+`",`, "")
			list = strings.ReplaceAll(list, `,"`+metricsFinancial+`"`, "")
			row[column] = strings.ReplaceAll(list, `"`+metricsFinancial+`"`, "")
		}
	}
	if got := want["roles"][roles["front-office"].Id]["permissions"]; got != `["sheets.export","bunking.manage"]` {
		t.Fatalf("the test's own list is wrong: %s", got)
	}

	migration := migrationNamed(t, app, dropMetricsFinancialMigration)
	for _, run := range []string{"first", "second"} { // a renumbered file runs again
		if err := migration.Up(app); err != nil {
			t.Fatalf("%s run: %v", run, err)
		}
		for table := range tables {
			if got := storedRows(t, app, table); !reflect.DeepEqual(got, want[table]) {
				t.Errorf("%s run: %s = %v, want %v", run, table, got, want[table])
			}
		}
	}

	// Who had it is not known any more, so the way back gives it to nobody.
	if err := migration.Down(app); err != nil {
		t.Fatalf("back: %v", err)
	}
	for table := range tables {
		if got := storedRows(t, app, table); !reflect.DeepEqual(got, want[table]) {
			t.Errorf("way back: %s = %v, want %v", table, got, want[table])
		}
	}
}

// The roles a new install starts with: the first migration still seeds Finance with it.
func TestAFreshDatabaseHasNoMetricsFinancial(t *testing.T) {
	app := newMigratedTestApp(t)
	bySlug := map[string]string{}
	for _, row := range storedRows(t, app, "roles") {
		bySlug[row["slug"]] = row["permissions"]
		if strings.Contains(row["permissions"], metricsFinancial) {
			t.Errorf("%s = %s", row["slug"], row["permissions"])
		}
	}
	if !strings.Contains(bySlug["finance"], "sheets.export") {
		t.Errorf("finance = %q of %v, want sheets.export kept", bySlug["finance"], slices.Sorted(maps.Keys(bySlug)))
	}
}
