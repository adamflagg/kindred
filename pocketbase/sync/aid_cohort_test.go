package sync

import (
	"fmt"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// addAidCohortCollections gives a fixture the minimal columns loadAidCohort reads,
// creating each collection only if the fixture does not already have it.
func addAidCohortCollections(t *testing.T, app core.App) {
	t.Helper()
	ensure := func(name string, numbers []string, bools []string, dates ...string) {
		if _, err := app.FindCollectionByNameOrId(name); err == nil {
			return
		}
		c := core.NewBaseCollection(name)
		for _, n := range numbers {
			c.Fields.Add(&core.NumberField{Name: n})
		}
		for _, n := range bools {
			c.Fields.Add(&core.BoolField{Name: n})
		}
		for _, n := range dates {
			c.Fields.Add(&core.DateField{Name: n})
		}
		if err := app.Save(c); err != nil {
			t.Fatalf("save %s: %v", name, err)
		}
	}
	ensure("financial_aid_applications", []string{"person_id", "year"}, []string{"is_applicant"})
	// loadAidCohort's answer probe reads these two.
	ensureAidAnswerCollections(t, app)
	ensure("financial_transactions",
		[]string{"year", "person_cm_id", "household_cm_id", "financial_category_cm_id"}, nil)
	ensure("households", []string{"cm_id", "year"}, nil, retiredAtField) // migration 1500000261
	ensure("persons", []string{"cm_id", "household_id", "year"}, nil, retiredAtField)
}

func aidPosting(t *testing.T, app core.App, year, personCMID, householdCMID, category int) {
	t.Helper()
	saveRecord(t, app, "financial_transactions", map[string]any{
		"year": year, "person_cm_id": personCMID, "household_cm_id": householdCMID,
		"financial_category_cm_id": category,
	})
}

func aidApplication(t *testing.T, app core.App, year, personCMID int, applicant bool) {
	t.Helper()
	saveRecord(t, app, "financial_aid_applications", map[string]any{
		"year": year, "person_id": personCMID, "is_applicant": applicant,
	})
}

func TestAidCohort_ApplicantsAndPostingsInSeasonsNAndNPlus1(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t) // includes addAidCohortCollections (below)
	const year = 2026
	for i := 1; i <= 7; i++ {
		hh := cadenceAddHousehold(t, app, 9310000+i, year)
		cadenceAddPerson(t, app, 9300000+i, 9310000+i, year, hh)
	}
	cadenceAddPerson(t, app, 9300008, 0, year, "") // household_id 0: on no household
	// A season-N households row with cm_id 0. Without it no zero id can reach the household
	// set, and the no-zero assertion below could never fail: with it, dropping either `> 0`
	// guard (on a posting's household_cm_id, or on a cohort person's household_id) leaks 0.
	cadenceAddHousehold(t, app, 0, year)

	aidApplication(t, app, year, 9300001, true)  // applicant: in
	aidApplication(t, app, year, 9300008, true)  // applicant on no household: in, household not
	aidApplication(t, app, year, 9300002, false) // donation-only: out
	// N+1 posting names 9300003 only (household_cm_id 0) -- case (b) alone must carry him
	// in, and his season-N household (9310003) must still surface as the household of a
	// cohort person (fixture no longer relies on this posting also naming the household).
	aidPosting(t, app, year+1, 9300003, 0, aidCategoryFinancialAssistance)
	aidPosting(t, app, year, 0, 9310004, aidCategoryFamilyIncentive)             // household-only: in
	aidPosting(t, app, year-1, 9300005, 9310005, aidCategoryFinancialAssistance) // N-1: out
	aidPosting(t, app, year, 9300006, 9310006, 22650)                            // tuition: out
	aidApplication(t, app, year-1, 9300007, true)                                // wrong-year applicant: out
	aidPosting(t, app, year, 0, 0, aidCategoryFinancialAssistance)               // all-zero ids: out

	cohort, err := loadAidCohort(app, year)
	if err != nil {
		t.Fatalf("loadAidCohort: %v", err)
	}
	if want := []int{9300001, 9300003, 9300004, 9300008}; !slices.Equal(cohort.personCMIDs, want) {
		t.Errorf("persons = %v, want %v", cohort.personCMIDs, want)
	}
	if want := []int{9310001, 9310003, 9310004}; !slices.Equal(cohort.householdCMIDs, want) {
		t.Errorf("households = %v, want %v", cohort.householdCMIDs, want)
	}
	if slices.Contains(cohort.personCMIDs, 0) || slices.Contains(cohort.householdCMIDs, 0) {
		t.Errorf("cohort = %+v, want no zero id (person_cm_id/household_cm_id 0 means absent)", cohort)
	}
}

// Review Focus 5: a family new in N+1 has no season-N persons or households row yet. The
// person and household exist ONLY as N+1 rows, so this also pins that loadAidCohort reads
// persons/households filtered to season N rather than fetching them unfiltered.
func TestAidCohort_DropsIDsWithNoSeasonNRecord(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	hh := cadenceAddHousehold(t, app, 9310099, 2027)
	cadenceAddPerson(t, app, 9300099, 9310099, 2027, hh)
	aidPosting(t, app, 2027, 9300099, 9310099, aidCategoryFinancialAssistance)

	cohort, err := loadAidCohort(app, 2026)
	if err != nil {
		t.Fatalf("loadAidCohort: %v", err)
	}
	if len(cohort.personCMIDs) != 0 || len(cohort.householdCMIDs) != 0 {
		t.Errorf("cohort = %+v, want empty (no season-N record to store values against)", cohort)
	}
}

func TestUnionCMIDs(t *testing.T) {
	t.Parallel()
	if got := unionCMIDs([]int{3, 1}, []int{1, 2}); !slices.Equal(got, []int{3, 1, 2}) {
		t.Errorf("unionCMIDs = %v, want [3 1 2] (first-seen order, deduplicated)", got)
	}
}

func TestPersonCustomFieldValuesSync_DailyPassAddsAidCohort(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	const year = 2026
	fc := cadenceAddSession(t, app, 1001, sessionTypeFamily, year)
	hhFC := cadenceAddHousehold(t, app, 701, year)
	pFC := cadenceAddPerson(t, app, 801, 701, year, hhFC)
	cadenceAddAttendee(t, app, pFC, fc, "enrolled", 801, statusIDActiveEnrolled, year)

	hhAid := cadenceAddHousehold(t, app, 9310001, year)
	cadenceAddPerson(t, app, 9300001, 9310001, year, hhAid)
	aidApplication(t, app, year, 9300001, true)

	s := NewPersonCustomFieldValuesSync(app, nil)
	s.Scope = ScopeFamilyCamp
	ids, err := s.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{801, 9300001}) {
		t.Errorf("daily cohort = %v, want [801 9300001] (family camp + aid)", ids)
	}

	// Refresh Housing's one-weekend run must NOT pick up the aid cohort.
	s.Session = "1001"
	ids, err = s.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync(session): %v", err)
	}
	if !intsEqual(ids, []int{801}) {
		t.Errorf("one-weekend cohort = %v, want [801] only", ids)
	}
}

func TestHouseholdCustomFieldValuesSync_DailyPassAddsAidCohort(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	const year = 2026
	fc := cadenceAddSession(t, app, 1001, sessionTypeFamily, year)
	hhFC := cadenceAddHousehold(t, app, 701, year)
	pFC := cadenceAddPerson(t, app, 801, 701, year, hhFC)
	cadenceAddAttendee(t, app, pFC, fc, "enrolled", 801, statusIDActiveEnrolled, year)
	cadenceAddHousehold(t, app, 9310004, year)
	aidPosting(t, app, year, 0, 9310004, aidCategoryFamilyIncentive)

	s := NewHouseholdCustomFieldValuesSync(app, nil)
	s.Scope = ScopeFamilyCamp
	ids, err := s.getHouseholdIDsToSync(year)
	if err != nil {
		t.Fatalf("getHouseholdIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{701, 9310004}) {
		t.Errorf("daily household cohort = %v, want [701 9310004]", ids)
	}
}

// If the aid half cannot be read, the family-camp half (which the weekend board reads)
// still runs.
func TestDailyPassKeepsFamilyCampCohortWhenAidCohortFails(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	const year = 2026
	fc := cadenceAddSession(t, app, 1001, sessionTypeFamily, year)
	hhFC := cadenceAddHousehold(t, app, 701, year)
	pFC := cadenceAddPerson(t, app, 801, 701, year, hhFC)
	cadenceAddAttendee(t, app, pFC, fc, "enrolled", 801, statusIDActiveEnrolled, year)
	col, err := app.FindCollectionByNameOrId("financial_aid_applications")
	if err != nil {
		t.Fatalf("find: %v", err)
	}
	if delErr := app.Delete(col); delErr != nil {
		t.Fatalf("drop financial_aid_applications: %v", delErr)
	}

	s := NewPersonCustomFieldValuesSync(app, nil)
	s.Scope = ScopeFamilyCamp
	ids, err := s.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync must not fail on the aid half: %v", err)
	}
	if !intsEqual(ids, []int{801}) {
		t.Errorf("cohort = %v, want [801]", ids)
	}
}

// The widened pass's orphan sweep judges only the persons it fetched. A person outside
// the cohort keeps their stored values; an in-cohort person's stale value is swept.
func TestWidenedDailyPassSweepStaysInsideItsCohort(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	grain := declaredFullGrain(t, "person_custom_values", "person_custom_values")
	setupCustomValuesReplayCollection(t, app, "person_custom_values", "person", &grain)
	const year = 2026

	hhAid := cadenceAddHousehold(t, app, 9310001, year)
	aidPB := cadenceAddPerson(t, app, 9300001, 9310001, year, hhAid)
	aidApplication(t, app, year, 9300001, true)
	hhOut := cadenceAddHousehold(t, app, 9310002, year)
	outsiderPB := cadenceAddPerson(t, app, 9300002, 9310002, year, hhOut)

	saveRecord(t, app, "person_custom_values", map[string]any{
		"person": aidPB, "field_definition": "pb_field_900", "value": "stale", "year": year})
	saveRecord(t, app, "person_custom_values", map[string]any{
		"person": outsiderPB, "field_definition": "pb_field_901", "value": "keep", "year": year})

	s := &PersonCustomFieldValuesSync{
		BaseSyncService: BaseSyncService{App: app, ProcessedKeys: map[string]bool{}},
		Scope:           ScopeFamilyCamp,
	}
	ids, err := s.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync: %v", err)
	}
	if !slices.Contains(ids, 9300001) || slices.Contains(ids, 9300002) {
		t.Fatalf("cohort = %v, want 9300001 in and 9300002 out", ids)
	}

	// Simulate Sync's fetch loop for the cohort: one fresh answer each, owners marked swept.
	filter := fmt.Sprintf("year = %d", year)
	existing, err := s.PreloadCompositeRecords("person_custom_values", filter, customValuesPreloadKey("person"))
	if err != nil {
		t.Fatalf("preload: %v", err)
	}
	pbByCM := map[int]string{9300001: aidPB, 9300002: outsiderPB}
	sweptOwners := map[string]bool{}
	for _, cm := range ids {
		pb, ok := pbByCM[cm]
		if !ok {
			continue
		}
		if err := s.processPersonCustomFieldValue(map[string]any{"id": float64(100), "value": "Yes"},
			cm, pb, year, map[int]string{100: "pb_field_100"}, existing); err != nil {
			t.Fatalf("process: %v", err)
		}
		sweptOwners[pb] = true
	}
	s.SyncSuccessful = true
	if err := s.deleteOrphans(year, sweptOwners); err != nil {
		t.Fatalf("deleteOrphans: %v", err)
	}

	if _, err := app.FindFirstRecordByFilter("person_custom_values",
		"person = {:p} && field_definition = 'pb_field_901'", map[string]any{"p": outsiderPB}); err != nil {
		t.Error("the sweep deleted a value belonging to a person outside the pass's cohort")
	}
	if _, err := app.FindFirstRecordByFilter("person_custom_values",
		"person = {:p} && field_definition = 'pb_field_900'", map[string]any{"p": aidPB}); err == nil {
		t.Error("positive control: the in-cohort person's stale value was not swept")
	}
}

// OD-08: CampMinder no longer returns a retired person or household, so asking it for their
// custom values every run only logs an error or, worse, sweeps away the values Kindred kept.
// Neither custom-values job, nor the aid cohort that widens them, may drive a retired record.
func TestCustomValuesDriversSkipRetiredRecords(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	const year = 2026
	const retired = "2026-11-30 00:00:00.000Z"
	fc := cadenceAddSession(t, app, 1001, sessionTypeFamily, year)

	hhLive := cadenceAddHousehold(t, app, 701, year)
	pLive := cadenceAddPerson(t, app, 801, 701, year, hhLive)
	cadenceAddAttendee(t, app, pLive, fc, "enrolled", 801, statusIDActiveEnrolled, year)

	// A retired family still sitting on the weekend's attendee list.
	hhGone := cadenceAddHousehold(t, app, 702, year)
	pGone := cadenceAddPerson(t, app, 802, 702, year, hhGone)
	cadenceAddAttendee(t, app, pGone, fc, "enrolled", 802, statusIDActiveEnrolled, year)

	// A retired aid applicant, in a retired household named on an aid posting.
	hhAidGone := cadenceAddHousehold(t, app, 9310009, year)
	cadenceAddPerson(t, app, 9300009, 9310009, year, hhAidGone)
	aidApplication(t, app, year, 9300009, true)
	aidPosting(t, app, year, 0, 9310009, aidCategoryFamilyIncentive)

	for _, row := range []struct {
		collection string
		cmID       int
	}{{"persons", 802}, {"households", 702}, {"persons", 9300009}, {"households", 9310009}} {
		rec := findByCMID(t, app, row.collection, row.cmID, year)
		rec.Set(retiredAtField, retired)
		if saveErr := app.Save(rec); saveErr != nil {
			t.Fatalf("retire %s %d: %v", row.collection, row.cmID, saveErr)
		}
	}

	cohort, err := loadAidCohort(app, year)
	if err != nil {
		t.Fatalf("loadAidCohort: %v", err)
	}
	if len(cohort.personCMIDs) != 0 || len(cohort.householdCMIDs) != 0 {
		t.Errorf("aid cohort = %+v, want empty (its only family is retired)", cohort)
	}

	for _, scope := range []Scope{ScopeFamilyCamp, ScopeAll} {
		ps := NewPersonCustomFieldValuesSync(app, nil)
		ps.Scope = scope
		ids, idsErr := ps.getPersonIDsToSync(year)
		if idsErr != nil {
			t.Fatalf("getPersonIDsToSync(%s): %v", scope, idsErr)
		}
		if !intsEqual(ids, []int{801}) {
			t.Errorf("person custom values (%s) drive %v, want [801] only", scope, ids)
		}

		hs := NewHouseholdCustomFieldValuesSync(app, nil)
		hs.Scope = scope
		hids, hidsErr := hs.getHouseholdIDsToSync(year)
		if hidsErr != nil {
			t.Fatalf("getHouseholdIDsToSync(%s): %v", scope, hidsErr)
		}
		if !intsEqual(hids, []int{701}) {
			t.Errorf("household custom values (%s) drive %v, want [701] only", scope, hids)
		}
	}

	// Refresh Housing's one-weekend run reads the weekend's attendees; it skips them too.
	ps := NewPersonCustomFieldValuesSync(app, nil)
	ps.Scope = ScopeFamilyCamp
	ps.Session = "1001"
	ids, err := ps.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync(session): %v", err)
	}
	if !intsEqual(ids, []int{801}) {
		t.Errorf("one-weekend person cohort = %v, want [801] only", ids)
	}
}

// ensureAidAnswerCollections adds the minimal custom_field_defs the aid cohort's answer probe reads
// first, unless the fixture already has it. With no aid field defined the probe stops there, so
// fixtures that hold no aid answers need no person_custom_values (the ones that do add their own).
func ensureAidAnswerCollections(t *testing.T, app core.App) {
	t.Helper()
	if _, err := app.FindCollectionByNameOrId("custom_field_defs"); err != nil {
		c := core.NewBaseCollection("custom_field_defs")
		c.Fields.Add(&core.TextField{Name: "name"})
		c.Fields.Add(&core.NumberField{Name: "cm_id"})
		c.Fields.Add(&core.BoolField{Name: "is_seasonal"})
		if err := app.Save(c); err != nil {
			t.Fatalf("save custom_field_defs: %v", err)
		}
	}
}

func aidFieldDef(t *testing.T, app core.App, name string, seasonal bool) string {
	t.Helper()
	return saveRecord(t, app, "custom_field_defs", map[string]any{"name": name, "is_seasonal": seasonal})
}

func aidAnswer(t *testing.T, app core.App, year int, personPBID, defID, value string) {
	t.Helper()
	saveRecord(t, app, "person_custom_values", map[string]any{
		"year": year, "person": personPBID, "field_definition": defID, "value": value,
	})
}

// addPersonCustomValuesCollection gives a fixture the minimal person_custom_values columns.
func addPersonCustomValuesCollection(t *testing.T, app core.App) {
	t.Helper()
	pcv := core.NewBaseCollection("person_custom_values")
	pcv.Fields.Add(&core.TextField{Name: "person"})
	pcv.Fields.Add(&core.TextField{Name: "field_definition"})
	pcv.Fields.Add(&core.TextField{Name: "value"})
	pcv.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(pcv); err != nil {
		t.Fatalf("save person_custom_values: %v", err)
	}
}

// IN-6 (option A): the aid cohort no longer admits anyone for a stored answer. Registration stores
// a no-interest answer for nearly everyone, so that admission swelled the household pass and
// aid-adults to near full-pass size. A person with only stored non-aid-interest answers is out.
func TestAidCohort_DoesNotAdmitOnStoredAnswers(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	addPersonCustomValuesCollection(t, app)
	const year = 2027
	hh := cadenceAddHousehold(t, app, 9410000, year)
	pb := cadenceAddPerson(t, app, 9400000, 9410000, year, hh)
	caDonation := aidFieldDef(t, app, "CA-Donation amount", true)
	faSeasonal := aidFieldDef(t, app, "FA-Total Gross Pre-Tax Income", true)
	aidAnswer(t, app, year, pb, caDonation, "Not at this time")
	aidAnswer(t, app, year, pb, faSeasonal, "0")

	cohort, err := loadAidCohort(app, year)
	if err != nil {
		t.Fatalf("loadAidCohort: %v", err)
	}
	if len(cohort.personCMIDs) != 0 || len(cohort.householdCMIDs) != 0 {
		t.Errorf("aid cohort = %+v, want empty: a stored answer alone must not admit", cohort)
	}
}

// IN-6 (option A): only the daily PERSON pass also reads season-N people whose custom fields have
// never been fetched (new registrants the Sunday pass has not reached). A person with stored
// values (any, aid-related or not), a retired person, and last season's rows do not qualify. The
// household pass and the aid cohort stay narrow.
func TestUnfetchedPersons_AdmittedToDailyPersonPassOnly(t *testing.T) {
	t.Parallel()
	app := cadenceTestApp(t)
	addPersonCustomValuesCollection(t, app)
	const year = 2027
	var pb [4]string
	for i := range pb {
		hh := cadenceAddHousehold(t, app, 9410000+i, year)
		pb[i] = cadenceAddPerson(t, app, 9400000+i, 9410000+i, year, hh)
	}
	// 9400000: brand new registrant, nothing stored            -> admitted
	// 9400001: stored no-interest answers                       -> not admitted
	// 9400002: only last season's values stored                 -> admitted (nothing for N)
	// 9400003: retired                                          -> not admitted
	donation := aidFieldDef(t, app, "CA-Donation amount", true)
	aidAnswer(t, app, year, pb[1], donation, "Not at this time")
	aidAnswer(t, app, year-1, pb[2], donation, "Not at this time")
	retiredRec := findByCMID(t, app, "persons", 9400003, year)
	retiredRec.Set(retiredAtField, "2026-12-01 00:00:00.000Z")
	if err := app.Save(retiredRec); err != nil {
		t.Fatalf("retire: %v", err)
	}

	got, err := loadUnfetchedPersonCMIDs(app, year)
	if err != nil {
		t.Fatalf("loadUnfetchedPersonCMIDs: %v", err)
	}
	if want := []int{9400000, 9400002}; !slices.Equal(got, want) {
		t.Errorf("unfetched = %v, want %v", got, want)
	}

	ps := NewPersonCustomFieldValuesSync(app, nil)
	ps.Scope = ScopeFamilyCamp
	ids, err := ps.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{9400000, 9400002}) {
		t.Errorf("daily person cohort = %v, want [9400000 9400002]", ids)
	}

	hs := NewHouseholdCustomFieldValuesSync(app, nil)
	hs.Scope = ScopeFamilyCamp
	hids, err := hs.getHouseholdIDsToSync(year)
	if err != nil {
		t.Fatalf("getHouseholdIDsToSync: %v", err)
	}
	if len(hids) != 0 {
		t.Errorf("daily household cohort = %v, want none (unfetched persons must not widen it)", hids)
	}

	// Refresh Housing's one-weekend run stays family-camp only.
	cadenceAddSession(t, app, 1001, sessionTypeFamily, year)
	ps.Session = "1001"
	scoped, err := ps.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync(session): %v", err)
	}
	if len(scoped) != 0 {
		t.Errorf("one-weekend cohort = %v, want none", scoped)
	}
}
