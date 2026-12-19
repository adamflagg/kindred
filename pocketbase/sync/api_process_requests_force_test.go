package sync

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
)

// A forced rebuild deletes and re-reads every answer in scope, undoing staff corrections on
// them, so it is an admin act (owner ruling 2026-12-18): the debug screen is the only
// intended door, and the route used to take it from anyone holding bunking.manage.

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
		// A refusal is an ApiError the router turns into the response; mirror that here.
		var apiErr *router.ApiError
		if !errors.As(err, &apiErr) {
			t.Fatalf("handler returned error: %v", err)
		}
		rec.WriteHeader(apiErr.Status)
		_, _ = rec.WriteString(apiErr.Message)
	}
	return rec
}

func newProcessRequestsCaller(t *testing.T, isAdmin bool) *core.Record {
	t.Helper()
	u := core.NewRecord(core.NewAuthCollection("users"))
	u.Set("is_admin", isAdmin)
	u.Set("cached_permissions", []string{"bunking.manage"})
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

func TestForcedProcessRequestsRefusesANonAdmin(t *testing.T) {
	app, o := setupProcessRequestsApp(t)
	user := newProcessRequestsCaller(t, false)

	for _, q := range []string{"?year=2026&force=true", "?year=2026&force=1"} {
		resp := callProcessRequestsAs(t, app, o, user, "/"+q)
		if resp.Code != http.StatusForbidden {
			t.Fatalf("%s: non-admin forced run got %d, want 403: %s", q, resp.Code, resp.Body.String())
		}
		if !strings.Contains(resp.Body.String(), "administrator") {
			t.Errorf("%s: the refusal should say plainly who may force, got %s", q, resp.Body.String())
		}
	}
	if o.IsRunning("process_requests") {
		t.Error("a refused forced run must not start anything")
	}
}

func TestPlainProcessRequestsStillOpenToANonAdmin(t *testing.T) {
	app, o := setupProcessRequestsApp(t)
	user := newProcessRequestsCaller(t, false)

	resp := callProcessRequestsAs(t, app, o, user, "/?year=2026")
	if resp.Code != http.StatusOK {
		t.Fatalf("non-admin plain run got %d, want 200: %s", resp.Code, resp.Body.String())
	}
	recs := waitForSyncRuns(t, app, 1)
	if recs[0].GetBool("forced") {
		t.Error("a plain run must not be recorded as forced")
	}
}

func TestAdminForcedProcessRequestsRunsAndIsRecorded(t *testing.T) {
	app, o := setupProcessRequestsApp(t)
	admin := newProcessRequestsCaller(t, true)

	resp := callProcessRequestsAs(t, app, o, admin, "/?year=2026&force=true")
	if resp.Code != http.StatusOK {
		t.Fatalf("admin forced run got %d, want 200: %s", resp.Code, resp.Body.String())
	}
	recs := waitForSyncRuns(t, app, 1)
	if !recs[0].GetBool("forced") {
		t.Error("the sync_runs row of a forced run must carry forced=true")
	}
}
