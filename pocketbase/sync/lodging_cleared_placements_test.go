package sync

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// Bug 58: a cabin staff clear in CampMinder has to leave the live board, and nothing else may.
//
// The dates sit far on either side of today on purpose: "has this weekend started" is the
// rule under test, and the season number is what the sync is driven by, not the clock.
const (
	clearedYear         = 2027
	clearedFutureStart  = "2099-05-22 07:00:00.000Z"
	clearedFutureEnd    = "2099-05-25 07:00:00.000Z"
	clearedStartedStart = "2024-05-24 07:00:00.000Z"
	clearedStartedEnd   = "2024-05-27 07:00:00.000Z"
	clearedTyped        = "2024-01-10T09:00:00.0000000+00:00"
	clearedObserved     = "2024-02-10T09:00:00Z"

	clearedHousehold = 9001
	clearedNeighbor  = 9002
	clearedUnitCode  = "cleared-cabin-a"
)

// clearedFixture is a not-yet-started Family Camp weekend with two placed households. The
// neighbor keeps its cabin throughout, so the grain always reads at least one value.
type clearedFixture struct {
	app             core.App
	weekend, unit   string
	cabinDef        string
	household       string
	value           string // the household's cabin value row
	neighborPlaced  string
	householdPlaced string
}

func seedClearedFixture(t *testing.T, start, end string) *clearedFixture {
	t.Helper()
	f := &clearedFixture{app: newSyncTestApp(t)}
	f.weekend = addSession(t, f.app, cmIDFamilyCamp1, "Family Camp 1", sessionTypeFamily, start, end, clearedYear)
	f.unit = addUnit(t, f.app, clearedUnitCode, clearedYear)
	addAlias(t, f.app, histCabinA, []string{f.unit}, 0, 0)
	f.cabinDef = addFieldDef(t, f.app, cmIDFamilyCampCabin, fieldNameFamilyCampCabin)

	f.household, f.value = f.addFamily(t, clearedHousehold, 5001)
	f.addFamily(t, clearedNeighbor, 5002)

	runLodgingSync(t, f.app, clearedYear, false)
	f.householdPlaced = f.placement(t, clearedHousehold)
	f.neighborPlaced = f.placement(t, clearedNeighbor)
	if f.householdPlaced == "" || f.neighborPlaced == "" {
		t.Fatal("fixture: both households should be placed before anything is cleared")
	}
	return f
}

// addFamily seeds one enrolled household holding the cabin, and captures the value as the
// custom-values job would have.
func (f *clearedFixture) addFamily(t *testing.T, householdCMID, childCMID int) (household, value string) {
	t.Helper()
	household = addHousehold(t, f.app, householdCMID, clearedYear)
	child := addPerson(t, f.app, childCMID, householdCMID, clearedYear, household)
	addAttendee(t, f.app, child, f.weekend, childCMID, statusIDActiveEnrolled, clearedYear)
	value = addHouseholdValue(t, f.app, household, f.cabinDef, histCabinA, clearedTyped, clearedYear)
	recordCabin(t, f.app, cmIDFamilyCampCabin, householdCMID, 0, "", histCabinA, clearedTyped)
	return household, value
}

// recordCabin writes one captured cabin change.
func recordCabin(t *testing.T, app core.App, field, householdCMID, personCMID int, oldValue, newValue, at string) {
	t.Helper()
	saveRecord(t, app, lodgingValueHistoryCollection, map[string]any{
		"year": clearedYear, "field_cm_id": field,
		"household_cm_id": householdCMID, "person_cm_id": personCMID,
		"source_field": lodgingRetainedHistoryFields[field],
		"old_value":    oldValue, "new_value": newValue, "source_changed_at": at,
		"observed_at": "2024-02-10 09:00:00.000Z", "is_genesis": oldValue == "",
	})
}

// clear is what a cleared cabin leaves behind: CampMinder stops returning the answer, so the
// custom-values sweep records the clear and deletes the value row.
func (f *clearedFixture) clear(t *testing.T) {
	t.Helper()
	recordCabin(t, f.app, cmIDFamilyCampCabin, clearedHousehold, 0, histCabinA, "", clearedObserved)
	deleteRecord(t, f.app, "household_custom_values", f.value)
}

func (f *clearedFixture) placement(t *testing.T, householdCMID int) string {
	t.Helper()
	rows, err := f.app.FindRecordsByFilter("lodging_assignments",
		fmt.Sprintf("household_cm_id = %d", householdCMID), "", 0, 0)
	if err != nil {
		t.Fatalf("find placement: %v", err)
	}
	if len(rows) == 0 {
		return ""
	}
	return rows[0].Id
}

func deleteRecord(t *testing.T, app core.App, collection, id string) {
	t.Helper()
	rec, err := app.FindRecordById(collection, id)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	if err := app.Delete(rec); err != nil {
		t.Fatalf("delete %s: %v", collection, err)
	}
}

func setField(t *testing.T, app core.App, collection, id, field string, value any) {
	t.Helper()
	rec, err := app.FindRecordById(collection, id)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	rec.Set(field, value)
	if err := app.Save(rec); err != nil {
		t.Fatalf("save %s: %v", collection, err)
	}
}

func clearedHistory(t *testing.T, app core.App) []*core.Record {
	t.Helper()
	rows, err := app.FindRecordsByFilter("lodging_assignment_history",
		"source_field = {:source}", "", 0, 0, map[string]any{"source": sourceFieldCabinCleared})
	if err != nil {
		t.Fatalf("find assignment history: %v", err)
	}
	return rows
}

func TestClearedCabinLeavesTheBoardWithAHistoryLine(t *testing.T) {
	t.Parallel()
	f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
	f.clear(t)

	s := runLodgingSync(t, f.app, clearedYear, false)

	if f.placement(t, clearedHousehold) != "" {
		t.Error("the cleared household is still placed")
	}
	if f.placement(t, clearedNeighbor) != f.neighborPlaced {
		t.Error("the neighbor, whose cabin was not cleared, lost its placement")
	}
	if s.Stats.Deleted != 1 || s.Stats.Errors != 0 {
		t.Errorf("Deleted = %d, Errors = %d, want 1 and 0", s.Stats.Deleted, s.Stats.Errors)
	}
	hist := clearedHistory(t, f.app)
	if len(hist) != 1 {
		t.Fatalf("history rows = %d, want 1", len(hist))
	}
	h := hist[0]
	if h.GetString("old_unit") != clearedUnitCode || h.GetString("new_unit") != "" ||
		h.GetInt("household_cm_id") != clearedHousehold || h.GetInt("session_cm_id") != cmIDFamilyCamp1 {
		t.Errorf("history = %q -> %q for household %d at %d", h.GetString("old_unit"), h.GetString("new_unit"),
			h.GetInt("household_cm_id"), h.GetInt("session_cm_id"))
	}

	if again := runLodgingSync(t, f.app, clearedYear, false); again.Stats.Deleted != 0 {
		t.Errorf("a second run deleted %d more", again.Stats.Deleted)
	}
}

// TestBlankCabinAnswerIsAClear: CampMinder answering the question with a blank says the same
// thing as no longer answering it, and needs no captured entry to say it.
func TestBlankCabinAnswerIsAClear(t *testing.T) {
	t.Parallel()
	f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
	setField(t, f.app, "household_custom_values", f.value, "value", "")

	runLodgingSync(t, f.app, clearedYear, false)

	if f.placement(t, clearedHousehold) != "" {
		t.Error("the household whose cabin is blank is still placed")
	}
}

func TestClearedPersonCabinLeavesTheBoard(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	weekend := addSession(t, app, cmIDWomensWeekend, "Women's Weekend", sessionTypeAdult,
		clearedFutureStart, clearedFutureEnd, clearedYear)
	unit := addUnit(t, app, clearedUnitCode, clearedYear)
	addAlias(t, app, histCabinA, []string{unit}, 0, 0)
	def := addFieldDef(t, app, cmIDReportableFamilyCampCabin, fieldNameReportableFamilyCampCabin)
	values := make(map[int]string)
	for i, cmID := range []int{5201, 5202} {
		hh := addHousehold(t, app, 9201+i, clearedYear)
		guest := addPerson(t, app, cmID, 9201+i, clearedYear, hh)
		addAttendee(t, app, guest, weekend, cmID, statusIDActiveEnrolled, clearedYear)
		values[cmID] = addPersonValue(t, app, guest, def, histCabinA, clearedTyped, clearedYear)
	}
	runLodgingSync(t, app, clearedYear, false)

	recordCabin(t, app, cmIDReportableFamilyCampCabin, 0, 5201, histCabinA, "", clearedObserved)
	deleteRecord(t, app, "person_custom_values", values[5201])
	s := runLodgingSync(t, app, clearedYear, false)

	rows, err := app.FindRecordsByFilter("lodging_assignments", "", "", 0, 0)
	if err != nil {
		t.Fatalf("find placements: %v", err)
	}
	if len(rows) != 1 || rows[0].GetInt("person_cm_id") != 5202 {
		t.Errorf("placements = %d, want only guest 5202's", len(rows))
	}
	if s.Stats.Deleted != 1 {
		t.Errorf("Deleted = %d, want 1", s.Stats.Deleted)
	}
}

// TestClearedFamilyCabinIsSeenByTheirAdultRegAdult: an Adult Reg adult on the family's card is
// compared with the family's placement (OD-52). The run that clears the family's cabin must
// already report the adult's own cabin as disagreeing, not compare it with the old placement.
func TestClearedFamilyCabinIsSeenByTheirAdultRegAdult(t *testing.T) {
	t.Parallel()
	f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
	adultReg := addAdultRegSession(t, f.app, 1201, cmIDFamilyCamp1, clearedFutureStart, clearedFutureEnd, clearedYear)
	adult := addPerson(t, f.app, 5003, clearedHousehold, clearedYear, f.household)
	addAttendee(t, f.app, adult, adultReg, 5003, statusIDActiveEnrolled, clearedYear)
	def := addFieldDef(t, f.app, cmIDReportableFamilyCampCabin, fieldNameReportableFamilyCampCabin)
	addPersonValue(t, f.app, adult, def, histCabinA, clearedTyped, clearedYear)
	runLodgingSync(t, f.app, clearedYear, false)
	if n := len(issuesOfKind(t, f.app, issueCabinConflict)); n != 0 {
		t.Fatalf("fixture: cabin conflicts = %d, want 0 while the cabins agree", n)
	}
	f.clear(t)

	runLodgingSync(t, f.app, clearedYear, false)

	if n := len(issuesOfKind(t, f.app, issueCabinConflict)); n != 1 {
		t.Errorf("cabin conflicts = %d, want 1", n)
	}
}

// TestClearedCabinKeepsAStartedWeekend: one cabin value serves every weekend of the season, so
// clearing it after the family's first weekend must not erase where they slept.
func TestClearedCabinKeepsAStartedWeekend(t *testing.T) {
	t.Parallel()
	f := seedClearedFixture(t, clearedStartedStart, clearedStartedEnd)
	later := addSession(t, f.app, cmIDFamilyCamp2, "Family Camp 2", sessionTypeFamily,
		clearedFutureStart, clearedFutureEnd, clearedYear)
	child, err := f.app.FindFirstRecordByData("persons", "cm_id", 5001)
	if err != nil {
		t.Fatalf("find child: %v", err)
	}
	addAttendee(t, f.app, child.Id, later, 5001, statusIDActiveEnrolled, clearedYear)
	runLodgingSync(t, f.app, clearedYear, false)
	if got := placementsBySession(t, f.app); len(got) != 2 {
		t.Fatalf("fixture: weekends placed = %d, want 2", len(got))
	}
	f.clear(t)

	runLodgingSync(t, f.app, clearedYear, false)

	got := placementsBySession(t, f.app)
	if _, ok := got[later]; ok {
		t.Error("the weekend that has not started is still placed")
	}
	if f.placement(t, clearedHousehold) != f.householdPlaced {
		t.Error("the weekend that already happened lost its record")
	}
}

// TestAClearCampMinderContradictsIsIgnored: a cabin that comes back with a change time from before
// the captured clear was never cleared, so a weekend that started in between keeps it. A cabin
// typed after the clear leaves that weekend empty.
func TestAClearCampMinderContradictsIsIgnored(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, lastUpdated string
		placed            bool
	}{
		{name: "same change time as before the clear", lastUpdated: clearedTyped, placed: true},
		{name: "typed after the clear", lastUpdated: "2024-06-10T09:00:00.0000000+00:00"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedClearedFixture(t, clearedStartedStart, clearedStartedEnd)
			later := addSession(t, f.app, cmIDFamilyCamp2, "Family Camp 2", sessionTypeFamily,
				clearedFutureStart, clearedFutureEnd, clearedYear)
			child, err := f.app.FindFirstRecordByData("persons", "cm_id", 5001)
			if err != nil {
				t.Fatalf("find child: %v", err)
			}
			addAttendee(t, f.app, child.Id, later, 5001, statusIDActiveEnrolled, clearedYear)
			// The clear took the placement off before the first weekend started.
			recordCabin(t, f.app, cmIDFamilyCampCabin, clearedHousehold, 0, histCabinA, "", clearedObserved)
			deleteRecord(t, f.app, "lodging_assignments", f.householdPlaced)
			setField(t, f.app, "household_custom_values", f.value, "last_updated", tc.lastUpdated)

			runLodgingSync(t, f.app, clearedYear, false)

			rows, err := f.app.FindRecordsByFilter("lodging_assignments",
				fmt.Sprintf("household_cm_id = %d && session_cm_id = %d", clearedHousehold, cmIDFamilyCamp1), "", 0, 0)
			if err != nil {
				t.Fatalf("find placements: %v", err)
			}
			if got := len(rows) == 1; got != tc.placed {
				t.Errorf("first weekend placed = %v, want %v", got, tc.placed)
			}
		})
	}
}

// TestClearedSweepKeepsWhatItCannotBeSureOf: each case leaves the household without a readable
// cabin value and must still keep its placement.
func TestClearedSweepKeepsWhatItCannotBeSureOf(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		change func(t *testing.T, f *clearedFixture)
		run    func(s *LodgingAssignmentsSync)
	}{
		// The value row is gone but nothing says CampMinder was asked and had no answer: a
		// household record that was recreated takes its values with it, and a failed fetch
		// leaves them missing.
		{name: "no recorded clear", change: func(t *testing.T, f *clearedFixture) {
			deleteRecord(t, f.app, "household_custom_values", f.value)
		}},
		{name: "typed again after the clear", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			recordCabin(t, f.app, cmIDFamilyCampCabin, clearedHousehold, 0, "", histCabinB,
				"2024-03-10T09:00:00.0000000+00:00")
		}},
		{name: "a value no alias covers", change: func(t *testing.T, f *clearedFixture) {
			recordCabin(t, f.app, cmIDFamilyCampCabin, clearedHousehold, 0, histCabinA, "", clearedObserved)
			setField(t, f.app, "household_custom_values", f.value, "value", "Somewhere Else")
		}},
		{name: "a value whose owner cannot be identified", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			stranger := addHousehold(t, f.app, 0, clearedYear)
			addHouseholdValue(t, f.app, stranger, f.cabinDef, histCabinA, clearedTyped, clearedYear)
		}},
		{name: "a placement whose household is not in the season", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			child, err := f.app.FindFirstRecordByData("persons", "cm_id", 5001)
			if err != nil {
				t.Fatalf("find child: %v", err)
			}
			setField(t, f.app, "persons", child.Id, "household", "")
			setField(t, f.app, "households", f.household, "cm_id", 9999)
		}},
		{name: "a child whose two household pointers differ", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			other := addHousehold(t, f.app, 9003, clearedYear)
			child, err := f.app.FindFirstRecordByData("persons", "cm_id", 5001)
			if err != nil {
				t.Fatalf("find child: %v", err)
			}
			setField(t, f.app, "persons", child.Id, "household", other)
		}},
		{name: "staff moved it", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			setField(t, f.app, "lodging_assignments", f.householdPlaced, "staff_touched", true)
		}},
		{name: "not a CampMinder placement", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			setField(t, f.app, "lodging_assignments", f.householdPlaced, "source", "manual")
		}},
		{name: "the field is switched off", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			saveRecord(t, f.app, "lodging_field_mappings", map[string]any{
				"field_cm_id": cmIDFamilyCampCabin, "field_name": fieldNameFamilyCampCabin,
				"target": targetCabinAssignmentHousehold, "is_enabled": false,
			})
		}},
		{name: "no cabin values read at all", change: func(t *testing.T, f *clearedFixture) {
			f.clear(t)
			rows, err := f.app.FindRecordsByFilter("household_custom_values", "", "", 0, 0)
			if err != nil {
				t.Fatalf("find values: %v", err)
			}
			for _, r := range rows {
				deleteRecord(t, f.app, "household_custom_values", r.Id)
			}
		}},
		{name: "a season that is not synced", change: func(t *testing.T, f *clearedFixture) { f.clear(t) },
			run: func(s *LodgingAssignmentsSync) { s.ActiveSeasonYear = clearedYear + 2 }},
		{name: "a closed season's run", change: func(t *testing.T, f *clearedFixture) { f.clear(t) },
			run: func(s *LodgingAssignmentsSync) { s.setClosedSeasonRun(true) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
			tc.change(t, f)

			s := NewLodgingAssignmentsSync(f.app)
			s.Year, s.ActiveSeasonYear = clearedYear, clearedYear
			if tc.run != nil {
				tc.run(s)
			}
			// A refusal is a logged warning: the run stays green.
			if err := s.Sync(context.Background()); err != nil {
				t.Fatalf("Sync: %v", err)
			}

			if f.placement(t, clearedHousehold) == "" {
				t.Error("the placement was removed")
			}
			if n := len(clearedHistory(t, f.app)); n != 0 {
				t.Errorf("history rows = %d, want 0", n)
			}
			if s.Stats.Errors != 0 || s.Stats.Deleted != 0 {
				t.Errorf("Errors = %d, Deleted = %d, want 0 and 0", s.Stats.Errors, s.Stats.Deleted)
			}
		})
	}
}

// TestClearedSweepRefusesACollapsedRead: a weekend losing most of its cabins between two runs
// is a bad read, not a staff edit, even while the rest of the season reads normally.
func TestClearedSweepRefusesACollapsedRead(t *testing.T) {
	t.Parallel()
	f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
	const families = OrphanSweepMinRows
	values := make(map[int]string, families)
	for i := range families {
		_, values[9100+i] = f.addFamily(t, 9100+i, 5100+i)
	}
	// Enough families elsewhere to keep the season's own ratio healthy.
	other := addSession(t, f.app, cmIDFamilyCamp2, "Family Camp 2", sessionTypeFamily,
		clearedFutureStart, clearedFutureEnd, clearedYear)
	first := f.weekend
	f.weekend = other
	for i := range 2 * families {
		f.addFamily(t, 9300+i, 5300+i)
	}
	f.weekend = first
	before := runLodgingSync(t, f.app, clearedYear, false)
	total := countRows(t, f.app, "lodging_assignments", "")
	if before.Stats.Created != 3*families {
		t.Fatalf("fixture: created %d placements, want %d", before.Stats.Created, 3*families)
	}

	for hh, value := range values {
		recordCabin(t, f.app, cmIDFamilyCampCabin, hh, 0, histCabinA, "", clearedObserved)
		deleteRecord(t, f.app, "household_custom_values", value)
	}
	s := runLodgingSync(t, f.app, clearedYear, false)

	if got := countRows(t, f.app, "lodging_assignments", ""); got != total {
		t.Errorf("placements = %d, want all %d kept", got, total)
	}
	if s.Stats.Errors != 0 {
		t.Errorf("Errors = %d, want 0", s.Stats.Errors)
	}
}

func TestClearedSweepDryRunListsWhatItWouldRemove(t *testing.T) {
	t.Parallel()
	f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
	f.clear(t)

	s := runLodgingSync(t, f.app, clearedYear, true)

	want := []PlannedRemoval{{SessionCMID: cmIDFamilyCamp1, HouseholdCMID: clearedHousehold, Unit: clearedUnitCode}}
	if !slices.Equal(s.DryRunRemovals, want) {
		t.Errorf("DryRunRemovals = %+v, want %+v", s.DryRunRemovals, want)
	}
	if f.placement(t, clearedHousehold) != f.householdPlaced || len(clearedHistory(t, f.app)) != 0 {
		t.Error("a dry run changed something")
	}
}

// TestSweptCabinValueRecordsTheClear drives the real custom-values sweeps. The empty entry is what
// stops a cabin cleared before weekend 1 and typed again for weekend 2 from landing on weekend
// 1, and what tells the board's sweep the cabin was cleared rather than unread.
func TestSweptCabinValueRecordsTheClear(t *testing.T) {
	t.Parallel()
	for _, tc := range cabinSweepCases {
		t.Run(tc.collection, func(t *testing.T) {
			t.Parallel()
			f := newCabinSweepFixture(t, &tc)
			start := time.Now().Add(-time.Second)
			if err := tc.sweep(f, false); err != nil {
				t.Fatalf("sweep: %v", err)
			}
			if n := countRows(t, f.app, tc.collection, ""); n != 1 {
				t.Errorf("value rows = %d, want only the answered one", n)
			}

			index, err := loadValueHistory(f.app, clearedYear, testPacific(t))
			if err != nil {
				t.Fatalf("loadValueHistory: %v", err)
			}
			writes := index[tc.key]
			if len(writes) != 1 || writes[0].Value != "" {
				t.Fatalf("captured writes = %+v, want one clear", writes)
			}
			if writes[0].At.Before(start) {
				t.Errorf("the clear is timed %v, want when it was observed", writes[0].At)
			}
			rows := historyRows(t, f.app)
			if rows[0].GetString("old_value") != histCabinA || rows[0].GetBool("is_genesis") {
				t.Errorf("captured %q (genesis=%v), want the old cabin as a change",
					rows[0].GetString("old_value"), rows[0].GetBool("is_genesis"))
			}
			if n := f.stats().Errors; n != 0 {
				t.Errorf("Errors = %d, want 0", n)
			}
		})
	}
}

// TestSweptCabinValueIsKeptWhenTheClearCannotBeRecorded: a value deleted with no entry would
// leave its placement on the board with nothing left to explain it.
func TestSweptCabinValueIsKeptWhenTheClearCannotBeRecorded(t *testing.T) {
	t.Parallel()
	for _, tc := range cabinSweepCases {
		t.Run(tc.collection, func(t *testing.T) {
			t.Parallel()
			f := newCabinSweepFixture(t, &tc)
			col, err := f.app.FindCollectionByNameOrId(lodgingValueHistoryCollection)
			if err != nil {
				t.Fatalf("find history: %v", err)
			}
			if err := f.app.Delete(col); err != nil {
				t.Fatalf("drop history: %v", err)
			}
			if err := tc.sweep(f, false); err != nil {
				t.Fatalf("sweep: %v", err)
			}
			if n := countRows(t, f.app, tc.collection, ""); n != 2 {
				t.Errorf("value rows = %d, want both kept", n)
			}
			if n := f.stats().Errors; n != 1 {
				t.Errorf("Errors = %d, want 1", n)
			}
		})
	}
}

// TestClosedSeasonCabinSweepRecordsNoClear: a closed season keeps its rows, so nothing was
// cleared.
func TestClosedSeasonCabinSweepRecordsNoClear(t *testing.T) {
	t.Parallel()
	for _, tc := range cabinSweepCases {
		t.Run(tc.collection, func(t *testing.T) {
			t.Parallel()
			f := newCabinSweepFixture(t, &tc)
			if err := tc.sweep(f, true); err != nil {
				t.Fatalf("sweep: %v", err)
			}
			if n := countRows(t, f.app, tc.collection, ""); n != 2 {
				t.Errorf("value rows = %d, want both kept", n)
			}
			if n := len(historyRows(t, f.app)); n != 0 {
				t.Errorf("history rows = %d, want 0", n)
			}
		})
	}
}

// cabinSweepFixture is one owner with a stored cabin CampMinder no longer returned and one
// other answer it did.
type cabinSweepFixture struct {
	app          core.App
	owner        string
	cabin, other string
	stats        func() Stats
}

type cabinSweepCase struct {
	collection, owners, ownerField string
	fieldCMID, ownerCMID           int
	key                            valueHistoryKey
	sweep                          func(f *cabinSweepFixture, closedSeason bool) error
}

var cabinSweepCases = []cabinSweepCase{
	{
		collection: "household_custom_values", owners: "households", ownerField: "household",
		fieldCMID: cmIDFamilyCampCabin, ownerCMID: clearedHousehold,
		key: valueHistoryKey{FieldCMID: cmIDFamilyCampCabin, HouseholdCMID: clearedHousehold},
		sweep: func(f *cabinSweepFixture, closedSeason bool) error {
			s := newHouseholdCabinSync(f.app)
			s.SyncSuccessful = true
			s.setClosedSeasonRun(closedSeason)
			s.cabinClears = newCabinClears(map[int]string{cmIDFamilyCampCabin: f.cabin, otherFieldCMID: f.other})
			s.TrackProcessedCompositeKey(f.owner+":"+f.other, clearedYear)
			f.stats = func() Stats { return s.Stats }
			return s.deleteOrphans(clearedYear, map[string]bool{f.owner: true})
		},
	},
	{
		collection: "person_custom_values", owners: "persons", ownerField: "person",
		fieldCMID: cmIDReportableFamilyCampCabin, ownerCMID: 5201,
		key: valueHistoryKey{FieldCMID: cmIDReportableFamilyCampCabin, PersonCMID: 5201},
		sweep: func(f *cabinSweepFixture, closedSeason bool) error {
			s := newPersonCabinSync(f.app)
			s.SyncSuccessful = true
			s.setClosedSeasonRun(closedSeason)
			s.cabinClears = newCabinClears(map[int]string{cmIDReportableFamilyCampCabin: f.cabin, otherFieldCMID: f.other})
			s.TrackProcessedCompositeKey(f.owner+":"+f.other, clearedYear)
			f.stats = func() Stats { return s.Stats }
			return s.deleteOrphans(clearedYear, map[string]bool{f.owner: true})
		},
	},
}

func newCabinSweepFixture(t *testing.T, tc *cabinSweepCase) *cabinSweepFixture {
	t.Helper()
	f := &cabinSweepFixture{app: newSyncTestApp(t)}
	f.cabin = addFieldDef(t, f.app, tc.fieldCMID, lodgingRetainedHistoryFields[tc.fieldCMID])
	f.other = addFieldDef(t, f.app, otherFieldCMID, "Shirt Size")
	f.owner = saveRecord(t, f.app, tc.owners, map[string]any{"cm_id": tc.ownerCMID, "year": clearedYear})
	for def, value := range map[string]string{f.cabin: histCabinA, f.other: "Large"} {
		saveRecord(t, f.app, tc.collection, map[string]any{
			tc.ownerField: f.owner, "field_definition": def, "value": value,
			"last_updated": clearedTyped, "year": clearedYear,
		})
	}
	return f
}

// timedReplies notes when each path was last asked for.
type timedReplies struct {
	http.RoundTripper
	asked map[string]time.Time
}

func (r timedReplies) RoundTrip(req *http.Request) (*http.Response, error) {
	r.asked[req.URL.Path] = time.Now()
	resp, err := r.RoundTripper.RoundTrip(req)
	if err != nil {
		return nil, fmt.Errorf("asking for %s: %w", req.URL.Path, err)
	}
	return resp, nil
}

// garbledReply answers one path with a body that is not JSON, and the rest from replies.
type garbledReply struct {
	replies fakeCampMinder
	path    string
}

func (g garbledReply) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.Path != g.path {
		return g.replies.RoundTrip(req)
	}
	return &http.Response{
		StatusCode: http.StatusOK, Header: http.Header{}, Request: req,
		Body: io.NopCloser(strings.NewReader("<html>")),
	}, nil
}

// TestCustomValuesSyncClearsOnlyWhatCampMinderAnswered drives each custom-values Sync against a
// stand-in for CampMinder. An answer that comes back without the cabin clears it. An answer
// that comes back with nothing at all, or that cannot be read, says nothing about the cabin,
// however many nights in a row it comes. A clear is timed no later than the request that found
// the cabin gone: a cabin typed after that request must sort after the clear.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestCustomValuesSyncClearsOnlyWhatCampMinderAnswered(t *testing.T) {
	other := map[string]any{"id": otherFieldCMID, "value": "Large", "lastUpdated": "2026-05-01T00:00:00Z"}
	for _, collection := range []string{"person_custom_values", "household_custom_values"} {
		for _, tc := range []struct {
			name      string
			answer    []map[string]any
			garbled   bool
			cabinOnly bool // the owner has no other stored answer
			cleared   bool
		}{
			{name: "answered without the cabin", answer: []map[string]any{other}, cleared: true},
			{name: "answered with nothing at all", answer: []map[string]any{}},
			{name: "the cabin was the only answer", answer: []map[string]any{}, cabinOnly: true, cleared: true},
			{name: "an answer that cannot be read", garbled: true},
		} {
			t.Run(collection+"/"+tc.name, func(t *testing.T) {
				f := newUncollectedFixture(t)
				addLodgingValueHistoryCollection(t, f.app)
				fieldCMID, path := cmIDFamilyCampCabin, "persons/households/500%d/custom-fields"
				if collection == "person_custom_values" {
					fieldCMID, path = cmIDReportableFamilyCampCabin, "persons/100%d/custom-fields"
				}
				cabin := addFieldDef(t, f.app, fieldCMID, lodgingRetainedHistoryFields[fieldCMID])
				owner, neighbor := f.owners[collection][0], f.owners[collection][1]
				column := map[string]string{
					"person_custom_values": "person", "household_custom_values": "household",
				}[collection]
				store := func(owner, def, value string) {
					saveRecord(t, f.app, collection, map[string]any{
						column: owner, "field_definition": def, "value": value,
						"last_updated": "2026-01-01T00:00:00Z", "year": uncollectedTestYear,
					})
				}
				store(owner, cabin, histCabinA)
				if !tc.cabinOnly {
					store(owner, f.other, "Small")
				}
				store(neighbor, f.other, "Small")

				replies := fakeCampMinder{fmt.Sprintf(path, 1): tc.answer, fmt.Sprintf(path, 2): {other}}
				serveCampMinder(t, replies)
				if tc.garbled {
					http.DefaultTransport = garbledReply{replies, "/" + fmt.Sprintf(path, 1)}
				}
				timed := timedReplies{http.DefaultTransport, map[string]time.Time{}}
				http.DefaultTransport = timed
				client := newTestCampMinderClient(t, uncollectedTestYear)
				var firstAsked time.Time
				for night := 1; night <= 2; night++ {
					var service interface{ Sync(context.Context) error }
					if collection == "person_custom_values" {
						service = NewPersonCustomFieldValuesSync(f.app, client)
					} else {
						service = NewHouseholdCustomFieldValuesSync(f.app, client)
					}
					if err := service.Sync(context.Background()); err != nil {
						t.Fatalf("Sync, night %d: %v", night, err)
					}
					if night == 1 {
						firstAsked = timed.asked["/"+fmt.Sprintf(path, 1)]
					}

					kept, captured := len(f.values(t, collection, owner, cabin)), len(historyRows(t, f.app))
					if tc.cleared && (kept != 0 || captured != 1) {
						t.Errorf("night %d: cabin rows = %d, captured clears = %d, want 0 and 1", night, kept, captured)
					}
					if !tc.cleared && (kept != 1 || captured != 0) {
						t.Errorf("night %d: cabin rows = %d, captured clears = %d, want 1 and 0", night, kept, captured)
					}
				}
				if firstAsked.IsZero() {
					t.Fatal("the owner was never asked for")
				}
				for _, row := range historyRows(t, f.app) {
					at, err := time.Parse(time.RFC3339Nano, row.GetString("source_changed_at"))
					if err != nil {
						t.Fatalf("parse the clear's time: %v", err)
					}
					if at.After(firstAsked) {
						t.Errorf("the clear is timed %v after its owner was asked for", at.Sub(firstAsked))
					}
				}
			})
		}
	}
}
