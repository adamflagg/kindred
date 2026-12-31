package sync

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	pbtests "github.com/pocketbase/pocketbase/tests"
)

// The tests in this file pin the end of the 10-29 nightly's failure: the 2026 persons season
// pass deleted one orphaned person and then failed to delete a second with
//
//	category: Value must be unique; person: Value must be unique; session: Value must be unique.
//
// Both people were attendees of the same adult weekend session, and each had a city row in
// normalized_mappings. normalized_mappings.person did not cascade, so deleting the first person
// BLANKED that row's person and re-saved it as ('', session, city). Deleting the second person
// blanked a second row to the very same ('', session, city), which UNIQUE(person, session,
// category) rejects -- PocketBase reports a blanking collision on a DELETE as that field list --
// so the delete failed, the run counted one error, and the season pass went red. The same night's
// normalize_geographic then removed both rows as orphans of the season, which is why no row
// pointed at the surviving person afterwards.
//
// That is bug B1's class (kindred#3303's staff.person) and kindred#2394's (person_custom_values),
// a third time. So these tests run against the REAL schema, every pb_migrations file applied:
// the bug lives in a relation's cascadeDelete flag, and a hand-built fixture would only pin
// whatever its author typed.

// newBootedSyncApp clones the database CI's Migration smoke test built by applying the REAL
// pb_migrations (KINDRED_PROD_SCHEMA_DB) into a throwaway test app, as rbac's newBootedTestApp
// does. Replaying the JS migrations in-process instead costs ~200s under -race (pocketbase/CLAUDE.md),
// so the -race shards skip this and CI's Migrations & Schema Agreement job runs it by name.
func newBootedSyncApp(t *testing.T) core.App {
	t.Helper()
	dbPath := os.Getenv("KINDRED_PROD_SCHEMA_DB")
	if dbPath == "" {
		t.Skip("KINDRED_PROD_SCHEMA_DB not set -- runs in CI's Migrations & Schema Agreement job")
	}
	if !filepath.IsAbs(dbPath) {
		t.Fatalf("KINDRED_PROD_SCHEMA_DB=%q must be absolute: this binary runs in pocketbase/sync", dbPath)
	}
	dir := t.TempDir()
	for _, suffix := range []string{"", "-wal"} {
		src, err := os.ReadFile(dbPath + suffix)
		if err != nil {
			if suffix != "" && os.IsNotExist(err) {
				continue
			}
			t.Fatalf("read %s: %v", dbPath+suffix, err)
		}
		if err := os.WriteFile(filepath.Join(dir, "data.db"+suffix), src, 0o600); err != nil {
			t.Fatalf("copy booted database: %v", err)
		}
	}
	app, err := pbtests.NewTestApp(dir)
	if err != nil {
		t.Fatalf("boot test app from %s: %v", dbPath, err)
	}
	t.Cleanup(app.Cleanup)
	return app
}

// deleteByCMIDs deletes each row directly, as an admin delete would. Since OD-08 = (a) the persons
// and household sweeps retire rather than delete, so the delete-time collision class these cases
// pin is reached through any other delete; the schema's cascades must still hold for it.
func deleteByCMIDs(t *testing.T, app core.App, collection string, year int, cmIDs []int) {
	t.Helper()
	for _, cmID := range cmIDs {
		if err := app.Delete(findByCMID(t, app, collection, cmID, year)); err != nil {
			t.Errorf("delete %s %d: %v", collection, cmID, err)
		}
	}
}

// TestBootedSweepDeletesDoNotCollideOnABlankedUniqueRelation runs every case against one clone of
// the booted schema, its subtests in sequence. Each case keeps to its own season or its own
// tables, so none sees another's rows.
//
// The sweep cases run in the two LIVE seasons, as the 10-29 nightly did. In a closed season the
// persons and household sweeps retire only a row nothing references (record_references.go), and
// every relation counts there -- a custom value, a geo mapping, a draft placement -- so these
// orphans would be kept, not retired. Deriving the years from the primary keeps them live as the
// calendar moves.
func TestBootedSweepDeletesDoNotCollideOnABlankedUniqueRelation(t *testing.T) {
	t.Parallel()
	app := newBootedSyncApp(t)
	primary, err := PrimarySeason(nowFn())
	if err != nil {
		t.Fatalf("primary season: %v", err)
	}
	if isClosedSeason(primary-1, nowFn()) {
		t.Fatalf("season %d is closed: the sweep cases need two live seasons", primary-1)
	}

	// The 10-29 failure itself: two orphaned persons, each with a city row in the same session.
	t.Run("persons sweep retires, and a delete cascades, two people sharing a geo mapping", func(t *testing.T) {
		year := primary - 1
		session := saveRecord(t, app, "camp_sessions", map[string]any{
			"cm_id": 9400001, "name": "Adult Weekend", "year": year, "session_type": "adult",
			"start_date": "2026-10-02 00:00:00.000Z", "end_date": "2026-10-04 00:00:00.000Z",
		})
		gone := []int{9400101, 9400102}
		for _, cmID := range gone {
			pid := saveRecord(t, app, "persons", map[string]any{
				"cm_id": cmID, "first_name": "Ava", "last_name": "Johnson", "year": year,
			})
			saveRecord(t, app, "normalized_mappings", map[string]any{
				"category": categoryCity, "normalized_value": "Springfield", "original_value": "springfield",
				"year": year, "person": pid, "session": session,
			})
		}

		s := NewPersonsSync(app, nil)
		processThreeCampers(t, s, year)
		if err := s.deleteOrphans(year); err != nil {
			t.Fatalf("persons sweep: %v", err)
		}

		if s.Stats.Errors != 0 {
			t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
		}
		if s.Stats.Deleted != 0 {
			t.Errorf("Stats.Deleted = %d, want 0: the sweep retires a person (OD-08 = (a))", s.Stats.Deleted)
		}
		for _, cmID := range gone {
			if findByCMID(t, app, "persons", cmID, year).GetDateTime(retiredAtField).IsZero() {
				t.Errorf("person %d was not retired", cmID)
			}
		}
		// A retire is a save: no delete cascade fires, so the mappings stay with the kept person.
		if n := countRows(t, app, "normalized_mappings", fmt.Sprintf("year = %d", year)); n != len(gone) {
			t.Errorf("%d normalized_mappings rows left for %d after the retire, want %d", n, year, len(gone))
		}

		// The run's verdict, from the one place that weighs it. Before the fix this read
		// failed / "1 database operations failed", which is what sync_runs recorded on 10-29.
		var completed Status
		applyCompletionStatus(&completed, &s.Stats, nil)
		if completed.Status != statusSuccess {
			t.Errorf("run status = %q (%q), want %q", completed.Status, completed.Error, statusSuccess)
		}

		// Deleting both people still cascades, rather than blanking two rows into
		// UNIQUE(person, session, category).
		deleteByCMIDs(t, app, "persons", year, gone)
		if n := countRows(t, app, "normalized_mappings", fmt.Sprintf("year = %d", year)); n != 0 {
			t.Errorf("%d normalized_mappings rows left for %d, want 0: a mapping goes with its person", n, year)
		}
	})

	// The household half of the same pass: two orphaned households answering the same field.
	t.Run("household sweep retires, and a delete cascades, two households sharing a field", func(t *testing.T) {
		year := primary
		def := saveRecord(t, app, "custom_field_defs", map[string]any{
			"cm_id": 9400201, "name": "HH-Test Field", "partition": "Family",
		})
		gone := []int{9400301, 9400302}
		for _, cmID := range gone {
			hid := saveRecord(t, app, "households", map[string]any{"cm_id": cmID, "year": year})
			saveRecord(t, app, "household_custom_values", map[string]any{
				"household": hid, "field_definition": def, "value": "yes", "year": year,
			})
		}

		s := NewPersonsSync(app, nil)
		if err := s.deleteHouseholdOrphans(year, map[int]bool{}); err != nil {
			t.Fatalf("household sweep: %v", err)
		}

		if s.Stats.Errors != 0 {
			t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
		}
		for _, cmID := range gone {
			if findByCMID(t, app, "households", cmID, year).GetDateTime(retiredAtField).IsZero() {
				t.Errorf("household %d was not retired", cmID)
			}
		}
		// A retire is a save: the custom values stay with the kept household.
		if n := countRows(t, app, "household_custom_values", fmt.Sprintf("year = %d", year)); n != len(gone) {
			t.Errorf("%d household_custom_values rows left for %d after the retire, want %d", n, year, len(gone))
		}

		// Deleting both households still cascades, rather than blanking two rows into
		// UNIQUE(year, household, field_definition).
		deleteByCMIDs(t, app, "households", year, gone)
		if n := countRows(t, app, "household_custom_values", fmt.Sprintf("year = %d", year)); n != 0 {
			t.Errorf("%d household_custom_values rows left for %d, want 0: a value goes with its household", n, year)
		}
	})

	// The sessions sweep: one person's mappings in two sessions that both go away.
	t.Run("deleting two sessions that hold one person's geo mappings", func(t *testing.T) {
		const year = 2024
		pid := saveRecord(t, app, "persons", map[string]any{
			"cm_id": 9400401, "first_name": "Liam", "last_name": "Smith", "year": year,
		})
		sessions := make([]string, 0, 2)
		for _, cmID := range []int{9400501, 9400502} {
			sid := saveRecord(t, app, "camp_sessions", map[string]any{
				"cm_id": cmID, "name": "Session", "year": year, "session_type": "main",
				"start_date": "2024-06-20 00:00:00.000Z", "end_date": "2024-07-10 00:00:00.000Z",
			})
			sessions = append(sessions, sid)
			saveRecord(t, app, "normalized_mappings", map[string]any{
				"category": categorySchool, "normalized_value": "Oak Elementary", "original_value": "oak elem",
				"year": year, "person": pid, "session": sid,
			})
		}

		for _, sid := range sessions {
			rec, err := app.FindRecordById("camp_sessions", sid)
			if err != nil {
				t.Fatalf("find session: %v", err)
			}
			if err := app.Delete(rec); err != nil {
				t.Errorf("delete session %s: %v", sid, err)
			}
		}
		if n := countRows(t, app, "normalized_mappings", fmt.Sprintf("year = %d", year)); n != 0 {
			t.Errorf("%d normalized_mappings rows left for %d, want 0: a mapping goes with its session", n, year)
		}
	})

	// The scenario half (owner ruling 2026-10-29: "if someone moves from enrolled to another
	// status? we can kill their draft placements"). Two campers placed in one scenario leave
	// CampMinder. bunk_assignments_draft is UNIQUE(year, session, person, scenario), so blanking
	// the first draft's person and then the second's lands both on (year, session, '', scenario)
	// and fails the second person's delete. Cascading takes the drafts with the people instead.
	t.Run("persons sweep retires, and a delete cascades, two campers placed in the same scenario", func(t *testing.T) {
		year := primary
		session := saveRecord(t, app, "camp_sessions", map[string]any{
			"cm_id": 9400601, "name": "Session 2", "year": year, "session_type": "main",
			"start_date": "2023-06-20 00:00:00.000Z", "end_date": "2023-07-10 00:00:00.000Z",
		})
		scenario := saveRecord(t, app, "saved_scenarios", map[string]any{
			"name": "April draft", "session": session, "year": year,
		})
		gone := []int{9400701, 9400702}
		for _, cmID := range gone {
			pid := saveRecord(t, app, "persons", map[string]any{
				"cm_id": cmID, "first_name": "Mia", "last_name": "Brown", "year": year,
			})
			saveRecord(t, app, "bunk_assignments_draft", map[string]any{
				"scenario": scenario, "person": pid, "session": session, "year": year,
			})
		}

		s := NewPersonsSync(app, nil)
		processThreeCampers(t, s, year)
		if err := s.deleteOrphans(year); err != nil {
			t.Fatalf("persons sweep: %v", err)
		}

		if s.Stats.Errors != 0 {
			t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
		}
		for _, cmID := range gone {
			if findByCMID(t, app, "persons", cmID, year).GetDateTime(retiredAtField).IsZero() {
				t.Errorf("person %d was not retired", cmID)
			}
		}
		// A retire is a save: the draft placements stay with the kept campers.
		if n := countRows(t, app, "bunk_assignments_draft", fmt.Sprintf("year = %d", year)); n != len(gone) {
			t.Errorf("%d bunk_assignments_draft rows left for %d after the retire, want %d", n, year, len(gone))
		}

		// Deleting both campers still cascades, rather than blanking two drafts into
		// UNIQUE(year, session, person, scenario).
		deleteByCMIDs(t, app, "persons", year, gone)
		if n := countRows(t, app, "bunk_assignments_draft", fmt.Sprintf("year = %d", year)); n != 0 {
			t.Errorf("%d bunk_assignments_draft rows left for %d, want 0: a draft placement goes with its camper", n, year)
		}
		if n := countRows(t, app, "saved_scenarios", fmt.Sprintf("year = %d", year)); n != 1 {
			t.Errorf("%d saved_scenarios left for %d, want 1: the scenario itself stays", n, year)
		}
	})

	// OD-08 = (a) on the real schema: of two dropped sessions, the one an attendee and a saved
	// scenario point at is retired (the reference check walks every real relation and listed
	// CampMinder-id field without error), and the draft nothing points at is deleted.
	t.Run("sessions sweep retires a referenced session and deletes a draft", func(t *testing.T) {
		const year = 2022
		kept := saveRecord(t, app, "camp_sessions", map[string]any{
			"cm_id": 9400801, "name": "Session 3", "year": year, "session_type": "main",
			"start_date": "2022-06-20 00:00:00.000Z", "end_date": "2022-07-10 00:00:00.000Z",
		})
		saveRecord(t, app, "camp_sessions", map[string]any{
			"cm_id": 9400802, "name": "Session 4", "year": year, "session_type": "main",
			"start_date": "2022-07-12 00:00:00.000Z", "end_date": "2022-08-01 00:00:00.000Z",
		})
		pid := saveRecord(t, app, "persons", map[string]any{
			"cm_id": 9400901, "first_name": "Liam", "last_name": "Garcia", "year": year,
		})
		saveRecord(t, app, "attendees", map[string]any{
			"person": pid, "person_id": 9400901, "session": kept, "year": year, "status_id": 2,
		})
		saveRecord(t, app, "saved_scenarios", map[string]any{"name": "Draft", "session": kept, "year": year})

		s := sweepSessions(t, app, year)
		if s.Stats.Errors != 0 {
			t.Errorf("Stats.Errors = %d, want 0", s.Stats.Errors)
		}
		if findByCMID(t, app, "camp_sessions", 9400801, year).GetDateTime(retiredAtField).IsZero() {
			t.Error("the referenced session was not retired")
		}
		if existsByCMID(t, app, "camp_sessions", 9400802, year) {
			t.Error("the unreferenced draft session survived the sweep")
		}
		if n := countRows(t, app, "attendees", fmt.Sprintf("year = %d", year)); n != 1 {
			t.Errorf("%d attendees left for %d, want 1: a retire keeps the enrollment", n, year)
		}
	})

	// The class, so a fourth instance fails here rather than in a nightly.
	t.Run("no other optional relation blanks into a unique index", func(t *testing.T) {
		assertNoUnreviewedBlankingUniqueRelations(t, app)
	})

	// The opposite class: a relation that DOES cascade from a list one CampMinder removal shrinks.
	t.Run("nothing unreviewed is deleted with a removed CampMinder list entry", func(t *testing.T) {
		assertEverySweptListIsChecked(t)
		assertNoUnreviewedListCascades(t, app)
	})
}

// campMinderLists are the tables whose rows a job deletes when CampMinder drops the entry: the
// sweepList callers (each one is required to be here, below), camp_sessions and attendees.
var campMinderLists = []string{
	"attendees", "bunks", "camp_sessions", "custom_field_defs", "divisions", "financial_categories",
	"payment_methods", "person_tag_defs", "session_groups", "staff_org_categories", "staff_positions",
	"staff_program_areas",
}

var sweepListCall = regexp.MustCompile(`\.sweepList\(\s*("\w+")?`)

// assertEverySweptListIsChecked fails a job that sweeps a list campMinderLists does not name.
func assertEverySweptListIsChecked(t *testing.T) {
	t.Helper()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("list the sync sources: %v", err)
	}
	calls := 0
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		src, err := os.ReadFile(file) //nolint:gosec // a source file of this package
		if err != nil {
			t.Fatalf("read %s: %v", file, err)
		}
		for _, call := range sweepListCall.FindAllStringSubmatch(string(src), -1) {
			calls++
			if table := strings.Trim(call[1], `"`); !slices.Contains(campMinderLists, table) {
				t.Errorf("%s sweeps %q, which campMinderLists does not name", file, table)
			}
		}
	}
	if calls == 0 {
		t.Error("no sweepList call found in the sync sources: this check asserted nothing")
	}
}

// listCascadesReviewed lists every relation that cascades from one of campMinderLists, and says why
// its rows may go with the entry. Such a relation takes every row that points at the entry, in every
// season the entry serves, so one whose rows still mean something without the entry must not cascade.
var listCascadesReviewed = map[string]string{
	"bunk_assignments.bunk":    "a CampMinder placement in a cabin of one season; without the cabin it says nothing",
	"bunk_plans.bunk":          "a CampMinder link between a cabin and a session; without the cabin it says nothing",
	"bunk_assignments.session": "the sessions sweep retires a session that has one, so it never fires there",
	"bunk_plans.session":       "as for bunk_assignments.session",
	"normalized_mappings.session": "as for bunk_assignments.session; the rows are also rebuilt by " +
		"normalize_geographic",
	"camper_transportation.attendee": "one camper's transportation for the enrollment that is gone",
	"locked_group_members.attendee": "staff put this enrollment in a locked group; without the enrollment " +
		"there is nobody to lock",
}

func assertNoUnreviewedListCascades(t *testing.T, app core.App) {
	t.Helper()
	cols, err := app.FindAllCollections()
	if err != nil {
		t.Fatalf("list collections: %v", err)
	}
	lists := map[string]string{}
	for _, name := range campMinderLists {
		c, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatalf("find %s: %v", name, err)
		}
		lists[c.Id] = name
	}

	seen := map[string]bool{}
	for _, c := range cols {
		for _, f := range c.Fields {
			rel, ok := f.(*core.RelationField)
			if !ok || !rel.CascadeDelete || lists[rel.CollectionId] == "" {
				continue
			}
			key := c.Name + "." + rel.Name
			seen[key] = true
			if _, ok := listCascadesReviewed[key]; !ok {
				t.Errorf("%s cascades from %s: one entry CampMinder drops deletes every %s row that has only "+
					"that entry. Turn the cascade off, or add it to listCascadesReviewed with the reason",
					key, lists[rel.CollectionId], c.Name)
			}
		}
	}
	for key := range listCascadesReviewed {
		if !seen[key] {
			t.Errorf("%s: listed in listCascadesReviewed but it no longer cascades; remove the entry", key)
		}
	}
}

// blankingUniqueRelationsReviewed lists every relation that is optional, does not cascade, and
// sits in a UNIQUE index -- so a delete of the record it points at blanks it, and a second such
// blank on the same remaining key collides and fails the delete -- and says why each is left that
// way. Adding a relation of that shape anywhere means adding it here with a reason, or making it
// cascade.
var blankingUniqueRelationsReviewed = map[string]string{
	"staff.person": "the persons sweep RETIRES a staff-linked person instead of deleting it " +
		"(owner ruling C, kindred#3303), so staff.person is never blanked by the sweep",
	// bunk_assignments_draft.person is NOT here: it cascades since 1500000257 (owner ruling
	// 2026-10-29, "we can kill their draft placements"). Only its session twin stays.
	"bunk_assignments_draft.session": "every draft carries a scenario, saved_scenarios.session is " +
		"required, and a session that still has a scenario cannot be deleted at all -- so this " +
		"relation is never blanked",
	"person_custom_values.field_definition": "cascading would let one custom_field_defs sweep delete every " +
		"answer to that field; the collision is today's only brake on that, so it is an owner call",
	"household_custom_values.field_definition": "as for person_custom_values.field_definition " +
		"(owner ruling 2026-10-29: \"save the custom field history\")",
}

var uniqueIndexColumns = regexp.MustCompile(`(?is)^\s*CREATE\s+UNIQUE\s+INDEX\b.*?\((.*?)\)`)

func assertNoUnreviewedBlankingUniqueRelations(t *testing.T, app core.App) {
	t.Helper()
	cols, err := app.FindAllCollections()
	if err != nil {
		t.Fatalf("list collections: %v", err)
	}

	var found []string
	for _, c := range cols {
		inUnique := map[string]bool{}
		for _, idx := range c.Indexes {
			m := uniqueIndexColumns.FindStringSubmatch(idx)
			if m == nil {
				continue
			}
			for _, part := range strings.Split(m[1], ",") {
				inUnique[strings.Trim(strings.TrimSpace(part), "`\"[]")] = true
			}
		}
		for _, f := range c.Fields {
			rel, ok := f.(*core.RelationField)
			if !ok || rel.CascadeDelete || rel.Required || !inUnique[rel.Name] {
				continue
			}
			found = append(found, c.Name+"."+rel.Name)
		}
	}
	slices.Sort(found)

	seen := map[string]bool{}
	for _, key := range found {
		seen[key] = true
		if _, ok := blankingUniqueRelationsReviewed[key]; !ok {
			t.Errorf("%s: an optional, non-cascading relation inside a UNIQUE index. Deleting the record it "+
				"points at blanks it, and a second blank on the same key fails that delete. Make it cascade, or "+
				"add it to blankingUniqueRelationsReviewed with the reason it must not", key)
		}
	}
	for key := range blankingUniqueRelationsReviewed {
		if !seen[key] {
			t.Errorf("%s: listed in blankingUniqueRelationsReviewed but no longer that shape; remove the entry", key)
		}
	}
}
