package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"
)

// Season record (#3236): the aid deadline is a config row only FastAPI (a superuser) may write. These tests RUN the
// migration against a hand-built config collection that carries the rules production had, then drive real
// requests as non-superuser users. The RBAC hook guardConfigWrite is not registered here on purpose: the rules
// alone must refuse.

const (
	deadlineKey      = "aid_application_deadline"
	writerRule       = `@request.auth.is_admin = true || @request.auth.cached_permissions ~ "registration.manage"`
	configDeleteRule = `@request.auth.is_admin = true`
)

func loadConfigAidDeadlineRuleMigration(t *testing.T, app core.App) *core.Migration {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_config_aid_deadline_rule.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_config_aid_deadline_rule.js, got %v (err %v)", matches, err)
	}
	content, err := os.ReadFile(matches[0])
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, filepath.Base(matches[0])), content, 0o600); err != nil {
		t.Fatal(err)
	}
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: dir, HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register migration: %v", err)
	}
	items := core.AppMigrations.Items()
	if len(items) != 1 {
		t.Fatalf("want 1 registered migration, got %d", len(items))
	}
	return items[0]
}

// newConfigRuleApp: users with cached_permissions/is_admin, and a config collection with the pre-migration rules,
// the migration run over it, and one deadline row plus one ordinary registration row.
func newConfigRuleApp(t testing.TB, runUp func(core.App)) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.JSONField{Name: "cached_permissions"}, &core.BoolField{Name: "is_admin"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	authed := `@request.auth.id != ""`
	create, update, del := writerRule, writerRule, configDeleteRule
	config := core.NewBaseCollection("config")
	config.Fields.Add(
		&core.TextField{Name: "category"}, &core.TextField{Name: "subcategory"},
		&core.TextField{Name: "config_key"}, &core.JSONField{Name: "value"},
	)
	config.ListRule, config.ViewRule = &authed, &authed
	config.CreateRule, config.UpdateRule, config.DeleteRule = &create, &update, &del
	if err := app.Save(config); err != nil {
		t.Fatal(err)
	}
	runUp(app)
	for _, key := range []string{deadlineKey, "priority_reg_date"} {
		r := core.NewRecord(config)
		r.Set("category", "registration")
		r.Set("subcategory", "2027")
		r.Set("config_key", key)
		r.Set("value", "2027-03-01")
		if err := app.Save(r); err != nil { // an in-process save bypasses API rules, as the superuser does
			t.Fatal(err)
		}
	}
	return app
}

func configRow(t testing.TB, app core.App, key string) *core.Record {
	t.Helper()
	r, err := app.FindFirstRecordByFilter("config", "config_key = {:k}", map[string]any{"k": key})
	if err != nil {
		t.Fatalf("find %s: %v", key, err)
	}
	return r
}

func userToken(t testing.TB, app core.App, email string, admin bool, perms []string) string {
	t.Helper()
	users, _ := app.FindCollectionByNameOrId("users")
	u := core.NewRecord(users)
	u.SetEmail(email)
	u.SetPassword("password12345")
	u.Set("is_admin", admin)
	u.Set("cached_permissions", perms)
	if err := app.Save(u); err != nil {
		t.Fatal(err)
	}
	token, err := u.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func TestConfigAidDeadlineRowIsWrittenOnlyThroughTheAPI(t *testing.T) {
	up := func(app core.App) {
		if err := loadConfigAidDeadlineRuleMigration(t, app).Up(app); err != nil {
			t.Fatalf("up: %v", err)
		}
	}
	people := []struct {
		name  string
		admin bool
		perms []string
	}{
		{"registration.manage user", false, []string{"registration.manage"}},
		{"is_admin user", true, nil},
	}
	valueIs := func(key, want string) func(testing.TB, core.App) {
		return func(tb testing.TB, app core.App) {
			if got := configRow(tb, app, key).GetString("value"); got != want {
				tb.Errorf("%s value = %s, want %s", key, got, want)
			}
		}
	}
	rows := func(want int) func(testing.TB, core.App) {
		return func(tb testing.TB, app core.App) {
			if n, _ := app.CountRecords("config"); int(n) != want {
				tb.Errorf("config rows = %d, want %d", n, want)
			}
		}
	}
	const refused, ok = `"message"`, `"collectionName"`
	// Each step names the row it addresses by config_key (resolved once the app exists), or creates one.
	steps := []struct {
		name, method, key, body, content string
		status                           int
		check                            func(testing.TB, core.App)
	}{
		{"create the deadline row is refused", http.MethodPost, "",
			`{"category":"registration","subcategory":"2028","config_key":"` + deadlineKey + `","value":"2028-03-01"}`,
			refused, http.StatusBadRequest, rows(2)},
		{"create an ordinary registration row still works", http.MethodPost, "",
			`{"category":"registration","subcategory":"2028","config_key":"priority_reg_date","value":"2028-01-01"}`,
			ok, http.StatusOK, rows(3)},
		{"update the deadline row is refused", http.MethodPatch, deadlineKey, `{"value":"2030-01-01"}`,
			refused, http.StatusNotFound, valueIs(deadlineKey, `"2027-03-01"`)},
		{"renaming a row INTO the deadline key is refused", http.MethodPatch, "priority_reg_date",
			`{"config_key":"` + deadlineKey + `"}`, refused, http.StatusNotFound, valueIs("priority_reg_date", `"2027-03-01"`)},
		{"updating an ordinary registration row still works", http.MethodPatch, "priority_reg_date",
			`{"value":"2027-04-04"}`, ok, http.StatusOK, valueIs("priority_reg_date", `"2027-04-04"`)},
		{"deleting the deadline row is refused", http.MethodDelete, deadlineKey, "",
			refused, http.StatusNotFound, valueIs(deadlineKey, `"2027-03-01"`)},
	}
	for _, p := range people {
		headers := map[string]string{}
		factory := func(tb testing.TB) *tests.TestApp {
			app := newConfigRuleApp(tb, up)
			headers["Authorization"] = userToken(tb, app, "who@example.test", p.admin, p.perms)
			return app
		}
		for _, st := range steps {
			sc := &tests.ApiScenario{
				Name: p.name + ": " + st.name, Method: st.method, URL: "/api/collections/config/records",
				Headers: headers, TestAppFactory: factory, ExpectedStatus: st.status, ExpectedContent: []string{st.content},
			}
			if st.body != "" {
				sc.Body = strings.NewReader(st.body)
			}
			sc.BeforeTestFunc = func(tb testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
				if st.key != "" {
					sc.URL += "/" + configRow(tb, app, st.key).Id
				}
			}
			sc.AfterTestFunc = func(tb testing.TB, app *tests.TestApp, _ *http.Response) { st.check(tb, app) }
			sc.Test(t)
		}
	}
}

// down puts back exactly the rules production carried.
func TestConfigAidDeadlineRuleDownRestoresThePreviousRules(t *testing.T) {
	app := newConfigRuleApp(t, func(core.App) {})
	defer app.Cleanup()
	mig := loadConfigAidDeadlineRuleMigration(t, app)
	if err := mig.Up(app); err != nil {
		t.Fatal(err)
	}
	if err := mig.Down(app); err != nil {
		t.Fatal(err)
	}
	c, _ := app.FindCollectionByNameOrId("config")
	got := []string{*c.CreateRule, *c.UpdateRule, *c.DeleteRule}
	want := []string{writerRule, writerRule, configDeleteRule}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("rule %d = %q, want %q", i, got[i], want[i])
		}
	}
}
