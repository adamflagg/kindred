package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The sync fixtures build their schema once per test binary and hand each test
// a clone (testapp.FromTemplate). That is only lossless if a clone holds exactly
// what the old per-test builder produced: a fresh testapp.NewTestApp() with the
// same schema function run on it. None of these fixtures binds a hook, so
// building first and wiring afterwards is the order they always had, and
// FromTemplate refuses a schema function that binds one.
//
// Each case compares the two collection by collection, field by field, index
// by index, plus every row the build seeded (stranded's clean attendee
// sync_runs row among them).
func TestFixtureTemplatesMatchAPerTestBuild(t *testing.T) {
	t.Parallel()
	fromSetup := func(key string, setup func(*testing.T, core.App)) func(*testing.T) core.App {
		return func(t *testing.T) core.App {
			t.Helper()
			app := testapp.FromTemplate(t, key, setup)
			t.Cleanup(app.Cleanup)
			return app
		}
	}
	cases := []struct {
		name   string
		schema func(*testing.T, core.App)
		clone  func(*testing.T) core.App
	}{
		{"newSyncTestApp", buildSyncTestAppSchema, newSyncTestApp},
		{"newAidTestApp", buildAidTestAppSchema, newAidTestApp},
		{"newFamilyCampReplayTestApp", buildFamilyCampReplayTestAppSchema, newFamilyCampReplayTestApp},
		{"newFAApplicationsTestApp", buildFAApplicationsTestAppSchema, newFAApplicationsTestApp},
		{"cadenceTestApp", cadenceTestAppSchema, cadenceTestApp},
		{"newRetireTestApp", buildRetireTestAppSchema, newRetireTestApp},
		{"newSyncRunsApp", buildSyncRunsAppSchema, func(t *testing.T) core.App { return newSyncRunsApp(t) }},
		{"newPersonsTestApp", buildPersonsTestAppSchema, newPersonsTestApp},
		{"setupStrandedCollections", setupStrandedCollections,
			fromSetup("setupStrandedCollections", setupStrandedCollections)},
		{"setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections,
			fromSetup("setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)},
		{"setupReconcileCollections", setupReconcileCollections,
			fromSetup("setupReconcileCollections", setupReconcileCollections)},
		{"setupBunkAssignmentProtectionCollections", setupBunkAssignmentProtectionCollections,
			fromSetup("setupBunkAssignmentProtectionCollections", setupBunkAssignmentProtectionCollections)},
		{"setupBunkAssignmentSweepCollections", setupBunkAssignmentSweepCollections,
			fromSetup("setupBunkAssignmentSweepCollections", setupBunkAssignmentSweepCollections)},
		{"setupAttendeesReplayCollections", setupAttendeesReplayCollections,
			fromSetup("setupAttendeesReplayCollections", setupAttendeesReplayCollections)},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			direct, err := testapp.NewTestApp()
			if err != nil {
				t.Fatalf("NewTestApp: %v", err)
			}
			t.Cleanup(direct.Cleanup)
			c.schema(t, direct)

			testapp.RequireSameDB(t, direct, c.clone(t))
		})
	}
}
