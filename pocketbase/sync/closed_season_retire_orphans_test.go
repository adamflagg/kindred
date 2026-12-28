package sync

import (
	"fmt"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The tests in this file pin the closed-season retire (owner rulings 12-08 walk #64 = A, narrowed
// 12-10 "173 A"): the weekly all-seasons re-sync no longer KEEPS a closed season's persons,
// households and camp_sessions that CampMinder stopped returning.
//
//   - An orphan nothing references is RETIRED (retired_at stamped, row and links kept), never
//     deleted, and each one is logged with its entity, year and CampMinder id and counted.
//   - An orphan something still references (staff, an enrollment, a bunk assignment, the ledger,
//     a Camperships table, a persons row's household pointer...) is KEPT live, and the log says
//     which table keeps it.
//   - A dry run writes nothing, and logs and counts the rows it would retire.
//   - The live seasons N and N-1 sweep exactly as before.
//
// The freeze half: CampMinder answers a closed season with TODAY's household. A stored household
// of the season that CampMinder names only as that, for persons whose re-point the freeze refused,
// is neither refreshed nor un-retired: it is left to the sweep above, which retires it when
// nothing points at it.

// closedYear is closed for every primary since the Oct 2021 rollover. liveYear is N-1 on the real
// clock, derived rather than fixed: since the persons, households and sessions sweeps take the
// closed-season rule by the calendar, a fixed live year would turn closed at the next Oct 15
// rollover and its tests would fail with no code change. Neither needs the clock pinned.
const closedYear = 2019

var liveYear = func() int {
	primary, err := PrimarySeason(nowFn())
	if err != nil {
		panic("liveYear: " + err.Error())
	}
	return primary - 1
}()

// newClosedRetireTestApp is newRetireTestApp plus the references the closed-season guard reads:
// persons' household pointers (three relations and the legacy household_id), attendees.person and
// person_id, bunk_assignments.person, aid_household_links.household_cm_id, and
// financial_transactions' person_cm_id, household_cm_id and session_cm_id.
func newClosedRetireTestApp(t *testing.T) core.App {
	t.Helper()
	app := testapp.FromTemplate(t, "newClosedRetireTestApp", buildClosedRetireTestAppSchema)
	t.Cleanup(app.Cleanup)
	return app
}

func buildClosedRetireTestAppSchema(t *testing.T, app core.App) {
	t.Helper()
	buildRetireTestAppSchema(t, app)

	households, err := app.FindCollectionByNameOrId("households")
	if err != nil {
		t.Fatal(err)
	}
	persons, err := app.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"household", "primary_childhood_household", "alternate_childhood_household"} {
		persons.Fields.Add(&core.RelationField{Name: f, CollectionId: households.Id, MaxSelect: 1})
	}
	persons.Fields.Add(&core.NumberField{Name: "household_id"})
	if err = app.Save(persons); err != nil {
		t.Fatalf("save persons: %v", err)
	}

	attendees, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatal(err)
	}
	attendees.Fields.Add(&core.RelationField{Name: "person", CollectionId: persons.Id, MaxSelect: 1})
	attendees.Fields.Add(&core.NumberField{Name: "person_id"})
	if err := app.Save(attendees); err != nil {
		t.Fatalf("save attendees: %v", err)
	}

	bunkAssignments := core.NewBaseCollection("bunk_assignments")
	bunkAssignments.Fields.Add(&core.RelationField{Name: "person", CollectionId: persons.Id, MaxSelect: 1})
	bunkAssignments.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(bunkAssignments); err != nil {
		t.Fatalf("save bunk_assignments: %v", err)
	}

	links := core.NewBaseCollection("aid_household_links")
	links.Fields.Add(&core.NumberField{Name: "household_cm_id"})
	links.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(links); err != nil {
		t.Fatalf("save aid_household_links: %v", err)
	}

	// Person CampMinder ids under names the <kind>_id pattern does not reach (personCMIDFields).
	bunkRequests, findErr := app.FindCollectionByNameOrId("bunk_requests")
	if findErr != nil {
		t.Fatal(findErr)
	}
	bunkRequests.Fields.Add(&core.NumberField{Name: "requester_id"})
	bunkRequests.Fields.Add(&core.NumberField{Name: "requestee_id"})
	if err := app.Save(bunkRequests); err != nil {
		t.Fatalf("save bunk_requests: %v", err)
	}
	aidApplications := core.NewBaseCollection("aid_applications")
	aidApplications.Fields.Add(&core.JSONField{Name: "member_person_cm_ids"})
	aidApplications.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(aidApplications); err != nil {
		t.Fatalf("save aid_applications: %v", err)
	}

	ledger := core.NewBaseCollection("financial_transactions")
	ledger.Fields.Add(&core.NumberField{Name: "person_cm_id"})
	ledger.Fields.Add(&core.NumberField{Name: "household_cm_id"})
	ledger.Fields.Add(&core.NumberField{Name: "session_cm_id"})
	ledger.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(ledger); err != nil {
		t.Fatalf("save financial_transactions: %v", err)
	}
}

// logLine returns the first captured line holding every one of parts, "" when none does.
func logLine(logs *strings.Builder, parts ...string) string {
	for line := range strings.SplitSeq(logs.String(), "\n") {
		all := true
		for _, p := range parts {
			if !strings.Contains(line, p) {
				all = false
				break
			}
		}
		if all {
			return line
		}
	}
	return ""
}

// closedSweep runs one entity's sweep for year: persons (three campers processed, so the collapse
// guard sees a believable set), households (household 7100 processed) or sessions (session 1100
// processed). It returns the stats the sweep counted into.
func closedSweep(t *testing.T, app core.App, entity string, year int, dryRun bool) Stats {
	t.Helper()
	switch entity {
	case "person":
		s := NewPersonsSync(app, nil)
		processThreeCampers(t, s, year)
		s.Stats = Stats{}
		s.DryRun = dryRun
		if err := s.deleteOrphans(year); err != nil {
			t.Fatalf("persons sweep: %v", err)
		}
		return s.Stats
	case "household":
		s := NewPersonsSync(app, nil)
		s.DryRun = dryRun
		if err := s.deleteHouseholdOrphans(year, map[int]bool{7100: true}); err != nil {
			t.Fatalf("households sweep: %v", err)
		}
		stats := s.householdsRetiredStats
		stats.Errors += s.Stats.Errors
		return stats
	case "session":
		s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
		s.DryRun = dryRun
		s.TrackProcessedKey(1100, year)
		s.SyncSuccessful = true
		if err := s.sweepSeasonOrphans(year, fmt.Sprintf("year = %d", year)); err != nil {
			t.Fatalf("sessions sweep: %v", err)
		}
		return s.Stats
	}
	t.Fatalf("unknown entity %q", entity)
	return Stats{}
}

// collectionOf maps an entity to its table.
var collectionOf = map[string]string{"person": "persons", "household": "households", "session": "camp_sessions"}

// seedProcessedRows seeds the row each entity's sweep processes, so the orphan is not alone.
func seedProcessedRows(t *testing.T, app core.App, year int) {
	t.Helper()
	saveRecord(t, app, "households", map[string]any{"cm_id": 7100, "year": year})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1100, "name": "Session 1", "year": year})
}

// TestClosedSeasonSweepRetiresAnUnreferencedOrphanAndLogsIt: in a closed season, a person,
// household or session CampMinder no longer returns and nothing references is retired -- never
// deleted, a session included -- logged with entity, year and CampMinder id, and counted.
// Serial: captureSweepLogs swaps slog's default.
func TestClosedSeasonSweepRetiresAnUnreferencedOrphanAndLogsIt(t *testing.T) {
	logs := captureSweepLogs(t)
	for _, entity := range []string{"person", "household", "session"} {
		app := newClosedRetireTestApp(t)
		seedProcessedRows(t, app, closedYear)
		const orphan = 9310001
		saveRecord(t, app, collectionOf[entity], map[string]any{"cm_id": orphan, "year": closedYear})

		stats := closedSweep(t, app, entity, closedYear, false)

		if !existsByCMID(t, app, collectionOf[entity], orphan, closedYear) {
			t.Fatalf("%s %d was deleted: a closed season's orphan is retired, never deleted", entity, orphan)
		}
		if findByCMID(t, app, collectionOf[entity], orphan, closedYear).GetDateTime(retiredAtField).IsZero() {
			t.Errorf("%s %d: retired_at empty, want the sweep's stamp", entity, orphan)
		}
		if stats.Deleted != 0 || stats.Errors != 0 {
			t.Errorf("%s: Deleted %d, Errors %d; want 0 and 0", entity, stats.Deleted, stats.Errors)
		}
		if stats.Updated != 1 {
			t.Errorf("%s: retired counted %d times in the run's stats, want 1", entity, stats.Updated)
		}
		if logLine(logs, "Retiring orphaned record", "entity="+entity,
			fmt.Sprintf("cm_id=%d", orphan), fmt.Sprintf("year=%d", closedYear)) == "" {
			t.Errorf("%s: no retire line naming entity, cm_id and year in:\n%s", entity, logs.String())
		}
	}
}

// TestClosedSeasonSweepKeepsAReferencedOrphanAndSaysWhy: an orphan something still references is
// kept live, and the log names the reference and the id. A CampMinder-id reference counts only
// from the orphan's own season (CampMinder reuses ids across years), so one from another season
// keeps nothing. Serial: captureSweepLogs swaps slog's default.
func TestClosedSeasonSweepKeepsAReferencedOrphanAndSaysWhy(t *testing.T) {
	logs := captureSweepLogs(t)
	const orphan = 9320001
	for _, tc := range []struct {
		entity    string
		reference func(t *testing.T, app core.App, orphanID string)
		by        string // "" when the reference must NOT keep the orphan
	}{
		{"person", func(t *testing.T, app core.App, id string) {
			saveRecord(t, app, "staff", map[string]any{"person": id, "year": closedYear})
		}, "staff.person"},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "attendees", map[string]any{"person_id": orphan, "year": closedYear})
		}, "attendees.person_id"},
		{"person", func(t *testing.T, app core.App, id string) {
			saveRecord(t, app, "bunk_assignments", map[string]any{"person": id, "year": closedYear})
		}, "bunk_assignments.person"},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "financial_transactions", map[string]any{"person_cm_id": orphan, "year": closedYear})
		}, "financial_transactions.person_cm_id"},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "financial_transactions", map[string]any{"person_cm_id": orphan, "year": closedYear + 1})
		}, ""},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "bunk_requests", map[string]any{"requester_id": orphan, "year": closedYear})
		}, "bunk_requests.requester_id"},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "bunk_requests", map[string]any{"requestee_id": orphan, "year": closedYear})
		}, "bunk_requests.requestee_id"},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "aid_applications", map[string]any{
				"member_person_cm_ids": []int{9300001, orphan}, "year": closedYear,
			})
		}, "aid_applications.member_person_cm_ids"},
		{"person", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "aid_applications", map[string]any{
				"member_person_cm_ids": []int{orphan}, "year": closedYear + 1,
			})
		}, ""},
		{"household", func(t *testing.T, app core.App, id string) {
			saveRecord(t, app, "persons", map[string]any{"cm_id": 9300001, "household": id, "year": closedYear})
		}, "persons.household"},
		{"household", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "persons", map[string]any{"cm_id": 9300001, "household_id": orphan, "year": closedYear})
		}, "persons.household_id"},
		{"household", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "aid_household_links", map[string]any{"household_cm_id": orphan, "year": closedYear})
		}, "aid_household_links.household_cm_id"},
		{"household", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "financial_transactions", map[string]any{"household_cm_id": orphan, "year": closedYear})
		}, "financial_transactions.household_cm_id"},
		{"household", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "aid_household_links", map[string]any{"household_cm_id": orphan, "year": closedYear + 1})
		}, ""},
		{"session", func(t *testing.T, app core.App, id string) {
			saveRecord(t, app, "attendees", map[string]any{"session": id, "year": closedYear})
		}, "attendees.session"},
	} {
		name := tc.entity + " referenced by " + tc.by
		if tc.by == "" {
			name = tc.entity + " referenced only from another season"
		}
		app := newClosedRetireTestApp(t)
		seedProcessedRows(t, app, closedYear)
		orphanID := saveRecord(t, app, collectionOf[tc.entity], map[string]any{"cm_id": orphan, "year": closedYear})
		tc.reference(t, app, orphanID)

		stats := closedSweep(t, app, tc.entity, closedYear, false)

		if !existsByCMID(t, app, collectionOf[tc.entity], orphan, closedYear) {
			t.Fatalf("%s: the orphan was deleted", name)
		}
		retired := !findByCMID(t, app, collectionOf[tc.entity], orphan, closedYear).GetDateTime(retiredAtField).IsZero()
		if tc.by == "" {
			if !retired {
				t.Errorf("%s: kept live, want retired: another season's id is not a reference", name)
			}
			continue
		}
		if retired {
			t.Errorf("%s: retired, want kept live", name)
		}
		if stats.Updated != 0 {
			t.Errorf("%s: Updated = %d, want 0: a kept row is not written", name, stats.Updated)
		}
		if logLine(logs, "kept: referenced by "+tc.by, "entity="+tc.entity,
			fmt.Sprintf("cm_id=%d", orphan), fmt.Sprintf("year=%d", closedYear)) == "" {
			t.Errorf("%s: no \"kept: referenced by %s\" line with entity, cm_id and year in:\n%s",
				name, tc.by, logs.String())
		}
	}
}

// TestClosedSeasonDryRunRetiresNothingButLogsAndCountsIt: a dry run of a closed season stamps
// nothing, and still logs each row it would retire, with its id, and counts it.
// Serial: captureSweepLogs swaps slog's default.
func TestClosedSeasonDryRunRetiresNothingButLogsAndCountsIt(t *testing.T) {
	logs := captureSweepLogs(t)
	for _, entity := range []string{"person", "household", "session"} {
		app := newClosedRetireTestApp(t)
		seedProcessedRows(t, app, closedYear)
		const orphan = 9330001
		saveRecord(t, app, collectionOf[entity], map[string]any{"cm_id": orphan, "year": closedYear})

		stats := closedSweep(t, app, entity, closedYear, true)

		if !findByCMID(t, app, collectionOf[entity], orphan, closedYear).GetDateTime(retiredAtField).IsZero() {
			t.Errorf("%s: a dry run stamped retired_at", entity)
		}
		if stats.Updated != 1 {
			t.Errorf("%s: dry run counted %d would-retire rows, want 1", entity, stats.Updated)
		}
		if logLine(logs, "Retiring orphaned record", "entity="+entity,
			fmt.Sprintf("cm_id=%d", orphan), fmt.Sprintf("year=%d", closedYear)) == "" {
			t.Errorf("%s: dry run logged no would-retire line with the id in:\n%s", entity, logs.String())
		}
	}
}

// TestLiveSeasonSweepsIgnoreTheReferenceGuard: N and N-1 sweep as before. A person or household
// CampMinder stopped returning is retired however referenced, and a session nothing references is
// still deleted.
func TestLiveSeasonSweepsIgnoreTheReferenceGuard(t *testing.T) {
	t.Parallel()
	app := newClosedRetireTestApp(t)
	seedProcessedRows(t, app, liveYear)
	person := saveRecord(t, app, "persons", map[string]any{"cm_id": 9340001, "year": liveYear})
	saveRecord(t, app, "staff", map[string]any{"person": person, "year": liveYear})
	household := saveRecord(t, app, "households", map[string]any{"cm_id": 9340002, "year": liveYear})
	saveRecord(t, app, "persons", map[string]any{"cm_id": 9300002, "household": household, "year": liveYear})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 9340003, "year": liveYear})

	closedSweep(t, app, "person", liveYear, false)
	closedSweep(t, app, "household", liveYear, false)
	stats := closedSweep(t, app, "session", liveYear, false)

	if findByCMID(t, app, "persons", 9340001, liveYear).GetDateTime(retiredAtField).IsZero() {
		t.Error("live season: a staff-linked orphan person was kept, want retired as before")
	}
	if findByCMID(t, app, "households", 9340002, liveYear).GetDateTime(retiredAtField).IsZero() {
		t.Error("live season: a household a person points at was kept, want retired as before")
	}
	if existsByCMID(t, app, "camp_sessions", 9340003, liveYear) || stats.Deleted != 1 {
		t.Errorf("live season: an unreferenced orphan session survived (Deleted %d), want it deleted", stats.Deleted)
	}
}

// todayHouseholdFixture is a closed season holding person 5001, whose stored household is 7001,
// and households 7001 and 7002. CampMinder now names 7002 as 5001's household: today's, which the
// freeze refuses to re-point 5001 to. retired7002 seeds 7002 retired instead of live.
func todayHouseholdFixture(t *testing.T, retired7002 bool) (core.App, *PersonsSync, map[int]*core.Record) {
	t.Helper()
	app := newClosedRetireTestApp(t)
	a := saveRecord(t, app, "households", map[string]any{"cm_id": 7001, "year": closedYear})
	b := map[string]any{"cm_id": 7002, "year": closedYear}
	if retired7002 {
		b[retiredAtField] = types.NowDateTime()
	}
	saveRecord(t, app, "households", b)
	saveRecord(t, app, "persons", map[string]any{
		"cm_id": 5001, "year": closedYear, "household": a, "household_id": 7001,
	})
	s := NewPersonsSync(app, nil)
	filter := fmt.Sprintf("year = %d", closedYear)
	existing := loaded(t)(s.preloadExistingPersons(filter, closedYear))
	s.freeze = startClosedSeasonFreeze(closedYear, existing)
	households := loaded(t)(s.preloadExistingHouseholds(filter, closedYear))
	return app, s, households
}

// runClosedHouseholds runs the households half of a persons run for the payload: the freeze's
// household decisions, the upsert, then the sweep.
func runClosedHouseholds(t *testing.T, s *PersonsSync, existing map[int]*core.Record,
	carriers map[int]personHouseholdIDs, payload map[int]map[string]any,
) {
	t.Helper()
	processed := map[int]bool{}
	for id := range payload {
		processed[id] = true
	}
	s.freeze.allowHouseholdsOfNewPersons(carriers)
	s.freeze.leaveTodayOnlyHouseholdsToTheSweep(payload, processed, existing)
	if stats := s.processHouseholds(payload, existing, closedYear); stats.Errors != 0 || stats.Rejected != 0 {
		t.Fatalf("processHouseholds: %+v", stats)
	}
	if err := s.deleteHouseholdOrphans(closedYear, processed); err != nil {
		t.Fatalf("deleteHouseholdOrphans: %v", err)
	}
}

// TestClosedSeasonRefusedRepointLeavesNoHouseholdRow: when the freeze refuses to re-point a person
// to the household CampMinder names today, that household gets no live row in the season. One the
// season lacks is not created (as before); one the season already holds and nothing else points at
// is not refreshed, and the sweep retires it. The household the person still points at stays live.
func TestClosedSeasonRefusedRepointLeavesNoHouseholdRow(t *testing.T) {
	t.Parallel()
	app, s, existing := todayHouseholdFixture(t, false)
	runClosedHouseholds(t, s, existing,
		map[int]personHouseholdIDs{5001: {PrincipalID: 7002, PrimaryChildhoodID: 7003}},
		map[int]map[string]any{
			7002: {"ID": float64(7002), "Greeting": "today's household"},
			7003: {"ID": float64(7003), "Greeting": "today's childhood household"},
		})

	if existsByCMID(t, app, "households", 7003, closedYear) {
		t.Error("household 7003, today's household of a person the season has, was created")
	}
	got := findByCMID(t, app, "households", 7002, closedYear)
	if got.GetDateTime(retiredAtField).IsZero() {
		t.Error("household 7002, named only as today's household of a refused re-point, is still live")
	}
	if got.GetString("greeting") != "" {
		t.Errorf("household 7002 was refreshed from today's answer (greeting %q)", got.GetString("greeting"))
	}
	if !findByCMID(t, app, "households", 7001, closedYear).GetDateTime(retiredAtField).IsZero() {
		t.Error("household 7001, which person 5001 still points at, was retired")
	}
	if s.freeze.todayHouseholdsLeftToSweep != 1 {
		t.Errorf("todayHouseholdsLeftToSweep = %d, want 1", s.freeze.todayHouseholdsLeftToSweep)
	}
}

// TestClosedSeasonUnretiresOnlyAHouseholdTheSeasonStillLinks: a retired household CampMinder
// returns again is un-retired when the season still links it -- a stored person points at it, or a
// person new to the season names it -- and stays retired when CampMinder names it only as today's
// household of a refused re-point.
func TestClosedSeasonUnretiresOnlyAHouseholdTheSeasonStillLinks(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name        string
		carriers    map[int]personHouseholdIDs
		wantRetired bool
	}{
		{"today's household of a refused re-point", map[int]personHouseholdIDs{5001: {PrincipalID: 7002}}, true},
		{"a stored person's household", map[int]personHouseholdIDs{5002: {PrincipalID: 7002}}, false},
		{"a new person's household", map[int]personHouseholdIDs{5009: {PrincipalID: 7002}}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app, s, existing := todayHouseholdFixture(t, true)
			if _, ok := tc.carriers[5002]; ok {
				id := findByCMID(t, app, "households", 7002, closedYear).Id
				rec, err := app.FindFirstRecordByFilter("persons", "cm_id = 5001")
				if err != nil {
					t.Fatal(err)
				}
				second := saveRecord(t, app, "persons", map[string]any{
					"cm_id": 5002, "year": closedYear, "household": id,
				})
				p, err := app.FindRecordById("persons", second)
				if err != nil {
					t.Fatal(err)
				}
				s.freeze = startClosedSeasonFreeze(closedYear, map[int]*core.Record{5001: rec, 5002: p})
			}
			runClosedHouseholds(t, s, existing, tc.carriers, map[int]map[string]any{
				7002: {"ID": float64(7002)},
			})
			retired := !findByCMID(t, app, "households", 7002, closedYear).GetDateTime(retiredAtField).IsZero()
			if retired != tc.wantRetired {
				t.Errorf("household 7002 retired = %v, want %v", retired, tc.wantRetired)
			}
		})
	}
}
