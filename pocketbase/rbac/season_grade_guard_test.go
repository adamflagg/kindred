package rbac

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestSessionGradesAreARange drives PocketBase's real router as the person who saves
// Manage > Registration.
func TestSessionGradesAreARange(t *testing.T) {
	const (
		url   = "/api/collections/config/records"
		rowID = "gradesrow000001"

		upsideDown  = "The lowest grade can't be above the highest."
		noSuchGrade = "Must be a grade from -4 (Infant) to 13 (past 12th)."
	)
	for _, tc := range []struct {
		name    string
		stored  string // the row's value; empty creates it with `value` instead
		value   string
		refused string // what the refusal says; empty when the write is saved
	}{
		{"a new row, lowest above the highest", "", `{"min_grade":6,"max_grade":5}`, upsideDown},
		{"a new row, both the same", "", `{"min_grade":6,"max_grade":6,"capacity_override":null}`, ""},
		{"a new row, both blank", "", `{"min_grade":null,"max_grade":null,"capacity_override":50}`, ""},
		{"lowest raised above the highest", `{"min_grade":3,"max_grade":5}`, `{"min_grade":6,"max_grade":5}`, upsideDown},
		{"highest lowered below the lowest", `{"min_grade":3,"max_grade":5}`, `{"min_grade":3,"max_grade":2}`, upsideDown},
		{"both moved up together", `{"min_grade":3,"max_grade":5}`, `{"min_grade":9,"max_grade":10}`, ""},
		{"the highest blanked", `{"min_grade":3,"max_grade":5}`, `{"min_grade":9,"max_grade":null}`, ""},
		{"above the last grade", `{"min_grade":3,"max_grade":5}`, `{"min_grade":3,"max_grade":14}`, noSuchGrade},
		{"below the first grade", `{"min_grade":3,"max_grade":5}`, `{"min_grade":-5,"max_grade":5}`, noSuchGrade},
		{"half a grade", `{"min_grade":3,"max_grade":5}`, `{"min_grade":3.5,"max_grade":5}`, noSuchGrade},
		{"a word", `{"min_grade":3,"max_grade":5}`, `{"min_grade":"K","max_grade":5}`, noSuchGrade},
		{"every grade CampMinder has", `{"min_grade":3,"max_grade":5}`, `{"min_grade":-4,"max_grade":13}`, ""},
		{"kindergarten", `{"min_grade":3,"max_grade":5}`, `{"min_grade":0,"max_grade":0}`, ""},
		// What is stored already is not what this write is about
		{"a Max on a row already upside down", `{"min_grade":6,"max_grade":5}`,
			`{"min_grade":6,"max_grade":5,"capacity_override":50}`, ""},
		{"a Max on a row with no such grade", `{"min_grade":3,"max_grade":99}`,
			`{"min_grade":3,"max_grade":99,"capacity_override":50}`, ""},
		{"a row already upside down put right", `{"min_grade":6,"max_grade":5}`, `{"min_grade":4,"max_grade":5}`, ""},
		{"a row with no grades in it", `80`, `75`, ""},
	} {
		headers := map[string]string{}
		s := tests.ApiScenario{
			Name: tc.name, Method: http.MethodPatch, URL: url + "/" + rowID,
			Body:           strings.NewReader(`{"value":` + tc.value + `}`),
			TestAppFactory: newViewAsTestApp, Headers: headers,
			BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				authAs(t, headers, createUser(t, app, viewAsEmail, true, nil))
				if tc.stored == "" {
					return
				}
				config, err := app.FindCollectionByNameOrId("config")
				if err != nil {
					t.Fatalf("find config: %v", err)
				}
				rec := core.NewRecord(config)
				rec.Id = rowID
				rec.Set("category", availabilityCategory)
				rec.Set("subcategory", "2027")
				rec.Set("config_key", "1001")
				rec.Set("value", tc.stored)
				mustSave(t, app, rec)
			},
			ExpectedStatus: http.StatusOK, ExpectedContent: []string{`"id"`},
		}
		if tc.stored == "" {
			s.Method, s.URL = http.MethodPost, url
			s.Body = strings.NewReader(
				`{"category":"session_availability","subcategory":"2027","config_key":"1001","value":` + tc.value + `}`)
		}
		if tc.refused != "" {
			s.ExpectedStatus, s.ExpectedContent = http.StatusBadRequest, []string{tc.refused}
		}
		s.Test(t)
	}
}
