package sync

import (
	"slices"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// OD-52, owner ruling 2026-12-08 ("2 - A"): an Adult Reg adult at the SAME
// Family Camp weekend as their household's family is on the family's card.
// If CampMinder holds a person cabin value for them at that weekend:
//
//   - the same cabin as the household's placement there: no person row, nothing
//     raised;
//   - a different cabin, or the household has no cabin there: no person row,
//     and a cabin_conflict queue item so staff can sort it out.
//
// An Adult Reg adult on their own card (no family at that weekend) is
// unchanged: their person value is placed, as #3443 made it.

const (
	ccHousehold   = 9401
	ccGrandparent = 5405
)

// seedFamilyWithGrandparentAtFC3 is a family of four at the later Family Camp
// weekend, with their grandparent registered on Adult Reg for that same
// weekend. householdCabin is the household value ("" writes none); the
// grandparent's person value is personCabin.
func seedFamilyWithGrandparentAtFC3(
	t *testing.T, app core.App, f *lflFixture, householdCabin, personCabin string,
) (hhPBID, gpPBID, personValueID string) {
	t.Helper()
	hhPBID = addHousehold(t, app, ccHousehold, 2026)
	addFamilyOfFour(t, app, hhPBID, ccHousehold, 5401, f.fc3)
	gpPBID = addPerson(t, app, ccGrandparent, ccHousehold, 2026, hhPBID)
	addAttendee(t, app, gpPBID, f.ar3, ccGrandparent, statusIDActiveEnrolled, 2026)
	if householdCabin != "" {
		addHouseholdValue(t, app, hhPBID, f.householdDef, householdCabin, lflBeforeFC1, 2026)
	}
	personValueID = addPersonValue(t, app, gpPBID, f.personDef, personCabin, lflBeforeFC1, 2026)
	return hhPBID, gpPBID, personValueID
}

// assertOneCabinConflict requires exactly one cabin_conflict row, open, naming
// the grandparent, their household, their cabin string and the weekend.
func assertOneCabinConflict(t *testing.T, app core.App, raw string) *core.Record {
	t.Helper()
	rows := issuesOfKind(t, app, issueCabinConflict)
	if len(rows) != 1 {
		t.Fatalf("cabin_conflict rows = %d, want 1", len(rows))
	}
	row := rows[0]
	if row.GetBool("is_resolved") {
		t.Errorf("cabin_conflict row is resolved, want open")
	}
	if got := row.GetString("raw_value"); got != raw {
		t.Errorf("raw_value = %q, want %q", got, raw)
	}
	if got := row.GetString("source_field"); got != fieldNameReportableFamilyCampCabin {
		t.Errorf("source_field = %q, want %q", got, fieldNameReportableFamilyCampCabin)
	}
	if got := row.GetInt("person_cm_id"); got != ccGrandparent {
		t.Errorf("person_cm_id = %d, want %d", got, ccGrandparent)
	}
	if got := row.GetInt("household_cm_id"); got != ccHousehold {
		t.Errorf("household_cm_id = %d, want %d", got, ccHousehold)
	}
	var weekends []int
	if err := row.UnmarshalJSONField("candidate_session_cm_ids", &weekends); err != nil {
		t.Fatalf("candidate_session_cm_ids: %v", err)
	}
	if !slices.Equal(weekends, []int{lflFC3CMID}) {
		t.Errorf("candidate_session_cm_ids = %v, want [%d]", weekends, lflFC3CMID)
	}
	return row
}

func assertNoCabinConflict(t *testing.T, app core.App) {
	t.Helper()
	for _, row := range issuesOfKind(t, app, issueCabinConflict) {
		if !row.GetBool("is_resolved") {
			t.Errorf("open cabin_conflict row for person %d (%q), want none",
				row.GetInt("person_cm_id"), row.GetString("raw_value"))
		}
	}
}

func TestCabinConflict_SameCabinAsTheFamilyWritesNothingAndRaisesNothing(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinA)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: f.unitA,
	})
	if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
		t.Errorf("cabin_conflict rows = %d, want 0", n)
	}
}

func TestCabinConflict_DifferentCabinWritesNoPersonRowAndRaisesAnItem(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: f.unitA,
	})
	assertOneCabinConflict(t, app, histCabinB)
}

func TestCabinConflict_HouseholdWithNoCabinThereRaisesAnItem(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, "", histCabinB)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{})
	assertOneCabinConflict(t, app, histCabinB)
}

// A dry run plans what the sync would write: no person placement at the
// family's weekend, and the household's placement from this same run is what
// the person value is compared against.
func TestCabinConflict_DryRunPlansNoPersonPlacement(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinA)

	s := runLodgingSync(t, app, 2026, true)

	for _, p := range s.DryRunPlan {
		if p.PersonCMID == ccGrandparent {
			t.Errorf("dry run planned a person placement %+v, want none", p)
		}
	}
	if n := s.issues.CountOf(issueCabinConflict); n != 0 {
		t.Errorf("dry run recorded %d cabin_conflict observation(s), want 0 -- same cabin as the family", n)
	}
}

// Unchanged by this ruling: a grandparent alone on Adult Reg at a weekend their
// family does not attend has their own card, and their person value is placed.
func TestCabinConflict_LoneAdultRegAdultIsUnchanged(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	hhCMID, grandparent := seedFamilyThenGrandparentAlone(t, app, &f)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{hhCMID, 0, cmIDFamilyCamp1}: f.unitA,
		{0, grandparent, lflFC3CMID}: f.unitB,
	})
	if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
		t.Errorf("cabin_conflict rows = %d, want 0 -- the grandparent has their own card", n)
	}
}

// The sync closes the item once CampMinder's values agree, and opens it again
// if they disagree once more. A row staff dismissed stays dismissed.
func TestCabinConflict_ClearsWhenTheValuesAgreeAgain(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	_, _, personValue := seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)

	runLodgingSync(t, app, 2026, false)
	first := assertOneCabinConflict(t, app, histCabinB)

	setValue := func(value string) {
		t.Helper()
		rec, err := app.FindRecordById("person_custom_values", personValue)
		if err != nil {
			t.Fatalf("find person value: %v", err)
		}
		rec.Set("value", value)
		if err := app.Save(rec); err != nil {
			t.Fatalf("save person value: %v", err)
		}
	}

	// Staff correct CampMinder: the grandparent's cabin is now the family's.
	setValue(histCabinA)
	runLodgingSync(t, app, 2026, false)
	assertNoCabinConflict(t, app)
	closed, err := app.FindRecordById("lodging_ingest_issues", first.Id)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if !closed.GetBool("is_resolved") {
		t.Fatal("the cabin_conflict row is still open after the values agreed")
	}
	if closed.GetString("resolution_note") != cabinConflictClearedNote {
		t.Errorf("resolution_note = %q, want %q", closed.GetString("resolution_note"), cabinConflictClearedNote)
	}
	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: f.unitA,
	})

	// They disagree again: the same row opens again rather than staying closed.
	setValue(histCabinB)
	runLodgingSync(t, app, 2026, false)
	reopened := assertOneCabinConflict(t, app, histCabinB)
	if reopened.Id != first.Id {
		t.Errorf("a second row was written, want the first reopened")
	}
	if reopened.GetString("resolution_note") != "" {
		t.Errorf("reopened row kept its note %q", reopened.GetString("resolution_note"))
	}

	// Staff dismiss it. The conflict is still in CampMinder, but a dismissal is
	// a human's decision and the next sync leaves it alone.
	reopened.Set("is_resolved", true)
	reopened.Set("resolution_note", "Dismissed by staff.")
	if saveErr := app.Save(reopened); saveErr != nil {
		t.Fatalf("dismiss: %v", saveErr)
	}
	runLodgingSync(t, app, 2026, false)
	dismissed, err := app.FindRecordById("lodging_ingest_issues", first.Id)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if !dismissed.GetBool("is_resolved") {
		t.Error("the sync reopened a row staff dismissed")
	}
}

// The family cancels: the grandparent is now alone on Adult Reg, their own card
// reads their person value, and the conflict no longer exists.
func TestCabinConflict_ClearsWhenTheFamilyIsNoLongerThere(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)
	// Another family at the later weekend keeps it a trusted session.
	other := addHousehold(t, app, 9402, 2026)
	addFamilyOfFour(t, app, other, 9402, 5411, f.fc3)

	runLodgingSync(t, app, 2026, false)
	assertOneCabinConflict(t, app, histCabinB)

	rows, err := app.FindRecordsByFilter("attendees",
		"person_id >= 5401 && person_id <= 5404", "", 0, 0)
	if err != nil {
		t.Fatalf("find family attendees: %v", err)
	}
	for _, r := range rows {
		r.Set("status_id", 4)
		if err := app.Save(r); err != nil {
			t.Fatalf("cancel: %v", err)
		}
	}
	runLodgingSync(t, app, 2026, false)

	assertNoCabinConflict(t, app)
	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}:   f.unitA,
		{0, ccGrandparent, lflFC3CMID}: f.unitB,
	})
}

// A click must do what the next sync does: both replay entry points write no
// person row for a grandparent on the family's card, and raise the conflict.
func TestCabinConflict_ReplayAgreesWithTheSync(t *testing.T) {
	t.Parallel()

	t.Run("party-scoped", func(t *testing.T) {
		t.Parallel()
		app := newSyncTestApp(t)
		f := seedLikeForLike(t, app)
		seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)
		runLodgingSync(t, app, 2026, false)
		id := seedIssue(t, app, map[string]any{
			"kind": issueWriteFailed, "raw_value": histCabinB,
			"source_field": fieldNameReportableFamilyCampCabin, "year": 2026,
			"is_resolved": true, "person_cm_id": ccGrandparent,
		})

		res, err := ReplayIssue(app, id)
		if err != nil {
			t.Fatalf("ReplayIssue: %v", err)
		}
		if res.Placed || !slices.Equal(res.Blockers, []string{issueCabinConflict}) {
			t.Errorf("result = %+v, want not placed, blocked by cabin_conflict", res)
		}
		assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
			{ccHousehold, 0, lflFC3CMID}: f.unitA,
		})
		assertOneCabinConflict(t, app, histCabinB)
	})

	t.Run("fan-out after the alias is mapped", func(t *testing.T) {
		t.Parallel()
		app := newSyncTestApp(t)
		f := seedLikeForLike(t, app)
		const unmapped = "Cabin D"
		seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, unmapped)
		runLodgingSync(t, app, 2026, false)
		// An unresolved string cannot be compared yet; the alias row is the
		// blocker, and no conflict is guessed at.
		if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
			t.Fatalf("cabin_conflict rows before mapping = %d, want 0", n)
		}
		aliasRows := issuesOfKind(t, app, issueUnresolvedAlias)
		if len(aliasRows) != 1 {
			t.Fatalf("unresolved_alias rows = %d, want 1", len(aliasRows))
		}

		// Staff map the string to a unit that is not the family's.
		unitD := addUnit(t, app, "cc-cabin-d", 2026)
		alias := addAlias(t, app, unmapped, []string{unitD}, 0, 0)
		row := aliasRows[0]
		row.Set("is_resolved", true)
		row.Set("resolved_alias", alias)
		if err := app.Save(row); err != nil {
			t.Fatalf("map: %v", err)
		}

		placed, err := ReplayPartylessIssue(app, row.Id)
		if err != nil {
			t.Fatalf("ReplayPartylessIssue: %v", err)
		}
		if placed != 0 {
			t.Errorf("placed = %d, want 0", placed)
		}
		assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
			{ccHousehold, 0, lflFC3CMID}: f.unitA,
		})
		assertOneCabinConflict(t, app, unmapped)
	})
}

// A cabin_conflict row has no placing action. Replaying it is refused, so a
// dismissal can never turn into a person placement.
func TestCabinConflict_ReplayRefusesTheRow(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)
	runLodgingSync(t, app, 2026, false)
	row := assertOneCabinConflict(t, app, histCabinB)
	row.Set("is_resolved", true)
	if err := app.Save(row); err != nil {
		t.Fatalf("dismiss: %v", err)
	}

	if _, err := ReplayIssue(app, row.Id); err == nil {
		t.Error("ReplayIssue accepted a cabin_conflict row, want a refusal")
	}
	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: f.unitA,
	})
	reloaded, err := app.FindRecordById("lodging_ingest_issues", row.Id)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if !reloaded.GetBool("is_resolved") {
		t.Error("the dismissed row was reopened")
	}
}

// setRecordValue rewrites one custom value's string, as a CampMinder edit
// reaching the next sync would.
func setRecordValue(t *testing.T, app core.App, collection, id, value string) {
	t.Helper()
	rec, err := app.FindRecordById(collection, id)
	if err != nil {
		t.Fatalf("find %s %s: %v", collection, id, err)
	}
	rec.Set("value", value)
	if saveErr := app.Save(rec); saveErr != nil {
		t.Fatalf("save %s %s: %v", collection, id, saveErr)
	}
}

// dismissIssue ticks a queue row the way the Cabin conflicts list does.
func dismissIssue(t *testing.T, app core.App, id string) {
	t.Helper()
	rec, err := app.FindRecordById("lodging_ingest_issues", id)
	if err != nil {
		t.Fatalf("find issue: %v", err)
	}
	rec.Set("is_resolved", true)
	if saveErr := app.Save(rec); saveErr != nil {
		t.Fatalf("dismiss: %v", saveErr)
	}
}

// A dismissal answers the conflict staff saw. Once that conflict goes away, a
// later one between the same values is new, and staff must see it.
func TestCabinConflict_ADismissedConflictThatWentAwayReopensWhenItReturns(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	hh, _, _ := seedFamilyWithGrandparentAtFC3(t, app, &f, "", histCabinB)
	householdValue := addHouseholdValue(t, app, hh, f.householdDef, histCabinA, lflBeforeFC1, 2026)

	runLodgingSync(t, app, 2026, false)
	first := assertOneCabinConflict(t, app, histCabinB)
	dismissIssue(t, app, first.Id)

	// The family moves to the grandparent's cabin: the conflict is gone.
	setRecordValue(t, app, "household_custom_values", householdValue, histCabinB)
	runLodgingSync(t, app, 2026, false)
	assertNoCabinConflict(t, app)

	// The family moves again; the grandparent's value is still Cabin B.
	setRecordValue(t, app, "household_custom_values", householdValue, lflCabinC)
	runLodgingSync(t, app, 2026, false)
	reopened := assertOneCabinConflict(t, app, histCabinB)
	if reopened.Id != first.Id {
		t.Errorf("a second row was written, want the dismissed one reopened")
	}
}

// A dismissal names the weekends it was about. The same string conflicting at
// a weekend the row did not name is a new conflict.
func TestCabinConflict_ADismissedConflictReopensAtANewWeekend(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	_, gp, _ := seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)
	addValueHistoryRow(t, app, cmIDFamilyCampCabin, ccHousehold, 0,
		"", histCabinA, lflBeforeFC1, "2026-05-11 10:00:00.000Z", true)
	addValueHistoryRow(t, app, cmIDReportableFamilyCampCabin, 0, ccGrandparent,
		"", histCabinB, lflBeforeFC1, "2026-05-11 10:00:00.000Z", true)

	runLodgingSync(t, app, 2026, false)
	first := assertOneCabinConflict(t, app, histCabinB)
	dismissIssue(t, app, first.Id)

	// The family and the grandparent add the first weekend too.
	family, err := app.FindRecordsByFilter("persons", "cm_id >= 5401 && cm_id <= 5404", "", 0, 0)
	if err != nil || len(family) != 4 {
		t.Fatalf("find family: %d rows, %v", len(family), err)
	}
	for _, p := range family {
		addAttendee(t, app, p.Id, f.fc1, p.GetInt("cm_id"), statusIDActiveEnrolled, 2026)
	}
	addAttendee(t, app, gp, f.ar1, ccGrandparent, statusIDActiveEnrolled, 2026)

	runLodgingSync(t, app, 2026, false)
	rows := issuesOfKind(t, app, issueCabinConflict)
	if len(rows) != 1 {
		t.Fatalf("cabin_conflict rows = %d, want 1", len(rows))
	}
	if rows[0].GetBool("is_resolved") {
		t.Error("the row stayed dismissed although the conflict now also stands at Family Camp 1")
	}
}

// "Not observed" closes a conflict only when the comparison could run. A value
// whose alias no longer resolves was not compared, so its row stays open.
func TestCabinConflict_AValueThatNoLongerResolvesLeavesTheRowOpen(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, histCabinA, histCabinB)

	runLodgingSync(t, app, 2026, false)
	assertOneCabinConflict(t, app, histCabinB)

	alias, err := app.FindFirstRecordByFilter("lodging_unit_aliases", "alias_string = {:s}",
		dbx.Params{"s": histCabinB})
	if err != nil {
		t.Fatalf("find alias: %v", err)
	}
	if deleteErr := app.Delete(alias); deleteErr != nil {
		t.Fatalf("delete alias: %v", deleteErr)
	}
	runLodgingSync(t, app, 2026, false)

	assertOneCabinConflict(t, app, histCabinB)
}

// History splitting a joined grandparent's value across two weekends answers
// the "which weekend?" question even though the family's card takes both: the
// open ambiguous_session row for them closes.
func TestCabinConflict_HistoryOnTheFamilyCardAnswersTheWeekendQuestion(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	hh := addHousehold(t, app, ccHousehold, 2026)
	addFamilyOfFour(t, app, hh, ccHousehold, 5401, f.fc1, f.fc3)
	gp := addPerson(t, app, ccGrandparent, ccHousehold, 2026, hh)
	addAttendee(t, app, gp, f.ar1, ccGrandparent, statusIDActiveEnrolled, 2026)
	addAttendee(t, app, gp, f.ar3, ccGrandparent, statusIDActiveEnrolled, 2026)
	addValueHistoryRow(t, app, cmIDFamilyCampCabin, ccHousehold, 0,
		"", histCabinA, lflBeforeFC1, "2026-05-11 10:00:00.000Z", true)
	addHouseholdValue(t, app, hh, f.householdDef, histCabinA, lflBeforeFC1, 2026)
	addValueHistoryRow(t, app, cmIDReportableFamilyCampCabin, 0, ccGrandparent,
		"", histCabinA, lflBeforeFC1, "2026-05-11 10:00:00.000Z", true)
	addPersonValue(t, app, gp, f.personDef, histCabinA, lflBeforeFC1, 2026)
	ambiguous := seedIssue(t, app, map[string]any{
		"kind": issueAmbiguousSession, "raw_value": histCabinA,
		"source_field": fieldNameReportableFamilyCampCabin, "year": 2026,
		"is_resolved": false, "person_cm_id": ccGrandparent,
	})

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, cmIDFamilyCamp1}: f.unitA,
		{ccHousehold, 0, lflFC3CMID}:      f.unitA,
	})
	assertNoCabinConflict(t, app)
	row, err := app.FindRecordById("lodging_ingest_issues", ambiguous)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if !row.GetBool("is_resolved") {
		t.Error("the grandparent's ambiguous_session row is still open; history answered it")
	}
}
