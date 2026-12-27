package rbac

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestSessionMaxNeverBelowGoal drives PocketBase's real router as the person who
// saves Manage > Registration. A session's Max and its budget goal sit in two
// config rows, so each write is checked against the other row of its season.
func TestSessionMaxNeverBelowGoal(t *testing.T) {
	const (
		url    = "/api/collections/config/records"
		goalID = "goalrow00000001"
		maxID  = "maxrow000000001"

		refused = "Max can't be below the goal"
	)
	headers := map[string]string{}
	factory := func(t testing.TB) *tests.TestApp {
		clear(headers)
		return newViewAsTestApp(t)
	}
	type row struct{ id, category, season, key, value string }
	goal := func(value string) row { return row{goalID, "budget", "2027", "session_1001", value} }
	limit := func(value string) row { return row{maxID, "session_availability", "2027", "1001", value} }
	cabinGoal := func(value string) row { return row{goalID, "budget", "2027", "session_2001", value} }
	cabinMax := func(value string) row { return row{maxID, "session_availability", "2027", "2001", value} }
	goalBody := func(season, key, value string) string {
		return `{"category":"budget","subcategory":"` + season + `","config_key":"` + key + `","value":` + value + `}`
	}
	maxBody := func(season, key, value string) string {
		return `{"category":"session_availability","subcategory":"` + season + `","config_key":"` + key +
			`","value":` + value + `}`
	}

	for _, tc := range []struct {
		name    string
		stored  []row
		update  string // a stored row's id; empty creates one
		body    string
		refused bool
	}{
		{"a first Max below the goal", []row{goal(`{"participant_goal":100}`)}, "",
			maxBody("2027", "1001", `{"capacity_override":99}`), true},
		{"a first Max at the goal", []row{goal(`{"participant_goal":100}`)}, "",
			maxBody("2027", "1001", `{"capacity_override":100}`), false},
		{"a first goal above the Max", []row{limit(`{"capacity_override":90}`)}, "",
			goalBody("2027", "session_1001", `{"participant_goal":91}`), true},
		{"a teen program's Max below its goal",
			[]row{{goalID, "budget", "2027", "type_scit", `{"participant_goal":40}`}}, "",
			maxBody("2027", "type_scit", `{"capacity_override":30}`), true},
		{"a Max below another season's goal", []row{goal(`{"participant_goal":100}`)}, "",
			maxBody("2026", "1001", `{"capacity_override":50}`), false},
		{"a Max below another session's goal", []row{goal(`{"participant_goal":100}`)}, "",
			maxBody("2027", "1002", `{"capacity_override":50}`), false},
		{"a Max with no goal set", []row{goal(`{"participant_goal":null}`)}, "",
			maxBody("2027", "1001", `{"capacity_override":5}`), false},
		{"a goal raised to the Max", []row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":90}`)}, goalID,
			`{"value":{"participant_goal":90}}`, false},
		{"a goal raised above the Max", []row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":90}`)}, goalID,
			`{"value":{"participant_goal":95}}`, true},
		{"a Max lowered below the goal", []row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":90}`)}, maxID,
			`{"value":{"capacity_override":70}}`, true},
		{"a Max blanked", []row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":90}`)}, maxID,
			`{"value":{"min_grade":3,"capacity_override":null}}`, false},
		{"a Max of 0, which is none", []row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":90}`)}, maxID,
			`{"value":{"capacity_override":0}}`, false},
		{
			"grades saved beside a pair that was already wrong",
			[]row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":70}`)}, maxID,
			`{"value":{"min_grade":3,"capacity_override":70}}`, false,
		},
		// A pair already wrong is put right one row at a time, so a step toward it passes
		{"a goal lowered in a pair that was already wrong",
			[]row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":50}`)}, goalID,
			`{"value":{"participant_goal":70}}`, false},
		{"a Max raised in a pair that was already wrong",
			[]row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":50}`)}, maxID,
			`{"value":{"capacity_override":75}}`, false},
		{"a goal raised in a pair that was already wrong",
			[]row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":50}`)}, goalID,
			`{"value":{"participant_goal":85}}`, true},
		{"a Max lowered in a pair that was already wrong",
			[]row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":50}`)}, maxID,
			`{"value":{"capacity_override":40}}`, true},
		// An all-gender cabin's typed 0 is no places (owner, 2026-12-26), so it is a Max like any other
		{"a cabin's Max of 0 below its goal", []row{cabinGoal(`{"participant_goal":8}`)}, "",
			maxBody("2027", "2001", `{"capacity_override":0}`), true},
		{"a cabin's Max of 0 with a goal of 0", []row{cabinGoal(`{"participant_goal":0}`)}, "",
			maxBody("2027", "2001", `{"capacity_override":0}`), false},
		{"a cabin's Max of 0 with no goal", nil, "",
			maxBody("2027", "2001", `{"capacity_override":0}`), false},
		{"a goal over a cabin's Max of 0", []row{cabinMax(`{"capacity_override":0}`)}, "",
			goalBody("2027", "session_2001", `{"participant_goal":8}`), true},
		{"a cabin's Max raised from 0 in a pair that was already wrong",
			[]row{cabinGoal(`{"participant_goal":8}`), cabinMax(`{"capacity_override":0}`)}, maxID,
			`{"value":{"capacity_override":5}}`, false},
		{"grades saved beside a cabin's 0 in a pair that was already wrong",
			[]row{cabinGoal(`{"participant_goal":8}`), cabinMax(`{"capacity_override":0}`)}, maxID,
			`{"value":{"min_grade":3,"capacity_override":0}}`, false},
		{"a goal over a 0 in a season that lists no such cabin",
			[]row{{maxID, "session_availability", "2026", "2001", `{"capacity_override":0}`}}, "",
			goalBody("2026", "session_2001", `{"participant_goal":8}`), false},
		{"a session's first Max below the goal, over a 0",
			[]row{goal(`{"participant_goal":80}`), limit(`{"capacity_override":0}`)}, maxID,
			`{"value":{"capacity_override":50}}`, true},
	} {
		s := tests.ApiScenario{
			Name: tc.name, Method: http.MethodPost, URL: url, Body: strings.NewReader(tc.body),
			TestAppFactory: factory, Headers: headers,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				authAs(t, headers, createUser(t, app, viewAsEmail, false, []string{"registration.manage"}))
				config, err := app.FindCollectionByNameOrId("config")
				if err != nil {
					t.Fatalf("find config: %v", err)
				}
				for _, r := range tc.stored {
					rec := core.NewRecord(config)
					rec.Id = r.id
					rec.Set("category", r.category)
					rec.Set("subcategory", r.season)
					rec.Set("config_key", r.key)
					rec.Set("value", r.value)
					mustSave(t, app, rec)
				}
				sessions := core.NewBaseCollection("camp_sessions")
				sessions.Fields.Add(&core.NumberField{Name: "cm_id"}, &core.NumberField{Name: "year"},
					&core.TextField{Name: "session_type"})
				mustSave(t, app, sessions)
				for cmID, kind := range map[int]string{1001: "main", 2001: "ag"} {
					rec := core.NewRecord(sessions)
					rec.Set("cm_id", cmID)
					rec.Set("year", 2027)
					rec.Set("session_type", kind)
					mustSave(t, app, rec)
				}
			},
			ExpectedStatus: http.StatusOK, ExpectedContent: []string{`"id"`},
		}
		if tc.update != "" {
			s.Method, s.URL = http.MethodPatch, url+"/"+tc.update
		}
		if tc.refused {
			s.ExpectedStatus, s.ExpectedContent = http.StatusBadRequest, []string{refused}
		}
		s.Test(t)
	}
}

// TestSessionMaxGuardHoldsForEveryone: an admin's save, and PocketBase's own
// admin screen, meet the same refusal.
func TestSessionMaxGuardHoldsForEveryone(t *testing.T) {
	headers := map[string]string{}
	s := tests.ApiScenario{
		Name: "an admin's Max below the goal", Method: http.MethodPost, URL: "/api/collections/config/records",
		Body: strings.NewReader(
			`{"category":"session_availability","subcategory":"2027","config_key":"1001","value":{"capacity_override":9}}`),
		TestAppFactory: newViewAsTestApp, Headers: headers,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
			authAs(t, headers, createUser(t, app, viewAsEmail, true, nil))
			config, err := app.FindCollectionByNameOrId("config")
			if err != nil {
				t.Fatalf("find config: %v", err)
			}
			rec := core.NewRecord(config)
			rec.Set("category", "budget")
			rec.Set("subcategory", "2027")
			rec.Set("config_key", "session_1001")
			rec.Set("value", `{"participant_goal":12}`)
			mustSave(t, app, rec)
		},
		ExpectedStatus: http.StatusBadRequest, ExpectedContent: []string{"(goal 12, Max 9)"},
	}
	s.Test(t)
}
