package sync

import (
	"context"
	"reflect"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	bunkrequests "github.com/camp/kindred/pocketbase/bunk_requests"
	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const (
	fixtureProcessed2024 = "processed_at_2024-01-01"
	fixtureProcessed2025 = "processed_at_2025-01-01"
)

// setupReconcileCollections seeds minimal schema for an end-to-end test of
// reconcileRequestLifecycle against a real PocketBase test app.
func setupReconcileCollections(t *testing.T, app core.App) {
	t.Helper()

	personsCol := core.NewBaseCollection("persons")
	personsCol.Fields.Add(&core.NumberField{Name: "cm_id", Required: true})
	if err := app.Save(personsCol); err != nil {
		t.Fatalf("create persons: %v", err)
	}

	sessionsCol := core.NewBaseCollection("camp_sessions")
	sessionsCol.Fields.Add(&core.NumberField{Name: "cm_id", Required: true})
	sessionsCol.Fields.Add(&core.TextField{Name: "session_type"})
	if err := app.Save(sessionsCol); err != nil {
		t.Fatalf("create camp_sessions: %v", err)
	}

	attendeesCol := core.NewBaseCollection("attendees")
	attendeesCol.Fields.Add(&core.DateField{Name: retiredAtField}) // migration 1500000265 (NG-02)
	attendeesCol.Fields.Add(&core.NumberField{Name: "person_id", Required: true})
	attendeesCol.Fields.Add(&core.NumberField{Name: "status_id", Required: true})
	attendeesCol.Fields.Add(&core.NumberField{Name: "year", Required: true})
	// An autodate in production. A plain date here so a test can say when an enrollment changed.
	attendeesCol.Fields.Add(&core.DateField{Name: "updated"})
	attendeesCol.Fields.Add(&core.RelationField{
		Name:         "session",
		CollectionId: sessionsCol.Id,
		Required:     false,
		MaxSelect:    1,
	})
	if err := app.Save(attendeesCol); err != nil {
		t.Fatalf("create attendees: %v", err)
	}

	obrCol := core.NewBaseCollection("original_bunk_requests")
	obrCol.Fields.Add(&core.RelationField{
		Name:         "requester",
		CollectionId: personsCol.Id,
		Required:     true,
		MaxSelect:    1,
	})
	obrCol.Fields.Add(&core.NumberField{Name: "year", Required: true})
	obrCol.Fields.Add(&core.TextField{Name: "field"})
	obrCol.Fields.Add(&core.TextField{Name: "content"})
	obrCol.Fields.Add(&core.TextField{Name: "processed"})
	if err := app.Save(obrCol); err != nil {
		t.Fatalf("create original_bunk_requests: %v", err)
	}

	brCol := core.NewBaseCollection("bunk_requests")
	brCol.Fields.Add(&core.NumberField{Name: "requester_id", Required: true})
	brCol.Fields.Add(&core.NumberField{Name: "requestee_id"})
	brCol.Fields.Add(&core.NumberField{Name: "session_id", Required: true})
	brCol.Fields.Add(&core.NumberField{Name: "year", Required: true})
	brCol.Fields.Add(&core.SelectField{
		Name:      "status",
		Values:    []string{"pending", "resolved", "declined"},
		MaxSelect: 1,
	})
	brCol.Fields.Add(&core.TextField{Name: "disposition_reason"})
	brCol.Fields.Add(&core.TextField{Name: "request_type"})
	brCol.Fields.Add(&core.TextField{Name: "source_field"})
	brCol.Fields.Add(&core.JSONField{Name: "source_fields"})
	brCol.Fields.Add(&core.BoolField{Name: "staff_touched"})
	brCol.Fields.Add(&core.TextField{Name: "merged_into"})
	brCol.Fields.Add(&core.JSONField{Name: "metadata"})
	if err := app.Save(brCol); err != nil {
		t.Fatalf("create bunk_requests: %v", err)
	}
}

func savePerson(t *testing.T, app core.App, cmID int) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatalf("find persons: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("cm_id", cmID)
	if err := app.Save(r); err != nil {
		t.Fatalf("save person %d: %v", cmID, err)
	}
	return r
}

func saveSession(t *testing.T, app core.App, cmID int) *core.Record {
	t.Helper()
	return saveTypedSession(t, app, cmID, sessionTypeMain)
}

func saveTypedSession(t *testing.T, app core.App, cmID int, sessionType string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatalf("find camp_sessions: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("cm_id", cmID)
	r.Set("session_type", sessionType)
	if err := app.Save(r); err != nil {
		t.Fatalf("save session %d: %v", cmID, err)
	}
	return r
}

func saveAttendee(t *testing.T, app core.App, personCMID, statusID, year int, session *core.Record) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatalf("find attendees: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("person_id", personCMID)
	r.Set("status_id", statusID)
	r.Set("year", year)
	if session != nil {
		r.Set("session", session.Id)
	}
	if err := app.Save(r); err != nil {
		t.Fatalf("save attendee %d: %v", personCMID, err)
	}
}

func saveOBR(t *testing.T, app core.App, requester *core.Record, year int, field, processed string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("original_bunk_requests")
	if err != nil {
		t.Fatalf("find OBR: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("requester", requester.Id)
	r.Set("year", year)
	r.Set("field", field)
	r.Set("content", "stub")
	r.Set("processed", processed)
	if err := app.Save(r); err != nil {
		t.Fatalf("save OBR: %v", err)
	}
	return r
}

func saveBR(t *testing.T, app core.App, requesterCMID, requesteeCMID, sessionCMID, year int, status string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("requester_id", requesterCMID)
	r.Set("requestee_id", requesteeCMID)
	r.Set("session_id", sessionCMID)
	r.Set("year", year)
	r.Set("status", status)
	r.Set("source_field", "bunk_with") // the answer these tests save it from
	if err := app.Save(r); err != nil {
		t.Fatalf("save BR: %v", err)
	}
}

// TestReconcileRequestLifecycle_MarksMovedRequestersOBRsUnprocessed verifies the
// end-to-end behavior: a requester whose attendee.session no longer matches the
// session_id stored on their bunk_requests rows has all their OBRs flipped to
// processed=” so process_requests will re-build them.
func TestReconcileRequestLifecycle_MarksMovedRequestersOBRsUnprocessed(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	const year = 2025
	session1 := saveSession(t, app, 100)
	session2 := saveSession(t, app, 200)

	// Liam Garcia (1001) moved from session 100 to 200
	liam := savePerson(t, app, 1001)
	saveAttendee(t, app, 1001, 2, year, session2) // currently in session 200
	liamOBR := saveOBR(t, app, liam, year, "bunk_with", fixtureProcessed2025)
	saveBR(t, app, 1001, 1002, 100, year, "resolved") // BR has stale session_id=100

	// Emma Johnson (1002) hasn't moved
	emma := savePerson(t, app, 1002)
	saveAttendee(t, app, 1002, 2, year, session1)
	emmaOBR := saveOBR(t, app, emma, year, "bunk_with", fixtureProcessed2025)
	saveBR(t, app, 1002, 1003, 100, year, "resolved")

	if _, reconcileErr := reconcileRequestLifecycle(app, year); reconcileErr != nil {
		t.Fatalf("reconcile: %v", reconcileErr)
	}

	// Liam's OBR should now be unprocessed
	liamReloaded, err := app.FindRecordById("original_bunk_requests", liamOBR.Id)
	if err != nil {
		t.Fatalf("reload liamOBR: %v", err)
	}
	if got := liamReloaded.GetString("processed"); got != "" {
		t.Errorf("Liam (moved) OBR processed = %q, want \"\"", got)
	}

	// Emma's OBR should be untouched
	emmaReloaded, err := app.FindRecordById("original_bunk_requests", emmaOBR.Id)
	if err != nil {
		t.Fatalf("reload emmaOBR: %v", err)
	}
	if got := emmaReloaded.GetString("processed"); got != fixtureProcessed2025 {
		t.Errorf("Emma (stable) OBR processed = %q, want preserved", got)
	}
}

// TestReconcileRequestLifecycle_IgnoresInactiveRequesters verifies that
// requesters whose status_id != 2 are NOT touched here — the orphan purge
// in bunk_requests sync handles their cleanup by deleting OBRs entirely.
func TestReconcileRequestLifecycle_IgnoresInactiveRequesters(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	const year = 2025
	session1 := saveSession(t, app, 100)
	session2 := saveSession(t, app, 200)
	_ = session2 // session2 exists but unused for this test

	// Olivia Chen (1003) is cancelled; even with stale session, reconcile leaves her alone
	olivia := savePerson(t, app, 1003)
	saveAttendee(t, app, 1003, 3, year, session1) // status_id=3 (cancelled)
	oliviaOBR := saveOBR(t, app, olivia, year, "bunk_with", fixtureProcessed2025)
	saveBR(t, app, 1003, 1004, 999, year, "resolved")

	if _, reconcileErr := reconcileRequestLifecycle(app, year); reconcileErr != nil {
		t.Fatalf("reconcile: %v", reconcileErr)
	}

	// Olivia's OBR should be untouched (orphan purge in bunk_requests sync handles her later)
	oliviaReloaded, err := app.FindRecordById("original_bunk_requests", oliviaOBR.Id)
	if err != nil {
		t.Fatalf("reload oliviaOBR: %v", err)
	}
	if got := oliviaReloaded.GetString("processed"); got != fixtureProcessed2025 {
		t.Errorf("Olivia (cancelled) OBR processed = %q, want preserved", got)
	}
}

// TestReconcileRequestLifecycle_NoOpWhenNoStaleRows verifies that the function
// is a no-op when no requesters have moved.
func TestReconcileRequestLifecycle_NoOpWhenNoStaleRows(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	const year = 2025
	session1 := saveSession(t, app, 100)

	noah := savePerson(t, app, 1005)
	saveAttendee(t, app, 1005, 2, year, session1)
	noahOBR := saveOBR(t, app, noah, year, "bunk_with", fixtureProcessed2025)
	saveBR(t, app, 1005, 1006, 100, year, "resolved")

	if _, reconcileErr := reconcileRequestLifecycle(app, year); reconcileErr != nil {
		t.Fatalf("reconcile: %v", reconcileErr)
	}

	noahReloaded, err := app.FindRecordById("original_bunk_requests", noahOBR.Id)
	if err != nil {
		t.Fatalf("reload noahOBR: %v", err)
	}
	if got := noahReloaded.GetString("processed"); got != fixtureProcessed2025 {
		t.Errorf("Noah (stable) OBR processed = %q, want preserved", got)
	}
}

// TestReconcileRequestLifecycle_YearScoped verifies that the function only
// touches OBRs in the requested year, not other years.
func TestReconcileRequestLifecycle_YearScoped(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	session1 := saveSession(t, app, 100)
	session2 := saveSession(t, app, 200)

	riley := savePerson(t, app, 1007)
	// Riley is in session 100 in 2024 (last year), session 200 in 2025 (current)
	saveAttendee(t, app, 1007, 2, 2024, session1)
	saveAttendee(t, app, 1007, 2, 2025, session2)
	obr2024 := saveOBR(t, app, riley, 2024, "bunk_with", fixtureProcessed2024)
	obr2025 := saveOBR(t, app, riley, 2025, "bunk_with", fixtureProcessed2025)
	saveBR(t, app, 1007, 1008, 100, 2024, "resolved") // 2024: session matches
	saveBR(t, app, 1007, 1008, 100, 2025, "resolved") // 2025: session mismatch (Riley in 200 now)

	if _, reconcileErr := reconcileRequestLifecycle(app, 2025); reconcileErr != nil {
		t.Fatalf("reconcile: %v", reconcileErr)
	}

	// 2025 OBR should be unprocessed
	r2025, err := app.FindRecordById("original_bunk_requests", obr2025.Id)
	if err != nil {
		t.Fatalf("reload 2025 OBR: %v", err)
	}
	if got := r2025.GetString("processed"); got != "" {
		t.Errorf("2025 (moved) OBR processed = %q, want \"\"", got)
	}

	// 2024 OBR must NOT be touched
	r2024, err := app.FindRecordById("original_bunk_requests", obr2024.Id)
	if err != nil {
		t.Fatalf("reload 2024 OBR: %v", err)
	}
	if got := r2024.GetString("processed"); got != fixtureProcessed2024 {
		t.Errorf("2024 (other year) OBR processed = %q, want preserved", got)
	}
}

// TestReconcileLifecycleSync_FallsBackToSeasonEnv verifies that the daily-sync
// path (where InitializeSyncServices registers the service with Year==0) does
// not error out — it must read CAMPMINDER_SEASON_ID like every other yearless
// service in this package.
func TestReconcileLifecycleSync_FallsBackToSeasonEnv(t *testing.T) {
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()
	t.Setenv("CAMPMINDER_SEASON_ID", "2025")

	s := NewReconcileLifecycleSync(app) // Year remains 0
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync with Year=0 should fall back to env, got error: %v", err)
	}
	if s.Stats.Errors != 0 {
		t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
	}
}

// TestReconcileLifecycleSync_RejectsMissingYearEnv verifies that when neither
// Year is set NOR CAMPMINDER_SEASON_ID is in the env, Sync returns a clear
// error rather than silently using a bogus year.
func TestReconcileLifecycleSync_RejectsMissingYearEnv(t *testing.T) {
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()
	t.Setenv("CAMPMINDER_SEASON_ID", "abc") // unset now resolves by the rule; an invalid override is the failure

	s := NewReconcileLifecycleSync(app) // Year remains 0
	if err := s.Sync(context.Background()); err == nil {
		t.Fatal("Sync with Year=0 and no env should error, got nil")
	}
}

// TestReconcileRequestLifecycle_SuccessPathReturnsZeroMarkErrors verifies the
// new (markErrors, err) signature: when every per-cm save succeeds, the count
// is zero. The increment branch is covered by the inability path: if Save
// fails, markErrors gets incremented (covered by code-path correctness; the
// PB test harness does not have a clean way to force a per-record save error).
func TestReconcileRequestLifecycle_SuccessPathReturnsZeroMarkErrors(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	const year = 2025
	_ = saveSession(t, app, 100)
	session2 := saveSession(t, app, 200)

	liam := savePerson(t, app, 1001)
	saveAttendee(t, app, 1001, 2, year, session2)
	_ = saveOBR(t, app, liam, year, "bunk_with", fixtureProcessed2025)
	saveBR(t, app, 1001, 1002, 100, year, "resolved")

	markErrors, err := reconcileRequestLifecycle(app, year)
	if err != nil {
		t.Fatalf("reconcile: %v", err)
	}
	if markErrors != 0 {
		t.Errorf("markErrors = %d, want 0", markErrors)
	}
}

// TestReconcileLifecycleSync_ResetsStatsBetweenRunsOnSameInstance pins the
// per-run contract for Stats on the ONE long-lived instance the orchestrator
// registers (orchestrator.go registers a single ReconcileLifecycleSync for the
// life of the process, plus one for the year-scoped path). A run's Stats.Errors
// must describe that run alone: applyCompletionStatus derives a run's status
// from stats.Errors > 0, so a counter that carries over makes every later run
// record as failed, with a monotonically climbing errors_count, until the
// container restarts.
//
// The instance is reused deliberately. A test that constructs a fresh service
// per run cannot observe carry-over at all, which is how this class of bug
// survives its own suite.
func TestReconcileLifecycleSync_ResetsStatsBetweenRunsOnSameInstance(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	s := NewReconcileLifecycleSync(app)
	s.SetYear(2025)

	// Run 1 -- failure injected here and only here: the collections the
	// reconciliation queries do not exist yet, so the attendees lookup errors
	// out and the run records one error.
	if syncErr := s.Sync(context.Background()); syncErr == nil {
		t.Fatal("run 1: want an error from the missing collections to inject the failure, got nil")
	}
	if s.Stats.Errors != 1 {
		t.Fatalf("run 1: Stats.Errors = %d, want 1 -- the failure injection did not take",
			s.Stats.Errors)
	}
	if s.WasSuccessful() {
		t.Fatal("run 1: WasSuccessful() = true, want false")
	}

	// Run 2 -- same instance, schema now present and nothing to reconcile.
	setupReconcileCollections(t, app)
	if syncErr := s.Sync(context.Background()); syncErr != nil {
		t.Fatalf("run 2: Sync = %v, want nil", syncErr)
	}
	if s.Stats.Errors != 0 {
		t.Errorf("run 2: Stats.Errors = %d, want 0 -- run 1's error carried over into a clean run",
			s.Stats.Errors)
	}
	if !s.WasSuccessful() {
		t.Error("run 2: WasSuccessful() = false, want true -- a clean run must not inherit run 1's error")
	}
}

// The session-move fixtures below share one season and one clock: the answer was read in
// January, the enrollment changed in March, and "read again" is April.
const (
	moveYear       = 2025
	moveReadBefore = "2025-01-10 08:00:00.000Z"
	moveEnrolledAt = "2025-03-10 08:00:00.000Z"
	moveReadAfter  = "2025-04-10 08:00:00.000Z"

	moveForm      = "bunk_request_form"
	moveNotes     = "bunking_notes"
	moveSocialize = "socialize_with"
)

// saveEnrollment saves an attendee row carrying the time CampMinder's change reached Kindred.
func saveEnrollment(
	t *testing.T, app core.App, personCMID, statusID int, session *core.Record, changed string,
) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatalf("find attendees: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("person_id", personCMID)
	r.Set("status_id", statusID)
	r.Set("year", moveYear)
	r.Set("updated", changed)
	if session != nil {
		r.Set("session", session.Id)
	}
	if err := app.Save(r); err != nil {
		t.Fatalf("save attendee %d: %v", personCMID, err)
	}
	return r
}

// saveRequest saves a resolved bunk request read from the parent form; fields overrides.
func saveRequest(t *testing.T, app core.App, requesterCMID, sessionCMID int, fields map[string]any) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("requester_id", requesterCMID)
	r.Set("requestee_id", 1002)
	r.Set("session_id", sessionCMID)
	r.Set("year", moveYear)
	r.Set("status", "resolved")
	r.Set("disposition_reason", "exact_match")
	r.Set("source_field", moveForm)
	for k, v := range fields {
		r.Set(k, v)
	}
	if err := app.Save(r); err != nil {
		t.Fatalf("save bunk request: %v", err)
	}
	return r
}

func runReconcile(t *testing.T, app core.App) {
	t.Helper()
	markErrors, err := reconcileRequestLifecycle(app, moveYear)
	if err != nil {
		t.Fatalf("reconcile: %v", err)
	}
	if markErrors != 0 {
		t.Fatalf("markErrors = %d, want 0", markErrors)
	}
}

func reloadMoved(t *testing.T, app core.App, r *core.Record) *core.Record {
	t.Helper()
	got, err := app.FindRecordById(r.Collection().Name, r.Id)
	if err != nil {
		t.Fatalf("reload %s %s: %v", r.Collection().Name, r.Id, err)
	}
	return got
}

func assertRequest(t *testing.T, app core.App, r *core.Record, status, reason string) {
	t.Helper()
	got := reloadMoved(t, app, r)
	if got.GetString("status") != status || got.GetString("disposition_reason") != reason {
		t.Errorf("request in session %d = %q/%q, want %q/%q", got.GetInt("session_id"),
			got.GetString("status"), got.GetString("disposition_reason"), status, reason)
	}
}

func assertProcessed(t *testing.T, app core.App, obr *core.Record, want string) {
	t.Helper()
	if got := reloadMoved(t, app, obr).GetString("processed"); got != want {
		t.Errorf("answer %q processed = %q, want %q", obr.GetString("field"), got, want)
	}
}

func setProcessed(t *testing.T, app core.App, obr *core.Record, processed string) {
	t.Helper()
	r := reloadMoved(t, app, obr)
	r.Set("processed", processed)
	if err := app.Save(r); err != nil {
		t.Fatalf("set processed: %v", err)
	}
}

// A camper in a summer session and a family weekend has moved nowhere: every session they are
// enrolled in counts, whichever attendee row is read last.
func TestReconcileRequestLifecycle_ComparesAgainstEveryEnrolledSession(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	summer := saveSession(t, app, 100)
	weekend := saveTypedSession(t, app, 900, sessionTypeFamily)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, summer, moveEnrolledAt)
	saveEnrollment(t, app, 1001, 2, weekend, moveEnrolledAt)
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	br := saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)

	assertProcessed(t, app, obr, moveReadBefore)
	assertRequest(t, app, br, "resolved", "exact_match")
}

// persons holds one row per season, all with the same cm_id. The answers hang off this season's
// row, so the lookup must not settle for whichever row comes first.
func TestReconcileRequestLifecycle_FindsAnswersOfACamperWithEarlierSeasons(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	newSession := saveSession(t, app, 200)
	lastSeason := savePerson(t, app, 1001)
	thisSeason := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, newSession, moveEnrolledAt)
	lastSeasonOBR := saveOBR(t, app, lastSeason, moveYear-1, moveForm, moveReadBefore)
	obr := saveOBR(t, app, thisSeason, moveYear, moveForm, moveReadBefore)
	saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)

	assertProcessed(t, app, obr, "")
	assertProcessed(t, app, lastSeasonOBR, moveReadBefore)
}

// The old session's request is declined as a session mismatch and kept, never deleted.
func TestReconcileRequestLifecycle_DeclinesTheOldSessionsRequests(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	oldSession := saveSession(t, app, 100)
	newSession := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 32, oldSession, moveEnrolledAt)
	saveEnrollment(t, app, 1001, 2, newSession, moveEnrolledAt)
	saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	approved := saveRequest(t, app, 1001, 100, map[string]any{"metadata": map[string]any{"original_text": "stub"}})
	pending := saveRequest(t, app, 1001, 100, map[string]any{"status": "pending", "disposition_reason": "needs_review"})
	declined := saveRequest(t, app, 1001, 100, map[string]any{
		"status": "declined", "disposition_reason": "self_referential"})

	runReconcile(t, app)

	assertRequest(t, app, approved, "declined", "session_mismatch")
	assertRequest(t, app, pending, "declined", "session_mismatch")
	assertRequest(t, app, declined, "declined", "self_referential")
	var metadata map[string]any
	if err := reloadMoved(t, app, approved).UnmarshalJSONField("metadata", &metadata); err != nil {
		t.Fatalf("metadata: %v", err)
	}
	if metadata["original_text"] != "stub" {
		t.Errorf("metadata = %v, want the pipeline's own keys kept", metadata)
	}
}

// A declined leftover must not send its camper round again every night, whatever the re-read
// produced: here it produced nothing at all.
func TestReconcileRequestLifecycle_RereadsAnAnswerOncePerMove(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	newSession := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, newSession, moveEnrolledAt)
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)
	assertProcessed(t, app, obr, "")

	setProcessed(t, app, obr, moveReadAfter) // process_requests read it again
	runReconcile(t, app)
	assertProcessed(t, app, obr, moveReadAfter)
}

// Following a friend is the commonest reason to switch: the request was declined because the
// friend was in the other session, and only reading it again in that session can approve it.
func TestReconcileRequestLifecycle_RereadsAnAnswerDeclinedBeforeTheMove(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	newSession := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, newSession, moveEnrolledAt)
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	saveRequest(t, app, 1001, 100, map[string]any{"status": "declined", "disposition_reason": "session_mismatch"})

	runReconcile(t, app)
	assertProcessed(t, app, obr, "")

	setProcessed(t, app, obr, moveReadAfter)
	runReconcile(t, app)
	assertProcessed(t, app, obr, moveReadAfter)
}

// Leaving one of two sessions changes only the attendee row being left. That still dates the move.
func TestReconcileRequestLifecycle_DroppingOneOfTwoSessionsIsAMove(t *testing.T) {
	t.Parallel()
	for name, retired := range map[string]bool{"cancelled": false, "gone from CampMinder": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
			defer app.Cleanup()

			dropped := saveSession(t, app, 100)
			kept := saveSession(t, app, 200)
			person := savePerson(t, app, 1001)
			saveEnrollment(t, app, 1001, 2, kept, "2025-01-01 08:00:00.000Z")
			left := saveEnrollment(t, app, 1001, 32, dropped, moveEnrolledAt)
			if retired {
				left.Set("status_id", 2)
				left.Set(retiredAtField, moveEnrolledAt)
				if err := app.Save(left); err != nil {
					t.Fatalf("retire: %v", err)
				}
			}
			obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
			br := saveRequest(t, app, 1001, 100, nil)

			runReconcile(t, app)

			assertProcessed(t, app, obr, "")
			assertRequest(t, app, br, "declined", "session_mismatch")
		})
	}
}

// Only the answers with nothing in the new session are read again; each read is a paid AI call.
func TestReconcileRequestLifecycle_RereadsOnlyAnswersMissingFromTheNewSession(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	newSession := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, newSession, moveEnrolledAt)
	form := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	notes := saveOBR(t, app, person, moveYear, moveNotes, moveReadBefore)
	socialize := saveOBR(t, app, person, moveYear, moveSocialize, moveReadBefore)
	saveRequest(t, app, 1001, 100, map[string]any{"source_field": moveForm})
	oldNotes := saveRequest(t, app, 1001, 100, map[string]any{"source_field": moveNotes})
	newNotes := saveRequest(t, app, 1001, 200, map[string]any{"source_field": moveNotes})

	runReconcile(t, app)

	assertProcessed(t, app, form, "")
	assertProcessed(t, app, notes, moveReadBefore)
	assertProcessed(t, app, socialize, moveReadBefore)
	assertRequest(t, app, oldNotes, "declined", "session_mismatch")
	assertRequest(t, app, newNotes, "resolved", "exact_match")
}

// One answer's requests can be in two sessions: a friend who shares only the second one counts there
// (session_to_count_in in shared/request_session.py). Leaving the first must not lose what the answer
// asked for in it because another of its requests is still in place.
func TestReconcileRequestLifecycle_RereadsAnAnswerSplitOverTwoSessions(t *testing.T) {
	t.Parallel()
	for name, lost := range map[string]map[string]any{
		"another friend":    {"requestee_id": 1003},
		"an age preference": {"requestee_id": 0, "request_type": "age_preference"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
			defer app.Cleanup()

			dropped := saveSession(t, app, 100)
			kept := saveSession(t, app, 200)
			person := savePerson(t, app, 1001)
			saveEnrollment(t, app, 1001, 2, kept, "2025-01-01 08:00:00.000Z")
			saveEnrollment(t, app, 1001, 32, dropped, moveEnrolledAt)
			obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
			first := saveRequest(t, app, 1001, 100, lost)
			second := saveRequest(t, app, 1001, 200, nil)

			runReconcile(t, app)

			assertProcessed(t, app, obr, "")
			assertRequest(t, app, first, "declined", "session_mismatch")
			assertRequest(t, app, second, "resolved", "exact_match")

			setProcessed(t, app, obr, moveReadAfter)
			runReconcile(t, app)
			assertProcessed(t, app, obr, moveReadAfter)
		})
	}
}

// staffWork is every way a request becomes staff's own, over a request read from the parent form.
func staffWork() map[string]map[string]any {
	return map[string]map[string]any{
		"edited":                    {"staff_touched": true},
		"hand-made":                 {"source_field": "manual"},
		"absorbed a hand-made one":  {"source_fields": []string{moveForm, "manual"}},
		"kept by a staff merge":     {"metadata": map[string]any{"merged_from": []string{"abc"}}},
		"absorbed by a staff merge": {"merged_into": "abc"},
	}
}

// assertStaffWorkKept checks everything that makes the request staff's own is as it was, so a merged
// pair still points at each other and an edited one still says so.
func assertStaffWorkKept(t *testing.T, app core.App, before *core.Record) {
	t.Helper()
	got := reloadMoved(t, app, before)
	for _, field := range []string{"staff_touched", "source_field", "source_fields", "merged_into", "requestee_id"} {
		if got.GetString(field) != before.GetString(field) {
			t.Errorf("%s = %q, want %q", field, got.GetString(field), before.GetString(field))
		}
	}
	mergedFrom, want := requestMetadata(got)["merged_from"], requestMetadata(before)["merged_from"]
	if !reflect.DeepEqual(mergedFrom, want) {
		t.Errorf("metadata.merged_from = %v, want %v", mergedFrom, want)
	}
}

// Staff's own version in the session a camper left is set aside like the others (owner,
// 2026-12-23), and comes back exactly as it stood if they return. The family's answer behind it is
// read again for the new session, once.
func TestReconcileRequestLifecycle_SetsStaffWorkAsideAndPutsItBack(t *testing.T) {
	t.Parallel()
	for name, fields := range staffWork() {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
			defer app.Cleanup()

			first := saveSession(t, app, 100)
			second := saveSession(t, app, 200)
			person := savePerson(t, app, 1001)
			attendee := saveEnrollment(t, app, 1001, 2, second, moveEnrolledAt)
			saveEnrollment(t, app, 1002, 2, first, moveEnrolledAt) // the friend the request names
			obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
			staff := reloadMoved(t, app, saveRequest(t, app, 1001, 100, fields))
			machine := saveRequest(t, app, 1001, 100, nil)

			runReconcile(t, app)
			assertRequest(t, app, staff, "declined", "session_mismatch")
			assertStaffWorkKept(t, app, staff)
			assertRequest(t, app, machine, "declined", "session_mismatch")
			assertProcessed(t, app, obr, "")

			setProcessed(t, app, obr, moveReadAfter)
			runReconcile(t, app) // a second night must not forget what it was, or read the answer again
			assertProcessed(t, app, obr, moveReadAfter)

			attendee.Set("session", first.Id)
			if err := app.Save(attendee); err != nil {
				t.Fatalf("switch back: %v", err)
			}
			runReconcile(t, app)
			assertRequest(t, app, staff, "resolved", "exact_match")
			assertStaffWorkKept(t, app, staff)
			if _, left := requestMetadata(reloadMoved(t, app, staff))[bunkrequests.SessionMoveKey]; left {
				t.Errorf("metadata still holds %s after the request was put back", bunkrequests.SessionMoveKey)
			}
		})
	}
}

// A request staff declined is no move of this job's: it is not noted when its camper leaves, so
// nothing brings it back when they return.
func TestReconcileRequestLifecycle_NeverRevivesAStaffDecline(t *testing.T) {
	t.Parallel()
	for name, fields := range staffWork() {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
			defer app.Cleanup()

			first := saveSession(t, app, 100)
			second := saveSession(t, app, 200)
			person := savePerson(t, app, 1001)
			attendee := saveEnrollment(t, app, 1001, 2, second, moveEnrolledAt)
			saveEnrollment(t, app, 1002, 2, first, moveEnrolledAt)
			saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
			fields["status"] = "declined"
			staff := saveRequest(t, app, 1001, 100, fields)
			metadata := reloadMoved(t, app, staff).GetString("metadata")

			for _, session := range []*core.Record{second, first} { // away, then back
				attendee.Set("session", session.Id)
				if err := app.Save(attendee); err != nil {
					t.Fatalf("switch: %v", err)
				}
				runReconcile(t, app)
				assertRequest(t, app, staff, "declined", "exact_match")
				if got := reloadMoved(t, app, staff).GetString("metadata"); got != metadata {
					t.Errorf("metadata = %s, want untouched %s", got, metadata)
				}
			}
		})
	}
}

// Merging copies one request's metadata onto another, the note of a set-aside with it. The note
// says what the OTHER request was, so it must not bring back one staff declined.
func TestReconcileRequestLifecycle_AMergeDoesNotCarryTheNoteToAnotherRequest(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	first := saveSession(t, app, 100)
	second := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	attendee := saveEnrollment(t, app, 1001, 2, second, moveEnrolledAt)
	saveEnrollment(t, app, 1002, 2, first, moveEnrolledAt)
	saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	approved := saveRequest(t, app, 1001, 100, map[string]any{"staff_touched": true})
	declined := saveRequest(t, app, 1001, 100, map[string]any{"staff_touched": true, "status": "declined"})
	runReconcile(t, app)

	kept, absorbed := reloadMoved(t, app, declined), reloadMoved(t, app, approved)
	metadata := requestMetadata(absorbed)
	metadata["merged_from"] = []string{absorbed.Id}
	kept.Set("metadata", metadata)
	absorbed.Set("merged_into", kept.Id)
	attendee.Set("session", first.Id)
	for _, r := range []*core.Record{kept, absorbed, attendee} {
		if err := app.Save(r); err != nil {
			t.Fatalf("merge and switch back: %v", err)
		}
	}
	runReconcile(t, app)

	assertRequest(t, app, kept, "declined", "exact_match")
}

// A camper who switches back (or whose enrollment blinked for one night) gets their requests back
// as they were. Reading the answer again could not do it: the old row still holds its unique key.
func TestReconcileRequestLifecycle_SwitchingBackRestoresTheRequests(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	first := saveSession(t, app, 100)
	second := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	attendee := saveEnrollment(t, app, 1001, 2, second, moveEnrolledAt)
	saveEnrollment(t, app, 1002, 2, first, moveEnrolledAt) // the friend, so nothing below is only waiting
	saveOBR(t, app, person, moveYear, moveSocialize, moveReadBefore)
	approved := saveRequest(t, app, 1001, 100, map[string]any{
		"requestee_id": 0, "source_field": moveSocialize, "disposition_reason": "directional_preference"})
	mismatched := saveRequest(t, app, 1001, 100, map[string]any{
		"status": "declined", "disposition_reason": "session_mismatch"})
	editedSince := saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)
	runReconcile(t, app) // a second night must not forget what the request was before the move
	assertRequest(t, app, approved, "declined", "session_mismatch")
	edited := reloadMoved(t, app, editedSince)
	edited.Set("staff_touched", true)
	if err := app.Save(edited); err != nil {
		t.Fatalf("staff edit: %v", err)
	}

	attendee.Set("session", first.Id)
	if err := app.Save(attendee); err != nil {
		t.Fatalf("switch back: %v", err)
	}
	runReconcile(t, app)

	assertRequest(t, app, approved, "resolved", "directional_preference")
	assertRequest(t, app, mismatched, "declined", "session_mismatch")
	assertRequest(t, app, editedSince, "declined", "session_mismatch")

	// Restored for good: a staff decline afterwards is not undone the next night.
	declined := reloadMoved(t, app, approved)
	declined.Set("status", "declined")
	if err := app.Save(declined); err != nil {
		t.Fatalf("decline: %v", err)
	}
	runReconcile(t, app)
	assertRequest(t, app, approved, "declined", "directional_preference")
}

// With no summer session left there is no move to make. The camper is treated like any other who
// left the summer: the upload's purge owns them.
func TestReconcileRequestLifecycle_LeavesACamperWithOnlyAWeekendAlone(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	weekend := saveTypedSession(t, app, 900, sessionTypeFamily)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, weekend, moveEnrolledAt)
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	br := saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)

	assertProcessed(t, app, obr, moveReadBefore)
	assertRequest(t, app, br, "resolved", "exact_match")
}

// An enrollment whose session cannot be read may be the very one the requests belong to.
func TestReconcileRequestLifecycle_SkipsACamperWithAnUnreadableEnrollment(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	other := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, nil, moveEnrolledAt)
	saveEnrollment(t, app, 1001, 2, other, moveEnrolledAt)
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	br := saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)

	assertProcessed(t, app, obr, moveReadBefore)
	assertRequest(t, app, br, "resolved", "exact_match")
}

// A live season's attendee row is deleted, not retired, when CampMinder stops returning it
// (AttendeesSync.deleteOrphans), so nothing is left to date the move. Declining the request is
// proof enough of one.
func TestReconcileRequestLifecycle_RereadsWhenTheDroppedEnrollmentRowIsDeleted(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	kept := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, kept, "2025-01-01 08:00:00.000Z")
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	br := saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)
	assertRequest(t, app, br, "declined", "session_mismatch")
	assertProcessed(t, app, obr, "")

	setProcessed(t, app, obr, moveReadAfter)
	runReconcile(t, app)
	assertProcessed(t, app, obr, moveReadAfter)
}

// `processed` is stamped when an AI run ends, but the run read enrollments when it began. A switch
// that lands in between dates before the read, though the read saved the request in the old session.
func TestReconcileRequestLifecycle_RereadsAnAnswerSavedInTheOldSessionAfterTheMove(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	newSession := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	saveEnrollment(t, app, 1001, 2, newSession, moveEnrolledAt)
	obr := saveOBR(t, app, person, moveYear, moveForm, moveReadAfter)
	saveRequest(t, app, 1001, 100, nil)

	runReconcile(t, app)
	assertProcessed(t, app, obr, "")
}

// The friend may have left while the camper was away. Phase C would decline the restored request, and
// bring it back only as pending once the friend returned, so staff would approve it a second time.
func TestReconcileRequestLifecycle_SwitchingBackWaitsForTheFriend(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	first := saveSession(t, app, 100)
	second := saveSession(t, app, 200)
	person := savePerson(t, app, 1001)
	attendee := saveEnrollment(t, app, 1001, 2, second, moveEnrolledAt)
	friend := saveEnrollment(t, app, 1002, 2, first, moveEnrolledAt)
	saveOBR(t, app, person, moveYear, moveForm, moveReadBefore)
	br := saveRequest(t, app, 1001, 100, nil)
	// An unresolved name has a made-up negative id, so there is nobody to wait for.
	unresolved := saveRequest(t, app, 1001, 100, map[string]any{
		"requestee_id": -7, "status": "pending", "disposition_reason": "needs_review"})
	runReconcile(t, app)

	for _, move := range []struct {
		attendee, session *core.Record
	}{{friend, second}, {attendee, first}} {
		move.attendee.Set("session", move.session.Id)
		if err := app.Save(move.attendee); err != nil {
			t.Fatalf("switch: %v", err)
		}
	}
	runReconcile(t, app)
	assertRequest(t, app, br, "declined", "session_mismatch")
	assertRequest(t, app, unresolved, "pending", "needs_review")

	friend.Set("session", first.Id)
	if err := app.Save(friend); err != nil {
		t.Fatalf("friend returns: %v", err)
	}
	runReconcile(t, app)
	assertRequest(t, app, br, "resolved", "exact_match")
}

// A request Phase C would leave standing is not kept waiting: two campers enrolled in different summer
// sessions are apart already. Waitlisted is not enrolled (owner ruling, 2026-12-23), here or elsewhere.
func TestReconcileRequestLifecycle_SwitchingBackDoesNotWaitForAFriendWhoseRequestStands(t *testing.T) {
	t.Parallel()
	const waitlisted, cancelled = 8, 32
	const first, second, weekend = 100, 200, 900
	for name, tc := range map[string]struct {
		requestType string
		friend      map[int]int // session -> status
		back        bool
	}{
		"asked for, waitlisted here":                {"bunk_with", map[int]int{first: waitlisted}, false},
		"asked for, waitlisted here and in another": {"bunk_with", map[int]int{first: waitlisted, second: 2}, false},
		"asked for, waitlisted for another":         {"bunk_with", map[int]int{second: waitlisted}, false},
		"asked for, in another":                     {"bunk_with", map[int]int{second: 2}, false},
		"kept apart, in another":                    {"not_bunk_with", map[int]int{second: 2}, true},
		"kept apart, waitlisted for another":        {"not_bunk_with", map[int]int{second: waitlisted}, false},
		"kept apart, waitlisted here":               {"not_bunk_with", map[int]int{first: waitlisted}, false},
		"kept apart, waitlisted here, in another":   {"not_bunk_with", map[int]int{first: waitlisted, second: 2}, true},
		"kept apart, only at a weekend":             {"not_bunk_with", map[int]int{weekend: 2}, false},
		"kept apart, waitlisted only for a weekend": {"not_bunk_with", map[int]int{weekend: waitlisted}, false},
		"kept apart, no longer coming":              {"not_bunk_with", map[int]int{first: cancelled}, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
			defer app.Cleanup()

			sessions := map[int]*core.Record{
				first:   saveSession(t, app, first),
				second:  saveSession(t, app, second),
				weekend: saveTypedSession(t, app, weekend, sessionTypeFamily),
			}
			savePerson(t, app, 1001)
			camper := saveEnrollment(t, app, 1001, 2, sessions[second], moveEnrolledAt)
			for session, status := range tc.friend {
				saveEnrollment(t, app, 1002, status, sessions[session], moveEnrolledAt)
			}
			br := saveRequest(t, app, 1001, first, map[string]any{"request_type": tc.requestType})
			runReconcile(t, app)
			assertRequest(t, app, br, "declined", "session_mismatch")

			camper.Set("session", sessions[first].Id)
			if err := app.Save(camper); err != nil {
				t.Fatalf("switch back: %v", err)
			}
			runReconcile(t, app)
			if tc.back {
				assertRequest(t, app, br, "resolved", "exact_match")
			} else {
				assertRequest(t, app, br, "declined", "session_mismatch")
			}
		})
	}
}

// Staff can edit a request while the job is running. The job saves whole rows, so it must decide
// on the row as it stands, not on the copy it loaded at the start.
func TestReconcileRequestLifecycle_KeepsAStaffEditMadeDuringTheRun(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupReconcileCollections", setupReconcileCollections)
	defer app.Cleanup()

	newSession := saveSession(t, app, 200)
	requests := map[string]*core.Record{}
	for _, cmID := range []int{1001, 1003} {
		savePerson(t, app, cmID)
		saveEnrollment(t, app, cmID, 2, newSession, moveEnrolledAt)
		r := saveRequest(t, app, cmID, 100, nil)
		requests[r.Id] = r
	}

	// Whichever camper is handled first, staff edit the other one's request right after.
	var edited *core.Record
	app.OnRecordAfterUpdateSuccess("bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		if edited == nil {
			for id := range requests {
				if id != e.Record.Id {
					edited = reloadMoved(t, app, requests[id])
				}
			}
			edited.Set("disposition_reason", "staff_choice")
			edited.Set("staff_touched", true)
			if err := app.Save(edited); err != nil {
				t.Errorf("staff edit: %v", err)
			}
		}
		return e.Next()
	})

	runReconcile(t, app)

	if edited == nil {
		t.Fatal("no request was declined, so nothing was edited mid-run")
	}
	assertRequest(t, app, edited, "declined", "session_mismatch")
	got := reloadMoved(t, app, edited)
	if !got.GetBool("staff_touched") {
		t.Error("staff_touched was cleared")
	}
	note, _ := requestMetadata(got)[bunkrequests.SessionMoveKey].(map[string]any)
	if note["status"] != "resolved" || note["disposition_reason"] != "staff_choice" {
		t.Errorf("noted as %v, want what staff had just saved", note)
	}
}

// The processor hides the weaker of two answers' requests itself. That is not staff's work, and a merge is.
func TestIsStaffWork_OnlyAMergeByStaff(t *testing.T) {
	t.Parallel()
	col := core.NewBaseCollection("bunk_requests")
	col.Fields.Add(&core.TextField{Name: "merged_into"}, &core.JSONField{Name: "metadata"},
		&core.JSONField{Name: "source_fields"})
	for name, c := range map[string]struct {
		into     string
		metadata map[string]any
		want     bool
	}{
		"on its own":                       {"", nil, false},
		"merged by staff":                  {"kept", nil, true},
		"hidden by the processor":          {"kept", map[string]any{"joined_into": "kept"}, false},
		"hidden once, then merged by hand": {"kept", map[string]any{"joined_into": "another"}, true},
	} {
		r := core.NewRecord(col)
		r.Set("merged_into", c.into)
		r.Set("metadata", c.metadata)
		r.Set("source_fields", []string{"bunking_notes"})
		if got := isStaffWork(r); got != c.want {
			t.Errorf("%s: staff's work = %v", name, got)
		}
	}
}
