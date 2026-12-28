package sync

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// Who may call process-requests, forced or not, is the route's gate (TestWhoMayStartAndStopSyncs).
// These run the handler behind it.

func callProcessRequestsAs(
	t *testing.T, app core.App, o *Orchestrator, auth *core.Record, target string,
) *httptest.ResponseRecorder {
	t.Helper()
	re := &core.RequestEvent{App: app}
	re.Auth = auth
	re.Request = httptest.NewRequest(http.MethodPost, target, http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec
	if err := handleProcessRequests(re, &Scheduler{app: app, orchestrator: o}); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	return rec
}

func newProcessRequestsCaller(t *testing.T) *core.Record {
	t.Helper()
	u := core.NewRecord(core.NewAuthCollection("users"))
	u.Set("is_admin", true)
	return u
}

func setupProcessRequestsApp(t *testing.T) (core.App, *Orchestrator) {
	t.Helper()
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	newTestCampMinderClient(t, 2027)
	(&processorCapture{}).serve(t)
	app := newSyncRunsApp(t)
	o := newAppOrchestrator(t, app)
	o.RegisterService("process_requests", &MockService{name: "process_requests"})
	t.Cleanup(func() {
		for deadline := time.Now().Add(30 * time.Second); o.IsRunning("process_requests") &&
			time.Now().Before(deadline); {
			time.Sleep(20 * time.Millisecond)
		}
	})
	return app, o
}

func TestPlainProcessRequestsIsNotRecordedAsForced(t *testing.T) {
	app, o := setupProcessRequestsApp(t)

	resp := callProcessRequestsAs(t, app, o, newProcessRequestsCaller(t), "/?year=2026")
	if resp.Code != http.StatusOK {
		t.Fatalf("plain run got %d, want 200: %s", resp.Code, resp.Body.String())
	}
	recs := waitForSyncRuns(t, app, 1)
	if recs[0].GetBool("forced") {
		t.Error("a plain run must not be recorded as forced")
	}
}

func TestAdminForcedProcessRequestsRunsAndIsRecorded(t *testing.T) {
	app, o := setupProcessRequestsApp(t)
	admin := newProcessRequestsCaller(t)

	resp := callProcessRequestsAs(t, app, o, admin, "/?year=2026&force=true")
	if resp.Code != http.StatusOK {
		t.Fatalf("admin forced run got %d, want 200: %s", resp.Code, resp.Body.String())
	}
	recs := waitForSyncRuns(t, app, 1)
	if !recs[0].GetBool("forced") {
		t.Error("the sync_runs row of a forced run must carry forced=true")
	}
}
