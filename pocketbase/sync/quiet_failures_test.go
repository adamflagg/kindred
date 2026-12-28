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

// The tests in this file pin one rule: a job whose clean-up or write was refused does not report
// success. applyCompletionStatus gives the verdict Manage > Sync shows, so they judge by it.

const quietTestYear = 2026

type quietSync interface {
	Sync(context.Context) error
	GetStats() Stats
}

// quietVerdict runs one sync and returns what the orchestrator would record for it.
func quietVerdict(s quietSync) Status {
	err := s.Sync(context.Background())
	stats := s.GetStats()
	var status Status
	applyCompletionStatus(&status, &stats, err)
	return status
}

// failingReadApp refuses the reads that fail picks out.
type failingReadApp struct {
	core.App
	fail    func(collection, filter, sort string) bool
	refused int
}

func (a *failingReadApp) FindRecordsByFilter(
	collection any, filter, sort string, limit, offset int, params ...dbx.Params,
) ([]*core.Record, error) {
	if name, ok := collection.(string); ok && a.fail(name, filter, sort) {
		a.refused++
		return nil, errors.New("database is locked")
	}
	records, err := a.App.FindRecordsByFilter(collection, filter, sort, limit, offset, params...)
	if err != nil {
		return nil, fmt.Errorf("delegating FindRecordsByFilter: %w", err)
	}
	return records, nil
}

// A short CampMinder answer: 40 rows stored, one returned. The guard refuses the sweep, nothing
// is deleted, and the run says why it failed.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestARefusedSweepFailsTheRun(t *testing.T) {
	const stored = 40
	oneAnswer := []map[string]any{{"id": otherFieldCMID, "value": "Large", "lastUpdated": "2026-05-01T00:00:00Z"}}

	for _, tc := range []struct {
		collection string
		note       string // set where a collection has a second case
		build      func(t *testing.T) (core.App, fakeCampMinder)
		service    func(app core.App, t *testing.T) quietSync
	}{
		{
			collection: attendeesCollection,
			note:       ", an empty list",
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				return storedAttendees(t, stored), fakeCampMinder{"sessions/attendees": {}}
			},
			service: newQuietAttendees,
		},
		{
			collection: attendeesCollection,
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				return storedAttendees(t, stored), fakeCampMinder{"sessions/attendees": {{
					"PersonID":             9300001,
					"SessionProgramStatus": []map[string]any{{"SessionID": 5601, "StatusID": 2, "PostDate": "2026-01-05T00:00:00Z"}},
				}}}
			},
			service: newQuietAttendees,
		},
		{
			collection: "bunk_plans",
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				app := newBunkPlansApp(t)
				session := saveRecord(t, app, "camp_sessions", map[string]any{
					"cm_id": 5602, "year": quietTestYear, "name": "Session 2", "session_type": sessionTypeMain,
				})
				for i := range stored {
					bunk := saveRecord(t, app, "bunks", map[string]any{
						"cm_id": 7101 + i, "year": quietTestYear, "name": fmt.Sprintf("B-%d", i+1),
					})
					saveRecord(t, app, "bunk_plans", map[string]any{
						"cm_id": 8101, "bunk": bunk, "session": session, "year": quietTestYear,
					})
				}
				return app, fakeCampMinder{"bunks/plans": {{
					"ID": 8101, "Name": "Plan", "Code": "P", "IsActive": true, "BunkIDs": []int{7101}, "SessionIDs": []int{5602},
				}}}
			},
			service: newQuietBunkPlans,
		},
		{
			collection: "person_custom_values",
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				return storedAnswers(t, "person_custom_values", "person", stored), fakeCampMinder{
					"persons/1001/custom-fields": oneAnswer, "persons/1002/custom-fields": oneAnswer,
				}
			},
			service: func(app core.App, t *testing.T) quietSync {
				return NewPersonCustomFieldValuesSync(app, newTestCampMinderClient(t, uncollectedTestYear))
			},
		},
		{
			collection: "household_custom_values",
			build: func(t *testing.T) (core.App, fakeCampMinder) {
				return storedAnswers(t, "household_custom_values", "household", stored), fakeCampMinder{
					"persons/households/5001/custom-fields": oneAnswer, "persons/households/5002/custom-fields": oneAnswer,
				}
			},
			service: func(app core.App, t *testing.T) quietSync {
				return NewHouseholdCustomFieldValuesSync(app, newTestCampMinderClient(t, uncollectedTestYear))
			},
		},
	} {
		t.Run(tc.collection+tc.note, func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			app, replies := tc.build(t)
			serveCampMinder(t, replies)

			status := quietVerdict(tc.service(app, t))

			if n := countRows(t, app, tc.collection, "id != ''"); n < stored {
				t.Fatalf("%d rows left of %d: the sweep was not refused", n, stored)
			}
			if status.Status != statusFailed {
				t.Errorf("status = %q after a refused sweep, want %q", status.Status, statusFailed)
			}
			if !strings.Contains(status.Error, "orphan sweep refused") {
				t.Errorf("error = %q, want it to say the sweep was refused", status.Error)
			}
		})
	}
}

// storedAttendees is one session with n people enrolled in it.
func storedAttendees(t *testing.T, n int) core.App {
	t.Helper()
	app := testapp.FromTemplate(t, "setupAttendeesReplayCollections", setupAttendeesReplayCollections)
	t.Cleanup(app.Cleanup)
	session := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 5601, "year": quietTestYear})
	for i := range n {
		saveRecord(t, app, "persons", map[string]any{"cm_id": 9300001 + i, "year": quietTestYear})
		saveRecord(t, app, attendeesCollection, map[string]any{
			"person_id": 9300001 + i, "session": session, "status": "enrolled", "status_id": 2, "year": quietTestYear,
		})
	}
	return app
}

func newQuietAttendees(app core.App, t *testing.T) quietSync {
	return NewAttendeesSync(app, newTestCampMinderClient(t, quietTestYear))
}

// newBunkPlansApp is the bunks, sessions and bunk plans tables, all empty.
func newBunkPlansApp(t *testing.T) core.App {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	grain := declaredFullGrain(t, "bunk_plans", "bunk_plans")
	setupBunkPlansReplayCollections(t, app, &grain)
	return app
}

func newQuietBunkPlans(app core.App, t *testing.T) quietSync {
	return NewBunkPlansSync(app, newTestCampMinderClient(t, quietTestYear))
}

// storedAnswers is newUncollectedFixture with n more answers stored for its first owner.
func storedAnswers(t *testing.T, collection, column string, n int) core.App {
	t.Helper()
	f := newUncollectedFixture(t)
	for i := range n {
		saveRecord(t, f.app, collection, map[string]any{
			column: f.owners[collection][0], "field_definition": fmt.Sprintf("pb_field_%d", i),
			"value": "stored", "year": uncollectedTestYear,
		})
	}
	return f.app
}

// These sweeps have no guard, so nothing refuses them. What can go wrong is the read that looks
// for the rows to delete, and that was logged and forgotten.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestAnUnreadableSweepFailsTheRun(t *testing.T) {
	upper := []map[string]any{{"ID": 1, "Name": "One"}}
	lower := []map[string]any{{"id": 1, "name": "One"}}
	staff := fakeCampMinder{
		"staff/programareas": upper, "staff/organizationalcategories": upper, "staff/positions": upper,
	}
	money := fakeCampMinder{"financials/financialcategories": lower, "financials/paymentmethods": lower}

	for _, tc := range []struct {
		collection string
		replies    fakeCampMinder
		service    func(app core.App, t *testing.T) quietSync
	}{
		{"bunks", fakeCampMinder{"bunks": upper}, func(app core.App, t *testing.T) quietSync {
			return NewBunksSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"divisions", fakeCampMinder{"divisions": upper}, func(app core.App, t *testing.T) quietSync {
			return NewDivisionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"session_groups", fakeCampMinder{"sessions/groups": upper}, func(app core.App, t *testing.T) quietSync {
			return NewSessionGroupsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"camp_sessions", fakeCampMinder{"sessions": upper}, func(app core.App, t *testing.T) quietSync {
			return NewSessionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"person_tag_defs", fakeCampMinder{"persons/tags": upper}, func(app core.App, t *testing.T) quietSync {
			return NewPersonTagDefinitionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"custom_field_defs", fakeCampMinder{"persons/custom-fields": lower}, func(app core.App, t *testing.T) quietSync {
			return NewCustomFieldDefinitionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"staff_program_areas", staff, newQuietStaffLookups},
		{"staff_org_categories", staff, newQuietStaffLookups},
		{"staff_positions", staff, newQuietStaffLookups},
		{"financial_categories", money, newQuietFinancialLookups},
		{"payment_methods", money, newQuietFinancialLookups},
	} {
		t.Run(tc.collection, func(t *testing.T) {
			serveCampMinder(t, tc.replies)
			// Only collectOrphans sorts by id.
			app := &failingReadApp{App: newQuietLookupsApp(t), fail: func(collection, _, sort string) bool {
				return collection == tc.collection && sort == "id"
			}}

			status := quietVerdict(tc.service(app, t))

			if app.refused != 1 {
				t.Fatalf("the sweep's read was refused %d times, want once", app.refused)
			}
			if status.Status != statusFailed || status.Error != "1 database operations failed" {
				t.Errorf("status = %q, error = %q; want %q and one failed database operation",
					status.Status, status.Error, statusFailed)
			}
		})
	}
}

func newQuietStaffLookups(app core.App, t *testing.T) quietSync {
	return NewStaffLookupsSync(app, newTestCampMinderClient(t, quietTestYear))
}

func newQuietFinancialLookups(app core.App, t *testing.T) quietSync {
	return NewFinancialLookupsSync(app, newTestCampMinderClient(t, quietTestYear))
}

// newQuietLookupsApp is every small table a CampMinder list fills, with the columns the jobs key on.
func newQuietLookupsApp(t *testing.T) core.App {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	for _, name := range []string{
		"bunks", "divisions", "session_groups", "camp_sessions", "person_tag_defs", "custom_field_defs",
		"staff_program_areas", "staff_org_categories", "staff_positions", "financial_categories", "payment_methods",
	} {
		col := core.NewBaseCollection(name)
		col.Fields.Add(&core.NumberField{Name: "cm_id"})
		col.Fields.Add(&core.TextField{Name: "name"})
		col.Fields.Add(&core.NumberField{Name: "year"})
		col.Fields.Add(&core.TextField{Name: "parent_division"})
		col.Fields.Add(&core.TextField{Name: "start_date"})
		col.Fields.Add(&core.TextField{Name: "end_date"})
		col.Fields.Add(&core.TextField{Name: "session_type"})
		col.Fields.Add(&core.NumberField{Name: "parent_id"})
		col.Fields.Add(&core.DateField{Name: retiredAtField})
		if err := app.Save(col); err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
	}
	return app
}

// A division's link to its parent is written after the division itself. A refused save, or a
// failed read before it, leaves the link missing.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestARefusedDivisionParentWriteFailsTheRun(t *testing.T) {
	const parentID, childID = 1, 2
	for _, tc := range []struct {
		name  string
		broke func(app core.App) core.App
	}{
		{"the save", func(app core.App) core.App {
			app.OnRecordUpdate("divisions").BindFunc(func(*core.RecordEvent) error { return errors.New("disk full") })
			return app
		}},
		{"the read", func(app core.App) core.App {
			reads := 0
			return &failingReadApp{App: app, fail: func(collection, _, sort string) bool {
				if collection != "divisions" || sort != "" {
					return false
				}
				reads++ // the first is the preload, the second looks the parents up
				return reads == 2
			}}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			serveCampMinder(t, fakeCampMinder{"divisions": {
				{"ID": parentID, "Name": "Upper"}, {"ID": childID, "Name": "Lower", "SubOfDivisionID": parentID},
			}})
			app := tc.broke(newQuietLookupsApp(t))

			status := quietVerdict(NewDivisionsSync(app, newTestCampMinderClient(t, quietTestYear)))

			if status.Status != statusFailed || status.Error != "1 database operations failed" {
				t.Errorf("status = %q, error = %q; want %q and one failed database operation",
					status.Status, status.Error, statusFailed)
			}
		})
	}
}

// The persons run writes two sets of links after the persons. A read that fails there skips every
// one of them.
func TestAnUnreadableRelationPassFailsThePersonsRun(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, collection string
		step             func(s *PersonsSync) error
	}{
		{subStatsPersonHouseholdRelations, "persons", func(s *PersonsSync) error {
			return s.updatePersonHouseholdRelations(quietTestYear, nil, nil)
		}},
		{subStatsAttendeePersonRelations, attendeesCollection, func(s *PersonsSync) error {
			return s.updateAttendeeRelations(quietTestYear)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := &failingReadApp{fail: func(collection, _, _ string) bool { return collection == tc.collection }}
			s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}
			if err := tc.step(s); err == nil {
				t.Fatal("the read did not fail")
			}
			stats := s.GetStats()
			if got := stats.SubStats[tc.name].Errors; got != 1 {
				t.Errorf("%s.Errors = %d, want 1", tc.name, got)
			}
			if totalInfrastructureErrors(&stats) != 1 {
				t.Errorf("a failed read must fail the run; stats = %+v", stats)
			}
		})
	}
}

// The same pass looks each person up. A lookup that fails is not a person Kindred lacks: the link is
// missing because of the database, and the run must say so.
func TestAnUnreadablePersonLookupIsCounted(t *testing.T) {
	t.Parallel()
	app := &failingReadApp{App: storedAttendees(t, 2),
		fail: func(collection, _, _ string) bool { return collection == "persons" }}
	s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}

	if err := s.updateAttendeeRelations(quietTestYear); err != nil {
		t.Fatalf("updateAttendeeRelations: %v", err)
	}

	if app.refused != 2 || s.attendeeRelationStats.Errors != 2 {
		t.Errorf("Errors = %d after %d refused lookups, want 2 of 2", s.attendeeRelationStats.Errors, app.refused)
	}
}

// The attendees sweep looks up each row's session first. A row whose lookup failed has no key and
// is passed over, so a run that could not read them has not cleaned up.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestAnUnreadableSessionLookupFailsTheAttendeesSweep(t *testing.T) {
	const people = 2
	answer := make([]map[string]any, 0, people)
	for i := range people {
		answer = append(answer, map[string]any{
			"PersonID":             9300001 + i,
			"SessionProgramStatus": []map[string]any{{"SessionID": 5601, "StatusID": 2, "PostDate": "2026-01-05T00:00:00Z"}},
		})
	}
	serveCampMinder(t, fakeCampMinder{"sessions/attendees": answer})
	lookups := 0
	app := &failingReadApp{App: storedAttendees(t, people), fail: func(collection, filter, _ string) bool {
		if collection != "camp_sessions" || filter != "id = {:id}" {
			return false
		}
		lookups++ // the first of each row is the preload's, the second the sweep's
		return lookups > people
	}}

	status := quietVerdict(newQuietAttendees(app, t))

	if app.refused == 0 {
		t.Fatal("the sweep's lookup was never refused")
	}
	if status.Status != statusFailed {
		t.Errorf("status = %q, want %q", status.Status, statusFailed)
	}
}

// Two weekends that fit an Adult Reg session equally well say nothing about which one it left. The
// stored link is still one of the two, so it stays; without one stored, neither is guessed.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestAnAmbiguousWeekendKeepsTheStoredParent(t *testing.T) {
	session := func(id int, name, start, end string) map[string]any {
		return map[string]any{
			"ID": id, "Name": name, "StartDate": start + "T00:00:00", "EndDate": end + "T00:00:00", "SeasonID": quietTestYear,
		}
	}
	weekend := session(1, "Family Camp 1: Spring", "2026-05-22", "2026-05-25")
	twin := session(3, "Family Camp 1: Spring (copy)", "2026-05-22", "2026-05-25")
	moved := session(3, "Family Camp 2: Fall", "2026-09-04", "2026-09-07")
	movedTwin := session(4, "Family Camp 2: Fall (copy)", "2026-09-04", "2026-09-07")
	adults := session(2, "Adult Reg: Family Camp 1", "2026-05-22", "2026-05-25")

	for _, tc := range []struct {
		name    string
		answers [][]map[string]any
		want    int
	}{
		{"the weekend is copied", [][]map[string]any{{weekend, adults}, {weekend, twin, adults}}, 1},
		{"the copy comes first in the list", [][]map[string]any{{weekend, adults}, {twin, weekend, adults}}, 1},
		{"no link was stored", [][]map[string]any{{weekend, twin, adults}}, 0},
		{"the stored weekend is not one of the two", [][]map[string]any{{weekend, adults},
			{weekend, moved, movedTwin, session(2, "Adult Reg: Family Camp 2", "2026-09-04", "2026-09-07")}}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear))
			app := newQuietLookupsApp(t)
			for _, answer := range tc.answers {
				serveCampMinder(t, fakeCampMinder{"sessions": answer})
				if err := NewSessionsSync(app, newTestCampMinderClient(t, quietTestYear)).Sync(context.Background()); err != nil {
					t.Fatalf("Sync: %v", err)
				}
			}
			rec, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = 2")
			if err != nil {
				t.Fatalf("find the session: %v", err)
			}
			if got := rec.GetInt("parent_id"); got != tc.want {
				t.Errorf("parent = %d, want %d", got, tc.want)
			}
		})
	}
}

// CampMinder no longer pairs a session with the one it hung on: the stored link goes too, or its
// people stay on the old weekend's board. A closed season keeps the link it has, as it keeps its
// session names: CampMinder answers an old season with today's.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestASessionThatLosesItsParentLosesItInKindredToo(t *testing.T) {
	session := func(id int, name, start, end string) map[string]any {
		return map[string]any{
			"ID": id, "Name": name, "StartDate": start + "T00:00:00", "EndDate": end + "T00:00:00", "SeasonID": quietTestYear,
		}
	}
	for _, tc := range []struct {
		name          string
		other         map[string]any
		before, after map[string]any
	}{
		{"an Adult Reg session no longer names or dates a weekend",
			session(1, "Family Camp 1", "2026-05-22", "2026-05-25"),
			session(2, "Adult Reg: Family Camp 1", "2026-05-22", "2026-05-25"),
			session(2, "Adult Reg: To be decided", "2026-09-11", "2026-09-13")},
		{"a session that shared a start date becomes a main session again",
			session(1, "Session 2", "2026-06-14", "2026-07-03"),
			session(2, "Session 3", "2026-06-14", "2026-06-20"),
			session(2, "Session 3", "2026-07-05", "2026-07-18")},
		{"an all-gender session moves off its main session's dates",
			session(1, "Session 2", "2026-06-14", "2026-07-03"),
			session(2, "All-Gender Cabin-Session 2", "2026-06-14", "2026-07-03"),
			session(2, "All-Gender Cabin-Session 2", "2026-07-05", "2026-07-18")},
	} {
		for _, closed := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s, closed season %t", tc.name, closed), func(t *testing.T) {
				primary := quietTestYear
				if closed {
					primary += 2
				}
				t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(primary))
				app := newQuietLookupsApp(t)
				run := func(answer map[string]any) (parent int, stats Stats) {
					t.Helper()
					serveCampMinder(t, fakeCampMinder{"sessions": {tc.other, answer}})
					s := NewSessionsSync(app, newTestCampMinderClient(t, quietTestYear))
					if err := s.Sync(context.Background()); err != nil {
						t.Fatalf("Sync: %v", err)
					}
					rec, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = 2")
					if err != nil {
						t.Fatalf("find the session: %v", err)
					}
					return rec.GetInt("parent_id"), s.Stats
				}

				if parent, _ := run(tc.before); parent != 1 {
					t.Fatalf("parent = %d before the change, want 1", parent)
				}
				want := 0
				if closed {
					want = 1
				}
				if parent, _ := run(tc.after); parent != want {
					t.Errorf("parent = %d after the change, want %d", parent, want)
				}
				if _, stats := run(tc.after); stats.Created+stats.Updated+stats.Errors != 0 {
					t.Errorf("the same answer again wrote something: %+v", stats)
				}
			})
		}
	}
}

// A person whose normalized names could not be saved keeps the old ones, so the run must say so.
func TestARefusedNormalizedNameSaveIsCounted(t *testing.T) {
	t.Parallel()
	app := newNormalizeGeographicSyncTestApp(t)
	person := saveRecord(t, app, "persons", map[string]any{
		"year": quietTestYear, "address_city": "Clayton", "address_state": "CA",
	})
	app.OnRecordUpdate("persons").BindFunc(func(*core.RecordEvent) error { return errors.New("disk full") })
	data := []attendeeGeoData{{PersonPBID: person, City: "Clayton", AddressState: "CA", AddressCountry: "US"}}
	n := &NormalizeGeographicSync{App: app, APIURL: countryAwareGeoServer(t)}
	lookup, err := n.buildNormalizationLookup(context.Background(), data, nil)
	if err != nil {
		t.Fatalf("buildNormalizationLookup: %v", err)
	}

	if err := n.updatePersonsNormalized(context.Background(), lookup, nil, nil, data, quietTestYear); err != nil {
		t.Fatalf("updatePersonsNormalized: %v", err)
	}
	if n.Stats.Errors != 1 {
		t.Errorf("Stats.Errors = %d, want 1", n.Stats.Errors)
	}
}
