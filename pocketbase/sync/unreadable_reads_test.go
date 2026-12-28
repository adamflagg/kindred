package sync

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The tests in this file pin one rule: a job that could not read what it needs before it writes
// stops there and is recorded as failed. Going on wrote rows without their links, or took every
// stored row for a new one.

// loaded unwraps a preload that has to succeed.
func loaded(t replayT) func(map[int]*core.Record, error) map[int]*core.Record {
	t.Helper()
	return func(records map[int]*core.Record, err error) map[int]*core.Record {
		t.Helper()
		if err != nil {
			t.Fatalf("preload: %v", err)
		}
		return records
	}
}

// nthPlainRead refuses the nth read of collection that asks for no order. The sweeps sort by id.
func nthPlainRead(collection string, nth int) func(string, string, string) bool {
	seen := 0
	return func(name, _, sort string) bool {
		if name != collection || sort != "" {
			return false
		}
		seen++
		return seen == nth
	}
}

// CampMinder sends one row, which is stored, then the same row and a new one. In the second run one
// read fails: nothing is written, and the page says which read it was.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAnUnreadableTableStopsTheRunBeforeItWrites(t *testing.T) {
	const year = quietTestYear
	numbered := func(n int, row func(i int) map[string]any) []map[string]any {
		rows := make([]map[string]any, 0, n)
		for i := 1; i <= n; i++ {
			rows = append(rows, row(i))
		}
		return rows
	}
	upper := func(n int) []map[string]any {
		return numbered(n, func(i int) map[string]any { return map[string]any{"ID": i, "Name": fmt.Sprint("Name ", i)} })
	}
	lower := func(n int) []map[string]any {
		return numbered(n, func(i int) map[string]any { return map[string]any{"id": i, "name": fmt.Sprint("Name ", i)} })
	}
	list := func(path string, rows func(int) []map[string]any) func(int) fakeCampMinder {
		return func(n int) fakeCampMinder { return fakeCampMinder{path: rows(n)} }
	}
	sessions := list("sessions", func(n int) []map[string]any {
		return numbered(n, func(i int) map[string]any {
			return map[string]any{"ID": i, "Name": fmt.Sprint("Session ", i), "SeasonID": year, "GroupID": 1}
		})
	})
	staff := list("staff", func(n int) []map[string]any {
		return numbered(n, func(i int) map[string]any {
			return map[string]any{"PersonID": i, "StatusID": 1, "OrganizationalCategoryID": 1, "Position1ID": 1,
				"DivisionID": 1, "BunkAssignments": []map[string]any{{"ID": 1}}}
		})
	})
	persons := func(n int) fakeCampMinder {
		return fakeCampMinder{"staff": {}, "persons": numbered(n, func(i int) map[string]any {
			return map[string]any{"ID": i, "Name": map[string]any{"First": "Emma", "Last": "Johnson"},
				"CamperDetails": map[string]any{"DivisionID": 1}, "Tags": []map[string]any{{"Name": "Name 1"}},
				"Households": map[string]any{"PrincipalHousehold": map[string]any{"ID": i, "Greeting": "The Johnsons"}}}
		})}
	}
	staffLists := func(areas, categories, positions int) fakeCampMinder {
		return fakeCampMinder{"staff/programareas": upper(areas), "staff/organizationalcategories": upper(categories),
			"staff/positions": upper(positions)}
	}
	moneyLists := func(categories, methods int) fakeCampMinder {
		return fakeCampMinder{
			"financials/financialcategories": lower(categories), "financials/paymentmethods": lower(methods),
		}
	}

	newBunks := func(app core.App, t *testing.T) quietSync {
		return NewBunksSync(app, newTestCampMinderClient(t, year))
	}
	newDivisions := func(app core.App, t *testing.T) quietSync {
		return NewDivisionsSync(app, newTestCampMinderClient(t, year))
	}
	newGroups := func(app core.App, t *testing.T) quietSync {
		return NewSessionGroupsSync(app, newTestCampMinderClient(t, year))
	}
	newSessions := func(app core.App, t *testing.T) quietSync {
		return NewSessionsSync(app, newTestCampMinderClient(t, year))
	}
	newTags := func(app core.App, t *testing.T) quietSync {
		return NewPersonTagDefinitionsSync(app, newTestCampMinderClient(t, year))
	}
	newFieldDefs := func(app core.App, t *testing.T) quietSync {
		return NewCustomFieldDefinitionsSync(app, newTestCampMinderClient(t, year))
	}
	newStaff := func(app core.App, t *testing.T) quietSync {
		return NewStaffSync(app, newTestCampMinderClient(t, year))
	}
	newPersons := func(app core.App, t *testing.T) quietSync {
		return NewPersonsSync(app, newTestCampMinderClient(t, year))
	}

	for _, tc := range []struct {
		writes  string // the table the job fills
		reads   string // the table it cannot read
		nth     int    // which of the job's reads of it
		replies func(n int) fakeCampMinder
		service func(app core.App, t *testing.T) quietSync
	}{
		{"bunks", "bunks", 1, list("bunks", upper), newBunks},
		{"divisions", "divisions", 1, list("divisions", upper), newDivisions},
		{"session_groups", "session_groups", 1, list("sessions/groups", upper), newGroups},
		{"camp_sessions", "camp_sessions", 1, sessions, newSessions},
		{"camp_sessions", "session_groups", 1, sessions, newSessions},
		{"person_tag_defs", "person_tag_defs", 1, list("persons/tags", upper), newTags},
		{"custom_field_defs", "custom_field_defs", 1, list("persons/custom-fields", lower), newFieldDefs},
		{"staff_program_areas", "staff_program_areas", 1,
			func(n int) fakeCampMinder { return staffLists(n, 1, 1) }, newQuietStaffLookups},
		{"staff_org_categories", "staff_org_categories", 1,
			func(n int) fakeCampMinder { return staffLists(1, n, 1) }, newQuietStaffLookups},
		{"staff_positions", "staff_positions", 1,
			func(n int) fakeCampMinder { return staffLists(1, 1, n) }, newQuietStaffLookups},
		{"staff_positions", "staff_program_areas", 2,
			func(n int) fakeCampMinder { return staffLists(1, 1, n) }, newQuietStaffLookups},
		{"financial_categories", "financial_categories", 1,
			func(n int) fakeCampMinder { return moneyLists(n, 1) }, newQuietFinancialLookups},
		{"payment_methods", "payment_methods", 1,
			func(n int) fakeCampMinder { return moneyLists(1, n) }, newQuietFinancialLookups},
		{"staff", "staff", 1, staff, newStaff},
		{"staff", "persons", 1, staff, newStaff},
		{"staff", "bunks", 1, staff, newStaff},
		{"staff", "divisions", 1, staff, newStaff},
		{"staff", "staff_positions", 1, staff, newStaff},
		{"staff", "staff_org_categories", 1, staff, newStaff},
		{"persons", "persons", 1, persons, newPersons},
		{"persons", "households", 1, persons, newPersons},
		{"persons", "person_tag_defs", 1, persons, newPersons},
		{"persons", "divisions", 1, persons, newPersons},
	} {
		t.Run(fmt.Sprintf("%s, reading %s", tc.writes, tc.reads), func(t *testing.T) {
			// The season after the primary: open, and outside the ones the aid step reads.
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(year-1))
			app := newUnreadableReadsApp(t)
			if tc.writes == "staff" {
				for i := 1; i <= 2; i++ {
					saveRecord(t, app, "persons", map[string]any{"cm_id": i, "year": year})
				}
			}
			for i := 1; i <= 2; i++ { // the people the persons run asks for
				saveRecord(t, app, attendeesCollection, map[string]any{"person_id": i, "status_id": 2, "year": year})
			}
			// One instance for both runs, as the server keeps one for every scheduled run.
			failing := &failingReadApp{App: app, fail: func(string, string, string) bool { return false }}
			service := tc.service(failing, t)
			serveCampMinder(t, tc.replies(1))
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
			}
			if n := countRows(t, app, tc.writes, "id != ''"); n != 1 {
				t.Fatalf("the first run stored %d rows, want 1", n)
			}

			serveCampMinder(t, tc.replies(2))
			failing.fail = nthPlainRead(tc.reads, tc.nth)
			status := quietVerdict(service)

			if failing.refused != 1 {
				t.Fatalf("%d reads were refused, want 1", failing.refused)
			}
			if n := countRows(t, app, tc.writes, "id != ''"); n != 1 {
				t.Errorf("%d rows after the failed read, want the 1 stored before it", n)
			}
			if status.Status != statusFailed || !strings.Contains(status.Error, tc.reads) ||
				!strings.Contains(status.Error, "database is locked") {
				t.Errorf("status = %q, error = %q; want %q, naming the read of %s that failed",
					status.Status, status.Error, statusFailed, tc.reads)
			}
			if stats := service.GetStats(); stats.Created != 0 {
				t.Errorf("the failed run reports %d rows created: the count of the run before it", stats.Created)
			}
		})
	}
}

// newUnreadableReadsApp is newQuietLookupsApp and the tables that link to those lists.
func newUnreadableReadsApp(t *testing.T) core.App {
	t.Helper()
	app := newQuietLookupsApp(t)
	for name, fields := range map[string][]core.Field{
		"persons": {&core.NumberField{Name: "cm_id"}, &core.TextField{Name: "first_name"},
			&core.TextField{Name: "household"}, &core.NumberField{Name: "household_id"}},
		"households": {&core.NumberField{Name: "cm_id"}, &core.TextField{Name: "greeting"},
			&core.JSONField{Name: "aid_adults"}},
		"staff": {&core.TextField{Name: "person"}, &core.NumberField{Name: "status_id"}},
		attendeesCollection: {&core.NumberField{Name: "person_id"}, &core.NumberField{Name: "status_id"},
			&core.TextField{Name: "person"}, &core.TextField{Name: "session"}, &core.TextField{Name: "status"}},
	} {
		col := core.NewBaseCollection(name)
		col.Fields.Add(fields...)
		col.Fields.Add(&core.NumberField{Name: "year"}, &core.DateField{Name: retiredAtField})
		if err := app.Save(col); err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
	}
	return app
}

// The persons run reads the households again after it has written them, to link each person. That
// read comes too late to stop the run: the links are missing, so the run is failed.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAnUnreadableSecondReadOfHouseholdsFailsThePersonsRun(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear-1)) // the aid step is not run
	app := newUnreadableReadsApp(t)
	saveRecord(t, app, attendeesCollection, map[string]any{"person_id": 1, "status_id": 2, "year": quietTestYear})
	serveCampMinder(t, fakeCampMinder{"staff": {}, "persons": {{
		"ID": 1, "Name": map[string]any{"First": "Emma", "Last": "Johnson"}, "CamperDetails": map[string]any{},
		"Households": map[string]any{"PrincipalHousehold": map[string]any{"ID": 7, "Greeting": "The Johnsons"}},
	}}})
	failing := &failingReadApp{App: app, fail: nthPlainRead("households", 2)}

	status := quietVerdict(NewPersonsSync(failing, newTestCampMinderClient(t, quietTestYear)))

	if failing.refused != 1 {
		t.Fatalf("%d reads were refused, want 1", failing.refused)
	}
	if n := countRows(t, app, "persons", "cm_id = 1"); n != 1 {
		t.Errorf("%d persons stored, want 1: what did arrive is still written", n)
	}
	if status.Status != statusFailed || status.Error != "1 database operations failed" {
		t.Errorf("status = %q, error = %q; want %q and one failed database operation",
			status.Status, status.Error, statusFailed)
	}
}

// Each of a transaction's links comes from a list read before the first one is written.
func TestAnUnreadableListStopsTheTransactionsRun(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		reads string
		nth   int
	}{
		{"financial_transactions", 1},
		{"financial_categories", 1},
		{"payment_methods", 1},
		{"camp_sessions", 1},
		{"camp_sessions", 2}, // every season's sessions, for the cross-season flag
		{"session_groups", 1},
		{"divisions", 1},
		{"persons", 1},
		{"households", 1},
	} {
		t.Run(fmt.Sprintf("%s, read %d", tc.reads, tc.nth), func(t *testing.T) {
			t.Parallel()
			app := newTransactionsTestApp(t)
			failing := &failingReadApp{App: app, fail: nthPlainRead(tc.reads, tc.nth)}
			s := newTestTransactionsSync(failing, map[int][]map[string]any{
				quietTestYear: {txnRow(5001, quietTestYear, 250, nil)},
			})

			err := s.SyncForYear(context.Background(), quietTestYear)

			if failing.refused != 1 {
				t.Fatalf("%d reads were refused, want 1", failing.refused)
			}
			if err == nil || !strings.Contains(err.Error(), "database is locked") {
				t.Errorf("SyncForYear = %v, want the failed read", err)
			}
			if n := countTransactions(t, app, quietTestYear); n != 0 {
				t.Errorf("%d transactions written without their links, want none", n)
			}
		})
	}
}

// These jobs build one row from a person's answers, and look the person up as they go. An answer whose
// person could not be read was left out, so the row it had made was written without it, or deleted by
// the sweep. Each of the two people's lookups fails in turn.
func TestAnUnreadableLookupStopsTheJobsBuiltFromAnswers(t *testing.T) {
	t.Parallel()
	const year = 2019
	for _, tc := range []struct {
		name    string
		build   func(t *testing.T) (core.App, createOnlyRows)
		service func(app core.App) closedSeasonJob
	}{
		{"camper_dietary", newCamperDietaryCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewCamperDietarySync(app) }},
		{"camper_transportation", newCamperTransportationCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewCamperTransportationSync(app) }},
		{"quest_registrations", newQuestRegistrationsCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewQuestRegistrationsSync(app) }},
		{"staff_applications", newStaffApplicationsCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewStaffApplicationsSync(app) }},
		{"staff_vehicle_info", newStaffVehicleInfoCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewStaffVehicleInfoSync(app) }},
		{"staff_skills", newStaffSkillsCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewStaffSkillsSync(app) }},
	} {
		for _, nth := range []int{1, 2} {
			t.Run(fmt.Sprintf("%s, lookup %d", tc.name, nth), func(t *testing.T) {
				t.Parallel()
				app, rows := tc.build(t)
				before := countRows(t, app, rows.collection, "id != ''")
				lookups := 0
				failing := &failingReadApp{App: app, fail: func(collection, filter, _ string) bool {
					if collection != "persons" || filter != "id = {:id}" {
						return false
					}
					lookups++
					return lookups == nth
				}}
				job := tc.service(failing)
				job.SetYear(year)

				err := job.Sync(context.Background())

				if failing.refused != 1 {
					t.Fatalf("%d lookups were refused, want 1", failing.refused)
				}
				if err == nil || !strings.Contains(err.Error(), "database is locked") {
					t.Errorf("Sync = %v, want the failed lookup", err)
				}
				if !createOnlyRowExists(app, rows.collection, rows.stored) {
					t.Error("the stored row was deleted")
				}
				if n := countRows(t, app, rows.collection, "id != ''"); n != before {
					t.Errorf("%d rows after the failed lookup, want the %d stored before it", n, before)
				}
			})
		}
	}
}

// Staff Skills copies each person's name onto the row, from a second read.
func TestAnUnreadableNameStopsStaffSkills(t *testing.T) {
	t.Parallel()
	app, rows := newStaffSkillsCreateOnlyFixture(t)
	before := countRows(t, app, rows.collection, "id != ''")
	failing := &failingReadApp{App: app, fail: func(collection, filter, _ string) bool {
		return collection == "persons" && strings.Contains(filter, "cm_id = ")
	}}
	job := NewStaffSkillsSync(failing)
	job.SetYear(2019)

	err := job.Sync(context.Background())

	if failing.refused == 0 {
		t.Fatal("no read was refused")
	}
	if err == nil || !strings.Contains(err.Error(), "database is locked") {
		t.Errorf("Sync = %v, want the failed read", err)
	}
	if n := countRows(t, app, rows.collection, "id != ''"); n != before {
		t.Errorf("%d rows after the failed read, want the %d stored before it", n, before)
	}
}

// The bunk plans and bunk assignments runs look up what each stored row links to before they write. A
// lookup that failed left the row out of the map, as if Kindred had no such row.
func TestAnUnreadableLookupStopsTheMappings(t *testing.T) {
	t.Parallel()
	const byID = "id = {:id}"
	client := newParallelTestCampMinderClient(t, quietTestYear)

	build := func(t *testing.T) core.App {
		t.Helper()
		app, err := testapp.NewTestApp()
		if err != nil {
			t.Fatalf("NewTestApp: %v", err)
		}
		t.Cleanup(app.Cleanup)
		setupBunkAssignmentGrainCollections(t, app)
		session := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 5601, "year": quietTestYear})
		bunk := saveRecord(t, app, "bunks", map[string]any{"cm_id": 7101, "year": quietTestYear})
		person := saveRecord(t, app, "persons", map[string]any{"cm_id": 9300001, "year": quietTestYear})
		saveRecord(t, app, attendeesCollection, map[string]any{
			"person_id": 9300001, "session": session, "status_id": 2, "year": quietTestYear,
		})
		plan := saveRecord(t, app, "bunk_plans", map[string]any{
			"cm_id": 8101, "bunk": bunk, "session": session, "year": quietTestYear,
		})
		saveRecord(t, app, "bunk_assignments", map[string]any{
			"cm_id": 8201, "person": person, "session": session, "bunk": bunk, "bunk_plan": plan, "year": quietTestYear,
		})
		return app
	}

	for _, tc := range []struct {
		name string
		read int // which lookup of a session fails
		step func(app core.App) error
	}{
		{"bunk plans", 1, func(app core.App) error { return NewBunkPlansSync(app, client).loadMappings() }},
		{"bunk assignments, a person's sessions", 1,
			func(app core.App) error { return NewBunkAssignmentsSync(app, client).loadMappings() }},
		{"bunk assignments, a plan's sessions", 2,
			func(app core.App) error { return NewBunkAssignmentsSync(app, client).loadMappings() }},
		{"bunk assignments, the stored rows", 1, func(app core.App) error {
			_, _, err := NewBunkAssignmentsSync(app, client).preloadExistingAssignments(quietTestYear)
			return err
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			lookups := 0
			failing := &failingReadApp{App: build(t), fail: func(collection, filter, _ string) bool {
				if collection != "camp_sessions" || filter != byID {
					return false
				}
				lookups++
				return lookups == tc.read
			}}

			err := tc.step(failing)

			if failing.refused != 1 {
				t.Fatalf("%d lookups were refused, want 1", failing.refused)
			}
			if err == nil || !strings.Contains(err.Error(), "database is locked") {
				t.Errorf("error = %v, want the failed lookup", err)
			}
		})
	}
}

// The attendees run does the same.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestAnUnreadableLookupStopsTheAttendeesRun(t *testing.T) {
	serveCampMinder(t, fakeCampMinder{"sessions/attendees": {{
		"PersonID":             9300001,
		"SessionProgramStatus": []map[string]any{{"SessionID": 5601, "StatusID": 2, "PostDate": "2026-01-05T00:00:00Z"}},
	}}})
	first := true
	failing := &failingReadApp{App: storedAttendees(t, 1), fail: func(collection, filter, _ string) bool {
		refuse := first && collection == "camp_sessions" && filter == "id = {:id}"
		if refuse {
			first = false
		}
		return refuse
	}}

	status := quietVerdict(newQuietAttendees(failing, t))

	if failing.refused != 1 {
		t.Fatalf("%d lookups were refused, want 1", failing.refused)
	}
	if status.Status != statusFailed || !strings.Contains(status.Error, "database is locked") {
		t.Errorf("status = %q, error = %q; want %q and the failed lookup", status.Status, status.Error, statusFailed)
	}
}

// Attendees and the custom answers read their stored rows through one helper.
func TestAnUnreadableTableIsNotAnEmptyOne(t *testing.T) {
	t.Parallel()
	app := &failingReadApp{fail: func(string, string, string) bool { return true }}
	b := &BaseSyncService{App: app}
	key := func(*core.Record) (string, bool) { return "", false }

	records, err := b.PreloadCompositeRecords("person_custom_values", "year = 2026", key)

	if err == nil || !strings.Contains(err.Error(), "person_custom_values") {
		t.Errorf("PreloadCompositeRecords = %d records, error %v; want an error naming the table", len(records), err)
	}
}

// newSnapshotsFixture is one session with one enrolled boy.
func newSnapshotsFixture(t *testing.T) core.App {
	t.Helper()
	app := newUnreadableReadsApp(t)
	ensureFields(t, app, "persons", &core.TextField{Name: "gender"})
	session := saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": 5601, "year": quietTestYear, "session_type": sessionTypeMain,
	})
	saveRecord(t, app, "persons", map[string]any{"cm_id": 9300001, "year": quietTestYear, "gender": "M"})
	saveRecord(t, app, attendeesCollection, map[string]any{
		"person_id": 9300001, "session": session, "status_id": 2, "status": "enrolled", "year": quietTestYear,
	})
	snapshots := core.NewBaseCollection("enrollment_snapshots")
	snapshots.Fields.Add(&core.TextField{Name: "snapshot_datetime"}, &core.NumberField{Name: "year"},
		&core.NumberField{Name: "session_cm_id"}, &core.NumberField{Name: "enrolled_count"},
		&core.NumberField{Name: "enrolled_male_count"})
	saveCollection(t, app, snapshots)
	return app
}

// failingFirstApp refuses the reads of one collection that ask for its first match.
type failingFirstApp struct {
	core.App
	collection string
}

func (a *failingFirstApp) FindFirstRecordByFilter(
	collection any, filter string, params ...dbx.Params,
) (*core.Record, error) {
	if collection == a.collection {
		return nil, errors.New("database is locked")
	}
	return a.App.FindFirstRecordByFilter(collection, filter, params...) //nolint:wrapcheck // a stand-in
}

// Without the persons a snapshot's counts by gender are not known. The totals are right, so they are
// kept, and the run says that something failed. Counts an earlier run of the day stored stay.
func TestAnUnreadableGenderFailsTheSnapshots(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name    string
		earlier bool // a good run came before it on the same day
		male    int
	}{
		{"the first run of the day", false, 0},
		{"a later run of the day", true, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newSnapshotsFixture(t)
			failing := &failingReadApp{App: app, fail: func(string, string, string) bool { return false }}
			s := NewEnrollmentSnapshotsSync(failing)
			s.Year = quietTestYear
			if tc.earlier {
				if status := quietVerdict(s); status.Status != statusSuccess {
					t.Fatalf("the earlier run: status = %q, error = %q", status.Status, status.Error)
				}
			}
			failing.fail = nthPlainRead("persons", 1)

			status := quietVerdict(s)

			if failing.refused != 1 {
				t.Fatalf("%d reads were refused, want 1", failing.refused)
			}
			rows, err := app.FindRecordsByFilter("enrollment_snapshots", "session_cm_id = 5601", "", 0, 0)
			if err != nil || len(rows) != 1 {
				t.Fatalf("%d snapshots, error %v; want 1", len(rows), err)
			}
			if total, male := rows[0].GetInt("enrolled_count"), rows[0].GetInt("enrolled_male_count"); total != 1 ||
				male != tc.male {
				t.Errorf("enrolled = %d, boys = %d; want 1 and %d", total, male, tc.male)
			}
			if status.Status != statusFailed || status.Error != "1 database operations failed" {
				t.Errorf("status = %q, error = %q; want %q and one failed database operation",
					status.Status, status.Error, statusFailed)
			}
		})
	}
}

// The day's stored snapshot is looked up before it is written again. A lookup that failed was taken
// for "none yet", and the session got a second one: the unique index holds the time, not the day.
func TestAnUnreadableSnapshotIsNotAMissingOne(t *testing.T) {
	t.Parallel()
	app := newSnapshotsFixture(t)
	s := NewEnrollmentSnapshotsSync(app)
	s.Year = quietTestYear
	if status := quietVerdict(s); status.Status != statusSuccess {
		t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
	}
	s.App = &failingFirstApp{App: app, collection: "enrollment_snapshots"}

	status := quietVerdict(s)

	if n := countRows(t, app, "enrollment_snapshots", "session_cm_id = 5601"); n != 1 {
		t.Errorf("%d snapshots of the session on one day, want 1", n)
	}
	if status.Status != statusFailed || status.Error != "1 database operations failed" {
		t.Errorf("status = %q, error = %q; want %q and one failed database operation",
			status.Status, status.Error, statusFailed)
	}
}

// The server keeps one attendees job for every run. A session deleted between two of them is no
// longer a known one: its enrollments are left out, as they are after a restart.
func TestADeletedSessionIsForgottenByTheNextAttendeesRun(t *testing.T) {
	t.Parallel()
	app := storedAttendees(t, 0)
	s := NewAttendeesSync(app, newParallelTestCampMinderClient(t, quietTestYear))
	if err := s.loadSessionIDs(); err != nil || !s.sessionCMIDs["5601"] {
		t.Fatalf("the first load: %v, error %v; want session 5601", s.sessionCMIDs, err)
	}
	session, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = 5601")
	if err != nil {
		t.Fatalf("find the session: %v", err)
	}
	if err := app.Delete(session); err != nil {
		t.Fatalf("delete the session: %v", err)
	}

	if err := s.loadSessionIDs(); err != nil {
		t.Fatalf("the second load: %v", err)
	}

	if len(s.sessionCMIDs) != 0 {
		t.Errorf("sessions = %v after the only one was deleted, want none", s.sessionCMIDs)
	}
}

// Which people and households a run asks CampMinder about comes from here. A short answer left some
// of them out without a word: a main session's all-gender half, or a batch of households.
func TestAnUnreadableCohortIsNotAShortOne(t *testing.T) {
	t.Parallel()
	app := newRetiredReaders(t, sessionTypeMain).app
	session := fmt.Sprint(retiredReadersSessionCM)
	for _, tc := range []struct {
		name string
		fail func(collection, filter, sort string) bool
	}{
		{"the all-gender sessions", func(collection, filter, _ string) bool {
			return collection == "camp_sessions" && strings.Contains(filter, "session_type = 'ag'")
		}},
		{"the persons who name the households", nthPlainRead("persons", 1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			failing := &failingReadApp{App: app, fail: tc.fail}

			ids, err := NewSessionResolver(failing).GetHouseholdIDsForSession(session, retiredReadersYear)

			if failing.refused != 1 {
				t.Fatalf("%d reads were refused, want 1", failing.refused)
			}
			if err == nil || !strings.Contains(err.Error(), "database is locked") {
				t.Errorf("households = %v, error = %v; want the failed read", ids, err)
			}
		})
	}
}

// CampMinder no longer puts a division under another: the stored link goes too. Divisions have no
// season, so only a run for a closed season keeps it, as a session keeps its parent there. A parent
// CampMinder still names, which Kindred could not find, is not a removed one: the link stays.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestADivisionThatLosesItsParentLosesItInKindredToo(t *testing.T) {
	const parentID, childID = 1, 2
	parent := map[string]any{"ID": parentID, "Name": "Upper"}
	under := func(id any) map[string]any {
		return map[string]any{"ID": childID, "Name": "Lower", "SubOfDivisionID": id}
	}
	for _, tc := range []struct {
		name  string
		after map[string]any
		year  int // the season the run is for; the primary is quietTestYear
		dry   bool
		kept  bool
	}{
		{name: "the parent is null", after: under(nil), year: quietTestYear},
		{name: "the parent is 0", after: under(0), year: quietTestYear},
		{name: "the parent is left out", after: map[string]any{"ID": childID, "Name": "Lower"}, year: quietTestYear},
		{name: "the season before is open too", after: under(nil), year: quietTestYear - 1},
		{name: "a closed season keeps it", after: under(nil), year: quietTestYear - 2, kept: true},
		{name: "a parent Kindred cannot find keeps it", after: under(99), year: quietTestYear, kept: true},
		{name: "a dry run keeps it", after: under(nil), year: quietTestYear, dry: true, kept: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			app := newQuietLookupsApp(t)
			ensureFields(t, app, "divisions", &core.TextField{Name: "description"},
				&core.BoolField{Name: "assign_on_enrollment"}, &core.BoolField{Name: "staff_only"})
			run := func(child map[string]any, dry bool) Stats {
				t.Helper()
				serveCampMinder(t, fakeCampMinder{"divisions": {parent, child}})
				s := NewDivisionsSync(app, newTestCampMinderClient(t, tc.year))
				s.DryRun = dry
				if err := s.Sync(context.Background()); err != nil {
					t.Fatalf("Sync: %v", err)
				}
				return s.Stats
			}
			link := func() string {
				t.Helper()
				rec, err := app.FindFirstRecordByFilter("divisions", fmt.Sprintf("cm_id = %d", childID))
				if err != nil {
					t.Fatalf("find the division: %v", err)
				}
				return rec.GetString("parent_division")
			}
			run(under(parentID), false)
			stored := link()
			if stored == "" {
				t.Fatal("no parent was stored before the change")
			}

			stats := run(tc.after, tc.dry)

			want := ""
			if tc.kept {
				want = stored
			}
			if got := link(); got != want {
				t.Errorf("parent = %q after the change, want %q", got, want)
			}
			if stats.Errors != 0 {
				t.Errorf("%d errors, want none", stats.Errors)
			}
			if again := run(tc.after, tc.dry); !tc.dry && again.Created+again.Updated+again.Errors != 0 {
				t.Errorf("the same answer again wrote something: %+v", again)
			}
		})
	}
}

// The link to a parent is written after the division itself. Each division counts once, whether the
// link is the only change or not.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestADivisionThatMovesIsCountedOnce(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
	app := newQuietLookupsApp(t)
	ensureFields(t, app, "divisions", &core.TextField{Name: "description"},
		&core.BoolField{Name: "assign_on_enrollment"}, &core.BoolField{Name: "staff_only"})
	run := func(name string, parentID int) Stats {
		t.Helper()
		serveCampMinder(t, fakeCampMinder{"divisions": {
			{"ID": 1, "Name": "Upper"}, {"ID": 2, "Name": "Middle"}, {"ID": 3, "Name": name, "SubOfDivisionID": parentID},
		}})
		s := NewDivisionsSync(app, newTestCampMinderClient(t, quietTestYear))
		if err := s.Sync(context.Background()); err != nil {
			t.Fatalf("Sync: %v", err)
		}
		return s.Stats
	}
	for _, tc := range []struct {
		step             string
		name             string
		parent           int
		created, updated int
		skipped          int
	}{
		{"new, with a parent", "Lower", 1, 3, 0, 0},
		{"only the parent changes", "Lower", 2, 0, 1, 2},
		{"the name and the parent change", "Lowest", 1, 0, 1, 2},
		{"nothing changes", "Lowest", 1, 0, 0, 3},
	} {
		if got := run(tc.name, tc.parent); got.Created != tc.created || got.Updated != tc.updated ||
			got.Skipped != tc.skipped {
			t.Errorf("%s: created %d, updated %d, skipped %d; want %d, %d, %d", tc.step,
				got.Created, got.Updated, got.Skipped, tc.created, tc.updated, tc.skipped)
		}
	}
}

// lookupFixture is one job that is sent two rows Kindred does not hold yet, and everything they link to.
type lookupFixture struct {
	writes  string   // the table the job fills
	links   []string // the links each row has to have
	build   func(t *testing.T) (core.App, fakeCampMinder)
	service func(app core.App, t *testing.T) quietSync
}

func lookupFixtures() map[string]lookupFixture {
	return map[string]lookupFixture{
		"bunk_plans": {
			writes: "bunk_plans", links: []string{"bunk", "session"},
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				app := newBunkPlansApp(t)
				saveRecord(t, app, "camp_sessions", map[string]any{
					"cm_id": 5601, "year": quietTestYear, "session_type": sessionTypeMain,
				})
				for _, bunk := range []int{7101, 7102} {
					saveRecord(t, app, "bunks", map[string]any{"cm_id": bunk, "year": quietTestYear, "name": "B-1"})
				}
				return app, fakeCampMinder{"bunks/plans": {{
					"ID": 8101, "Name": "Plan", "IsActive": true, "BunkIDs": []int{7101, 7102}, "SessionIDs": []int{5601},
				}}}
			},
			service: newQuietBunkPlans,
		},
		attendeesCollection: {
			writes: attendeesCollection, links: []string{"person", "session"},
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				app := storedAttendees(t, 0)
				answers := make([]map[string]any, 0, 2)
				for _, person := range []int{9300001, 9300002} {
					saveRecord(t, app, "persons", map[string]any{"cm_id": person, "year": quietTestYear})
					answers = append(answers, map[string]any{
						"PersonID": person, "SessionProgramStatus": []map[string]any{{"SessionID": 5601, "StatusID": 2}},
					})
				}
				return app, fakeCampMinder{"sessions/attendees": answers}
			},
			service: newQuietAttendees,
		},
		"bunk_assignments": {
			writes: "bunk_assignments", links: []string{"person", "session", "bunk", "bunk_plan"},
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				app := testapp.FromTemplate(t, "setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)
				t.Cleanup(app.Cleanup)
				session := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 5601, "year": quietTestYear})
				bunk := saveRecord(t, app, "bunks", map[string]any{"cm_id": 7101, "year": quietTestYear})
				saveRecord(t, app, "bunk_plans", map[string]any{
					"cm_id": 8101, "bunk": bunk, "session": session, "year": quietTestYear,
				})
				for _, person := range []int{9300001, 9300002} {
					saveRecord(t, app, "persons", map[string]any{"cm_id": person, "year": quietTestYear})
					saveRecord(t, app, attendeesCollection, map[string]any{
						"person_id": person, "session": session, "status_id": 2, "year": quietTestYear,
					})
				}
				return app, fakeCampMinder{"bunks/assignments": {{
					"BunkID": 7101, "BunkPlanID": 8101,
					"Assignments": []map[string]any{{"ID": 8201, "PersonID": 9300001}, {"ID": 8202, "PersonID": 9300002}},
				}}}
			},
			service: func(app core.App, t *testing.T) quietSync {
				return NewBunkAssignmentsSync(app, newTestCampMinderClient(t, quietTestYear))
			},
		},
	}
}

// A row is linked by looking up each thing CampMinder names. A lookup that failed was taken for "Kindred
// has no such row": the new row was left out, or stored without the link, in a run that said success.
// Now that row is left out, the other one is written, and the run is failed and names the table.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAFailedLookupIsNotAMissingRow(t *testing.T) {
	fixtures := lookupFixtures()
	for _, tc := range []struct {
		job   string
		reads string
		nth   int // which of the job's lookups in that table
	}{
		{"bunk_plans", "bunks", 1},
		{"bunk_plans", "camp_sessions", 1},
		{attendeesCollection, "camp_sessions", 1},
		{attendeesCollection, "persons", 1},
		{"bunk_assignments", "persons", 1},
		{"bunk_assignments", "camp_sessions", 1},
		{"bunk_assignments", "bunks", 1},
		{"bunk_assignments", "bunks", 2}, // the bunk and the session again, to find the plan
		{"bunk_assignments", "camp_sessions", 2},
		{"bunk_assignments", "bunk_plans", 1},
	} {
		t.Run(fmt.Sprintf("%s, lookup %d in %s", tc.job, tc.nth, tc.reads), func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			fixture := fixtures[tc.job]
			app, replies := fixture.build(t)
			serveCampMinder(t, replies)
			lookups := 0
			failing := &failingReadApp{App: app, fail: func(collection, filter, _ string) bool {
				if collection != tc.reads || !strings.HasPrefix(filter, "cm_id = ") {
					return false
				}
				lookups++
				return lookups == tc.nth
			}}
			service := fixture.service(failing, t)
			linked := strings.Join(fixture.links, " != '' && ") + " != ''"

			status := quietVerdict(service)

			if failing.refused != 1 {
				t.Fatalf("%d lookups were refused, want 1", failing.refused)
			}
			if all, whole := countRows(t, app, fixture.writes, "id != ''"),
				countRows(t, app, fixture.writes, linked); all != 1 || whole != 1 {
				t.Errorf("%d rows stored, %d with every link; want the other row and nothing else", all, whole)
			}
			if status.Status != statusFailed || !strings.Contains(status.Error, tc.reads) ||
				!strings.Contains(status.Error, "database is locked") {
				t.Errorf("status = %q, error = %q; want %q, naming the read of %s that failed",
					status.Status, status.Error, statusFailed, tc.reads)
			}
			if stats := service.GetStats(); stats.Errors != 1 || stats.Skipped != 0 {
				t.Errorf("errors = %d, skipped = %d; want 1 and 0", stats.Errors, stats.Skipped)
			}

			// The server keeps one instance for every run: the next one writes the row, and is not failed.
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Errorf("the next run: status = %q, error = %q", status.Status, status.Error)
			}
			if n := countRows(t, app, fixture.writes, linked); n != 2 {
				t.Errorf("%d whole rows after the next run, want 2", n)
			}
		})
	}
}

// What a run does when the thing a row links to is truly not there. The run's own lists still have it,
// as when it is deleted meanwhile: a row whose bunk or session was already gone is left out earlier.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAMissingRowGoesOnAsBefore(t *testing.T) {
	fixtures := lookupFixtures()
	for _, tc := range []struct {
		job, missing string
		cmID         int
		rows         int // stored, of the two sent
		status       string
		error        string
		stats        Stats
	}{
		{"bunk_plans", "bunks", 7101, 1, statusSuccess, "", Stats{Created: 1, Skipped: 1}},
		{"bunk_plans", "camp_sessions", 5601, 0, statusSuccess, "", Stats{Skipped: 2}},
		{attendeesCollection, "camp_sessions", 5601, 0, statusFailed, "2 database operations failed", Stats{Errors: 2}},
		{attendeesCollection, "persons", 9300001, 2, statusSuccess, "", Stats{Created: 2}},
		{"bunk_assignments", "persons", 9300001, 1, statusSuccess, "", Stats{Created: 1, Rejected: 1}},
		{"bunk_assignments", "camp_sessions", 5601, 0, statusFailed, "2 database operations failed", Stats{Errors: 2}},
		{"bunk_assignments", "bunks", 7101, 0, statusFailed, "2 database operations failed", Stats{Errors: 2}},
		{"bunk_assignments", "bunk_plans", 8101, 2, statusSuccess, "", Stats{Created: 2}},
	} {
		t.Run(fmt.Sprintf("%s without its row in %s", tc.job, tc.missing), func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			fixture := fixtures[tc.job]
			app, replies := fixture.build(t)
			serveCampMinder(t, replies)
			gone := &absentRowApp{App: app, collection: tc.missing, filter: fmt.Sprintf("cm_id = %d &&", tc.cmID)}
			service := fixture.service(gone, t)

			status := quietVerdict(service)

			if gone.asked == 0 {
				t.Fatal("the missing row was never looked up")
			}
			if n := countRows(t, app, fixture.writes, "id != ''"); n != tc.rows {
				t.Errorf("%d rows stored, want %d", n, tc.rows)
			}
			if status.Status != tc.status || status.Error != tc.error {
				t.Errorf("status = %q, error = %q; want %q, %q", status.Status, status.Error, tc.status, tc.error)
			}
			stats := service.GetStats()
			got := Stats{
				Created: stats.Created, Skipped: stats.Skipped, Errors: stats.Errors, Rejected: stats.Rejected,
			}
			if fmt.Sprint(got) != fmt.Sprint(tc.stats) {
				t.Errorf("counts = %+v, want %+v", got, tc.stats)
			}
		})
	}
}

// absentRowApp finds nothing in collection when asked with a filter that starts like filter.
type absentRowApp struct {
	core.App
	collection, filter string
	asked              int
}

func (a *absentRowApp) FindRecordsByFilter(
	collection any, filter, sort string, limit, offset int, params ...dbx.Params,
) ([]*core.Record, error) {
	if collection == a.collection && strings.HasPrefix(filter, a.filter) {
		a.asked++
		return nil, nil
	}
	//nolint:wrapcheck // a stand-in
	return a.App.FindRecordsByFilter(collection, filter, sort, limit, offset, params...)
}

// One plan is a row for each of its bunks. When the first of them failed, the rest were never marked
// as sent by CampMinder, and the sweep deleted their stored rows.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAFailedRowLeavesTheRestOfItsPlanStored(t *testing.T) {
	for _, tc := range []struct {
		name  string
		broke func(app core.App) core.App
	}{
		{"the save", func(app core.App) core.App {
			first := true
			app.OnRecordUpdate("bunk_plans").BindFunc(func(e *core.RecordEvent) error {
				if first {
					first = false
					return errors.New("disk full")
				}
				return e.Next()
			})
			return app
		}},
		{"the lookup", func(app core.App) core.App {
			first := true
			return &failingReadApp{App: app, fail: func(collection, filter, _ string) bool {
				refuse := first && collection == "bunks" && strings.HasPrefix(filter, "cm_id = ")
				if refuse {
					first = false
				}
				return refuse
			}}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			app, replies := lookupFixtures()["bunk_plans"].build(t)
			serveCampMinder(t, replies)
			if status := quietVerdict(newQuietBunkPlans(app, t)); status.Status != statusSuccess {
				t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
			}
			replies["bunks/plans"][0]["Name"] = "Plan, renamed"

			status := quietVerdict(newQuietBunkPlans(tc.broke(app), t))

			if status.Status != statusFailed {
				t.Errorf("status = %q, want %q", status.Status, statusFailed)
			}
			if n := countRows(t, app, "bunk_plans", "id != ''"); n != 2 {
				t.Errorf("%d rows left of 2: CampMinder still sends both", n)
			}
			if n := countRows(t, app, "bunk_plans", "name = 'Plan, renamed'"); n != 1 {
				t.Errorf("%d rows renamed, want the one that did not fail", n)
			}
		})
	}
}

// The server keeps one bunk plans job for every run. An all-gender bunk goes to the first all-gender
// session of its plan, so one deleted since the last run held the bunk, and the live one got no row.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestADeletedSessionIsForgottenByTheNextBunkPlansRun(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
	app := newBunkPlansApp(t)
	saveRecord(t, app, "bunks", map[string]any{"cm_id": 7101, "year": quietTestYear, "name": "AG-8"})
	for _, session := range []int{5601, 5602} {
		saveRecord(t, app, "camp_sessions", map[string]any{
			"cm_id": session, "year": quietTestYear, "session_type": "ag",
		})
	}
	serveCampMinder(t, fakeCampMinder{"bunks/plans": {{
		"ID": 8101, "Name": "Plan", "IsActive": true, "BunkIDs": []int{7101}, "SessionIDs": []int{5601, 5602},
	}}})
	service := newQuietBunkPlans(app, t)
	if status := quietVerdict(service); status.Status != statusSuccess {
		t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
	}
	if n := countRows(t, app, "bunk_plans", "session.cm_id = 5601"); n != 1 {
		t.Fatalf("%d rows for the first session, want 1", n)
	}
	session, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = 5601")
	if err != nil {
		t.Fatalf("find the session: %v", err)
	}
	if err := app.Delete(session); err != nil {
		t.Fatalf("delete the session: %v", err)
	}

	status := quietVerdict(service)

	if status.Status != statusSuccess {
		t.Errorf("status = %q, error = %q", status.Status, status.Error)
	}
	if n := countRows(t, app, "bunk_plans", "session.cm_id = 5602"); n != 1 {
		t.Errorf("%d rows for the session that is left, want 1", n)
	}
}

// A new status is kept in the history when its enrollment is saved. The history row was written first:
// when the save then failed the old status stayed, and the next run kept the same change a second time.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAStatusChangeIsKeptOnceWhenItsSaveFails(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
	app := storedAttendees(t, 1) // enrolled
	history := core.NewBaseCollection("attendee_status_history")
	history.Fields.Add(&core.TextField{Name: "old_status"}, &core.TextField{Name: "new_status"})
	if err := app.Save(history); err != nil {
		t.Fatalf("create the history: %v", err)
	}
	serveCampMinder(t, fakeCampMinder{"sessions/attendees": {{
		"PersonID": 9300001, "SessionProgramStatus": []map[string]any{{"SessionID": 5601, "StatusID": 32}},
	}}})
	full := true
	app.OnRecordUpdate(attendeesCollection).BindFunc(func(e *core.RecordEvent) error {
		if full {
			return errors.New("disk full")
		}
		return e.Next()
	})
	service := newQuietAttendees(app, t)

	if status := quietVerdict(service); status.Status != statusFailed {
		t.Fatalf("the refused save: status = %q, want %q", status.Status, statusFailed)
	}
	if n := countRows(t, app, "attendee_status_history", "id != ''"); n != 0 {
		t.Errorf("%d changes kept for an enrollment that did not change, want 0", n)
	}

	full = false
	if status := quietVerdict(service); status.Status != statusSuccess {
		t.Fatalf("the next run: status = %q, error = %q", status.Status, status.Error)
	}
	if n := countRows(t, app, "attendee_status_history", "old_status = 'enrolled'"); n != 1 {
		t.Errorf("the one change was kept %d times, want 1", n)
	}
}

// Two plans may cover one bunk and session. The job reads a new row back for its own list, and took the
// other plan's: when CampMinder sent the new one twice, it tried to turn that row into the new plan's.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestABunkPlanSentTwiceIsNotTakenForAnotherPlan(t *testing.T) {
	plan := func(id int, bunks ...int) map[string]any {
		return map[string]any{"ID": id, "Name": "Plan", "IsActive": true, "BunkIDs": bunks, "SessionIDs": []int{5601}}
	}
	for _, tc := range []struct {
		name     string
		readBack bool // the read back works
		status   string
	}{
		{"read back", true, statusSuccess},
		{"the read back fails", false, statusFailed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			app, _ := lookupFixtures()["bunk_plans"].build(t)
			sent := []map[string]any{plan(8101, 7101), plan(8102, 7101)}
			if tc.readBack {
				sent[1] = plan(8102, 7101, 7101)
			}
			serveCampMinder(t, fakeCampMinder{"bunks/plans": sent})
			failing := &failingReadApp{App: app, fail: func(collection, filter, _ string) bool {
				return !tc.readBack && collection == "bunk_plans" && strings.HasPrefix(filter, "bunk = ") &&
					countRows(t, app, "bunk_plans", "id != ''") == 2
			}}

			status := quietVerdict(newQuietBunkPlans(failing, t))

			if status.Status != tc.status || (!tc.readBack && !strings.Contains(status.Error, "bunk_plans")) {
				t.Errorf("status = %q, error = %q; want %q", status.Status, status.Error, tc.status)
			}
			for _, id := range []int{8101, 8102} {
				if n := countRows(t, app, "bunk_plans", fmt.Sprintf("cm_id = %d", id)); n != 1 {
					t.Errorf("%d rows for plan %d, want 1", n, id)
				}
			}
		})
	}
}

// A run can have a lookup that failed and a clean-up that was refused: the page names both, and the
// job still logs its counts, unresolved_session among them.
//
// Not parallel: t.Setenv for the client and the season, serveCampMinder and captureLogs swap globals.
func TestAFailedLookupAndARefusedSweepAreBothNamed(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
	fixture := lookupFixtures()["bunk_assignments"]
	app, replies := fixture.build(t)
	serveCampMinder(t, replies)
	session, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = 5601")
	if err != nil {
		t.Fatalf("find the session: %v", err)
	}
	bunk := saveRecord(t, app, "bunks", map[string]any{"cm_id": 7102, "year": quietTestYear})
	for i := range 200 { // stored, and not sent: more than the clean-up will take away
		person := saveRecord(t, app, "persons", map[string]any{"cm_id": 9400001 + i, "year": quietTestYear})
		saveRecord(t, app, "bunk_assignments", map[string]any{
			"person": person, "session": session.Id, "bunk": bunk, "year": quietTestYear,
		})
	}
	first := true
	failing := &failingReadApp{App: app, fail: func(collection, filter, _ string) bool {
		refuse := first && collection == "bunks" && strings.HasPrefix(filter, "cm_id = ")
		first = first && !refuse
		return refuse
	}}
	logs := captureLogs(t)

	status := quietVerdict(fixture.service(failing, t))

	for _, want := range []string{"looking up bunks 7101", "orphan sweep refused"} {
		if status.Status != statusFailed || !strings.Contains(status.Error, want) {
			t.Errorf("status = %q, error = %q; want %q, with %q", status.Status, status.Error, statusFailed, want)
		}
	}
	if !strings.Contains(logs.String(), "unresolved_session=0") {
		t.Error("the failed run did not log its counts")
	}
}
