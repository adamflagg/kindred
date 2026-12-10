package lodging

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The lodging fixtures build their schema once per test binary and hand each
// test a clone (testapp.FromTemplate); the integrity hooks are wired on the
// clone afterwards, by the same wireHooks call in the same place. That is only
// lossless if the clone holds what the old per-test build did. Each case builds
// it the old way -- testapp.NewTestApp(), the schema function, then wireHooks
// where the fixture wires them -- and compares collection by collection, field
// by field, index by index and row by row, so a row a hook wrote during setup
// would show up too.
func TestFixtureTemplatesMatchAPerTestBuild(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		key    string
		schema func(*testing.T, core.App)
		wire   bool
	}{
		{"setupCollections", "setupCollections", setupCollections, false},
		{"setupCollections+wireHooks", "setupCollections", setupCollections, true},
		{"setupRegistryCollections", "setupRegistryCollections", setupRegistryCollections, false},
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

			clone := testapp.FromTemplate(t, c.key, c.schema)
			t.Cleanup(clone.Cleanup)
			if c.wire {
				wireHooks(direct)
				wireHooks(clone)
			}
			testapp.RequireSameDB(t, direct, clone)
		})
	}
}
