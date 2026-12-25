package sync

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// heldWorkbookManager holds every export at its first year workbook until release is closed, and
// counts how many exports got that far.
type heldWorkbookManager struct {
	*MockWorkbookManager
	started atomic.Int32
	release chan struct{}
}

func (h *heldWorkbookManager) GetOrCreateYearWorkbook(ctx context.Context, year int) (string, error) {
	h.started.Add(1)
	<-h.release
	return h.MockWorkbookManager.GetOrCreateYearWorkbook(ctx, year)
}

// newExportButton registers an export for season 2027 and returns a press of its route.
func newExportButton(t *testing.T, manager WorkbookManagerInterface) (
	export *MultiWorkbookExport, o *Orchestrator, press func(target string) (int, map[string]any),
) {
	t.Helper()
	pinSheetsEnv(t, "true", "")
	t.Setenv("CAMPMINDER_SEASON_ID", "2027")
	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), NewMockSheetsWriter(), manager, 2027)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	scheduler := NewScheduler(nil)
	o = scheduler.GetOrchestrator()
	o.RegisterService(exportJobID, export)
	return export, o, func(target string) (int, map[string]any) {
		re, rec := requestEvent(target)
		if err := handleMultiWorkbookExport(re, scheduler); err != nil {
			t.Fatalf("handler returned error: %v", err)
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode %s: %v", rec.Body.String(), err)
		}
		return rec.Code, body
	}
}

// A second press while an export is running starts nothing and says so, whichever of the two
// buttons (Full Export, or one season's) either press was. Once it ends, a press starts again.
func TestTheExportButtonStartsOneExportAtATime(t *testing.T) {
	const full, oneSeason = "/", "/?years=2026&includeGlobals=false"
	for name, presses := range map[string][2]string{
		"full then full":     {full, full},
		"full then season":   {full, oneSeason},
		"season then season": {oneSeason, oneSeason},
		"season then full":   {oneSeason, full},
	} {
		t.Run(name, func(t *testing.T) {
			manager := &heldWorkbookManager{
				MockWorkbookManager: NewMockWorkbookManager(), release: make(chan struct{}),
			}
			_, o, press := newExportButton(t, manager)

			if code, body := press(presses[0]); code != http.StatusOK {
				t.Fatalf("first press got %d %v, want 200", code, body)
			}
			code, body := press(presses[1])
			close(manager.release)
			if code != http.StatusConflict {
				t.Errorf("second press got %d %v, want 409", code, body)
			}
			// The PocketBase client shows a refusal's `message`; without one staff read
			// "Something went wrong."
			for _, key := range []string{"error", "message"} {
				if text, _ := body[key].(string); !strings.Contains(text, "already in progress") {
					t.Errorf("%s = %q, want it to say the export is already in progress", key, text)
				}
			}
			waitForFinished(t, o, exportJobID)
			if n := manager.started.Load(); n != 1 {
				t.Errorf("%d exports ran, want 1", n)
			}

			if code, body := press(full); code != http.StatusOK {
				t.Errorf("a press after the export ended got %d %v, want 200", code, body)
			}
			waitForSyncToFinish(t, o, exportJobID)
		})
	}
}

// The run is filed under the season it wrote, 0 being the primary.
func TestTheExportButtonFilesItsRunUnderTheSeasonItWrote(t *testing.T) {
	for target, want := range map[string]int{"/": 0, "/?years=2027": 0, "/?years=2024": 2024, "/?year=2026": 2026} {
		t.Run(target, func(t *testing.T) {
			_, o, press := newExportButton(t, NewMockWorkbookManager())
			if code, body := press(target); code != http.StatusOK {
				t.Fatalf("got %d %v, want 200", code, body)
			}
			got := waitForFinished(t, o, exportJobID)
			if got.Year != want || got.Trigger != triggerManual || got.Status != statusSuccess {
				t.Errorf("run = year %d, %s, %s (%s); want year %d, manual, success",
					got.Year, got.Trigger, got.Status, got.Error, want)
			}
		})
	}
}

// One season's export logs a failure and carries on, so its run must still read as failed, and
// its counts must be its own, not the last run's as well.
func TestASeasonExportsRunReportsItsOwnResult(t *testing.T) {
	manager := NewMockWorkbookManager()
	manager.GetOrCreateYearErr = errors.New("quota")
	export, o, press := newExportButton(t, manager)
	export.Stats = Stats{Created: 500, Errors: 7}

	if code, body := press("/?years=2026"); code != http.StatusOK {
		t.Fatalf("got %d %v, want 200", code, body)
	}
	got := waitForFinished(t, o, exportJobID)
	// The reason has to be Google's, not a count: the Sync page and its message show this text.
	if got.Status != statusFailed || !strings.Contains(got.Error, "quota") {
		t.Errorf("run = %s (%q), want failed with the reason", got.Status, got.Error)
	}
	if got.Summary.Errors != 1 || got.Summary.Created != 0 {
		t.Errorf("errors = %d, created = %d; want 1 and 0", got.Summary.Errors, got.Summary.Created)
	}
}

// The nightly's or a staff full run's own export waits for a button's export instead of being
// refused: refused, it is not retried, and the tabs that run changed stay stale until Sunday.
// It also leaves the shared export alone until the button's run is over.
func TestAQueuesExportWaitsForTheButtons(t *testing.T) {
	manager := &heldWorkbookManager{
		MockWorkbookManager: NewMockWorkbookManager(), release: make(chan struct{}),
	}
	export, o, press := newExportButton(t, manager)
	if code, body := press("/"); code != http.StatusOK {
		t.Fatalf("press got %d %v, want 200", code, body)
	}
	for manager.started.Load() == 0 {
		time.Sleep(time.Millisecond)
	}

	done := make(chan error, 1)
	go func() {
		done <- o.runJobToEnd(context.Background(), exportJobID, newBatch(triggerManual).forYear(2024), nil)
	}()
	select {
	case err := <-done:
		t.Fatalf("the queue's export did not wait: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	if export.year != 2027 {
		t.Errorf("the running export's year became %d", export.year)
	}

	close(manager.release)
	if err := <-done; err != nil {
		t.Errorf("the queue's export: %v", err)
	}
	if n := manager.started.Load(); n != 2 {
		t.Errorf("%d exports ran, want both", n)
	}
}

// Cancel ends the wait, and the job counts as never started.
func TestACancelledQueueStopsWaitingForTheButtonsExport(t *testing.T) {
	manager := &heldWorkbookManager{
		MockWorkbookManager: NewMockWorkbookManager(), release: make(chan struct{}),
	}
	_, o, press := newExportButton(t, manager)
	if code, body := press("/"); code != http.StatusOK {
		t.Fatalf("press got %d %v, want 200", code, body)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := o.runJobToEnd(ctx, exportJobID, newBatch(triggerManual), nil); !errors.Is(err, errJobNotStarted) {
		t.Errorf("got %v, want errJobNotStarted", err)
	}
	close(manager.release)
	waitForSyncToFinish(t, o, exportJobID)
}
