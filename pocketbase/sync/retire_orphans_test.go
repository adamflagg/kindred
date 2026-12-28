package sync

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The tests in this file pin PERSON-RETIRE, owner ruling OD-08 = (a), 2026-12-08: the N/N-1
// nightly no longer deletes a person, household or session CampMinder stops returning.
//
//   - A person or household is RETIRED: retired_at is stamped with the night Kindred first noticed
//     it missing, the row and every link to it stay, and a later run that sees it again clears
//     the stamp. This generalizes #3303 (ruling C), which retired staff-linked persons only.
//   - A session is retired only when something still references it (an enrollment, an aid
//     request or posting, a bunk assignment or plan, a bunk request, a lodging row, a scenario...).
//     A session nothing references is a season-setup draft and is still deleted.
//
// Every guard is unchanged: a kept run, a failed sync, a rejection and a collapse leave every row
// as it is, retired_at included.

// newRetireTestApp builds persons, households and camp_sessions as production declares the fields
// these paths touch -- retired_at is a date field on all three (migrations 1500000252 and
// 1500000261) -- a staff collection with production's person relation and UNIQUE(year, person),
// and three session references of each shape: attendees.session (a relation),
// aid_requests.session_cm_id and bunk_requests.session_id (a CampMinder id plus year).
func newRetireTestApp(t *testing.T) core.App {
	t.Helper()
	app := testapp.FromTemplate(t, "newRetireTestApp", buildRetireTestAppSchema)
	t.Cleanup(app.Cleanup)
	return app
}

// buildRetireTestAppSchema is newRetireTestApp's schema, built once per test binary
// (testapp.FromTemplate).
func buildRetireTestAppSchema(t *testing.T, app core.App) {
	t.Helper()
	persons := core.NewBaseCollection("persons")
	persons.Fields.Add(&core.NumberField{Name: "cm_id", Required: true})
	persons.Fields.Add(&core.TextField{Name: "first_name"})
	persons.Fields.Add(&core.TextField{Name: "last_name"})
	persons.Fields.Add(&core.NumberField{Name: "year", Required: true})
	persons.Fields.Add(&core.BoolField{Name: "is_camper"})
	persons.Fields.Add(&core.DateField{Name: retiredAtField})
	persons.Indexes = []string{"CREATE UNIQUE INDEX `idx_retire_persons` ON `persons` (`cm_id`, `year`)"}
	if err := app.Save(persons); err != nil {
		t.Fatalf("save persons: %v", err)
	}

	staff := core.NewBaseCollection("staff")
	staff.Fields.Add(&core.RelationField{Name: "person", CollectionId: persons.Id, MaxSelect: 1})
	staff.Fields.Add(&core.NumberField{Name: "year", Required: true})
	staff.Fields.Add(&core.TextField{Name: "status"})
	staff.Indexes = []string{"CREATE UNIQUE INDEX `idx_retire_staff` ON `staff` (`year`, `person`)"}
	if err := app.Save(staff); err != nil {
		t.Fatalf("save staff: %v", err)
	}

	households := core.NewBaseCollection("households")
	households.Fields.Add(&core.NumberField{Name: "cm_id"})
	for _, f := range []string{
		"greeting", "mailing_title", "alternate_mailing_title", "billing_mailing_title",
		"household_phone", "billing_address1", "billing_address2", "billing_city",
		"billing_state", "billing_postal_code", "billing_country",
	} {
		households.Fields.Add(&core.TextField{Name: f})
	}
	households.Fields.Add(&core.NumberField{Name: "year"})
	households.Fields.Add(&core.DateField{Name: retiredAtField})
	if err := app.Save(households); err != nil {
		t.Fatalf("save households: %v", err)
	}

	sessions := core.NewBaseCollection("camp_sessions")
	sessions.Fields.Add(&core.NumberField{Name: "cm_id", Required: true})
	sessions.Fields.Add(&core.TextField{Name: "name"})
	sessions.Fields.Add(&core.NumberField{Name: "year", Required: true})
	sessions.Fields.Add(&core.DateField{Name: retiredAtField})
	for _, f := range []string{"price", "family_rate_standard", "family_rate_infant"} { // migration 1500000281
		sessions.Fields.Add(&core.NumberField{Name: f})
	}
	if err := app.Save(sessions); err != nil {
		t.Fatalf("save camp_sessions: %v", err)
	}

	attendees := core.NewBaseCollection("attendees")
	attendees.Fields.Add(&core.DateField{Name: retiredAtField}) // migration 1500000265 (NG-02)
	attendees.Fields.Add(&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
	attendees.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(attendees); err != nil {
		t.Fatalf("save attendees: %v", err)
	}

	aidRequests := core.NewBaseCollection("aid_requests")
	aidRequests.Fields.Add(&core.NumberField{Name: "session_cm_id"})
	aidRequests.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(aidRequests); err != nil {
		t.Fatalf("save aid_requests: %v", err)
	}

	bunkRequests := core.NewBaseCollection("bunk_requests")
	bunkRequests.Fields.Add(&core.NumberField{Name: "session_id"})
	bunkRequests.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(bunkRequests); err != nil {
		t.Fatalf("save bunk_requests: %v", err)
	}
}

func camperData(cmID int, first string) map[string]any {
	return map[string]any{
		"ID":            float64(cmID),
		"CamperDetails": map[string]any{},
		"Name":          map[string]any{"First": first, "Last": "Johnson"},
	}
}

func findByCMID(t *testing.T, app core.App, collection string, cmID, year int) *core.Record {
	t.Helper()
	rec, err := app.FindFirstRecordByFilter(collection, fmt.Sprintf("cm_id = %d && year = %d", cmID, year))
	if err != nil {
		t.Fatalf("%s cm_id %d (%d) is gone: %v", collection, cmID, year, err)
	}
	return rec
}

func existsByCMID(t *testing.T, app core.App, collection string, cmID, year int) bool {
	t.Helper()
	return countRows(t, app, collection, fmt.Sprintf("cm_id = %d && year = %d", cmID, year)) > 0
}

// processThreeCampers runs three campers through the real write path, so the sweep's collapse
// guard sees a believable computed set.
func processThreeCampers(t *testing.T, s *PersonsSync, year int) {
	t.Helper()
	existing := loaded(t)(s.preloadExistingPersons(fmt.Sprintf("year = %d", year), year))
	for i, name := range []string{"Emma", "Liam", "Olivia"} {
		if err := s.processPerson(camperData(9300001+i, name), true, existing,
			map[string]string{}, map[int]string{}, year); err != nil {
			t.Fatalf("processPerson: %v", err)
		}
	}
	s.SyncSuccessful = true
}

// ---------------------------------------------------------------------------------------- persons

// TestPersonsSweepRetiresEveryOrphan: every person CampMinder no longer returns is retired, not
// deleted -- a staff-linked one (as #3303 did) and one with no staff record alike. Both rows stay,
// the staff row keeps its person, and the people this run processed are untouched. A live season
// (liveYear, derived from the clock): a closed one keeps the staff-linked orphan
// (closed_season_retire_orphans_test.go).
func TestPersonsSweepRetiresEveryOrphan(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	year := liveYear

	staffLinked := saveRecord(t, app, "persons", map[string]any{"cm_id": 9300101, "first_name": "Ava", "year": year})
	staffID := saveRecord(t, app, "staff", map[string]any{"person": staffLinked, "year": year, "status": "dismissed"})
	saveRecord(t, app, "persons", map[string]any{"cm_id": 9300102, "first_name": "Mia", "year": year})

	s := NewPersonsSync(app, nil)
	processThreeCampers(t, s, year)
	if err := s.deleteOrphans(year); err != nil {
		t.Fatalf("persons sweep: %v", err)
	}
	if s.Stats.Errors != 0 {
		t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
	}
	if s.Stats.Deleted != 0 {
		t.Errorf("Stats.Deleted = %d, want 0: a person is never deleted", s.Stats.Deleted)
	}
	for _, cmID := range []int{9300101, 9300102} {
		if findByCMID(t, app, "persons", cmID, year).GetDateTime(retiredAtField).IsZero() {
			t.Errorf("person %d: retired_at empty, want the sweep's stamp", cmID)
		}
	}
	if st, err := app.FindRecordById("staff", staffID); err != nil || st.GetString("person") != staffLinked {
		t.Errorf("the staff row lost its person (err %v)", err)
	}
	for i := range 3 {
		if p := findByCMID(t, app, "persons", 9300001+i, year); !p.GetDateTime(retiredAtField).IsZero() {
			t.Errorf("person %d was processed this run but is retired", 9300001+i)
		}
	}
}

// TestPersonsSweepDoesNotRestampARetiredPerson: a person already retired keeps the date it was
// first retired; the sweep reads only live rows.
func TestPersonsSweepDoesNotRestampARetiredPerson(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2026
	first, _ := types.ParseDateTime("2026-07-01 03:00:00.000Z")
	saveRecord(t, app, "persons", map[string]any{"cm_id": 9300201, "year": year, retiredAtField: first})

	s := NewPersonsSync(app, nil)
	processThreeCampers(t, s, year)
	if err := s.deleteOrphans(year); err != nil {
		t.Fatal(err)
	}
	if got := findByCMID(t, app, "persons", 9300201, year).GetDateTime(retiredAtField); !got.Equal(first) {
		t.Errorf("retired_at = %v, want the first retirement %v", got, first)
	}
}

// TestPersonsUnretireWhenCampMinderReturnsThem: a retired person CampMinder sends again is live
// again, on any run that processes them, and keeps the staff link.
func TestPersonsUnretireWhenCampMinderReturnsThem(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2026
	pid := saveRecord(t, app, "persons", map[string]any{
		"cm_id": 9300301, "first_name": "Emma", "last_name": "Johnson", "year": year, "is_camper": true,
		retiredAtField: types.NowDateTime(),
	})
	staffID := saveRecord(t, app, "staff", map[string]any{"person": pid, "year": year})

	s := NewPersonsSync(app, nil)
	existing := loaded(t)(s.preloadExistingPersons(fmt.Sprintf("year = %d", year), year))
	if err := s.processPerson(camperData(9300301, "Emma"), true, existing,
		map[string]string{}, map[int]string{}, year); err != nil {
		t.Fatal(err)
	}
	if got := findByCMID(t, app, "persons", 9300301, year).GetDateTime(retiredAtField); !got.IsZero() {
		t.Errorf("retired_at = %v, want empty: CampMinder returned this person", got)
	}
	if st, err := app.FindRecordById("staff", staffID); err != nil || st.GetString("person") != pid {
		t.Errorf("staff row lost its person on un-retire (err %v)", err)
	}
}

// TestPersonsUnretireInAClosedSeason: the closed-season freeze keeps a closed season's as-of-season
// fields, but retired_at is not one -- it says whether CampMinder still returns the person, so a
// re-read of a closed season that returns a retired person un-retires them.
func TestPersonsUnretireInAClosedSeason(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2019
	saveRecord(t, app, "persons", map[string]any{
		"cm_id": 9300351, "first_name": "Emma", "last_name": "Johnson", "year": year, "is_camper": true,
		retiredAtField: types.NowDateTime(),
	})

	s := NewPersonsSync(app, nil)
	existing := loaded(t)(s.preloadExistingPersons(fmt.Sprintf("year = %d", year), year))
	s.freeze = startClosedSeasonFreeze(year, existing)
	if err := s.processPerson(camperData(9300351, "Emma"), true, existing,
		map[string]string{}, map[int]string{}, year); err != nil {
		t.Fatal(err)
	}
	if got := findByCMID(t, app, "persons", 9300351, year).GetDateTime(retiredAtField); !got.IsZero() {
		t.Errorf("retired_at = %v, want empty: a closed season's re-read returned this person", got)
	}
}

// ------------------------------------------------------------------------------------- households

func seedRetireHousehold(t *testing.T, app core.App, cmID, year int, retiredAt any) string {
	t.Helper()
	values := map[string]any{"cm_id": cmID, "year": year, "greeting": "stored last run"}
	if retiredAt != nil {
		values[retiredAtField] = retiredAt
	}
	return saveRecord(t, app, "households", values)
}

// TestHouseholdsSweepRetiresOrphans: a household CampMinder no longer returns is retired, not
// deleted, and a household this run processed is untouched.
func TestHouseholdsSweepRetiresOrphans(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2026
	seedRetireHousehold(t, app, 100, year, nil)
	seedRetireHousehold(t, app, 200, year, nil)

	s := NewPersonsSync(app, nil)
	if err := s.deleteHouseholdOrphans(year, map[int]bool{100: true}); err != nil {
		t.Fatalf("deleteHouseholdOrphans: %v", err)
	}
	if s.Stats.Deleted != 0 {
		t.Errorf("Stats.Deleted = %d, want 0: a household is never deleted", s.Stats.Deleted)
	}
	if s.Stats.Errors != 0 {
		t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
	}
	if findByCMID(t, app, "households", 200, year).GetDateTime(retiredAtField).IsZero() {
		t.Error("household 200 was not returned this run but is not retired")
	}
	if !findByCMID(t, app, "households", 100, year).GetDateTime(retiredAtField).IsZero() {
		t.Error("household 100 was returned this run but is retired")
	}
}

// TestHouseholdsSweepDoesNotRestampARetiredHousehold: the first date stands.
func TestHouseholdsSweepDoesNotRestampARetiredHousehold(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2026
	first, _ := types.ParseDateTime("2026-07-01 03:00:00.000Z")
	seedRetireHousehold(t, app, 300, year, first)

	s := NewPersonsSync(app, nil)
	if err := s.deleteHouseholdOrphans(year, map[int]bool{}); err != nil {
		t.Fatal(err)
	}
	if got := findByCMID(t, app, "households", 300, year).GetDateTime(retiredAtField); !got.Equal(first) {
		t.Errorf("retired_at = %v, want the first retirement %v", got, first)
	}
}

// TestHouseholdsUnretireWhenCampMinderReturnsThem: the household write path clears retired_at for
// a household CampMinder returns again, in an open season and a closed one.
func TestHouseholdsUnretireWhenCampMinderReturnsThem(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		year   int
		closed bool
	}{{"open season", 2026, false}, {"closed season", 2019, true}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newRetireTestApp(t)
			seedRetireHousehold(t, app, 400, tc.year, types.NowDateTime())

			s := NewPersonsSync(app, nil)
			if tc.closed {
				s.freeze = startClosedSeasonFreeze(tc.year, map[int]*core.Record{})
			}
			existing := map[int]*core.Record{400: findByCMID(t, app, "households", 400, tc.year)}
			stats := s.processHouseholds(map[int]map[string]any{
				400: {"ID": float64(400), "Greeting": "stored last run"},
			}, existing, tc.year)
			if stats.Errors != 0 || stats.Rejected != 0 {
				t.Fatalf("processHouseholds: %+v", stats)
			}
			if got := findByCMID(t, app, "households", 400, tc.year).GetDateTime(retiredAtField); !got.IsZero() {
				t.Errorf("retired_at = %v, want empty: CampMinder returned this household", got)
			}
		})
	}
}

// --------------------------------------------------------------------------------------- sessions

func sweepSessions(t *testing.T, app core.App, year int, processed ...int) *SessionsSync {
	t.Helper()
	s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
	for _, cmID := range processed {
		s.TrackProcessedKey(cmID, year)
	}
	s.SyncSuccessful = true
	if err := s.sweepOrphans(fmt.Sprintf("year = %d", year)); err != nil {
		t.Fatalf("sessions sweep: %v", err)
	}
	return s
}

// TestSessionsSweepDeletesAnUnreferencedSession: a session CampMinder no longer returns and
// nothing points at is a season-setup draft, and it is deleted as before.
func TestSessionsSweepDeletesAnUnreferencedSession(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2027
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "name": "Session 1", "year": year})
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1002, "name": "Session 2", "year": year})

	s := sweepSessions(t, app, year, 1001)
	if s.Stats.Deleted != 1 {
		t.Errorf("Stats.Deleted = %d, want 1", s.Stats.Deleted)
	}
	if existsByCMID(t, app, "camp_sessions", 1002, year) {
		t.Error("unreferenced orphan session 1002 survived: a draft nothing points at is deleted")
	}
	if !existsByCMID(t, app, "camp_sessions", 1001, year) {
		t.Error("session 1001 was returned this run but is gone")
	}
}

// TestSessionsSweepRetiresAReferencedSession: a session CampMinder no longer returns but something
// still references is retired, whatever the reference's shape -- a relation, or a CampMinder id of
// the same season. A CampMinder id from ANOTHER season is not a reference (CampMinder reuses
// session ids across years), so that session is deleted.
func TestSessionsSweepRetiresAReferencedSession(t *testing.T) {
	t.Parallel()
	const year = 2026
	for _, tc := range []struct {
		name       string
		reference  func(t *testing.T, app core.App, sessionID string)
		wantRetire bool
	}{
		{"an attendee (relation)", func(t *testing.T, app core.App, sessionID string) {
			saveRecord(t, app, "attendees", map[string]any{"session": sessionID, "year": year})
		}, true},
		{"an aid request (session_cm_id)", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "aid_requests", map[string]any{"session_cm_id": 1002, "year": year})
		}, true},
		{"a bunk request (session_id)", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "bunk_requests", map[string]any{"session_id": 1002, "year": year})
		}, true},
		{"an aid request of another season", func(t *testing.T, app core.App, _ string) {
			saveRecord(t, app, "aid_requests", map[string]any{"session_cm_id": 1002, "year": year - 1})
		}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newRetireTestApp(t)
			saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "year": year})
			orphan := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1002, "year": year})
			tc.reference(t, app, orphan)

			s := sweepSessions(t, app, year, 1001)
			if s.Stats.Errors != 0 {
				t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
			}
			if !tc.wantRetire {
				if existsByCMID(t, app, "camp_sessions", 1002, year) {
					t.Error("session 1002 is referenced only by another season's row, so it must be deleted")
				}
				return
			}
			if s.Stats.Deleted != 0 {
				t.Errorf("Stats.Deleted = %d, want 0: a referenced session is never deleted", s.Stats.Deleted)
			}
			got := findByCMID(t, app, "camp_sessions", 1002, year)
			if got.Id != orphan {
				t.Errorf("session 1002 was re-created (id %s, want %s)", got.Id, orphan)
			}
			if got.GetDateTime(retiredAtField).IsZero() {
				t.Error("referenced session 1002: retired_at empty, want the sweep's stamp")
			}
			if !findByCMID(t, app, "camp_sessions", 1001, year).GetDateTime(retiredAtField).IsZero() {
				t.Error("session 1001 was returned this run but is retired")
			}
		})
	}
}

// addMachineWrittenSessionReferences adds the two collections the sync writes about a session
// without anyone having done anything with it, as production declares the fields the check reads:
// enrollment_snapshots (the nightly per-session count row, relation AND CampMinder id) and
// debug_parse_results (a request-pipeline debug trace, relation).
func addMachineWrittenSessionReferences(t *testing.T, app core.App) {
	t.Helper()
	sessions, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	snapshots := core.NewBaseCollection("enrollment_snapshots")
	snapshots.Fields.Add(&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
	snapshots.Fields.Add(&core.NumberField{Name: "session_cm_id"})
	snapshots.Fields.Add(&core.NumberField{Name: "year"})
	for _, f := range []string{"enrolled_count", "waitlisted_count", "cancelled_count"} {
		snapshots.Fields.Add(&core.NumberField{Name: f})
	}
	if err := app.Save(snapshots); err != nil {
		t.Fatalf("save enrollment_snapshots: %v", err)
	}
	debug := core.NewBaseCollection("debug_parse_results")
	debug.Fields.Add(&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
	if err := app.Save(debug); err != nil {
		t.Fatalf("save debug_parse_results: %v", err)
	}
}

// TestSessionsSweepIgnoresMachineWrittenReferences: a row the sync itself writes about every
// session is not a reference. The nightly enrollment snapshot writes a zero-count row for every
// session of the season, enrolled or not, so counting it would retire every draft that lived
// through one nightly run -- the very case the delete path is kept for. A snapshot that counted
// someone is enrollment history, and does keep the session. A debug trace is diagnostics, as the
// CampMinder-id list already treats debug_pipeline_*.
func TestSessionsSweepIgnoresMachineWrittenReferences(t *testing.T) {
	t.Parallel()
	const year = 2027
	for _, tc := range []struct {
		name       string
		reference  func(t *testing.T, app core.App, sessionID string)
		wantRetire bool
	}{
		{"a zero-count enrollment snapshot", func(t *testing.T, app core.App, sessionID string) {
			saveRecord(t, app, "enrollment_snapshots", map[string]any{
				"session": sessionID, "session_cm_id": 1002, "year": year,
			})
		}, false},
		{"an enrollment snapshot that counted a waitlisted camper", func(t *testing.T, app core.App, sessionID string) {
			saveRecord(t, app, "enrollment_snapshots", map[string]any{
				"session": sessionID, "session_cm_id": 1002, "year": year, "waitlisted_count": 1,
			})
		}, true},
		{"a debug parse result", func(t *testing.T, app core.App, sessionID string) {
			saveRecord(t, app, "debug_parse_results", map[string]any{"session": sessionID})
		}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newRetireTestApp(t)
			addMachineWrittenSessionReferences(t, app)
			saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "year": year})
			orphan := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1002, "year": year})
			tc.reference(t, app, orphan)

			s := sweepSessions(t, app, year, 1001)
			if s.Stats.Errors != 0 {
				t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
			}
			if tc.wantRetire {
				if got := findByCMID(t, app, "camp_sessions", 1002, year); got.GetDateTime(retiredAtField).IsZero() {
					t.Error("session 1002: retired_at empty, want the sweep's stamp")
				}
				return
			}
			if existsByCMID(t, app, "camp_sessions", 1002, year) {
				t.Errorf("session 1002 is referenced only by %s, which the sync writes on its own: "+
					"it is a draft and must be deleted", tc.name)
			}
		})
	}
}

// TestSessionsSweepDoesNotRestampARetiredSession: the first date stands, and a retired session
// that has since lost its references is left retired rather than deleted (the sweep reads only
// live rows).
func TestSessionsSweepDoesNotRestampARetiredSession(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2026
	first, _ := types.ParseDateTime("2026-07-01 03:00:00.000Z")
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1003, "year": year, retiredAtField: first})

	sweepSessions(t, app, year)
	if got := findByCMID(t, app, "camp_sessions", 1003, year).GetDateTime(retiredAtField); !got.Equal(first) {
		t.Errorf("retired_at = %v, want the first retirement %v", got, first)
	}
}

// TestSessionsUnretireWhenCampMinderReturnsThem: the sessions write path carries retired_at = ""
// and compares it, so a retired session CampMinder returns again is live again.
func TestSessionsUnretireWhenCampMinderReturnsThem(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2026
	saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": 1004, "name": "Session 4", "year": year, retiredAtField: types.NowDateTime(),
	})

	s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
	pbData, err := s.transformSessionToPBWithParent(map[string]any{
		"ID": float64(1004), "Name": "Session 4", "SeasonID": float64(year),
	}, map[string]int{}, map[int]string{}, map[int]int{})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(sessionCompareFields, retiredAtField) {
		t.Fatalf("sessionCompareFields lacks %s, so a retired session would never be rewritten", retiredAtField)
	}
	existing, err := s.PreloadRecords("camp_sessions", fmt.Sprintf("year = %d", year), func(r *core.Record) (any, bool) {
		return r.GetInt("cm_id"), true
	})
	if err != nil {
		t.Fatal(err)
	}
	// Only the fields this fixture carries: the rest of the transform's output has no column here.
	data := map[string]any{"cm_id": pbData["cm_id"], "name": pbData["name"], "year": pbData["year"]}
	if v, ok := pbData[retiredAtField]; ok {
		data[retiredAtField] = v
	}
	if err := s.ProcessSimpleRecord("camp_sessions", 1004, data, existing, sessionCompareFields); err != nil {
		t.Fatal(err)
	}
	if got := findByCMID(t, app, "camp_sessions", 1004, year).GetDateTime(retiredAtField); !got.IsZero() {
		t.Errorf("retired_at = %v, want empty: CampMinder returned this session", got)
	}
}

// ------------------------------------------------------------------------------------- kept runs

// TestKeptRunsNeitherDeleteNorRetire: the runs that keep their orphans -- the hourly run, a
// historical replay and the Saturday all-seasons pass -- leave persons, households and sessions
// exactly as they are, retired_at included. Retiring is the nightly sweep's job, as deleting is.
func TestKeptRunsNeitherDeleteNorRetire(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2021
	saveRecord(t, app, "persons", map[string]any{"cm_id": 9300401, "year": year})
	seedRetireHousehold(t, app, 500, year, nil)
	saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1005, "year": year})
	referenced := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1006, "year": year})
	saveRecord(t, app, "attendees", map[string]any{"session": referenced, "year": year})

	p := NewPersonsSync(app, nil)
	p.setKeepOrphans(true)
	p.SyncSuccessful = true
	p.TrackProcessedKey(9300499, year)
	if err := p.deleteOrphans(year); err != nil {
		t.Fatal(err)
	}
	if err := p.deleteHouseholdOrphans(year, map[int]bool{}); err != nil {
		t.Fatal(err)
	}
	s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
	s.keepOrphansForReplay()
	s.SyncSuccessful = true
	if err := s.sweepOrphans(fmt.Sprintf("year = %d", year)); err != nil {
		t.Fatal(err)
	}
	if !findByCMID(t, app, "persons", 9300401, year).GetDateTime(retiredAtField).IsZero() {
		t.Error("a kept run retired a person")
	}
	if !findByCMID(t, app, "households", 500, year).GetDateTime(retiredAtField).IsZero() {
		t.Error("a kept run retired a household")
	}
	if !existsByCMID(t, app, "camp_sessions", 1005, year) {
		t.Error("a kept run deleted a session")
	}
	if !findByCMID(t, app, "camp_sessions", 1006, year).GetDateTime(retiredAtField).IsZero() {
		t.Error("a kept run retired a session")
	}
}

// -------------------------------------------------------------------------- session reference list

// sessionIDFieldName matches every field name that holds a session's CampMinder id: session_cm_id,
// session_id, attributed_session_cm_id, confirmed_session_cm_id, and a json list such as
// candidate_session_cm_ids.
var sessionIDFieldName = regexp.MustCompile(`session(_cm)?_ids?$`)

// TestSessionReferenceListCoversTheBootedSchema: every number or json field in the real migrated
// schema that holds a session's CampMinder id is either a reference the sessions sweep checks
// (sessionCMIDReferences) or deliberately ignored (sessionCMIDReferencesIgnored), and every listed
// pair exists with a year beside it. A new table that keys a session by CampMinder id must pick a
// side, or a session it references would be deleted as a draft. Relations to camp_sessions need
// no list -- the sweep finds them in the schema at run time -- except the few it skips
// (sessionRelationReferencesIgnored), each of which must still exist.
//
// Needs KINDRED_PROD_SCHEMA_JSON (CI's Migrations & Schema Agreement job); skips elsewhere.
func TestSessionReferenceListCoversTheBootedSchema(t *testing.T) {
	t.Parallel()
	path := os.Getenv("KINDRED_PROD_SCHEMA_JSON")
	if path == "" {
		t.Skip("KINDRED_PROD_SCHEMA_JSON not set -- runs in CI's Migrations & Schema Agreement job only")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var dump struct {
		Items []struct {
			Name   string `json:"name"`
			Fields []struct {
				Name string `json:"name"`
				Type string `json:"type"`
			} `json:"fields"`
		} `json:"items"`
	}
	if err := json.Unmarshal(raw, &dump); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	if len(dump.Items) == 0 {
		t.Fatalf("%s lists no collections", path)
	}

	listed := map[string]bool{}
	for _, r := range sessionCMIDReferences {
		listed[r.collection+"."+r.field] = true
	}
	for _, r := range sessionCMIDReferencesIgnored {
		listed[r.collection+"."+r.field] = true
	}

	fieldTypes := map[string]string{}
	for _, c := range dump.Items {
		for _, f := range c.Fields {
			key := c.Name + "." + f.Name
			fieldTypes[key] = f.Type
			if (f.Type == "number" || f.Type == "json") && sessionIDFieldName.MatchString(f.Name) && !listed[key] {
				t.Errorf("%s holds a session's CampMinder id but is in neither sessionCMIDReferences "+
					"nor sessionCMIDReferencesIgnored (session_references.go)", key)
			}
		}
	}
	for _, r := range sessionCMIDReferences {
		if fieldTypes[r.collection+"."+r.field] != "number" {
			t.Errorf("sessionCMIDReferences lists %s.%s, which the booted schema has no number field for",
				r.collection, r.field)
		}
		if fieldTypes[r.collection+".year"] == "" {
			t.Errorf("sessionCMIDReferences lists %s, which has no year field to scope the id by", r.collection)
		}
	}
	for key := range sessionCMIDReferenceRows {
		if !slices.ContainsFunc(sessionCMIDReferences, func(r sessionCMIDReference) bool {
			return r.collection+"."+r.field == key
		}) {
			t.Errorf("sessionCMIDReferenceRows narrows %s, which sessionCMIDReferences does not list", key)
		}
	}
	for key := range sessionRelationReferencesIgnored {
		if fieldTypes[key] != "relation" {
			t.Errorf("sessionRelationReferencesIgnored lists %s, which the booted schema has no relation field for", key)
		}
	}
}
