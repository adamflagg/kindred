package sync

import (
	"context"
	"errors"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// stopOnFirstCreate returns a context that ends when app creates its first row in collection, as a
// run that is cancelled or out of time halfway through its writes.
func stopOnFirstCreate(t *testing.T, app core.App, collection string) context.Context {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	app.OnRecordCreate(collection).BindFunc(func(e *core.RecordEvent) error {
		cancel()
		return e.Next()
	})
	return ctx
}

// assertStopReported fails the test unless the run was stopped and returned that as its error.
func assertStopReported(ctx context.Context, t *testing.T, err error) {
	t.Helper()
	if ctx.Err() == nil {
		t.Fatal("the run created no row, so it was never stopped")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("Sync = %v, want the stop reported as an error", err)
	}
}

// A run stopped while it writes its rows must end as a failure, and must not sweep. The write loops
// of these jobs leave quietly. Only an open season's sweep over stored rows looks at the stop
// itself: a closed season, an empty table and the staff jobs, which have no sweep, used to count as
// finished with rows left unwritten.
func TestAJobStoppedWhileWritingIsNotASuccess(t *testing.T) {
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
	} {
		for _, mode := range []struct {
			name          string
			closed, empty bool
		}{
			{"closed season", true, false},
			{"open season", false, false},
			{"open season, empty table", false, true},
		} {
			t.Run(tc.name+"/"+mode.name, func(t *testing.T) {
				t.Parallel()
				app, rows := tc.build(t)
				if mode.empty {
					stored, err := app.FindAllRecords(rows.collection)
					if err != nil {
						t.Fatal(err)
					}
					for _, rec := range stored {
						if err := app.Delete(rec); err != nil {
							t.Fatal(err)
						}
					}
				}
				ctx := stopOnFirstCreate(t, app, rows.collection)
				job := tc.service(app)
				job.SetYear(2019)
				job.setClosedSeasonRun(mode.closed)

				err := job.Sync(ctx)

				assertStopReported(ctx, t, err)
				if rows.orphan != "" && !mode.empty && !createOnlyRowExists(app, rows.collection, rows.orphan) {
					t.Error("the stopped run swept a stored row")
				}
			})
		}
	}
}

// The aid applications job went on after a stop: it swept, and it asked for the intake rebuild, on
// rows that were not all written.
func TestFinancialAidApplicationsStoppedWhileWritingIsNotASuccess(t *testing.T) {
	t.Parallel()
	for _, mode := range []struct {
		name   string
		season int
	}{
		{"open season", faTestYear + 1},
		{"closed season", faTestYear + 3},
	} {
		t.Run(mode.name, func(t *testing.T) {
			t.Parallel()
			app, _, _ := faCreateOnlyFixture(t)
			orphan := saveRecord(t, app, "financial_aid_applications",
				map[string]any{"person": faAddPerson(t, app, 9300003), "year": faTestYear})
			ctx := stopOnFirstCreate(t, app, "financial_aid_applications")
			s := NewFinancialAidApplicationsSync(app)
			s.Year, s.Season = faTestYear, mode.season
			s.IntakeTrigger = func(context.Context, int) error {
				t.Error("the stopped run asked for the intake rebuild")
				return nil
			}

			err := s.Sync(ctx)

			assertStopReported(ctx, t, err)
			if _, findErr := app.FindRecordById("financial_aid_applications", orphan); findErr != nil {
				t.Errorf("the stopped run swept a stored row: %v", findErr)
			}
		})
	}
}

// A stop that lands later, while the sweep deletes, must be reported as the stop too. It used to
// reach the intake call on a dead context, and the run read as a failed database operation.
func TestFinancialAidApplicationsStoppedWhileSweepingSaysItWasStopped(t *testing.T) {
	t.Parallel()
	app, _, _ := faCreateOnlyFixture(t)
	saveRecord(t, app, "financial_aid_applications",
		map[string]any{"person": faAddPerson(t, app, 9300003), "year": faTestYear})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	app.OnRecordDelete("financial_aid_applications").BindFunc(func(e *core.RecordEvent) error {
		cancel()
		return e.Next()
	})
	s := NewFinancialAidApplicationsSync(app)
	s.Year, s.Season = faTestYear, faTestYear+1
	s.IntakeTrigger = func(context.Context, int) error {
		t.Error("the stopped run asked for the intake rebuild")
		return nil
	}

	err := s.Sync(ctx)

	if ctx.Err() == nil {
		t.Fatal("the run swept no row, so it was never stopped")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("Sync = %v, want the stop reported as an error", err)
	}
}
