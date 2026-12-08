package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Owner ruling 2026-12-08 (follows OD-52): a grandparent whose CampMinder cabin
// is a room inside the family's cabin, or the reverse -- one unit contains the
// other in the lodging unit tree -- is in the SAME cabin. No cabin_conflict.
// Two sibling rooms are not: the board compares at whichever level the
// assignment was made and never treats siblings as one unit.

const (
	ccBuilding = "Containment Lodge"
	ccRoom1    = "Containment Lodge Room 1"
	ccRoom2    = "Containment Lodge Room 2"
	ccRooms12  = "Containment Lodge Rooms 1+2"
)

type ccTree struct{ building, room1, room2 string }

func seedContainmentTree(t *testing.T, app core.App) ccTree {
	t.Helper()
	var tr ccTree
	tr.building = addContainerUnit(t, app, "cc-lodge", 2026)
	addAlias(t, app, ccBuilding, []string{tr.building}, 0, 0)
	tr.room1 = addUnitWithParent(t, app, "cc-lodge-1", tr.building, 2026)
	addAlias(t, app, ccRoom1, []string{tr.room1}, 0, 0)
	tr.room2 = addUnitWithParent(t, app, "cc-lodge-2", tr.building, 2026)
	addAlias(t, app, ccRoom2, []string{tr.room2}, 0, 0)
	addAlias(t, app, ccRooms12, []string{tr.room1, tr.room2}, 0, 0)
	return tr
}

func TestCabinConflict_ARoomInsideTheFamilysBuildingIsTheSameCabin(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	tr := seedContainmentTree(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, ccBuilding, ccRoom1)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: tr.building,
	})
	assertNoCabinConflict(t, app)
	if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
		t.Errorf("cabin_conflict rows = %d, want 0", n)
	}
}

func TestCabinConflict_TheFamilysRoomInsideTheGrandparentsBuildingIsTheSameCabin(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	tr := seedContainmentTree(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, ccRoom1, ccBuilding)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: tr.room1,
	})
	if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
		t.Errorf("cabin_conflict rows = %d, want 0", n)
	}
}

func TestCabinConflict_ARoomInsideTheFamilysMergedRoomsIsTheSameCabin(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedContainmentTree(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, ccRooms12, ccRoom1)

	runLodgingSync(t, app, 2026, false)

	if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
		t.Errorf("cabin_conflict rows = %d, want 0", n)
	}
}

// Sibling rooms of one building are different cabins: containment is an
// ancestor/descendant relation, not "same parent".
func TestCabinConflict_SiblingRoomsInOneBuildingStillConflict(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	tr := seedContainmentTree(t, app)
	seedFamilyWithGrandparentAtFC3(t, app, &f, ccRoom1, ccRoom2)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: tr.room1,
	})
	assertOneCabinConflict(t, app, ccRoom2)
}

func TestCabinConflict_AnOpenConflictClosesOnceTheUnitsMatchByContainment(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	seedContainmentTree(t, app)
	// The grandparent starts in an unrelated cabin: a real conflict.
	_, _, personValue := seedFamilyWithGrandparentAtFC3(t, app, &f, ccBuilding, histCabinB)

	runLodgingSync(t, app, 2026, false)
	first := assertOneCabinConflict(t, app, histCabinB)

	// CampMinder is corrected to a room inside the family's building.
	setRecordValue(t, app, "person_custom_values", personValue, ccRoom1)
	runLodgingSync(t, app, 2026, false)

	assertNoCabinConflict(t, app)
	closed, err := app.FindRecordById("lodging_ingest_issues", first.Id)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if !closed.GetBool("is_resolved") {
		t.Fatal("the cabin_conflict row is still open after the units matched by containment")
	}
	if closed.GetString("resolution_note") != cabinConflictClearedNote {
		t.Errorf("resolution_note = %q, want %q", closed.GetString("resolution_note"), cabinConflictClearedNote)
	}
}

func TestCabinConflict_ReplayAgreesWithTheSyncOnContainment(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	tr := seedContainmentTree(t, app)
	const unmapped = "Lodge Back Room"
	seedFamilyWithGrandparentAtFC3(t, app, &f, ccBuilding, unmapped)
	runLodgingSync(t, app, 2026, false)
	aliasRows := issuesOfKind(t, app, issueUnresolvedAlias)
	if len(aliasRows) != 1 {
		t.Fatalf("unresolved_alias rows = %d, want 1", len(aliasRows))
	}

	// Staff map the string to a room inside the family's building.
	alias := addAlias(t, app, unmapped, []string{tr.room2}, 0, 0)
	row := aliasRows[0]
	row.Set("is_resolved", true)
	row.Set("resolved_alias", alias)
	if err := app.Save(row); err != nil {
		t.Fatalf("map: %v", err)
	}
	if _, err := ReplayPartylessIssue(app, row.Id); err != nil {
		t.Fatalf("ReplayPartylessIssue: %v", err)
	}

	if n := len(issuesOfKind(t, app, issueCabinConflict)); n != 0 {
		t.Errorf("cabin_conflict rows after replay = %d, want 0", n)
	}
	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{ccHousehold, 0, lflFC3CMID}: tr.building,
	})
}

// An adult who also holds a cabin unrelated to the family's still disagrees.
func TestCabinConflict_APartlyUnrelatedMergeStillConflicts(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	tr := seedContainmentTree(t, app)
	const mixed = "Containment Lodge Room 1 and Cabin B"
	addAlias(t, app, mixed, []string{tr.room1, f.unitB}, 0, 0)
	seedFamilyWithGrandparentAtFC3(t, app, &f, ccRoom1, mixed)

	runLodgingSync(t, app, 2026, false)

	assertOneCabinConflict(t, app, mixed)
}

// Containment is any depth, and a parent loop already in the data ends the walk.
func TestUnitContains_DeepAncestorAndLoopGuard(t *testing.T) {
	t.Parallel()
	tree := map[string]UnitNode{
		"camp": {ID: "camp"},
		"bldg": {ID: "bldg", ParentID: "camp"},
		"room": {ID: "room", ParentID: "bldg"},
		"x":    {ID: "x", ParentID: "y"},
		"y":    {ID: "y", ParentID: "x"},
	}
	if !unitContains(tree, "camp", "room") {
		t.Error("camp should contain room two levels down")
	}
	if unitContains(tree, "room", "bldg") {
		t.Error("a room does not contain its building")
	}
	if unitContains(tree, "bldg", "x") {
		t.Error("looping parents must end the walk without a match")
	}
}
