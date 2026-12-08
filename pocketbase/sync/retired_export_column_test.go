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
				if col.Type != FieldTypeCampDay {
					t.Errorf("%s: retired_at type = %v, want FieldTypeCampDay", cfg.Collection, col.Type)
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

func TestRetiredColumnRendersTheCampLocalDayOrNothing(t *testing.T) {
	t.Setenv("TZ", "America/Los_Angeles")
	col := ColumnConfig{Field: retiredAtField, Header: "No longer in CampMinder since", Type: FieldTypeCampDay}
	r := NewFieldResolver()
	// 05:00 UTC on Nov 3 is still Nov 2 in camp's Pacific time.
	stamp, _ := types.ParseDateTime("2026-11-03 05:00:00.000Z")
	if got := r.ResolveValue(stamp, &col); got != "2026-11-02" {
		t.Errorf("retired row renders %v, want the camp-local day 2026-11-02", got)
	}
	noon, _ := types.ParseDateTime("2026-11-03 20:00:00.000Z")
	if got := r.ResolveValue(noon, &col); got != "2026-11-03" {
		t.Errorf("retired row renders %v, want 2026-11-03", got)
	}
	if got := r.ResolveValue(types.DateTime{}, &col); got != "" {
		t.Errorf("live row renders %q, want empty", got)
	}
}
