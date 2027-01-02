package rbac

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	csCancelledID = "sessioncancel01"
	csCabinID     = "sessioncabin001" // the all-gender session of the cancelled one: it carries the same date
	csRunningID   = "sessionrunning1"
	csMarkedAt    = "2027-03-05 18:30:00.000Z"

	csScenariosURL = "/api/collections/saved_scenarios/records"
	csGroupsURL    = "/api/collections/locked_groups/records"
	csMembersURL   = "/api/collections/locked_group_members/records"

	csScenarioRefused = "This session was cancelled, so its scenarios can't be changed."
	csGroupRefused    = "This session was cancelled, so its friend groups can't be deleted or moved."
	csMemberRefused   = "This session was cancelled, so nobody can be taken out of its friend groups."
)

// csRows are one session's plan, as a board left open holds it.
type csRows struct{ scenario, group, member string }

var (
	csOfCancelled = csRows{"plancancelled01", "groupcancelled1", "membercancel001"}
	csOfCabin     = csRows{"plancabin000001", "groupcabin00001", "membercabin0001"}
	csOfRunning   = csRows{"planrunning0001", "grouprunning001", "memberrunning01"}
)

// newPlansApp has a cancelled session, its all-gender session and a running one, each with a scenario, a friend group
// and somebody in it. The fields and rules are the ones migrations 1500000021, 1500000024, 1500000025 and 1500000074
// give.
func newPlansApp(t testing.TB) *tests.TestApp {
	t.Helper()
	app := newViewAsTestApp(t)

	collection := func(name string, fields ...core.Field) *core.Collection {
		c := core.NewBaseCollection(name)
		c.Fields.Add(fields...)
		rule := types.Pointer(bunkingManageRule)
		c.ListRule, c.ViewRule, c.CreateRule, c.UpdateRule, c.DeleteRule = rule, rule, rule, rule, rule
		mustSave(t, app, c)
		return c
	}
	sessions := collection("camp_sessions", &core.TextField{Name: "name"}, &core.TextField{Name: "session_type"},
		&core.DateField{Name: "cancelled_at"})
	scenarios := collection("saved_scenarios", &core.TextField{Name: "name"},
		&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1, Required: true})
	groups := collection("locked_groups", &core.TextField{Name: "color"},
		&core.RelationField{Name: "scenario", CollectionId: scenarios.Id, MaxSelect: 1, Required: true, CascadeDelete: true},
		&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1, Required: true})
	members := collection("locked_group_members", &core.TextField{Name: "attendee"},
		&core.RelationField{Name: "group", CollectionId: groups.Id, MaxSelect: 1, Required: true, CascadeDelete: true})

	add := func(c *core.Collection, id string, values map[string]any) {
		r := core.NewRecord(c)
		r.Id = id
		r.Load(values)
		mustSave(t, app, r)
	}
	for _, s := range []struct {
		id, cancelledAt string
		rows            csRows
	}{
		{csCancelledID, csMarkedAt, csOfCancelled},
		{csCabinID, csMarkedAt, csOfCabin},
		{csRunningID, "", csOfRunning},
	} {
		add(sessions, s.id, map[string]any{"name": "Session", "cancelled_at": s.cancelledAt})
		add(scenarios, s.rows.scenario, map[string]any{"name": "Plan A", "session": s.id})
		add(groups, s.rows.group, map[string]any{"color": "#ff0000", "scenario": s.rows.scenario, "session": s.id})
		add(members, s.rows.member, map[string]any{"attendee": "one", "group": s.rows.group})
	}
	return app
}

// csSend sends requests through PocketBase's real router, one after the other on the same app.
func csSend(t *testing.T, app core.App, who *core.Record) func(method, url, body string) (status int, answer string) {
	t.Helper()
	r, err := apis.NewRouter(app)
	if err != nil {
		t.Fatalf("router: %v", err)
	}
	mux, err := r.BuildMux()
	if err != nil {
		t.Fatalf("mux: %v", err)
	}
	token, err := who.NewAuthToken()
	if err != nil {
		t.Fatalf("auth token: %v", err)
	}
	return func(method, url, body string) (int, string) {
		req := httptest.NewRequest(method, url, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}
}

func csMark(t *testing.T, app core.App, sessionID, at string) {
	t.Helper()
	session, err := app.FindRecordById("camp_sessions", sessionID)
	if err != nil {
		t.Fatalf("find session: %v", err)
	}
	session.Set("cancelled_at", at)
	mustSave(t, app, session)
}

func csStored(t *testing.T, app core.App, collection, id string) *core.Record {
	t.Helper()
	r, err := app.FindRecordById(collection, id)
	if err != nil {
		t.Fatalf("%s %s is gone: %v", collection, id, err)
	}
	return r
}

// TestACancelledWeekendIsCalledAWeekend: the scenarios of a Family Camp or an adult weekend are in the same table, and
// its board says "weekend" (closed_words in api/utils/cancelled.py).
func TestACancelledWeekendIsCalledAWeekend(t *testing.T) {
	app := newPlansApp(t)
	defer app.Cleanup()
	send := csSend(t, app, createUser(t, app, viewAsEmail, false, []string{"bunking.manage"}))
	for kind, called := range map[string]string{
		"family": "weekend", "adult": "weekend", "family_adult": "weekend", "main": "session", "ag": "session", "": "session",
	} {
		session := csStored(t, app, "camp_sessions", csCancelledID)
		session.Set("session_type", kind)
		mustSave(t, app, session)
		want := "This " + called + " was cancelled, so its scenarios can't be changed."
		for _, method := range []string{http.MethodPatch, http.MethodDelete} {
			status, answer := send(method, csScenariosURL+"/"+csOfCancelled.scenario, `{"name":"Plan B"}`)
			if status != http.StatusBadRequest || !strings.Contains(answer, want) {
				t.Errorf("%q, %s: got %d %s, want 400 %q", kind, method, status, answer, want)
			}
		}
	}
}

// TestAnOpenBoardCannotChangeACancelledSessionsPlans: a board left open writes straight to PocketBase. While its
// session is marked cancelled, nothing that taking the mark off would not bring back gets through, for staff and
// admins alike.
func TestAnOpenBoardCannotChangeACancelledSessionsPlans(t *testing.T) {
	type write struct{ name, method, url, body, refusal string }
	writes := func(sessionID string, rows csRows) []write {
		return []write{
			{"rename", http.MethodPatch, csScenariosURL + "/" + rows.scenario, `{"name":"Plan B"}`, csScenarioRefused},
			{"create", http.MethodPost, csScenariosURL, `{"name":"Plan C","session":"` + sessionID + `"}`, csScenarioRefused},
			{"take a camper out of a friend group", http.MethodDelete, csMembersURL + "/" + rows.member, "", csMemberRefused},
			{"delete a friend group", http.MethodDelete, csGroupsURL + "/" + rows.group, "", csGroupRefused},
			{"delete", http.MethodDelete, csScenariosURL + "/" + rows.scenario, "", csScenarioRefused},
		}
	}
	for _, who := range []struct {
		name    string
		isAdmin bool
		perms   []string
	}{
		{"staff", false, []string{"bunking.manage"}},
		{"an admin", true, nil},
	} {
		t.Run(who.name, func(t *testing.T) {
			app := newPlansApp(t)
			defer app.Cleanup()
			send := csSend(t, app, createUser(t, app, viewAsEmail, who.isAdmin, who.perms))

			for _, s := range []struct {
				name, id string
				rows     csRows
			}{{"cancelled", csCancelledID, csOfCancelled}, {"its all-gender session", csCabinID, csOfCabin}} {
				for _, w := range writes(s.id, s.rows) {
					status, answer := send(w.method, w.url, w.body)
					if status != http.StatusBadRequest || !strings.Contains(answer, w.refusal) {
						t.Errorf("%s, %s: got %d %s, want 400 %q", s.name, w.name, status, answer, w.refusal)
					}
				}
				if got := csStored(t, app, "saved_scenarios", s.rows.scenario).GetString("name"); got != "Plan A" {
					t.Errorf("%s: the scenario is now called %q", s.name, got)
				}
				csStored(t, app, "locked_groups", s.rows.group)
				csStored(t, app, "locked_group_members", s.rows.member)
			}

			// The mark comes off: everything works again, as it does for a session that was never marked.
			csMark(t, app, csCancelledID, "")
			for _, s := range []struct {
				name, id string
				rows     csRows
			}{{"mark taken off", csCancelledID, csOfCancelled}, {"never marked", csRunningID, csOfRunning}} {
				for _, w := range writes(s.id, s.rows) {
					if status, answer := send(w.method, w.url, w.body); status >= http.StatusBadRequest {
						t.Errorf("%s, %s: got %d %s, want it saved", s.name, w.name, status, answer)
					}
				}
			}
		})
	}
}

// TestAScenarioCannotMoveAcrossACancelledSession: the session it leaves counts like the one it goes to.
func TestAScenarioCannotMoveAcrossACancelledSession(t *testing.T) {
	app := newPlansApp(t)
	defer app.Cleanup()
	send := csSend(t, app, createUser(t, app, viewAsEmail, false, []string{"bunking.manage"}))
	for from, to := range map[string]string{
		csOfCancelled.scenario: csRunningID,
		csOfRunning.scenario:   csCancelledID,
	} {
		status, answer := send(http.MethodPatch, csScenariosURL+"/"+from, `{"session":"`+to+`"}`)
		if status != http.StatusBadRequest || !strings.Contains(answer, csScenarioRefused) {
			t.Errorf("%s to %s: got %d %s, want it refused", from, to, status, answer)
		}
	}
}

// TestACancelledSessionsFriendGroupCannotBeMovedAway: a changed row can take somebody out of a group, or the group out
// of its session, as surely as a delete.
func TestACancelledSessionsFriendGroupCannotBeMovedAway(t *testing.T) {
	app := newPlansApp(t)
	defer app.Cleanup()
	send := csSend(t, app, createUser(t, app, viewAsEmail, false, []string{"bunking.manage"}))
	for _, w := range []struct{ name, url, body, refusal string }{
		{"a camper to another group", csMembersURL + "/" + csOfCancelled.member,
			`{"group":"` + csOfRunning.group + `"}`, csMemberRefused},
		{"a group to another session", csGroupsURL + "/" + csOfCancelled.group,
			`{"session":"` + csRunningID + `"}`, csGroupRefused},
		{"a group to another scenario", csGroupsURL + "/" + csOfCancelled.group,
			`{"scenario":"` + csOfRunning.scenario + `"}`, csGroupRefused},
	} {
		status, answer := send(http.MethodPatch, w.url, w.body)
		if status != http.StatusBadRequest || !strings.Contains(answer, w.refusal) {
			t.Errorf("%s: got %d %s, want 400 %q", w.name, status, answer, w.refusal)
		}
	}
}

// TestACancelledSessionsFriendGroupCanStillBeRecolored: nothing is lost by it, and staff can set it back.
func TestACancelledSessionsFriendGroupCanStillBeRecolored(t *testing.T) {
	app := newPlansApp(t)
	defer app.Cleanup()
	send := csSend(t, app, createUser(t, app, viewAsEmail, false, []string{"bunking.manage"}))
	status, answer := send(http.MethodPatch, csGroupsURL+"/"+csOfCancelled.group, `{"color":"#00ff00"}`)
	if status != http.StatusOK {
		t.Errorf("got %d %s, want it saved", status, answer)
	}
}

// TestTheServersOwnJobsStillChangeACancelledSessionsPlans: FastAPI signs in as a superuser, and the Go jobs and
// migrations save without a request.
func TestTheServersOwnJobsStillChangeACancelledSessionsPlans(t *testing.T) {
	t.Run("a superuser's request", func(t *testing.T) {
		app := newPlansApp(t)
		defer app.Cleanup()
		send := csSend(t, app, createSuperuser(t, app))
		for _, w := range [][3]string{
			{http.MethodPatch, csScenariosURL + "/" + csOfCancelled.scenario, `{"name":"Plan B"}`},
			{http.MethodPost, csScenariosURL, `{"name":"Plan C","session":"` + csCancelledID + `"}`},
			{http.MethodDelete, csMembersURL + "/" + csOfCancelled.member, ""},
			{http.MethodDelete, csGroupsURL + "/" + csOfCancelled.group, ""},
			{http.MethodDelete, csScenariosURL + "/" + csOfCancelled.scenario, ""},
		} {
			if status, answer := send(w[0], w[1], w[2]); status >= http.StatusBadRequest {
				t.Errorf("%s %s: got %d %s, want it saved", w[0], w[1], status, answer)
			}
		}
	})
	t.Run("a job's save and delete", func(t *testing.T) {
		app := newPlansApp(t)
		defer app.Cleanup()
		scenario := csStored(t, app, "saved_scenarios", csOfCancelled.scenario)
		scenario.Set("session", csRunningID)
		mustSave(t, app, scenario)
		for collection, id := range map[string]string{
			"locked_group_members": csOfCabin.member, "saved_scenarios": csOfCancelled.scenario,
		} {
			if err := app.Delete(csStored(t, app, collection, id)); err != nil {
				t.Errorf("delete from %s: %v", collection, err)
			}
		}
	})
}
