package sync

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// Owner ruling NOD-DB-6 = A: a run of a CLOSED season (isClosedSeason) keeps and counts the
// custom-values sweeps, family_camp_derived's three sweeps and financial_aid_applications'
// sweep, on a full historical replay and on a named single job for that year alike. The open
// seasons N and N-1 still delete. replay_orphans.go holds the reasoning.

// TestClosedSeasonKeepSetStaysOutOfTheAllSeasonsResync: the closed-season keep set deliberately
// goes past the all-seasons re-sync's (TestReplayKeepSetMatchesTheAllSeasonsResync pins that one).
// It may, because none of its jobs is in that pass: the weekly re-sync runs nothing derived and no
// custom values, so growing this set changes nothing it does. A job added to both would need its
// all-seasons behavior decided on purpose, and this test stops it happening by accident.
func TestClosedSeasonKeepSetStaysOutOfTheAllSeasonsResync(t *testing.T) {
	t.Parallel()
	for _, job := range closedSeasonKeepOrphanJobs {
		if slices.Contains(allSeasonsResyncJobs, job) {
			t.Errorf("%s is in the all-seasons re-sync's pass; decide its keep there explicitly", job)
		}
		if slices.Contains(replayKeepOrphanJobs, job) {
			t.Errorf("%s is already in replayKeepOrphanJobs", job)
		}
	}
	for _, want := range []string{
		serviceNamePersonCustomValues, serviceNameHouseholdCustomValues,
		serviceNameFamilyCampDerived, serviceNameFinancialAidApplications,
	} {
		if !slices.Contains(closedSeasonKeepOrphanJobs, want) {
			t.Errorf("closedSeasonKeepOrphanJobs lacks %s", want)
		}
	}
}

// TestClosedSeasonRunKeepsCustomValuesAndDerivedOrphans: the orchestrator switches the
// closed-season keep set on for a full replay of a closed season and for a named single job of
// one, and leaves it off for N-1. attendees sweeps on every run.
func TestClosedSeasonRunKeepsCustomValuesAndDerivedOrphans(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // primary 2027: 2027 and 2026 are synced, 2025 and older closed
	client := newTestCampMinderClient(t, 2027)
	jobs := []string{
		"attendees", "persons",
		serviceNamePersonCustomValues, serviceNameHouseholdCustomValues,
		serviceNameFamilyCampDerived, serviceNameFinancialAidApplications,
	}
	closedSet := []string{
		serviceNamePersonCustomValues, serviceNameHouseholdCustomValues,
		serviceNameFamilyCampDerived, serviceNameFinancialAidApplications,
	}

	for _, tc := range []struct {
		name     string
		year     int
		services []string // nil: the full replay
		closed   bool
	}{
		{"full replay of 2019", 2019, nil, true},
		{"full replay of 2025", 2025, nil, true},
		{"run of N-1", 2026, nil, false},
		{"named family_camp_derived for 2019", 2019, []string{serviceNameFamilyCampDerived}, true},
		{"named person_custom_values for 2019", 2019, []string{serviceNamePersonCustomValues}, true},
		{"named family_camp_derived for N-1", 2026, []string{serviceNameFamilyCampDerived}, false},
	} {
		runInBubble(t, func(t *testing.T) {
			o, rec := newRecordingOrchestrator(t, nil, client, jobs...)
			built := map[string]*replayKeeperRecorder{}
			o.yearServicesFn = func(year int, _ bool) map[string]Service {
				out := map[string]Service{}
				for _, id := range jobs {
					k := &replayKeeperRecorder{clientRecorder: clientRecorder{
						id: id, client: o.BaseClient().CloneWithYear(year), rec: rec,
					}}
					built[id] = k
					out[id] = k
				}
				return out
			}
			opts := Options{Year: tc.year, IncludeCustomValues: true, Services: tc.services}
			if err := o.RunSyncWithOptions(context.Background(), opts); err != nil {
				t.Fatal(err)
			}
			ran := tc.services
			if ran == nil {
				ran = closedSet
			}
			for _, id := range ran {
				if !rec.Ran(id, tc.year) {
					t.Fatalf("%s: %s never ran: %v", tc.name, id, rec.Runs())
				}
				if got := built[id].keep; got != tc.closed {
					t.Errorf("%s: %s keeps orphans = %v, want %v", tc.name, id, got, tc.closed)
				}
			}
			if tc.services == nil && built["attendees"].keep {
				t.Errorf("%s: attendees must keep sweeping", tc.name)
			}
		})
	}
}

// keepsOrphansForRun reports whether one of the closed-season keep set's real instances was
// switched to keep its orphans.
func keepsOrphansForRun(t *testing.T, svc Service) bool {
	t.Helper()
	switch s := svc.(type) {
	case *PersonCustomFieldValuesSync:
		return s.keepOrphans && s.countKeptOrphans
	case *HouseholdCustomFieldValuesSync:
		return s.keepOrphans && s.countKeptOrphans
	case *FamilyCampDerivedSync:
		return s.keepOrphans
	case *FinancialAidApplicationsSync:
		return s.keepOrphans
	default:
		t.Fatalf("unexpected instance %T", svc)
		return false
	}
}

// TestClosedSeasonKeepReachesTheRealInstances: the real season factory's instances of every job
// in the closed-season keep set, the scoped family-camp custom-values variants included, take the
// switch. A service that cannot take it would be silently skipped by the type assertion.
func TestClosedSeasonKeepReachesTheRealInstances(t *testing.T) {
	t.Parallel()
	for _, closed := range []bool{true, false} {
		svcs := NewOrchestrator(nil).servicesForYear(2019, false)
		keepReplayOrphans(svcs, closed)
		checked := 0
		for id, svc := range svcs {
			if !slices.Contains(closedSeasonKeepOrphanJobs, JobBase(id)) {
				continue
			}
			checked++
			if got := keepsOrphansForRun(t, svc); got != closed {
				t.Errorf("closed=%v: %s keeps orphans = %v", closed, id, got)
			}
		}
		// The two custom-values jobs, their two scoped variants, family_camp_derived and
		// financial_aid_applications.
		if checked != 6 {
			t.Errorf("closed=%v: checked %d instances, want 6", closed, checked)
		}
		// persons keeps its orphans on a replay of a season that is not closed; on a closed one it
		// sweeps by the closed-season retire rule, as the all-seasons re-sync does (owner rulings
		// 12-08 walk #64 = A, 12-10 "173 A"; replay_orphans.go).
		if p, ok := svcs["persons"].(*PersonsSync); !ok || p.keepOrphans == closed {
			t.Errorf("closed=%v: persons keeps orphans = %v, want %v", closed, ok && p.keepOrphans, !closed)
		}
	}
}

// seedFamilyCampOrphans adds a registration and a medical row for the fixture's orphan household
// (hhC in seedDryRunFixture), whose source answers are gone.
func seedFamilyCampOrphans(t *testing.T, app core.App, year int) {
	t.Helper()
	for _, col := range []string{"family_camp_registrations", "family_camp_medical"} {
		seedRow(t, app, col, map[string]any{
			"year": year, "household": "hhc000000000003", enrollmentStatusColumn: enrollmentStatusNoneOnFile,
		})
	}
}

// TestFamilyCampClosedSeasonKeepsOrphanedDerivedRows: on a closed-season run the three sweeps keep
// the orphan household's adults, registration and medical rows and log how many they kept; the
// same fixture on an open-season run deletes all three. Serial: captureSweepLogs swaps slog.
func TestFamilyCampClosedSeasonKeepsOrphanedDerivedRows(t *testing.T) {
	const year = 2026
	for _, keep := range []bool{true, false} {
		t.Run(fmt.Sprintf("keep=%v", keep), func(t *testing.T) {
			logs := captureSweepLogs(t)
			app := newFamilyCampReplayTestApp(t)
			seedDryRunFixture(t, app, year)
			seedFamilyCampOrphans(t, app, year)

			s := NewFamilyCampDerivedSync(app)
			s.Season = 2027 // pins 2026 as an open season whatever the date (closed seasons keep, NOD-DB-6)
			s.Year = year
			if keep {
				s.keepOrphansForReplay()
			}
			if err := s.Sync(context.Background()); err != nil {
				t.Fatalf("Sync: %v", err)
			}

			for _, col := range []string{"family_camp_adults", "family_camp_registrations", "family_camp_medical"} {
				rows, err := app.FindRecordsByFilter(col,
					fmt.Sprintf("year = %d && household = 'hhc000000000003'", year), "", 0, 0)
				if err != nil {
					t.Fatal(err)
				}
				want := 0
				if keep {
					want = 1
				}
				if len(rows) != want {
					t.Errorf("%s: %d orphan rows left, want %d", col, len(rows), want)
				}
				if keep && !strings.Contains(logs.String(), "entity="+col+" kept=1") {
					t.Errorf("log lacks the kept count for %s; log:\n%s", col, logs.String())
				}
			}
			if keep && s.Stats.Deleted != 0 {
				t.Errorf("Stats.Deleted = %d on a run that keeps its orphans", s.Stats.Deleted)
			}
			if !keep && s.Stats.Deleted != 3 {
				t.Errorf("Stats.Deleted = %d, want 3", s.Stats.Deleted)
			}
		})
	}
}

// TestFamilyCampClosedSeasonDryRunForecastsNoDeletes: the dry run that precedes a closed-season
// replay reads zero would-deletes, and reports the rows it would keep instead.
func TestFamilyCampClosedSeasonDryRunForecastsNoDeletes(t *testing.T) {
	t.Parallel()
	const year = 2026
	app := newFamilyCampReplayTestApp(t)
	seedDryRunFixture(t, app, year)

	s := NewFamilyCampDerivedSync(app)
	s.Year = year
	s.DryRun = true
	s.keepOrphansForReplay()
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("dry run: %v", err)
	}
	want := DryRunDiff{WouldCreate: 1, WouldUpdate: 1, Unchanged: 1, Kept: 1}
	if got := s.DryRunDiff["family_camp_adults"]; got != want {
		t.Errorf("adults diff = %+v, want %+v", got, want)
	}
}

// TestCustomValuesSweepsKeepOnAClosedSeason: the real person and household custom-values sweeps,
// switched for a closed-season run, keep an answer CampMinder no longer returns and log the count;
// unswitched, they delete it. Serial: captureSweepLogs swaps slog.
func TestCustomValuesSweepsKeepOnAClosedSeason(t *testing.T) {
	const year = 2019
	for _, tc := range []struct {
		collection, owner, entity string
		sweep                     func(app core.App, keep bool) error
	}{
		{"person_custom_values", "person", "person custom field value", func(app core.App, keep bool) error {
			s := &PersonCustomFieldValuesSync{BaseSyncService: BaseSyncService{
				App: app, SyncSuccessful: true,
				ProcessedKeys: map[string]bool{fmt.Sprintf("owner_1:fd_1|%d", year): true},
			}}
			if keep {
				s.keepOrphansForReplay()
			}
			return s.deleteOrphans(year, map[string]bool{"owner_1": true})
		}},
		{"household_custom_values", "household", "household custom field value", func(app core.App, keep bool) error {
			s := &HouseholdCustomFieldValuesSync{BaseSyncService: BaseSyncService{
				App: app, SyncSuccessful: true,
				ProcessedKeys: map[string]bool{fmt.Sprintf("owner_1:fd_1|%d", year): true},
			}}
			if keep {
				s.keepOrphansForReplay()
			}
			return s.deleteOrphans(year, map[string]bool{"owner_1": true})
		}},
	} {
		for _, keep := range []bool{true, false} {
			t.Run(fmt.Sprintf("%s keep=%v", tc.collection, keep), func(t *testing.T) {
				logs := captureSweepLogs(t)
				grain := declaredFullGrain(t, tc.collection, tc.collection)
				app := newOrphanSweepTestApp(t, "placeholder")
				setupCustomValuesReplayCollection(t, app, tc.collection, tc.owner, &grain)
				for _, fd := range []string{"fd_1", "fd_2"} { // fd_2: the answer CampMinder dropped
					saveRecord(t, app, tc.collection, map[string]any{
						tc.owner: "owner_1", "field_definition": fd, "value": "x", "year": year,
					})
				}
				if err := tc.sweep(app, keep); err != nil {
					t.Fatal(err)
				}
				want := 1
				if keep {
					want = 2
				}
				if n := countRows(t, app, tc.collection, fmt.Sprintf("year = %d", year)); n != want {
					t.Errorf("%d rows left, want %d", n, want)
				}
				if keep && !strings.Contains(logs.String(), fmt.Sprintf("entity=%q kept=1", tc.entity)) {
					t.Errorf("log lacks the kept count; log:\n%s", logs.String())
				}
			})
		}
	}
}

// TestFinancialAidApplicationsSweepKeepsOnAClosedSeason: on a closed-season run the applications
// sweep keeps a row whose FA answers are gone and logs the count; on an open season it deletes it.
// Serial: captureSweepLogs swaps slog.
func TestFinancialAidApplicationsSweepKeepsOnAClosedSeason(t *testing.T) {
	const year = 2019
	for _, keep := range []bool{true, false} {
		t.Run(fmt.Sprintf("keep=%v", keep), func(t *testing.T) {
			logs := captureSweepLogs(t)
			app := newOrphanSweepTestApp(t, serviceNameFinancialAidApplications, "person")
			existing := map[string]*core.Record{}
			for _, person := range []string{"person_a", "person_b"} {
				id := saveRecord(t, app, serviceNameFinancialAidApplications,
					map[string]any{"person": person, "year": year})
				rec, err := app.FindRecordById(serviceNameFinancialAidApplications, id)
				if err != nil {
					t.Fatal(err)
				}
				existing[person] = rec
			}

			s := NewFinancialAidApplicationsSync(app)
			s.SyncSuccessful = true
			if keep {
				s.keepOrphansForReplay()
			}
			deleted, err := s.deleteOrphans(existing, map[string]bool{"person_a": true}, year)
			if err != nil {
				t.Fatal(err)
			}
			wantRows, wantDeleted := 1, 1
			if keep {
				wantRows, wantDeleted = 2, 0
			}
			if deleted != wantDeleted {
				t.Errorf("deleted = %d, want %d", deleted, wantDeleted)
			}
			if n := countRows(t, app, serviceNameFinancialAidApplications, fmt.Sprintf("year = %d", year)); n != wantRows {
				t.Errorf("%d rows left, want %d", n, wantRows)
			}
			if keep && !strings.Contains(logs.String(),
				fmt.Sprintf("entity=%s kept=1", serviceNameFinancialAidApplications)) {
				t.Errorf("log lacks the kept count; log:\n%s", logs.String())
			}
		})
	}
}

// closedSeasonClock puts 2026, the fixtures' year, in a closed season: primary 2029, so 2029 and
// 2028 are synced. afterRollover (primary 2027) is the open-season control.
var closedSeasonClock = time.Date(2028, time.November, 1, 10, 0, 0, 0, time.UTC)

// TestFamilyCampSyncKeepsAClosedSeasonsOrphansWithoutTheSwitch: Sync decides from its own year,
// so every path that runs it for a closed season keeps -- the Manage > Sync card and its dry run
// (handleFamilyCampDerivedSync), and Run Phase transform, which run instances no replay switched --
// not only RunSyncWithOptions. Serial: withNow and captureSweepLogs swap package globals.
func TestFamilyCampSyncKeepsAClosedSeasonsOrphansWithoutTheSwitch(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "") // an override would bypass withNow
	const year = 2026
	for _, closed := range []bool{true, false} {
		t.Run(fmt.Sprintf("closed=%v", closed), func(t *testing.T) {
			if closed {
				withNow(t, closedSeasonClock)
			} else {
				withNow(t, afterRollover)
			}
			_ = captureSweepLogs(t)
			app := newFamilyCampReplayTestApp(t)
			seedDryRunFixture(t, app, year)
			seedFamilyCampOrphans(t, app, year)

			dry := NewFamilyCampDerivedSync(app)
			dry.Year, dry.DryRun = year, true
			if err := dry.Sync(context.Background()); err != nil {
				t.Fatalf("dry run: %v", err)
			}
			wantDiff := DryRunDiff{WouldCreate: 1, WouldUpdate: 1, Unchanged: 1, WouldDelete: 1}
			if closed {
				wantDiff = DryRunDiff{WouldCreate: 1, WouldUpdate: 1, Unchanged: 1, Kept: 1}
			}
			if got := dry.DryRunDiff["family_camp_adults"]; got != wantDiff {
				t.Errorf("adults dry-run diff = %+v, want %+v", got, wantDiff)
			}

			s := NewFamilyCampDerivedSync(app)
			s.Year = year
			if err := s.Sync(context.Background()); err != nil {
				t.Fatalf("Sync: %v", err)
			}
			for _, col := range []string{"family_camp_adults", "family_camp_registrations", "family_camp_medical"} {
				rows, err := app.FindRecordsByFilter(col,
					fmt.Sprintf("year = %d && household = 'hhc000000000003'", year), "", 0, 0)
				if err != nil {
					t.Fatal(err)
				}
				if kept := len(rows) == 1; kept != closed {
					t.Errorf("%s: orphan kept = %v, want %v", col, kept, closed)
				}
			}
		})
	}
}

// TestFASyncKeepsAClosedSeasonsOrphansWithoutTheSwitch: the same for financial_aid_applications,
// whose Manage > Sync card and Run Phase transform also run an unswitched instance.
// Serial: withNow swaps nowFn.
func TestFASyncKeepsAClosedSeasonsOrphansWithoutTheSwitch(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "") // an override would bypass withNow
	for _, closed := range []bool{true, false} {
		t.Run(fmt.Sprintf("closed=%v", closed), func(t *testing.T) {
			if closed {
				withNow(t, closedSeasonClock)
			} else {
				withNow(t, afterRollover)
			}
			app := newFAApplicationsTestApp(t)
			interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
			stays := faAddPerson(t, app, 9200071)
			gone := faAddPerson(t, app, 9200072)
			faAddValue(t, app, stays, interest, "Yes", faSeasonalAt)
			faAddValue(t, app, gone, interest, "Yes", faSeasonalAt)
			// Not faRun: it pins Season, and this test is about the clock deciding.
			run := func() *FinancialAidApplicationsSync {
				s := NewFinancialAidApplicationsSync(app)
				s.Year = faTestYear
				if err := s.Sync(context.Background()); err != nil {
					t.Fatalf("Sync: %v", err)
				}
				return s
			}
			run()

			rows, err := app.FindRecordsByFilter("person_custom_values", "person = {:p}", "", 0, 0,
				map[string]any{"p": gone})
			if err != nil || len(rows) != 1 {
				t.Fatalf("find the answer: %v (%d rows)", err, len(rows))
			}
			if err := app.Delete(rows[0]); err != nil {
				t.Fatal(err)
			}

			s := run()
			_, findErr := app.FindFirstRecordByFilter("financial_aid_applications", "person = {:p}",
				map[string]any{"p": gone})
			if kept := findErr == nil; kept != closed {
				t.Errorf("application whose answers are gone kept = %v, want %v", kept, closed)
			}
			if closed && s.Stats.Deleted != 0 {
				t.Errorf("Stats.Deleted = %d on a closed season", s.Stats.Deleted)
			}
		})
	}
}

// TestKeptSweepsStillReportACollapse: a kept sweep deletes nothing, but a collapsed computed set
// is still a broken input, and it must still be logged rather than read as an ordinary keep.
// Serial: captureSweepLogs swaps slog.
func TestKeptSweepsStillReportACollapse(t *testing.T) {
	const year = 2019
	logs := captureSweepLogs(t)

	app := newOrphanSweepTestApp(t, serviceNameFinancialAidApplications, "person")
	existing := map[string]*core.Record{}
	for _, person := range []string{"person_a", "person_b"} {
		id := saveRecord(t, app, serviceNameFinancialAidApplications, map[string]any{"person": person, "year": year})
		rec, err := app.FindRecordById(serviceNameFinancialAidApplications, id)
		if err != nil {
			t.Fatal(err)
		}
		existing[person] = rec
	}
	fa := NewFinancialAidApplicationsSync(app)
	fa.SyncSuccessful = true
	fa.keepOrphansForReplay()
	if _, err := fa.deleteOrphans(existing, map[string]bool{}, year); err == nil ||
		!strings.Contains(err.Error(), "refusing to sweep") {
		t.Errorf("a kept sweep over a collapsed computed set must still fail the run, got %v", err)
	}
	if n := countRows(t, app, serviceNameFinancialAidApplications, fmt.Sprintf("year = %d", year)); n != 2 {
		t.Errorf("%d application rows left, want both kept", n)
	}

	fcApp := newFamilyCampReplayTestApp(t)
	seedDerivedRows(t, fcApp, "family_camp_registrations", year, 3)
	fc := NewFamilyCampDerivedSync(fcApp)
	fc.SyncSuccessful = true
	fc.keepOrphansForReplay()
	regs, err := fc.preloadExistingRegistrations(year)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fc.deleteOrphanedRegistrations(regs, year); err == nil ||
		!strings.Contains(err.Error(), "refusing to sweep") {
		t.Errorf("a kept sweep over a collapsed computed set must still fail the run, got %v", err)
	}
	if n := countCollection(t, fcApp, "family_camp_registrations", year); n != 3 {
		t.Errorf("%d registration rows left, want all 3 kept", n)
	}
	// The count is still logged: the rows were kept, and the operator sees how many.
	if !strings.Contains(logs.String(), "entity=family_camp_registrations kept=3") {
		t.Errorf("log lacks the kept count; log:\n%s", logs.String())
	}
}

// TestFamilyCampKeptDryRunStillFlagsACollapse: the dry run before a closed-season run must show a
// collapsed computed set, because the real run fails on it.
func TestFamilyCampKeptDryRunStillFlagsACollapse(t *testing.T) {
	t.Parallel()
	const year = 2019
	app := newFamilyCampReplayTestApp(t)
	seedRow(t, app, "camp_sessions", map[string]any{
		"cm_id": 9001, "name": "Family Camp 1", "session_type": sessionTypeFamily,
		"year": year, "start_date": "2019-06-05 07:00:00.000Z", "end_date": "2019-06-07 07:00:00.000Z",
	})
	seedDerivedRows(t, app, "family_camp_registrations", year, 40)
	s := NewFamilyCampDerivedSync(app)
	s.Year, s.DryRun, s.Season = year, true, 2027
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("dry run: %v", err)
	}
	want := DryRunDiff{Kept: 40, GuardWouldRefuse: true}
	if got := s.DryRunDiff["family_camp_registrations"]; got != want {
		t.Errorf("registrations diff = %+v, want %+v", got, want)
	}
}

// TestDerivedSeasonPinsTheClosedSeasonCheck: Season, when set, stands in for the primary in the
// closed-season check (as AidPostingsSync.Season does), so a test of year 2026 does not change
// meaning when the clock passes the 2027 rollover.
func TestDerivedSeasonPinsTheClosedSeasonCheck(t *testing.T) {
	t.Parallel()
	const year = 2026
	for _, tc := range []struct {
		primary int
		closed  bool
	}{{2027, false}, {2029, true}} {
		app := newFamilyCampReplayTestApp(t)
		seedDryRunFixture(t, app, year)
		fc := NewFamilyCampDerivedSync(app)
		fc.Year, fc.Season = year, tc.primary
		if err := fc.Sync(context.Background()); err != nil {
			t.Fatalf("primary %d: Sync: %v", tc.primary, err)
		}
		rows, err := app.FindRecordsByFilter("family_camp_adults",
			"year = 2026 && household = 'hhc000000000003'", "", 0, 0)
		if err != nil {
			t.Fatal(err)
		}
		if kept := len(rows) == 1; kept != tc.closed {
			t.Errorf("primary %d: family_camp_adults orphan kept = %v, want %v", tc.primary, kept, tc.closed)
		}

		faApp := newFAApplicationsTestApp(t)
		interest := faAddDef(t, faApp, 1, "CA-FinancialAssistanceInterest", true)
		stays := faAddPerson(t, faApp, 9200081)
		faAddValue(t, faApp, stays, interest, "Yes", faSeasonalAt)
		saveRecord(t, faApp, serviceNameFinancialAidApplications,
			map[string]any{"person": "gone", "person_id": 9200082, "year": faTestYear})
		fa := NewFinancialAidApplicationsSync(faApp)
		fa.Year, fa.Season = faTestYear, tc.primary
		if err := fa.Sync(context.Background()); err != nil {
			t.Fatalf("primary %d: FA Sync: %v", tc.primary, err)
		}
		_, findErr := faApp.FindFirstRecordByFilter(serviceNameFinancialAidApplications, "person = 'gone'")
		if kept := findErr == nil; kept != tc.closed {
			t.Errorf("primary %d: application orphan kept = %v, want %v", tc.primary, kept, tc.closed)
		}
	}
}

// TestSeasonInstanceKeepsAClosedSeason: seasonInstance builds a closed season's instance to keep as
// a replay's would. It is what the queued individual path (processQueuedSyncs) runs when a staff
// run queued for N-1 before the Oct 15 rollover starts after it; this drives seasonInstance
// directly, not the queue. A synced season's instance still sweeps.
// Serial: withNow swaps nowFn.
func TestSeasonInstanceKeepsAClosedSeason(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // primary 2027: 2026 synced, 2025 closed
	client := newTestCampMinderClient(t, 2027)
	jobs := []string{serviceNamePersonCustomValues, "persons", "attendees"}
	o, rec := newRecordingOrchestrator(t, nil, client, jobs...)
	o.yearServicesFn = func(year int, _ bool) map[string]Service {
		out := map[string]Service{}
		for _, id := range jobs {
			out[id] = &replayKeeperRecorder{clientRecorder: clientRecorder{
				id: id, client: o.BaseClient().CloneWithYear(year), rec: rec,
			}}
		}
		return out
	}
	for _, tc := range []struct {
		job  string
		year int
		keep bool
	}{
		{serviceNamePersonCustomValues, 2025, true},
		// A closed season's persons sweeps by the closed-season retire rule, as a replay's does.
		{"persons", 2025, false},
		{"attendees", 2025, false},
		{serviceNamePersonCustomValues, 2026, false},
		{"persons", 2026, false},
	} {
		svc, ok := o.seasonInstance(tc.job, tc.year, false).(*replayKeeperRecorder)
		if !ok {
			t.Fatalf("%s %d: no recorder instance", tc.job, tc.year)
		}
		if svc.keep != tc.keep {
			t.Errorf("%s %d: keeps orphans = %v, want %v", tc.job, tc.year, svc.keep, tc.keep)
		}
	}
}
