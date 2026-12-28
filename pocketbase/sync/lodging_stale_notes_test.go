package sync

import (
	"context"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// kindred#2464, owner ruling 2026-12-26: when a family cancels, Kindred ignores the cabin still
// typed for them in CampMinder, and the old notes about it close by themselves.

const (
	staleHousehold = 9601
	staleChild     = 5601
	staleSibling   = 5602
	staleGuest     = 5611

	// CampMinder's attendee statuses (docs/reference/tables.md), as literals: what the ingest
	// reads as a cancellation is the thing under test.
	testCancelled  = 32
	testWithdrawn  = 256
	testWaitlisted = 8
)

type staleFixture struct {
	lflFixture
	app       core.App
	household string
	child     string
	value     string // the household_custom_values row
}

// seedStaleFamily is a family with a cabin typed on the household, and one registration of their
// child per status given, all at the later Family Camp weekend.
func seedStaleFamily(t *testing.T, statuses ...int) *staleFixture {
	t.Helper()
	app := newSyncTestApp(t)
	f := &staleFixture{lflFixture: seedLikeForLike(t, app), app: app}
	f.household = addHousehold(t, app, staleHousehold, 2026)
	f.child = addPerson(t, app, staleChild, staleHousehold, 2026, f.household)
	for _, status := range statuses {
		addAttendee(t, app, f.child, f.fc3, staleChild, status, 2026)
	}
	f.value = addHouseholdValue(t, app, f.household, f.householdDef, histCabinA, lflBeforeFC1, 2026)
	return f
}

// addStaleGuest is one adult-weekend guest with a person cabin value.
func (f *staleFixture) addStaleGuest(t *testing.T, status int) (guest, value string) {
	t.Helper()
	ww := addSession(t, f.app, lflWWCMID, "Women's Weekend", sessionTypeAdult,
		"2026-10-10 07:00:00.000Z", "2026-10-12 07:00:00.000Z", 2026)
	hh := addHousehold(t, f.app, 9611, 2026)
	guest = addPerson(t, f.app, staleGuest, 9611, 2026, hh)
	if status != 0 {
		addAttendee(t, f.app, guest, ww, staleGuest, status, 2026)
	}
	return guest, addPersonValue(t, f.app, guest, f.personDef, histCabinB, lflBeforeFC1, 2026)
}

// seedNote stores a note an earlier night wrote.
func (f *staleFixture) seedNote(t *testing.T, kind, raw, field string, householdCMID, personCMID int) string {
	t.Helper()
	return seedIssue(t, f.app, map[string]any{
		"kind": kind, "raw_value": raw, "source_field": field, "year": 2026,
		"household_cm_id": householdCMID, "person_cm_id": personCMID,
		"occurrences": 1, "is_resolved": false,
	})
}

func (f *staleFixture) seedFamilyNote(t *testing.T) string {
	t.Helper()
	return f.seedNote(t, issueNoSession, histCabinA, fieldNameFamilyCampCabin, staleHousehold, 0)
}

func (f *staleFixture) seedGuestNote(t *testing.T) string {
	t.Helper()
	return f.seedNote(t, issueNoSession, histCabinB, fieldNameReportableFamilyCampCabin, 0, staleGuest)
}

func (f *staleFixture) note(t *testing.T, id string) *core.Record {
	t.Helper()
	rec, err := f.app.FindRecordById("lodging_ingest_issues", id)
	if err != nil {
		t.Fatalf("the note is gone; it must close, not go: %v", err)
	}
	return rec
}

func (f *staleFixture) assertOpen(t *testing.T, id, why string) {
	t.Helper()
	if f.note(t, id).GetBool("is_resolved") {
		t.Errorf("the note closed, want it open: %s", why)
	}
}

func (f *staleFixture) assertClosedBySync(t *testing.T, id string) {
	t.Helper()
	rec := f.note(t, id)
	if !rec.GetBool("is_resolved") {
		t.Fatal("the note is still open")
	}
	if got := rec.GetString("resolution_note"); !strings.HasPrefix(got, "Closed by the sync: ") {
		t.Errorf("resolution_note = %q, want one that says the sync closed it", got)
	}
}

func TestStaleNotes_WhichCabinsWithoutAWeekendAreNoted(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name     string
		statuses []int
		want     int
	}{
		{"cancelled", []int{testCancelled}, 0},
		{"withdrawn", []int{testWithdrawn}, 0},
		{"cancelled twice", []int{testCancelled, testCancelled}, 0},
		{"no registration at all", nil, 1},
		{"waitlisted", []int{testWaitlisted}, 1},
		{"cancelled one, waitlisted for another", []int{testCancelled, testWaitlisted}, 1},
	}
	for _, tc := range cases {
		t.Run("family "+tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedStaleFamily(t, tc.statuses...)
			runLodgingSync(t, f.app, 2026, false)
			if got := len(issuesOfKind(t, f.app, issueNoSession)); got != tc.want {
				t.Errorf("no_session rows = %d, want %d", got, tc.want)
			}
		})
	}
	for _, tc := range []struct {
		name   string
		status int
		want   int
	}{
		{"cancelled", testCancelled, 0},
		{"withdrawn", testWithdrawn, 0},
		{"no registration at all", 0, 1},
		{"waitlisted", testWaitlisted, 1},
	} {
		t.Run("guest "+tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedStaleFamily(t, statusIDActiveEnrolled)
			f.addStaleGuest(t, tc.status)
			runLodgingSync(t, f.app, 2026, false)
			if got := len(issuesOfKind(t, f.app, issueNoSession)); got != tc.want {
				t.Errorf("no_session rows = %d, want %d", got, tc.want)
			}
		})
	}
}

// A family is judged on all of its people, and only on registrations that still stand.
func TestStaleNotes_AFamilyIsJudgedOnAllItsPeople(t *testing.T) {
	t.Parallel()
	t.Run("a sibling is on the waitlist", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t, testCancelled)
		sibling := addPerson(t, f.app, staleSibling, staleHousehold, 2026, f.household)
		addAttendee(t, f.app, sibling, f.fc1, staleSibling, testWaitlisted, 2026)
		runLodgingSync(t, f.app, 2026, false)
		if got := len(issuesOfKind(t, f.app, issueNoSession)); got != 1 {
			t.Errorf("no_session rows = %d, want 1", got)
		}
	})
	t.Run("a summer session says nothing about the weekend", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t, testCancelled)
		summer := addSession(t, f.app, 1000401, "Session 2", "main",
			"2026-07-01 07:00:00.000Z", "2026-07-14 07:00:00.000Z", 2026)
		addAttendee(t, f.app, f.child, summer, staleChild, statusIDActiveEnrolled, 2026)
		runLodgingSync(t, f.app, 2026, false)
		if got := len(issuesOfKind(t, f.app, issueNoSession)); got != 0 {
			t.Errorf("no_session rows = %d, want 0", got)
		}
	})
	t.Run("the child is drawn on another household's card", func(t *testing.T) {
		t.Parallel()
		f := seedTwoHouseholds(t, func(*lflFixture) []string { return nil })
		addAttendee(t, f.app, f.child, f.fc1, twoHHChild, testCancelled, 2026)
		f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)
		runLodgingSync(t, f.app, 2026, false)
		if got := len(issuesOfKind(t, f.app, issueNoSession)); got != 0 {
			t.Errorf("no_session rows = %d, want 0", got)
		}
	})
	t.Run("only a registration CampMinder stopped returning", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t)
		saveRecord(t, f.app, "attendees", map[string]any{
			"person": f.child, "person_id": staleChild, "session": f.fc3, "status_id": testCancelled,
			"year": 2026, retiredAtField: "2026-06-01 10:00:00.000Z",
		})
		runLodgingSync(t, f.app, 2026, false)
		if got := len(issuesOfKind(t, f.app, issueNoSession)); got != 1 {
			t.Errorf("no_session rows = %d, want 1: no registration stands", got)
		}
	})
}

// The rows production holds: notes earlier nights wrote for people who had cancelled.
func TestStaleNotes_NotesOfCancelledFamiliesCloseTheFirstNight(t *testing.T) {
	t.Parallel()
	f := seedStaleFamily(t, testCancelled)
	f.addStaleGuest(t, testCancelled)
	family, guest := f.seedFamilyNote(t), f.seedGuestNote(t)
	otherYear := seedIssue(t, f.app, map[string]any{
		"kind": issueNoSession, "raw_value": histCabinA, "source_field": fieldNameFamilyCampCabin,
		"year": 2025, "household_cm_id": staleHousehold, "is_resolved": false,
	})

	// The close must not look like a tick by staff: replayOnResolve would run a replay.
	staffTicks := 0
	f.app.OnRecordAfterUpdateSuccess("lodging_ingest_issues").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetBool("is_resolved") && !ClosedBySync(e.Context) {
			staffTicks++
		}
		return e.Next()
	})

	runLodgingSync(t, f.app, 2026, false)

	f.assertClosedBySync(t, family)
	f.assertClosedBySync(t, guest)
	f.assertOpen(t, otherYear, "this run did not read that season")
	if staffTicks != 0 {
		t.Errorf("%d closes read as a tick by staff, want 0", staffTicks)
	}
}

func TestStaleNotes_AFamilyThatBooksAgainIsPlacedAndTheNoteCloses(t *testing.T) {
	t.Parallel()
	f := seedStaleFamily(t, testCancelled)
	note := f.seedFamilyNote(t)
	addAttendee(t, f.app, f.child, f.fc1, staleChild, statusIDActiveEnrolled, 2026)

	runLodgingSync(t, f.app, 2026, false)

	assertPlaced(t, placementsBySession(t, f.app), f.fc1, f.unitA, "the weekend they booked again")
	f.assertClosedBySync(t, note)
	if open := openIssues(t, f.app); len(open) != 0 {
		t.Errorf("open notes = %v, want none", open)
	}
}

// A note the sync closed opens again when the problem comes back; one staff dismissed does not.
func TestStaleNotes_OnlyTheSyncsOwnCloseOpensAgain(t *testing.T) {
	t.Parallel()
	f := seedStaleFamily(t) // no registration at all, so the cabin is noted
	runLodgingSync(t, f.app, 2026, false)
	rows := issuesOfKind(t, f.app, issueNoSession)
	if len(rows) != 1 {
		t.Fatalf("no_session rows = %d, want 1", len(rows))
	}
	note := rows[0].Id

	setField(t, f.app, "household_custom_values", f.value, "value", "")
	runLodgingSync(t, f.app, 2026, false)
	f.assertClosedBySync(t, note)

	setField(t, f.app, "household_custom_values", f.value, "value", histCabinA)
	runLodgingSync(t, f.app, 2026, false)
	f.assertOpen(t, note, "the cabin is typed again")
	if got := f.note(t, note).GetString("resolution_note"); got != "" {
		t.Errorf("resolution_note = %q on an open note, want none", got)
	}

	dismissIssue(t, f.app, note)
	want := f.note(t, note).GetString("resolution_note")
	for _, value := range []string{histCabinA, "", histCabinA} {
		setField(t, f.app, "household_custom_values", f.value, "value", value)
		runLodgingSync(t, f.app, 2026, false)
		got := f.note(t, note)
		if !got.GetBool("is_resolved") || got.GetString("resolution_note") != want {
			t.Fatalf("a run with the value %q changed the note staff dismissed", value)
		}
	}
}

// "Not seen" only means "gone" after a run that read every value.
func TestStaleNotes_AnIncompleteReadClosesNothing(t *testing.T) {
	t.Parallel()
	seed := func(t *testing.T) (f *staleFixture, family, guest string) {
		t.Helper()
		f = seedStaleFamily(t, testCancelled)
		f.addStaleGuest(t, testCancelled)
		family, guest = f.seedFamilyNote(t), f.seedGuestNote(t)
		return f, family, guest
	}
	disable := func(t *testing.T, f *staleFixture, cmID int, name, target string) {
		t.Helper()
		saveRecord(t, f.app, "lodging_field_mappings", map[string]any{
			"field_cm_id": cmID, "field_name": name, "target": target, "is_enabled": false,
		})
	}

	t.Run("the run fails after the households", func(t *testing.T) {
		t.Parallel()
		f, family, guest := seed(t)
		col, err := f.app.FindCollectionByNameOrId("person_custom_values")
		if err != nil {
			t.Fatalf("find person_custom_values: %v", err)
		}
		if delErr := f.app.Delete(col); delErr != nil {
			t.Fatalf("drop person_custom_values: %v", delErr)
		}
		s := NewLodgingAssignmentsSync(f.app)
		s.Year, s.ActiveSeasonYear = 2026, 2026
		if s.Sync(context.Background()) == nil {
			t.Fatal("Sync succeeded without person_custom_values")
		}
		f.assertOpen(t, family, "the run failed")
		f.assertOpen(t, guest, "the run failed")
	})
	t.Run("the household question is off", func(t *testing.T) {
		t.Parallel()
		f, family, guest := seed(t)
		disable(t, f, cmIDFamilyCampCabin, fieldNameFamilyCampCabin, targetCabinAssignmentHousehold)
		runLodgingSync(t, f.app, 2026, false)
		f.assertOpen(t, family, "no household value was read")
		f.assertClosedBySync(t, guest)
	})
	t.Run("the person question is off", func(t *testing.T) {
		t.Parallel()
		f, family, guest := seed(t)
		disable(t, f, cmIDReportableFamilyCampCabin, fieldNameReportableFamilyCampCabin, targetCabinAssignmentPerson)
		runLodgingSync(t, f.app, 2026, false)
		f.assertClosedBySync(t, family)
		f.assertOpen(t, guest, "no person value was read")
	})
	t.Run("the household values are missing altogether", func(t *testing.T) {
		t.Parallel()
		f, family, guest := seed(t)
		// A cabin emptied in CampMinder leaves a blank answer; no answers at all is a failed read.
		value, err := f.app.FindRecordById("household_custom_values", f.value)
		if err != nil {
			t.Fatalf("find the household value: %v", err)
		}
		if delErr := f.app.Delete(value); delErr != nil {
			t.Fatalf("delete the household value: %v", delErr)
		}
		runLodgingSync(t, f.app, 2026, false)
		f.assertOpen(t, family, "no household value was there to read")
		f.assertClosedBySync(t, guest)
	})
	t.Run("a value's owner is unknown", func(t *testing.T) {
		t.Parallel()
		f, family, guest := seed(t)
		// Last season's record: this season's read cannot say whose cabin this is.
		stranger := addHousehold(t, f.app, 9698, 2025)
		addHouseholdValue(t, f.app, stranger, f.householdDef, histCabinB, lflBeforeFC1, 2026)
		runLodgingSync(t, f.app, 2026, false)
		f.assertOpen(t, family, "one household value could be anybody's")
		f.assertClosedBySync(t, guest)
	})
}

func TestStaleNotes_TheZeroAnswersNoteClosesOnceAnAnswerComesIn(t *testing.T) {
	t.Parallel()
	f := seedStaleFamily(t, statusIDActiveEnrolled)
	lastYear := addHousehold(t, f.app, staleHousehold, 2025)
	addHouseholdValue(t, f.app, lastYear, f.householdDef, histCabinA, lflBeforeFC1, 2025)
	setField(t, f.app, "household_custom_values", f.value, "value", "")
	otherQuestion := f.seedNote(t, issueFieldZeroValues,
		fieldNameReportableFamilyCampCabin, fieldNameReportableFamilyCampCabin, 0, 0)

	runLodgingSync(t, f.app, 2026, false)
	var note string
	for _, row := range issuesOfKind(t, f.app, issueFieldZeroValues) {
		if row.GetString("raw_value") == fieldNameFamilyCampCabin {
			note = row.Id
		}
	}
	if note == "" {
		t.Fatal("no zero-answers note for the household question")
	}
	f.assertOpen(t, note, "nobody has answered yet")

	setField(t, f.app, "household_custom_values", f.value, "value", histCabinA)
	runLodgingSync(t, f.app, 2026, false)
	f.assertClosedBySync(t, note)
	f.assertOpen(t, otherQuestion, "that question still has no answers")

	setField(t, f.app, "household_custom_values", f.value, "value", "")
	runLodgingSync(t, f.app, 2026, false)
	f.assertOpen(t, note, "the answers are gone again")
}

func TestStaleNotes_ADryRunListsTheClosesAndWritesNothing(t *testing.T) {
	t.Parallel()
	f := seedStaleFamily(t, testCancelled)
	family := f.seedFamilyNote(t)
	zero := f.seedNote(t, issueFieldZeroValues, fieldNameFamilyCampCabin, fieldNameFamilyCampCabin, 0, 0)

	s := runLodgingSync(t, f.app, 2026, true)

	listed := map[string]bool{}
	for _, c := range s.DryRunClosures {
		listed[c.ID] = true
	}
	if len(listed) != 2 || !listed[family] || !listed[zero] {
		t.Errorf("planned closes = %+v, want the family's note and the zero-answers note", s.DryRunClosures)
	}
	f.assertOpen(t, family, "a dry run writes nothing")
	f.assertOpen(t, zero, "a dry run writes nothing")
}

// A replay reads a cancelled family's cabin as the nightly does: it places nothing, says so, and
// writes no note the next night would only close.
func TestStaleNotes_AReplayIgnoresACancelledFamily(t *testing.T) {
	t.Parallel()
	t.Run("one note", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t, testCancelled)
		note := f.seedFamilyNote(t)
		setField(t, f.app, "lodging_ingest_issues", note, "is_resolved", true)
		res, err := ReplayIssue(f.app, note)
		if err != nil {
			t.Fatalf("ReplayIssue: %v", err)
		}
		if res.Placed || len(res.Blockers) != 0 {
			t.Errorf("result = %+v, want nothing placed and nothing in the way", res)
		}
		if !f.note(t, note).GetBool("is_resolved") {
			t.Error("the replay opened the note again")
		}
	})
	t.Run("a mapped cabin name", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t, testCancelled)
		other := addHousehold(t, f.app, 9699, 2026)
		addFamilyOfFour(t, f.app, other, 9699, 5691, f.fc1)
		addHouseholdValue(t, f.app, other, f.householdDef, histCabinA, lflBeforeFC1, 2026)
		note := f.seedNote(t, issueUnresolvedAlias, histCabinA, fieldNameFamilyCampCabin, 0, 0)
		setField(t, f.app, "lodging_ingest_issues", note, "is_resolved", true)
		placed, err := ReplayPartylessIssue(f.app, note)
		if err != nil {
			t.Fatalf("ReplayPartylessIssue: %v", err)
		}
		if placed != 1 {
			t.Errorf("placed = %d, want 1: only the other family has a weekend", placed)
		}
		if got := len(issuesOfKind(t, f.app, issueNoSession)); got != 0 {
			t.Errorf("no_session rows = %d, want 0", got)
		}
	})
}

// typedUnknown is a cabin name no unit and no alias has.
const typedUnknown = "Somewhere Else"

func (f *staleFixture) seedNameNote(t *testing.T, field string) string {
	t.Helper()
	return f.seedNote(t, issueUnresolvedAlias, typedUnknown, field, 0, 0)
}

// The Unresolved names list is a list of work: a name only cancelled people typed is none
// (kindred#2762). It carries no family or person, so the list itself cannot leave them out.
func TestStaleNotes_WhoseUnknownNamesAreListed(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name     string
		statuses []int
		want     int
	}{
		{"cancelled", []int{testCancelled}, 0},
		{"withdrawn", []int{testWithdrawn}, 0},
		{"enrolled", []int{statusIDActiveEnrolled}, 1},
		{"waitlisted", []int{testWaitlisted}, 1},
		{"no registration at all", nil, 1},
	} {
		t.Run("family "+tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedStaleFamily(t, tc.statuses...)
			setField(t, f.app, "household_custom_values", f.value, "value", typedUnknown)
			runLodgingSync(t, f.app, 2026, false)
			if got := len(issuesOfKind(t, f.app, issueUnresolvedAlias)); got != tc.want {
				t.Errorf("unresolved_alias rows = %d, want %d", got, tc.want)
			}
		})
	}
	t.Run("a cancelled guest", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t, statusIDActiveEnrolled)
		_, value := f.addStaleGuest(t, testCancelled)
		setField(t, f.app, "person_custom_values", value, "value", typedUnknown)
		runLodgingSync(t, f.app, 2026, false)
		if got := len(issuesOfKind(t, f.app, issueUnresolvedAlias)); got != 0 {
			t.Errorf("unresolved_alias rows = %d, want 0", got)
		}
	})
	t.Run("a family that still comes typed it too", func(t *testing.T) {
		t.Parallel()
		f := seedStaleFamily(t, testCancelled)
		setField(t, f.app, "household_custom_values", f.value, "value", typedUnknown)
		other := addHousehold(t, f.app, 9699, 2026)
		addFamilyOfFour(t, f.app, other, 9699, 5691, f.fc1)
		addHouseholdValue(t, f.app, other, f.householdDef, typedUnknown, lflBeforeFC1, 2026)
		runLodgingSync(t, f.app, 2026, false)
		rows := issuesOfKind(t, f.app, issueUnresolvedAlias)
		if len(rows) != 1 {
			t.Fatalf("unresolved_alias rows = %d, want 1", len(rows))
		}
		if got := rows[0].GetInt("occurrences"); got != 1 {
			t.Errorf("occurrences = %d, want 1: only the family that still comes", got)
		}
	})
}

func TestStaleNotes_AnUnknownNameNobodyWaitsForCloses(t *testing.T) {
	t.Parallel()
	seed := func(t *testing.T, status int) (f *staleFixture, note string) {
		t.Helper()
		f = seedStaleFamily(t, status)
		setField(t, f.app, "household_custom_values", f.value, "value", typedUnknown)
		note = f.seedNameNote(t, fieldNameFamilyCampCabin)
		return f, note
	}

	t.Run("they cancelled, and it opens again when they book again", func(t *testing.T) {
		t.Parallel()
		f, note := seed(t, testCancelled)
		runLodgingSync(t, f.app, 2026, false)
		f.assertClosedBySync(t, note)

		addAttendee(t, f.app, f.child, f.fc1, staleChild, statusIDActiveEnrolled, 2026)
		runLodgingSync(t, f.app, 2026, false)
		f.assertOpen(t, note, "the family is back and its cabin name is still unknown")
	})
	t.Run("the name was put right in CampMinder", func(t *testing.T) {
		t.Parallel()
		f, note := seed(t, statusIDActiveEnrolled)
		setField(t, f.app, "household_custom_values", f.value, "value", histCabinA)
		runLodgingSync(t, f.app, 2026, false)
		f.assertClosedBySync(t, note)
	})
	t.Run("one an enrolled family typed stays", func(t *testing.T) {
		t.Parallel()
		f, note := seed(t, statusIDActiveEnrolled)
		runLodgingSync(t, f.app, 2026, false)
		f.assertOpen(t, note, "the family has no cabin")
	})
	t.Run("marked as not a cabin by staff stays as they left it", func(t *testing.T) {
		t.Parallel()
		f, note := seed(t, statusIDActiveEnrolled)
		dismissIssue(t, f.app, note)
		want := f.note(t, note).GetString("resolution_note")
		runLodgingSync(t, f.app, 2026, false)
		got := f.note(t, note)
		if !got.GetBool("is_resolved") || got.GetString("resolution_note") != want {
			t.Error("the run changed a note staff dismissed")
		}
	})
	t.Run("the guests' names were not read", func(t *testing.T) {
		t.Parallel()
		f, family := seed(t, testCancelled)
		guest := f.seedNameNote(t, fieldNameReportableFamilyCampCabin)
		runLodgingSync(t, f.app, 2026, false)
		f.assertClosedBySync(t, family)
		f.assertOpen(t, guest, "no guest has an answer, so nothing says it is gone")
	})
	t.Run("another season", func(t *testing.T) {
		t.Parallel()
		f, _ := seed(t, testCancelled)
		other := seedIssue(t, f.app, map[string]any{
			"kind": issueUnresolvedAlias, "raw_value": typedUnknown,
			"source_field": fieldNameFamilyCampCabin, "year": 2025, "is_resolved": false,
		})
		runLodgingSync(t, f.app, 2026, false)
		f.assertOpen(t, other, "this run did not read that season")
	})
}
