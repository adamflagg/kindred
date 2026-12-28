package sync

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// With GOOGLE_SHEETS_AUTO_EXPORT off, the default, the export runs only when somebody asks for it.

const (
	pausedPrimary = 2027
	pausedPrior   = 2026
	pausedOlder   = 2024
)

// pinPausedExport is the live container with the switch left out of its environment, in the
// winter of pausedPrimary.
func pinPausedExport(t *testing.T) {
	t.Helper()
	pinSheetsEnv(t, "true", "")
	t.Setenv("GOOGLE_SHEETS_AUTO_EXPORT", "")
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, time.Date(2026, time.December, 29, 11, 0, 0, 0, time.UTC))
}

func TestAPausedExportIsRegisteredButInNoAutomaticQueue(t *testing.T) {
	pinPausedExport(t)
	logs := captureLogs(t)
	o := initializedOrchestrator(t)
	if o.GetService(exportJobID) == nil {
		t.Error("the export must stay registered, or nobody can run it by hand")
	}

	queues := exportQueues()
	queues["nightly, prior season"] = secondarySeasonQueue(CadenceDaily)
	queues["Sunday, prior season"] = secondarySeasonQueue(CadenceWeeklyGlobal)
	queues["full run with custom values"] = GetDefaultUnifiedSyncJobs(true, true)
	queues["historical replay"] = GetDefaultUnifiedSyncJobs(false, false)
	for name, queue := range queues {
		if slices.Contains(queue, exportJobID) {
			t.Errorf("%s: the paused export is queued: %v", name, queue)
		}
	}

	var said []string
	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "GOOGLE_SHEETS_AUTO_EXPORT") {
			said = append(said, line)
		}
	}
	if len(said) != 1 || !strings.Contains(said[0], "level=INFO") {
		t.Errorf("want one INFO line naming the switch, got %d: %v", len(said), said)
	}
}

// Every scheduled run, and a staff full run, goes by without exporting either season.
func TestAPausedExportNeverRunsByItself(t *testing.T) {
	pinPausedExport(t)
	client := newTestCampMinderClient(t, pausedPrimary)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRecordingOrchestrator(t, nil, client)
		ctx := context.Background()
		_ = o.RunHourlySync(ctx)
		_ = o.RunDailySync(ctx)
		_ = o.RunWeeklySync(ctx)
		_ = o.RunCustomValuesSync(ctx)
		for _, year := range []int{0, pausedPrior, pausedOlder} {
			if err := o.RunSyncWithOptions(ctx, Options{Year: year}); err != nil {
				t.Fatal(err)
			}
		}
		if !rec.Ran("bunks", pausedPrimary) || !rec.Ran("bunks", pausedPrior) || !rec.Ran("divisions", pausedPrimary) {
			t.Fatalf("the runs did not reach both seasons, so this proves nothing: %+v", rec.Runs())
		}
		for _, run := range rec.Runs() {
			if run.ID == exportJobID {
				t.Errorf("the paused export ran by itself: %+v", run)
			}
		}
	})
}

// The adult aid form is read with the same Google account, so pausing the export must not stop it.
func TestPausingTheExportKeepsTheAidFormPull(t *testing.T) {
	pinPausedExport(t)
	t.Setenv(envAidGoogleFormIDs, "2027:form-id")
	client := newTestCampMinderClient(t, pausedPrimary)
	runInBubble(t, func(t *testing.T) {
		for name, run := range map[string]func(*Orchestrator) error{
			"hourly":  func(o *Orchestrator) error { return o.RunHourlySync(context.Background()) },
			"nightly": func(o *Orchestrator) error { return o.RunDailySync(context.Background()) },
		} {
			o, rec := newRecordingOrchestrator(t, nil, client)
			if err := run(o); err != nil {
				t.Fatal(err)
			}
			if !rec.Ran(serviceNameAidGoogleFormResponses, pausedPrimary) {
				t.Errorf("the %s run must still pull the aid form: %+v", name, rec.Runs())
			}
		}
	})
}

// pausedExportStack is a paused live container whose export has the real WorkbookManager over app.
// Google is w, and a workbook made in it gets its title as its id.
func pausedExportStack(t *testing.T, app core.App, w SheetsWriter) (*Scheduler, *WorkbookManager) {
	t.Helper()
	pinPausedExport(t)
	manager := NewWorkbookManagerWithSearcher(app, w, foundInDrive(""))
	manager.createSpreadsheet = func(_ context.Context, title string) (string, error) { return title, nil }
	export, err := NewMultiWorkbookExport(app, w, manager, pausedPrimary)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	o := newAppOrchestrator(t, app)
	o.SetJobSpacing(0)
	o.baseClient = newTestCampMinderClient(t, pausedPrimary)
	o.RegisterService(exportJobID, export)
	return &Scheduler{app: app, orchestrator: o}, manager
}

// exportPress is one way staff can ask for the export, and what it writes.
type exportPress struct {
	target  string
	handle  func(*core.RequestEvent, *Scheduler) error
	season  int
	globals bool
}

func exportPresses() map[string]exportPress {
	const runSync, runPhase = "&service=" + exportJobID, "&phase=export"
	return map[string]exportPress{
		"Full Export":             {"/", handleMultiWorkbookExport, pausedPrimary, true},
		"one season's Export":     {"/?years=2026&includeGlobals=false", handleMultiWorkbookExport, pausedPrior, false},
		"the card":                {"/?year=2027", handleMultiWorkbookExport, pausedPrimary, true},
		"the card, prior season":  {"/?year=2026", handleMultiWorkbookExport, pausedPrior, false},
		"Run Sync":                {"/?year=2027" + runSync, handleUnifiedSync, pausedPrimary, true},
		"Run Sync, prior season":  {"/?year=2026" + runSync, handleUnifiedSync, pausedPrior, false},
		"Run Sync, older season":  {"/?year=2024" + runSync, handleUnifiedSync, pausedOlder, false},
		"Run Phase":               {"/?year=2027" + runPhase, handleRunPhase, pausedPrimary, true},
		"Run Phase, prior season": {"/?year=2026" + runPhase, handleRunPhase, pausedPrior, false},
	}
}

// run presses p and waits for its export to end.
func (p exportPress) run(t *testing.T, s *Scheduler) {
	t.Helper()
	re, rec := requestEvent(p.target)
	if err := p.handle(re, s); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d, want 200: %s", rec.Code, rec.Body.String())
	}
	status := waitForFinished(t, s.orchestrator, exportJobID)
	if status.Status != statusSuccess {
		t.Fatalf("the export ended %s: %s", status.Status, status.Error)
	}
}

// assertEveryTabWritten checks every tab of season's workbook, and of the globals one if asked.
func assertEveryTabWritten(t *testing.T, w *gridSheets, manager *WorkbookManager, season int, globals bool) {
	t.Helper()
	check := func(workbookType string, year int, configs []ExportConfig) {
		wb := yearWorkbook(t, manager, workbookType, year)
		var missing []string
		for i := range configs {
			if !w.wrote(wb.SpreadsheetID, configs[i].SheetName) {
				missing = append(missing, configs[i].SheetName)
			}
		}
		if len(missing) > 0 {
			t.Errorf("%s %d: %d of %d tabs were not written: %v", workbookType, year, len(missing), len(configs), missing)
		}
		if wb.Status != workbookStatusOK || wb.LastSync == "" {
			t.Errorf("%s %d: row = status %q, last sync %q", workbookType, year, wb.Status, wb.LastSync)
		}
	}
	check(workbookTypeYear, season, GetReadableYearExports())
	if globals {
		check(workbookTypeGlobals, 0, GetReadableGlobalExports())
	}
}

// With every file and every sheets_workbooks row gone, the first press makes new workbooks and
// fills every tab.
func TestAPausedExportByHandStartsFromNothing(t *testing.T) {
	for name, press := range exportPresses() {
		t.Run(name, func(t *testing.T) {
			app, w := newWorkbookTestApp(t), newGridSheets()
			addExportCollections(t, app)
			s, manager := pausedExportStack(t, app, w)

			press.run(t, s)
			assertEveryTabWritten(t, w, manager, press.season, press.globals)
		})
	}
}

// After weeks of nightlies that exported nothing, a press writes every tab, not only what the
// last run changed. Each workbook has a healthy row, so nothing but the press widens the export.
func TestAPausedExportByHandCatchesUpOnEverything(t *testing.T) {
	for name, press := range exportPresses() {
		t.Run(name, func(t *testing.T) {
			app, w := newWorkbookTestApp(t), newGridSheets()
			addExportCollections(t, app)
			s, manager := pausedExportStack(t, app, w)
			for _, row := range []map[string]any{
				{"workbook_type": workbookTypeGlobals, "spreadsheet_id": "old-globals"},
				{"workbook_type": workbookTypeYear, "year": pausedPrimary, "spreadsheet_id": "old-2027"},
				{"workbook_type": workbookTypeYear, "year": pausedPrior, "spreadsheet_id": "old-2026"},
				{"workbook_type": workbookTypeYear, "year": pausedOlder, "spreadsheet_id": "old-2024"},
			} {
				row["status"], row["tab_count"] = workbookStatusOK, 5
				saveTestRow(t, app, sheetsWorkbooksCollection, row)
			}
			s.orchestrator.RegisterService("bunks", &setStatsService{stats: Stats{Updated: 1}})
			// The prior season gets no jobs, and the primary's with no service here fail; expected.
			s.orchestrator.yearServicesFn = func(int, bool) map[string]Service { return nil }
			_ = s.orchestrator.RunDailySync(context.Background())
			s.orchestrator.yearServicesFn = nil
			if len(w.tabs) != 0 {
				t.Fatalf("the nightly exported while paused: %d tabs", len(w.tabs))
			}

			press.run(t, s)
			assertEveryTabWritten(t, w, manager, press.season, press.globals)
			want := fmt.Sprintf("old-%d", press.season)
			if got := yearWorkbook(t, manager, workbookTypeYear, press.season).SpreadsheetID; got != want {
				t.Errorf("the press wrote %q, want the workbook already there, %q", got, want)
			}
		})
	}
}

// A job paused on purpose reads as its last run, or as not run yet. Nothing marks it pending
// during a run that leaves it out, and no run counts it.
func TestAPausedExportIsNotReportedAsWaiting(t *testing.T) {
	pinPausedExport(t)
	client := newTestCampMinderClient(t, pausedPrimary)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRecordingOrchestrator(t, nil, client)
		release := make(chan struct{})
		rec.blockDuring("bunks", pausedPrimary, release)
		done := make(chan error, 1)
		go func() { done <- o.RunDailySync(context.Background()) }()
		rec.waitUntilBlocked(t)

		if got := o.GetStatus(exportJobID); got != nil {
			t.Errorf("status during the nightly = %+v, want none", got)
		}
		if _, remaining, _, _ := o.GetCurrentRunProgress(); slices.Contains(remaining, exportJobID) {
			t.Errorf("the nightly lists the paused export as still to come: %v", remaining)
		}
		close(release)
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	})
}
