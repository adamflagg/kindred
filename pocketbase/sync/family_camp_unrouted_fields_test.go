package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// kindred#2624: every Family Camp question this sync admits is either routed to
// a column or listed as not used, with a reason.

// notUsedFamilyCampQuestions is every admitted question that reaches no column
// here, as derived 2026-12-22 by running each custom_field_defs row through the
// admission rule and the real transforms.
var notUsedFamilyCampQuestions = []string{
	"CA-Family Camp Comments",
	"CA-Family Camp DOB 3",
	"CA-Family Camp Gender 3",
	"CA-Family Camp Name 3",
	"CA-Register for Family Camp",
	"FA-What Family Camp Program",
	"FAM CAMP-Share",
	"FAM CAMP-Share Cabin",
	"Family Camp Bus-Explain",
	"Family Camp-Bus",
	"Family Camp-Camper 1 Bunk With",
	"Family Camp-Camper 1 Bunkmate",
	"Family Camp-Camper 1 Day Group",
	"Family Camp-Camper 1 Day Group Name",
	"Family Camp-Camper 1 Name",
	"Family Camp-Camper 2 Bunk With",
	"Family Camp-Camper 2 Bunkmate",
	"Family Camp-Camper 2 Day Group",
	"Family Camp-Camper 2 Day Group Name",
	"Family Camp-Camper 2 Name",
	"Family Camp-Camper 3 Bunk With",
	"Family Camp-Camper 3 Bunkmate",
	"Family Camp-Camper 3 Day Group",
	"Family Camp-Camper 3 Day Group Name",
	"Family Camp-Camper 3 Name",
	"Family Camp-Camper 4 Bunk With",
	"Family Camp-Camper 4 Bunkmate",
	"Family Camp-Camper 4 Day Group",
	"Family Camp-Camper 4 Day Group Name",
	"Family Camp-Camper 4 Name",
	"Family Camp-Camper 5 Bunk With",
	"Family Camp-Camper 5 Bunkmate",
	"Family Camp-Camper 5 Name",
	"Family Camp-Camper 6 Bunk With",
	"Family Camp-Camper 6 Bunkmate",
	"Family Camp-Camper 6 Name",
	"Family Camp-Camper 7 Bunk With",
	"Family Camp-Camper 7 Bunkmate",
	"Family Camp-Camper 7 Name",
	"Family Camp-Day Group Request",
	"Family Camp-Goals Other",
	"Family Camp-Mobility",
	"Family Camp-Mobility Explain",
	"Family Camp-POC",
	"Family Camp-Race",
	"Family Camp-Share Cabin With",
	"Family Camp: Amt Requested",
	"Reportable Family Camp Cabin",
	"Staff- Family Camps 2020",
}

// familyCampQuestionReachesAColumn runs one question through the real
// transforms, from both partitions, and reports whether anything stored differs.
//
// Behavior rather than a name grep on purpose: routing here is partly by
// literal, partly by substring, partly by name list and partly by cm_id, so a
// name appearing in the source proves nothing either way.
func familyCampQuestionReachesAColumn(name string) bool {
	at := time.Date(2026, 4, 21, 9, 0, 0, 0, time.UTC)
	// A Yes, a No and a sentence between them move every kind of column.
	for _, value := range []string{"Yes", "No", "We walk slowly and need a fridge"} {
		for _, grain := range []string{grainPerson, grainHousehold} {
			if len(columnsWrittenBy(lodgingSourceField{Name: name, Grain: grain}, value, at)) > 0 {
				return true
			}
		}
		if changesAnAdult(name, value) {
			return true
		}
	}
	return false
}

// changesAnAdult covers processAdults, which columnsWrittenBy does not run.
// Both slots are named first: an unnamed adult is dropped, so a gender or an
// email probed alone would look unrouted.
func changesAnAdult(name, value string) bool {
	named := []customValueEntry{
		{householdPBID: "hh_probe", fieldName: "Family Camp Adult 1", value: "Emma Johnson"},
		{householdPBID: "hh_probe", fieldName: "Family Camp Adult 2", value: "Liam Garcia"},
	}
	probe := customValueEntry{householdPBID: "hh_probe", personPBID: "p_probe", personCMID: 1,
		fieldName: name, value: value}

	render := func(household, person []customValueEntry) string {
		adults := NewFamilyCampDerivedSync(nil).processAdults(household, person)
		rows := make([]string, 0, len(adults))
		for _, a := range adults {
			rows = append(rows, fmt.Sprintf("%+v", *a))
		}
		slices.Sort(rows)
		return strings.Join(rows, "\n")
	}
	base := render(named, nil)
	return render(append(slices.Clone(named), probe), nil) != base ||
		render(named, []customValueEntry{probe}) != base
}

func TestNotUsedFamilyCampQuestionsAreListedWithAReasonAndRouteNowhere(t *testing.T) {
	t.Parallel()

	for _, name := range notUsedFamilyCampQuestions {
		if strings.TrimSpace(notUsedFamilyCampFieldReasons[name]) == "" {
			t.Errorf("%q has no reason in notUsedFamilyCampFieldReasons", name)
		}
	}
	for name := range notUsedFamilyCampFieldReasons {
		if !slices.Contains(notUsedFamilyCampQuestions, name) {
			t.Errorf("%q is listed as not used, but it is not one of the known questions", name)
		}
		if familyCampQuestionReachesAColumn(name) {
			t.Errorf("%q is listed as not used, but the sync stores its answer", name)
		}
		if routedFamilyCampFields[name] {
			t.Errorf("%q is listed both as routed and as not used", name)
		}
	}
}

func TestRoutedFamilyCampFieldsEachReachAColumn(t *testing.T) {
	t.Parallel()

	if len(routedFamilyCampFields) == 0 {
		t.Fatal("no routed fields declared; every admitted question would be reported")
	}
	for name := range routedFamilyCampFields {
		if !familyCampQuestionReachesAColumn(name) {
			t.Errorf("%q is declared routed, but its answer reaches no column", name)
		}
	}
	// The registry is the other list of routed names; the two must agree.
	for _, f := range lodgingRequestFields {
		if !routedFamilyCampFields[f.Name] {
			t.Errorf("%q is in lodgingRequestFields but not declared routed", f.Name)
		}
	}
}

func TestUnexplainedFamilyCampFieldsNamesOnlyTheUnknownOnes(t *testing.T) {
	t.Parallel()

	got := unexplainedFamilyCampFields(map[string]string{
		"def1": "Family Camp-Trans ETA",         // routed
		"def2": "Family Camp-Additional Adults", // routed
		"def3": "Family Camp-Goals Other",       // listed
		"def4": "Family Camp-Zip Line Waiver",   // neither
		"def5": "Family Camp-Archery",           // neither
		"def6": "Family Camp-Archery",           // the same new name on a second partition
	})
	want := []string{"Family Camp-Archery", "Family Camp-Zip Line Waiver"}
	if !slices.Equal(got, want) {
		t.Errorf("unexplained = %q, want %q", got, want)
	}
}

// TestFamilyCampSyncReportsAnUnknownQuestionByNameOnly drives Sync, so it fails
// if the report is never called -- and it holds the report to the question's
// name: an answer in a log sits outside the app's permissions.
//
// Not parallel: captureSweepLogs swaps the process-global slog default.
func TestFamilyCampSyncReportsAnUnknownQuestionByNameOnly(t *testing.T) {
	const year = 2026
	app := newFamilyCampReplayTestApp(t)
	seedRow(t, app, "camp_sessions", map[string]any{
		"cm_id": 9001, "name": "Family Camp 1", "session_type": sessionTypeFamily, "year": year,
		"start_date": "2026-06-05 07:00:00.000Z", "end_date": "2026-06-07 07:00:00.000Z",
	})
	seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 36529, "name": "Family Camp-Trans ETA"})
	seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 36527, "name": "Family Camp-Goals Other"})
	seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 900001, "name": "App-Zip Line Waiver"})
	unknown := seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 900002, "name": "Family Camp-Zip Line Waiver"})
	person := seedRow(t, app, "persons", map[string]any{"year": year, "household": "hh_001"})
	seedRow(t, app, "person_custom_values", map[string]any{
		"year": year, "person": person.Id, "field_definition": unknown.Id, "value": "a private answer",
	})

	logs := captureSweepLogs(t)
	s := NewFamilyCampDerivedSync(app)
	s.Season = 2027 // pins 2026 as an open season whatever the date
	s.Year = year
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}

	var warnings []string
	for line := range strings.SplitSeq(logs.String(), "\n") {
		if strings.Contains(line, "level=WARN") && strings.Contains(line, "neither stored nor listed") {
			warnings = append(warnings, line)
		}
	}
	if len(warnings) != 1 || !strings.Contains(warnings[0], "Family Camp-Zip Line Waiver") {
		t.Fatalf("warnings = %q, want one naming the unknown question", warnings)
	}
	for _, quiet := range []string{"Family Camp-Trans ETA", "Family Camp-Goals Other", "App-Zip Line Waiver"} {
		if strings.Contains(warnings[0], quiet) {
			t.Errorf("the warning names %q, which is explained: %s", quiet, warnings[0])
		}
	}
	if strings.Contains(logs.String(), "a private answer") {
		t.Error("an answer reached the log")
	}
}

// kindred#2625: Manage > Sync shows SkippedValues, so for this job it counts the
// season's non-blank answers to questions in neither list. Normally zero.

const unlistedCountYear = 2026

// seedUnlistedAnswers writes one question in each state and answers it. Four of
// the answers below are non-blank and to the unknown question: two from people
// in a household, one from a person with none and one from a household.
func seedUnlistedAnswers(t *testing.T, app core.App) {
	t.Helper()
	const year = unlistedCountYear
	seedRow(t, app, "camp_sessions", map[string]any{
		"cm_id": 9001, "name": "Family Camp 1", "session_type": sessionTypeFamily, "year": year,
		"start_date": "2026-06-05 07:00:00.000Z", "end_date": "2026-06-07 07:00:00.000Z",
	})
	def := func(cmID int, name string) string {
		return seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": cmID, "name": name}).Id
	}
	routed := def(36529, "Family Camp-Trans ETA")
	notUsed := def(36527, "Family Camp-Goals Other")
	unknown := def(900002, "Family Camp-Zip Line Waiver")

	person := func(household string) string {
		return seedRow(t, app, "persons", map[string]any{"year": year, "household": household}).Id
	}
	first, second, third := person("hh_001"), person("hh_001"), person("hh_002")
	homeless := person("")

	answer := func(seasonYear int, personID, field, value string) {
		seedRow(t, app, "person_custom_values", map[string]any{
			"year": seasonYear, "person": personID, "field_definition": field, "value": value,
		})
	}
	answer(year, first, routed, "about noon")
	answer(year, first, notUsed, "a quiet weekend")
	answer(year, first, unknown, "a private answer")
	answer(year, second, unknown, "another private answer")
	answer(year, third, unknown, "")
	answer(year, third, unknown, "   ")
	answer(year, homeless, unknown, "a third private answer")
	answer(year-1, first, unknown, "last season's answer")

	for field, value := range map[string]string{
		unknown: "a household's private answer",
		notUsed: "a household's quiet weekend",
	} {
		seedRow(t, app, "household_custom_values", map[string]any{
			"year": year, "household": "hh_001", "field_definition": field, "value": value,
		})
	}
}

func newUnlistedCountSync(app core.App) *FamilyCampDerivedSync {
	s := NewFamilyCampDerivedSync(app)
	s.Season = unlistedCountYear + 1 // pins the year as open whatever the date
	s.Year = unlistedCountYear
	return s
}

func TestFamilyCampSyncCountsAnswersToUnknownQuestions(t *testing.T) {
	t.Parallel()

	for _, dryRun := range []bool{false, true} {
		t.Run(fmt.Sprintf("dry_run=%v", dryRun), func(t *testing.T) {
			t.Parallel()

			app := newFamilyCampReplayTestApp(t)
			seedUnlistedAnswers(t, app)
			s := newUnlistedCountSync(app)
			s.DryRun = dryRun

			// Twice: the second run must report its own count, not a running total.
			for run := 1; run <= 2; run++ {
				if err := s.Sync(context.Background()); err != nil {
					t.Fatalf("Sync %d: %v", run, err)
				}
				if got := s.GetStats().SkippedValues; got != 4 {
					t.Errorf("run %d: SkippedValues = %d, want 4", run, got)
				}
			}
		})
	}
}

// Manage > Sync reads the published status, not the service.
func TestFamilyCampUnknownAnswerCountReachesTheSyncStatus(t *testing.T) {
	t.Parallel()

	app := newFamilyCampReplayTestApp(t)
	seedUnlistedAnswers(t, app)
	o := newAppOrchestrator(t, app)
	err := o.RunSingleSyncWithService(context.Background(), serviceNameFamilyCampDerived,
		newUnlistedCountSync(app), newBatch(triggerManual).forYear(unlistedCountYear))
	if err != nil {
		t.Fatalf("RunSingleSyncWithService: %v", err)
	}

	deadline := time.Now().Add(30 * time.Second)
	for {
		status := o.GetStatus(serviceNameFamilyCampDerived)
		if status != nil && status.EndTime != nil {
			payload, err := json.Marshal(status)
			if err != nil {
				t.Fatalf("marshal status: %v", err)
			}
			if !strings.Contains(string(payload), `"skipped_values":4`) {
				t.Errorf("status payload = %s, want skipped_values 4", payload)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for the published status")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
