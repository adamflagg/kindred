package oidclogout_test

import (
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// TestMain removes the shared empty PocketBase data dir that
// internal/testapp builds once for this test binary.
func TestMain(m *testing.M) { testapp.Main(m) }
