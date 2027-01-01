package rbac

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestSettingStaysInsideItsRange drives PocketBase's real router as the administrator who
// saves Summer > Setup. With a value outside its range stored, every Optimize fails and the
// API does not start, so the write is refused.
func TestSettingStaysInsideItsRange(t *testing.T) {
	const (
		url   = "/api/collections/config/records"
		rowID = "settingrow00001"

		boost   = `{"data_type":"float","min_value":1,"max_value":10}`
		penalty = `{"data_type":"integer","min_value":0,"max_value":10000}`
		floor   = `{"data_type":"float","min_value":1}`

		notFrom1To10  = "Must be a number from 1 to 10."
		notWholeTo10k = "Must be a whole number from 0 to 10000."
	)
	for _, tc := range []struct {
		name, metadata, stored string
		body                   string // empty creates the row instead, with `stored` as its value
		refused                string // what the refusal says; empty when the write is saved
	}{
		{"above the highest", boost, "2", `{"value":"10.1"}`, notFrom1To10},
		{"below the lowest", boost, "2", `{"value":"0.9"}`, notFrom1To10},
		{"a number, not text, above the highest", boost, "2", `{"value":50}`, notFrom1To10},
		{"blank", boost, "2", `{"value":""}`, notFrom1To10},
		{"a word", boost, "2", `{"value":"high"}`, notFrom1To10},
		{"the word for no number", boost, "2", `{"value":"NaN"}`, notFrom1To10},
		{"a row made with a value above the highest", boost, "50", "", notFrom1To10},
		{"below a lowest with no highest", floor, "2", `{"value":"0"}`, "Must be a number, 1 or more."},
		{"the lowest", boost, "2", `{"value":"1"}`, ""},
		{"the highest", boost, "2", `{"value":"10"}`, ""},
		{"between, with a point", boost, "2", `{"value":"2.5"}`, ""},
		// PocketBase keeps these two as text, which the API reads as a number only if it may have a point
		{"a fraction typed without its 0", penalty, "2000", `{"value":".5"}`, notWholeTo10k},
		{"a fraction typed after a 0", penalty, "2000", `{"value":"05.5"}`, notWholeTo10k},
		{"a fraction of a whole number", penalty, "2000", `{"value":"2000.5"}`, notWholeTo10k},
		{"a whole number typed after a 0", penalty, "2000", `{"value":"0500"}`, ""},
		// What is stored already is not what this write is about
		{"new words on a setting already outside", boost, "50", `{"description":"New words"}`, ""},
		{"a setting already outside put right", boost, "50", `{"value":"3"}`, ""},
		// A season's rows hold no range
		{"a row with no range", `null`, "80", `{"value":"900"}`, ""},
	} {
		headers := map[string]string{}
		s := tests.ApiScenario{
			Name: tc.name, Method: http.MethodPatch, URL: url + "/" + rowID, Body: strings.NewReader(tc.body),
			TestAppFactory: newViewAsTestApp, Headers: headers,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				authAs(t, headers, createUser(t, app, viewAsEmail, true, nil))
				if tc.body == "" {
					return
				}
				config, err := app.FindCollectionByNameOrId("config")
				if err != nil {
					t.Fatalf("find config: %v", err)
				}
				rec := core.NewRecord(config)
				rec.Id = rowID
				rec.Set("category", "objective")
				rec.Set("config_key", "made_up_setting")
				rec.Set("metadata", tc.metadata)
				rec.Set("value", tc.stored)
				mustSave(t, app, rec)
			},
			ExpectedStatus: http.StatusOK, ExpectedContent: []string{`"id"`},
		}
		if tc.body == "" {
			s.Method, s.URL = http.MethodPost, url
			s.Body = strings.NewReader(`{"category":"objective","config_key":"made_up_setting","metadata":` +
				tc.metadata + `,"value":` + tc.stored + `}`)
		}
		if tc.refused != "" {
			s.ExpectedStatus, s.ExpectedContent = http.StatusBadRequest, []string{tc.refused}
		}
		s.Test(t)
	}
}
