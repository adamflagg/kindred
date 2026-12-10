package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/tools/types"
)

// post_date and reversal_date are stored as true UTC since campership SP1 (design §6.2).
// Before that they held CampMinder's Mountain wall clock read as UTC, and that wall clock is
// what staff saw in Sheets. The exporter renders them back in America/Denver so the export
// does not move: an evening Mountain posting, stored as the next UTC day, exports as the
// Mountain date and time, in the layout DateTime.String() always produced.
func TestResolveValue_MountainInstantRendersDenverWallClock(t *testing.T) {
	t.Parallel()
	r := NewFieldResolver()
	col := &ColumnConfig{Field: "post_date", Header: "Post Date", Type: FieldTypeMountainInstant}

	mustDT := func(s string) types.DateTime {
		t.Helper()
		dt, err := types.ParseDateTime(s)
		if err != nil {
			t.Fatalf("ParseDateTime(%q): %v", s, err)
		}
		return dt
	}

	cases := []struct {
		name  string
		value any
		want  string
	}{
		// MST (UTC-7): 20:30 on Jan 15 in Mountain is stored as 03:30 on Jan 16 UTC.
		{"non-DST evening, next UTC day", mustDT("2026-01-16 03:30:00.000Z"), "2026-01-15 20:30:00.000Z"},
		// MDT (UTC-6): 20:15 on Jul 15 in Mountain is stored as 02:15 on Jul 16 UTC.
		{"DST evening, next UTC day", mustDT("2026-07-16 02:15:00.000Z"), "2026-07-15 20:15:00.000Z"},
		{"DST midday, same day", mustDT("2026-07-15 18:00:00.000Z"), "2026-07-15 12:00:00.000Z"},
		{"string form of a stored instant", "2026-01-16 03:30:00.000Z", "2026-01-15 20:30:00.000Z"},
		{"empty DateTime", types.DateTime{}, ""},
		{"empty string", "", ""},
		{"nil", nil, ""},
	}
	for _, tc := range cases {
		if got := r.ResolveValue(tc.value, col); got != tc.want {
			t.Errorf("%s: ResolveValue(%v) = %q, want %q", tc.name, tc.value, got, tc.want)
		}
	}
}
