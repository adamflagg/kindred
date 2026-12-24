package rbac

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestConfigWriteGuardByCategory drives PocketBase's real router as someone who
// holds registration.manage and is not an admin. Manage > Registration saves
// three config categories, and only the date rows carry any metadata, so the
// guard must decide from the row's `category` column. Everything else, a blank
// or unknown category included, stays admin-only.
func TestConfigWriteGuardByCategory(t *testing.T) {
	const (
		url   = "/api/collections/config/records"
		rowID = "configrow000001"

		wrongCategory = "Admin access required for this config category"
		cannotMove    = "Cannot change config category"
	)
	headers := map[string]string{}
	factory := func(t testing.TB) *tests.TestApp {
		clear(headers)
		return newViewAsTestApp(t)
	}
	// asManager signs in the caller and, for an update, stores a row in storedCategory.
	asManager := func(storedCategory string, isUpdate bool) func(testing.TB, *tests.TestApp, *core.ServeEvent) {
		return func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
			authAs(t, headers, createUser(t, app, viewAsEmail, false, []string{"registration.manage"}))
			if !isUpdate {
				return
			}
			config, err := app.FindCollectionByNameOrId("config")
			if err != nil {
				t.Fatalf("find config: %v", err)
			}
			row := core.NewRecord(config)
			row.Id = rowID
			row.Set("category", storedCategory)
			row.Set("config_key", "before")
			mustSave(t, app, row)
		}
	}

	creates := []struct {
		name, body string
		wantStatus int
		wantBody   string
	}{
		{"a participant goal", `{"category":"budget","config_key":"after"}`, http.StatusOK, `"config_key":"after"`},
		{
			"a grade range, cap or Limited number", `{"category":"session_availability","config_key":"after"}`,
			http.StatusOK, `"config_key":"after"`,
		},
		{"a registration date", `{"category":"registration","config_key":"after"}`, http.StatusOK, `"config_key":"after"`},
		{"a solver row", `{"category":"solver","config_key":"after"}`, http.StatusForbidden, wrongCategory},
		{"a blank category", `{"category":"","config_key":"after"}`, http.StatusForbidden, wrongCategory},
		{"no category", `{"config_key":"after"}`, http.StatusForbidden, wrongCategory},
		{"an unknown category", `{"category":"Budget","config_key":"after"}`, http.StatusForbidden, wrongCategory},
		{
			// The label the guard used to trust. Anyone can put it in a body.
			"a solver row labeled registration in its metadata",
			`{"category":"solver","config_key":"after","metadata":{"business_category":"registration"}}`,
			http.StatusForbidden, wrongCategory,
		},
	}
	for _, tc := range creates {
		s := tests.ApiScenario{
			Name: "create " + tc.name, Method: http.MethodPost, URL: url, Body: strings.NewReader(tc.body),
			TestAppFactory: factory, BeforeTestFunc: asManager("", false), Headers: headers,
			ExpectedStatus: tc.wantStatus, ExpectedContent: []string{tc.wantBody},
		}
		s.Test(t)
	}

	updates := []struct {
		name, stored, body string
		wantStatus         int
		wantBody           string
	}{
		{"a participant goal", "budget", `{"config_key":"after"}`, http.StatusOK, `"config_key":"after"`},
		{
			"a grade range, cap or Limited number", "session_availability", `{"config_key":"after"}`,
			http.StatusOK, `"config_key":"after"`,
		},
		{"a registration date", "registration", `{"config_key":"after"}`, http.StatusOK, `"config_key":"after"`},
		{"a solver row", "solver", `{"config_key":"after"}`, http.StatusForbidden, wrongCategory},
		{"a row with no category", "", `{"config_key":"after"}`, http.StatusForbidden, wrongCategory},
		{
			"a solver row relabeled budget in the same write", "solver", `{"category":"budget"}`,
			http.StatusForbidden, wrongCategory,
		},
		{"a goal moved to solver", "budget", `{"category":"solver"}`, http.StatusForbidden, cannotMove},
		{"a goal with its category blanked", "budget", `{"category":""}`, http.StatusForbidden, cannotMove},
	}
	for _, tc := range updates {
		s := tests.ApiScenario{
			Name: "update " + tc.name, Method: http.MethodPatch, URL: url + "/" + rowID, Body: strings.NewReader(tc.body),
			TestAppFactory: factory, BeforeTestFunc: asManager(tc.stored, true), Headers: headers,
			ExpectedStatus: tc.wantStatus, ExpectedContent: []string{tc.wantBody},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				if tc.wantStatus == http.StatusOK {
					return
				}
				row, err := app.FindRecordById("config", rowID)
				if err != nil {
					t.Fatalf("find the row: %v", err)
				}
				if got := row.GetString("category") + "/" + row.GetString("config_key"); got != tc.stored+"/before" {
					t.Errorf("the refused write landed: row is %q", got)
				}
			},
		}
		s.Test(t)
	}
}
