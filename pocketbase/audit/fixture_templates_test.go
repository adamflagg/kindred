package audit_test

import (
	"testing"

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
