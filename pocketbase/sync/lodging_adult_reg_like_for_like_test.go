package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// OD-52, owner ruling 2026-12-08: Adult Reg placements compare LIKE FOR LIKE.
//
// A household's "Family Camp Cabin" value describes the family, so its
// candidate weekends are the household's regular Family Camp enrolments. An
// Adult Reg grandparent at another weekend is not a second weekend for that
// value: their cabin is their own person value, and the household value
// reaches an Adult Reg weekend only for an adults-only household. Enrolment --
// "is this party at this weekend", which the stranded cleanup reads -- still
// counts every window, Adult Reg included.
//
// The 2026 season below has two Family Camp weekends that have both started,
// each with an Adult Reg session paired to it.

const (
	// Generic ids, not CampMinder's.
	lflFC3CMID = 1000101 // the later Family Camp weekend
	lflAR1CMID = 1000201 // Adult Reg, paired with Family Camp 1
	lflAR3CMID = 1000203 // Adult Reg, paired with the later weekend
	lflWWCMID  = 1000301 // an adult weekend

	lflCabinC = "Cabin C"

	// Before Family Camp 1 starts on 22 May.
	lflBeforeFC1 = "2026-05-10T16:00:00.0000000+00:00"
	// After Family Camp 1 started, before the later weekend starts on 20 August.
	lflBetween = "2026-06-01T16:00:00.0000000+00:00"
)

type lflFixture struct {
	fc1, fc3, ar1, ar3  string // camp_sessions PB ids
	unitA, unitB, unitC string
	householdDef        string
	personDef           string
}

func seedLikeForLike(t *testing.T, app core.App) lflFixture {
	t.Helper()
	var f lflFixture
	f.fc1 = addSession(t, app, cmIDFamilyCamp1, "Family Camp 1", sessionTypeFamily,
		"2026-05-22 07:00:00.000Z", "2026-05-25 07:00:00.000Z", 2026)
	f.fc3 = addSession(t, app, lflFC3CMID, "Family Camp 3", sessionTypeFamily,
		"2026-08-20 07:00:00.000Z", "2026-08-23 07:00:00.000Z", 2026)
	f.ar1 = addAdultRegSession(t, app, lflAR1CMID, cmIDFamilyCamp1,
		"2026-05-22 07:00:00.000Z", "2026-05-25 07:00:00.000Z", 2026)
	f.ar3 = addAdultRegSession(t, app, lflAR3CMID, lflFC3CMID,
		"2026-08-20 07:00:00.000Z", "2026-08-23 07:00:00.000Z", 2026)
	f.unitA = addUnit(t, app, "lfl-cabin-a", 2026)
	addAlias(t, app, histCabinA, []string{f.unitA}, 0, 0)
	f.unitB = addUnit(t, app, "lfl-cabin-b", 2026)
	addAlias(t, app, histCabinB, []string{f.unitB}, 0, 0)
	f.unitC = addUnit(t, app, "lfl-cabin-c", 2026)
	addAlias(t, app, lflCabinC, []string{f.unitC}, 0, 0)
	f.householdDef = addFieldDef(t, app, cmIDFamilyCampCabin, fieldNameFamilyCampCabin)
	f.personDef = addFieldDef(t, app, cmIDReportableFamilyCampCabin, fieldNameReportableFamilyCampCabin)
	return f
}

// addFamilyOfFour seeds four household members enrolled at every one of
// sessions, with person CampMinder ids firstPerson..firstPerson+3.
func addFamilyOfFour(
	t *testing.T, app core.App, householdPBID string, householdCMID, firstPerson int, sessions ...string,
) {
	t.Helper()
	for i := range 4 {
		person := addPerson(t, app, firstPerson+i, householdCMID, 2026, householdPBID)
		for _, session := range sessions {
			addAttendee(t, app, person, session, firstPerson+i, statusIDActiveEnrolled, 2026)
		}
	}
}

// lflParty keys one lodging_assignments row: the party and the weekend.
type lflParty struct {
	household, person, sessionCMID int
}

// lflPlacements returns every lodging_assignments row's units, by party and
// weekend.
func lflPlacements(t *testing.T, app core.App) map[lflParty][]string {
	t.Helper()
	rows, err := app.FindRecordsByFilter("lodging_assignments", "", "", 0, 0)
	if err != nil {
		t.Fatalf("find assignments: %v", err)
	}
	out := make(map[lflParty][]string, len(rows))
	for _, r := range rows {
		out[lflParty{r.GetInt("household_cm_id"), r.GetInt("person_cm_id"), r.GetInt("session_cm_id")}] =
			r.GetStringSlice("units")
	}
	return out
}

// assertLflPlacements requires exactly want's rows, each holding its one unit.
func assertLflPlacements(t *testing.T, got map[lflParty][]string, want map[lflParty]string) {
	t.Helper()
	for party, unit := range want {
		units, ok := got[party]
		if !ok {
			t.Errorf("%+v: not placed, want %s", party, unit)
			continue
		}
		if len(units) != 1 || units[0] != unit {
			t.Errorf("%+v: units = %v, want [%s]", party, units, unit)
		}
	}
	for party, units := range got {
		if _, ok := want[party]; !ok {
			t.Errorf("%+v: placed with %v, want no row", party, units)
		}
	}
}

// Case 1: a family of four with an Adult Reg grandparent at Family Camp 1, and
// the family of four again at the later weekend. The household value is
// attributed across its two Family Camp weekends exactly as any two-weekend
// family's is. The grandparent's Adult Reg enrolment at Family Camp 1 is the
// same weekend, so it adds no third candidate and does not count twice.
func TestLikeForLike_FamilyWithAdultRegGrandparentThenFamilyAgain(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)

	const hhCMID, grandparent = 9301, 5305
	hh := addHousehold(t, app, hhCMID, 2026)
	addFamilyOfFour(t, app, hh, hhCMID, 5301, f.fc1, f.fc3)
	gp := addPerson(t, app, grandparent, hhCMID, 2026, hh)
	addAttendee(t, app, gp, f.ar1, grandparent, statusIDActiveEnrolled, 2026)

	addValueHistoryRow(t, app, cmIDFamilyCampCabin, hhCMID, 0,
		"", histCabinA, lflBeforeFC1, "2026-05-11 10:00:00.000Z", true)
	addValueHistoryRow(t, app, cmIDFamilyCampCabin, hhCMID, 0,
		histCabinA, histCabinB, lflBetween, "2026-06-02 10:00:00.000Z", false)
	addHouseholdValue(t, app, hh, f.householdDef, histCabinB, lflBetween, 2026)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{hhCMID, 0, cmIDFamilyCamp1}: f.unitA,
		{hhCMID, 0, lflFC3CMID}:      f.unitB,
	})
}

// seedSoloGrandparentThenAllFive is case 2: the grandparent alone on Adult Reg
// at Family Camp 1; the family of four and the grandparent at the later
// weekend. The household value, written before either weekend, describes the
// family -- the later weekend only.
func seedSoloGrandparentThenAllFive(t *testing.T, app core.App, f *lflFixture) (hhCMID, grandparent int) {
	t.Helper()
	hhCMID, grandparent = 9302, 5315
	hh := addHousehold(t, app, hhCMID, 2026)
	addFamilyOfFour(t, app, hh, hhCMID, 5311, f.fc3)
	gp := addPerson(t, app, grandparent, hhCMID, 2026, hh)
	addAttendee(t, app, gp, f.ar1, grandparent, statusIDActiveEnrolled, 2026)
	addAttendee(t, app, gp, f.fc3, grandparent, statusIDActiveEnrolled, 2026)

	addHouseholdValue(t, app, hh, f.householdDef, histCabinB, lflBeforeFC1, 2026)
	addPersonValue(t, app, gp, f.personDef, histCabinA, lflBeforeFC1, 2026)
	return hhCMID, grandparent
}

// Case 2: the household value has ONE candidate, the later weekend, and is
// placed there with certainty. Nothing household-keyed lands on Family Camp 1,
// so the grandparent's own card there reads only their person value.
func TestLikeForLike_SoloAdultRegGrandparentThenAllFive(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	hhCMID, grandparent := seedSoloGrandparentThenAllFive(t, app, &f)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{hhCMID, 0, lflFC3CMID}:           f.unitB,
		{0, grandparent, cmIDFamilyCamp1}: f.unitA,
	})
	if n := len(issuesOfKind(t, app, issueAmbiguousSession)); n != 0 {
		t.Errorf("ambiguous_session rows = %d, want 0 -- the household value has one weekend", n)
	}
}

// seedFamilyThenGrandparentAlone is case 3: the family of four at Family Camp
// 1, and the grandparent alone on Adult Reg at the later weekend.
func seedFamilyThenGrandparentAlone(t *testing.T, app core.App, f *lflFixture) (hhCMID, grandparent int) {
	t.Helper()
	hhCMID, grandparent = 9303, 5325
	hh := addHousehold(t, app, hhCMID, 2026)
	addFamilyOfFour(t, app, hh, hhCMID, 5321, f.fc1)
	gp := addPerson(t, app, grandparent, hhCMID, 2026, hh)
	addAttendee(t, app, gp, f.ar3, grandparent, statusIDActiveEnrolled, 2026)

	addHouseholdValue(t, app, hh, f.householdDef, histCabinA, lflBeforeFC1, 2026)
	addPersonValue(t, app, gp, f.personDef, histCabinB, lflBetween, 2026)
	return hhCMID, grandparent
}

// Case 3, the D1 defect: the family's Family Camp 1 cabin, unchanged by the
// time the later weekend started, used to be written as the household's
// placement there too, where the grandparent's card read it through the
// household fallback. The household value is never placed at the later
// weekend; the grandparent's own value is.
func TestLikeForLike_FamilyThenAdultRegGrandparentAlone(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	hhCMID, grandparent := seedFamilyThenGrandparentAlone(t, app, &f)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{hhCMID, 0, cmIDFamilyCamp1}: f.unitA,
		{0, grandparent, lflFC3CMID}: f.unitB,
	})
}

// A person at an adult weekend AND on Adult Reg. Their person value is theirs at
// both, so the history rule splits it by time: the value in effect at the adult
// weekend stays there, and the value written for the Family Camp weekend lands
// only there. Their adults-only household's value reaches the Adult Reg weekend
// alone -- the household grain never sees an adult weekend.
func TestLikeForLike_AdultWeekendAndAdultRegDoNotCrossAttribute(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	ww := addSession(t, app, lflWWCMID, "Adult Weekend 1", sessionTypeAdult,
		"2026-04-17 07:00:00.000Z", "2026-04-19 07:00:00.000Z", 2026)

	const hhCMID, guest, spouse = 9304, 5335, 5336
	hh := addHousehold(t, app, hhCMID, 2026)
	g := addPerson(t, app, guest, hhCMID, 2026, hh)
	addAttendee(t, app, g, ww, guest, statusIDActiveEnrolled, 2026)
	addAttendee(t, app, g, f.ar3, guest, statusIDActiveEnrolled, 2026)
	s := addPerson(t, app, spouse, hhCMID, 2026, hh)
	addAttendee(t, app, s, f.ar3, spouse, statusIDActiveEnrolled, 2026)

	addValueHistoryRow(t, app, cmIDReportableFamilyCampCabin, 0, guest,
		"", histCabinA, "2026-04-01T16:00:00.0000000+00:00", "2026-04-02 10:00:00.000Z", true)
	addValueHistoryRow(t, app, cmIDReportableFamilyCampCabin, 0, guest,
		histCabinA, histCabinB, lflBetween, "2026-06-02 10:00:00.000Z", false)
	addPersonValue(t, app, g, f.personDef, histCabinB, lflBetween, 2026)
	addHouseholdValue(t, app, hh, f.householdDef, lflCabinC, lflBetween, 2026)

	runLodgingSync(t, app, 2026, false)

	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{0, guest, lflWWCMID}:   f.unitA,
		{0, guest, lflFC3CMID}:  f.unitB,
		{hhCMID, 0, lflFC3CMID}: f.unitC,
	})
}

// The attribution and enrolment readings of one household, side by side:
// enrolment keeps the grandparent's Adult Reg weekend (the stranded cleanup
// must not sweep a placement there), attribution does not.
func TestBuildSessionIndexesSplitAttributionFromEnrolment(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)
	hhCMID, _ := seedFamilyThenGrandparentAlone(t, app, &f)

	// An adults-only household on Adult Reg: no Family Camp enrolment, so its
	// household value takes the Adult Reg weekend.
	adultsOnly := addHousehold(t, app, 9305, 2026)
	grace := addPerson(t, app, 5341, 9305, 2026, adultsOnly)
	addAttendee(t, app, grace, f.ar1, 5341, statusIDActiveEnrolled, 2026)

	idx, err := buildSessionIndexes(app, 2026, sessionTypesForGrain(true), true, allParties)
	if err != nil {
		t.Fatalf("buildSessionIndexes: %v", err)
	}
	cmIDs := func(ws []SessionWindow) []int {
		out := make([]int, 0, len(ws))
		for _, w := range ws {
			out = append(out, w.CMID)
		}
		return out
	}
	assertCMIDs := func(label string, got []SessionWindow, want ...int) {
		t.Helper()
		g := cmIDs(got)
		if len(g) != len(want) {
			t.Errorf("%s = %v, want %v", label, g, want)
			return
		}
		for i := range want {
			if g[i] != want[i] {
				t.Errorf("%s = %v, want %v", label, g, want)
				return
			}
		}
	}
	assertCMIDs("family attribution", idx.Attribution[hhCMID], cmIDFamilyCamp1)
	assertCMIDs("family enrolment", idx.Enrolment[hhCMID], cmIDFamilyCamp1, lflFC3CMID)
	assertCMIDs("adults-only attribution", idx.Attribution[9305], cmIDFamilyCamp1)
	assertCMIDs("adults-only enrolment", idx.Enrolment[9305], cmIDFamilyCamp1)

	enrolment, err := BuildHouseholdSessionIndex(app, 2026, []string{sessionTypeFamily})
	if err != nil {
		t.Fatalf("BuildHouseholdSessionIndex: %v", err)
	}
	assertCMIDs("BuildHouseholdSessionIndex", enrolment[hhCMID], cmIDFamilyCamp1, lflFC3CMID)
}

// Replay must place exactly what the sync places for the like-for-like cases:
// a click and the next sync agree. Both replay entry points are covered -- a
// party-scoped row and a string row that fans out.
func TestLikeForLike_ReplayAgreesWithTheSync(t *testing.T) {
	t.Parallel()

	t.Run("party-scoped, case 2", func(t *testing.T) {
		t.Parallel()
		app := newSyncTestApp(t)
		f := seedLikeForLike(t, app)
		hhCMID, _ := seedSoloGrandparentThenAllFive(t, app, &f)
		id := seedIssue(t, app, map[string]any{
			"kind": issueWriteFailed, "raw_value": histCabinB,
			"source_field": fieldNameFamilyCampCabin, "year": 2026,
			"is_resolved": true, "household_cm_id": hhCMID,
		})
		res, err := ReplayIssue(app, id)
		if err != nil {
			t.Fatalf("ReplayIssue: %v", err)
		}
		if !res.Placed {
			t.Errorf("result = %+v, want Placed", res)
		}
		assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
			{hhCMID, 0, lflFC3CMID}: f.unitB,
		})
	})

	t.Run("party-scoped, case 3", func(t *testing.T) {
		t.Parallel()
		app := newSyncTestApp(t)
		f := seedLikeForLike(t, app)
		hhCMID, _ := seedFamilyThenGrandparentAlone(t, app, &f)
		id := seedIssue(t, app, map[string]any{
			"kind": issueWriteFailed, "raw_value": histCabinA,
			"source_field": fieldNameFamilyCampCabin, "year": 2026,
			"is_resolved": true, "household_cm_id": hhCMID,
		})
		if _, err := ReplayIssue(app, id); err != nil {
			t.Fatalf("ReplayIssue: %v", err)
		}
		assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
			{hhCMID, 0, cmIDFamilyCamp1}: f.unitA,
		})
	})

	t.Run("fan-out, case 3", func(t *testing.T) {
		t.Parallel()
		app := newSyncTestApp(t)
		f := seedLikeForLike(t, app)
		hhCMID, _ := seedFamilyThenGrandparentAlone(t, app, &f)
		id := seedIssue(t, app, map[string]any{
			"kind": issueUnresolvedAlias, "raw_value": histCabinA,
			"source_field": fieldNameFamilyCampCabin, "year": 2026,
			"is_resolved": true, "occurrences": 1,
		})
		placed, err := ReplayPartylessIssue(app, id)
		if err != nil {
			t.Fatalf("ReplayPartylessIssue: %v", err)
		}
		if placed != 1 {
			t.Errorf("placed = %d, want 1", placed)
		}
		assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
			{hhCMID, 0, cmIDFamilyCamp1}: f.unitA,
		})
	})
}

// A household value placed at an Adult Reg weekend while the household was
// adults-only stops reaching that weekend once its family enrolls at another.
// The mirror sweep removes the row: otherwise it would sit there for good, and
// the grandparent's own card would read the family's cabin through the
// household fallback, which is case 3 reached in the other registration order.
func TestLikeForLike_MirrorSweepsAHouseholdRowTheValueNoLongerReaches(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)

	const hhCMID, grandparent = 9306, 5355
	hh := addHousehold(t, app, hhCMID, 2026)
	gp := addPerson(t, app, grandparent, hhCMID, 2026, hh)
	addAttendee(t, app, gp, f.ar3, grandparent, statusIDActiveEnrolled, 2026)
	addHouseholdValue(t, app, hh, f.householdDef, histCabinA, lflBeforeFC1, 2026)
	// Another family at the later weekend, so the sweep trusts that session.
	other := addHousehold(t, app, 9307, 2026)
	addFamilyOfFour(t, app, other, 9307, 5361, f.fc3)

	runLodgingSync(t, app, 2026, false)
	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{hhCMID, 0, lflFC3CMID}: f.unitA,
	})

	addFamilyOfFour(t, app, hh, hhCMID, 5351, f.fc1)
	runLodgingSync(t, app, 2026, false)
	assertLflPlacements(t, lflPlacements(t, app), map[lflParty]string{
		{hhCMID, 0, cmIDFamilyCamp1}: f.unitA,
	})
}

// The #2028 guard: a weekend with no enrolled party of the grain may be a
// failed attendee sync, so nothing there is swept. Adult Reg enrolments alone
// must not satisfy it for the household grain. If they did, a feed that lost
// a weekend's family rows but kept its Adult Reg rows would delete every
// family's placement there.
func TestLikeForLike_AdultRegAloneDoesNotMakeAWeekendTrusted(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)

	adultsOnly := addHousehold(t, app, 9308, 2026)
	grace := addPerson(t, app, 5371, 9308, 2026, adultsOnly)
	addAttendee(t, app, grace, f.ar1, 5371, statusIDActiveEnrolled, 2026)

	// A family whose Family Camp 1 attendee rows the feed dropped.
	family := addHousehold(t, app, 9309, 2026)
	addPerson(t, app, 5372, 9309, 2026, family)
	row := staleHouseholdAssignment(t, app, f.fc1, cmIDFamilyCamp1, 9309, 2026, f.unitA, false)

	runLodgingSync(t, app, 2026, false)

	if _, err := app.FindRecordById("lodging_assignments", row); err != nil {
		t.Errorf("the family's Family Camp 1 row was swept on Adult Reg enrolment alone: %v", err)
	}
}

// party_size counts an Adult Reg adult at their paired weekend: their attendee
// row names the Adult Reg session, not the Family Camp one.
func TestLikeForLike_PartySizeCountsAdultRegAdults(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	f := seedLikeForLike(t, app)

	// Adults-only: two Adult Reg adults.
	adultsOnly := addHousehold(t, app, 9310, 2026)
	for _, cmID := range []int{5381, 5382} {
		p := addPerson(t, app, cmID, 9310, 2026, adultsOnly)
		addAttendee(t, app, p, f.ar1, cmID, statusIDActiveEnrolled, 2026)
	}
	addHouseholdValue(t, app, adultsOnly, f.householdDef, histCabinA, lflBeforeFC1, 2026)

	// A family of four with its Adult Reg grandparent at the same weekend.
	family := addHousehold(t, app, 9311, 2026)
	addFamilyOfFour(t, app, family, 9311, 5391, f.fc1)
	gp := addPerson(t, app, 5395, 9311, 2026, family)
	addAttendee(t, app, gp, f.ar1, 5395, statusIDActiveEnrolled, 2026)
	addHouseholdValue(t, app, family, f.householdDef, histCabinB, lflBeforeFC1, 2026)

	runLodgingSync(t, app, 2026, false)

	rows, err := app.FindRecordsByFilter("lodging_assignments", "", "", 0, 0)
	if err != nil {
		t.Fatalf("find assignments: %v", err)
	}
	want := map[int]int{9310: 2, 9311: 5}
	if len(rows) != len(want) {
		t.Fatalf("assignments = %d, want %d", len(rows), len(want))
	}
	for _, r := range rows {
		hh := r.GetInt("household_cm_id")
		if got := r.GetInt("party_size"); got != want[hh] {
			t.Errorf("household %d party_size = %d, want %d", hh, got, want[hh])
		}
	}
}
