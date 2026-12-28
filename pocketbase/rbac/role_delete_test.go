package rbac

import (
	"database/sql"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/audit/audittest"
)

// newRoleDeleteApp is newUserRolesBoundsApp with what production's schema says
// about deleting a role: admins only, and the links to it go with it.
// TestBootedSchemaDeletesARoleWithItsLinks holds the real schema to the same.
func newRoleDeleteApp(t testing.TB) *tests.TestApp {
	t.Helper()
	app := newUserRolesBoundsApp(t)
	setRule(t, app, "roles", func(c *core.Collection) {
		c.CreateRule = types.Pointer(adminOnlyRule)
		c.DeleteRule = types.Pointer(adminOnlyRule)
	})
	setRule(t, app, "user_roles", func(c *core.Collection) {
		role, ok := c.Fields.GetByName("role").(*core.RelationField)
		if !ok {
			t.Fatal("user_roles.role is not a relation")
		}
		role.CascadeDelete = true
	})
	return app
}

func permissionsOf(t testing.TB, app core.App, userID string) []string {
	t.Helper()
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user %s: %v", userID, err)
	}
	return cachedPermissions(t, user)
}

// TestDeletingARole: who loses what when a role goes. Every role can be deleted
// from the Users page, so the server is what keeps it safe.
func TestDeletingARole(t *testing.T) {
	headers := map[string]string{}
	as := func(id string) func(testing.TB, *tests.TestApp, *core.ServeEvent) {
		return func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
			clear(headers)
			user, err := app.FindRecordById("users", id)
			if err != nil {
				t.Fatalf("find %s: %v", id, err)
			}
			token, err := user.NewAuthToken()
			if err != nil {
				t.Fatalf("auth token: %v", err)
			}
			headers["Authorization"] = token
		}
	}
	untouched := func(t testing.TB, app *tests.TestApp, _ *http.Response) {
		if _, err := app.FindRecordById("roles", urRoleBunking); err != nil {
			t.Errorf("the role is gone: %v", err)
		}
		if got := permissionsOf(t, app, urTargetID); !slices.Contains(got, "bunking.manage") {
			t.Errorf("target = %v, want bunking.manage kept", got)
		}
	}

	scenarios := []tests.ApiScenario{
		{
			Name: "its holders lose at once what only it gave them", Method: http.MethodDelete,
			URL:            "/api/collections/roles/records/" + urRoleBunking,
			TestAppFactory: func(t testing.TB) *tests.TestApp { return newRoleDeleteApp(t) },
			BeforeTestFunc: as(urAdminID), Headers: headers, ExpectedStatus: 204,
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				want := []string{"registration.manage", "users.manage"}
				if got := permissionsOf(t, app, urTargetID); !slices.Equal(got, want) {
					t.Errorf("target = %v, want %v: the other role still gives those", got, want)
				}
				if got := permissionsOf(t, app, urManagerID); !slices.Equal(got, want) {
					t.Errorf("manager, who never held it = %v, want %v", got, want)
				}
				links := []string{urManagerID + "->" + urRoleUsers, urTargetID + "->" + urRoleUsers}
				if got := userRoleLinks(t, app); !slices.Equal(got, links) {
					t.Errorf("links = %v, want %v", got, links)
				}
				if rows := audittest.RowsOfType(t, app, audit.TypeRoles); len(rows) != 1 || len(audittest.Rows(t, app)) != 1 {
					t.Errorf("want one Roles row and nothing else, got %d of %d", len(rows), len(audittest.Rows(t, app)))
				}
			},
		},
		{
			Name: "a permission another role gives too stays", Method: http.MethodDelete,
			URL: "/api/collections/roles/records/" + urRoleRegistrar,
			TestAppFactory: func(t testing.TB) *tests.TestApp {
				app := newRoleDeleteApp(t)
				links, err := app.FindCollectionByNameOrId("user_roles")
				if err != nil {
					t.Fatalf("find user_roles: %v", err)
				}
				link := core.NewRecord(links)
				link.Set("user", urTargetID)
				link.Set("role", urRoleRegistrar)
				mustSave(t, app, link)
				return app
			},
			BeforeTestFunc: as(urAdminID), Headers: headers, ExpectedStatus: 204,
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				want := []string{"bunking.manage", "registration.manage", "users.manage"}
				if got := permissionsOf(t, app, urTargetID); !slices.Equal(got, want) {
					t.Errorf("target = %v, want %v", got, want)
				}
			},
		},
		{
			Name: "somebody who may assign roles may not delete one", Method: http.MethodDelete,
			URL:            "/api/collections/roles/records/" + urRoleBunking,
			TestAppFactory: func(t testing.TB) *tests.TestApp { return newRoleDeleteApp(t) },
			BeforeTestFunc: as(urManagerID), Headers: headers,
			ExpectedStatus: 404, ExpectedContent: []string{`"status":404`},
			AfterTestFunc: untouched,
		},
		{
			// Admin is not a role: it comes from the Pocket ID admin group. So with
			// every role gone an admin can still make new ones.
			Name: "with every role gone an admin is still an admin, and makes a new role", Method: http.MethodPost,
			URL:  "/api/collections/roles/records",
			Body: strings.NewReader(`{"name":"Office Staff","permissions":["bunking.manage"]}`),
			TestAppFactory: func(t testing.TB) *tests.TestApp {
				app := newRoleDeleteApp(t)
				roles, err := app.FindAllRecords("roles")
				if err != nil {
					t.Fatalf("read roles: %v", err)
				}
				for _, role := range roles {
					if err := app.Delete(role); err != nil {
						t.Fatalf("delete %s: %v", role.Id, err)
					}
				}
				return app
			},
			BeforeTestFunc: as(urAdminID), Headers: headers,
			ExpectedStatus: 200, ExpectedContent: []string{`"name":"Office Staff"`},
			AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
				admin, err := app.FindRecordById("users", urAdminID)
				if err != nil || !admin.GetBool("is_admin") {
					t.Errorf("admin is_admin = false (err %v), want true", err)
				}
				for _, id := range []string{urManagerID, urTargetID} {
					if got := permissionsOf(t, app, id); len(got) != 0 {
						t.Errorf("%s = %v, want no permissions left", id, got)
					}
				}
			},
		},
	}
	for i := range scenarios {
		scenarios[i].Test(t)
	}
}

// TestBootedSchemaDeletesARoleWithItsLinks runs in CI's Migrations & Schema
// Agreement job against the migrated database: a link left behind by a deleted
// role would keep its holder's permissions until something else recomputed them.
func TestBootedSchemaDeletesARoleWithItsLinks(t *testing.T) {
	dbPath := os.Getenv("KINDRED_PROD_SCHEMA_DB")
	if dbPath == "" {
		t.Skip("KINDRED_PROD_SCHEMA_DB not set -- runs in CI's Migrations & Schema Agreement job")
	}
	if !filepath.IsAbs(dbPath) {
		t.Fatalf("KINDRED_PROD_SCHEMA_DB=%q must be absolute", dbPath)
	}
	db, err := dbx.Open("sqlite", dbPath+"?_pragma=query_only(true)")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	var deleteRule sql.NullString
	if err := db.NewQuery("SELECT deleteRule FROM _collections WHERE name = 'roles'").Row(&deleteRule); err != nil {
		t.Fatalf("read the roles rules: %v", err)
	}
	if deleteRule.String != adminOnlyRule {
		t.Errorf("roles.deleteRule = %q, want %q", deleteRule.String, adminOnlyRule)
	}
	var cascade bool
	err = db.NewQuery(`SELECT json_extract(f.value, '$.cascadeDelete') FROM _collections c, json_each(c.fields) f
		WHERE c.name = 'user_roles' AND json_extract(f.value, '$.name') = 'role'`).Row(&cascade)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("read user_roles.role: %v", err)
	}
	if !cascade {
		t.Error("user_roles.role.cascadeDelete = false, want true")
	}
}
