//go:build !race

// Applies every JS migration, so CI runs it in the non-race "Migrated-schema
// tests" step; see main_anonymous_access_test.go for why.

package main

import (
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const bunkingManage = "bunking.manage"

// Who reads a table over PocketBase's own API. Kindred's server reads as a superuser and is not held by these.
const (
	readByEverybody = "everybody signed in"
	readByBunking   = "holders of bunking.manage, and admins"
	readByAdmins    = "admins"
)

// Owner rulings 305, 307 and 309, 2026-12-28. The tables that stay as they were are here because each one looks
// like it belongs with its neighbors and does not: a page reads it for the people named.
var screenReaders = map[string]string{
	// A weekend plan that is not final, as summer's bunk_assignments_draft.
	"lodging_assignments_draft": readByBunking,
	// Weekend Setup: the note on a room, and the typed cabin names that matched nothing.
	"lodging_units":         readByBunking,
	"lodging_areas":         readByBunking,
	"lodging_unit_aliases":  readByBunking,
	"lodging_ingest_issues": readByBunking,
	// No page asks for these; the boards get theirs from the server.
	"lodging_assignments":          readByAdmins,
	"lodging_assignment_history":   readByAdmins,
	"lodging_field_mappings":       readByAdmins,
	"lodging_friend_groups":        readByAdmins,
	"lodging_friend_group_members": readByAdmins,
	"lodging_slot_merges":          readByAdmins,
	"attendee_status_history":      readByAdmins,
	"divisions":                    readByAdmins,
	// The step-by-step record of how a request was read.
	"debug_pipeline_traces": readByAdmins,

	// Unchanged: the state of the last upload and the Changed list, on Requests.
	"debug_pipeline_runs":    readByBunking,
	"debug_pipeline_summary": readByBunking,
	// Unchanged: Camperships mutes a cancelled weekend for people without bunking.manage.
	"lodging_session_status": readByEverybody,
}

// reader is one kind of user.
type reader struct {
	name        string
	signedIn    bool
	admin       bool
	permissions []string
}

func (r reader) mayRead(who string) bool {
	switch who {
	case readByEverybody:
		return r.signedIn
	case readByBunking:
		return r.admin || slices.Contains(r.permissions, bunkingManage)
	default:
		return r.admin
	}
}

// everyReader is: signed out, no role, each permission alone, every permission together, and an admin.
func everyReader(t *testing.T) []reader {
	t.Helper()
	source, err := os.ReadFile("../bunking/rbac/permissions.py")
	if err != nil {
		t.Fatalf("read the permission list: %v", err)
	}
	readers := []reader{{name: "signed out"}, {name: "no role", signedIn: true}}
	named := regexp.MustCompile(`(?m)^ {4}[A-Z_]+ = "([a-z_.]+)"$`).FindAllSubmatch(source, -1)
	all := make([]string, 0, len(named))
	for _, m := range named {
		all = append(all, string(m[1]))
		readers = append(readers, reader{name: "only " + string(m[1]), signedIn: true, permissions: []string{string(m[1])}})
	}
	if !slices.Contains(all, bunkingManage) || len(all) < 5 {
		t.Fatalf("read %v from permissions.py, which is not the permission list", all)
	}
	return append(readers,
		reader{name: "every permission", signedIn: true, permissions: all},
		reader{name: "admin", signedIn: true, admin: true})
}

func (r reader) signIn(t *testing.T, app core.App) (token, id string) {
	t.Helper()
	if !r.signedIn {
		return "", ""
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	u := core.NewRecord(users)
	u.SetEmail("reader-" + core.GenerateDefaultRandomId() + "@example.com")
	u.SetRandomPassword()
	u.Set("is_admin", r.admin)
	u.Set("cached_permissions", r.permissions)
	if err = app.SaveNoValidate(u); err != nil {
		t.Fatalf("seed %s: %v", r.name, err)
	}
	if token, err = u.NewAuthToken(); err != nil {
		t.Fatalf("token for %s: %v", r.name, err)
	}
	return token, u.Id
}

func TestTheServerRefusesTheTablesThePagesHide(t *testing.T) {
	p := newRuleProbe(t)
	var probed []string
	for _, r := range everyReader(t) {
		token, id := r.signIn(t, p.app)
		for _, c := range p.collections {
			who, listed := screenReaders[c.Name]
			if !listed {
				continue
			}
			probed = append(probed, c.Name)
			for _, a := range []probeAction{probeList, probeView} {
				got, ok := p.controlled(t, c, a, token, id)
				if want := r.mayRead(who); ok && got != want {
					t.Errorf("%s, %s %s: admitted = %v, want %v (it is for %s; rule %s)",
						r.name, a.name, c.Name, got, want, who, p.liveRule(c, a))
				}
			}
		}
	}
	for name := range screenReaders {
		requireProbed(t, probed, name)
	}
}

// Owner ruling 306, 2026-12-28: a camper's record goes to browsers without the parents' emails and names. The server
// reads them itself, as a superuser, for Camperships, form matching, request reading and the Analytics download.
func TestAPersonIsSentWithoutTheParentsEmailsAndNames(t *testing.T) {
	const private = "PRIVATE-PARENT"
	parentFields := []string{"primary_email", "secondary_email", "parent_names"}

	app := newMigratedTestApp(t)
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatalf("build router: %v", err)
	}
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatalf("build mux: %v", err)
	}
	save := func(collection string, values map[string]any) *core.Record {
		col, findErr := app.FindCollectionByNameOrId(collection)
		if findErr != nil {
			t.Fatalf("find %s: %v", collection, findErr)
		}
		r := core.NewRecord(col)
		if col.IsAuth() {
			r.SetRandomPassword()
		}
		r.Load(values)
		if err = app.SaveNoValidate(r); err != nil {
			t.Fatalf("seed %s: %v", collection, err)
		}
		return r
	}
	person := save("persons", map[string]any{
		"cm_id": 1000011, "year": 2026, "first_name": "Pilar", "last_name": "Birdsong",
		"primary_email": private + "@example.com", "secondary_email": private + "-2@example.com",
		"parent_names": []map[string]string{{"first": private, "last": "Birdsong"}},
	})
	attendee := save("attendees", map[string]any{"person": person.Id, "person_id": 1000011, "year": 2026})
	superuser := save(core.CollectionNameSuperusers, map[string]any{"email": "service@example.com"})
	serviceToken, err := superuser.NewAuthToken()
	if err != nil {
		t.Fatalf("superuser token: %v", err)
	}

	send := func(path, token string) (int, string) {
		req := httptest.NewRequest(http.MethodGet, "/api/collections/"+path, http.NoBody)
		req.Header.Set("Authorization", token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}
	reads := map[string]string{
		"list":   "persons/records?filter=" + url.QueryEscape("year = 2026"),
		"view":   "persons/records/" + person.Id,
		"fields": "persons/records/" + person.Id + "?fields=first_name,primary_email,secondary_email,parent_names",
		"expand": "attendees/records/" + attendee.Id + "?expand=person",
	}

	for name, path := range reads {
		if _, reply := send(path, serviceToken); !strings.Contains(reply, private) {
			t.Errorf("the server's own read, %s: the parents' fields are gone: %s", name, reply)
		}
	}
	for _, r := range everyReader(t) {
		token, _ := r.signIn(t, app)
		for name, path := range reads {
			status, reply := send(path, token)
			if got := strings.Contains(reply, "Pilar"); got != r.signedIn {
				t.Errorf("%s, %s: got the person = %v, want %v (status %d)", r.name, name, got, r.signedIn, status)
			}
			if strings.Contains(reply, private) {
				t.Errorf("%s, %s: the parents' emails or names were sent", r.name, name)
			}
		}
		if !r.signedIn {
			continue
		}
		_, reply := send(reads["view"], token)
		var row map[string]any
		if err = json.Unmarshal([]byte(reply), &row); err != nil {
			t.Fatalf("%s: %v", r.name, err)
		}
		for _, field := range parentFields {
			if _, sent := row[field]; sent {
				t.Errorf("%s: %s was sent", r.name, field)
			}
			// Asking who has an address would give it away one guess at a time.
			ask := "persons/records?filter=" + url.QueryEscape(field+` ~ "PRIVATE"`)
			if status, _ := send(ask, token); status != http.StatusBadRequest {
				t.Errorf("%s: a filter on %s answered %d, want 400", r.name, field, status)
			}
		}
	}
}

// The way back opens what the way up closed and touches nothing else: neither a write rule nor another table.
func TestServerFollowsScreenWayBackOpensOnlyWhatItClosed(t *testing.T) {
	app := newMigratedTestApp(t)
	migration := migrationNamed(t, app, "1500000301_server_follows_screen.js")
	up := collectionRules(t, app)
	if err := migration.Down(app); err != nil {
		t.Fatal(err)
	}
	down := collectionRules(t, app)

	changed := map[string]bool{}
	for key, before := range down {
		if before == up[key] {
			continue
		}
		table, what, _ := strings.Cut(key, ".")
		changed[table] = true
		if what == "listRule" || what == "viewRule" {
			want := `"@request.auth.id != """`
			if table == "debug_pipeline_traces" {
				want = `"@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage""`
			}
			if before != want {
				t.Errorf("%s went back to %s, want %s", key, before, want)
			}
		} else if table != "persons" || what != "hidden" {
			t.Errorf("%s changed from %s to %s", key, before, up[key])
		}
	}
	want := map[string]bool{"persons": true}
	for table := range screenReaders {
		if !slices.Contains([]string{"debug_pipeline_runs", "debug_pipeline_summary", "lodging_session_status"}, table) {
			want[table] = true
		}
	}
	if !maps.Equal(changed, want) {
		t.Errorf("tables changed = %v, want %v", changed, want)
	}

	if err := migration.Up(app); err != nil {
		t.Fatal(err)
	}
	if again := collectionRules(t, app); !maps.Equal(again, up) {
		t.Error("going up again does not give the same rules")
	}
}

// collectionRules is every rule of every table, as "table.rule", and its hidden fields, as "table.hidden".
func collectionRules(t *testing.T, app core.App) map[string]string {
	t.Helper()
	collections, err := app.FindAllCollections()
	if err != nil {
		t.Fatalf("list collections: %v", err)
	}
	rules := map[string]string{}
	for _, c := range collections {
		for _, a := range []probeAction{probeList, probeView, probeCreate, probeUpdate, probeDelete} {
			rules[c.Name+"."+a.name+"Rule"] = ruleString(a.rule(c))
		}
		var hidden []string
		for _, f := range c.Fields {
			if f.GetHidden() {
				hidden = append(hidden, f.GetName())
			}
		}
		rules[c.Name+".hidden"] = strings.Join(hidden, ",")
	}
	return rules
}
