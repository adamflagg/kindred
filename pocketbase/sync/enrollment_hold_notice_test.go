package sync

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The jobs that go by enrollment wait while CampMinder's attendee sync is incomplete. One bad record
// a day would make them wait all season, with nothing but a log line to say so, so the third night
// in a row is shown on their cards.
func TestEnrollmentHoldNights(t *testing.T) {
	t.Parallel()
	const year = 2026
	bad := func(day int) attendeeSyncRunSeed { // 3 AM Pacific on that day of December
		return attendeeSyncRunSeed{Year: year, Started: fmt.Sprintf("2026-12-%02d 11:00:00.000Z", day), Rejected: 1}
	}
	clean := func(day int) attendeeSyncRunSeed {
		run := bad(day)
		run.Rejected = 0
		return run
	}
	dry := clean(12)
	dry.DryRun = true
	hourly := func(day int) attendeeSyncRunSeed { // 7 AM Pacific, after the nightly jobs were held
		run := clean(day)
		run.Started, run.Trigger = fmt.Sprintf("2026-12-%02d 15:00:00.000Z", day), triggerHourly
		return run
	}
	badHour := hourly(12)
	badHour.Errors = 1
	cases := []struct {
		name       string
		runs       []attendeeSyncRunSeed
		wantNights int // 0 = nothing to show
	}{
		{"two nights", []attendeeSyncRunSeed{clean(9), bad(10), bad(11)}, 0},
		{"three nights", []attendeeSyncRunSeed{clean(9), bad(10), bad(11), bad(12)}, 3},
		{"a clean night ends it", []attendeeSyncRunSeed{bad(10), bad(11), bad(12), clean(13)}, 0},
		{"a clean night in between", []attendeeSyncRunSeed{bad(9), bad(10), clean(11), bad(12), bad(13)}, 0},
		{"three runs in one day are one night", []attendeeSyncRunSeed{
			bad(12),
			{Year: year, Started: "2026-12-12 18:00:00.000Z", Errors: 2},
			{Year: year, Started: "2026-12-13 07:00:00.000Z", Status: statusFailed}, // 11 PM on the 12th
		}, 0},
		{"a dry run says nothing", []attendeeSyncRunSeed{bad(10), bad(11), bad(12), dry}, 3},
		{"clean hourly runs release nothing", []attendeeSyncRunSeed{
			clean(9), bad(10), hourly(10), bad(11), hourly(11), bad(12), hourly(12)}, 3},
		{"a bad hour is not a night", []attendeeSyncRunSeed{bad(10), bad(11), clean(12), badHour}, 0},
		{"no sync on record", nil, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := testapp.FromTemplate(t, "setupStrandedCollections", setupStrandedCollections)
			clearAttendeeSyncRuns(t, app)
			for _, run := range tc.runs {
				addAttendeeSyncRun(t, app, run)
			}
			got := enrollmentHoldNights(app, year)
			switch {
			case tc.wantNights == 0 && got != nil:
				t.Errorf("got %+v, want nothing to show", got)
			case tc.wantNights > 0 && (got == nil || got.Nights != tc.wantNights || got.Reason != "rejected"):
				t.Errorf("got %+v, want %d nights of rejected records", got, tc.wantNights)
			}
		})
	}
}

// Manage > Sync reads the hold of the season it is showing.
func TestSyncStatusCarriesTheEnrollmentHold(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	app := testapp.FromTemplate(t, "setupStrandedCollections", setupStrandedCollections)
	clearAttendeeSyncRuns(t, app)
	for day := 10; day <= 12; day++ {
		addAttendeeSyncRun(t, app, attendeeSyncRunSeed{
			Year: 2026, Started: fmt.Sprintf("2026-12-%02d 11:00:00.000Z", day), Status: statusFailed})
	}
	o, _ := newRunControls(t, "sessions")
	hold := func(target string) any {
		resp := callHandler(t, app, target, func(e *core.RequestEvent) error {
			return handleSyncStatus(e, &Scheduler{app: app, orchestrator: o})
		})
		var body map[string]any
		if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body["_enrollment_hold"]
	}
	if got, _ := hold("/?year=2026").(map[string]any); got["nights"] != 3.0 || got["reason"] != "failed" {
		t.Errorf("2026: _enrollment_hold = %v, want 3 failed nights", got)
	}
	if got := hold("/"); got != nil { // the primary, 2027
		t.Errorf("2027: _enrollment_hold = %v, want none", got)
	}
}
