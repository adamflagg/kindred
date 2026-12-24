package sync

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// NG-02 = D (owner, 2026-12-08): a closed season's stale enrollment is RETIRED, not deleted, and
// "every enrollment count skips retired rows". So a retired attendee row must read exactly as a
// deleted one did: each reader below sees one live and one retired enrollment in the same
// session, both enrolled, and must report only the live one.
const (
	retiredReadersYear      = 2024
	retiredReadersSessionCM = 3000001
	retiredReadersLiveCM    = 1000001
	retiredReadersGoneCM    = 1000002
	retiredReadersLiveHHCM  = 2000001
	retiredReadersGoneHHCM  = 2000002
	retiredReadersStamp     = "2026-11-28 05:00:00.000Z"
)

type retiredReaders struct {
	app                             core.App
	session                         string // camp_sessions record id
	livePerson, gonePerson          string // persons record ids
	liveHousehold, goneHousehold    string // households record ids
	liveAttendee, retiredAttendeeID string
}

// ensureFields adds each field the collection does not already carry.
func ensureFields(t *testing.T, app core.App, collection string, fields ...core.Field) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	for _, f := range fields {
		if col.Fields.GetByName(f.GetName()) == nil {
			col.Fields.Add(f)
		}
	}
	saveCollection(t, app, col)
}

// seedRetiredReaders seeds, into an app built on newSyncTestApp, one session of sessionType with
// two enrolled campers in two households: Emma Johnson's enrollment is live, Liam Garcia's is
// retired.
func seedRetiredReaders(t *testing.T, app core.App, sessionType string) *retiredReaders {
	t.Helper()
	ensureFields(t, app, "attendees",
		&core.TextField{Name: "status"}, &core.DateField{Name: retiredAtField})
	f := &retiredReaders{app: app}
	f.liveHousehold = saveRecord(t, app, "households",
		map[string]any{"cm_id": retiredReadersLiveHHCM, "year": retiredReadersYear})
	f.goneHousehold = saveRecord(t, app, "households",
		map[string]any{"cm_id": retiredReadersGoneHHCM, "year": retiredReadersYear})
	f.session = saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": retiredReadersSessionCM, "name": "Session Alpha", "session_type": sessionType,
		"start_date": testSessionStart, "end_date": testSessionEnd, "year": retiredReadersYear,
	})
	f.livePerson = saveRecord(t, app, "persons", map[string]any{
		"cm_id": retiredReadersLiveCM, "household": f.liveHousehold, "household_id": retiredReadersLiveHHCM,
		"first_name": "Emma", "last_name": "Johnson", "year": retiredReadersYear,
	})
	f.gonePerson = saveRecord(t, app, "persons", map[string]any{
		"cm_id": retiredReadersGoneCM, "household": f.goneHousehold, "household_id": retiredReadersGoneHHCM,
		"first_name": "Liam", "last_name": "Garcia", "year": retiredReadersYear,
	})
	f.liveAttendee = saveRecord(t, app, "attendees", map[string]any{
		"person": f.livePerson, "person_id": retiredReadersLiveCM, "session": f.session,
		"status": "enrolled", "status_id": statusIDActiveEnrolled, "year": retiredReadersYear,
	})
	f.retiredAttendeeID = saveRecord(t, app, "attendees", map[string]any{
		"person": f.gonePerson, "person_id": retiredReadersGoneCM, "session": f.session,
		"status": "enrolled", "status_id": statusIDActiveEnrolled, "year": retiredReadersYear,
		retiredAtField: retiredReadersStamp,
	})
	return f
}

func newRetiredReaders(t *testing.T, sessionType string) *retiredReaders {
	t.Helper()
	return seedRetiredReaders(t, newSyncTestApp(t), sessionType)
}

func retiredSortedKeys[K interface{ ~int | ~string }, V any](m map[K]V) []K {
	out := make([]K, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

func TestRetiredEnrollmentSkipped_EnrollmentSnapshots(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	ensureFields(t, f.app, "persons", &core.TextField{Name: "gender"})
	ensureFields(t, f.app, "camp_sessions", &core.DateField{Name: retiredAtField})
	sessions, err := f.app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	snaps := core.NewBaseCollection("enrollment_snapshots")
	snaps.Fields.Add(&core.TextField{Name: "snapshot_datetime"})
	snaps.Fields.Add(&core.NumberField{Name: "year"})
	snaps.Fields.Add(&core.NumberField{Name: "session_cm_id"})
	snaps.Fields.Add(&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
	for _, name := range []string{
		"enrolled_count", "waitlisted_count", "cancelled_count",
		"enrolled_male_count", "enrolled_female_count", "waitlisted_male_count",
		"waitlisted_female_count", "cancelled_male_count", "cancelled_female_count",
	} {
		snaps.Fields.Add(&core.NumberField{Name: name})
	}
	saveCollection(t, f.app, snaps)
	// The retired camper's waitlist and cancelled rows are retired too: neither may count.
	for _, status := range []string{"waitlisted", "cancelled"} {
		saveRecord(t, f.app, "attendees", map[string]any{
			"person": f.gonePerson, "person_id": retiredReadersGoneCM, "session": f.session,
			"status": status, "year": retiredReadersYear, retiredAtField: retiredReadersStamp,
		})
	}

	svc := NewEnrollmentSnapshotsSync(f.app)
	svc.SetYear(retiredReadersYear)
	if syncErr := svc.Sync(context.Background()); syncErr != nil {
		t.Fatalf("Sync: %v", syncErr)
	}
	rows, err := f.app.FindRecordsByFilter("enrollment_snapshots", "session_cm_id = 3000001", "", 0, 0)
	if err != nil || len(rows) != 1 {
		t.Fatalf("snapshots = %d (%v), want 1", len(rows), err)
	}
	got := [3]int{rows[0].GetInt("enrolled_count"), rows[0].GetInt("waitlisted_count"),
		rows[0].GetInt("cancelled_count")}
	if got != [3]int{1, 0, 0} {
		t.Errorf("enrolled/waitlisted/cancelled = %v, want [1 0 0] (retired rows skipped)", got)
	}
}

func TestRetiredEnrollmentSkipped_StrandedCleanupEnrolledSets(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	_, pairs := loadEnrolledAttendeeSets(f.app, retiredReadersYear, &Stats{})
	want := []string{strandedPairKey(f.session, f.livePerson)}
	if got := retiredSortedKeys(pairs); !slices.Equal(got, want) {
		t.Errorf("enrolled pairs = %v, want only the live one %v", got, want)
	}
}

// A run that retired attendee rows holds the draft deletes exactly as a run that deleted them did:
// both are how a short CampMinder feed looks.
func TestRetiredEnrollmentHoldsStrandedDeletes(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	runs := core.NewBaseCollection(syncRunsCollection)
	runs.Fields.Add(&core.TextField{Name: "service"})
	runs.Fields.Add(&core.TextField{Name: "status"})
	runs.Fields.Add(&core.NumberField{Name: "year"})
	runs.Fields.Add(&core.BoolField{Name: "dry_run"})
	runs.Fields.Add(&core.DateField{Name: "started"})
	for _, name := range []string{"errors_count", "rejected_count", "deleted_count"} {
		runs.Fields.Add(&core.NumberField{Name: name})
	}
	saveCollection(t, app, runs)
	attendees := core.NewBaseCollection("attendees")
	attendees.Fields.Add(&core.NumberField{Name: "year"})
	attendees.Fields.Add(&core.DateField{Name: retiredAtField})
	saveCollection(t, app, attendees)

	started := time.Date(2026, 11, 28, 5, 0, 0, 0, time.UTC)
	saveRecord(t, app, syncRunsCollection, map[string]any{
		"service": serviceNameAttendees, "status": statusSuccess, "year": retiredReadersYear,
		"started": started,
	})
	// Retired by an earlier run: not this run's doing, so it holds nothing.
	saveRecord(t, app, "attendees", map[string]any{
		"year": retiredReadersYear, retiredAtField: started.Add(-7 * 24 * time.Hour),
	})
	if reason := enrollmentDeleteHold(app, retiredReadersYear); reason != "" {
		t.Fatalf("hold = %q with only an earlier run's retire, want none", reason)
	}

	saveRecord(t, app, "attendees", map[string]any{
		"year": retiredReadersYear, retiredAtField: started.Add(time.Minute),
	})
	if reason := enrollmentDeleteHold(app, retiredReadersYear); reason == "" {
		t.Error("the latest attendee run retired a row, want the draft deletes held as for a delete")
	}
}

func TestRetiredEnrollmentSkipped_CamperDietary(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	got, err := NewCamperDietarySync(f.app).loadPersonsWithAttendee(context.Background(), retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	if keys := retiredSortedKeys(got); !slices.Equal(keys, []int{retiredReadersLiveCM}) {
		t.Errorf("persons with an attendee = %v, want only the live one", keys)
	}
}

func TestRetiredEnrollmentSkipped_QuestRegistrations(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	got, _, err := NewQuestRegistrationsSync(f.app).loadPersonsWithAttendee(context.Background(), retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	if keys := retiredSortedKeys(got); !slices.Equal(keys, []int{retiredReadersLiveCM}) {
		t.Errorf("persons with an attendee = %v, want only the live one", keys)
	}
}

func TestRetiredEnrollmentSkipped_LodgingPartySize(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeFamily)
	s := NewLodgingAssignmentsSync(f.app)
	if err := s.buildPartySizeIndexes(retiredReadersYear); err != nil {
		t.Fatal(err)
	}
	want := []string{f.livePerson + "|" + f.session}
	if got := retiredSortedKeys(s.enrolledByPersonSession); !slices.Equal(got, want) {
		t.Errorf("enrolled person|session = %v, want %v", got, want)
	}
}

func TestRetiredEnrollmentSkipped_SessionIndexes(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeFamily)
	byPerson, err := BuildPersonSessionIndex(f.app, retiredReadersYear, []string{sessionTypeFamily})
	if err != nil {
		t.Fatal(err)
	}
	if got := retiredSortedKeys(byPerson); !slices.Equal(got, []int{retiredReadersLiveCM}) {
		t.Errorf("person index = %v, want only the live person", got)
	}
	byHousehold, err := BuildHouseholdSessionIndex(f.app, retiredReadersYear, []string{sessionTypeFamily})
	if err != nil {
		t.Fatal(err)
	}
	if got := retiredSortedKeys(byHousehold); !slices.Equal(got, []int{retiredReadersLiveHHCM}) {
		t.Errorf("household index = %v, want only the live household", got)
	}
}

func TestRetiredEnrollmentSkipped_FamilyCampEnrollmentStatus(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeFamily)
	personToHousehold := map[string]string{f.livePerson: f.liveHousehold, f.gonePerson: f.goneHousehold}
	got, err := NewFamilyCampDerivedSync(f.app).loadHouseholdEnrollmentStatus(
		context.Background(), retiredReadersYear, personToHousehold)
	if err != nil {
		t.Fatal(err)
	}
	if keys := retiredSortedKeys(got); !slices.Equal(keys, []string{f.liveHousehold}) {
		t.Errorf("households with a status = %v, want only the live one (the retired one reads none_on_file)", keys)
	}
}

func TestRetiredEnrollmentSkipped_FamilyCampRoster(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeFamily)
	got, err := loadRosterHouseholds(f.app, retiredReadersYear, f.session)
	if err != nil {
		t.Fatal(err)
	}
	if keys := retiredSortedKeys(got); !slices.Equal(keys, []string{f.liveHousehold}) {
		t.Errorf("roster households = %v, want only the live one", keys)
	}
}

func TestRetiredEnrollmentSkipped_BunkRequestsValidPersons(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	s := NewBunkRequestsSync(f.app, newParallelTestCampMinderClient(t, retiredReadersYear))
	if err := s.loadValidPersonIDs(); err != nil {
		t.Fatal(err)
	}
	if got := retiredSortedKeys(s.validPersonIDs); !slices.Equal(got, []int{retiredReadersLiveCM}) {
		t.Errorf("valid requesters = %v, want only the live one", got)
	}
}

func TestRetiredEnrollmentSkipped_SessionResolver(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeEmbedded)
	r := NewSessionResolver(f.app)
	const session = "3000001"
	for name, get := range map[string]func(string, int) ([]int, error){
		"persons":                 r.GetPersonIDsForSession,
		"persons (any status)":    r.GetPersonIDsForSessionAnyStatus,
		"households":              r.GetHouseholdIDsForSession,
		"households (any status)": r.GetHouseholdIDsForSessionAnyStatus,
	} {
		got, err := get(session, retiredReadersYear)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		slices.Sort(got)
		want := []int{retiredReadersLiveCM}
		if name == "households" || name == "households (any status)" {
			want = []int{retiredReadersLiveHHCM}
		}
		if !slices.Equal(got, want) {
			t.Errorf("%s = %v, want %v", name, got, want)
		}
	}
}

func TestRetiredEnrollmentSkipped_PersonsGather(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	got, err := NewPersonsSync(f.app, nil).getPersonIDsFromAttendees(retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(got)
	if !slices.Equal(got, []int{retiredReadersLiveCM}) {
		t.Errorf("person ids asked of CampMinder = %v, want only the live camper", got)
	}
}

func TestRetiredEnrollmentSkipped_ReconcileRequestLifecycle(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	enrollments, err := loadRequesterEnrollments(f.app, retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	// A retired row still dates the change, so it is read, but it enrolls nobody.
	got := map[int]bool{}
	for cmID, e := range enrollments {
		if len(e.sessions) > 0 {
			got[cmID] = true
		}
	}
	if keys := retiredSortedKeys(got); !slices.Equal(keys, []int{retiredReadersLiveCM}) {
		t.Errorf("enrolled requesters = %v, want only the live one", keys)
	}
}

func TestRetiredEnrollmentSkipped_CamperTransportation(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	got, err := NewCamperTransportationSync(f.app).loadAttendeeMapping(context.Background(), retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	want := map[attendeeKey]string{
		{personID: retiredReadersLiveCM, sessionID: retiredReadersSessionCM}: f.liveAttendee,
	}
	if len(got) != 1 || got[attendeeKey{personID: retiredReadersLiveCM, sessionID: retiredReadersSessionCM}] !=
		f.liveAttendee {
		t.Errorf("attendee mapping = %v, want %v", got, want)
	}
}

func TestRetiredEnrollmentSkipped_NormalizeGeographic(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	// The loader pages newest-first, by the autodate production's attendees carry.
	ensureFields(t, app, "attendees", &core.AutodateField{Name: "created", OnCreate: true})
	f := seedRetiredReaders(t, app, sessionTypeMain)
	got, err := NewNormalizeGeographicSync(f.app).loadAttendeeGeoData(context.Background(), retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]int, 0, len(got))
	for _, d := range got {
		ids = append(ids, d.PersonCMID)
	}
	if !slices.Equal(ids, []int{retiredReadersLiveCM}) {
		t.Errorf("geo rows for persons %v, want only the live one", ids)
	}
}

func TestRetiredEnrollmentSkipped_JotformRegistrations(t *testing.T) {
	t.Parallel()
	f := seedRetiredReaders(t, newJotformTestApp(t), sessionTypeFamily)
	saveRecord(t, f.app, "attendees", map[string]any{
		"person": f.gonePerson, "person_id": retiredReadersGoneCM, "session": f.session,
		"status": "cancelled", "status_id": 4, "year": retiredReadersYear, retiredAtField: retiredReadersStamp,
	})
	s := NewJotformSubmissionsSync(f.app)
	enrolled, err := s.enrolledGuests(retiredReadersYear, retiredReadersSessionCM)
	if err != nil {
		t.Fatal(err)
	}
	if len(enrolled) != 1 || enrolled[0].PersonCMID != retiredReadersLiveCM {
		t.Errorf("enrolled guests = %+v, want only the live camper", enrolled)
	}
	others, _, err := s.otherRegistrations(retiredReadersYear, retiredReadersSessionCM, enrolled)
	if err != nil {
		t.Fatal(err)
	}
	if len(others) != 0 {
		t.Errorf("other registrations = %+v, want none (the cancelled row is retired)", others)
	}
}

func TestRetiredEnrollmentSkipped_AidFormRoster(t *testing.T) {
	t.Parallel()
	f := seedRetiredReaders(t, newAidFormTestApp(t), sessionTypeFamily)
	roster, err := loadAidFormRoster(f.app, retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]int, 0, len(roster.people))
	for _, p := range roster.people {
		ids = append(ids, p.PersonCMID)
	}
	if !slices.Equal(ids, []int{retiredReadersLiveCM}) {
		t.Errorf("aid form roster = %v, want only the live camper", ids)
	}
}

func TestRetiredEnrollmentSkipped_AidAttribution(t *testing.T) {
	t.Parallel()
	app := newAidTestApp(t)
	ensureFields(t, app, "attendees", &core.DateField{Name: retiredAtField})
	session := saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": retiredReadersSessionCM, "name": "Session Alpha", "session_type": sessionTypeMain,
		"year": retiredReadersYear,
	})
	for _, p := range []struct{ person, household int }{
		{retiredReadersLiveCM, retiredReadersLiveHHCM}, {retiredReadersGoneCM, retiredReadersGoneHHCM},
	} {
		hh := saveRecord(t, app, "households", map[string]any{"cm_id": p.household, "year": retiredReadersYear})
		saveRecord(t, app, "persons", map[string]any{
			"cm_id": p.person, "household": hh, "household_id": p.household, "year": retiredReadersYear,
		})
	}
	saveRecord(t, app, "attendees", map[string]any{
		"person_id": retiredReadersLiveCM, "session": session, "status_id": statusIDActiveEnrolled,
		"year": retiredReadersYear,
	})
	saveRecord(t, app, "attendees", map[string]any{
		"person_id": retiredReadersGoneCM, "session": session, "status_id": statusIDActiveEnrolled,
		"year": retiredReadersYear, retiredAtField: retiredReadersStamp,
	})

	c, statuses, err := NewAidPostingsSync(app).buildAttributionContext(retiredReadersYear)
	if err != nil {
		t.Fatal(err)
	}
	if got := retiredSortedKeys(c.EnrollmentsByPerson); !slices.Equal(got, []int{retiredReadersLiveCM}) {
		t.Errorf("enrollments by person = %v, want only the live camper", got)
	}
	if len(statuses) != 1 {
		t.Errorf("enrollment statuses = %v, want only the live camper's", statuses)
	}
}

func TestRetiredEnrollmentSkipped_BunkAssignmentsEnrollments(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)
	t.Cleanup(app.Cleanup)
	ensureFields(t, app, "attendees", &core.DateField{Name: retiredAtField})
	session := saveRecord(t, app, "camp_sessions",
		map[string]any{"cm_id": retiredReadersSessionCM, "year": retiredReadersYear})
	saveRecord(t, app, "attendees", map[string]any{
		"person_id": retiredReadersLiveCM, "session": session, "status_id": statusIDActiveEnrolled,
		"year": retiredReadersYear,
	})
	saveRecord(t, app, "attendees", map[string]any{
		"person_id": retiredReadersGoneCM, "session": session, "status_id": statusIDActiveEnrolled,
		"year": retiredReadersYear, retiredAtField: retiredReadersStamp,
	})

	s := NewBunkAssignmentsSync(app, newParallelTestCampMinderClient(t, retiredReadersYear))
	if err := s.loadMappings(); err != nil {
		t.Fatalf("loadMappings: %v", err)
	}
	if got := retiredSortedKeys(s.personEnrollments); !slices.Equal(got, []int{retiredReadersLiveCM}) {
		t.Errorf("person enrollments = %v, want only the live camper", got)
	}
	if got := retiredSortedKeys(s.validPersonCMIDs); !slices.Equal(got, []int{retiredReadersLiveCM}) {
		t.Errorf("valid persons = %v, want only the live camper", got)
	}
}

// The Sheets export keeps a retired enrollment (it is history) and says when CampMinder stopped
// returning it, like the persons, households and sessions tabs (OD-08 = (a)).
func TestAttendeesExportCarriesTheRetiredColumn(t *testing.T) {
	t.Parallel()
	for _, cfg := range GetReadableYearExports() {
		if cfg.Collection != "attendees" {
			continue
		}
		for _, col := range cfg.Columns {
			if col.Field != retiredAtField {
				continue
			}
			if col.Header != "No longer in CampMinder since" || col.Type != FieldTypeCampDay {
				t.Errorf("retired_at column = %+v", col)
			}
			return
		}
		t.Fatalf("attendees export has no %q column", retiredAtField)
	}
	t.Fatal("no attendees export")
}

// The retired fixture's stamp parses as a PocketBase date, so the seeded rows really are retired.
func TestRetiredReadersFixtureIsRetired(t *testing.T) {
	t.Parallel()
	f := newRetiredReaders(t, sessionTypeMain)
	rec, err := f.app.FindRecordById("attendees", f.retiredAttendeeID)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := types.ParseDateTime(retiredReadersStamp)
	if !rec.GetDateTime(retiredAtField).Equal(want) {
		t.Errorf("retired_at = %v, want %v", rec.GetDateTime(retiredAtField), want)
	}
}
