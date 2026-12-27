package sync

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

// TestSuperuserDoorIsOnlyOnThePullRoute pins the narrowed bypass FastAPI's Pull now relies on.
// FastAPI calls the pull route as PocketBase's superuser after gating the person on
// financial_aid.casework; a superuser has neither is_admin nor cached_permissions. Only
// requirePermissionOrSuperuser admits it; RequirePermission (every other gated route) refuses
// it exactly as on main. Non-superuser behavior is the same on both.
func TestSuperuserDoorIsOnlyOnThePullRoute(t *testing.T) {
	t.Parallel()
	newEvent := func(collection string) *core.RequestEvent {
		e := &core.RequestEvent{}
		e.Auth = core.NewRecord(core.NewAuthCollection(collection))
		return e
	}
	admin := newEvent("users")
	admin.Auth.Set("is_admin", true)
	withPerm := newEvent("users")
	withPerm.Auth.Set("cached_permissions", []string{"bunking.manage"})

	cases := []struct {
		name    string
		wrap    func(string, func(*core.RequestEvent) error) func(*core.RequestEvent) error
		event   *core.RequestEvent
		wantRun bool
	}{
		{"pull route: superuser runs", requirePermissionOrSuperuser, newEvent(core.CollectionNameSuperusers), true},
		{"other route: superuser refused", RequirePermission, newEvent(core.CollectionNameSuperusers), false},
		{"pull route: user without permission refused", requirePermissionOrSuperuser, newEvent("users"), false},
		{"pull route: no auth refused", requirePermissionOrSuperuser, &core.RequestEvent{}, false},
		{"pull route: admin runs", requirePermissionOrSuperuser, admin, true},
		{"pull route: permitted user runs", requirePermissionOrSuperuser, withPerm, true},
		{"other route: admin runs", RequirePermission, admin, true},
		{"other route: permitted user runs", RequirePermission, withPerm, true},
		{"other route: user without permission refused", RequirePermission, newEvent("users"), false},
		{"other route: no auth refused", RequirePermission, &core.RequestEvent{}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ran := false
			err := tc.wrap("bunking.manage", func(*core.RequestEvent) error { ran = true; return nil })(tc.event)
			if ran != tc.wantRun || (err == nil) != tc.wantRun {
				t.Fatalf("ran=%v err=%v, want run=%v", ran, err, tc.wantRun)
			}
		})
	}
}

// Naming the export in Run Sync or Run Phase starts the run its own route starts, so it takes the
// same permission on top of the route's (kindred#2836). Sent through the routes
// InitializeSyncService really registers.
//
// Not parallel: t.Setenv.
func TestNamingTheExportTakesTheExportPermission(t *testing.T) {
	// A dev checkout answers 400 to an export that got past the permission, so none starts here.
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

	tokens := map[string]string{}
	for name, perms := range map[string][]string{
		"bunking": {"bunking.manage"}, "exporter": {"sheets.export"}, "both": {"bunking.manage", "sheets.export"},
		"admin": nil,
	} {
		user := core.NewRecord(users)
		user.SetEmail(name + "@example.com")
		user.SetRandomPassword()
		user.Set("is_admin", name == "admin")
		user.Set("cached_permissions", perms)
		if err = app.Save(user); err != nil {
			t.Fatalf("save %s: %v", name, err)
		}
		if tokens[name], err = user.NewAuthToken(); err != nil {
			t.Fatalf("token for %s: %v", name, err)
		}
	}

	const (
		runExport   = "/api/custom/sync/run?year=2026&service=multi_workbook_export"
		phaseExport = "/api/custom/sync/run-phase?year=2026&phase=export"
	)
	for _, c := range []struct {
		who, target string
		want        int
		says        string
	}{
		{"bunking", runExport, http.StatusForbidden, "sheets.export"},
		{"bunking", phaseExport, http.StatusForbidden, "sheets.export"},
		{"exporter", runExport, http.StatusForbidden, "bunking.manage"},
		{"exporter", phaseExport, http.StatusForbidden, "bunking.manage"},
		{"both", runExport, http.StatusBadRequest, "GOOGLE_SHEETS_ALLOW_DEV_EXPORT"},
		{"both", phaseExport, http.StatusBadRequest, "GOOGLE_SHEETS_ALLOW_DEV_EXPORT"},
		{"admin", runExport, http.StatusBadRequest, "GOOGLE_SHEETS_ALLOW_DEV_EXPORT"},
		{"admin", phaseExport, http.StatusBadRequest, "GOOGLE_SHEETS_ALLOW_DEV_EXPORT"},
		// Any other job or phase takes the route's permission alone. No year, so none starts.
		{"bunking", "/api/custom/sync/run?service=sessions", http.StatusBadRequest, errMissingYearParam},
		{"bunking", "/api/custom/sync/run", http.StatusBadRequest, errMissingYearParam},
		{"bunking", "/api/custom/sync/run-phase?phase=transform", http.StatusBadRequest, errMissingYearParam},
	} {
		req := httptest.NewRequest(http.MethodPost, c.target, http.NoBody)
		req.Header.Set("Authorization", tokens[c.who])
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != c.want || !strings.Contains(rec.Body.String(), c.says) {
			t.Errorf("%s POST %s = %d %s, want %d naming %q", c.who, c.target, rec.Code, rec.Body, c.want, c.says)
		}
	}
}
