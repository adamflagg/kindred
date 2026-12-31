package main

import (
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"
)

// Staff write rules: the collections FastAPI alone writes take no direct record writes, and the lodging ingest
// queue takes from staff only the columns the review screens send. These tests RUN the migration over hand-built
// collections that carry the rules production had, then drive real requests as non-superuser users. No hooks are
// registered: the rules alone must hold.

const (
	staffBunkingManage = `@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage"`
	staffAuthedRead    = `@request.auth.id != ""`
)

// staffReadRule is the list/view rule each collection carried when this migration ran, which it must not touch.
// Notes were read-gated to bunking.manage (1500000189); the lodging collections were readable by any signed-in user
// until 1500000301 closed them.
func staffReadRule(collection string) string {
	if collection == "subject_notes" {
		return staffBunkingManage
	}
	return staffAuthedRead
}

// apiOnlyCollections are written by FastAPI's service account and by nothing else.
var apiOnlyCollections = []string{"subject_notes", "lodging_friend_groups", "lodging_friend_group_members"}

func loadStaffWriteRulesMigration(t testing.TB, app core.App) *core.Migration {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_staff_write_rules.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_staff_write_rules.js, got %v (err %v)", matches, err)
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

// newStaffWriteRulesApp builds the four collections with their pre-migration rules, runs the migration over them,
// then seeds one row in each.
func newStaffWriteRulesApp(t testing.TB) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.JSONField{Name: "cached_permissions"}, &core.BoolField{Name: "is_admin"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	write := staffBunkingManage
	withRules := func(c *core.Collection) *core.Collection {
		read := staffReadRule(c.Name)
		c.ListRule, c.ViewRule = &read, &read
		c.CreateRule, c.UpdateRule, c.DeleteRule = &write, &write, &write
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
		return c
	}
	notes := core.NewBaseCollection("subject_notes")
	notes.Fields.Add(&core.TextField{Name: "body"}, &core.TextField{Name: "updated_by"})
	withRules(notes)
	groups := core.NewBaseCollection("lodging_friend_groups")
	groups.Fields.Add(&core.TextField{Name: "name"}, &core.TextField{Name: "created_by"})
	withRules(groups)
	members := core.NewBaseCollection("lodging_friend_group_members")
	members.Fields.Add(&core.NumberField{Name: "household_cm_id"}, &core.TextField{Name: "added_by"})
	withRules(members)
	issues := core.NewBaseCollection("lodging_ingest_issues")
	issues.Fields.Add(
		&core.TextField{Name: "kind"}, &core.TextField{Name: "raw_value"}, &core.TextField{Name: "source_field"},
		&core.NumberField{Name: "year"}, &core.NumberField{Name: "household_cm_id"},
		&core.NumberField{Name: "person_cm_id"}, &core.TextField{Name: "suggested_session"},
		&core.JSONField{Name: "candidate_session_cm_ids"}, &core.NumberField{Name: "occurrences"},
		&core.DateField{Name: "first_seen"}, &core.DateField{Name: "last_seen"},
		&core.BoolField{Name: "is_resolved"}, &core.TextField{Name: "resolved_alias"},
		&core.NumberField{Name: "confirmed_session_cm_id"}, &core.TextField{Name: "resolution_note"},
	)
	withRules(issues)

	if err := loadStaffWriteRulesMigration(t, app).Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}

	seed := func(c *core.Collection, values map[string]any) {
		r := core.NewRecord(c)
		for k, v := range values {
			r.Set(k, v)
		}
		if err := app.Save(r); err != nil { // an in-process save bypasses API rules, as the superuser's does
			t.Fatal(err)
		}
	}
	seed(notes, map[string]any{"body": "Prefers a lower bunk.", "updated_by": "Jordan Lee"})
	seed(groups, map[string]any{"name": "Pine friends", "created_by": "jordan.lee@example.com"})
	seed(members, map[string]any{"household_cm_id": 1000001, "added_by": "jordan.lee@example.com"})
	seed(issues, map[string]any{
		"kind": "unresolved_alias", "raw_value": "Cabin A", "source_field": "cabin", "year": 2026,
		"household_cm_id": 1000001,
	})
	return app
}

func onlyRecord(t testing.TB, app core.App, collection string) *core.Record {
	t.Helper()
	rows, err := app.FindAllRecords(collection)
	if err != nil || len(rows) != 1 {
		t.Fatalf("%s: want exactly 1 row, got %d (err %v)", collection, len(rows), err)
	}
	return rows[0]
}

type staffWriteStep struct {
	name, collection, method, body string
	onRow                          bool
	status                         int
	check                          func(testing.TB, core.App)
}

func runStaffWriteSteps(t *testing.T, who string, admin bool, perms []string, steps []staffWriteStep) {
	t.Helper()
	for _, st := range steps {
		headers := map[string]string{}
		sc := &tests.ApiScenario{
			Name: who + ": " + st.name, Method: st.method, URL: "/api/collections/" + st.collection + "/records",
			Headers: headers, ExpectedStatus: st.status, ExpectedContent: []string{`"`},
			TestAppFactory: func(tb testing.TB) *tests.TestApp {
				app := newStaffWriteRulesApp(tb)
				headers["Authorization"] = userToken(tb, app, "jordan.lee@example.com", admin, perms)
				return app
			},
		}
		if st.body != "" {
			sc.Body = strings.NewReader(st.body)
		}
		if st.status == http.StatusNoContent {
			sc.ExpectedContent = nil
		}
		sc.BeforeTestFunc = func(tb testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
			if st.onRow {
				sc.URL += "/" + onlyRecord(tb, app, st.collection).Id
			}
		}
		sc.AfterTestFunc = func(tb testing.TB, app *tests.TestApp, _ *http.Response) {
			if st.check != nil {
				st.check(tb, app)
			}
		}
		sc.Test(t)
	}
}

func fieldIs(collection, field, want string) func(testing.TB, core.App) {
	return func(tb testing.TB, app core.App) {
		if got := onlyRecord(tb, app, collection).GetString(field); got != want {
			tb.Errorf("%s.%s = %q, want %q", collection, field, got, want)
		}
	}
}

// TestAPIOnlyCollectionsRefuseDirectWrites: neither bunking staff nor an admin can create, edit or delete a note or
// a friend group through the record API, so no author field can be set by hand. FastAPI (a superuser) still can.
func TestAPIOnlyCollectionsRefuseDirectWrites(t *testing.T) {
	people := []struct {
		who   string
		admin bool
		perms []string
	}{
		{"bunking.manage user", false, []string{"bunking.manage"}},
		{"is_admin user", true, nil},
	}
	for _, p := range people {
		steps := make([]staffWriteStep, 0, 3*len(apiOnlyCollections))
		for _, c := range apiOnlyCollections {
			steps = append(steps,
				staffWriteStep{name: c + " create is refused", collection: c, method: http.MethodPost,
					body:   `{"updated_by":"Riley Sam","created_by":"riley.sam@example.com","added_by":"riley.sam@example.com"}`,
					status: http.StatusForbidden},
				staffWriteStep{name: c + " update is refused", collection: c, method: http.MethodPatch, onRow: true,
					body:   `{"body":"rewritten","updated_by":"Riley Sam","name":"renamed","added_by":"riley.sam@example.com"}`,
					status: http.StatusForbidden},
				staffWriteStep{name: c + " delete is refused", collection: c, method: http.MethodDelete, onRow: true,
					status: http.StatusForbidden},
			)
		}
		steps[1].check = fieldIs("subject_notes", "updated_by", "Jordan Lee")
		runStaffWriteSteps(t, p.who, p.admin, p.perms, steps)
	}
}

// TestIngestQueueStaffWriteOnlyTheReviewColumns: staff tick, map, confirm and dismiss queue rows exactly as the
// review screens do, and can neither create a row nor rewrite what the sync observed on one.
func TestIngestQueueStaffWriteOnlyTheReviewColumns(t *testing.T) {
	const c = "lodging_ingest_issues"
	steps := []staffWriteStep{
		{name: "create is refused", collection: c, method: http.MethodPost,
			body:   `{"kind":"write_failed","raw_value":"VIP Suite","year":2026,"household_cm_id":1000002}`,
			status: http.StatusBadRequest},
		{name: "ticking with a resolution note works", collection: c, method: http.MethodPatch, onRow: true,
			body: `{"is_resolved":true,"resolution_note":"Dismissed by staff."}`, status: http.StatusOK,
			check: fieldIs(c, "resolution_note", "Dismissed by staff.")},
		{name: "mapping to an alias works", collection: c, method: http.MethodPatch, onRow: true,
			body: `{"is_resolved":true,"resolved_alias":"alias123"}`, status: http.StatusOK,
			check: fieldIs(c, "resolved_alias", "alias123")},
		{name: "confirming a weekend works", collection: c, method: http.MethodPatch, onRow: true,
			body: `{"confirmed_session_cm_id":1000003,"is_resolved":true}`, status: http.StatusOK,
			check: fieldIs(c, "confirmed_session_cm_id", "1000003")},
		{name: "reopening works", collection: c, method: http.MethodPatch, onRow: true,
			body: `{"is_resolved":false,"resolved_alias":""}`, status: http.StatusOK},
		{name: "deleting a row still works", collection: c, method: http.MethodDelete, onRow: true,
			status: http.StatusNoContent},
	}
	observed := []string{
		`"raw_value":"VIP Suite"`, `"kind":"write_failed"`, `"source_field":"other"`, `"year":2025`,
		`"household_cm_id":1000002`, `"person_cm_id":1000004`, `"suggested_session":"x"`,
		`"candidate_session_cm_ids":[1000003]`, `"occurrences":9`, `"first_seen":"2026-01-01 00:00:00.000Z"`,
		`"last_seen":"2026-01-01 00:00:00.000Z"`,
	}
	steps = slices.Grow(steps, len(observed))
	for _, field := range observed {
		steps = append(steps, staffWriteStep{
			name: "changing " + field + " is refused", collection: c, method: http.MethodPatch, onRow: true,
			body: `{"is_resolved":true,` + field + `}`, status: http.StatusNotFound,
			check: func(tb testing.TB, app core.App) {
				row := onlyRecord(tb, app, c)
				if row.GetBool("is_resolved") || row.GetString("raw_value") != "Cabin A" ||
					row.GetString("kind") != "unresolved_alias" || row.GetInt("household_cm_id") != 1000001 {
					tb.Errorf("row changed: resolved=%v raw=%q kind=%q household=%d", row.GetBool("is_resolved"),
						row.GetString("raw_value"), row.GetString("kind"), row.GetInt("household_cm_id"))
				}
			},
		})
	}
	runStaffWriteSteps(t, "bunking.manage user", false, []string{"bunking.manage"}, steps)

	// An admin keeps the full write the collection always gave them.
	runStaffWriteSteps(t, "is_admin user", true, nil, []staffWriteStep{
		{name: "create works", collection: c, method: http.MethodPost,
			body: `{"kind":"unknown_party","raw_value":"Cabin B","year":2026}`, status: http.StatusOK},
		{name: "rewriting raw_value works", collection: c, method: http.MethodPatch, onRow: true,
			body: `{"raw_value":"Cabin C"}`, status: http.StatusOK, check: fieldIs(c, "raw_value", "Cabin C")},
	})
}

// TestStaffWriteRulesDownRestoresThePreviousRules: down puts back exactly the rules production carried.
func TestStaffWriteRulesDownRestoresThePreviousRules(t *testing.T) {
	app := newStaffWriteRulesApp(t)
	if err := loadStaffWriteRulesMigration(t, app).Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	for _, name := range append(slices.Clone(apiOnlyCollections), "lodging_ingest_issues") {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		writeRules := map[string]*string{"create": col.CreateRule, "update": col.UpdateRule, "delete": col.DeleteRule}
		for label, r := range writeRules {
			if r == nil || *r != staffBunkingManage {
				t.Errorf("%s %sRule = %v, want %q", name, label, r, staffBunkingManage)
			}
		}
		wantRead := staffReadRule(name)
		readUnchanged := col.ListRule != nil && *col.ListRule == wantRead &&
			col.ViewRule != nil && *col.ViewRule == wantRead
		if !readUnchanged {
			t.Errorf("%s read rules changed: list=%v view=%v", name, col.ListRule, col.ViewRule)
		}
	}
}
