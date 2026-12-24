package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// Manage > Sheets is open to anyone holding sheets.export (Finance and Executive), so they must be
// able to read the export's workbook rows. PocketBase answers a failed list rule with 200 and no
// rows, which the tab showed as "No workbooks yet". A Family Camp roster workbook's row stays
// admin only: it links to a file with a narrower audience. These tests run every sheets_workbooks
// migration, in order, then ask as real users.

func sheetsWorkbooksMigrations(t *testing.T, app core.App) []*core.Migration {
	t.Helper()
	paths, err := filepath.Glob("pb_migrations/*_sheets_workbooks*.js") // sorted, so in number order
	if err != nil || len(paths) < 2 {
		t.Fatalf("sheets_workbooks migrations: %v (err %v)", paths, err)
	}
	dir := t.TempDir()
	for _, path := range paths {
		content, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, filepath.Base(path)), content, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: dir, HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register migrations: %v", err)
	}
	return core.AppMigrations.Items()
}

// newSheetsWorkbooksApp runs the migrations and seeds a globals, a season and a roster workbook.
func newSheetsWorkbooksApp(t *testing.T) (*tests.TestApp, []*core.Migration) {
	t.Helper()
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
	migrations := sheetsWorkbooksMigrations(t, app)
	for _, m := range migrations {
		if err = m.Up(app); err != nil {
			t.Fatalf("up %s: %v", m.File, err)
		}
	}
	workbooks, err := app.FindCollectionByNameOrId("sheets_workbooks")
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"globals", "year", "fc_roster"} {
		r := core.NewRecord(workbooks)
		r.Set("spreadsheet_id", "sheet-"+kind)
		r.Set("workbook_type", kind)
		r.Set("title", "Workbook "+kind)
		if kind != "globals" {
			r.Set("year", 2026)
		}
		if err := app.Save(r); err != nil {
			t.Fatalf("seed %s: %v", kind, err)
		}
	}
	return app, migrations
}

func workbookID(t *testing.T, app core.App, kind string) string {
	t.Helper()
	r, err := app.FindFirstRecordByFilter("sheets_workbooks", "workbook_type = {:k}", map[string]any{"k": kind})
	if err != nil {
		t.Fatalf("find %s: %v", kind, err)
	}
	return r.Id
}

func TestSheetsWorkbooksReadableWithSheetsExport(t *testing.T) {
	app, _ := newSheetsWorkbooksApp(t)
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatal(err)
	}
	send := func(token, method, path, body string) (code int, answer string) {
		req := httptest.NewRequest(method, "/api/collections/sheets_workbooks/records"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}

	callers := []struct {
		name  string
		admin bool
		perms []string
		sees  map[string]bool
	}{
		{"exporter", false, []string{"metrics.view", "sheets.export"}, map[string]bool{"globals": true, "year": true}},
		{"admin", true, nil, map[string]bool{"globals": true, "year": true, "fc_roster": true}},
		{"bunking", false, []string{"bunking.manage"}, map[string]bool{}},
	}
	for _, c := range callers {
		t.Run(c.name, func(t *testing.T) {
			token := userToken(t, app, c.name+"@example.com", c.admin, c.perms)
			code, list := send(token, http.MethodGet, "", "")
			if want := fmt.Sprintf(`"totalItems":%d`, len(c.sees)); code != http.StatusOK || !strings.Contains(list, want) {
				t.Errorf("list: %d %s, want 200 with %s", code, list, want)
			}
			for _, kind := range []string{"globals", "year", "fc_roster"} {
				if got := strings.Contains(list, `"sheet-`+kind+`"`); got != c.sees[kind] {
					t.Errorf("list shows the %s workbook = %v, want %v", kind, got, c.sees[kind])
				}
				code, _ := send(token, http.MethodGet, "/"+workbookID(t, app, kind), "")
				if got := code == http.StatusOK; got != c.sees[kind] {
					t.Errorf("view the %s workbook: %d, want readable = %v", kind, code, c.sees[kind])
				}
			}
			if c.admin {
				return
			}
			// Only the export and an admin write these rows.
			id := workbookID(t, app, "year")
			for _, w := range []struct{ method, path, body string }{
				{http.MethodPost, "", `{"spreadsheet_id":"x","workbook_type":"year","year":2025,"title":"x"}`},
				{http.MethodPatch, "/" + id, `{"title":"x"}`},
				{http.MethodDelete, "/" + id, ""},
			} {
				if code, _ := send(token, w.method, w.path, w.body); code < 400 {
					t.Errorf("%s was allowed (%d); writes stay admin only", w.method, code)
				}
			}
		})
	}
}

func TestSheetsWorkbooksReadRuleDownRestoresAdminOnly(t *testing.T) {
	app, migrations := newSheetsWorkbooksApp(t)
	if err := migrations[len(migrations)-1].Down(app); err != nil {
		t.Fatal(err)
	}
	workbooks, err := app.FindCollectionByNameOrId("sheets_workbooks")
	if err != nil {
		t.Fatal(err)
	}
	const adminOnly = "@request.auth.is_admin = true"
	for name, rule := range map[string]*string{"list": workbooks.ListRule, "view": workbooks.ViewRule} {
		if rule == nil || *rule != adminOnly {
			t.Errorf("%s rule after down = %v, want %q", name, rule, adminOnly)
		}
	}
}
