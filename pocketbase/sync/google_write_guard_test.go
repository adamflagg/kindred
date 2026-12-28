package sync

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/google"
)

// Only the live site may write to the Google workbooks. A dev checkout holds a copy of the
// live database, so its stored workbook ids are the live ones.

const exportJobID = "multi_workbook_export"

// pinSheetsEnv turns Google Sheets on with a throwaway service account that parses but cannot
// sign a token, so nothing here can reach Google. The export's own switch is on, so where the
// export stays out of a queue, the write guard is the reason.
func pinSheetsEnv(t *testing.T, isDocker, optIn string) {
	t.Helper()
	key := filepath.Join(t.TempDir(), "key.json")
	if err := os.WriteFile(key, []byte(`{"type":"service_account","client_email":"nobody@example.invalid",`+
		`"private_key":"not-a-key","token_uri":"http://127.0.0.1:1/token"}`), 0o600); err != nil {
		t.Fatalf("writing the fake key: %v", err)
	}
	t.Setenv("GOOGLE_SHEETS_ENABLED", "true")
	t.Setenv("GOOGLE_SHEETS_AUTO_EXPORT", "true")
	t.Setenv("GOOGLE_SERVICE_ACCOUNT_KEY_FILE", key)
	t.Setenv("IS_DOCKER", isDocker)
	t.Setenv("GOOGLE_SHEETS_ALLOW_DEV_EXPORT", optIn)
}

func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	buf := &bytes.Buffer{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return buf
}

func exportQueues() map[string][]string {
	return map[string][]string{
		"daily":    getDailySyncJobs(),
		"weekly":   GetWeeklySyncJobs(),
		"full run": GetDefaultUnifiedSyncJobs(false, true),
	}
}

func initializedOrchestrator(t *testing.T) *Orchestrator {
	t.Helper()
	t.Setenv("CAMPMINDER_PRIMARY_KEY", "test-key")
	t.Setenv("CAMPMINDER_API_KEY", "test-key")
	t.Setenv("CAMPMINDER_CLIENT_ID", "1")
	t.Setenv("CAMPMINDER_SEASON_ID", "2026")
	o := newAppOrchestrator(t, newSyncTestApp(t))
	if err := o.InitializeSyncServices(); err != nil {
		t.Fatalf("InitializeSyncServices: %v", err)
	}
	return o
}

// The live container has GOOGLE_SHEETS_ENABLED=true and IS_DOCKER=true. With the export's own
// switch on, it is registered and queued there; google_auto_export_test.go has the switch off.
func TestTheLiveContainerRegistersAndQueuesTheExport(t *testing.T) {
	pinSheetsEnv(t, "true", "")
	o := initializedOrchestrator(t)
	if o.GetService(exportJobID) == nil {
		t.Error("the live container must register the export")
	}
	for name, queue := range exportQueues() {
		if !slices.Contains(queue, exportJobID) {
			t.Errorf("the %s queue must hold the export: %v", name, queue)
		}
	}
}

func TestADevCheckoutWithSheetsOnNeitherRegistersNorQueuesTheExport(t *testing.T) {
	pinSheetsEnv(t, "", "")
	logs := captureLogs(t)
	o := initializedOrchestrator(t)
	if o.GetService(exportJobID) != nil {
		t.Error("a dev checkout must not register the export")
	}
	for name, queue := range exportQueues() {
		if slices.Contains(queue, exportJobID) {
			t.Errorf("the %s queue must not hold the export: %v", name, queue)
		}
	}
	if n := strings.Count(logs.String(), "GOOGLE_SHEETS_ALLOW_DEV_EXPORT"); n != 1 {
		t.Errorf("want one log line naming the opt-in, got %d:\n%s", n, logs)
	}
	if strings.Contains(logs.String(), "level=ERROR") {
		t.Errorf("a refused export must not log an ERROR:\n%s", logs)
	}
}

func TestADevCheckoutThatOptsInRegistersTheExport(t *testing.T) {
	pinSheetsEnv(t, "", "true")
	o := initializedOrchestrator(t)
	if o.GetService(exportJobID) == nil {
		t.Error("the opt-in must register the export")
	}
	if !slices.Contains(getDailySyncJobs(), exportJobID) {
		t.Error("the opt-in must queue the export")
	}
}

func requestEvent(target string) (*core.RequestEvent, *httptest.ResponseRecorder) {
	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, target, http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec
	return re, rec
}

// Every staff route that names the export refuses on a dev checkout, before anything starts,
// and says how to opt in.
func TestStaffExportRoutesRefuseOnADevCheckout(t *testing.T) {
	pinSheetsEnv(t, "", "")
	t.Setenv("CAMPMINDER_SEASON_ID", "2026")
	routes := map[string]struct {
		target string
		handle func(*core.RequestEvent, *Scheduler) error
	}{
		"export button": {"/", handleMultiWorkbookExport},
		"run sync":      {"/?year=2026&service=" + exportJobID, handleUnifiedSync},
		"run phase":     {"/?year=2026&phase=export", handleRunPhase},
	}
	for name, route := range routes {
		t.Run(name, func(t *testing.T) {
			scheduler := NewScheduler(nil)
			spy := &MockService{name: exportJobID}
			scheduler.GetOrchestrator().RegisterService(exportJobID, spy)
			// Busy, so a route that wrongly accepts only queues and starts no goroutine.
			scheduler.GetOrchestrator().dailySyncRunning = true

			re, rec := requestEvent(route.target)
			if err := route.handle(re, scheduler); err != nil {
				t.Fatalf("handler returned error: %v", err)
			}
			if rec.Code != http.StatusBadRequest {
				t.Errorf("status = %d, want 400: %s", rec.Code, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), "GOOGLE_SHEETS_ALLOW_DEV_EXPORT") {
				t.Errorf("the refusal must name the opt-in: %s", rec.Body.String())
			}
		})
	}
}

// The live container's export button still runs the export.
func TestTheExportButtonRunsOnTheLiveContainer(t *testing.T) {
	pinSheetsEnv(t, "true", "")
	season := time.Now().Year()
	t.Setenv("CAMPMINDER_SEASON_ID", strconv.Itoa(season))

	manager := newSignalingWorkbookManager()
	export, err := NewMultiWorkbookExport(newExportSchemaApp(t), NewMockSheetsWriter(), manager, season)
	if err != nil {
		t.Fatalf("NewMultiWorkbookExport: %v", err)
	}
	scheduler := NewScheduler(nil)
	scheduler.GetOrchestrator().RegisterService(exportJobID, export)

	re, rec := requestEvent("/")
	if err := handleMultiWorkbookExport(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	select {
	case <-manager.done:
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the background export to finish")
	}
	if !fakeWriterGlobalsWritten(export) {
		t.Error("the export must have written")
	}
}

func TestRosterExporterRefusesOnADevCheckout(t *testing.T) {
	pinSheetsEnv(t, "", "")
	_, err := NewRosterExporterForApp(context.Background(), newSyncTestApp(t))
	if !errors.Is(err, google.ErrWritesRefused) {
		t.Fatalf("err = %v, want google.ErrWritesRefused", err)
	}
}

func TestRosterExporterBuildsOnTheLiveContainer(t *testing.T) {
	pinSheetsEnv(t, "true", "")
	if _, err := NewRosterExporterForApp(context.Background(), newSyncTestApp(t)); err != nil {
		t.Fatalf("err = %v, want an exporter", err)
	}
}
