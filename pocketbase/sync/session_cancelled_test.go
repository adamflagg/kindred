package sync

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

const markedAt = "2026-03-05 18:30:00.000Z"

// newCancelledTestApp is newRetireTestApp with the mark (migration 1500000306).
func newCancelledTestApp(t *testing.T) core.App {
	t.Helper()
	app := newRetireTestApp(t)
	addCancelledAt(t, app)
	return app
}

func addCancelledAt(t *testing.T, app core.App) {
	t.Helper()
	sessions, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	sessions.Fields.Add(&core.DateField{Name: CancelledAtField})
	if err = app.Save(sessions); err != nil {
		t.Fatal(err)
	}
}

func TestSessionIsCancelled(t *testing.T) {
	t.Parallel()
	app := newCancelledTestApp(t)
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "year": 2026})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1002, "year": 2026, CancelledAtField: markedAt})

	if SessionIsCancelled(findByCMID(t, app, "camp_sessions", 1001, 2026)) {
		t.Error("a session without the mark reads as cancelled")
	}
	if !SessionIsCancelled(findByCMID(t, app, "camp_sessions", 1002, 2026)) {
		t.Error("a marked session reads as running")
	}
	if SessionIsCancelled(nil) {
		t.Error("no session reads as cancelled")
	}
}

// The filter for a list of sessions, and the one for rows that point at a session, leave the cancelled one out.
func TestRunningFiltersLeaveTheCancelledSessionOut(t *testing.T) {
	t.Parallel()
	app := newCancelledTestApp(t)
	runs := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "year": 2026})
	cancelled := saveRecord(t, app, "camp_sessions",
		map[string]any{"cm_id": 1002, "year": 2026, CancelledAtField: markedAt})
	kept := saveRecord(t, app, "attendees", map[string]any{"session": runs, "year": 2026})
	saveRecord(t, app, "attendees", map[string]any{"session": cancelled, "year": 2026})
	saveRecord(t, app, "attendees", map[string]any{"session": runs, "year": 2027})

	for _, tc := range []struct{ collection, filter, want string }{
		// The || says the caller's own filter is held together.
		{"camp_sessions", RunningSessionsFilter("cm_id = 1001 || cm_id = 1002"), runs},
		{"camp_sessions", "year = 2026 && " + RunningFilter, runs},
		{"camp_sessions", RunningSessionsFilter(""), runs},
		{"attendees", RunningSignUpsFilter("year = 2026 || year = 2025"), kept},
	} {
		rows, err := app.FindRecordsByFilter(tc.collection, tc.filter, "", 0, 0)
		if err != nil {
			t.Fatalf("%s: %v", tc.filter, err)
		}
		if len(rows) != 1 || rows[0].Id != tc.want {
			t.Errorf("%s %q gave %d rows, want only %s", tc.collection, tc.filter, len(rows), tc.want)
		}
	}
}

// A session staff marked is kept as it is when CampMinder stops returning it: not deleted, and not retired, referenced
// or not. Its neighbors without the mark are swept as before.
func TestTheSweepKeepsACancelledSession(t *testing.T) {
	t.Parallel()
	const year = 2027
	app := newCancelledTestApp(t)
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "year": year})
	for _, cmID := range []int{1002, 1003} {
		saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": cmID, "year": year, CancelledAtField: markedAt})
	}
	saveRecord(t, app, "aid_requests", map[string]any{"session_cm_id": 1003, "year": year})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1004, "year": year})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1005, "year": year})
	saveRecord(t, app, "aid_requests", map[string]any{"session_cm_id": 1005, "year": year})

	s := sweepSessions(t, app, year, 1001)

	for cmID, what := range map[int]string{1002: "a marked draft", 1003: "a marked session with an aid request"} {
		if !existsByCMID(t, app, "camp_sessions", cmID, year) {
			t.Errorf("%s was deleted", what)
			continue
		}
		got := findByCMID(t, app, "camp_sessions", cmID, year)
		if !got.GetDateTime(retiredAtField).IsZero() {
			t.Errorf("%s was retired", what)
		}
		if got.GetString(CancelledAtField) != markedAt {
			t.Errorf("%s: cancelled_at = %q, want it untouched", what, got.GetString(CancelledAtField))
		}
	}
	if s.Stats.Deleted != 1 || existsByCMID(t, app, "camp_sessions", 1004, year) {
		t.Error("an unmarked draft must still be deleted")
	}
	if findByCMID(t, app, "camp_sessions", 1005, year).GetDateTime(retiredAtField).IsZero() {
		t.Error("an unmarked session with an aid request must still be retired")
	}
}

// The same in a closed season, whose sweep retires what nothing references.
func TestTheClosedSeasonSweepKeepsACancelledSession(t *testing.T) {
	t.Parallel()
	app := newClosedRetireTestApp(t)
	addCancelledAt(t, app)
	seedProcessedRows(t, app, closedYear)
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 9320001, "year": closedYear, CancelledAtField: markedAt})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 9320002, "year": closedYear})

	closedSweep(t, app, "session", closedYear, false)

	if !findByCMID(t, app, "camp_sessions", 9320001, closedYear).GetDateTime(retiredAtField).IsZero() {
		t.Error("the marked session was retired")
	}
	if findByCMID(t, app, "camp_sessions", 9320002, closedYear).GetDateTime(retiredAtField).IsZero() {
		t.Error("an unmarked session nothing references must still be retired")
	}
}

// The sessions sync reads its rows before it asks CampMinder. A mark set, or taken off, in between stays as staff
// left it when the sync writes the row.
func TestASessionsSyncLeavesTheCancelledMarkAlone(t *testing.T) {
	t.Parallel()
	for name, marks := range map[string][2]string{
		"set": {"", markedAt}, "taken off": {markedAt, ""}, "kept": {markedAt, markedAt},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := newCancelledTestApp(t)
			saveRecord(t, app, "camp_sessions", map[string]any{
				"cm_id": 1001, "name": "Session 2", "year": 2027, CancelledAtField: marks[0],
			})
			s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
			existing, err := s.PreloadRecords("camp_sessions", "year = 2027", func(r *core.Record) (any, bool) {
				return r.GetInt("cm_id"), true
			})
			if err != nil {
				t.Fatal(err)
			}
			staff := findByCMID(t, app, "camp_sessions", 1001, 2027)
			staff.Set(CancelledAtField, marks[1])
			if err = app.Save(staff); err != nil {
				t.Fatal(err)
			}
			renamed := map[string]any{"cm_id": 1001, "name": "Session 2a", "year": 2027}
			if err = s.ProcessSimpleRecord("camp_sessions", 1001, renamed, existing, sessionCompareFields); err != nil {
				t.Fatal(err)
			}
			got := findByCMID(t, app, "camp_sessions", 1001, 2027)
			if got.GetString("name") != "Session 2a" || got.GetString(CancelledAtField) != marks[1] {
				t.Errorf("name %q, cancelled_at %q; want the new name and %q",
					got.GetString("name"), got.GetString(CancelledAtField), marks[1])
			}
		})
	}
}

// What the sessions sync sends and compares never holds the mark, and no file of the sync writes it: only staff know
// that a session is cancelled. session_cancelled.go names the field and reads it.
func TestTheSyncNeverWritesTheCancelledMark(t *testing.T) {
	t.Parallel()
	for _, f := range sessionCompareFields {
		if f == CancelledAtField {
			t.Error("sessionCompareFields holds cancelled_at, so the sync would write it")
		}
	}
	files, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	scanned := 0
	for _, f := range files {
		name := f.Name()
		if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || name == "session_cancelled.go" {
			continue
		}
		body, err := os.ReadFile(name) //nolint:gosec // a file of this folder
		if err != nil {
			t.Fatal(err)
		}
		scanned++
		for _, word := range []string{fmt.Sprintf("%q", CancelledAtField), "CancelledAtField"} {
			if strings.Contains(string(body), word) {
				t.Errorf("%s names %s; read a session's mark with SessionIsCancelled or a Running filter", name, word)
			}
		}
	}
	if scanned < 50 {
		t.Fatalf("scanned %d files, which is not the sync", scanned)
	}
}

// A sync button cannot be asked to run for a cancelled session, while the nightly pass goes on copying its people:
// taking the mark off must not bring back stale ones.
func TestNoSyncButtonRunsForACancelledSession(t *testing.T) {
	t.Parallel()
	const year = 2026
	app, weekend := scopeSessionFixture(t, year)
	addCancelledAt(t, app)
	resolver := NewSessionResolver(app)
	asked := map[string]func(string, int) ([]int, error){
		"session":                  resolver.ResolveSessionCMIDs,
		"enrolled people":          resolver.GetPersonIDsForSession,
		"enrolled households":      resolver.GetHouseholdIDsForSession,
		"one weekend's people":     resolver.GetOneWeekendPersonIDsAnyStatus,
		"one weekend's households": resolver.GetOneWeekendHouseholdIDsAnyStatus,
	}
	mark := func(on string) {
		t.Helper()
		row := findByCMID(t, app, "camp_sessions", weekend, year)
		row.Set(CancelledAtField, on)
		if err := app.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	nightly := func() []int {
		t.Helper()
		ids, err := resolver.GetWeekendPersonIDsAnyStatus(year)
		if err != nil {
			t.Fatalf("the nightly pass: %v", err)
		}
		slices.Sort(ids)
		return ids
	}
	before := nightly()

	mark(markedAt)
	_, missing := resolver.ResolveSessionCMIDs("9999", year)
	want := strings.Replace(missing.Error(), "9999", fmt.Sprint(weekend), 1)
	for what, ask := range asked {
		if ids, err := ask(fmt.Sprint(weekend), year); err == nil || err.Error() != want {
			t.Errorf("%s of a cancelled session: %v, %v; want the error %q", what, ids, err, want)
		}
	}
	if got := nightly(); !slices.Equal(got, before) {
		t.Errorf("the nightly pass reads %v with the mark, %v without", got, before)
	}

	mark("")
	for what, ask := range asked {
		if _, err := ask(fmt.Sprint(weekend), year); err != nil {
			t.Errorf("%s after the mark is taken off: %v", what, err)
		}
	}
}
