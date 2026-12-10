package rbac

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/auth"
	"golang.org/x/crypto/bcrypt"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// newAuthTestApp builds its schema once per test binary and hands each test a
// clone (testapp.FromTemplate), then wires RegisterHooks on the clone, as it
// always did after its last save. That is only lossless if the clone holds what
// the old per-test build did: testapp.NewTestApp(), the mock IdP the users
// collection names, the schema, then RegisterHooks. This compares the two
// collection by collection, field by field, index by index and row by row.
//
// Not parallel: newAuthTestApp sets ADMIN_GROUP_NAME with t.Setenv.
func TestAuthFixtureTemplateMatchesAPerTestBuild(t *testing.T) {
	t.Setenv("ADMIN_GROUP_NAME", testAdminGroup)
	direct, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(direct.Cleanup)
	useMockIDP(t, &auth.AuthUser{Id: "unused"})
	buildAuthTestAppSchema(t, direct)
	RegisterHooks(direct)

	clone := newAuthTestApp(t, testAdminGroup)
	t.Cleanup(clone.Cleanup)
	testapp.RequireSameDB(t, direct, clone)
}

// Every test still seeds its own users and superuser; they are only cheaper to
// hash. Not parallel: newAuthTestApp sets ADMIN_GROUP_NAME with t.Setenv.
func TestAuthFixtureSeedsPasswordsAtBcryptMinCost(t *testing.T) {
	app := newAuthTestApp(t, testAdminGroup)
	t.Cleanup(app.Cleanup)
	requireHashedAtMinCost(t, app, createUser(t, app, "cost-check@example.com", false, nil))
	requireHashedAtMinCost(t, app, createSuperuser(t, app))
}

// requireHashedAtMinCost fails unless rec's stored password hash was made at
// bcrypt.MinCost: internal/testapp gives every auth collection in its base that
// cost, so seed users are cheap to hash. Production's cost is untouched.
func requireHashedAtMinCost(t *testing.T, app core.App, rec *core.Record) {
	t.Helper()
	fresh, err := app.FindRecordById(rec.Collection(), rec.Id)
	if err != nil {
		t.Fatalf("reload %s: %v", rec.Collection().Name, err)
	}
	cost, err := bcrypt.Cost([]byte(fresh.GetString(core.FieldNamePassword + ":hash")))
	if err != nil {
		t.Fatalf("%s: read hash cost: %v", rec.Collection().Name, err)
	}
	if cost != bcrypt.MinCost {
		t.Errorf("%s: seed password hashed at cost %d, want bcrypt.MinCost (%d)", rec.Collection().Name, cost, bcrypt.MinCost)
	}
}
