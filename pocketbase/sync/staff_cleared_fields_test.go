package sync

import (
	"context"
	"maps"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const (
	clearedStaffYear       = 2026
	clearedStaffPersonCMID = 9400011
	clearedStaffKnownCMID  = 41  // the one category, position, division and cabin Kindred has
	clearedStaffOtherCMID  = 42  // a second division, for a move
	clearedStaffNoSuchCMID = 999 // an id Kindred has no row for
	clearedStaffDay        = "2026-06-01 07:00:00.000Z"
)

var (
	clearedStaffRelations = map[string]string{ // CampMinder's name -> the staff field
		"OrganizationalCategoryID": "organizational_category",
		"Position1ID":              "position1",
		"Position2ID":              "position2",
		"DivisionID":               "division",
	}
	clearedStaffDates = map[string]string{
		"HireDate": "hire_date", "EmploymentStartDate": "employment_start_date",
		"EmploymentEndDate": "employment_end_date", "ContractInDate": "contract_in_date",
		"ContractOutDate": "contract_out_date", "ContractDueDate": "contract_due_date",
	}
)

// clearedStaffFixture is one season with one staff member stored, every field below filled.
type clearedStaffFixture struct {
	app           core.App
	service       *StaffSync
	otherDivision string
	stored        map[string]string // staff field -> the value it starts with
}

// newClearedStaffFixture stores the staff member with statusID, as bunk staff or not, with a
// cabin or without. The caller must not be parallel: see serveCampMinder and newTestCampMinderClient.
func newClearedStaffFixture(t *testing.T, statusID int, bunkStaff, cabin bool) *clearedStaffFixture {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	lookup := func(name string) *core.Collection {
		col := core.NewBaseCollection(name)
		col.Fields.Add(&core.NumberField{Name: "cm_id"}, &core.NumberField{Name: "year"})
		saveCollection(t, app, col)
		return col
	}
	link := func(name string, to *core.Collection, most int) core.Field {
		return &core.RelationField{Name: name, CollectionId: to.Id, MaxSelect: most}
	}
	persons, positions := lookup("persons"), lookup("staff_positions")
	staff := core.NewBaseCollection("staff")
	staff.Fields.Add(
		link("person", persons, 1), link("organizational_category", lookup("staff_org_categories"), 1),
		link("position1", positions, 1), link("position2", positions, 1),
		link("division", lookup("divisions"), 1), link("bunks", lookup("bunks"), 999),
		&core.NumberField{Name: "person_id"}, &core.NumberField{Name: "year"},
		&core.NumberField{Name: "status_id"}, &core.TextField{Name: "status"},
		&core.BoolField{Name: "bunk_staff"},
		&core.SelectField{Name: "international", Values: []string{"domestic", "international"}, MaxSelect: 1},
	)
	for _, field := range clearedStaffDates {
		staff.Fields.Add(&core.DateField{Name: field})
	}
	saveCollection(t, app, staff)

	row := func(collection string, cmID int) string {
		return saveRecord(t, app, collection, map[string]any{"cm_id": cmID, "year": clearedStaffYear})
	}
	position := row("staff_positions", clearedStaffKnownCMID)
	stored := map[string]string{
		"organizational_category": row("staff_org_categories", clearedStaffKnownCMID),
		"position1":               position,
		"position2":               position,
		"division":                row("divisions", clearedStaffKnownCMID),
		"bunks":                   row("bunks", clearedStaffKnownCMID),
		"international":           "international",
	}
	for _, field := range clearedStaffDates {
		stored[field] = clearedStaffDay
	}
	if !cabin {
		stored["bunks"] = ""
	}
	values := map[string]any{
		"person": row("persons", clearedStaffPersonCMID), "person_id": clearedStaffPersonCMID,
		"year": clearedStaffYear, "status_id": statusID, "bunk_staff": bunkStaff,
	}
	for field, value := range stored {
		values[field] = value
	}
	saveRecord(t, app, "staff", values)

	return &clearedStaffFixture{
		app: app, service: NewStaffSync(app, newTestCampMinderClient(t, clearedStaffYear)),
		otherDivision: row("divisions", clearedStaffOtherCMID), stored: stored,
	}
}

// run syncs once with CampMinder answering `answer` for the staff member. The fake gives the
// same answer for each of the four statuses; the job takes the first and drops the others.
func (f *clearedStaffFixture) run(t *testing.T, statusID int, answer map[string]any) Stats {
	t.Helper()
	row := map[string]any{"PersonID": clearedStaffPersonCMID, "StatusID": statusID}
	maps.Copy(row, answer)
	serveCampMinder(t, fakeCampMinder{"staff": {row}})
	if err := f.service.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	return f.service.Stats
}

// check compares every field with what was stored, with `changed` in place of the old values.
func (f *clearedStaffFixture) check(t *testing.T, changed map[string]string) {
	t.Helper()
	record, err := f.app.FindFirstRecordByFilter("staff", "person_id = {:id}",
		map[string]any{"id": clearedStaffPersonCMID})
	if err != nil {
		t.Fatalf("read the staff row: %v", err)
	}
	want := maps.Clone(f.stored)
	maps.Copy(want, changed)
	for _, field := range slices.Sorted(maps.Keys(want)) {
		got := record.GetString(field)
		if field == "bunks" {
			got = ""
			if cabins := record.GetStringSlice(field); len(cabins) > 0 {
				got = cabins[0]
			}
		}
		if got != want[field] {
			t.Errorf("%s = %q, want %q", field, got, want[field])
		}
	}
}

// answerEach is one CampMinder answer giving `id` for every relation, `cabins` for the cabins,
// `day` for every date and `international` for International.
func answerEach(id, cabins, day, international any) map[string]any {
	answer := map[string]any{"BunkAssignments": cabins, "International": international}
	for source := range clearedStaffRelations {
		answer[source] = id
	}
	for source := range clearedStaffDates {
		answer[source] = day
	}
	return answer
}

// CampMinder answers null for a field staff cleared. Kindred took that for "nothing to say"
// and kept the old value for good.
//
// Not parallel: serveCampMinder and newTestCampMinderClient replace process-wide state.
func TestAStaffFieldClearedInCampMinderIsClearedInKindred(t *testing.T) {
	for name, noCabins := range map[string]any{"null": nil, "an empty list": []any{}} {
		t.Run("cabins are "+name, func(t *testing.T) {
			f := newClearedStaffFixture(t, 1, true, true)
			answer := answerEach(nil, noCabins, nil, nil)
			cleared := map[string]string{}
			for field := range f.stored {
				cleared[field] = ""
			}

			if stats := f.run(t, 1, answer); stats.Updated != 1 {
				t.Errorf("Updated = %d, want 1", stats.Updated)
			}
			f.check(t, cleared)

			// A field that is already empty is not a change every night.
			if stats := f.run(t, 1, answer); stats.Updated != 0 || stats.Skipped != 1 {
				t.Errorf("the second run: Updated = %d, Skipped = %d, want 0 and 1", stats.Updated, stats.Skipped)
			}
			f.check(t, cleared)
		})
	}
}

// Only a null says the field was cleared. An answer without the field, or with a value
// Kindred can't place, says nothing about the stored one.
func TestAStaffFieldKindredCannotPlaceIsLeftAlone(t *testing.T) {
	for _, tc := range []struct {
		name   string
		answer map[string]any
	}{
		{"the fields are missing", nil},
		{"ids Kindred does not have, a date it cannot read, and a blank International",
			answerEach(clearedStaffNoSuchCMID, []map[string]any{{"ID": clearedStaffNoSuchCMID}}, "soon", "")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newClearedStaffFixture(t, 1, true, true)
			if stats := f.run(t, 1, tc.answer); stats.Updated != 0 || stats.Skipped != 1 {
				t.Errorf("Updated = %d, Skipped = %d, want 0 and 1", stats.Updated, stats.Skipped)
			}
			f.check(t, nil)
		})
	}
}

// CampMinder drops the cabins and the division of somebody who resigned or was dismissed.
// Kindred keeps both: they say where the person last worked.
func TestSomeoneWhoLeftKeepsTheirLastCabinAndDivision(t *testing.T) {
	for _, tc := range []struct {
		name      string
		statusID  int
		bunkStaff bool
		cabin     bool
	}{
		{"resigned", 2, true, true},
		{"dismissed", 3, true, true},
		{"cancelled", 4, true, true},
		{"resigned, never had a cabin", 2, false, false},
		{"resigned, had a cabin without being bunk staff", 2, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newClearedStaffFixture(t, tc.statusID, tc.bunkStaff, tc.cabin)
			answer := answerEach(nil, nil, nil, nil)
			answer["BunkStaff"] = false
			f.run(t, tc.statusID, answer)

			// The rest follows CampMinder, as for everybody.
			changed := map[string]string{
				"organizational_category": "", "position1": "", "position2": "", "international": "",
			}
			for _, field := range clearedStaffDates {
				changed[field] = ""
			}
			f.check(t, changed)
		})
	}

	// Without a cabin list on the staff row, only the flag protects their cabin rows
	// (protectNonActiveStaffAssignments).
	t.Run("a null for bunk staff leaves the flag on", func(t *testing.T) {
		f := newClearedStaffFixture(t, 2, true, false)
		f.run(t, 2, map[string]any{"BunkStaff": nil})
		f.check(t, map[string]string{"bunk_staff": "true"})
	})

	t.Run("a division CampMinder does name is taken", func(t *testing.T) {
		f := newClearedStaffFixture(t, 2, true, true)
		f.run(t, 2, map[string]any{"DivisionID": clearedStaffOtherCMID})
		f.check(t, map[string]string{"division": f.otherDivision})
	})
}
