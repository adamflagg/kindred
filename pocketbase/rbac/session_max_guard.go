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
	field, otherCategory, otherField := "participant_goal", availabilityCategory, "capacity_override"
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

	// Only a write that can make the pair wrong is checked: a goal that is new or
	// goes up, a Max that is new or comes down. The rest passes, so a pair already
	// wrong can be put right, though its two rows are saved one at a time.
	typed, held := configFigure(e.Record, field), configFigure(e.Record.Original(), field)
	eases := typed < held
	if otherCategory == budgetCategory {
		eases = held != 0 && typed > held
	}
	if typed == 0 || typed == held || eases {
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

	goal, limit := typed, configFigure(other, otherField)
	if otherCategory == budgetCategory {
		goal, limit = limit, goal
	}
	if limit != 0 && limit < goal {
		return apis.NewBadRequestError(fmt.Sprintf("Max can't be below the goal (goal %v, Max %v)", goal, limit), nil)
	}
	return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
}

// configFigure is one number in a config row's value; 0 when it holds none, which
// is how a blank Max or goal reads.
func configFigure(row *core.Record, field string) float64 {
	var value map[string]any
	if err := row.UnmarshalJSONField("value", &value); err != nil {
		return 0 // a date, or the Limited number: no figures in it
	}
	figure, _ := value[field].(float64)
	return figure
}
