package rbac

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

const (
	budgetCategory       = "budget"
	availabilityCategory = "session_availability"

	maxField = "capacity_override"
)

// registerSessionMaxGuard refuses a session's Max below its budget goal, and a
// goal above its Max (#2942, owner 2026-12-23). The two are typed side by side on
// Manage > Registration, which refuses the same pair, but they sit in two config
// rows of one season, so each write is checked against the other row. It holds
// for admins too: the numbers mean the same whoever types them.
func registerSessionMaxGuard(app core.App) {
	app.OnRecordCreateRequest("config").BindFunc(guardSessionMax)
	app.OnRecordUpdateRequest("config").BindFunc(guardSessionMax)
}

func guardSessionMax(e *core.RecordRequestEvent) error {
	field, otherCategory, otherField := "participant_goal", availabilityCategory, maxField
	key := e.Record.GetString("config_key")
	otherKey := strings.TrimPrefix(key, "session_")
	switch e.Record.GetString("category") {
	case budgetCategory:
	case availabilityCategory:
		field, otherCategory, otherField = otherField, budgetCategory, field
		if otherKey = "session_" + key; strings.HasPrefix(key, "type_") {
			otherKey = key
		}
	default:
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}

	typed, risky, err := typedFigure(e, field)
	if err != nil {
		return err
	}
	if !risky {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	other, err := e.App.FindFirstRecordByFilter("config",
		"category = {:category} && subcategory = {:season} && config_key = {:key}",
		map[string]any{"category": otherCategory, "season": e.Record.GetString("subcategory"), "key": otherKey})
	if errors.Is(err, sql.ErrNoRows) {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	if err != nil {
		return fmt.Errorf("reading the session's %s: %w", otherField, err)
	}

	against, otherSet, err := configFigure(e.App, other, otherField)
	if err != nil {
		return err
	}
	goal, limit := typed, against
	if otherCategory == budgetCategory {
		goal, limit = against, typed
	}
	if otherSet && limit < goal {
		return apis.NewBadRequestError(fmt.Sprintf("Max can't be below the goal (goal %v, Max %v)", goal, limit), nil)
	}
	return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
}

// typedFigure is the number a write saves, and whether it can make the pair wrong:
// a goal that is new or goes up, a Max that is new or comes down. The rest passes,
// so a pair already wrong can be put right, though its two rows are saved one at a
// time.
func typedFigure(e *core.RecordRequestEvent, field string) (typed float64, risky bool, err error) {
	typed, isSet, err := configFigure(e.App, e.Record, field)
	if err != nil || !isSet {
		return typed, false, err
	}
	held, wasSet, err := configFigure(e.App, e.Record.Original(), field)
	if err != nil {
		return typed, false, err
	}
	if field == maxField {
		return typed, !wasSet || typed < held, nil
	}
	return typed, typed > held, nil
}

// configFigure is one number in a config row's value, and whether it is set. A 0
// reads as a blank, except an all-gender cabin's Max, where it is no places
// (owner, 2026-12-26; api/services/session_max.py reads it the same way).
func configFigure(app core.App, row *core.Record, field string) (figure float64, set bool, err error) {
	var value map[string]any
	if row.UnmarshalJSONField("value", &value) != nil {
		return 0, false, nil //nolint:nilerr // a date, or the Limited number: no figures in it
	}
	figure, typed := value[field].(float64)
	if figure != 0 || !typed || field != maxField {
		return figure, figure != 0, nil
	}
	_, err = app.FindFirstRecordByFilter("camp_sessions",
		"cm_id = {:cm} && year = {:year} && session_type = 'ag'",
		map[string]any{"cm": row.GetInt("config_key"), "year": row.GetInt("subcategory")})
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("reading whether %s is an all-gender cabin: %w", row.GetString("config_key"), err)
	}
	return 0, true, nil
}
