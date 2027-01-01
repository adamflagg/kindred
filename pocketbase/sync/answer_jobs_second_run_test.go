package sync

import (
	"context"
	"errors"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// countWrites counts every row app creates, updates or deletes from here on, in any collection.
// Stats can't prove a run wrote nothing: they are the job's own account of itself.
func countWrites(app core.App) *int {
	writes := 0
	count := func(e *core.RecordEvent) error {
		writes++
		return e.Next()
	}
	app.OnRecordCreate().BindFunc(count)
	app.OnRecordUpdate().BindFunc(count)
	app.OnRecordDelete().BindFunc(count)
	return &writes
}

// Every job that builds its rows from a person's answers compares before it saves, so running it
// again over the same answers writes nothing and counts the rows as skipped. quest_registrations was
// left out when the others got their comparison (kindred#2384) and rewrote its rows every night.
func TestASecondRunOfTheJobsBuiltFromAnswersWritesNothing(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name    string
		build   func(t *testing.T) (core.App, createOnlyRows)
		service func(app core.App) closedSeasonJob
	}{
		{"camper_dietary", newCamperDietaryCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewCamperDietarySync(app) }},
		{"camper_transportation", newCamperTransportationCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewCamperTransportationSync(app) }},
		{"quest_registrations", newQuestRegistrationsCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewQuestRegistrationsSync(app) }},
		{"staff_applications", newStaffApplicationsCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewStaffApplicationsSync(app) }},
		{"staff_vehicle_info", newStaffVehicleInfoCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewStaffVehicleInfoSync(app) }},
		{"staff_skills", newStaffSkillsCreateOnlyFixture,
			func(app core.App) closedSeasonJob { return NewStaffSkillsSync(app) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app, rows := tc.build(t)
			writes := countWrites(app)
			// The fixture leaves one row to update and one to create, so the first run has work to do.
			runCreateOnlyJob(t, tc.service(app), 2019, openControl)
			if *writes == 0 {
				t.Fatal("the first run wrote nothing: the second proves nothing")
			}
			*writes = 0

			stats := runCreateOnlyJob(t, tc.service(app), 2019, openControl)

			if *writes != 0 {
				t.Errorf("the second run wrote %d rows, want none", *writes)
			}
			if stats.Created != 0 || stats.Updated != 0 || stats.Deleted != 0 || stats.Skipped == 0 {
				t.Errorf("second run: %+v, want every row skipped", stats)
			}
			if !createOnlyRowExists(app, rows.collection, rows.stored) {
				t.Error("the stored row is gone")
			}
		})
	}
}

// Answers as families type them: spaces and line breaks around the text, numbers and "false" typed
// as text, a ticked box, and a person who left most questions blank. None of it may read as a change
// on the next run, and a real edit, a tick taken back and an answer taken away still must.
func TestQuestRegistrationsWritesOnlyTheRowsWhoseAnswersChanged(t *testing.T) {
	t.Parallel()
	const year = 2026
	app := newSyncTestApp(t)
	col := core.NewBaseCollection("quest_registrations")
	col.Fields.Add(&core.NumberField{Name: "person_id"})
	col.Fields.Add(&core.NumberField{Name: "year"})
	col.Fields.Add(&core.BoolField{Name: colBarMitzvahYear})
	for _, name := range []string{colWhyCome, colPreferredName, "how_much_child", "special_needs", "bus_pickup_phone"} {
		col.Fields.Add(&core.TextField{Name: name, Max: 5000})
	}
	saveCollection(t, app, col)

	household := addHousehold(t, app, 6101, year)
	people := map[int]string{}
	for _, cmID := range []int{7301, 7302} {
		people[cmID] = addPerson(t, app, cmID, 6101, year, household)
		addAttendee(t, app, people[cmID], "", cmID, 2, year)
	}
	whyCome := addFieldDef(t, app, 92001, "Q-Why come?")
	barMitzvah := addFieldDef(t, app, 92002, "Quest-Bar/BatMitzvah this year")
	specialNeeds := addFieldDef(t, app, 92003, "Quest-Special Needs")
	addPersonCustomValue(t, app, whyCome, people[7301], "  To make friends \r\n\r\nand to canoe\n", year)
	addPersonCustomValue(t, app, barMitzvah, people[7301], "This year", year)
	addPersonCustomValue(t, app, specialNeeds, people[7301], "false", year)
	addPersonCustomValue(t, app, addFieldDef(t, app, 92004, "Quest-How much does child"), people[7301], "0", year)
	addPersonCustomValue(t, app, addFieldDef(t, app, 92005, "Quest BUS-phone person picking up"),
		people[7301], "0155500100", year)
	addPersonCustomValue(t, app, addFieldDef(t, app, 92006, "Quest-prefer to be called"), people[7302], "Ém", year)

	writes := countWrites(app)
	run := func(what string, want createOnlyCounts, wantSkipped int) {
		t.Helper()
		*writes = 0
		s := NewQuestRegistrationsSync(app)
		s.SetYear(year)
		if err := s.Sync(context.Background()); err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		if s.Stats.Created != want.created || s.Stats.Updated != want.updated || s.Stats.Errors != 0 ||
			s.Stats.Skipped != wantSkipped {
			t.Errorf("%s: %+v, want created=%d updated=%d skipped=%d errors=0",
				what, s.Stats, want.created, want.updated, wantSkipped)
		}
		if *writes != want.created+want.updated {
			t.Errorf("%s: %d rows written, want %d", what, *writes, want.created+want.updated)
		}
	}

	run("first run", createOnlyCounts{created: 2}, 0)
	run("same answers again", createOnlyCounts{}, 2)

	updatePersonCustomValue(t, app, whyCome, people[7301], "To try canoeing", year)
	run("one answer edited", createOnlyCounts{updated: 1}, 1)
	updatePersonCustomValue(t, app, barMitzvah, people[7301], "No", year)
	run("the tick taken back", createOnlyCounts{updated: 1}, 1)
	deleteFirst(t, app, "person_custom_values", "field_definition = '"+specialNeeds+"'")
	run("one answer taken away", createOnlyCounts{updated: 1}, 1)
	run("same answers once more", createOnlyCounts{}, 2)

	row, err := app.FindFirstRecordByFilter("quest_registrations", "person_id = 7301")
	if err != nil {
		t.Fatal(err)
	}
	if row.GetString(colWhyCome) != "To try canoeing" || row.GetBool(colBarMitzvahYear) ||
		row.GetString("special_needs") != "" || row.GetString("how_much_child") != "0" {
		t.Errorf("stored row = %v, want the edited answers and the untouched ones as they were", row.FieldsData())
	}
}

// A run stopped while it writes its rows must end as a failure. A closed season never reaches the
// sweep's own check for a stopped run, so it used to count as finished with rows left unwritten.
func TestQuestRegistrationsStoppedWhileWritingIsNotASuccess(t *testing.T) {
	t.Parallel()
	app, _ := newQuestRegistrationsCreateOnlyFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	app.OnRecordCreate("quest_registrations").BindFunc(func(e *core.RecordEvent) error {
		cancel()
		return e.Next()
	})
	s := NewQuestRegistrationsSync(app)
	s.SetYear(2019)
	s.setClosedSeasonRun(true)

	err := s.Sync(ctx)

	if ctx.Err() == nil {
		t.Fatal("the run created no row, so it was never stopped")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("Sync = %v, want the stop reported as an error", err)
	}
}
