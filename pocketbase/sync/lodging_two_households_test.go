package sync

import (
	"fmt"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Bug 57: a child's two household pointers can differ. persons.household_id is the family
// CampMinder lists the child in, which is where staff type the cabin; the persons.household
// relation is the household CampMinder names for the child, which is what the board draws a card
// for. The placement belongs to the card. The value, its captured history, the weekend staff
// confirmed and the work queue belong to the household the cabin was typed on.

const (
	twoHHTyped = 9501 // the family the cabin is typed on
	twoHHCard  = 9502 // the household the board draws
	twoHHChild = 5501
)

type twoHHFixture struct {
	lflFixture
	app         core.App
	typed, card string // households PB ids
	child       string
}

// seedTwoHouseholds enrolls one child whose pointers differ in each of sessions, beside an
// ordinary family at both weekends so the sweeps trust those sessions.
func seedTwoHouseholds(t *testing.T, sessions func(f *lflFixture) []string) *twoHHFixture {
	t.Helper()
	app := newSyncTestApp(t)
	f := &twoHHFixture{lflFixture: seedLikeForLike(t, app), app: app}
	f.typed = addHousehold(t, app, twoHHTyped, 2026)
	f.card = addHousehold(t, app, twoHHCard, 2026)
	f.child = f.addChild(t, twoHHChild, twoHHTyped, f.card, sessions(&f.lflFixture)...)

	neighbor := addHousehold(t, app, 9599, 2026)
	f.addChild(t, 5599, 9599, neighbor, f.fc1, f.fc3)
	return f
}

func (f *twoHHFixture) addChild(t *testing.T, cmID, householdID int, relation string, sessions ...string) string {
	t.Helper()
	person := addPerson(t, f.app, cmID, householdID, 2026, relation)
	for _, s := range sessions {
		addAttendee(t, f.app, person, s, cmID, statusIDActiveEnrolled, 2026)
	}
	return person
}

func (f *twoHHFixture) typeCabin(t *testing.T, household, cabin, at string) string {
	t.Helper()
	return addHouseholdValue(t, f.app, household, f.householdDef, cabin, at, 2026)
}

func atFC1(f *lflFixture) []string  { return []string{f.fc1} }
func atBoth(f *lflFixture) []string { return []string{f.fc1, f.fc3} }

func openIssues(t *testing.T, app core.App) []string {
	t.Helper()
	rows, err := app.FindRecordsByFilter("lodging_ingest_issues", "is_resolved = false", "", 0, 0)
	if err != nil {
		t.Fatalf("find issues: %v", err)
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, r.GetString("kind"))
	}
	return out
}

func TestTwoHouseholds_TheCabinGoesToTheHouseholdTheBoardDraws(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)
	// Beds are counted for the card: its child and its two adults, not the other household's.
	addFamilyCampAdult(t, f.app, f.card, 2026, 1, "Emma Johnson")
	addFamilyCampAdult(t, f.app, f.card, 2026, 2, "Liam Garcia")
	addFamilyCampAdult(t, f.app, f.typed, 2026, 1, "Olivia Chen")

	runLodgingSync(t, f.app, 2026, false)
	second := runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHCard, 0, cmIDFamilyCamp1}: f.unitA,
	})
	if st := second.Stats; st.Created+st.Updated+st.Deleted != 0 {
		t.Errorf("second run created %d, updated %d, deleted %d, want a settled board",
			st.Created, st.Updated, st.Deleted)
	}
	row, err := f.app.FindFirstRecordByData("lodging_assignments", "household_cm_id", twoHHCard)
	if err != nil {
		t.Fatalf("find placement: %v", err)
	}
	if got := row.GetInt("party_size"); got != 3 {
		t.Errorf("party_size = %d, want 3", got)
	}
	if kinds := openIssues(t, f.app); len(kinds) != 0 {
		t.Errorf("open queue rows = %v, want none", kinds)
	}
}

func TestTwoHouseholds_DryRunPlansTheCard(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)

	s := runLodgingSync(t, f.app, 2026, true)

	if len(s.DryRunPlan) != 1 || s.DryRunPlan[0].HouseholdCMID != twoHHCard {
		t.Errorf("plan = %+v, want one placement for household %d", s.DryRunPlan, twoHHCard)
	}
}

// The row earlier syncs wrote under the typed household is replaced by the card's.
func TestTwoHouseholds_TheOldRowIsReplaced(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name                         string
		staffTouched, switchedOff    bool
		wantOld, wantCard, wantMoved int
	}{
		{name: "moved", wantCard: 1, wantMoved: 1},
		{name: "staff touched it", staffTouched: true, wantOld: 1, wantCard: 1},
		// Nothing was read, so nothing took its place.
		{name: "the field is switched off", switchedOff: true, wantOld: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedTwoHouseholds(t, atFC1)
			f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)
			saveRecord(t, f.app, "lodging_assignments", map[string]any{
				"session": f.fc1, "session_cm_id": cmIDFamilyCamp1, "year": 2026,
				"units": []string{f.unitA}, "household_cm_id": twoHHTyped,
				"source": sourceCampMinderSync, "staff_touched": tc.staffTouched,
			})
			if tc.switchedOff {
				saveRecord(t, f.app, "lodging_field_mappings", map[string]any{
					"field_cm_id": cmIDFamilyCampCabin, "field_name": fieldNameFamilyCampCabin,
					"target": targetCabinAssignmentHousehold, "is_enabled": false,
				})
			}

			runLodgingSync(t, f.app, 2026, false)

			got := map[int]int{}
			for party := range lflPlacements(t, f.app) {
				got[party.household]++
			}
			if got[twoHHTyped] != tc.wantOld || got[twoHHCard] != tc.wantCard {
				t.Errorf("rows = %d under the typed household and %d under the card, want %d and %d",
					got[twoHHTyped], got[twoHHCard], tc.wantOld, tc.wantCard)
			}
			moved, err := f.app.FindRecordsByFilter("lodging_assignment_history",
				"source_field = 'household_moved'", "", 0, 0)
			if err != nil {
				t.Fatalf("find history: %v", err)
			}
			if len(moved) != tc.wantMoved {
				t.Errorf("household_moved history rows = %d, want %d", len(moved), tc.wantMoved)
			}
		})
	}
}

// Staff's own scenario placements are keyed by the card. A copy made while the live row sat
// under the typed household is left alone too: the child is at the weekend either way.
func TestTwoHouseholds_TheDraftCleanupKeepsStaffPlacements(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	addDraftAssignmentsCollection(t, f.app)
	draft := func(household int) string {
		return saveRecord(t, f.app, "lodging_assignments_draft", map[string]any{
			"scenario": "plan-a", "session_cm_id": cmIDFamilyCamp1, "year": 2026,
			"units": []string{f.unitA}, "household_cm_id": household,
			"source": "manual", "staff_touched": true,
		})
	}
	onCard, onTyped, cancelled := draft(twoHHCard), draft(twoHHTyped), draft(9777)

	var stats Stats
	if err := reconcileLodgingOrphans(f.app, 2026, &stats, false, ""); err != nil {
		t.Fatalf("reconcileLodgingOrphans: %v", err)
	}

	for label, id := range map[string]string{"the card's": onCard, "the typed household's": onTyped} {
		if _, err := f.app.FindRecordById("lodging_assignments_draft", id); err != nil {
			t.Errorf("%s draft was deleted", label)
		}
	}
	if _, err := f.app.FindRecordById("lodging_assignments_draft", cancelled); err == nil {
		t.Error("a household not at the weekend kept its draft")
	}
}

// The card's own cabin wins over one typed on another household, and the answer must not
// change from one night to the next.
func TestTwoHouseholds_TheCardsOwnCabinWins(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, typedCabin string
		wantIssues       []string
	}{
		{name: "same cabin on both", typedCabin: histCabinB},
		{name: "a different one", typedCabin: histCabinA, wantIssues: []string{issueNoSession}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := seedTwoHouseholds(t, atFC1)
			f.typeCabin(t, f.card, histCabinB, lflBeforeFC1)
			f.typeCabin(t, f.typed, tc.typedCabin, "2026-05-12T16:00:00.0000000+00:00")

			runLodgingSync(t, f.app, 2026, false)
			second := runLodgingSync(t, f.app, 2026, false)

			assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
				{twoHHCard, 0, cmIDFamilyCamp1}: f.unitB,
			})
			if second.Stats.Updated != 0 {
				t.Errorf("second run updated %d rows, want 0", second.Stats.Updated)
			}
			if kinds := openIssues(t, f.app); !slices.Equal(kinds, tc.wantIssues) {
				t.Errorf("open queue rows = %v, want %v", kinds, tc.wantIssues)
			}
		})
	}
}

// Two households lend a cabin to one card that has none of its own: the newer one wins.
func TestTwoHouseholds_TheNewestOfTwoLentCabinsWins(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	third := addHousehold(t, f.app, 9503, 2026)
	f.addChild(t, 5503, 9503, f.card, f.fc1)
	f.typeCabin(t, f.typed, histCabinB, "2026-05-12T16:00:00.0000000+00:00")
	f.typeCabin(t, third, histCabinA, lflBeforeFC1)

	runLodgingSync(t, f.app, 2026, false)
	second := runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHCard, 0, cmIDFamilyCamp1}: f.unitB,
	})
	if second.Stats.Updated != 0 {
		t.Errorf("second run updated %d rows, want 0", second.Stats.Updated)
	}
}

// Siblings of one family drawn as two cards sleep in the family's one cabin.
func TestTwoHouseholds_SiblingsOnTwoCardsAreBothPlaced(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	f.addChild(t, 5502, twoHHTyped, f.typed, f.fc1)
	f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)

	runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHTyped, 0, cmIDFamilyCamp1}: f.unitA,
		{twoHHCard, 0, cmIDFamilyCamp1}:  f.unitA,
	})
}

// The captured history is read under the household the cabin was typed on.
func TestTwoHouseholds_TwoWeekendsReadTheTypedHouseholdsHistory(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atBoth)
	addValueHistoryRow(t, f.app, cmIDFamilyCampCabin, twoHHTyped, 0,
		"", histCabinA, lflBeforeFC1, "2026-05-11 10:00:00.000Z", true)
	addValueHistoryRow(t, f.app, cmIDFamilyCampCabin, twoHHTyped, 0,
		histCabinA, histCabinB, lflBetween, "2026-06-02 10:00:00.000Z", false)
	f.typeCabin(t, f.typed, histCabinB, lflBetween)

	runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHCard, 0, cmIDFamilyCamp1}: f.unitA,
		{twoHHCard, 0, lflFC3CMID}:      f.unitB,
	})
}

// So is the weekend staff confirmed, and a click places what the next sync would.
func TestTwoHouseholds_ReplayAndConfirmationKeepTheTypedHousehold(t *testing.T) {
	t.Parallel()
	want := func(f *twoHHFixture) map[lflParty]string {
		return map[lflParty]string{{twoHHCard, 0, lflFC3CMID}: f.unitA}
	}
	seed := func(t *testing.T) (f *twoHHFixture, issue string) {
		t.Helper()
		f = seedTwoHouseholds(t, atBoth)
		f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)
		return f, seedIssue(t, f.app, map[string]any{
			"kind": issueAmbiguousSession, "raw_value": histCabinA,
			"source_field": fieldNameFamilyCampCabin, "year": 2026, "is_resolved": true,
			"household_cm_id": twoHHTyped, "confirmed_session_cm_id": lflFC3CMID,
		})
	}

	t.Run("the sync", func(t *testing.T) {
		t.Parallel()
		f, _ := seed(t)
		runLodgingSync(t, f.app, 2026, false)
		assertLflPlacements(t, lflPlacements(t, f.app), want(f))
	})
	t.Run("a party click", func(t *testing.T) {
		t.Parallel()
		f, issue := seed(t)
		res, err := ReplayIssue(f.app, issue)
		if err != nil {
			t.Fatalf("ReplayIssue: %v", err)
		}
		if !res.Placed {
			t.Errorf("result = %+v, want Placed", res)
		}
		assertLflPlacements(t, lflPlacements(t, f.app), want(f))
	})
	t.Run("a cabin-name click", func(t *testing.T) {
		t.Parallel()
		f, _ := seed(t)
		alias := seedIssue(t, f.app, map[string]any{
			"kind": issueUnresolvedAlias, "raw_value": histCabinA,
			"source_field": fieldNameFamilyCampCabin, "year": 2026, "is_resolved": true, "occurrences": 1,
		})
		placed, err := ReplayPartylessIssue(f.app, alias)
		if err != nil {
			t.Fatalf("ReplayPartylessIssue: %v", err)
		}
		if placed != 1 {
			t.Errorf("placed = %d, want 1", placed)
		}
		assertLflPlacements(t, lflPlacements(t, f.app), want(f))
	})
}

// A click on the losing cabin does not overwrite the card's own one.
func TestTwoHouseholds_ReplayLetsTheCardsOwnCabinWin(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	f.typeCabin(t, f.card, histCabinB, lflBeforeFC1)
	f.typeCabin(t, f.typed, histCabinA, "2026-05-12T16:00:00.0000000+00:00")
	runLodgingSync(t, f.app, 2026, false)

	issue := seedIssue(t, f.app, map[string]any{
		"kind": issueWriteFailed, "raw_value": histCabinA,
		"source_field": fieldNameFamilyCampCabin, "year": 2026, "is_resolved": true,
		"household_cm_id": twoHHTyped,
	})
	if _, err := ReplayIssue(f.app, issue); err != nil {
		t.Fatalf("ReplayIssue: %v", err)
	}

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHCard, 0, cmIDFamilyCamp1}: f.unitB,
	})
}

// An Adult Reg adult joins the card of the household the board draws them in, so their own
// cabin value is compared with that card's cabin and never becomes a second row beside it.
func TestTwoHouseholds_AnAdultRegAdultJoinsTheCard(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)
	addHousehold(t, f.app, 9504, 2026)
	adult := f.addChild(t, 5504, 9504, f.card, f.ar1)
	addPersonValue(t, f.app, adult, f.personDef, histCabinA, lflBeforeFC1, 2026)

	runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHCard, 0, cmIDFamilyCamp1}: f.unitA,
	})
	assertNoCabinConflict(t, f.app)
}

// OD-52 still holds across the two pointers: the family's cabin is not given to a grandparent
// who is alone at another weekend, however the grandparent is linked to the family.
func TestTwoHouseholds_AFamilysCabinIsNotLentToALoneGrandparent(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	f.typeCabin(t, f.typed, histCabinA, lflBeforeFC1)
	own := addHousehold(t, f.app, 9505, 2026)
	f.addChild(t, 5505, twoHHTyped, own, f.ar3)     // drawn on their own card
	f.addChild(t, 5506, twoHHTyped, f.typed, f.ar3) // drawn on the family's

	runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{
		{twoHHCard, 0, cmIDFamilyCamp1}: f.unitA,
	})
}

// Clearing the cabin on the household it was typed on takes the card's placement away. A
// cabin that is merely missing, or still typed on the household, does not.
func TestTwoHouseholds_AClearedCabinLeavesTheCard(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name         string
		change       func(t *testing.T, f *clearedFixture)
		staffTouched bool
		wantPlaced   bool
	}{
		{name: "cleared", change: func(t *testing.T, f *clearedFixture) { f.clear(t) }},
		{name: "missing with no recorded clear", wantPlaced: true, change: func(t *testing.T, f *clearedFixture) {
			deleteRecord(t, f.app, "household_custom_values", f.value)
		}},
		{name: "a cabin no alias covers", wantPlaced: true, change: func(t *testing.T, f *clearedFixture) {
			setField(t, f.app, "household_custom_values", f.value, "value", "Somewhere Else")
		}},
		{name: "cleared, but staff moved it", staffTouched: true, wantPlaced: true,
			change: func(t *testing.T, f *clearedFixture) { f.clear(t) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			const card = 9003
			f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
			cardPBID := addHousehold(t, f.app, card, clearedYear)
			child, err := f.app.FindFirstRecordByData("persons", "cm_id", 5001)
			if err != nil {
				t.Fatalf("find child: %v", err)
			}
			setField(t, f.app, "persons", child.Id, "household", cardPBID)
			runLodgingSync(t, f.app, clearedYear, false)
			placed := f.placement(t, card)
			if placed == "" {
				t.Fatal("the card was not placed before anything was cleared")
			}
			if tc.staffTouched {
				setField(t, f.app, "lodging_assignments", placed, "staff_touched", true)
			}

			tc.change(t, f)
			runLodgingSync(t, f.app, clearedYear, false)

			if got := f.placement(t, card) != ""; got != tc.wantPlaced {
				t.Errorf("card placed = %v, want %v", got, tc.wantPlaced)
			}
			if f.placement(t, clearedNeighbor) == "" {
				t.Error("the neighbor's placement was removed")
			}
		})
	}
}

// The other direction: an Adult Reg adult who joins a family's card does not bring the cabin
// typed on their own household to it. The family has none, and the value is queued.
func TestTwoHouseholds_AnAdultsHouseholdCabinIsNotLentToAFamilysCard(t *testing.T) {
	t.Parallel()
	f := seedTwoHouseholds(t, atFC1)
	own := addHousehold(t, f.app, 9506, 2026)
	f.addChild(t, 5507, 9506, f.card, f.ar1)
	f.typeCabin(t, own, histCabinB, lflBeforeFC1)

	runLodgingSync(t, f.app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, f.app), map[lflParty]string{})
	if kinds := openIssues(t, f.app); !slices.Equal(kinds, []string{issueNoSession}) {
		t.Errorf("open queue rows = %v, want [%s]", kinds, issueNoSession)
	}
}

// A family drawn on two cards leaves both when its cabin is cleared, not only the card that is
// another household's.
func TestTwoHouseholds_AClearedCabinLeavesBothCards(t *testing.T) {
	t.Parallel()
	for _, staffTouched := range []bool{false, true} {
		t.Run(fmt.Sprintf("staff touched %v", staffTouched), func(t *testing.T) {
			t.Parallel()
			const card = 9003
			f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
			cardPBID := addHousehold(t, f.app, card, clearedYear)
			sibling := addPerson(t, f.app, 5003, clearedHousehold, clearedYear, cardPBID)
			addAttendee(t, f.app, sibling, f.weekend, 5003, statusIDActiveEnrolled, clearedYear)
			runLodgingSync(t, f.app, clearedYear, false)
			if f.placement(t, clearedHousehold) == "" || f.placement(t, card) == "" {
				t.Fatal("both cards should be placed before anything is cleared")
			}
			setField(t, f.app, "lodging_assignments", f.householdPlaced, "staff_touched", staffTouched)

			f.clear(t)
			runLodgingSync(t, f.app, clearedYear, false)

			if got := f.placement(t, clearedHousehold) != ""; got != staffTouched {
				t.Errorf("the family's own card placed = %v, want %v", got, staffTouched)
			}
			if f.placement(t, card) != "" {
				t.Error("the other card is still placed")
			}
		})
	}
}

// Another household's cabin holds a card's placement only where it is that card's cabin too: a
// person who is linked to the card but not at the weekend does not keep a cleared cabin there.
func TestTwoHouseholds_AnAbsentRelativesCabinDoesNotHoldAClearedCard(t *testing.T) {
	t.Parallel()
	const other = 9003
	f := seedClearedFixture(t, clearedFutureStart, clearedFutureEnd)
	otherPBID := addHousehold(t, f.app, other, clearedYear)
	addPerson(t, f.app, 5003, other, clearedYear, f.household) // not enrolled
	addHouseholdValue(t, f.app, otherPBID, f.cabinDef, histCabinA, clearedTyped, clearedYear)
	recordCabin(t, f.app, cmIDFamilyCampCabin, other, 0, "", histCabinA, clearedTyped)

	f.clear(t)
	runLodgingSync(t, f.app, clearedYear, false)

	if f.placement(t, clearedHousehold) != "" {
		t.Error("the cleared cabin is still on the card")
	}
}
