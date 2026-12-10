package sync

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// Closed-season create-only (closed_season_create_only.go), one test family per service: a run of
// a closed season creates a missing row, leaves a stored one as it is and counts it on
// Stats.WouldUpdate, and a dry run of it reports the same counts and writes nothing. Each family
// drives the service's own upsert with the switch on, and the same fixture with it off as the
// control. Nothing here reads the clock: services take the switch through setClosedSeasonRun,
// and family_camp_derived and financial_aid_applications through their Season field.

// createOnlyCounts is the part of Stats a closed-season run is judged by.
type createOnlyCounts struct{ created, updated, wouldUpdate int }

func assertCreateOnlyCounts(t *testing.T, got *Stats, want createOnlyCounts) {
	t.Helper()
	have := createOnlyCounts{got.Created, got.Updated, got.WouldUpdate}
	if have != want {
		t.Errorf("stats = {created %d, updated %d, would_update %d}, want {created %d, updated %d, would_update %d}",
			have.created, have.updated, have.wouldUpdate, want.created, want.updated, want.wouldUpdate)
	}
}

// createOnlyMode is one way to run a fixture: the closed-season switch and the dry-run flag.
type createOnlyMode struct {
	name        string
	closed, dry bool
}

var (
	closedRealRun = createOnlyMode{"closed real run", true, false}
	closedDryRun  = createOnlyMode{"closed dry run", true, true}
	openControl   = createOnlyMode{"open season control", false, false}
)

// ---------------------------------------------------------------------------
// person_custom_values
// ---------------------------------------------------------------------------

const (
	createOnlyYear     = 2019
	createOnlyStoredAt = "2019-06-01T00:00:00Z"
	createOnlyNewerAt  = "2026-12-01T00:00:00Z"
)

// newPersonCustomValuesCreateOnlyApp is an app holding person_custom_values as production shapes
// it, with one stored answer (field 100) for testPersonPBID.
func newPersonCustomValuesCreateOnlyApp(t *testing.T) (core.App, *core.Record) {
	t.Helper()
	grain := declaredFullGrain(t, "person_custom_values", "person_custom_values")
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	setupCustomValuesReplayCollection(t, app, "person_custom_values", "person", &grain)
	id := saveRecord(t, app, "person_custom_values", map[string]any{
		"person": testPersonPBID, "field_definition": testFieldDefPBIDPerson,
		"value": testDietValueVegetarian, "last_updated": createOnlyStoredAt, "year": createOnlyYear,
	})
	stored, err := app.FindRecordById("person_custom_values", id)
	if err != nil {
		t.Fatal(err)
	}
	return app, stored
}

// TestPersonCustomValuesClosedSeasonCreatesButNeverUpdates: on a closed season the answer CampMinder
// now returns differently (field 100) is left as stored and counted, the answer with no stored row
// (field 200) is created, and a dry run reports the same two counts and writes nothing. Switched
// off, the same fixture updates the stored answer.
func TestPersonCustomValuesClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range []createOnlyMode{closedRealRun, closedDryRun, openControl} {
		t.Run(mode.name, func(t *testing.T) {
			app, stored := newPersonCustomValuesCreateOnlyApp(t)
			s := &PersonCustomFieldValuesSync{BaseSyncService: BaseSyncService{
				App: app, ProcessedKeys: map[string]bool{},
			}}
			s.setClosedSeasonRun(mode.closed)
			s.SetDryRun(mode.dry)
			existing, err := s.PreloadCompositeRecords("person_custom_values",
				fmt.Sprintf("year = %d", createOnlyYear), customValuesPreloadKey("person"))
			if err != nil {
				t.Fatal(err)
			}
			fieldDefs := map[int]string{100: testFieldDefPBIDPerson, 200: "pb_field_200"}
			for _, entry := range []map[string]any{
				{"id": float64(100), "value": "Vegan", "lastUpdated": createOnlyNewerAt},
				{"id": float64(200), "value": "Upper Meadow"},
			} {
				if procErr := s.processPersonCustomFieldValue(entry, 9400001, testPersonPBID,
					createOnlyYear, fieldDefs, existing); procErr != nil {
					t.Fatal(procErr)
				}
			}

			reloaded, err := app.FindRecordById("person_custom_values", stored.Id)
			if err != nil {
				t.Fatal(err)
			}
			rows := countRows(t, app, "person_custom_values", fmt.Sprintf("year = %d", createOnlyYear))
			switch {
			case mode.closed:
				if reloaded.GetString("value") != testDietValueVegetarian ||
					reloaded.GetString("last_updated") != createOnlyStoredAt {
					t.Errorf("stored answer changed to %q / %q on a closed season",
						reloaded.GetString("value"), reloaded.GetString("last_updated"))
				}
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, wouldUpdate: 1})
			default:
				if reloaded.GetString("value") != "Vegan" {
					t.Errorf("control: stored answer = %q, want it updated to Vegan", reloaded.GetString("value"))
				}
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, updated: 1})
			}
			wantRows := 2
			if mode.dry {
				wantRows = 1
			}
			if rows != wantRows {
				t.Errorf("%d rows held, want %d", rows, wantRows)
			}
		})
	}
}

// TestPersonCustomValuesClosedSeasonSweepKeepsAnOrphan: the sweep of a switched run keeps a stored
// answer CampMinder no longer returns; the same fixture switched off deletes it.
func TestPersonCustomValuesClosedSeasonSweepKeepsAnOrphan(t *testing.T) {
	t.Parallel()
	for _, closed := range []bool{true, false} {
		t.Run(fmt.Sprintf("closed=%v", closed), func(t *testing.T) {
			app, _ := newPersonCustomValuesCreateOnlyApp(t) // field 100: the orphan
			saveRecord(t, app, "person_custom_values", map[string]any{
				"person": testPersonPBID, "field_definition": "pb_field_200",
				"value": "Upper Meadow", "year": createOnlyYear,
			})
			s := &PersonCustomFieldValuesSync{BaseSyncService: BaseSyncService{
				App: app, ProcessedKeys: map[string]bool{}, SyncSuccessful: true,
			}}
			s.setClosedSeasonRun(closed)
			existing, err := s.PreloadCompositeRecords("person_custom_values",
				fmt.Sprintf("year = %d", createOnlyYear), customValuesPreloadKey("person"))
			if err != nil {
				t.Fatal(err)
			}
			// This run's answer set holds field 200 only.
			if err := s.processPersonCustomFieldValue(map[string]any{"id": float64(200), "value": "Upper Meadow"},
				9400001, testPersonPBID, createOnlyYear, map[int]string{200: "pb_field_200"}, existing); err != nil {
				t.Fatal(err)
			}
			if err := s.deleteOrphans(createOnlyYear, map[string]bool{testPersonPBID: true}); err != nil {
				t.Fatal(err)
			}
			want := 1
			if closed {
				want = 2
			}
			if n := countRows(t, app, "person_custom_values", fmt.Sprintf("year = %d", createOnlyYear)); n != want {
				t.Errorf("%d rows left, want %d", n, want)
			}
		})
	}
}

// ---------------------------------------------------------------------------
// household_custom_values
// ---------------------------------------------------------------------------

// newHouseholdCustomValuesCreateOnlyApp is the household twin: one stored answer (field 100) for
// testHouseholdPBID.
func newHouseholdCustomValuesCreateOnlyApp(t *testing.T) (core.App, *core.Record) {
	t.Helper()
	grain := declaredFullGrain(t, "household_custom_values", "household_custom_values")
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	setupCustomValuesReplayCollection(t, app, "household_custom_values", "household", &grain)
	id := saveRecord(t, app, "household_custom_values", map[string]any{
		"household": testHouseholdPBID, "field_definition": testFieldDefPBID,
		"value": "3-bedroom", "last_updated": createOnlyStoredAt, "year": createOnlyYear,
	})
	stored, err := app.FindRecordById("household_custom_values", id)
	if err != nil {
		t.Fatal(err)
	}
	return app, stored
}

// TestHouseholdCustomValuesClosedSeasonCreatesButNeverUpdates: the household twin of the person
// test above.
func TestHouseholdCustomValuesClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range []createOnlyMode{closedRealRun, closedDryRun, openControl} {
		t.Run(mode.name, func(t *testing.T) {
			app, stored := newHouseholdCustomValuesCreateOnlyApp(t)
			s := &HouseholdCustomFieldValuesSync{BaseSyncService: BaseSyncService{
				App: app, ProcessedKeys: map[string]bool{},
			}}
			s.setClosedSeasonRun(mode.closed)
			s.SetDryRun(mode.dry)
			existing, err := s.PreloadCompositeRecords("household_custom_values",
				fmt.Sprintf("year = %d", createOnlyYear), customValuesPreloadKey("household"))
			if err != nil {
				t.Fatal(err)
			}
			fieldDefs := map[int]string{100: testFieldDefPBID, 200: "pb_field_200"}
			for _, entry := range []map[string]any{
				{"id": float64(100), "value": "4-bedroom", "lastUpdated": createOnlyNewerAt},
				{"id": float64(200), "value": "Lakeside"},
			} {
				if procErr := s.processHouseholdCustomFieldValue(entry, 5400001, testHouseholdPBID,
					createOnlyYear, fieldDefs, existing); procErr != nil {
					t.Fatal(procErr)
				}
			}

			reloaded, err := app.FindRecordById("household_custom_values", stored.Id)
			if err != nil {
				t.Fatal(err)
			}
			rows := countRows(t, app, "household_custom_values", fmt.Sprintf("year = %d", createOnlyYear))
			if mode.closed {
				if reloaded.GetString("value") != "3-bedroom" ||
					reloaded.GetString("last_updated") != createOnlyStoredAt {
					t.Errorf("stored answer changed to %q / %q on a closed season",
						reloaded.GetString("value"), reloaded.GetString("last_updated"))
				}
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, wouldUpdate: 1})
			} else {
				if reloaded.GetString("value") != "4-bedroom" {
					t.Errorf("control: stored answer = %q, want it updated to 4-bedroom", reloaded.GetString("value"))
				}
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, updated: 1})
			}
			wantRows := 2
			if mode.dry {
				wantRows = 1
			}
			if rows != wantRows {
				t.Errorf("%d rows held, want %d", rows, wantRows)
			}
		})
	}
}

// TestHouseholdCustomValuesClosedSeasonSweepKeepsAnOrphan: the household twin of the person sweep
// test.
func TestHouseholdCustomValuesClosedSeasonSweepKeepsAnOrphan(t *testing.T) {
	t.Parallel()
	for _, closed := range []bool{true, false} {
		t.Run(fmt.Sprintf("closed=%v", closed), func(t *testing.T) {
			app, _ := newHouseholdCustomValuesCreateOnlyApp(t) // field 100: the orphan
			saveRecord(t, app, "household_custom_values", map[string]any{
				"household": testHouseholdPBID, "field_definition": "pb_field_200",
				"value": "Lakeside", "year": createOnlyYear,
			})
			s := &HouseholdCustomFieldValuesSync{BaseSyncService: BaseSyncService{
				App: app, ProcessedKeys: map[string]bool{}, SyncSuccessful: true,
			}}
			s.setClosedSeasonRun(closed)
			existing, err := s.PreloadCompositeRecords("household_custom_values",
				fmt.Sprintf("year = %d", createOnlyYear), customValuesPreloadKey("household"))
			if err != nil {
				t.Fatal(err)
			}
			if err := s.processHouseholdCustomFieldValue(map[string]any{"id": float64(200), "value": "Lakeside"},
				5400001, testHouseholdPBID, createOnlyYear, map[int]string{200: "pb_field_200"}, existing); err != nil {
				t.Fatal(err)
			}
			if err := s.deleteOrphans(createOnlyYear, map[string]bool{testHouseholdPBID: true}); err != nil {
				t.Fatal(err)
			}
			want := 1
			if closed {
				want = 2
			}
			if n := countRows(t, app, "household_custom_values", fmt.Sprintf("year = %d", createOnlyYear)); n != want {
				t.Errorf("%d rows left, want %d", n, want)
			}
		})
	}
}

// ---------------------------------------------------------------------------
// family_camp_derived
// ---------------------------------------------------------------------------

// familyCampCreateOnlySeason pins the fixtures' year (2026) as closed (primary 2029) or open
// (primary 2027), whatever the date.
func familyCampCreateOnlySeason(closed bool) int {
	if closed {
		return 2029
	}
	return 2027
}

// TestFamilyCampDerivedClosedSeasonCreatesButNeverUpdates: seedDryRunFixture holds one stale adult
// row (hhB) and one household with nothing stored (hhD). A closed season's run leaves the stale row
// as stored and counts it, creates the missing rows, and keeps the orphan (hhC). Its dry run reports
// the same counts and writes nothing. The open-season control updates the stale row and sweeps hhC.
func TestFamilyCampDerivedClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	const year = 2026
	for _, mode := range []createOnlyMode{closedRealRun, closedDryRun, openControl} {
		t.Run(mode.name, func(t *testing.T) {
			app := newFamilyCampReplayTestApp(t)
			seedDryRunFixture(t, app, year)
			seedFamilyCampOrphans(t, app, year)

			s := NewFamilyCampDerivedSync(app)
			s.Season = familyCampCreateOnlySeason(mode.closed)
			s.Year = year
			s.SetDryRun(mode.dry)
			if err := s.Sync(context.Background()); err != nil {
				t.Fatalf("Sync: %v", err)
			}

			stale := familyCampAdultName(t, app, year, "hhb000000000002")
			if mode.closed {
				if stale != "Stale Name" {
					t.Errorf("stale adult row = %q on a closed season, want it left as stored", stale)
				}
				// One adult (hhD), two registrations and one medical row are missing.
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 4, wouldUpdate: 1})
				if s.Stats.Deleted != 0 {
					t.Errorf("Deleted = %d on a closed season", s.Stats.Deleted)
				}
				if n := countCollection(t, app, "family_camp_adults", year); n != wantAdultRows(mode.dry) {
					t.Errorf("%d adult rows held, want %d", n, wantAdultRows(mode.dry))
				}
				return
			}
			if stale != "Liam Garcia" {
				t.Errorf("control: stale adult row = %q, want it updated", stale)
			}
			assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 4, updated: 1})
			if s.Stats.Deleted != 3 { // the orphan household's adults, registration and medical rows
				t.Errorf("control: Deleted = %d, want 3", s.Stats.Deleted)
			}
		})
	}
}

// wantAdultRows is the adult rows seedDryRunFixture leaves (hhA, hhB, hhC) plus hhD when the run
// writes.
func wantAdultRows(dry bool) int {
	if dry {
		return 3
	}
	return 4
}

func familyCampAdultName(t *testing.T, app core.App, year int, household string) string {
	t.Helper()
	rows, err := app.FindRecordsByFilter("family_camp_adults",
		fmt.Sprintf("year = %d && household = '%s'", year, household), "", 0, 0)
	if err != nil || len(rows) != 1 {
		t.Fatalf("adult row for %s: %d rows, err=%v", household, len(rows), err)
	}
	return rows[0].GetString("name")
}

// TestFamilyCampDerivedUpsertsLeaveEveryStoredTableAsStoredOnAClosedSeason: each of the three
// upserts, not only the adults one the fixture above reaches, leaves a differing stored row
// untouched on a closed season, counts it, and still creates a missing one.
func TestFamilyCampDerivedUpsertsLeaveEveryStoredTableAsStoredOnAClosedSeason(t *testing.T) {
	t.Parallel()
	const year = 2026
	for _, closed := range []bool{true, false} {
		t.Run(fmt.Sprintf("closed=%v", closed), func(t *testing.T) {
			app := newFamilyCampReplayTestApp(t)
			seedRow(t, app, "family_camp_adults", map[string]any{
				"year": year, "household": "hh_1", "adult_number": 1, "name": "Stored Name",
				enrollmentStatusColumn: enrollmentStatusEnrolled,
			})
			seedRow(t, app, "family_camp_registrations", map[string]any{
				"year": year, "household": "hh_1", "goals": "stored goals",
				enrollmentStatusColumn: enrollmentStatusEnrolled,
			})
			seedRow(t, app, "family_camp_medical", map[string]any{
				"year": year, "household": "hh_1", "allergy_info": "stored allergy",
				enrollmentStatusColumn: enrollmentStatusEnrolled,
			})

			s := NewFamilyCampDerivedSync(app)
			s.closedSeason = closed
			existingAdults, _ := s.preloadExistingAdults(year)
			existingRegs, _ := s.preloadExistingRegistrations(year)
			existingMedical, _ := s.preloadExistingMedical(year)
			ctx := context.Background()

			// hh_1 is stored and differs; hh_2 is missing.
			createdA, updatedA, _, _ := s.upsertAdults(ctx, []*adultData{
				{householdPBID: "hh_1", adultNumber: 1, name: "Computed Name", enrollmentStatus: enrollmentStatusEnrolled},
				{householdPBID: "hh_2", adultNumber: 1, name: "New Adult", enrollmentStatus: enrollmentStatusEnrolled},
			}, year, existingAdults)
			createdR, updatedR, _, _ := s.upsertRegistrations(ctx, []*registrationData{
				{householdPBID: "hh_1", goals: "computed goals", enrollmentStatus: enrollmentStatusEnrolled},
				{householdPBID: "hh_2", goals: "new goals", enrollmentStatus: enrollmentStatusEnrolled},
			}, year, existingRegs)
			createdM, updatedM, _, _ := s.upsertMedical(ctx, []*medicalData{
				{householdPBID: "hh_1", allergyInfo: "computed allergy", enrollmentStatus: enrollmentStatusEnrolled},
				{householdPBID: "hh_2", allergyInfo: "new allergy", enrollmentStatus: enrollmentStatusEnrolled},
			}, year, existingMedical)

			if createdA != 1 || createdR != 1 || createdM != 1 {
				t.Errorf("created adults/registrations/medical = %d/%d/%d, want 1/1/1", createdA, createdR, createdM)
			}
			wantUpdated, wantWould := 0, 3
			if !closed {
				wantUpdated, wantWould = 1, 0
			}
			if updatedA != wantUpdated || updatedR != wantUpdated || updatedM != wantUpdated {
				t.Errorf("updated adults/registrations/medical = %d/%d/%d, want %d each",
					updatedA, updatedR, updatedM, wantUpdated)
			}
			if s.Stats.WouldUpdate != wantWould {
				t.Errorf("Stats.WouldUpdate = %d, want %d", s.Stats.WouldUpdate, wantWould)
			}
			for _, c := range []struct{ collection, column, stored, computed string }{
				{"family_camp_adults", "name", "Stored Name", "Computed Name"},
				{"family_camp_registrations", "goals", "stored goals", "computed goals"},
				{"family_camp_medical", "allergy_info", "stored allergy", "computed allergy"},
			} {
				rows, err := app.FindRecordsByFilter(c.collection,
					fmt.Sprintf("year = %d && household = 'hh_1'", year), "", 0, 0)
				if err != nil || len(rows) != 1 {
					t.Fatalf("%s: %d rows, err=%v", c.collection, len(rows), err)
				}
				want := c.computed
				if closed {
					want = c.stored
				}
				if got := rows[0].GetString(c.column); got != want {
					t.Errorf("%s.%s = %q, want %q", c.collection, c.column, got, want)
				}
			}
		})
	}
}

// ---------------------------------------------------------------------------
// financial_aid_applications
// ---------------------------------------------------------------------------

// faCreateOnlyFixture is the shape the prod re-read tasks depend on: person A's application is
// stored and CampMinder's income answer for them has since changed, and person B has an aid
// answer but no stored application. The rows are written by an open-season run first, then the
// fixture is made stale.
func faCreateOnlyFixture(t *testing.T) (app core.App, storedPerson, missingPerson string) {
	t.Helper()
	app = newFAApplicationsTestApp(t)
	interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	income := faAddDef(t, app, 2, "FA-Total Gross Pre-Tax Income", true)
	storedPerson = faAddPerson(t, app, 9300001)
	missingPerson = faAddPerson(t, app, 9300002)
	for _, p := range []string{storedPerson, missingPerson} {
		faAddValue(t, app, p, interest, "Yes", faSeasonalAt)
	}
	faAddValue(t, app, storedPerson, income, "$60,000", faSeasonalAt)
	faRun(t, app)

	// B's application goes missing; A's income answer changes.
	if err := app.Delete(faRow(t, app, missingPerson)); err != nil {
		t.Fatal(err)
	}
	answer, err := app.FindFirstRecordByFilter("person_custom_values",
		"person = {:p} && field_definition = {:d}", map[string]any{"p": storedPerson, "d": income})
	if err != nil {
		t.Fatal(err)
	}
	answer.Set("value", "$90,000")
	if err := app.Save(answer); err != nil {
		t.Fatal(err)
	}
	if got := faRow(t, app, storedPerson).GetFloat("total_gross_income"); got != 60000 {
		t.Fatalf("fixture: stored income = %v, want 60000", got)
	}
	return app, storedPerson, missingPerson
}

// TestFinancialAidApplicationsClosedSeasonCreatesButNeverUpdates: on a closed season the stored
// application keeps its old income answer and is counted as would-update, the missing application
// is created, and nothing is swept. The dry run reports the same counts and writes nothing. The
// open-season control updates the stored application.
func TestFinancialAidApplicationsClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range []createOnlyMode{closedRealRun, closedDryRun, openControl} {
		t.Run(mode.name, func(t *testing.T) {
			app, stored, missing := faCreateOnlyFixture(t)

			s := NewFinancialAidApplicationsSync(app)
			s.Year = faTestYear
			s.Season = faTestYear + 1
			if mode.closed {
				s.Season = faTestYear + 3
			}
			s.SetDryRun(mode.dry)
			if err := s.Sync(context.Background()); err != nil {
				t.Fatalf("Sync: %v", err)
			}

			income := faRow(t, app, stored).GetFloat("total_gross_income")
			_, missingErr := app.FindFirstRecordByFilter("financial_aid_applications",
				"person = {:p} && year = {:y}", map[string]any{"p": missing, "y": faTestYear})
			switch {
			case mode.closed:
				if income != 60000 {
					t.Errorf("stored application income = %v on a closed season, want 60000 as stored", income)
				}
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, wouldUpdate: 1})
				if s.Stats.Deleted != 0 {
					t.Errorf("Deleted = %d on a closed season", s.Stats.Deleted)
				}
				if mode.dry && missingErr == nil {
					t.Error("the dry run created the missing application")
				}
				if !mode.dry && missingErr != nil {
					t.Error("the real run did not create the missing application")
				}
			default:
				if income != 90000 {
					t.Errorf("control: stored application income = %v, want 90000", income)
				}
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, updated: 1})
			}
		})
	}
}

// TestFinancialAidApplicationsOpenDryRunStaysACreateCount: the open-season dry run is unchanged,
// the crude count of every computed row as created, with no diff.
func TestFinancialAidApplicationsOpenDryRunStaysACreateCount(t *testing.T) {
	t.Parallel()
	app, _, _ := faCreateOnlyFixture(t)
	s := NewFinancialAidApplicationsSync(app)
	s.Year, s.Season = faTestYear, faTestYear+1
	s.SetDryRun(true)
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 2})
}

// ---------------------------------------------------------------------------
// the jobs that read their answers from person_custom_values and write one row per camper or
// household: household_demographics, camper_dietary, camper_transportation, quest_registrations,
// and the three staff jobs. Each fixture is a stored row whose answer has since changed ("stored"),
// a camper whose row is missing ("missing") and, where the job sweeps, a stored row nothing
// computes any more ("orphan").
// ---------------------------------------------------------------------------

var openDryRun = createOnlyMode{"open season dry run", false, true}

// closedSeasonJob is the surface the run wrappers switch, plus what a test drives.
type closedSeasonJob interface {
	Service
	closedSeasonRunner
	SetDryRun(bool)
	SetYear(int)
}

// runCreateOnlyJob runs job for year in mode and fails the test on an error.
func runCreateOnlyJob(t *testing.T, job closedSeasonJob, year int, mode createOnlyMode) Stats {
	t.Helper()
	job.SetYear(year)
	job.setClosedSeasonRun(mode.closed)
	job.SetDryRun(mode.dry)
	if err := job.Sync(context.Background()); err != nil {
		t.Fatalf("Sync (%s): %v", mode.name, err)
	}
	return job.GetStats()
}

// createOnlyRows says where to look for the three rows of a fixture.
type createOnlyRows struct {
	collection string
	// stored, missing and orphan are PocketBase filters naming one row each; orphan is empty for a
	// job with no sweep.
	stored, missing, orphan string
	// column differs between the stored row and what the run computes.
	column, storedValue, computedValue string
}

func createOnlyRowExists(app core.App, collection, filter string) bool {
	_, err := app.FindFirstRecordByFilter(collection, filter)
	return err == nil
}

// assertCreateOnlyRows checks what a run left on disk: a closed season keeps the stored answer
// and a dry run writes nothing, so only an open real run changes it; only a real run creates the
// missing row; and the orphan survives everything but an open real run.
func assertCreateOnlyRows(t *testing.T, app core.App, rows *createOnlyRows, mode createOnlyMode) {
	t.Helper()
	stored, err := app.FindFirstRecordByFilter(rows.collection, rows.stored)
	if err != nil {
		t.Fatalf("the stored %s row is gone: %v", rows.collection, err)
	}
	wantValue := rows.computedValue
	if mode.closed || mode.dry {
		wantValue = rows.storedValue
	}
	if got := stored.GetString(rows.column); got != wantValue {
		t.Errorf("stored %s.%s = %q, want %q", rows.collection, rows.column, got, wantValue)
	}
	if got := createOnlyRowExists(app, rows.collection, rows.missing); got == mode.dry {
		t.Errorf("missing row exists = %v, want %v (dry run = %v)", got, !mode.dry, mode.dry)
	}
	if rows.orphan != "" {
		wantOrphan := mode.closed || mode.dry
		if got := createOnlyRowExists(app, rows.collection, rows.orphan); got != wantOrphan {
			t.Errorf("orphan row exists = %v, want %v", got, wantOrphan)
		}
	}
}

// wantCreateOnlyStats is what a run of the fixture reports: two campers computed, one stored row
// that differs, one missing, and (hasSweep) one orphan. An open dry run is the old crude forecast
// of every computed row as created.
func wantCreateOnlyStats(mode createOnlyMode, hasSweep bool) (counts createOnlyCounts, deleted int) {
	switch {
	case mode.closed:
		return createOnlyCounts{created: 1, wouldUpdate: 1}, 0
	case mode.dry:
		return createOnlyCounts{created: 2}, 0
	}
	if hasSweep {
		deleted = 1
	}
	return createOnlyCounts{created: 1, updated: 1}, deleted
}

func assertCreateOnlyStats(t *testing.T, got *Stats, mode createOnlyMode, hasSweep bool) {
	t.Helper()
	want, wantDeleted := wantCreateOnlyStats(mode, hasSweep)
	assertCreateOnlyCounts(t, got, want)
	if got.Deleted != wantDeleted {
		t.Errorf("Deleted = %d, want %d", got.Deleted, wantDeleted)
	}
}

var allCreateOnlyModes = []createOnlyMode{closedRealRun, closedDryRun, openControl, openDryRun}

// deleteFirst deletes the one row matching filter.
func deleteFirst(t *testing.T, app core.App, collection, filter string) {
	t.Helper()
	rec, err := app.FindFirstRecordByFilter(collection, filter)
	if err != nil {
		t.Fatalf("find %s row %q: %v", collection, filter, err)
	}
	if err := app.Delete(rec); err != nil {
		t.Fatal(err)
	}
}

// ---------------------------------------------------------------------------
// household_demographics
// ---------------------------------------------------------------------------

func newHouseholdDemographicsCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2026
	app, households, persons := newHouseholdDemographicsSyncTestApp(t)
	seedHouseholdDemographicsRun(t, app, households, persons, 2, 0) // campers 101 and 102 answered

	first := NewHouseholdDemographicsSync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	hh, err := app.FindFirstRecordByFilter("households", "cm_id = 9001")
	if err != nil {
		t.Fatal(err)
	}
	rowFilter := func(personID int) string {
		return fmt.Sprintf("household = '%s' && person_id = %d && year = %d", hh.Id, personID, year)
	}

	// Camper 102's row goes missing, camper 101's answer changes, and a stored row nothing computes
	// appears.
	deleteFirst(t, app, "household_demographics", rowFilter(102))
	person, err := app.FindFirstRecordByFilter("persons", "cm_id = 101")
	if err != nil {
		t.Fatal(err)
	}
	answer, err := app.FindFirstRecordByFilter("person_custom_values", "person = {:p}", map[string]any{"p": person.Id})
	if err != nil {
		t.Fatal(err)
	}
	answer.Set("value", "Conservative")
	if err := app.Save(answer); err != nil {
		t.Fatal(err)
	}
	saveRecord(t, app, "household_demographics", map[string]any{"household": hh.Id, "person_id": 999, "year": year})

	return app, createOnlyRows{
		collection: "household_demographics",
		stored:     rowFilter(101), missing: rowFilter(102), orphan: rowFilter(999),
		column: "jewish_affiliation", storedValue: testAffiliation, computedValue: "Conservative",
	}
}

// TestHouseholdDemographicsClosedSeasonCreatesButNeverUpdates: a closed season's run leaves the
// stored row as stored and counts it, creates the missing one and keeps the orphan; its dry run
// reports the same and writes nothing; an open season's run is as before.
func TestHouseholdDemographicsClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newHouseholdDemographicsCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewHouseholdDemographicsSync(app), 2026, mode)
			assertCreateOnlyStats(t, &stats, mode, true)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

// ---------------------------------------------------------------------------
// camper_dietary
// ---------------------------------------------------------------------------

func addCamperDietaryCollection(t *testing.T, app core.App) {
	t.Helper()
	col := core.NewBaseCollection("camper_dietary")
	col.Fields.Add(&core.NumberField{Name: "person_id"})
	col.Fields.Add(&core.NumberField{Name: "year"})
	col.Fields.Add(&core.BoolField{Name: colHasDietaryNeeds})
	col.Fields.Add(&core.TextField{Name: colDietaryExplanation, Max: 5000})
	col.Fields.Add(&core.BoolField{Name: colHasAllergies})
	col.Fields.Add(&core.TextField{Name: colAllergyInfo, Max: 5000})
	col.Fields.Add(&core.TextField{Name: colAdditionalMedical, Max: 5000})
	if err := app.Save(col); err != nil {
		t.Fatalf("save camper_dietary: %v", err)
	}
}

// seedCamperAnswers adds one household with a person and an attendee row per camper CampMinder id,
// each answering the one field with value, and returns the field's PocketBase id and the people's.
func seedCamperAnswers(
	t *testing.T, app core.App, year int, fieldName string, fieldCMID int, value string, campers ...int,
) (fieldDef string, people map[int]string) {
	t.Helper()
	fieldDef = addFieldDef(t, app, fieldCMID, fieldName)
	household := addHousehold(t, app, 6100+year%100, year)
	people = map[int]string{}
	for _, cmID := range campers {
		person := addPerson(t, app, cmID, 6100+year%100, year, household)
		addAttendee(t, app, person, "", cmID, 2, year)
		addPersonCustomValue(t, app, fieldDef, person, value, year)
		people[cmID] = person
	}
	return fieldDef, people
}

func newCamperDietaryCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2019
	app := newSyncTestApp(t)
	addCamperDietaryCollection(t, app)
	fieldDef, people := seedCamperAnswers(t, app, year, "Family Medical-Allergy Info", 91001, "Shellfish", 7101, 7102)

	first := NewCamperDietarySync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	rowFilter := func(personID int) string { return fmt.Sprintf("person_id = %d && year = %d", personID, year) }
	deleteFirst(t, app, "camper_dietary", rowFilter(7102))
	updatePersonCustomValue(t, app, fieldDef, people[7101], "Peanuts", year)
	saveRecord(t, app, "camper_dietary", map[string]any{"person_id": 7999, "year": year})

	return app, createOnlyRows{
		collection: "camper_dietary",
		stored:     rowFilter(7101), missing: rowFilter(7102), orphan: rowFilter(7999),
		column: colAllergyInfo, storedValue: "Shellfish", computedValue: "Peanuts",
	}
}

// TestCamperDietaryClosedSeasonCreatesButNeverUpdates: see the household_demographics test.
func TestCamperDietaryClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newCamperDietaryCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewCamperDietarySync(app), 2019, mode)
			assertCreateOnlyStats(t, &stats, mode, true)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

// ---------------------------------------------------------------------------
// camper_transportation
// ---------------------------------------------------------------------------

func newCamperTransportationCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2019
	app := newSyncTestApp(t)
	addCamperTransportationCollection(t, app)
	session := addSession(t, app, 5001, "Session A", "resident",
		"2019-06-20 07:00:00.000Z", "2019-07-01 07:00:00.000Z", year)
	toCamp := addFieldDef(t, app, 90001, "BUS-to camp")
	dropoff := addFieldDef(t, app, 90002, "BUS-who is dropping off")
	household := addHousehold(t, app, 6001, year)
	people := map[int]string{}
	for _, cmID := range []int{7201, 7202} {
		person := addPerson(t, app, cmID, 6001, year, household)
		addAttendee(t, app, person, session, cmID, 2, year)
		addPersonCustomValue(t, app, toCamp, person, "Bus", year)
		addPersonCustomValue(t, app, dropoff, person, "Emma Johnson", year)
		people[cmID] = person
	}

	first := NewCamperTransportationSync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	rowFilter := func(personID int) string {
		return fmt.Sprintf("person_id = %d && session_id = 5001 && year = %d", personID, year)
	}
	deleteFirst(t, app, "camper_transportation", rowFilter(7202))
	updatePersonCustomValue(t, app, dropoff, people[7201], "Liam Garcia", year)
	saveRecord(t, app, "camper_transportation", map[string]any{"person_id": 7999, "session_id": 5001, "year": year})

	return app, createOnlyRows{
		collection: "camper_transportation",
		stored:     rowFilter(7201), missing: rowFilter(7202), orphan: rowFilter(7999),
		column: colDropoffName, storedValue: "Emma Johnson", computedValue: "Liam Garcia",
	}
}

// TestCamperTransportationClosedSeasonCreatesButNeverUpdates: see the household_demographics test.
func TestCamperTransportationClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newCamperTransportationCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewCamperTransportationSync(app), 2019, mode)
			assertCreateOnlyStats(t, &stats, mode, true)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

// ---------------------------------------------------------------------------
// quest_registrations
// ---------------------------------------------------------------------------

func newQuestRegistrationsCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2019
	app := newSyncTestApp(t)
	col := core.NewBaseCollection("quest_registrations")
	col.Fields.Add(&core.NumberField{Name: "person_id"})
	col.Fields.Add(&core.NumberField{Name: "year"})
	col.Fields.Add(&core.TextField{Name: colWhyCome, Max: 5000})
	col.Fields.Add(&core.TextField{Name: colPreferredName, Max: 5000})
	if err := app.Save(col); err != nil {
		t.Fatalf("save quest_registrations: %v", err)
	}
	fieldDef, people := seedCamperAnswers(t, app, year, "Q-Why come?", 92001, "To make friends", 7301, 7302)

	first := NewQuestRegistrationsSync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	rowFilter := func(personID int) string { return fmt.Sprintf("person_id = %d && year = %d", personID, year) }
	deleteFirst(t, app, "quest_registrations", rowFilter(7302))
	updatePersonCustomValue(t, app, fieldDef, people[7301], "To try canoeing", year)
	saveRecord(t, app, "quest_registrations", map[string]any{"person_id": 7999, "year": year})

	return app, createOnlyRows{
		collection: "quest_registrations",
		stored:     rowFilter(7301), missing: rowFilter(7302), orphan: rowFilter(7999),
		column: colWhyCome, storedValue: "To make friends", computedValue: "To try canoeing",
	}
}

// TestQuestRegistrationsClosedSeasonCreatesButNeverUpdates: see the household_demographics test.
// This job has no comparison of its own, so a stored row that already matches is counted as
// skipped rather than as an update left out.
func TestQuestRegistrationsClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newQuestRegistrationsCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewQuestRegistrationsSync(app), 2019, mode)
			assertCreateOnlyStats(t, &stats, mode, true)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

// TestQuestRegistrationsClosedSeasonSkipsStoredRowsThatAlreadyMatch: quest_registrations keeps no
// compare list, so a closed season's run reads "differs" off the fields it would set. A stored row
// that matches must read as skipped, not as an update left out.
func TestQuestRegistrationsClosedSeasonSkipsStoredRowsThatAlreadyMatch(t *testing.T) {
	t.Parallel()
	app, _ := newQuestRegistrationsCreateOnlyFixture(t)
	// An open run brings every stored row up to date: 7301's answer, 7302's missing row, the orphan.
	rerun := NewQuestRegistrationsSync(app)
	rerun.Year = 2019
	if err := rerun.Sync(context.Background()); err != nil {
		t.Fatal(err)
	}

	stats := runCreateOnlyJob(t, NewQuestRegistrationsSync(app), 2019, closedRealRun)
	if stats.Created != 0 || stats.Updated != 0 || stats.WouldUpdate != 0 || stats.Skipped != 2 {
		t.Errorf("stats = %+v, want both stored rows skipped and nothing created, updated or left out", stats)
	}
}

// ---------------------------------------------------------------------------
// staff_applications, staff_vehicle_info and staff_skills (no sweep: OD-05 = B)
// ---------------------------------------------------------------------------

// changeOnlyAnswer rewrites the one answer a seeded staff member holds.
func changeOnlyAnswer(t *testing.T, app core.App, personCMID, year int, value string) {
	t.Helper()
	person, err := app.FindFirstRecordByFilter("persons", fmt.Sprintf("cm_id = %d && year = %d", personCMID, year))
	if err != nil {
		t.Fatal(err)
	}
	answer, err := app.FindFirstRecordByFilter("person_custom_values", "person = {:p}", map[string]any{"p": person.Id})
	if err != nil {
		t.Fatal(err)
	}
	answer.Set("value", value)
	if err := app.Save(answer); err != nil {
		t.Fatal(err)
	}
}

func newStaffApplicationsCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2019
	app := newStaffApplicationsSyncTestApp(t)
	for _, cmID := range []int{7501, 7502} {
		seedStaffApp(t, app, cmID, year, true, map[string]string{"App-Why work at camp again?": "friends"})
	}
	first := NewStaffApplicationsSync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	rowFilter := func(personID int) string { return fmt.Sprintf("person_id = %d && year = %d", personID, year) }
	deleteFirst(t, app, "staff_applications", rowFilter(7502))
	changeOnlyAnswer(t, app, 7501, year, "the lake")
	return app, createOnlyRows{
		collection: "staff_applications",
		stored:     rowFilter(7501), missing: rowFilter(7502),
		column: "why_work_again", storedValue: "friends", computedValue: "the lake",
	}
}

// TestStaffApplicationsClosedSeasonCreatesButNeverUpdates: a closed season's run leaves a stored
// application as stored and counts it, creates the missing one, and its dry run reports the same
// and writes nothing.
func TestStaffApplicationsClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newStaffApplicationsCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewStaffApplicationsSync(app), 2019, mode)
			assertCreateOnlyStats(t, &stats, mode, false)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

func newStaffVehicleInfoCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2019
	app := newStaffVehicleTestApp(t)
	for _, cmID := range []int{7601, 7602} {
		seedSVI(t, app, cmID, year, true, map[string]string{"SVI-make of vehicle": "Toyota"})
	}
	first := NewStaffVehicleInfoSync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	rowFilter := func(personID int) string { return fmt.Sprintf("person_id = %d && year = %d", personID, year) }
	deleteFirst(t, app, "staff_vehicle_info", rowFilter(7602))
	changeOnlyAnswer(t, app, 7601, year, "Honda")
	return app, createOnlyRows{
		collection: "staff_vehicle_info",
		stored:     rowFilter(7601), missing: rowFilter(7602),
		column: "vehicle_make", storedValue: "Toyota", computedValue: "Honda",
	}
}

// TestStaffVehicleInfoClosedSeasonCreatesButNeverUpdates: see the staff_applications test.
func TestStaffVehicleInfoClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newStaffVehicleInfoCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewStaffVehicleInfoSync(app), 2019, mode)
			assertCreateOnlyStats(t, &stats, mode, false)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

func newStaffSkillsCreateOnlyFixture(t *testing.T) (core.App, createOnlyRows) {
	t.Helper()
	const year = 2019
	app := newSkillDefsTestApp(t, map[int]string{93001: "Skills-Archery"})
	persons := core.NewBaseCollection("persons")
	persons.Fields.Add(&core.NumberField{Name: "cm_id"})
	persons.Fields.Add(&core.NumberField{Name: "year"})
	persons.Fields.Add(&core.TextField{Name: "first_name"})
	persons.Fields.Add(&core.TextField{Name: "last_name"})
	pcv := core.NewBaseCollection("person_custom_values")
	pcv.Fields.Add(&core.TextField{Name: "person"})
	pcv.Fields.Add(&core.TextField{Name: "field_definition"})
	pcv.Fields.Add(&core.TextField{Name: "value", Max: 5000})
	pcv.Fields.Add(&core.NumberField{Name: "year"})
	pcv.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true})
	skills := core.NewBaseCollection("staff_skills")
	skills.Fields.Add(&core.TextField{Name: "person"})
	skills.Fields.Add(&core.NumberField{Name: "person_id"})
	skills.Fields.Add(&core.NumberField{Name: "skill_cm_id"})
	skills.Fields.Add(&core.NumberField{Name: "year"})
	skills.Fields.Add(&core.TextField{Name: "skill_name"})
	skills.Fields.Add(&core.TextField{Name: "raw_value", Max: 5000})
	skills.Fields.Add(&core.TextField{Name: "first_name"})
	skills.Fields.Add(&core.TextField{Name: "last_name"})
	skills.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true}) // the preload sorts on it
	for _, flag := range []string{"is_intermediate", "is_experienced", "can_teach", "is_certified"} {
		skills.Fields.Add(&core.BoolField{Name: flag})
	}
	for _, col := range []*core.Collection{persons, pcv, skills} {
		if err := app.Save(col); err != nil {
			t.Fatalf("save %s: %v", col.Name, err)
		}
	}
	def, err := app.FindFirstRecordByFilter("custom_field_defs", "cm_id = 93001")
	if err != nil {
		t.Fatal(err)
	}
	for _, cmID := range []int{7701, 7702} {
		person := saveRecord(t, app, "persons", map[string]any{
			"cm_id": cmID, "year": year, "first_name": "Emma", "last_name": "Johnson",
		})
		saveRecord(t, app, "person_custom_values", map[string]any{
			"person": person, "field_definition": def.Id, "value": "Int.", "year": year,
		})
	}

	first := NewStaffSkillsSync(app)
	first.Year = year
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}
	rowFilter := func(personID int) string {
		return fmt.Sprintf("person_id = %d && skill_cm_id = 93001 && year = %d", personID, year)
	}
	deleteFirst(t, app, "staff_skills", rowFilter(7702))
	changeOnlyAnswer(t, app, 7701, year, "Int.|Exp.")
	return app, createOnlyRows{
		collection: "staff_skills",
		stored:     rowFilter(7701), missing: rowFilter(7702),
		column: "raw_value", storedValue: "Int.", computedValue: "Int.|Exp.",
	}
}

// TestStaffSkillsClosedSeasonCreatesButNeverUpdates: see the staff_applications test.
func TestStaffSkillsClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range allCreateOnlyModes {
		t.Run(mode.name, func(t *testing.T) {
			app, rows := newStaffSkillsCreateOnlyFixture(t)
			stats := runCreateOnlyJob(t, NewStaffSkillsSync(app), 2019, mode)
			assertCreateOnlyStats(t, &stats, mode, false)
			assertCreateOnlyRows(t, app, &rows, mode)
		})
	}
}

// ---------------------------------------------------------------------------
// lodging_assignments
// ---------------------------------------------------------------------------

// lodgingCreateOnlyFixture is a family weekend season after a first (open) run placed household
// 9001 in the first unit. CampMinder now names the second unit for it (a stored placement that
// differs), and household 9002, which has no placement yet, names the first unit (a missing one).
func lodgingCreateOnlyFixture(t *testing.T) (app core.App, ridgeA string) {
	t.Helper()
	app = newSyncTestApp(t)
	sessionID, ridgeA := seedOneWeekendHousehold(t, app)
	ridgeB := addUnit(t, app, "ridge-b", 2025)
	addAlias(t, app, "Ridge B", []string{ridgeB}, 0, 0)

	first := NewLodgingAssignmentsSync(app)
	first.Year = 2025
	if err := first.Sync(context.Background()); err != nil {
		t.Fatalf("first Sync: %v", err)
	}

	moved, err := app.FindFirstRecordByFilter("household_custom_values", "year = 2025")
	if err != nil {
		t.Fatal(err)
	}
	moved.Set("value", "Ridge B")
	moved.Set("last_updated", "2025-05-18T11:02:44.0000000+00:00")
	if saveErr := app.Save(moved); saveErr != nil {
		t.Fatal(saveErr)
	}

	cabinDef, err := app.FindFirstRecordByFilter("custom_field_defs", fmt.Sprintf("cm_id = %d", cmIDFamilyCampCabin))
	if err != nil {
		t.Fatal(err)
	}
	hh2 := addHousehold(t, app, 9002, 2025)
	liam := addPerson(t, app, 5003, 9002, 2025, hh2)
	addAttendee(t, app, liam, sessionID, 5003, 2, 2025)
	addHouseholdValue(t, app, hh2, cabinDef.Id, "Ridge A", testLastUpdated, 2025)
	return app, ridgeA
}

// runLodgingCreateOnly runs the closed season's 2025 in mode; the primary is pinned to 2027, so
// the orphan sweep (synced seasons only) is out of the picture whatever the date.
func runLodgingCreateOnly(t *testing.T, app core.App, mode createOnlyMode) *LodgingAssignmentsSync {
	t.Helper()
	s := NewLodgingAssignmentsSync(app)
	s.Year = 2025
	s.ActiveSeasonYear = 2027
	s.setClosedSeasonRun(mode.closed)
	s.SetDryRun(mode.dry)
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync (%s): %v", mode.name, err)
	}
	return s
}

// TestLodgingAssignmentsClosedSeasonCreatesButNeverUpdates: a closed season's run leaves household
// 9001's placement in the first unit, with no move written to history, and counts it; household 9002's
// missing placement is created, its history row too. Its dry run reports the same two counts,
// writes nothing, and plans only the placement it would write. The open season's run moves 9001.
func TestLodgingAssignmentsClosedSeasonCreatesButNeverUpdates(t *testing.T) {
	t.Parallel()
	for _, mode := range []createOnlyMode{closedRealRun, closedDryRun, openControl} {
		t.Run(mode.name, func(t *testing.T) {
			app, ridgeA := lodgingCreateOnlyFixture(t)
			s := runLodgingCreateOnly(t, app, mode)

			placed, err := app.FindFirstRecordByFilter("lodging_assignments", "household_cm_id = 9001")
			if err != nil {
				t.Fatal(err)
			}
			units := placed.GetStringSlice("units")
			stillRidgeA := len(units) == 1 && units[0] == ridgeA
			if stillRidgeA != (mode.closed) {
				t.Errorf("household 9001's units = %v; in Ridge A = %v, want %v", units, stillRidgeA, mode.closed)
			}

			rows := countRows(t, app, "lodging_assignments", "household_cm_id > 0")
			history := countRows(t, app, "lodging_assignment_history", "year = 2025")
			switch {
			case mode.closed && mode.dry:
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, wouldUpdate: 1})
				if rows != 1 || history != 1 {
					t.Errorf("dry run left %d placements and %d history rows, want the 1 and 1 a first run wrote", rows, history)
				}
				if len(s.DryRunPlan) != 1 || s.DryRunPlan[0].HouseholdCMID != 9002 {
					t.Errorf("dry run plan = %+v, want only household 9002's placement", s.DryRunPlan)
				}
			case mode.closed:
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, wouldUpdate: 1})
				if rows != 2 || history != 2 {
					t.Errorf("run left %d placements and %d history rows, want 2 and 2 (9002 created, 9001 not moved)", rows, history)
				}
			default:
				assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{created: 1, updated: 1})
				if rows != 2 || history != 3 {
					t.Errorf("control left %d placements and %d history rows, want 2 and 3", rows, history)
				}
			}
		})
	}
}

// TestLodgingAssignmentsOpenDryRunKeepsItsPlanAndCounts: an open season's dry run is as before,
// every attributed placement in the plan and no counts.
func TestLodgingAssignmentsOpenDryRunKeepsItsPlanAndCounts(t *testing.T) {
	t.Parallel()
	app, _ := lodgingCreateOnlyFixture(t)
	s := runLodgingCreateOnly(t, app, openDryRun)
	assertCreateOnlyCounts(t, &s.Stats, createOnlyCounts{})
	if len(s.DryRunPlan) != 2 {
		t.Errorf("plan holds %d placements, want both households' (%+v)", len(s.DryRunPlan), s.DryRunPlan)
	}
}

// ---------------------------------------------------------------------------
// the log line an operator reads
// ---------------------------------------------------------------------------

// TestClosedSeasonRunsLogTheUpdatesTheyLeft: a closed season's run, and its dry run, say how many
// stored rows they kept as they are, once; an open season's run says nothing of the kind.
// Serial: captureSweepLogs swaps slog's default handler.
func TestClosedSeasonRunsLogTheUpdatesTheyLeft(t *testing.T) {
	const line = "Closed season: stored rows kept as they are, no updates"
	for _, tc := range []struct {
		name string
		run  func(t *testing.T, mode createOnlyMode)
	}{
		{"family_camp_derived", func(t *testing.T, mode createOnlyMode) {
			app := newFamilyCampReplayTestApp(t)
			seedDryRunFixture(t, app, 2026)
			s := NewFamilyCampDerivedSync(app)
			s.Year, s.Season = 2026, familyCampCreateOnlySeason(mode.closed)
			s.SetDryRun(mode.dry)
			if err := s.Sync(context.Background()); err != nil {
				t.Fatal(err)
			}
		}},
		{"financial_aid_applications", func(t *testing.T, mode createOnlyMode) {
			app, _, _ := faCreateOnlyFixture(t)
			s := NewFinancialAidApplicationsSync(app)
			s.Year, s.Season = faTestYear, faTestYear+1
			if mode.closed {
				s.Season = faTestYear + 3
			}
			s.SetDryRun(mode.dry)
			if err := s.Sync(context.Background()); err != nil {
				t.Fatal(err)
			}
		}},
		{"household_demographics", func(t *testing.T, mode createOnlyMode) {
			app, _ := newHouseholdDemographicsCreateOnlyFixture(t)
			runCreateOnlyJob(t, NewHouseholdDemographicsSync(app), 2026, mode)
		}},
	} {
		for _, mode := range []createOnlyMode{closedRealRun, closedDryRun, openControl} {
			t.Run(tc.name+"/"+mode.name, func(t *testing.T) {
				logs := captureSweepLogs(t)
				tc.run(t, mode)
				want := 0
				if mode.closed {
					want = 1
				}
				if got := strings.Count(logs.String(), line); got != want {
					t.Errorf("%d %q lines logged, want %d; log:\n%s", got, line, want, logs.String())
				}
				if mode.closed && !strings.Contains(logs.String(), "would_update=1") {
					t.Errorf("the line does not carry would_update=1; log:\n%s", logs.String())
				}
			})
		}
	}
}

// ---------------------------------------------------------------------------
// review round 1 (PR #3464)
// ---------------------------------------------------------------------------

// TestCustomValuesClosedSeasonCountsATimestampOnlyChangeAsSkipped: on a closed season an answer
// CampMinder returns with the stored value but a newer last_updated is not an update left out:
// nothing would read differently, so it is skipped, not counted on would_update.
func TestCustomValuesClosedSeasonCountsATimestampOnlyChangeAsSkipped(t *testing.T) {
	t.Parallel()
	t.Run("person", func(t *testing.T) {
		t.Parallel()
		app, _ := newPersonCustomValuesCreateOnlyApp(t)
		s := &PersonCustomFieldValuesSync{BaseSyncService: BaseSyncService{App: app, ProcessedKeys: map[string]bool{}}}
		s.setClosedSeasonRun(true)
		existing, err := s.PreloadCompositeRecords("person_custom_values",
			fmt.Sprintf("year = %d", createOnlyYear), customValuesPreloadKey("person"))
		if err != nil {
			t.Fatal(err)
		}
		entry := map[string]any{"id": float64(100), "value": testDietValueVegetarian, "lastUpdated": createOnlyNewerAt}
		if err := s.processPersonCustomFieldValue(entry, 9400001, testPersonPBID, createOnlyYear,
			map[int]string{100: testFieldDefPBIDPerson}, existing); err != nil {
			t.Fatal(err)
		}
		if s.Stats.WouldUpdate != 0 || s.Stats.Skipped != 1 {
			t.Errorf("would_update = %d, skipped = %d; want 0 and 1", s.Stats.WouldUpdate, s.Stats.Skipped)
		}
	})
	t.Run("household", func(t *testing.T) {
		t.Parallel()
		app, _ := newHouseholdCustomValuesCreateOnlyApp(t)
		s := &HouseholdCustomFieldValuesSync{BaseSyncService: BaseSyncService{App: app, ProcessedKeys: map[string]bool{}}}
		s.setClosedSeasonRun(true)
		existing, err := s.PreloadCompositeRecords("household_custom_values",
			fmt.Sprintf("year = %d", createOnlyYear), customValuesPreloadKey("household"))
		if err != nil {
			t.Fatal(err)
		}
		entry := map[string]any{"id": float64(100), "value": "3-bedroom", "lastUpdated": createOnlyNewerAt}
		if err := s.processHouseholdCustomFieldValue(entry, 5400001, testHouseholdPBID, createOnlyYear,
			map[int]string{100: testFieldDefPBID}, existing); err != nil {
			t.Fatal(err)
		}
		if s.Stats.WouldUpdate != 0 || s.Stats.Skipped != 1 {
			t.Errorf("would_update = %d, skipped = %d; want 0 and 1", s.Stats.WouldUpdate, s.Stats.Skipped)
		}
	})
}

// TestFinancialAidApplicationsClosedDryRunStillReportsACollapse: a closed season's dry run judges
// the kept sweep's guard as the real run does, so a collapsed computed set fails the dry run
// instead of reading clean, and nothing is deleted.
func TestFinancialAidApplicationsClosedDryRunStillReportsACollapse(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	for _, cm := range []int{9300011, 9300012} {
		faAddValue(t, app, faAddPerson(t, app, cm), interest, "Yes", faSeasonalAt)
	}
	faRun(t, app)
	answers, err := app.FindRecordsByFilter("person_custom_values", "", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range answers {
		if delErr := app.Delete(a); delErr != nil {
			t.Fatal(delErr)
		}
	}

	s := NewFinancialAidApplicationsSync(app)
	s.Year, s.Season = faTestYear, faTestYear+3
	s.SetDryRun(true)
	if err := s.Sync(context.Background()); err == nil || !strings.Contains(err.Error(), "refus") {
		t.Errorf("closed dry run over a collapsed computed set returned %v, want the guard's refusal", err)
	}
	if n := countRows(t, app, "financial_aid_applications", fmt.Sprintf("year = %d", faTestYear)); n != 2 {
		t.Errorf("%d applications left, want both kept", n)
	}
}

// TestLodgingAssignmentsClosedDryRunLeavesAStaffTouchedPlacementOutOfThePlan: the real run keeps a
// staff_touched placement as stored, so a closed season's dry run plans the stored row (by leaving
// it out of the plan), not the units CampMinder now names.
func TestLodgingAssignmentsClosedDryRunLeavesAStaffTouchedPlacementOutOfThePlan(t *testing.T) {
	t.Parallel()
	app, _ := lodgingCreateOnlyFixture(t)
	placed, err := app.FindFirstRecordByFilter("lodging_assignments", "household_cm_id = 9001")
	if err != nil {
		t.Fatal(err)
	}
	placed.Set("staff_touched", true)
	if saveErr := app.Save(placed); saveErr != nil {
		t.Fatal(saveErr)
	}
	s := runLodgingCreateOnly(t, app, closedDryRun)
	for _, p := range s.DryRunPlan {
		if p.HouseholdCMID == 9001 {
			t.Errorf("dry run plan holds staff_touched household 9001's placement: %+v", p)
		}
	}
	if s.Stats.WouldUpdate != 0 {
		t.Errorf("would_update = %d, want 0: a staff_touched row is skipped", s.Stats.WouldUpdate)
	}
}

// TestLodgingReplayOnAClosedSeasonMovesAStoredPlacement: a queue replay is staff applying a registry
// correction. It reads only the stored value and the alias registry, never CampMinder, so it is not
// create-only even on a closed season: household 9001 moves to the unit its stored value now names,
// with the move in history. A closed season's sync afterwards computes the same unit and skips it.
// Nothing here reads the clock: 2025 is the fixture's season, whatever the primary.
func TestLodgingReplayOnAClosedSeasonMovesAStoredPlacement(t *testing.T) {
	t.Parallel()
	app, firstUnit := lodgingCreateOnlyFixture(t)
	historyBefore := countRows(t, app, "lodging_assignment_history", "year = 2025")
	id := seedIssue(t, app, map[string]any{
		"kind": issueWriteFailed, "raw_value": "Ridge B", "source_field": fieldNameFamilyCampCabin,
		"year": 2025, "is_resolved": true, "household_cm_id": 9001,
	})
	if _, err := ReplayIssue(app, id); err != nil {
		t.Fatalf("ReplayIssue: %v", err)
	}
	placed, err := app.FindFirstRecordByFilter("lodging_assignments", "household_cm_id = 9001")
	if err != nil {
		t.Fatal(err)
	}
	if units := placed.GetStringSlice("units"); len(units) != 1 || units[0] == firstUnit {
		t.Errorf("household 9001's units = %v after a replay, want it moved off %q", units, firstUnit)
	}
	if after := countRows(t, app, "lodging_assignment_history", "year = 2025"); after != historyBefore+1 {
		t.Errorf("history rows %d -> %d, want the move written", historyBefore, after)
	}

	s := runLodgingCreateOnly(t, app, closedRealRun)
	if s.Stats.WouldUpdate != 0 {
		t.Errorf("closed sync after the replay: would_update = %d, want 0 (stored matches)", s.Stats.WouldUpdate)
	}
}

// TestLodgingAssignmentsOpenDryRunLeavesAStaffTouchedPlacementOutOfThePlan: every dry run, open or
// closed, plans a staff_touched placement as the real run keeps it: as stored, out of the plan.
func TestLodgingAssignmentsOpenDryRunLeavesAStaffTouchedPlacementOutOfThePlan(t *testing.T) {
	t.Parallel()
	app, _ := lodgingCreateOnlyFixture(t)
	placed, err := app.FindFirstRecordByFilter("lodging_assignments", "household_cm_id = 9001")
	if err != nil {
		t.Fatal(err)
	}
	placed.Set("staff_touched", true)
	if saveErr := app.Save(placed); saveErr != nil {
		t.Fatal(saveErr)
	}
	s := runLodgingCreateOnly(t, app, openDryRun)
	for _, p := range s.DryRunPlan {
		if p.HouseholdCMID == 9001 {
			t.Errorf("open dry run plan holds staff_touched household 9001's placement: %+v", p)
		}
	}
	if len(s.DryRunPlan) != 1 {
		t.Errorf("plan holds %d placements, want household 9002's only", len(s.DryRunPlan))
	}
}

// TestClosedSeasonDryRunTreatsARefusedPlacementAsUnplaced: a placement the real run refuses
// (an illegal grain) is a write failure there, not a placement, so the closed dry run neither plans
// it nor counts it placed.
func TestClosedSeasonDryRunTreatsARefusedPlacementAsUnplaced(t *testing.T) {
	t.Parallel()
	s := NewLodgingAssignmentsSync(newSyncTestApp(t))
	s.setClosedSeasonRun(true)
	got := s.countAndClassifyDryRunPlacement(&assignmentInput{Year: 2025, UnitIDs: []string{"u1"}}) // no party
	if got != dryRunUnplaced {
		t.Errorf("countAndClassifyDryRunPlacement = %v, want dryRunUnplaced", got)
	}
}
