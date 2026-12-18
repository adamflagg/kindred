package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/tests"
)

// Season record (#3236): the Finance role gains registration.manage, because the aid deadline now lives under
// Manage > Registration. These tests RUN the migration's up/down against a small hand-built roles schema (the
// full chain would cost ~200s under -race); what a fresh boot grants is proven by
// rbac.TestBootedRolesCarryFinancialAidGrants.

const registrationManage = "registration.manage"

// loadFinanceRegistrationManageMigration registers just this one migration file and returns it.
func loadFinanceRegistrationManageMigration(t *testing.T, app core.App) *core.Migration {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_finance_registration_manage.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_finance_registration_manage.js, got %v (err %v)", matches, err)
	}
	content, err := os.ReadFile(matches[0])
	if err != nil {
		t.Fatalf("read %s: %v", matches[0], err)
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

func newRolesApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("users collection: %v", err)
	}
	users.Fields.Add(&core.JSONField{Name: "cached_permissions"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	roles := core.NewBaseCollection("roles")
	roles.Fields.Add(&core.TextField{Name: "slug"}, &core.TextField{Name: "name"}, &core.JSONField{Name: "permissions"})
	if err := app.Save(roles); err != nil {
		t.Fatal(err)
	}
	userRoles := core.NewBaseCollection("user_roles")
	userRoles.Fields.Add(
		&core.RelationField{Name: "user", CollectionId: users.Id, MaxSelect: 1},
		&core.RelationField{Name: "role", CollectionId: roles.Id, MaxSelect: 1},
	)
	if err := app.Save(userRoles); err != nil {
		t.Fatal(err)
	}
	return app
}

func seedRole(t *testing.T, app core.App, slug string, perms []string) *core.Record {
	t.Helper()
	c, _ := app.FindCollectionByNameOrId("roles")
	r := core.NewRecord(c)
	r.Set("slug", slug)
	r.Set("name", slug)
	r.Set("permissions", perms)
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}
	return r
}

func rolePerms(t *testing.T, app core.App, slug string) []string {
	t.Helper()
	r, err := app.FindFirstRecordByFilter("roles", "slug = {:s}", map[string]any{"s": slug})
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	if err := json.Unmarshal([]byte(r.GetString("permissions")), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestFinanceRoleGainsRegistrationManage(t *testing.T) {
	t.Run("a finance role without it gains it, others unchanged and in order", func(t *testing.T) {
		app := newRolesApp(t)
		original := []string{"metrics.financial", "sheets.export", "financial_aid.view"}
		fin := seedRole(t, app, "finance", slices.Clone(original))
		other := seedRole(t, app, "registrar", []string{"metrics.geo"})
		users, _ := app.FindCollectionByNameOrId("users")
		userRoles, _ := app.FindCollectionByNameOrId("user_roles")
		u := core.NewRecord(users)
		u.SetEmail("holder@example.test")
		u.SetPassword("password12345")
		if err := app.Save(u); err != nil {
			t.Fatal(err)
		}
		for _, role := range []*core.Record{fin, other} {
			m := core.NewRecord(userRoles)
			m.Set("user", u.Id)
			m.Set("role", role.Id)
			if err := app.Save(m); err != nil {
				t.Fatal(err)
			}
		}

		mig := loadFinanceRegistrationManageMigration(t, app)
		if err := mig.Up(app); err != nil {
			t.Fatalf("up: %v", err)
		}

		want := append(slices.Clone(original), registrationManage)
		if got := rolePerms(t, app, "finance"); !slices.Equal(got, want) {
			t.Errorf("finance = %v, want %v", got, want)
		}
		if got := rolePerms(t, app, "registrar"); !slices.Equal(got, []string{"metrics.geo"}) {
			t.Errorf("registrar must be untouched, got %v", got)
		}
		fresh, _ := app.FindRecordById("users", u.Id)
		var cached []string
		if err := json.Unmarshal([]byte(fresh.GetString("cached_permissions")), &cached); err != nil {
			t.Fatal(err)
		}
		for _, p := range append(slices.Clone(original), registrationManage, "metrics.geo") {
			if !slices.Contains(cached, p) {
				t.Errorf("holder's cached_permissions lacks %s (has %v)", p, cached)
			}
		}
	})

	t.Run("a finance role that already has it is unchanged", func(t *testing.T) {
		app := newRolesApp(t)
		original := []string{"metrics.financial", registrationManage, "sheets.export"}
		seedRole(t, app, "finance", slices.Clone(original))
		if err := loadFinanceRegistrationManageMigration(t, app).Up(app); err != nil {
			t.Fatalf("up: %v", err)
		}
		if got := rolePerms(t, app, "finance"); !slices.Equal(got, original) {
			t.Errorf("finance = %v, want unchanged %v", got, original)
		}
	})

	t.Run("no finance role: does nothing, does not error, creates nothing", func(t *testing.T) {
		app := newRolesApp(t)
		seedRole(t, app, "registrar", []string{"metrics.geo"})
		if err := loadFinanceRegistrationManageMigration(t, app).Up(app); err != nil {
			t.Fatalf("up: %v", err)
		}
		n, err := app.CountRecords("roles")
		if err != nil || n != 1 {
			t.Errorf("roles count = %d (err %v), want 1", n, err)
		}
	})

	t.Run("down is a no-op", func(t *testing.T) {
		app := newRolesApp(t)
		seedRole(t, app, "finance", []string{"metrics.financial", registrationManage})
		if err := loadFinanceRegistrationManageMigration(t, app).Down(app); err != nil {
			t.Fatalf("down: %v", err)
		}
		if got := rolePerms(t, app, "finance"); !slices.Contains(got, registrationManage) {
			t.Errorf("down must not revoke: %v", got)
		}
	})
}
