package audit_test

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"golang.org/x/crypto/bcrypt"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/audit/audittest"
	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// newAppWith builds its schema once per test binary and hands each test a clone
// (testapp.FromTemplate), then registers the audit log on the clone with that
// test's Config, as it always did after its last save. That is only lossless if
// the clone holds what the old per-test build did: testapp.NewTestApp(), the
// schema, then audit.Register. This compares the two collection by collection,
// field by field, index by index and row by row.
func TestAppFixtureTemplateMatchesAPerTestBuild(t *testing.T) {
	t.Parallel()
	cfg := audit.Config{ServiceEmail: audittest.ServiceEmail}
	direct, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(direct.Cleanup)
	buildAppSchema(t, direct)
	audit.Register(direct, cfg)

	clone := newAppWith(t, cfg)
	t.Cleanup(clone.Cleanup)
	testapp.RequireSameDB(t, direct, clone)
}

// Every test still seeds its own users and superusers; they are only cheaper to
// hash.
func TestAppFixtureSeedsPasswordsAtBcryptMinCost(t *testing.T) {
	t.Parallel()
	app := newApp(t)
	t.Cleanup(app.Cleanup)
	requireHashedAtMinCost(t, app, createUser(t, app, "", staffEmail, "Jordan Lee", false, nil))
	requireHashedAtMinCost(t, app, createSuperuser(t, app, ownerEmail))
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
