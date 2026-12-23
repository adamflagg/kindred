package sync

import (
	"testing"
	"time"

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
	t.Parallel()
	pacific, err := time.LoadLocation("America/Los_Angeles")
	if err != nil {
		// The package embeds time/tzdata, so this never skips quietly.
		t.Fatalf("tzdata: %v", err)
	}
	// 05:00 UTC on Nov 3 is still Nov 2 in camp's Pacific time.
	stamp, _ := types.ParseDateTime("2026-11-03 05:00:00.000Z")
	if got := campDayIn(stamp, pacific); got != "2026-11-02" {
		t.Errorf("retired row renders %v, want the camp-local day 2026-11-02", got)
	}
	noon, _ := types.ParseDateTime("2026-11-03 20:00:00.000Z")
	if got := campDayIn(noon, pacific); got != "2026-11-03" {
		t.Errorf("retired row renders %v, want 2026-11-03", got)
	}
	if got := campDayIn(types.DateTime{}, pacific); got != "" {
		t.Errorf("live row renders %q, want empty", got)
	}
	// The column type routes through camp time (campLocation), never UTC's day or a time of day.
	col := ColumnConfig{Field: retiredAtField, Type: FieldTypeCampDay}
	if got, want := NewFieldResolver().ResolveValue(stamp, &col), campDayIn(stamp, campLocation()); got != want {
		t.Errorf("resolver renders %v, want the camp-local day %q", got, want)
	}
}

// PostDate is a UTC instant, so the attendees tab writes its West Coast day: an enrollment at
// 5:30pm on Nov 11 is not "2026-11-12 01:30:00.000Z".
func TestAttendeesEnrollmentDateExportsAsTheCampDay(t *testing.T) {
	t.Parallel()
	for _, cfg := range GetReadableYearExports() {
		if cfg.Collection != "attendees" {
			continue
		}
		for i := range cfg.Columns {
			if cfg.Columns[i].Field != "enrollment_date" {
				continue
			}
			for stamp, want := range map[string]string{
				"2026-11-12 01:30:00.000Z": "2026-11-11", // PST
				"2026-07-11 00:30:00.000Z": "2026-07-10", // PDT
				"2026-07-10 19:00:00.000Z": "2026-07-10",
				"":                         "",
			} {
				if got := NewFieldResolver().ResolveValue(stamp, &cfg.Columns[i]); got != want {
					t.Errorf("enrollment_date %q exports %v, want %q", stamp, got, want)
				}
			}
			return
		}
	}
	t.Fatal("attendees export has no enrollment_date column")
}
