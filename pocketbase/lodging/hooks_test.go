package lodging

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	gosync "sync"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/camp/kindred/pocketbase/sync"
)

// setupCollections creates minimal lodging_units and lodging_assignments
// collections (plus the draft twin) in the test app — only the fields the
// guards read. The production schema has many more.
//
// `units` is declared exactly as 1500000134 declares it on BOTH placement
// tables: multi-valued (MaxSelect 20), OPTIONAL, and cascadeDelete false.
// All three matter to what the guards have to do. Optional is why a placement
// can end up naming no cabin at all; cascadeDelete false is why deleting a
// unit shrinks a placement's set rather than removing the row.
//
// Keeping this fixture level with the migration is not housekeeping, it is the
// difference between a suite that tests something and one that does not
// (kindred#1921). While it still declared the single-valued `unit`/`merge`
// columns 1500000134 had already dropped, every test below passed green
// against a guardAssignmentGrain that rejected 100% of writes to a real
// database, and against a guardUnitDelete that could not see a placement at
// all.
func setupCollections(t *testing.T, app core.App) {
	t.Helper()

	// lodging_areas exists here only because guardUnitYear follows
	// lodging_units.area into it (1500000141 gave BOTH tables a year).
	// `code` is what the guard's error message prints, so it is not optional
	// decoration.
	areas := core.NewBaseCollection("lodging_areas")
	areas.Fields.Add(&core.TextField{Name: "code", Required: true})
	areas.Fields.Add(&core.TextField{Name: "name", Required: true})
	areas.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(areas); err != nil {
		t.Fatalf("save lodging_areas: %v", err)
	}
	areasCol, areasErr := app.FindCollectionByNameOrId("lodging_areas")
	if areasErr != nil {
		t.Fatalf("find lodging_areas: %v", areasErr)
	}

	units := core.NewBaseCollection("lodging_units")
	units.Fields.Add(&core.TextField{Name: "code", Required: true})
	units.Fields.Add(&core.TextField{Name: "name", Required: true})
	units.Fields.Add(&core.BoolField{Name: "is_active"})
	units.Fields.Add(&core.BoolField{Name: "is_container"})
	// year backs guardUnitYear (1500000141 makes it required in production;
	// left optional here, as elsewhere in this fixture, so newUnit's callers
	// that predate the year dimension are not forced to supply one).
	units.Fields.Add(&core.NumberField{Name: "year"})
	// OPTIONAL here, REQUIRED in production (1500000116). Every fixture helper
	// in this file predates the area dimension and creates units without one;
	// making this required would fail ~20 tests for a reason none of them is
	// about. Same reasoning as `year` above.
	units.Fields.Add(&core.RelationField{
		Name: "area", CollectionId: areasCol.Id, MaxSelect: 1,
	})
	// Self-relation. CollectionId is set after the first Save, below, because
	// the collection has no id until it exists.
	if err := app.Save(units); err != nil {
		t.Fatalf("save lodging_units: %v", err)
	}

	// Distinct name rather than reusing `err`: it would otherwise stay live
	// (via this `:=`) all the way to the placement blocks' own `if err :=`
	// below and turn those pre-existing lines into govet shadow reports.
	unitsSelf, selfErr := app.FindCollectionByNameOrId("lodging_units")
	if selfErr != nil {
		t.Fatalf("find lodging_units: %v", selfErr)
	}
	unitsSelf.Fields.Add(&core.RelationField{
		Name: "parent_unit", CollectionId: unitsSelf.Id, MaxSelect: 1,
	})
	if err := app.Save(unitsSelf); err != nil {
		t.Fatalf("add parent_unit: %v", err)
	}

	unitsCol, err := app.FindCollectionByNameOrId("lodging_units")
	if err != nil {
		t.Fatalf("find lodging_units: %v", err)
	}

	// Minimal stand-in for camp_sessions, which the real lodging_availability
	// and lodging_assignments* tables carry a required relation to
	// (1500000118, 1500000119). No fields of its own are read by anything
	// under test -- it exists only so those relations have a collection to
	// point at.
	sessions := core.NewBaseCollection("camp_sessions")
	if err := app.Save(sessions); err != nil {
		t.Fatalf("save camp_sessions: %v", err)
	}
	sessionsCol, sessionsErr := app.FindCollectionByNameOrId("camp_sessions")
	if sessionsErr != nil {
		t.Fatalf("find camp_sessions: %v", sessionsErr)
	}

	// The confirmed board and the draft grain (1500000132) carry the SAME
	// placement shape after 1500000134. Staff hold bunking.manage on the draft,
	// so a write can arrive straight at the PocketBase REST API without passing
	// through the FastAPI schemas that enforce the grain rule.
	for _, name := range []string{"lodging_assignments", "lodging_assignments_draft"} {
		placements := core.NewBaseCollection(name)
		placements.Fields.Add(&core.RelationField{
			Name: "units", CollectionId: unitsCol.Id, MaxSelect: 20,
		})
		placements.Fields.Add(&core.RelationField{
			Name: "session", CollectionId: sessionsCol.Id, MaxSelect: 1,
		})
		placements.Fields.Add(&core.NumberField{Name: "household_cm_id"})
		placements.Fields.Add(&core.NumberField{Name: "person_cm_id"})
		placements.Fields.Add(&core.NumberField{Name: "year"})
		if err := app.Save(placements); err != nil {
			t.Fatalf("save %s: %v", name, err)
		}
	}

	// lodging_availability (1500000118) is the fourth year-scoped-unit-ref
	// table guardUnitYear watches, and the only one of the four that carries a
	// SINGLE `unit` relation rather than the multi-valued `units`.
	availability := core.NewBaseCollection("lodging_availability")
	availability.Fields.Add(&core.RelationField{
		Name: "unit", CollectionId: unitsCol.Id, MaxSelect: 1,
	})
	availability.Fields.Add(&core.RelationField{
		Name: "session", CollectionId: sessionsCol.Id, MaxSelect: 1,
	})
	availability.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(availability); err != nil {
		t.Fatalf("save lodging_availability: %v", err)
	}

	aliases := core.NewBaseCollection("lodging_unit_aliases")
	aliases.Fields.Add(&core.TextField{Name: "alias_string", Required: true})
	// member_units, valid_from_year and valid_to_year back sync.AliasResolver.
	aliases.Fields.Add(&core.RelationField{
		Name: "member_units", CollectionId: unitsCol.Id, MaxSelect: 20,
	})
	aliases.Fields.Add(&core.NumberField{Name: "valid_from_year"})
	aliases.Fields.Add(&core.NumberField{Name: "valid_to_year"})
	if err := app.Save(aliases); err != nil {
		t.Fatalf("save lodging_unit_aliases: %v", err)
	}
	// Distinct name rather than reusing `err`: a second `:=` on it would keep
	// the outer binding live past the `if err := app.Save(...)` blocks above
	// and turn each of them into a govet shadow report.
	aliasesCol, aliasErr := app.FindCollectionByNameOrId("lodging_unit_aliases")
	if aliasErr != nil {
		t.Fatalf("find lodging_unit_aliases: %v", aliasErr)
	}

	issues := core.NewBaseCollection("lodging_ingest_issues")
	issues.Fields.Add(&core.TextField{Name: "kind"})
	issues.Fields.Add(&core.TextField{Name: "raw_value"})
	issues.Fields.Add(&core.NumberField{Name: "year"})
	issues.Fields.Add(&core.NumberField{Name: "household_cm_id"})
	issues.Fields.Add(&core.NumberField{Name: "person_cm_id"})
	issues.Fields.Add(&core.BoolField{Name: "is_resolved"})
	issues.Fields.Add(&core.TextField{Name: "resolution_note"})
	issues.Fields.Add(&core.RelationField{
		Name: "resolved_alias", CollectionId: aliasesCol.Id, MaxSelect: 1,
	})
	// source_field and confirmed_session_cm_id are what
	// sync.IssueRecorder.AnsweredRows filters on to find the rows the sync's
	// history attribution closes.
	issues.Fields.Add(&core.TextField{Name: "source_field"})
	issues.Fields.Add(&core.NumberField{Name: "confirmed_session_cm_id"})
	if err := app.Save(issues); err != nil {
		t.Fatalf("save lodging_ingest_issues: %v", err)
	}
}

func newAlias(t *testing.T, app core.App, aliasString string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("lodging_unit_aliases")
	if err != nil {
		t.Fatalf("find lodging_unit_aliases: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("alias_string", aliasString)
	if err := app.Save(r); err != nil {
		t.Fatalf("save alias %q: %v", aliasString, err)
	}
	return r
}

func newResolvedIssue(t *testing.T, app core.App, rawValue, aliasID string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("lodging_ingest_issues")
	if err != nil {
		t.Fatalf("find lodging_ingest_issues: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("kind", "unresolved_alias")
	r.Set("raw_value", rawValue)
	r.Set("is_resolved", true)
	r.Set("resolved_alias", aliasID)
	if err := app.Save(r); err != nil {
		t.Fatalf("save issue %q: %v", rawValue, err)
	}
	return r
}

// defaultFixtureYear is the year every year-UNAWARE fixture helper in this
// file stamps onto the rows it creates -- newPlacement's placements, and,
// since guardUnitYear started reading it, newUnit's units too. Its value has
// no significance beyond being the SAME constant on both sides: guardUnitYear
// refuses a placement whose year disagrees with a unit it names, so a unit
// fixture stamped with a different year than the placement fixture would fail
// every pre-existing test in this file once the guard was wired, for a reason
// having nothing to do with what each test actually exercises. The
// TestGuardUnitYear* tests are exactly the ones that need years to DISAGREE,
// which is why they seed their own units directly via seedUnit instead of
// going through newUnit.
const defaultFixtureYear = 2026

func newUnit(t *testing.T, app core.App, code, name string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("lodging_units")
	if err != nil {
		t.Fatalf("find lodging_units: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("code", code)
	r.Set("name", name)
	r.Set("is_active", true)
	r.Set("year", defaultFixtureYear)
	if err := app.Save(r); err != nil {
		t.Fatalf("save unit %q: %v", code, err)
	}
	return r
}

// mustCollection looks up a collection by name, failing the test immediately
// if it is not found. By the time guardUnitYear's tests call this,
// setupCollections has already run, so a miss here is a fixture bug -- unlike
// the ABSENT-collection case guardUnitYear itself has to tolerate at wiring
// time (TestGuardUnitYearSkipsAnAbsentCollection), which is a real production
// state (lodging_slot_merges, pre-migration) and not a test mistake.
func mustCollection(t *testing.T, app core.App, name string) *core.Collection {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(name)
	if err != nil {
		t.Fatalf("find %s: %v", name, err)
	}
	return col
}

// seedUnit creates a lodging_units row for the given year and returns its id.
// The year-aware counterpart to newUnit, for the guardUnitYear tests that need
// two units in different years rather than the one fixed year every other
// test in this file shares (defaultFixtureYear).
func seedUnit(t *testing.T, app core.App, code string, year int) string {
	t.Helper()
	r := core.NewRecord(mustCollection(t, app, "lodging_units"))
	r.Set("code", code)
	r.Set("name", "Test Building A")
	r.Set("year", year)
	if err := app.Save(r); err != nil {
		t.Fatalf("seed unit %q year %d: %v", code, year, err)
	}
	return r.Id
}

// seedArea creates a lodging_areas row for the given year and returns its id --
// the lodging_areas twin of seedUnit, for the guardUnitYear cases that need a
// unit and its area to disagree about the season.
func seedArea(t *testing.T, app core.App, code string, year int) string {
	t.Helper()
	r := core.NewRecord(mustCollection(t, app, "lodging_areas"))
	r.Set("code", code)
	r.Set("name", "Test Area A")
	r.Set("year", year)
	if err := app.Save(r); err != nil {
		t.Fatalf("seed area %q year %d: %v", code, year, err)
	}
	return r.Id
}

// seedSession creates a minimal camp_sessions row and returns its id, so a
// row under guardUnitYear's watch has something to point its `session`
// relation at.
func seedSession(t *testing.T, app core.App) string {
	t.Helper()
	r := core.NewRecord(mustCollection(t, app, "camp_sessions"))
	if err := app.Save(r); err != nil {
		t.Fatalf("seed session: %v", err)
	}
	return r.Id
}

// seedAvailability creates a lodging_availability row naming unit for the
// given year and returns its id -- the lodging_availability twin of
// seedUnit/seedArea, for the guardYearImmutable tests that need a dependent
// availability row without inlining its construction at each call site.
func seedAvailability(t *testing.T, app core.App, unit string, year int) string {
	t.Helper()
	r := core.NewRecord(mustCollection(t, app, "lodging_availability"))
	r.Set("year", year)
	r.Set("unit", unit)
	r.Set("session", seedSession(t, app))
	if err := app.Save(r); err != nil {
		t.Fatalf("seed availability for unit %q year %d: %v", unit, year, err)
	}
	return r.Id
}

// newHooksTestApp builds a fresh test app carrying the lodging fixture with
// the integrity hooks already wired, for tests that don't need to stage state
// before the guards go live (contrast the delete-guard tests above, which
// stage placements BEFORE calling wireHooks to stand in for rows written
// under an older schema).
func newHooksTestApp(t *testing.T) core.App {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	setupCollections(t, app)
	wireHooks(app)
	return app
}

// newSlotMergesTestApp is the lodging_slot_merges twin of newHooksTestApp.
//
// lodging_slot_merges is deliberately NOT part of the shared setupCollections
// fixture every other test in this file builds on --
// TestGuardUnitYearSkipsAnAbsentCollection needs it ABSENT there to pin
// wireHooks's collection-not-found skip path. So this adds it as a SEPARATE,
// later step, mirroring lodging_availability's shape (setupCollections):
// unit/session/year, since lodging_slot_merges is the second single-relation
// case ("unit", MaxSelect 1) alongside availability -- session_cm_id and
// scenario are on the production table (1500000139) but unread by any guard,
// so they are left out the same way setupCollections leaves out fields
// nothing under test reads.
//
// The collection has to exist BEFORE wireHooks runs: wireHooks's dependent-
// collection loop pre-filters yearImmutableRefs to collections that exist AT
// BIND TIME (see its own comment in hooks.go), so creating lodging_slot_merges
// afterward would leave it permanently excluded from refs for this app's
// lifetime.
func newSlotMergesTestApp(t *testing.T) core.App {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	setupCollections(t, app)

	unitsCol := mustCollection(t, app, "lodging_units")
	sessionsCol := mustCollection(t, app, "camp_sessions")

	slotMerges := core.NewBaseCollection("lodging_slot_merges")
	slotMerges.Fields.Add(&core.RelationField{
		Name: "unit", CollectionId: unitsCol.Id, MaxSelect: 1,
	})
	slotMerges.Fields.Add(&core.RelationField{
		Name: "session", CollectionId: sessionsCol.Id, MaxSelect: 1,
	})
	slotMerges.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(slotMerges); err != nil {
		t.Fatalf("save lodging_slot_merges: %v", err)
	}

	wireHooks(app)
	return app
}

// newIssue seeds an OPEN work-queue row of the given kind -- unlike
// newResolvedIssue, which hardcodes unresolved_alias and is_resolved=true.
func newIssue(
	t *testing.T, app core.App, kind, rawValue string, year, householdCMID, personCMID int,
) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("lodging_ingest_issues")
	if err != nil {
		t.Fatalf("find lodging_ingest_issues: %v", err)
	}
	r := core.NewRecord(col)
	r.Set("kind", kind)
	r.Set("raw_value", rawValue)
	r.Set("year", year)
	r.Set("household_cm_id", householdCMID)
	r.Set("person_cm_id", personCMID)
	if err := app.Save(r); err != nil {
		t.Fatalf("save issue %q: %v", rawValue, err)
	}
	return r
}

// captureStdout runs fn with os.Stdout redirected and returns everything
// written to it.
//
// This is the only way to observe app.Logger() output from outside the
// pocketbase core package: the batch handler behind it writes to a private
// DB-backed queue that a test cannot inspect directly. But with
// core.BaseAppConfig.IsDev set, the handler's BeforeAddFunc prints every log
// synchronously (on the calling goroutine, via fmt.Print) before it ever
// reaches that queue -- see core/log_printer.go -- so redirecting the
// process's stdout for the duration of fn captures it.
func captureStdout(t *testing.T, fn func()) (out string) {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatalf("os.Pipe: %v", err)
	}
	original := os.Stdout
	os.Stdout = w
	captured := make(chan string, 1)
	go func() {
		var buf bytes.Buffer
		_, _ = io.Copy(&buf, r)
		captured <- buf.String()
	}()

	// Deferred, not inline after fn(): a t.Fatalf inside fn runs via
	// runtime.Goexit, which skips everything after the call that is not
	// deferred. Without this, that path never restores os.Stdout -- every
	// later test in the process keeps writing into a closed pipe, which
	// swallows the very failure message a Fatalf inside fn was trying to
	// report. out is a named return so this can set it after fn returns
	// (normally or via Goexit) but before the reader goroutine can be
	// unblocked, which only happens once w is closed.
	defer func() {
		os.Stdout = original
		if closeErr := w.Close(); closeErr != nil {
			t.Errorf("close pipe writer: %v", closeErr)
		}
		out = <-captured
		// Reader goroutine has drained and exited by now, so closing r here
		// cannot truncate the capture. One fd per call otherwise.
		if closeErr := r.Close(); closeErr != nil {
			t.Errorf("close pipe reader: %v", closeErr)
		}
	}()

	fn()
	return ""
}

// newPlacement saves a row on one of the two placement tables WITHOUT the
// guards attached, so tests can stage the state a guard is supposed to protect.
func newPlacement(
	t *testing.T, app core.App, collection string, unitIDs []string, householdCmID, personCmID int,
) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	r := core.NewRecord(col)
	r.Set("units", unitIDs)
	r.Set("household_cm_id", householdCmID)
	r.Set("person_cm_id", personCmID)
	r.Set("year", defaultFixtureYear)
	if err := app.Save(r); err != nil {
		t.Fatalf("save %s: %v", collection, err)
	}
	return r
}

// newAssignment stages a placement on the CONFIRMED board.
func newAssignment(t *testing.T, app core.App, unitIDs []string, householdCmID, personCmID int) *core.Record {
	t.Helper()
	return newPlacement(t, app, "lodging_assignments", unitIDs, householdCmID, personCmID)
}

// newDraftAssignment stages a placement inside a saved SCENARIO. It is a
// separate helper from newAssignment because the difference between the two
// tables is the entire subject of kindred#1923(a).
func newDraftAssignment(t *testing.T, app core.App, unitIDs []string, householdCmID, personCmID int) *core.Record {
	t.Helper()
	return newPlacement(t, app, "lodging_assignments_draft", unitIDs, householdCmID, personCmID)
}

// assertUnitDeleteRefused fails unless the delete was refused BY guardUnitDelete
// having COUNTED wantCount placements.
//
// A bare `err != nil` would not have caught the bug this task exists to fix, and
// worse, would have looked like proof it was absent. While countAssignments
// still filtered on the `unit` column 1500000134 dropped, FindRecordsByFilter
// errored on the unknown field and guardUnitDelete returned THAT error — so
// against a real database the delete was refused for a reason with nothing to
// do with whether anything is placed, including for units nothing references.
// Matching the staff-facing sentence tells a refusal from the guard apart from
// a refusal from a broken query, and matching the count tells a guard that
// found the placement apart from one that found some other row.
//
// The count is matched on a DIGIT BOUNDARY, not as a bare substring.
// `strings.Contains(msg, "1 lodging placement")` is also satisfied by "11
// lodging placement(s)", so a guard that double-counted a unit's references
// into a two-digit number would still pass a wantCount of 1 or 2. This helper
// is the only correctness check on a destructive-delete guard, which makes a
// false pass here worse than no assertion at all: it reads as proof.
var placementCountRe = regexp.MustCompile(`(?:^|\D)(\d+) lodging placement`)

func assertUnitDeleteRefused(t *testing.T, err error, wantCount int) {
	t.Helper()
	if err == nil {
		t.Fatal("expected the delete to be refused, got nil error")
	}
	msg := err.Error()
	if !strings.Contains(msg, "Set it inactive instead") {
		t.Fatalf("the delete was refused, but not by guardUnitDelete: %v", err)
	}
	m := placementCountRe.FindStringSubmatch(msg)
	if m == nil {
		t.Fatalf("guardUnitDelete reported no placement count at all: %q", msg)
	}
	if m[1] != strconv.Itoa(wantCount) {
		t.Fatalf("guardUnitDelete counted %s placement(s), want %d: %q", m[1], wantCount, msg)
	}
}

func TestDeletingAUnitWithAnAssignmentIsBlocked(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	unit := newUnit(t, app, "ridge-a", "Ridge A")
	newAssignment(t, app, []string{unit.Id}, 2000001, 0)

	wireHooks(app)

	assertUnitDeleteRefused(t, app.Delete(unit), 1)
	if _, err := app.FindRecordById("lodging_units", unit.Id); err != nil {
		t.Fatalf("unit should still exist after a blocked delete: %v", err)
	}
}

// TestGuardUnitDeleteSeesDraftPlacements closes kindred#1923(a). Until this,
// countAssignments looked at the confirmed board only, so a unit that nothing
// had been confirmed into deleted cleanly however many scenarios had parties
// in it.
//
// It is a user-facing tightening, and deliberate: lodging_units is deletable
// from /manage/lodging by anyone holding bunking.manage, typically a different
// person from whoever built the scenario the delete would empty. `units` is
// cascadeDelete:false, so the draft rows are not removed — PocketBase's own
// cleanup strips this id out of each one and re-saves it unvalidated, leaving
// parties sitting in a scenario with no cabin and nothing to say why.
func TestGuardUnitDeleteSeesDraftPlacements(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	// Nothing on the confirmed board at all — the whole point.
	unit := newUnit(t, app, "ridge-a", "Ridge A")
	newDraftAssignment(t, app, []string{unit.Id}, 2000001, 0)

	wireHooks(app)

	assertUnitDeleteRefused(t, app.Delete(unit), 1)
	if _, err := app.FindRecordById("lodging_units", unit.Id); err != nil {
		t.Fatalf("unit should still exist after a blocked delete: %v", err)
	}
}

// The two grains are SUMMED, not short-circuited. A guard that returned on the
// first non-empty table would still refuse this delete, so only the count in
// the message distinguishes it — and staff acting on "1 placement" when there
// are two would go looking in the wrong place.
func TestDeletingAUnitCountsBothGrainsTogether(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	unit := newUnit(t, app, "ridge-a", "Ridge A")
	newAssignment(t, app, []string{unit.Id}, 2000001, 0)
	newDraftAssignment(t, app, []string{unit.Id}, 2000002, 0)

	wireHooks(app)

	assertUnitDeleteRefused(t, app.Delete(unit), 2)
}

// A unit sitting SECOND in a placement's set — what a merged slot became when
// 1500000134 collapsed lodging_merges into `units`. This is the case the old
// guardMergeDelete covered and the one a filter that only inspects the first
// member of the set would silently drop, releasing a room out from under an
// occupied two-room slot (spec §3.4).
func TestDeletingAUnitHeldAsALaterMemberIsBlocked(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	first := newUnit(t, app, "ridge-a", "Ridge A")
	second := newUnit(t, app, "ridge-b", "Ridge B")
	newAssignment(t, app, []string{first.Id, second.Id}, 2000001, 0)

	wireHooks(app)

	assertUnitDeleteRefused(t, app.Delete(second), 1)
}

// The guard has to RELEASE units too, or nothing is ever deletable and §3.8's
// "deactivate, don't delete" becomes "you cannot delete."
//
// The staged siblings are what give this test teeth. Both placement tables hold
// rows here, just not rows naming this unit, so it fails against a filter that
// matches every row once any set is non-empty, and it fails against a filter
// that errors — the exact state guardUnitDelete was in against a real database
// before this change, where every unit was undeletable for the wrong reason.
func TestDeletingAnUnusedUnitIsAllowed(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	occupied := newUnit(t, app, "ridge-a", "Ridge A")
	newAssignment(t, app, []string{occupied.Id}, 2000001, 0)
	newDraftAssignment(t, app, []string{occupied.Id}, 2000002, 0)

	free := newUnit(t, app, "ridge-b", "Ridge B")

	wireHooks(app)

	if err := app.Delete(free); err != nil {
		t.Fatalf("expected an unreferenced unit to delete cleanly, got: %v", err)
	}
}

// newUnits stages n units and returns their ids, so a grain case can ask for a
// set of a given SIZE without caring which rooms are in it.
func newUnits(t *testing.T, app core.App, n int) []string {
	t.Helper()
	ids := make([]string, 0, n)
	for i := range n {
		code := fmt.Sprintf("ridge-%d", i)
		ids = append(ids, newUnit(t, app, code, "Ridge "+code).Id)
	}
	return ids
}

// TestAssignmentGrainXor pins the CONFIRMED board's truth table after
// 1500000134 collapsed unit/merge into `units`.
//
// The target half of the rule changed shape, not intent. "Exactly one of unit
// or merge" is now "at least one unit": a merged slot is a set of two or more,
// which used to be the `merge` branch and is now indistinguishable from any
// other placement, so the only target state left to reject is a set holding
// NOTHING. That mirrors sync.ValidateAssignmentGrain's ErrGrainNoPlacement for
// the writes that never pass through the sync package — a POST straight at the
// PocketBase REST API, and 1500000134's own backfill.
func TestAssignmentGrainXor(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name          string
		unitCount     int
		householdCmID int
		personCmID    int
		wantErr       bool
	}{
		{"household in one room", 1, 2000001, 0, false},
		{"person in one room", 1, 0, 1000001, false},
		// What used to be the `merge` branch. Legal, and no longer special.
		{"household across two rooms", 2, 2000001, 0, false},
		{"no units at all", 0, 2000001, 0, true},
		{"both household and person", 1, 2000001, 1000001, true},
		{"neither household nor person", 1, 0, 0, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app, err := testapp.NewTestApp()
			if err != nil {
				t.Fatalf("NewTestApp: %v", err)
			}
			defer app.Cleanup()

			setupCollections(t, app)
			unitIDs := newUnits(t, app, tc.unitCount)

			wireHooks(app)

			col, err := app.FindCollectionByNameOrId("lodging_assignments")
			if err != nil {
				t.Fatalf("find lodging_assignments: %v", err)
			}
			r := core.NewRecord(col)
			r.Set("units", unitIDs)
			r.Set("household_cm_id", tc.householdCmID)
			r.Set("person_cm_id", tc.personCmID)
			r.Set("year", defaultFixtureYear)

			saveErr := app.Save(r)
			if tc.wantErr && saveErr == nil {
				t.Fatal("expected the illegal grain combination to be rejected")
			}
			if !tc.wantErr && saveErr != nil {
				t.Fatalf("expected a legal grain combination to save, got: %v", saveErr)
			}
		})
	}
}

// A PRODUCTION-BOOT constraint, not a redundant restatement of the case above.
//
// On the deploy that ships this branch, migration 1500000134 runs against an
// image already carrying the guard below it. Its backfill writes exactly one
// shape — a non-empty `units` on a row whose party grain the database already
// held — and it writes it with app.saveNoValidate(). That does NOT bypass this
// hook: withValidations skips FIELD validation only, and Save and
// SaveNoValidate both reach BaseApp.save, which fires OnRecordUpdate either
// way. So if guardAssignmentGrain ever stops accepting this shape, the
// migration throws, every pending migration rolls back with it (they share one
// transaction), and the container crash-loops.
//
// It reproduces the backfill's own write ORDER: the row exists first with the
// party grain and no units, exactly as the pre-134 rows did, and `units` is
// added by a second save. The table-driven case above only ever creates.
func TestABackfillShapedRowPassesTheGrainGuard(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	unit := newUnit(t, app, "ridge-a", "Ridge A")
	// Staged before wiring, standing in for a row written under the old schema.
	row := newAssignment(t, app, nil, 2000001, 0)

	wireHooks(app)

	row.Set("units", []string{unit.Id})
	if err := app.SaveNoValidate(row); err != nil {
		t.Fatalf(
			"1500000134's backfill write must pass guardAssignmentGrain or the "+
				"deploy crash-loops on boot, got: %v", err)
	}
}

// The DRAFT mirror of TestABackfillShapedRowPassesTheGrainGuard, above.
//
// 1500000134 backfills BOTH placement tables through the same
// app.saveNoValidate() loop (PLACEMENT_TABLES in the migration), and that
// save fires guardDraftAssignmentGrain on lodging_assignments_draft exactly as
// it fires guardAssignmentGrain on lodging_assignments. Only the confirmed
// side had a pin; a change to guardDraftAssignmentGrain that started
// rejecting the backfill's own shape would crash-loop the boot with nothing
// here to catch it first.
//
// guardDraftAssignmentGrain does not gate on `units` at all -- an empty set is
// a row that places nobody, not an error -- so this is really pinning that the
// party grain staged before wireHooks survives the units-only second save
// unharmed. This two-step save is now the main reason the guard must keep
// tolerating an empty set: kindred#1974 retired the tombstone that used to be
// the other one. The genuinely dangerous backfill shape is a row whose party grain
// is NEITHER household nor person: guardDraftAssignmentGrain rejects that
// regardless of units (TestDraftAssignmentGrainXor's "neither household nor
// person" case), so if the migration ever saveNoValidate'd such a row it would
// throw, roll back every pending migration, and crash-loop the boot. Nothing
// here manufactures that row: placementUnits in 1500000134 only calls
// app.saveNoValidate() for a row whose unit/merge/merge_draft target resolved
// to something, and the dev DB holds zero rows with a resolvable target and no
// party grain. Production state is not known (kindred#1917), which is the
// premise the migration's backfill is written around, not something this test
// can close.
func TestABackfillShapedDraftRowPassesTheGrainGuard(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	unit := newUnit(t, app, "ridge-a", "Ridge A")
	// Staged before wiring, standing in for a row written under the old schema.
	row := newDraftAssignment(t, app, nil, 2000001, 0)

	wireHooks(app)

	row.Set("units", []string{unit.Id})
	if err := app.SaveNoValidate(row); err != nil {
		t.Fatalf(
			"1500000134's backfill write must pass guardDraftAssignmentGrain or "+
				"the deploy crash-loops on boot, got: %v", err)
	}
}

// TestDraftAssignmentGrainXor is the backstop for a DIRECT write to the draft
// table, which 1500000132 widened who can make: staff hold bunking.manage on
// lodging_assignments_draft, so a POST straight to the PocketBase REST API
// never passes through PartyGrainRequest._exactly_one_grain in the FastAPI
// schemas. Same reasoning as guardUnitParentCycle, which exists because
// 1500000130 widened who can write lodging_units.
//
// The TARGET rule is deliberately NOT the truth table's, and neither
// 1500000134 nor kindred#1974 changed that. An EMPTY `units` set on a draft row
// is tolerated, which is why guardAssignmentGrain -- which rejects exactly that
// -- cannot simply be re-bound here. It no longer MEANS anything (it was the
// tombstone until #1974 removed the mirror from under a scenario; the API now
// refuses to create one), but 1500000134's two-step backfill and
// deleteRefRecords both produce the shape, so rejecting it would break paths
// this guard does not own. Only the party grain is enforced.
func TestDraftAssignmentGrainXor(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name          string
		unitCount     int
		householdCmID int
		personCmID    int
		wantErr       bool
	}{
		{"household in one room", 1, 2000001, 0, false},
		{"person in one room", 1, 0, 1000001, false},
		{"household across two rooms", 2, 2000001, 0, false},
		// Illegal on the truth table, tolerated here -- see the comment above.
		{"no units at all is tolerated", 0, 2000001, 0, false},
		{"both household and person", 1, 2000001, 1000001, true},
		{"neither household nor person", 1, 0, 0, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app, err := testapp.NewTestApp()
			if err != nil {
				t.Fatalf("NewTestApp: %v", err)
			}
			defer app.Cleanup()

			setupCollections(t, app)
			unitIDs := newUnits(t, app, tc.unitCount)

			wireHooks(app)

			col, err := app.FindCollectionByNameOrId("lodging_assignments_draft")
			if err != nil {
				t.Fatalf("find lodging_assignments_draft: %v", err)
			}
			r := core.NewRecord(col)
			r.Set("units", unitIDs)
			r.Set("household_cm_id", tc.householdCmID)
			r.Set("person_cm_id", tc.personCmID)
			r.Set("year", defaultFixtureYear)

			saveErr := app.Save(r)
			if tc.wantErr && saveErr == nil {
				t.Fatal("expected the illegal grain combination to be rejected")
			}
			if !tc.wantErr && saveErr != nil {
				t.Fatalf("expected a legal draft row to save, got: %v", saveErr)
			}
		})
	}
}

// Deleting an alias that a resolved queue item points at is the one path that
// SILENCES the work queue permanently. IssueRecorder.Flush writes is_resolved
// only on create (lodging_issues.go), so a re-encountered cabin string updates
// the existing row without reopening it — the string never returns to the
// queue, and the placement never resolves again.
func TestDeletingAnAliasBehindAResolvedIssueIsBlocked(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	alias := newAlias(t, app, "legacy label")
	newResolvedIssue(t, app, "legacy label", alias.Id)

	wireHooks(app)

	if err := app.Delete(alias); err == nil {
		t.Fatal("expected the delete to be blocked, got nil error")
	}
	if _, err := app.FindRecordById("lodging_unit_aliases", alias.Id); err != nil {
		t.Fatalf("alias should still exist after a blocked delete: %v", err)
	}
}

func TestDeletingAnAliasNoIssuePointsAtIsAllowed(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	alias := newAlias(t, app, "unreferenced label")

	wireHooks(app)

	if err := app.Delete(alias); err != nil {
		t.Fatalf("expected an unreferenced alias to delete cleanly, got: %v", err)
	}
}

// The admin UI reopens the queue row before deleting, which both restores the
// work item and clears the reference. That sequence must be permitted, or the
// UI's own delete path is unreachable.
func TestDeletingAnAliasIsAllowedOnceItsIssueIsReopened(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	alias := newAlias(t, app, "legacy label")
	issue := newResolvedIssue(t, app, "legacy label", alias.Id)

	wireHooks(app)

	issue.Set("is_resolved", false)
	issue.Set("resolved_alias", "")
	if err := app.Save(issue); err != nil {
		t.Fatalf("reopen issue: %v", err)
	}

	if err := app.Delete(alias); err != nil {
		t.Fatalf("expected the delete to be allowed once reopened, got: %v", err)
	}
}

// #1899: unitTree.ts filters the picker, but nothing stopped a direct write,
// and 1500000130 widened who can make one. A cycle would hang a descendant
// walk, and the only two walks that exist -- HasParentCycle here and
// descendantIds in unitTree.ts -- both carry visited guards.
func TestSelfParentingAUnitIsBlocked(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	unit := newUnit(t, app, "ridge-a", "Ridge A")

	wireHooks(app)

	unit.Set("parent_unit", unit.Id)
	if err := app.Save(unit); err == nil {
		t.Fatal("expected self-parenting to be blocked, got nil error")
	}
}

func TestAdoptingADescendantAsParentIsBlocked(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	building := newUnit(t, app, "bldg", "Building")
	room := newUnit(t, app, "bldg-1", "Building Room 1")
	room.Set("parent_unit", building.Id)
	if err := app.Save(room); err != nil {
		t.Fatalf("seeding the child link: %v", err)
	}

	wireHooks(app)

	// Building adopting its own child closes a two-node loop.
	building.Set("parent_unit", room.Id)
	if err := app.Save(building); err == nil {
		t.Fatal("expected adopting a descendant to be blocked, got nil error")
	}
}

func TestALegalReparentStillSaves(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	upstairs := newUnit(t, app, "up", "Upstairs")
	downstairs := newUnit(t, app, "down", "Downstairs")
	room := newUnit(t, app, "r1", "Room 1")
	room.Set("parent_unit", upstairs.Id)
	if err := app.Save(room); err != nil {
		t.Fatalf("seeding the child link: %v", err)
	}

	wireHooks(app)

	room.Set("parent_unit", downstairs.Id)
	if err := app.Save(room); err != nil {
		t.Fatalf("moving a leaf between containers must be allowed, got: %v", err)
	}
}

// The guard must judge the WRITE, not the stored state. A unit already sitting
// on a cycle -- data that predates the guard, which it cannot un-write -- still
// has to accept edits that leave parent_unit alone.
//
// Without the diff gate, Confirm and Deactivate both send parent_unit back
// unchanged, HasParentCycle walks the loop that was already there, and the
// PATCH fails with "That parent would create a loop in the unit tree." Bulk
// confirm then reports "Confirmed N of M" with no way to see why, and the only
// escape is clearing parent_unit by hand.
func TestAnEditThatLeavesParentUnitAloneSurvivesAPreExistingCycle(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	a := newUnit(t, app, "loop-a", "Loop A")
	b := newUnit(t, app, "loop-b", "Loop B")

	// Seed the cycle BEFORE wiring, standing in for rows written when no guard
	// existed. a -> b -> a.
	a.Set("parent_unit", b.Id)
	if seedErr := app.Save(a); seedErr != nil {
		t.Fatalf("seeding a->b: %v", seedErr)
	}
	b.Set("parent_unit", a.Id)
	if seedErr := app.Save(b); seedErr != nil {
		t.Fatalf("seeding b->a: %v", seedErr)
	}

	wireHooks(app)

	// Re-read before editing, because that is what the request path does:
	// apis.recordUpdate fetches a fresh record and loads the body onto it, and
	// PocketBase never refreshes originalData after a save. Reusing the record
	// saved above would leave Original() holding its creation-time parent ("")
	// and test a state no HTTP write can produce.
	stored, err := app.FindRecordById(collectionUnits, a.Id)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}

	// Exactly what the Confirm button sends: one unrelated field, parent_unit
	// untouched.
	stored.Set("is_confirmed", true)
	if err := app.Save(stored); err != nil {
		t.Fatalf("confirming a unit on a pre-existing cycle must be allowed, got: %v", err)
	}

	// The guard still has to bite when the write actually moves parent_unit.
	free := newUnit(t, app, "loop-c", "Loop C")
	free.Set("parent_unit", free.Id)
	if err := app.Save(free); err == nil {
		t.Fatal("expected self-parenting to still be blocked, got nil error")
	}
}

// Routing is not total: a field_zero_values row is party-less and refused by
// BOTH replay entry points (its raw_value names a FIELD, not a cabin string).
// There is a real open one in production today. Ticking it must still
// succeed -- staff corrected something real, regardless of whether a replay
// follows -- and the hook must surface the refusal rather than silently
// dropping it.
func TestReplayRefusalDoesNotBlockTheTick(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		// So app.Logger() prints synchronously (captureStdout's premise) --
		// see its doc comment.
		IsDev: true,
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	issue := newIssue(t, app, "field_zero_values", "family_cabin", 2026, 0, 0)

	wireHooks(app)

	output := captureStdout(t, func() {
		issue.Set("is_resolved", true)
		if err := app.Save(issue); err != nil {
			t.Fatalf("expected the tick to succeed despite the replay refusal, got: %v", err)
		}
	})

	if !strings.Contains(output, "Replaying a resolved lodging issue") {
		t.Fatalf("expected the hook to log the replay refusal, got: %q", output)
	}
}

// #1899 CRITICAL: replayOnResolve gated on is_resolved being true, not on the
// TRANSITION to true. Flush (sync/lodging_issues.go:196-198) re-saves an
// already-resolved row every time a replay re-hits the SAME blocker --
// occurrences and last_seen move, is_resolved does not, by design ("once
// staff tick an item, a later sync must not un-tick it"). That re-save is
// itself an update on lodging_ingest_issues, so a hook gated on the current
// value alone fires on its own re-save, replays again, re-saves again,
// forever -- reopenRecorded would break the cycle, but it runs after Flush
// returns, and Flush never returns because it is blocked inside the nested
// Save.
//
// This reproduces the exact write shape of that second half directly, rather
// than waiting for a real fan-out to arrive at it: this schema has none of
// ReplayIssue's supporting collections (persons, attendees, ...), so every
// real invocation of the replay attempt fails at newReplayScope and logs the
// same line deterministically -- which is what makes counting that line a
// reliable stand-in for counting invocations without needing the full sync
// schema or risking an actually-unbounded loop inside a test process.
func TestReplayOnResolveFiresOnceNotOnItsOwnResave(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true, // so app.Logger() prints synchronously; see captureStdout.
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	// Party-scoped, so replayOnResolve routes to sync.ReplayIssue.
	issue := newIssue(t, app, "no_session", "Ridge A 7", 2026, 2000001, 0)

	wireHooks(app)

	const marker = "Replaying a resolved lodging issue"

	output := captureStdout(t, func() {
		// The nightly sync's ROUTINE case, and the one the wasResolved half of
		// the gate alone does not cover: Flush bumping occurrences/last_seen on
		// a row that is still OPEN. False -> false must not replay-attempt at
		// all -- a gate written as "skip only when it WAS already resolved"
		// lets this one through, since wasResolved is false here too, and every
		// re-hit open row would then pay a full ~1-2s newReplayScope on every
		// sync.
		issue.Set("raw_value", "Ridge A 7") // no-op write: same value, still false
		if err := app.Save(issue); err != nil {
			t.Fatalf("touching the still-open issue: %v", err)
		}

		// The staff tick: a real false -> true transition. Every version of
		// the hook, buggy or fixed, must replay-attempt exactly once for this.
		issue.Set("is_resolved", true)
		if err := app.Save(issue); err != nil {
			t.Fatalf("resolving the issue: %v", err)
		}

		// What Flush does to a row a replay re-hits: reload it and save it
		// again with is_resolved UNCHANGED. A gate on the current value alone
		// cannot tell this apart from the first save and replay-attempts again.
		reloaded, err := app.FindRecordById("lodging_ingest_issues", issue.Id)
		if err != nil {
			t.Fatalf("reloading the issue: %v", err)
		}
		reloaded.Set("is_resolved", true) // no-op write: already true
		if err := app.Save(reloaded); err != nil {
			t.Fatalf("re-saving the already-resolved issue: %v", err)
		}
	})

	if got := strings.Count(output, marker); got != 1 {
		t.Fatalf(
			"replayOnResolve replay-attempted %d time(s) across an open-row "+
				"touch, one resolve, and one same-value resave, want 1 (log: %q)",
			got, output)
	}
}

// #1899 CRITICAL, found in the final review: ignoreIngestIssue
// (frontend/src/services/lodgingCrud.ts) resolves a party-less row with
// resolved_alias deliberately left empty -- that emptiness is the marker
// distinguishing an ignore from a mapping. Before this fix, replayOnResolve
// had no check for it: the PATCH is a genuine false -> true transition, so it
// routed straight to ReplayPartylessIssue, which accepts unresolved_alias
// unconditionally. In production that fans out over every party who wrote the
// string, re-fails identically for all of them since no alias exists,
// Flush writes the re-observation onto the row staff just ticked, and
// reopenRecorded flips is_resolved back to false -- staff see a success toast
// and the row is still there.
//
// This schema has none of ReplayPartylessIssue's supporting collections
// (persons, attendees, ...), so a replay attempt that reaches it fails
// deterministically before ever reaching that far -- which is exactly what
// makes counting the replay-attempt log line a reliable stand-in for "was a
// replay attempted at all," the same technique as
// TestReplayRefusalDoesNotBlockTheTick and
// TestReplayOnResolveFiresOnceNotOnItsOwnResave.
func TestIgnoringAPartylessRowDoesNotAttemptAReplay(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true, // so app.Logger() prints synchronously; see captureStdout.
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	// Party-less kind, no resolved_alias -- the exact shape ignoreIngestIssue
	// writes for "not a cabin name."
	issue := newIssue(t, app, "unresolved_alias", "Not A Cabin", 2026, 0, 0)

	wireHooks(app)

	const marker = "Replaying a resolved lodging issue"

	output := captureStdout(t, func() {
		// The ignore: is_resolved goes true, resolved_alias stays untouched
		// (empty), same as ignoreIngestIssue's PATCH body.
		issue.Set("is_resolved", true)
		issue.Set("resolution_note", "Not a cabin name")
		if err := app.Save(issue); err != nil {
			t.Fatalf("ignoring the issue: %v", err)
		}
	})

	if got := strings.Count(output, marker); got != 0 {
		t.Fatalf("ignoring a party-less row attempted %d replay(s), want 0 (log: %q)", got, output)
	}
}

// #1899: the positive control for the two tests above, which the review
// caught was missing. Neither TestIgnoringAPartylessRowDoesNotAttemptAReplay
// nor TestReplayOnResolveFiresOnceNotOnItsOwnResave pins the case where a
// party-less row genuinely IS mapped: the former's issue never gets
// resolved_alias set at all, and the latter is party-scoped. Mutating the
// guard to `if !partyScoped && isPartylessAliasKind` -- skipping replay for
// EVERY party-less alias row, mapped or not -- left both Go suites green,
// silently reverting this PR's headline feature (replay on resolve) to "wait
// for the next sync" for the commonest row shape. This pins the guard's
// negative: it must NOT fire when resolved_alias is set.
func TestMappingAPartylessRowStillAttemptsAReplay(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true, // so app.Logger() prints synchronously; see captureStdout.
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	alias := newAlias(t, app, "Mapped Cabin")
	issue := newIssue(t, app, "unresolved_alias", "Mapped Cabin", 2026, 0, 0)

	wireHooks(app)

	const marker = "Replaying a resolved lodging issue"

	output := captureStdout(t, func() {
		// The map: is_resolved goes true AND resolved_alias is set, same as
		// mapUnresolvedAlias's PATCH body -- unlike the ignore tests above.
		issue.Set("is_resolved", true)
		issue.Set("resolved_alias", alias.Id)
		if err := app.Save(issue); err != nil {
			t.Fatalf("mapping the issue: %v", err)
		}
	})

	if got := strings.Count(output, marker); got != 1 {
		t.Fatalf("mapping a party-less row attempted %d replay(s), want 1 (log: %q)", got, output)
	}
}

// OD-52: a cabin_conflict row stands for an Adult Reg adult on their family's
// card, whose person cabin must never become a placement. Staff dismiss it; a
// replay on that tick could only re-run the ingest for the value, re-record
// the conflict and reopen the row just dismissed. So the dismissal replays
// nothing. Counting the replay-attempt log line stands in for counting
// invocations, as in the tests around this one.
func TestDismissingACabinConflictDoesNotAttemptAReplay(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true, // so app.Logger() prints synchronously; see captureStdout.
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	issue := newIssue(t, app, "cabin_conflict", "Cabin B", 2026, 2000003, 3000003)

	wireHooks(app)

	const marker = "Replaying a resolved lodging issue"

	output := captureStdout(t, func() {
		issue.Set("is_resolved", true)
		issue.Set("resolution_note", "Dismissed by staff.")
		if err := app.Save(issue); err != nil {
			t.Fatalf("dismissing the issue: %v", err)
		}
	})

	if got := strings.Count(output, marker); got != 0 {
		t.Fatalf("dismissing a cabin conflict attempted %d replay(s), want 0 (log: %q)", got, output)
	}
}

// kindred#2784: the sync's own close is not a staff tick. CloseAnswered saves
// is_resolved = true on the ambiguous_session rows captured value history
// answered, and replayOnResolve is a model-level hook, so a plain Save fires
// it from the sync's Go side too. A replay of a row whose raw_value is an
// OLDER cabin string finds no current value carrying it, re-records
// ambiguous_session on the same dedup key, and reopenRecorded flips the row
// straight back open under a note saying the sync closed it -- every daily
// run, for every party whose string changed.
//
// Through the real wireHooks, not a mirror of the hook: a mirror copies the
// guard it is meant to test. This schema has none of ReplayIssue's
// supporting collections, so -- as in the three tests above -- counting the
// replay-attempt log line stands in for counting invocations.
// TestReplayOnResolveFiresOnceNotOnItsOwnResave is the positive control: a
// staff tick on the same row shape still replays.
func TestTheSyncsHistoryCloseDoesNotReplay(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true, // so app.Logger() prints synchronously; see captureStdout.
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	const household = 2000002
	issue := newIssue(t, app, "ambiguous_session", "Old Cabin String", 2026, household, 0)
	issue.Set("source_field", "Family Camp Cabin")
	if saveErr := app.Save(issue); saveErr != nil {
		t.Fatalf("setting source_field: %v", saveErr)
	}

	wireHooks(app)

	const marker = "Replaying a resolved lodging issue"

	recorder := sync.NewIssueRecorder(app, 2026)
	recorder.Answer(sync.SessionAnswer{
		Year: 2026, SourceField: "Family Camp Cabin", HouseholdCMID: household,
	})
	var closed int
	output := captureStdout(t, func() {
		var closeErr error
		closed, closeErr = recorder.CloseAnswered()
		if closeErr != nil {
			t.Fatalf("CloseAnswered: %v", closeErr)
		}
	})

	if closed != 1 {
		t.Fatalf("CloseAnswered closed %d row(s), want 1", closed)
	}
	if got := strings.Count(output, marker); got != 0 {
		t.Fatalf("the sync's history close attempted %d replay(s), want 0 (log: %q)", got, output)
	}
	reloaded, err := app.FindRecordById("lodging_ingest_issues", issue.Id)
	if err != nil {
		t.Fatalf("reloading the issue: %v", err)
	}
	if !reloaded.GetBool("is_resolved") {
		t.Fatal("the row the sync closed is open again")
	}
}

// TestGuardUnitYearRejectsACrossYearRow is the single-relation case: a
// lodging_availability row for 2027 naming a unit that only exists in 2026.
// Before guardUnitYear, nothing in the schema stopped this -- lodging_units
// carrying its own `year` (1500000141) made (code, year) distinct records for
// the first time, and a row on any of the four tables that also carry `year`
// could point its `unit`/`units` relation at a building from a different
// season with no error anywhere.
func TestGuardUnitYearRejectsACrossYearRow(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit2026 := seedUnit(t, app, "test-unit-a", 2026)

	rec := core.NewRecord(mustCollection(t, app, "lodging_availability"))
	rec.Set("year", 2027)
	rec.Set("unit", unit2026)
	rec.Set("session", seedSession(t, app))

	err := app.Save(rec)
	if err == nil {
		t.Fatal("saved a 2027 row pointing at a 2026 unit; want a refusal")
	}
	if !strings.Contains(err.Error(), "year") {
		t.Errorf("error does not name the problem: %v", err)
	}
}

// TestGuardUnitYearRejectsACrossYearRowOnUpdate is the SAME rejection as the
// test above, driven through OnRecordUpdate instead of OnRecordCreate.
//
// wireHooks binds guardUnitYear to both (hooks.go), but until this test every
// case exercised only create. The update path is the one that matters
// operationally: a row is written in its own season and only later re-pointed
// at a unit, which is the write a staff edit actually makes. The two bindings
// share an identical closure body today, so this cannot catch a divergence in
// behavior -- it catches the binding going missing, which is a one-line edit
// away and would otherwise be silent (kindred#2035).
func TestGuardUnitYearRejectsACrossYearRowOnUpdate(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	same := seedUnit(t, app, "test-unit-a", 2027)
	stale := seedUnit(t, app, "test-unit-b", 2026)

	rec := core.NewRecord(mustCollection(t, app, "lodging_availability"))
	rec.Set("year", 2027)
	rec.Set("unit", same)
	rec.Set("session", seedSession(t, app))
	if err := app.Save(rec); err != nil {
		t.Fatalf("seeding a consistent 2027 row: %v", err)
	}

	rec.Set("unit", stale)
	err := app.Save(rec)
	if err == nil {
		t.Fatal("re-pointed a 2027 row at a 2026 unit; want a refusal")
	}
	if !strings.Contains(err.Error(), "year") {
		t.Errorf("error does not name the problem: %v", err)
	}
}

// TestGuardUnitYearChecksEveryMemberOfTheMultiRelation is the multi-relation
// case, and the one that matters more: `units` (maxSelect 20) is what
// 1500000134 gave lodging_assignments and lodging_assignments_draft when it
// folded lodging_merges into the placement, and it is the column
// lodging_assignments_sync.go:514 writes -- exactly the one a stale alias
// resolution (Task 5) would have corrupted. `good` sits first in the set and
// `stale` second, so a guard that only inspected index 0 would pass this row
// and miss the bug entirely.
func TestGuardUnitYearChecksEveryMemberOfTheMultiRelation(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	good := seedUnit(t, app, "test-unit-a", 2027)
	stale := seedUnit(t, app, "test-unit-b", 2026)

	rec := core.NewRecord(mustCollection(t, app, "lodging_assignments"))
	rec.Set("year", 2027)
	rec.Set("units", []string{good, stale})
	rec.Set("session", seedSession(t, app))
	// Satisfies guardAssignmentGrain's unrelated XOR (hooks.go) so the ONLY
	// thing that can refuse this save is the guard under test. Without this,
	// the save is refused anyway -- for "must set exactly one of
	// household_cm_id or person_cm_id" -- and this test passes whether or not
	// guardUnitYear exists at all. Caught by actually reading the failure
	// reason while writing this test, not assumed.
	rec.Set("household_cm_id", 2000001)

	if err := app.Save(rec); err == nil {
		t.Fatal("saved a placement holding a 2026 room in a 2027 plan; want a refusal")
	}
}

// TestGuardUnitYearAllowsAMatchingRow is the guard's positive control: a
// consistent row -- row year equal to the one unit it names -- must save.
// Without this, a guard that rejected EVERY save regardless of years would
// also pass the two refusal tests above.
func TestGuardUnitYearAllowsAMatchingRow(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)

	rec := core.NewRecord(mustCollection(t, app, "lodging_availability"))
	rec.Set("year", 2027)
	rec.Set("unit", unit)
	rec.Set("session", seedSession(t, app))

	if err := app.Save(rec); err != nil {
		t.Fatalf("refused a consistent row: %v", err)
	}
}

// TestGuardUnitYearSkipsAnAbsentCollection pins that wiring the guard cannot
// take the boot down over a collection that is missing. lodging_slot_merges
// has in fact merged (1500000139, 1500000140), but setupCollections never
// creates it -- this fixture stops at the tables the guard's other tests
// actually need, and lodging_slot_merges is not one of them. yearScopedRefs
// names it as one of the tables to guard regardless, so wireHooks has to look
// before it binds, skip what it does not find, and say so, rather than
// letting app.OnRecordCreate(name) panic or error deep inside PocketBase's
// own binding machinery.
//
// This also doubles as the reason the guard would automatically start
// covering lodging_slot_merges the moment this fixture grows the collection:
// nothing here special-cases the name, only whether FindCollectionByNameOrId
// succeeds. Until then, guard coverage on lodging_slot_merges itself is
// untested (kindred#2039 follow-up) -- closing that gap means adding the
// collection to setupCollections, not touching this test.
func TestGuardUnitYearSkipsAnAbsentCollection(t *testing.T) {
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true, // so app.Logger() prints synchronously; see captureStdout.
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)

	output := captureStdout(t, func() {
		wireHooks(app)
	})

	if !strings.Contains(output, "lodging_slot_merges") {
		t.Fatalf("expected a warning naming the absent collection, got: %q", output)
	}
}

// TestGuardUnitYearRejectsACrossYearArea is the first of the two relations
// lodging_units carries that guardUnitYear did not previously follow, because
// the guard resolved every id it checked against lodging_units and `area`
// points at a different table (kindred#2039).
//
// A 2027 room filed under 2026's area is silent in the worst way: Manage drops
// it into "No area" (unitSort.ts groupUnitsByArea), which someone would
// eventually notice, but the roster's `area` expand resolves the 2026 row and
// renders the wrong name and the wrong sort_order on the board and the map with
// no error anywhere.
func TestGuardUnitYearRejectsACrossYearArea(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	area2026 := seedArea(t, app, "test-area-a", 2026)

	rec := core.NewRecord(mustCollection(t, app, "lodging_units"))
	rec.Set("code", "test-unit-a")
	rec.Set("name", "Test Building A")
	rec.Set("year", 2027)
	rec.Set("area", area2026)

	err := app.Save(rec)
	if err == nil {
		t.Fatal("saved a 2027 unit filed under a 2026 area; want a refusal")
	}
	if !strings.Contains(err.Error(), "year") {
		t.Errorf("error does not name the problem: %v", err)
	}
}

// TestGuardUnitYearRejectsACrossYearParentUnit drives the SELF-relation, and
// does it through an UPDATE on purpose: a unit is created in its own season and
// only later re-parented, which is the write that actually produces the bug.
// A cross-year parent puts 2027 rooms inside a 2026 building, so the container
// tree spans seasons and directChildren attaches across the boundary.
//
// The assertion is on "year", not merely on non-nil: guardUnitParentCycle also
// runs on this save, and its refusal ("That parent would create a loop in the
// unit tree.") says nothing about years -- so a test that accepted any error
// would pass against a guard that never looked at the season at all.
func TestGuardUnitYearRejectsACrossYearParentUnit(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	parent2026 := seedUnit(t, app, "test-unit-a", 2026)
	childID := seedUnit(t, app, "test-unit-b", 2027)

	child, err := app.FindRecordById(collectionUnits, childID)
	if err != nil {
		t.Fatalf("reloading the child unit: %v", err)
	}
	child.Set("parent_unit", parent2026)

	saveErr := app.Save(child)
	if saveErr == nil {
		t.Fatal("re-parented a 2027 room under a 2026 building; want a refusal")
	}
	if !strings.Contains(saveErr.Error(), "year") {
		t.Errorf("error does not name the problem: %v", saveErr)
	}
}

// TestGuardUnitYearAllowsAUnitWhoseParentAndAreaShareItsYear is the positive
// control for the lodging_units coverage. Without it, a guard that refused
// EVERY write to lodging_units would pass both refusal tests above -- and
// lodging_units is the one table where that mistake would be catastrophic
// rather than merely wrong, because it is the table the roll-forward writes.
func TestGuardUnitYearAllowsAUnitWhoseParentAndAreaShareItsYear(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	area := seedArea(t, app, "test-area-a", 2027)
	parent := seedUnit(t, app, "test-unit-a", 2027)

	rec := core.NewRecord(mustCollection(t, app, "lodging_units"))
	rec.Set("code", "test-unit-b")
	rec.Set("name", "Test Building B")
	rec.Set("year", 2027)
	rec.Set("area", area)
	rec.Set("parent_unit", parent)

	if err := app.Save(rec); err != nil {
		t.Fatalf("refused a consistent unit: %v", err)
	}
}

// TestGuardUnitYearIgnoresAnEmptyParentUnit pins the COMMON case, which is the
// one an optional relation makes easy to break silently: every top-level
// building has no parent at all.
//
// GetStringSlice is what makes this work -- a MaxSelect:1 relation reads as a
// string, and ToUniqueStringSlice returns an EMPTY slice for "" rather than a
// one-element slice holding it, so the loop body never runs and FindRecordById
// is never called with an empty id. That is a property of PocketBase, not of
// this file, so it gets a test rather than a comment.
//
// MUTATION-CHECK: replace the inner loop with an unconditional
// app.FindRecordById(ref.target, rec.GetString(ref.field)) and this test goes
// red with `resolving parent_unit ""`, while every other test here stays green.
func TestGuardUnitYearIgnoresAnEmptyParentUnit(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	area := seedArea(t, app, "test-area-a", 2027)

	rec := core.NewRecord(mustCollection(t, app, "lodging_units"))
	rec.Set("code", "test-unit-a")
	rec.Set("name", "Test Building A")
	rec.Set("year", 2027)
	rec.Set("area", area)
	// parent_unit deliberately unset: a top-level building.

	if err := app.Save(rec); err != nil {
		t.Fatalf("refused a top-level unit with no parent: %v", err)
	}
}

// TestGuardUnitYearSkipsAUnitsSelfReference pins that the guard does not
// compare a row against ITSELF, which lodging_units is the only table that can
// do -- it is both the referencing and the referenced table.
//
// The self-parented row is staged BEFORE wireHooks, standing in for data
// written when no guard existed: guardUnitParentCycle refuses to CREATE the
// link (HasParentCycle returns true when unitID == parentID) but its diff gate
// lets a pre-existing one through untouched, so this state is reachable and
// permanent. Editing such a row's year is then the trap: FindRecordById returns
// the STORED row, whose year is the OLD one, and the guard rejects the write
// naming the row itself as the offending unit.
//
// MUTATION-CHECK: delete the `if id == rec.Id { continue }` line in
// guardUnitYear and this test goes red; nothing else does.
func TestGuardUnitYearSkipsAUnitsSelfReference(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	setupCollections(t, app)
	u := newUnit(t, app, "test-unit-a", "Test Building A")
	u.Set("parent_unit", u.Id)
	if seedErr := app.Save(u); seedErr != nil {
		t.Fatalf("staging the self-parented row: %v", seedErr)
	}

	wireHooks(app)

	// Re-read, so Original() holds the stored parent and guardUnitParentCycle's
	// diff gate sees an unchanged parent_unit -- the same reason
	// TestAnEditThatLeavesParentUnitAloneSurvivesAPreExistingCycle reloads.
	stored, err := app.FindRecordById(collectionUnits, u.Id)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	stored.Set("year", 2027)
	if err := app.Save(stored); err != nil {
		t.Fatalf("a row must not be refused for disagreeing with itself: %v", err)
	}
}

// TestGuardYearImmutableAllowsARoutineEditThatResendsTheSameYear pins the trap
// kindred#2067 calls out by name: LodgingUnitForm.handleSubmit
// (frontend/src/components/admin/lodging/LodgingUnitForm.tsx) sends
// `year: openedYear` on EVERY save, routine edits included -- so a guard that
// tests whether `year` is PRESENT in the write, rather than whether it
// CHANGED, would refuse ordinary saves on any unit with so much as one
// dependent.
//
// MUTATION-CHECK: replace guardYearImmutable's
// `oldYear := e.Record.Original().GetInt("year")` / `oldYear == newYear` pair
// with a presence test and this test goes red -- the save below resends the
// unit's unchanged year while a real dependent (the availability row) exists,
// which is exactly the shape a presence test would wrongly refuse.
func TestGuardYearImmutableAllowsARoutineEditThatResendsTheSameYear(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)
	seedAvailability(t, app, unit, 2027)

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2027)                 // the value the form always resends
	rec.Set("name", "Renamed Building A") // the actual edit being made

	if err := app.Save(rec); err != nil {
		t.Fatalf("refused a routine edit that resent the unchanged year: %v", err)
	}
}

// TestGuardYearImmutableRejectsAUnitYearChangeWithAnAvailabilityDependent is
// the single-relation case (`lodging_availability.unit`, MaxSelect 1) --
// kindred#2067's second gap: guardUnitYear checks a unit's own OUTGOING
// relations (area, parent_unit) but never the rows pointing back AT it.
func TestGuardYearImmutableRejectsAUnitYearChangeWithAnAvailabilityDependent(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)
	seedAvailability(t, app, unit, 2027)

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err == nil {
		t.Fatal("re-seasoned a unit with a dependent availability row; want a refusal")
	}
}

// TestGuardYearImmutableRejectsAUnitYearChangeWithAnAssignmentDependent is the
// MULTI-relation case (`lodging_assignments.units`, MaxSelect 20). Filtering a
// multi-valued relation needs the `.id` join and `?=` any-match operator -- a
// plain "units = {:id}" compiles and matches ZERO rows against a real id
// (see countAssignments's own comment, above). This is what would catch
// yearImmutableRefs getting that filter wrong for lodging_units' dependents,
// the same way TestMultiRelationAnyMatchFilter guards countAssignments.
func TestGuardYearImmutableRejectsAUnitYearChangeWithAnAssignmentDependent(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)

	placement := core.NewRecord(mustCollection(t, app, "lodging_assignments"))
	placement.Set("year", 2027)
	placement.Set("units", []string{unit})
	placement.Set("session", seedSession(t, app))
	placement.Set("household_cm_id", 2000001) // satisfies guardAssignmentGrain's XOR
	if err := app.Save(placement); err != nil {
		t.Fatalf("seeding a dependent assignment row: %v", err)
	}

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err == nil {
		t.Fatal("re-seasoned a unit with a dependent assignment row; want a refusal")
	}
}

// TestGuardYearImmutableRejectsAUnitYearChangeWithADraftAssignmentDependent is
// lodging_assignments_draft's own entry in yearImmutableRefs -- the SCENARIO
// grain (kindred#1923(a)), not the confirmed board covered above. It is a
// separate table with its own filter string
// (`"units.id ?= {:id}"`, hooks.go), so nothing about the assignments test
// above exercises it: a mutation that broke ONLY this entry -- e.g. reverting
// it to the bare, silently-zero-matching "units = {:id}" -- left the suite
// green before this test existed.
func TestGuardYearImmutableRejectsAUnitYearChangeWithADraftAssignmentDependent(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)

	placement := core.NewRecord(mustCollection(t, app, "lodging_assignments_draft"))
	placement.Set("year", 2027)
	placement.Set("units", []string{unit})
	placement.Set("session", seedSession(t, app))
	placement.Set("household_cm_id", 2000001) // satisfies guardDraftAssignmentGrain's XOR
	if err := app.Save(placement); err != nil {
		t.Fatalf("seeding a dependent draft assignment row: %v", err)
	}

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err == nil {
		t.Fatal("re-seasoned a unit with a dependent draft assignment row; want a refusal")
	}
}

// TestGuardYearImmutableRejectsAUnitYearChangeWithASlotMergeDependent is
// lodging_slot_merges's own entry in yearImmutableRefs -- the second
// single-relation case (`unit`, MaxSelect 1) alongside lodging_availability,
// and the fourth of the four dependents this guard watches for
// collectionUnits. Uses newSlotMergesTestApp rather than newHooksTestApp
// because lodging_slot_merges is absent from the shared fixture (see that
// helper's own comment). Same coverage gap as the draft-assignment test
// above: nothing about the availability or assignment tests exercises this
// entry's filter, so a mutation that broke ONLY it left the suite green
// before this test existed.
func TestGuardYearImmutableRejectsAUnitYearChangeWithASlotMergeDependent(t *testing.T) {
	t.Parallel()
	app := newSlotMergesTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)

	merge := core.NewRecord(mustCollection(t, app, "lodging_slot_merges"))
	merge.Set("unit", unit)
	merge.Set("session", seedSession(t, app))
	merge.Set("year", 2027)
	if err := app.Save(merge); err != nil {
		t.Fatalf("seeding a dependent slot-merge row: %v", err)
	}

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err == nil {
		t.Fatal("re-seasoned a unit with a dependent slot-merge row; want a refusal")
	}
}

// TestGuardYearImmutableRejectsAnAreaYearChangeWithAUnitDependent is
// kindred#2067's first gap: lodging_areas carried no binding at all, so a
// superuser or bunking.manage PATCH editing an existing area's own `year` hit
// no check while lodging_units rows already pointing at it went silently
// cross-season.
func TestGuardYearImmutableRejectsAnAreaYearChangeWithAUnitDependent(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	area := seedArea(t, app, "test-area-a", 2027)

	rec := core.NewRecord(mustCollection(t, app, "lodging_units"))
	rec.Set("code", "test-unit-a")
	rec.Set("name", "Test Building A")
	rec.Set("year", 2027)
	rec.Set("area", area)
	if err := app.Save(rec); err != nil {
		t.Fatalf("seeding a dependent unit: %v", err)
	}

	areaRec, err := app.FindRecordById(collectionAreas, area)
	if err != nil {
		t.Fatalf("reloading the area: %v", err)
	}
	areaRec.Set("year", 2028)

	if err := app.Save(areaRec); err == nil {
		t.Fatal("re-seasoned an area with a dependent unit; want a refusal")
	}
}

// TestGuardYearImmutableAllowsAYearChangeWithNoDependents is the positive
// control, same shape as TestGuardUnitYearAllowsAMatchingRow above: a year
// change on a unit nothing references must still succeed. Without this, a
// guard that refused every lodging_units update would also pass every
// refusal test in this section.
func TestGuardYearImmutableAllowsAYearChangeWithNoDependents(t *testing.T) {
	t.Parallel()
	app := newHooksTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err != nil {
		t.Fatalf("refused a year change on a unit nothing depends on: %v", err)
	}
}

// newWriteInsTestApp is the lodging_write_ins / lodging_write_ins_draft twin
// of newSlotMergesTestApp (kindred#2382).
//
// Both write-in collections are added as a SEPARATE, later step for the same
// reason lodging_slot_merges is: TestGuardUnitYearSkipsAnAbsentCollection
// needs at least one watched collection ABSENT from setupCollections to pin
// wireHooks's collection-not-found skip path, and a fixture that carried
// every table would silently retire that test.
//
// The shape mirrors the production tables (1500000161) down to the fields any
// guard actually reads -- unit/session/year, plus `scenario` on the draft --
// and leaves out session_cm_id, occupant_name and note the same way
// setupCollections leaves out fields nothing under test reads. `scenario`
// points at a stand-in saved_scenarios collection rather than being omitted,
// because it is the one structural difference between the pair and dropping
// it here would let a draft-only mistake pass unnoticed.
//
// Both collections have to exist BEFORE wireHooks runs: its dependent-
// collection loop pre-filters yearImmutableRefs to collections that exist AT
// BIND TIME, so creating either afterward would leave it permanently excluded
// from refs for this app's lifetime.
func newWriteInsTestApp(t *testing.T) core.App {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	setupCollections(t, app)

	unitsCol := mustCollection(t, app, "lodging_units")
	sessionsCol := mustCollection(t, app, "camp_sessions")

	scenarios := core.NewBaseCollection("saved_scenarios")
	if err := app.Save(scenarios); err != nil {
		t.Fatalf("save saved_scenarios: %v", err)
	}
	scenariosCol := mustCollection(t, app, "saved_scenarios")

	for _, name := range []string{"lodging_write_ins", "lodging_write_ins_draft"} {
		writeIns := core.NewBaseCollection(name)
		writeIns.Fields.Add(&core.RelationField{
			Name: "unit", CollectionId: unitsCol.Id, MaxSelect: 1,
		})
		writeIns.Fields.Add(&core.RelationField{
			Name: "session", CollectionId: sessionsCol.Id, MaxSelect: 1,
		})
		writeIns.Fields.Add(&core.NumberField{Name: "year"})
		if name == "lodging_write_ins_draft" {
			// CascadeDelete MIRRORS 1500000161, and it is the whole of
			// kindred#2382's scenario-delete answer: deleting a saved scenario
			// takes its write-ins with it, exactly as it does for
			// lodging_assignments_draft (1500000132) and lodging_slot_merges
			// (1500000139). No hook and no Python pre-delete loop implements
			// it, so a fixture that left it off would let
			// TestDeletingAScenarioSweepsItsDraftWriteIns pass or fail on the
			// fixture rather than on the schema under test.
			writeIns.Fields.Add(&core.RelationField{
				Name: "scenario", CollectionId: scenariosCol.Id, MaxSelect: 1, CascadeDelete: true,
			})
		}
		if err := app.Save(writeIns); err != nil {
			t.Fatalf("save %s: %v", name, err)
		}
	}

	wireHooks(app)
	return app
}

// seedWriteIn creates a row in the named write-in collection pointing at unit
// for the given year, and returns the save error rather than failing the test
// -- the guard tests below want to assert on both outcomes.
//
// The error is wrapped for wrapcheck's benefit, but the wrap is not only
// linter appeasement: a caller here asserts on PRESENCE, not on message, so
// context about which collection was written is the only thing that makes a
// surprise failure readable.
func seedWriteIn(t *testing.T, app core.App, collection, unit string, year int) error {
	t.Helper()
	r := core.NewRecord(mustCollection(t, app, collection))
	r.Set("unit", unit)
	r.Set("session", seedSession(t, app))
	r.Set("year", year)
	if err := app.Save(r); err != nil {
		return fmt.Errorf("save %s row for year %d: %w", collection, year, err)
	}
	return nil
}

// TestDeletingAScenarioSweepsItsDraftWriteIns is kindred#2382's
// scenario-delete knock-on, asserted against the running engine.
//
// WHERE THE CASCADE LIVES, because both plausible homes are wrong and the
// question gets re-asked: NOT in pocketbase/lodging/hooks.go, which registers
// these collections only for the year guards, and NOT in Python --
// `delete_scenario` (api/routers/scenarios.py) sweeps `bunk_assignments_draft`
// by hand for summer and touches no lodging table at all. It is a SCHEMA
// property: `scenario` is declared `cascadeDelete: true` in 1500000161,
// exactly as lodging_assignments_draft declares it (1500000132) and
// lodging_slot_merges does (1500000139). Adding a pre-delete loop for lodging
// would re-create the N+1 that bunk_assignments_draft's own flip to
// cascadeDelete existed to remove.
//
// Once a scenario's write-ins REPLACE the live ones rather than falling
// through (PR 3 of kindred#2382), a row surviving its scenario is not merely
// litter: `idx_lodging_write_in_draft_unique` keys on the scenario id, so an
// orphan holds a slot no live board and no other scenario can see or clear.
//
// The migration TEXT is pinned separately by
// TestLodgingWriteInDraftScenarioIsRequiredAndCascades in package main; this
// half proves the effect a declaration of that shape actually has.
func TestDeletingAScenarioSweepsItsDraftWriteIns(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2026)

	scenario := core.NewRecord(mustCollection(t, app, "saved_scenarios"))
	if err := app.Save(scenario); err != nil {
		t.Fatalf("seed scenario: %v", err)
	}

	row := core.NewRecord(mustCollection(t, app, "lodging_write_ins_draft"))
	row.Set("unit", unit)
	row.Set("session", seedSession(t, app))
	row.Set("year", 2026)
	row.Set("scenario", scenario.Id)
	if err := app.Save(row); err != nil {
		t.Fatalf("seed draft write-in: %v", err)
	}

	if err := app.Delete(scenario); err != nil {
		t.Fatalf("delete scenario: %v", err)
	}

	if _, err := app.FindRecordById("lodging_write_ins_draft", row.Id); err == nil {
		t.Fatal("the draft write-in outlived its scenario; want it cascaded away")
	}
}

// TestDeletingAScenarioLeavesTheLiveWriteInsAlone is the other half, and the
// one a cascade written too wide would fail.
//
// The live table carries no scenario relation at all, which is what makes the
// live board a scope in its own right rather than the absence of one. A
// scenario being deleted must not disturb it -- staff evaluate the real board
// from these rows (owner, 2026-08-15), and losing them to somebody else's
// housekeeping would open a cabin with an occupant in it.
func TestDeletingAScenarioLeavesTheLiveWriteInsAlone(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2026)

	scenario := core.NewRecord(mustCollection(t, app, "saved_scenarios"))
	if err := app.Save(scenario); err != nil {
		t.Fatalf("seed scenario: %v", err)
	}

	live := core.NewRecord(mustCollection(t, app, "lodging_write_ins"))
	live.Set("unit", unit)
	live.Set("session", seedSession(t, app))
	live.Set("year", 2026)
	if err := app.Save(live); err != nil {
		t.Fatalf("seed live write-in: %v", err)
	}

	if err := app.Delete(scenario); err != nil {
		t.Fatalf("delete scenario: %v", err)
	}

	if _, err := app.FindRecordById("lodging_write_ins", live.Id); err != nil {
		t.Fatalf("deleting a scenario took a LIVE write-in with it: %v", err)
	}
}

// TestGuardUnitYearRejectsACrossYearWriteIn is lodging_write_ins's own entry
// in yearScopedRefs (kindred#2382). It is the third single-relation case
// (`unit`, MaxSelect 1) alongside lodging_availability and
// lodging_slot_merges, and nothing about either of those exercises this
// entry: a write-in table added to the schema but never registered in the map
// leaves the suite green while a 2027 write-in silently holds a 2026 room.
func TestGuardUnitYearRejectsACrossYearWriteIn(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2026)

	if err := seedWriteIn(t, app, "lodging_write_ins", unit, 2027); err == nil {
		t.Fatal("saved a 2027 write-in naming a 2026 unit; want a refusal")
	}
}

// TestGuardUnitYearRejectsACrossYearDraftWriteIn is the draft grain's own
// entry. Separate from the live one above for the same reason
// TestGuardYearImmutableRejectsAUnitYearChangeWithADraftAssignmentDependent is
// separate from its confirmed-board sibling: it is a different collection with
// its own map entry, so a change that registered only the live table would
// leave this uncovered.
func TestGuardUnitYearRejectsACrossYearDraftWriteIn(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2026)

	if err := seedWriteIn(t, app, "lodging_write_ins_draft", unit, 2027); err == nil {
		t.Fatal("saved a 2027 draft write-in naming a 2026 unit; want a refusal")
	}
}

// TestGuardUnitYearAllowsAWriteInSharingItsUnitsYear is the positive control
// for the two refusals above, same shape as
// TestGuardUnitYearAllowsAMatchingRow: without it, a guard that refused every
// write to these tables would pass both refusal tests.
func TestGuardUnitYearAllowsAWriteInSharingItsUnitsYear(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2026)

	for _, collection := range []string{"lodging_write_ins", "lodging_write_ins_draft"} {
		if err := seedWriteIn(t, app, collection, unit, 2026); err != nil {
			t.Fatalf("refused a %s row sharing its unit's year: %v", collection, err)
		}
	}
}

// TestGuardYearImmutableRejectsAUnitYearChangeWithAWriteInDependent is
// lodging_write_ins's REVERSE entry -- yearImmutableRefs[lodging_units].
// Registering a table in yearScopedRefs alone still gets its own writes
// checked, so its tests pass while guardYearImmutable quietly stops covering
// a unit's year edit against it: exactly the omission kindred#2146's
// TestYearRefMapsAgreeOnEveryRelation exists to make loud, asserted here
// against the running engine rather than against the maps.
func TestGuardYearImmutableRejectsAUnitYearChangeWithAWriteInDependent(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)
	if err := seedWriteIn(t, app, "lodging_write_ins", unit, 2027); err != nil {
		t.Fatalf("seeding a dependent write-in row: %v", err)
	}

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err == nil {
		t.Fatal("re-seasoned a unit with a dependent write-in row; want a refusal")
	}
}

// TestGuardYearImmutableRejectsAUnitYearChangeWithADraftWriteInDependent is
// the draft grain's reverse entry, separate from the live one for the reason
// its yearScopedRefs sibling above gives.
func TestGuardYearImmutableRejectsAUnitYearChangeWithADraftWriteInDependent(t *testing.T) {
	t.Parallel()
	app := newWriteInsTestApp(t)
	unit := seedUnit(t, app, "test-unit-a", 2027)
	if err := seedWriteIn(t, app, "lodging_write_ins_draft", unit, 2027); err != nil {
		t.Fatalf("seeding a dependent draft write-in row: %v", err)
	}

	rec, err := app.FindRecordById(collectionUnits, unit)
	if err != nil {
		t.Fatalf("reloading the unit: %v", err)
	}
	rec.Set("year", 2028)

	if err := app.Save(rec); err == nil {
		t.Fatal("re-seasoned a unit with a dependent draft write-in row; want a refusal")
	}
}

// relationPair is one (dependent -> target) edge, the unit of correspondence
// between the two maps. yearScopedRefs states the edge from the dependent's
// side (a key plus a ref.target); yearImmutableRefs states the same edge from
// the target's side (a key plus a dependentRef.collection). The pair is what
// both spellings have to agree on.
type relationPair struct {
	dependent string
	target    string
}

// unmirroredPairs are the (dependent -> target) edges that exist in
// yearScopedRefs and are deliberately NOT mirrored in yearImmutableRefs. Every
// entry here needs a reason recorded next to it, and both maps' doc comments
// must already say the same thing -- an allowlist that outgrows its comments
// is how the drift this test exists to catch gets waved through instead.
var unmirroredPairs = map[relationPair]string{
	// kindred#2067 scoped guardYearImmutable to the four collections its body
	// named, and lodging_units.parent_unit was not one of them: a child unit
	// pointing at a re-seasoned parent is the same shape of gap, stated as
	// residual risk in both maps' doc comments rather than closed. Deleting
	// this line the day parent_unit gains a reverse entry is the point --
	// TestYearRefMapsAgreeOnEveryRelation fails on a stale allowlist too.
	{dependent: collectionUnits, target: collectionUnits}: "kindred#2067 left parent_unit un-mirrored on purpose",
}

// TestYearRefMapsAgreeOnEveryRelation is the symmetry check kindred#2146 asks
// for. yearScopedRefs and yearImmutableRefs describe the same set of edges
// from opposite ends and are hand-maintained in step with each other -- both
// maps' doc comments explain why the reverse is hand-typed per entry rather
// than derived (the `?=` join is only correct for a multi-valued relation and
// is silently zero-matching in one direction), which leaves nothing but a test
// to notice when someone adds to one map and forgets the other.
//
// The failure this catches is silent by construction: a new year-scoped table
// added to yearScopedRefs alone still gets its OWN writes checked, so its
// tests pass, while guardYearImmutable quietly stops covering a parent's year
// edit against it -- exactly the bug kindred#2067 closed, reopened by
// omission.
//
// It walks both directions. Forward alone would miss a yearImmutableRefs entry
// naming a dependent that no longer references the target at all, which is the
// same drift pointing the other way.
func TestYearRefMapsAgreeOnEveryRelation(t *testing.T) {
	t.Parallel()
	seenExceptions := make(map[relationPair]bool, len(unmirroredPairs))

	// Forward: everything yearScopedRefs says a row points AT must appear in
	// yearImmutableRefs as something that points back.
	for dependent, refs := range yearScopedRefs {
		for _, ref := range refs {
			pair := relationPair{dependent: dependent, target: ref.target}
			mirrored := false
			for _, dep := range yearImmutableRefs[ref.target] {
				if dep.collection == dependent {
					mirrored = true
					break
				}
			}
			if _, allowed := unmirroredPairs[pair]; allowed {
				seenExceptions[pair] = true
				if mirrored {
					t.Errorf(
						"%s.%s -> %s is now mirrored in yearImmutableRefs but is still"+
							" listed in unmirroredPairs; drop the allowlist entry and the"+
							" doc comments that call it residual",
						dependent, ref.field, ref.target,
					)
				}
				continue
			}
			if !mirrored {
				t.Errorf(
					"yearScopedRefs says %s.%s references %s, but yearImmutableRefs[%s]"+
						" carries no entry for %s -- guardYearImmutable will not refuse a"+
						" %s year edit that strands it (kindred#2067)",
					dependent, ref.field, ref.target, ref.target, dependent, ref.target,
				)
			}
		}
	}

	// Reverse: everything yearImmutableRefs treats as a dependent must be a
	// collection yearScopedRefs actually points at that target.
	for target, deps := range yearImmutableRefs {
		for _, dep := range deps {
			mirrored := false
			for _, ref := range yearScopedRefs[dep.collection] {
				if ref.target == target {
					mirrored = true
					break
				}
			}
			if !mirrored {
				t.Errorf(
					"yearImmutableRefs[%s] lists %s as a dependent, but"+
						" yearScopedRefs[%s] declares no relation into %s -- one of the"+
						" two maps is stale",
					target, dep.collection, dep.collection, target,
				)
			}
		}
	}

	// An allowlist entry for an edge yearScopedRefs no longer declares would
	// silently excuse a future edge of the same shape, so it has to be an
	// error rather than dead data.
	for pair, why := range unmirroredPairs {
		if !seenExceptions[pair] {
			t.Errorf(
				"unmirroredPairs still excuses %s -> %s (%s), but yearScopedRefs declares no such relation",
				pair.dependent, pair.target, why,
			)
		}
	}
}

// recordedInvalidations stands in for the FastAPI cache-invalidate call, so a
// test can see whether (and with what job id) the hook asked for a clear.
type recordedInvalidations struct {
	mu  gosync.Mutex
	got []string
	err error
}

func (r *recordedInvalidations) notify(syncType string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.got = append(r.got, syncType)
	return r.err
}

func (r *recordedInvalidations) snapshot() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.got...)
}

// resolveWithReplayDeps wires the real hooks with injected replay and notify
// functions, then ticks one freshly created queue row resolved. kind and the
// party ids pick the party-scoped or party-less route; mapped sets
// resolved_alias so a party-less alias row counts as a mapping, not an ignore.
func resolveWithReplayDeps(
	t *testing.T, deps replayDeps, kind string, householdCMID int, mapped bool,
) (saveErr error) {
	t.Helper()
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{
		EncryptionEnv: "pb_test_env",
		IsDev:         true,
	})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	t.Cleanup(app.Cleanup)

	setupCollections(t, app)
	issue := newIssue(t, app, kind, "Ridge A 7", 2026, householdCMID, 0)
	wireHooksWith(app, deps)

	issue.Set("is_resolved", true)
	if mapped {
		alias := newAlias(t, app, "Ridge A 7")
		issue.Set("resolved_alias", alias.Id)
	}
	if err := app.Save(issue); err != nil {
		return fmt.Errorf("saving the resolved issue: %w", err)
	}
	return nil
}

// A staff resolve whose replay wrote a live lodging_assignments row must tell
// FastAPI to clear its cached read of that table: the replay runs inside
// PocketBase, outside the sync orchestrator, so nothing else does.
func TestResolveThatPlacedClearsTheServerCacheOnce(t *testing.T) {
	t.Parallel()
	rec := &recordedInvalidations{}
	deps := replayDeps{
		replayIssue: func(core.App, string) (sync.ReplayResult, error) {
			return sync.ReplayResult{Placed: true}, nil
		},
		replayPartyless: func(core.App, string) (int, error) { return 0, nil },
		notify:          rec.notify,
	}
	if err := resolveWithReplayDeps(t, deps, "no_session", 2000001, false); err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 1 || got[0] != "lodging_assignments" {
		t.Fatalf("notifier calls = %v, want exactly [lodging_assignments]", got)
	}
}

func TestPartylessResolveThatPlacedClearsTheServerCacheOnce(t *testing.T) {
	t.Parallel()
	rec := &recordedInvalidations{}
	deps := replayDeps{
		replayIssue: func(core.App, string) (sync.ReplayResult, error) {
			return sync.ReplayResult{}, nil
		},
		replayPartyless: func(core.App, string) (int, error) { return 3, nil },
		notify:          rec.notify,
	}
	if err := resolveWithReplayDeps(t, deps, "unresolved_alias", 0, true); err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 1 || got[0] != "lodging_assignments" {
		t.Fatalf("notifier calls = %v, want exactly [lodging_assignments]", got)
	}
}

// A replay that wrote no live assignment (blocked, or placed nobody) leaves the
// cached read correct, so it must not pay an invalidate.
func TestResolveThatPlacedNothingDoesNotClearTheServerCache(t *testing.T) {
	t.Parallel()
	rec := &recordedInvalidations{}
	deps := replayDeps{
		replayIssue: func(core.App, string) (sync.ReplayResult, error) {
			return sync.ReplayResult{Placed: false, Blockers: []string{"no_session"}}, nil
		},
		replayPartyless: func(core.App, string) (int, error) { return 0, nil },
		notify:          rec.notify,
	}
	if err := resolveWithReplayDeps(t, deps, "no_session", 2000001, false); err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	if err := resolveWithReplayDeps(t, deps, "unresolved_alias", 0, true); err != nil {
		t.Fatalf("party-less resolve failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 0 {
		t.Fatalf("notifier calls = %v, want none when nothing was placed", got)
	}
}

// A resolve that never reaches a replay (an ignore, a plain untick) writes
// nothing and must not invalidate.
func TestIgnoringARowDoesNotClearTheServerCache(t *testing.T) {
	t.Parallel()
	rec := &recordedInvalidations{}
	deps := replayDeps{
		replayIssue: func(core.App, string) (sync.ReplayResult, error) {
			return sync.ReplayResult{Placed: true}, nil
		},
		replayPartyless: func(core.App, string) (int, error) { return 5, nil },
		notify:          rec.notify,
	}
	if err := resolveWithReplayDeps(t, deps, "unresolved_alias", 0, false); err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 0 {
		t.Fatalf("notifier calls = %v, want none for an ignore", got)
	}
}

// A down or wedged FastAPI costs a warning, never the staff member's resolve.
func TestFailingNotifierStillLetsTheResolveSucceed(t *testing.T) {
	t.Parallel()
	rec := &recordedInvalidations{err: fmt.Errorf("fastapi unreachable")}
	deps := replayDeps{
		replayIssue: func(core.App, string) (sync.ReplayResult, error) {
			return sync.ReplayResult{Placed: true}, nil
		},
		replayPartyless: func(core.App, string) (int, error) { return 0, nil },
		notify:          rec.notify,
	}
	if err := resolveWithReplayDeps(t, deps, "no_session", 2000001, false); err != nil {
		t.Fatalf("resolve failed because the notifier failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 1 {
		t.Fatalf("notifier calls = %v, want it attempted once", got)
	}
}

// A replay that wrote rows and THEN returned an error (a flush failure after
// the placements) still changed lodging_assignments, so the cache is cleared.
func TestReplayThatPlacedAndThenErroredStillClearsTheServerCache(t *testing.T) {
	t.Parallel()
	rec := &recordedInvalidations{}
	deps := replayDeps{
		replayIssue: func(core.App, string) (sync.ReplayResult, error) {
			return sync.ReplayResult{Placed: true}, fmt.Errorf("flushing replay issues")
		},
		replayPartyless: func(core.App, string) (int, error) {
			return 3, fmt.Errorf("flushing replay issues")
		},
		notify: rec.notify,
	}
	if err := resolveWithReplayDeps(t, deps, "no_session", 2000001, false); err != nil {
		t.Fatalf("party-scoped resolve failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 1 || got[0] != "lodging_assignments" {
		t.Fatalf("party-scoped notifier calls = %v, want one lodging_assignments", got)
	}
	if err := resolveWithReplayDeps(t, deps, "unresolved_alias", 0, true); err != nil {
		t.Fatalf("party-less resolve failed: %v", err)
	}
	if got := rec.snapshot(); len(got) != 2 {
		t.Fatalf("after the party-less resolve notifier calls = %v, want 2 in total", got)
	}
}
