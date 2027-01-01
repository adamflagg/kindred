//go:build !race

// Applies every JS migration, so CI runs it in the non-race "Migrated-schema
// tests" step; see main_anonymous_access_test.go for why.

package main

import (
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const cancelledAtMigration = "1500000306_camp_sessions_cancelled_at.js"

// seedCancelledSessions fills a season the way today's panel leaves it: the marks are in lodging_session_status.
func seedCancelledSessions(t *testing.T, app core.App) {
	t.Helper()
	run := func(query string, params dbx.Params) {
		if _, err := app.DB().NewQuery(query).Bind(params).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	session := func(cmID, year int, kind string, parent int) {
		run(`INSERT INTO camp_sessions (id, cm_id, year, session_type, parent_id, name)
			VALUES ({:id}, {:cm}, {:y}, {:k}, {:p}, 'x')`,
			dbx.Params{"id": fmt.Sprintf("s%d_%d", cmID, year), "cm": cmID, "y": year, "k": kind, "p": parent})
	}
	mark := func(cmID, year int, status, updated string) {
		run(`INSERT INTO lodging_session_status (id, session_cm_id, year, status, created, updated)
			VALUES ({:id}, {:cm}, {:y}, {:s}, '2026-01-01 08:00:00.000Z', {:u})`,
			dbx.Params{"id": fmt.Sprintf("m%d_%d", cmID, year), "cm": cmID, "y": year, "s": status, "u": updated})
	}

	session(1001, 2026, "family", 0) // cancelled, with an Adult Registration
	session(1002, 2026, "family_adult", 1001)
	mark(1001, 2026, "cancelled", "2026-03-05 18:30:00.000Z")
	session(1001, 2027, "family", 0) // the same CampMinder id a season later: it runs

	session(1003, 2026, "family", 0) // written as active by hand
	mark(1003, 2026, "active", "2026-03-06 18:30:00.000Z")

	session(1004, 2026, "family", 0) // it runs, though its Adult Registration was marked by itself
	session(1005, 2026, "family_adult", 1004)
	mark(1005, 2026, "cancelled", "2026-03-07 18:30:00.000Z")

	session(1006, 2026, "main", 0) // a main session, its all-gender cabin and its embedded one
	session(1007, 2026, "ag", 1006)
	session(1008, 2026, "embedded", 1006)
	mark(1006, 2026, "cancelled", "2026-03-08 18:30:00.000Z")

	session(1009, 2026, "family_adult", 9999) // its weekend is not stored, so its own mark stands
	mark(1009, 2026, "cancelled", "2026-03-09 18:30:00.000Z")

	mark(4040, 2026, "cancelled", "2026-03-10 18:30:00.000Z") // no such session
}

func TestCampSessionsCancelledAtCopiesTodaysMarks(t *testing.T) {
	app := newMigratedTestApp(t)
	migration := migrationNamed(t, app, cancelledAtMigration)
	if err := migration.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	seedCancelledSessions(t, app)
	statusRows := func() []map[string]any {
		var ids []string
		if err := app.DB().Select("id").From("lodging_session_status").OrderBy("id").Column(&ids); err != nil {
			t.Fatal(err)
		}
		rows := make([]map[string]any, 0, len(ids))
		for _, id := range ids {
			r, err := app.FindRecordById("lodging_session_status", id)
			if err != nil {
				t.Fatal(err)
			}
			rows = append(rows, r.PublicExport())
		}
		return rows
	}
	before := statusRows()

	if err := migration.Up(app); err != nil {
		t.Fatalf("up: %v", err)
	}

	col, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	field, ok := col.Fields.GetByName("cancelled_at").(*core.DateField)
	if !ok || field.Required || field.Hidden {
		t.Fatalf("cancelled_at = %#v, want an optional date everybody signed in may read",
			col.Fields.GetByName("cancelled_at"))
	}
	want := map[string]string{
		"s1001_2026": "2026-03-05 18:30:00.000Z",
		"s1002_2026": "2026-03-05 18:30:00.000Z",
		"s1006_2026": "2026-03-08 18:30:00.000Z",
		"s1007_2026": "2026-03-08 18:30:00.000Z",
		"s1009_2026": "2026-03-09 18:30:00.000Z",
	}
	got := map[string]string{}
	sessions, err := app.FindAllRecords("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range sessions {
		if at := s.GetString("cancelled_at"); at != "" {
			got[s.Id] = at
		}
	}
	if !maps.Equal(got, want) {
		t.Errorf("marked sessions = %v, want %v", got, want)
	}
	if len(sessions) != 10 {
		t.Errorf("%d sessions after the migration, want the 10 that were there", len(sessions))
	}
	if after := statusRows(); fmt.Sprint(after) != fmt.Sprint(before) {
		t.Errorf("lodging_session_status changed:\n%v\nwas\n%v", after, before)
	}
}

func TestCampSessionsCancelledAtWayBackTakesOnlyItsOwn(t *testing.T) {
	app := newMigratedTestApp(t)
	migration := migrationNamed(t, app, cancelledAtMigration)
	fields := func() []string {
		col, err := app.FindCollectionByNameOrId("camp_sessions")
		if err != nil {
			t.Fatal(err)
		}
		return col.Fields.FieldNames()
	}
	upFields, upRules := fields(), collectionRules(t, app)
	if err := migration.Down(app); err != nil {
		t.Fatalf("down: %v", err)
	}
	downFields, downRules := fields(), collectionRules(t, app)

	if want := slices.DeleteFunc(slices.Clone(upFields), func(f string) bool { return f == "cancelled_at" }); len(
		want) != len(upFields)-1 || !slices.Equal(downFields, want) {
		t.Errorf("fields after down = %v, want %v", downFields, want)
	}
	for key, rule := range downRules {
		switch {
		case key == "camp_sessions.updateRule":
			if rule != `"@request.auth.is_admin = true"` {
				t.Errorf("%s went back to %s, want admins alone", key, rule)
			}
		case rule != upRules[key]:
			t.Errorf("%s changed from %s to %s", key, rule, upRules[key])
		}
	}
	if err := migration.Up(app); err != nil {
		t.Fatalf("up again: %v", err)
	}
	if again := collectionRules(t, app); !maps.Equal(again, upRules) {
		t.Error("going up again does not give the same rules")
	}
}

// Owner ruling 379: whoever can open Manage > Registration (registration.manage) may mark a session cancelled. The rest
// of the row is CampMinder's, or saved by Kindred's server (fees and names), and stays with admins.
func TestOnlyRegistrationManageMarksASessionCancelled(t *testing.T) {
	app := newMigratedTestApp(t)
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatalf("build router: %v", err)
	}
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatalf("build mux: %v", err)
	}
	// The rule is what is asked about, not whether the value would be stored.
	admitted := false
	app.OnRecordUpdateRequest("camp_sessions").BindFunc(func(*core.RecordRequestEvent) error {
		admitted = true
		return errProbeAdmitted
	})
	sessions, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	session := core.NewRecord(sessions)
	session.Load(map[string]any{"cm_id": 1001, "year": 2026, "name": "Session 2", "session_type": "main", "price": 100})
	if err = app.SaveNoValidate(session); err != nil {
		t.Fatal(err)
	}
	try := func(token, body string) bool {
		admitted = false
		req := httptest.NewRequest(http.MethodPatch, "/api/collections/camp_sessions/records/"+session.Id,
			strings.NewReader(body))
		req.Header.Set("Authorization", token)
		req.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(httptest.NewRecorder(), req)
		return admitted
	}

	const mark = `"cancelled_at": "2026-03-05 18:30:00.000Z"`
	for _, r := range everyReader(t) {
		token, _ := r.signIn(t, app)
		may := r.admin || slices.Contains(r.permissions, registrationManage)
		for name, body := range map[string]string{"mark": "{" + mark + "}", "take the mark off": `{"cancelled_at": ""}`} {
			if got := try(token, body); got != may {
				t.Errorf("%s, %s: admitted = %v, want %v", r.name, name, got, may)
			}
		}
		// Every other field, alone and beside the mark. A field a later migration adds is asked about too: its author
		// decides who writes it, and names it in the rule.
		for _, field := range sessions.Fields.FieldNames() {
			if field == "cancelled_at" || field == core.FieldNameId {
				continue
			}
			for _, body := range []string{
				fmt.Sprintf(`{%q: 1}`, field), fmt.Sprintf(`{%s, %q: 1}`, mark, field), fmt.Sprintf(`{%s, %q: null}`, mark, field),
			} {
				if got := try(token, body); got != r.admin {
					t.Errorf("%s, %s: admitted = %v, want %v", r.name, body, got, r.admin)
				}
			}
		}
		if got := try(token, `{`+mark+`, "price+": 5}`); got != r.admin {
			t.Errorf("%s, a fee changed with price+: admitted = %v, want %v", r.name, got, r.admin)
		}
	}
}
