package sync

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"
)

// kindred#2624 (owner ruling 2026-12-22): "Family Camp-Additional Adults" is
// kept as typed, so staff can plan housing before those adults register
// themselves. It is collapsed exactly as `notes` is and feeds nothing else.

// additionalAdultsField is spelled out rather than read from production: the
// name is what CampMinder sends, so it is part of the specification.
const additionalAdultsField = "Family Camp-Additional Adults"

// additionalAdultsOf reads the stored column through the production write list,
// so a value that reached the struct but not the row still fails.
func additionalAdultsOf(reg *registrationData) string {
	return registrationColumns(reg)["additional_adults"]
}

func TestAdditionalAdultsIsStoredAsTypedAndJoinedAcrossSiblings(t *testing.T) {
	t.Parallel()

	answer := func(person, value string) customValueEntry {
		return customValueEntry{householdPBID: "hh_001", personPBID: person,
			fieldName: additionalAdultsField, value: value}
	}

	cases := []struct {
		name   string
		values []customValueEntry
		want   string
	}{
		{"kept as typed, names and all",
			[]customValueEntry{answer("person_001", "Grandma Ava Martinez & her sister (both 70+)")},
			"Grandma Ava Martinez & her sister (both 70+)"},
		{"one answer copied onto two children is one answer",
			[]customValueEntry{answer("person_001", "Ava Martinez"), answer("person_002", " ava martinez ")},
			"Ava Martinez"},
		{"two different answers both survive",
			[]customValueEntry{answer("person_002", "Noah Davis"), answer("person_001", "Ava Martinez")},
			"Ava Martinez; Noah Davis"},
		{"the same two in the other order",
			[]customValueEntry{answer("person_001", "Ava Martinez"), answer("person_002", "Noah Davis")},
			"Ava Martinez; Noah Davis"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			regs := NewFamilyCampDerivedSync(nil).processRegistrations(nil, tc.values)
			if len(regs) != 1 {
				t.Fatalf("registrations = %d, want 1: an answer with nothing beside it must still be stored", len(regs))
			}
			if got := additionalAdultsOf(regs[0]); got != tc.want {
				t.Errorf("additional_adults = %q, want %q", got, tc.want)
			}
		})
	}
}

// TestAdditionalAdultsReachesNoOtherColumn pins the other half of the ruling:
// no parsing, no matching, and no effect on an adult, a count, a need or the
// share verdict.
func TestAdditionalAdultsReachesNoOtherColumn(t *testing.T) {
	t.Parallel()

	// Worded to trip every reader that scans free text: a second person, a
	// fridge, a mobility need and a sharing request.
	const typed = "Ava Martinez and Noah Davis, she uses a wheelchair and needs a fridge, share with the Garcias"

	household := []customValueEntry{
		{householdPBID: "hh_001", fieldName: "Family Camp Adult 1", value: "Emma Johnson"},
	}
	person := []customValueEntry{
		{householdPBID: "hh_001", personPBID: "person_001", personCMID: 1,
			fieldName: "Family Camp-Anything else", value: "Arriving late"},
	}
	withAnswer := append([]customValueEntry{}, person...)
	withAnswer = append(withAnswer, customValueEntry{householdPBID: "hh_001", personPBID: "person_001",
		personCMID: 1, fieldName: additionalAdultsField, value: typed})

	s := NewFamilyCampDerivedSync(nil)

	adults := s.processAdults(household, withAnswer)
	if len(adults) != 1 || adults[0].name != "Emma Johnson" {
		t.Errorf("adults = %+v, want Emma Johnson alone", adults)
	}
	if medical := s.processMedical(withAnswer); len(medical) != 0 {
		t.Errorf("medical rows = %d, want 0", len(medical))
	}

	before := s.processRegistrations(household, person)
	after := s.processRegistrations(household, withAnswer)
	if len(before) != 1 || len(after) != 1 {
		t.Fatalf("registrations = %d before, %d after, want 1 and 1", len(before), len(after))
	}
	was, is := registrationColumns(before[0]), registrationColumns(after[0])
	if got := is["additional_adults"]; got != typed {
		t.Errorf("additional_adults = %q, want the answer as typed", got)
	}
	for column, value := range is {
		if column != "additional_adults" && value != was[column] {
			t.Errorf("%s changed from %q to %q", column, was[column], value)
		}
	}
}

// TestAdditionalAdultsSyncWritesUpdatesAndForecasts drives the whole job:
// create, no-op replay, dry run of a changed answer, then the real update.
func TestAdditionalAdultsSyncWritesUpdatesAndForecasts(t *testing.T) {
	t.Parallel()

	const year = 2026
	app := newFamilyCampReplayTestApp(t)
	seedRow(t, app, "camp_sessions", map[string]any{
		"cm_id": 9001, "name": "Family Camp 1", "session_type": sessionTypeFamily, "year": year,
		"start_date": "2026-06-05 07:00:00.000Z", "end_date": "2026-06-07 07:00:00.000Z",
	})
	def := seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 36525, "name": additionalAdultsField})
	person := seedRow(t, app, "persons", map[string]any{"year": year, "household": "hh_001"})
	answer := seedRow(t, app, "person_custom_values", map[string]any{
		"year": year, "person": person.Id, "field_definition": def.Id, "value": "Ava Martinez",
	})

	run := func(dryRun bool) Stats {
		t.Helper()
		s := NewFamilyCampDerivedSync(app)
		s.Season = 2027 // pins 2026 as an open season whatever the date
		s.Year = year
		s.DryRun = dryRun
		if err := s.Sync(context.Background()); err != nil {
			t.Fatalf("Sync: %v", err)
		}
		return s.Stats
	}
	stored := func() string {
		t.Helper()
		rows, err := app.FindRecordsByFilter("family_camp_registrations", "year = 2026", "", 0, 0)
		if err != nil || len(rows) != 1 {
			t.Fatalf("family_camp_registrations rows = %d (err %v), want 1", len(rows), err)
		}
		return rows[0].GetString("additional_adults")
	}

	run(false)
	if got := stored(); got != "Ava Martinez" {
		t.Fatalf("after the first run additional_adults = %q, want %q", got, "Ava Martinez")
	}
	if stats := run(false); stats.Updated != 0 || stats.Created != 0 {
		t.Errorf("an unchanged replay wrote: created %d, updated %d", stats.Created, stats.Updated)
	}

	answer.Set("value", "Ava Martinez, Noah Davis")
	if err := app.Save(answer); err != nil {
		t.Fatalf("change the answer: %v", err)
	}
	if stats := run(true); stats.Updated != 1 {
		t.Errorf("dry run forecast %d updates, want 1", stats.Updated)
	}
	if got := stored(); got != "Ava Martinez" {
		t.Errorf("a dry run wrote %q", got)
	}
	if stats := run(false); stats.Updated != 1 {
		t.Errorf("updated = %d, want 1", stats.Updated)
	}
	if got := stored(); got != "Ava Martinez, Noah Davis" {
		t.Errorf("additional_adults = %q after the update", got)
	}
}

// TestAdditionalAdultsSurvivesARenameInCampMinder: staff rename questions, and
// custom_field_defs takes the new name. The id is what still says which question
// it is; routed by name, the next run would blank every stored answer.
func TestAdditionalAdultsSurvivesARenameInCampMinder(t *testing.T) {
	t.Parallel()

	const year = 2026
	app := newFamilyCampReplayTestApp(t)
	seedRow(t, app, "camp_sessions", map[string]any{
		"cm_id": 9001, "name": "Family Camp 1", "session_type": sessionTypeFamily, "year": year,
		"start_date": "2026-06-05 07:00:00.000Z", "end_date": "2026-06-07 07:00:00.000Z",
	})
	def := seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 36525, "name": additionalAdultsField})
	person := seedRow(t, app, "persons", map[string]any{"year": year, "household": "hh_001"})
	seedRow(t, app, "person_custom_values", map[string]any{
		"year": year, "person": person.Id, "field_definition": def.Id, "value": "Ava Martinez",
	})
	// A second answer keeps the household's row, so what is lost is the text.
	notes := seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 36528, "name": "Family Camp-Anything else"})
	seedRow(t, app, "person_custom_values", map[string]any{
		"year": year, "person": person.Id, "field_definition": notes.Id, "value": "Arriving late",
	})

	run := func() string {
		t.Helper()
		s := NewFamilyCampDerivedSync(app)
		s.Season = 2027 // pins 2026 as an open season whatever the date
		s.Year = year
		if err := s.Sync(context.Background()); err != nil {
			t.Fatalf("Sync: %v", err)
		}
		rows, err := app.FindRecordsByFilter("family_camp_registrations", "year = 2026", "", 0, 0)
		if err != nil || len(rows) != 1 {
			t.Fatalf("family_camp_registrations rows = %d (err %v), want 1", len(rows), err)
		}
		return rows[0].GetString("additional_adults")
	}
	if got := run(); got != "Ava Martinez" {
		t.Fatalf("before the rename additional_adults = %q, want %q", got, "Ava Martinez")
	}

	def.Set("name", "Grown-ups joining later")
	if err := app.Save(def); err != nil {
		t.Fatalf("rename the question: %v", err)
	}
	if got := run(); got != "Ava Martinez" {
		t.Errorf("after the rename additional_adults = %q, want %q", got, "Ava Martinez")
	}
}

// TestAdditionalAdultsColumnExistsWithTheCapTheJoinUses reads the migration:
// record.Set on a missing column is a silent no-op, and a join past the real
// cap fails the whole household's save.
func TestAdditionalAdultsColumnExistsWithTheCapTheJoinUses(t *testing.T) {
	t.Parallel()

	paths, err := filepath.Glob("../pb_migrations/*_family_camp_registrations_additional_adults.js")
	if err != nil {
		t.Fatalf("glob: %v", err)
	}
	if len(paths) != 1 {
		t.Fatalf("migrations adding additional_adults = %d, want 1", len(paths))
	}
	source, err := os.ReadFile(paths[0])
	if err != nil {
		t.Fatalf("read %s: %v", paths[0], err)
	}
	m := regexp.MustCompile(`name: "additional_adults"[^}]*max: (\d+)`).FindSubmatch(source)
	if m == nil {
		t.Fatalf("%s declares no additional_adults text field with a max", paths[0])
	}
	declared, err := strconv.Atoi(string(m[1]))
	if err != nil {
		t.Fatalf("max: %v", err)
	}

	long := make([]rune, declared+10)
	for i := range long {
		long[i] = 'a'
	}
	reg := oneRegistration(t, []customValueEntry{{householdPBID: "hh_001", personPBID: "person_001",
		fieldName: additionalAdultsField, value: string(long)}})
	if got := len([]rune(additionalAdultsOf(reg))); got != declared {
		t.Errorf("an over-long answer is stored at %d characters, want the column's own cap %d", got, declared)
	}
}
