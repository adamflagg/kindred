package sync

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

func TestPermissionCheckExactMatch(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name      string
		perms     any
		check     string
		wantFound bool
	}{
		{
			name:      "exact match found",
			perms:     []any{"sync.run", "bunking.view"},
			check:     "sync.run",
			wantFound: true,
		},
		{
			name:      "no substring false positive",
			perms:     []any{"sync.run_extended"},
			check:     "sync.run",
			wantFound: false,
		},
		{
			name:      "empty permissions",
			perms:     []any{},
			check:     "sync.run",
			wantFound: false,
		},
		{
			name:      "nil permissions",
			perms:     nil,
			check:     "sync.run",
			wantFound: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			data, _ := json.Marshal(tt.perms)
			var permSlice []string
			_ = json.Unmarshal(data, &permSlice)
			got := slices.Contains(permSlice, tt.check)
			if got != tt.wantFound {
				t.Errorf("slices.Contains() = %v, want %v", got, tt.wantFound)
			}
		})
	}
}

// syncRoute is one method and path InitializeSyncService registers under /api/custom/sync/.
type syncRoute struct{ method, path string }

// allSyncRoutes reads every sync route out of api.go, so a new one is checked without being listed.
func allSyncRoutes(t *testing.T) []syncRoute {
	t.Helper()
	src, err := os.ReadFile("api.go")
	if err != nil {
		t.Fatal(err)
	}
	pattern := regexp.MustCompile(`e\.Router\.(\w+)\(\s*"(/api/custom/sync/[^"]+)"`)
	found := pattern.FindAllStringSubmatch(string(src), -1)
	routes := make([]syncRoute, 0, len(found))
	for _, m := range found {
		routes = append(routes, syncRoute{m[1], strings.Replace(m[2], "{id}", "none", 1)})
	}
	// Every call on the router but Bind registers a route: one written another way fails here
	// instead of going unchecked.
	calls := regexp.MustCompile(`e\.Router\.\w+\(`).FindAllString(string(src), -1)
	calls = slices.DeleteFunc(calls, func(call string) bool { return call == "e.Router.Bind(" })
	if len(routes) < 40 || len(routes) != len(calls) {
		t.Fatalf("read %d sync routes out of the %d api.go registers; the pattern misses some", len(routes), len(calls))
	}
	return routes
}

// Who may start, stop or queue a sync (owner ruling 280): administrators, and beside them only
// what a button outside Manage > Sync starts. Every route is sent through the router
// InitializeSyncService really registers, as each kind of user. ?year=1999 is a season no route
// takes, so a request that gets past its gate is refused with a 400 and starts nothing.
//
// Not parallel: t.Setenv.
func TestWhoMayStartAndStopSyncs(t *testing.T) {
	// A dev checkout answers 400 to an export that got past the gate, so none starts here.
	pinSheetsEnv(t, "", "")
	t.Setenv("CAMPMINDER_SEASON_ID", "2026")

	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.JSONField{Name: "cached_permissions"}, &core.BoolField{Name: "is_admin"})
	if err = app.Save(users); err != nil {
		t.Fatal(err)
	}
	superusers, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	pb := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: t.TempDir(), HideStartBanner: true})
	if err = InitializeSyncService(pb, &core.ServeEvent{App: app, Router: router}); err != nil {
		t.Fatal(err)
	}
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatal(err)
	}

	const (
		bunking     = "bunking"     // Bunking and housing
		exporter    = "exporter"    // Google Sheets export
		camperships = "camperships" // every Camperships permission
		service     = "service"     // the server's own account
	)
	aid := []string{
		"financial_aid.view", "financial_aid.casework", "financial_aid.grantors", "financial_aid.rules",
		"financial_aid.summary",
	}
	tokens := map[string]string{"signed out": ""}
	for name, perms := range map[string][]string{
		"no role": nil, bunking: {"bunking.manage"}, exporter: {"sheets.export"}, camperships: aid,
		"admin": nil, service: nil,
	} {
		user := core.NewRecord(users)
		if name == service {
			user = core.NewRecord(superusers)
		}
		user.SetEmail(strings.ReplaceAll(name, " ", "-") + "@example.com")
		user.SetRandomPassword()
		if name != service {
			user.Set("is_admin", name == "admin")
			user.Set("cached_permissions", perms)
		}
		if err = app.Save(user); err != nil {
			t.Fatalf("save %s: %v", name, err)
		}
		if tokens[name], err = user.NewAuthToken(); err != nil {
			t.Fatalf("token for %s: %v", name, err)
		}
	}
	send := func(who, method, target string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, http.NoBody)
		req.Header.Set("Authorization", tokens[who])
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// Who gets in beside an administrator. A route that is not here is an administrator's alone.
	alsoOpenTo := map[string]string{
		"/api/custom/sync/refresh-bunking":           bunking, // Refresh Bunking
		"/api/custom/sync/refresh-family-camp":       bunking, // Refresh Housing
		"/api/custom/sync/bunk_requests_upload":      bunking, // Upload Requests
		"/api/custom/sync/jotform-submissions":       bunking, // Refresh Jotform, and Pull now on Weekend Setup
		"/api/custom/sync/multi-workbook-export":     exporter,
		"/api/custom/sync/aid-google-form-responses": service, // Camperships' Pull now, through FastAPI
	}
	// Reads any signed-in person's page may make: a button follows its run through status.
	reads := map[string]bool{
		"/api/custom/sync/status": true, "/api/custom/sync/phases": true, "/api/custom/sync/years": true,
	}
	// These take no year and would really start, or call CampMinder, for somebody let in.
	startsForReal := map[string]bool{
		"/api/custom/sync/hourly": true, "/api/custom/sync/weekly": true, "/api/custom/sync/custom-values": true,
		"/api/custom/sync/test-connection": true,
	}

	seen := map[string]bool{}
	for _, r := range allSyncRoutes(t) {
		seen[r.path] = true
		target := r.path + "?year=1999"
		if rec := send("signed out", r.method, target); rec.Code != http.StatusUnauthorized {
			t.Errorf("signed out: %s %s = %d, want 401", r.method, r.path, rec.Code)
		}
		if reads[r.path] {
			continue
		}
		for _, who := range []string{"no role", bunking, exporter, camperships, service} {
			rec := send(who, r.method, target)
			if alsoOpenTo[r.path] == who {
				if rec.Code != http.StatusBadRequest {
					t.Errorf("%s: %s %s = %d %s, want past the gate", who, r.method, r.path, rec.Code, rec.Body)
				}
			} else if rec.Code != http.StatusForbidden {
				t.Errorf("%s: %s %s = %d %s, want 403", who, r.method, r.path, rec.Code, rec.Body)
			}
		}
		if !startsForReal[r.path] {
			if rec := send("admin", r.method, target); rec.Code == http.StatusForbidden || rec.Code < 400 {
				t.Errorf("admin: %s %s = %d %s, want past the gate", r.method, r.path, rec.Code, rec.Body)
			}
		}
	}
	for path := range alsoOpenTo {
		if !seen[path] {
			t.Errorf("%s is not a route of api.go", path)
		}
	}

	// Asked for by name, for the season the buttons take: the route decides, not the job.
	for _, target := range []string{
		"/api/custom/sync/run?year=2026&service=bunk_assignments",
		"/api/custom/sync/run?year=2024&service=all",
		"/api/custom/sync/run?year=2026&service=multi_workbook_export",
		"/api/custom/sync/process-requests?year=2026",
		"/api/custom/sync/process-requests?year=2026&force=true",
	} {
		rec := send(bunking, http.MethodPost, target)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "Only an administrator can") {
			t.Errorf("%s: POST %s = %d %s, want a plain 403", bunking, target, rec.Code, rec.Body)
		}
	}
	// Following a run stays open to everybody signed in.
	for _, who := range []string{"no role", bunking, camperships} {
		if rec := send(who, http.MethodGet, "/api/custom/sync/status?year=1999"); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d %s, want past the gate", who, rec.Code, rec.Body)
		}
	}
}
