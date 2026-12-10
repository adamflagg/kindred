package lodging

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// The lodging fixtures build their schema once per test binary and hand each
// test a clone (testapp.FromTemplate); the integrity hooks are wired on the
// clone afterwards, by the same wireHooks call in the same place. Neither schema
// function wired hooks before or between its saves (every old fixture called
// wireHooks after setupCollections), so no hook ever ran during a build. That is
// only lossless if the clone holds what the old per-test build did. Each case
// builds it the old way -- testapp.NewTestApp(), then the schema function -- and
// compares collection by collection, field by field, index by index and row by
// row.
func TestFixtureTemplatesMatchAPerTestBuild(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		key    string
		schema func(*testing.T, core.App)
	}{
		{"setupCollections", "setupCollections", setupCollections},
		{"setupRegistryCollections", "setupRegistryCollections", setupRegistryCollections},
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
			testapp.RequireSameDB(t, direct, clone)
		})
	}
}
