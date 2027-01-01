package rbac

import (
	"math"
	"reflect"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// The grades CampMinder has, as persons.grade holds them (sync/persons.go extractGrade). Manage >
// Registration offers 2nd to 12th of them.
const (
	firstGrade = -4
	lastGrade  = 13
)

// registerSeasonGradeGuard refuses a session's grades when one is no grade, or the lowest is above
// the highest: Analytics > Availability would then show every grade as outside the session. The page
// refuses such a pair first (gradeProblem in seasonSetupModel.ts); this holds for PocketBase's own
// admin screen too.
func registerSeasonGradeGuard(app core.App) {
	app.OnRecordCreateRequest("config").BindFunc(guardSeasonGrades)
	app.OnRecordUpdateRequest("config").BindFunc(guardSeasonGrades)
}

func guardSeasonGrades(e *core.RecordRequestEvent) error {
	if e.Record.GetString("category") != availabilityCategory {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	grades := seasonGrades(e.Record)
	// A write that leaves the grades alone passes, whatever is stored.
	if reflect.DeepEqual(grades, seasonGrades(e.Record.Original())) {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	if !isGradeOrBlank(grades[0]) || !isGradeOrBlank(grades[1]) {
		return apis.NewBadRequestError("Must be a grade from -4 (Infant) to 13 (past 12th).", nil)
	}
	lowest, hasLowest := grades[0].(float64)
	highest, hasHighest := grades[1].(float64)
	if hasLowest && hasHighest && lowest > highest {
		return apis.NewBadRequestError("The lowest grade can't be above the highest.", nil)
	}
	return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
}

// seasonGrades is a row's lowest and highest grade, nil where there is none (the Limited number's
// row has neither).
func seasonGrades(row *core.Record) [2]any {
	var value map[string]any
	if row.UnmarshalJSONField("value", &value) != nil {
		return [2]any{}
	}
	return [2]any{value["min_grade"], value["max_grade"]}
}

func isGradeOrBlank(value any) bool {
	if value == nil {
		return true
	}
	grade, isNumber := value.(float64)
	return isNumber && grade == math.Trunc(grade) && grade >= firstGrade && grade <= lastGrade
}
