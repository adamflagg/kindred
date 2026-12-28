package bunkrequests

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

func setupStaffEditableRequests(t testing.TB, app core.App) {
	t.Helper()
	setupStaffWritableRequests(t, app)
	col, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	col.CreateRule = types.Pointer(`@request.auth.id != ""`)
	col.DeleteRule = types.Pointer(`@request.auth.id != ""`)
	if err := app.Save(col); err != nil {
		t.Fatalf("open bunk_requests: %v", err)
	}
}

// The friend graph is drawn from the requests, and FastAPI keeps it for 15 minutes. The page asks for
// it again as soon as its save is answered, so FastAPI must have dropped it by then.
func TestAStaffSaveClearsTheFriendGraphsFirst(t *testing.T) {
	const (
		records = "/api/collections/bunk_requests/records"
		one     = records + "/" + movedRequestID
		created = "createdrequest1"
	)
	statusOf := func(app core.App, id string) string {
		r, err := app.FindRecordById("bunk_requests", id)
		if err != nil {
			return "gone"
		}
		return r.GetString("status")
	}
	for _, tc := range []struct {
		name, method, url, body string
		superuser               bool
		clearFails              bool
		id                      string
		want                    []string // the request's status in the database at each clear, and the reply
	}{
		{name: "staff approve", method: http.MethodPatch, url: one, id: movedRequestID,
			body: `{"status":"resolved"}`, want: []string{"resolved", "reply"}},
		{name: "staff add one", method: http.MethodPost, url: records, id: created,
			body: `{"id":"` + created + `","year":2025,"status":"pending"}`, want: []string{"pending", "reply"}},
		{name: "staff delete one", method: http.MethodDelete, url: one, id: movedRequestID, want: []string{"gone"}},
		{name: "FastAPI does not answer", method: http.MethodPatch, url: one, id: movedRequestID,
			body: `{"status":"resolved"}`, clearFails: true, want: []string{"resolved", "reply"}},
		// Process Requests writes thousands of rows as a superuser, and clears once when it ends.
		{name: "a service saves one", method: http.MethodPatch, url: one, id: movedRequestID,
			body: `{"status":"resolved"}`, superuser: true, want: []string{"reply"}},
	} {
		headers := map[string]string{}
		var got []string
		scenario := tests.ApiScenario{
			Name: tc.name, Method: tc.method, URL: tc.url, Body: strings.NewReader(tc.body), Headers: headers,
			TestAppFactory: func(t testing.TB) *tests.TestApp {
				app := testapp.FromTemplate(t, "setupStaffEditableRequests", setupStaffEditableRequests)
				wireHooks(app)
				clearFriendGraphs(app, func() error {
					got = append(got, statusOf(app, tc.id))
					if tc.clearFails {
						return errors.New("no answer")
					}
					return nil
				})
				app.OnRecordEnrich("bunk_requests").BindFunc(func(e *core.RecordEnrichEvent) error {
					got = append(got, "reply")
					return e.Next()
				})
				saveSetAsideRequest(t, app, map[string]any{})
				headers["Authorization"] = signIn(t, app, tc.superuser)
				return app
			},
			ExpectedStatus: http.StatusOK,
			AfterTestFunc: func(t testing.TB, _ *tests.TestApp, _ *http.Response) {
				if strings.Join(got, ",") != strings.Join(tc.want, ",") {
					t.Errorf("in order: %v, want %v", got, tc.want)
				}
			},
			ExpectedContent: []string{tc.id},
		}
		if tc.method == http.MethodDelete {
			scenario.ExpectedStatus, scenario.ExpectedContent = http.StatusNoContent, nil
		}
		scenario.Test(t)
	}
}

func TestTellFastAPINamesTheEdit(t *testing.T) {
	var asked string
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { asked = r.URL.String() }))
	defer server.Close()
	t.Setenv("API_URL", server.URL)

	if err := tellFastAPI(); err != nil {
		t.Fatal(err)
	}
	if want := "/api/internal/metrics/cache/invalidate?sync_type=bunk_request_edit"; asked != want {
		t.Errorf("asked %q, want %q", asked, want)
	}
}

// A bulk approve waits for the clear on every row, so an API that hangs must not hold each for long.
func TestTellFastAPIGivesUpSoon(t *testing.T) {
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer server.Close()
	defer close(release)
	t.Setenv("API_URL", server.URL)

	start := time.Now()
	if err := tellFastAPI(); err == nil {
		t.Error("no error from an API that never answered")
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Errorf("waited %v for an API that hangs, want about %v", took, clearWait)
	}
}
