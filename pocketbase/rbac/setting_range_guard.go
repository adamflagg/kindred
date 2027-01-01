package rbac

import (
	"fmt"
	"math"
	"reflect"
	"strconv"
	"strings"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// settingRange is what a setting's row says about the numbers it takes. A season's rows
// (goals, grades, dates) say nothing, so any value passes there.
type settingRange struct {
	Min  *float64 `json:"min_value"`
	Max  *float64 `json:"max_value"`
	Type string   `json:"data_type"`
}

// registerSettingRangeGuard refuses a setting's value outside the range its row names. Summer >
// Setup saves straight to PocketBase, and a stored value the API can't work with fails every
// Optimize and keeps FastAPI from starting (bunking/config/loader.py). The row's range can be
// narrower than the API's own (CONFIG_SCHEMA): the row's is the one kept. The page refuses the
// value first (frontend/src/utils/settingRange.ts); this holds for PocketBase's own admin screen too.
func registerSettingRangeGuard(app core.App) {
	app.OnRecordCreateRequest("config").BindFunc(guardSettingRange)
	app.OnRecordUpdateRequest("config").BindFunc(guardSettingRange)
}

func guardSettingRange(e *core.RecordRequestEvent) error {
	var limits settingRange
	if e.Record.UnmarshalJSONField("metadata", &limits) != nil || (limits.Min == nil && limits.Max == nil) {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	value := settingValue(e.Record)
	// A write that leaves the value alone passes, whatever is stored.
	unchanged := !e.Record.IsNew() && reflect.DeepEqual(value, settingValue(e.Record.Original()))
	if unchanged || limits.take(value) {
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	}
	return apis.NewBadRequestError(limits.String(), nil)
}

func settingValue(row *core.Record) (value any) {
	if row.UnmarshalJSONField("value", &value) != nil {
		return nil
	}
	return value
}

// take reports whether the API can work with the value. PocketBase keeps ".5" and "0500" as
// text, and the API reads a whole number out of a text only if it has no point.
func (r settingRange) take(value any) bool {
	number, isNumber := value.(float64)
	if text, isText := value.(string); isText {
		parsed, err := strconv.ParseFloat(text, 64)
		if err != nil || strings.ContainsAny(text, "xX") {
			return false
		}
		if _, err := strconv.Atoi(text); err != nil && r.whole() {
			return false
		}
		number, isNumber = parsed, true
	}
	if !isNumber || math.IsNaN(number) || (r.whole() && number != math.Trunc(number)) {
		return false
	}
	return (r.Min == nil || number >= *r.Min) && (r.Max == nil || number <= *r.Max)
}

func (r settingRange) whole() bool { return r.Type == "integer" }

func (r settingRange) String() string {
	kind := "a number"
	if r.whole() {
		kind = "a whole number"
	}
	plain := func(number float64) string { return strconv.FormatFloat(number, 'f', -1, 64) }
	switch {
	case r.Max == nil:
		return fmt.Sprintf("Must be %s, %s or more", kind, plain(*r.Min))
	case r.Min == nil:
		return fmt.Sprintf("Must be %s, %s or less", kind, plain(*r.Max))
	default:
		return fmt.Sprintf("Must be %s from %s to %s", kind, plain(*r.Min), plain(*r.Max))
	}
}
