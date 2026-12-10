package rbac

import (
	"testing"

	"github.com/pocketbase/pocketbase/tools/auth"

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
