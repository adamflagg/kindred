package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/tools/types"
)

// OD-08 = (a): the Google Sheets export carries a "No longer in CampMinder since" column on the
// persons, households and sessions tabs, so a retired row (kept rather than deleted since
// PERSON-RETIRE) reads as such in a sheet. Empty for a live row.
func TestYearExportsCarryTheRetiredColumn(t *testing.T) {
	t.Parallel()
	want := map[string]bool{"persons": false, "households": false, "camp_sessions": false}
	for _, cfg := range GetReadableYearExports() {
		if _, ok := want[cfg.Collection]; !ok {
			continue
		}
		for _, col := range cfg.Columns {
			if col.Field == retiredAtField {
				if col.Header != "No longer in CampMinder since" {
					t.Errorf("%s: retired_at header = %q", cfg.Collection, col.Header)
				}
				if col.Type != FieldTypeDate {
					t.Errorf("%s: retired_at type = %v, want FieldTypeDate", cfg.Collection, col.Type)
				}
				want[cfg.Collection] = true
			}
		}
	}
	for collection, found := range want {
		if !found {
			t.Errorf("%s export has no %q column", collection, retiredAtField)
		}
	}
}

func TestRetiredColumnRendersTheDateOrNothing(t *testing.T) {
	t.Parallel()
	col := ColumnConfig{Field: retiredAtField, Header: "No longer in CampMinder since", Type: FieldTypeDate}
	r := NewFieldResolver()
	stamp, _ := types.ParseDateTime("2026-11-03 05:00:00.000Z")
	if got := r.ResolveValue(stamp, &col); got != "2026-11-03 05:00:00.000Z" {
		t.Errorf("retired row renders %v, want the stamp", got)
	}
	if got := r.ResolveValue(types.DateTime{}, &col); got != "" {
		t.Errorf("live row renders %q, want empty", got)
	}
}
