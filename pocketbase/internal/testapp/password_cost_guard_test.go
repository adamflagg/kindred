package testapp_test

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

// This package gives every auth collection in the test base bcrypt.MinCost
// (testapp.go), so seed users are cheap to hash. That lower cost must never
// reach production. Two ways it could:
//
//   - a migration sets a password field's cost below bcrypt's default. The
//     guard below reads pb_migrations/*.js and pb_hooks/*.js for one.
//   - production code uses this package. TestEveryPackageUsingTheHelperRemovesItsBase
//     (guard_test.go) already fails on any non-test file importing it.
//
// A cost of 0 is PocketBase's "use bcrypt.DefaultCost", so it is allowed.

// jsCost matches a cost set in JS: `cost: 4`, `"cost": 4`, `field.cost = 4`.
var jsCost = regexp.MustCompile(`(?i)["']?\bcost["']?\s*[:=]\s*(\d+)`)

// lowCosts lists every cost in src that is set but below bcrypt.DefaultCost,
// as "<rel>:<line>: <match>".
func lowCosts(rel, src string) []string {
	var bad []string
	for i, line := range strings.Split(src, "\n") {
		for _, m := range jsCost.FindAllStringSubmatch(line, -1) {
			n, err := strconv.Atoi(m[1])
			if err != nil || (n != 0 && n < bcrypt.DefaultCost) {
				bad = append(bad, fmt.Sprintf("%s:%d: %s", rel, i+1, strings.TrimSpace(m[0])))
			}
		}
	}
	return bad
}

func TestNoMigrationLowersThePasswordCost(t *testing.T) {
	t.Parallel()
	root, err := moduleRoot()
	if err != nil {
		t.Fatal(err)
	}
	var bad []string
	scanned := 0
	for _, dir := range []string{"pb_migrations", "pb_hooks"} {
		paths, err := filepath.Glob(filepath.Join(root, dir, "*.js"))
		if err != nil {
			t.Fatalf("glob %s: %v", dir, err)
		}
		for _, path := range paths {
			src, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("read %s: %v", path, err)
			}
			rel, _ := filepath.Rel(root, path)
			bad = append(bad, lowCosts(filepath.ToSlash(rel), string(src))...)
			scanned++
		}
	}
	if scanned == 0 {
		t.Fatal("read no pb_migrations/*.js -- the scan is broken, and this guard would pass vacuously")
	}
	if len(bad) > 0 {
		t.Errorf("a password cost below bcrypt's default (%d) would weaken production hashes; "+
			"only the test base (internal/testapp) may lower it:\n  %s", bcrypt.DefaultCost, strings.Join(bad, "\n  "))
	}
}

func TestPasswordCostGuardCatchesEveryForm(t *testing.T) {
	t.Parallel()
	for _, src := range []string{
		`new PasswordField({ name: "password", cost: 4 })`,
		`{"name": "password", "type": "password", "cost": 4}`,
		`field.cost = 9`,
		`pw.Cost=5`,
	} {
		if got := lowCosts("pb_migrations/x.js", src); len(got) != 1 {
			t.Errorf("%s: got %v, want one violation", src, got)
		}
	}
	for _, src := range []string{
		`new PasswordField({ name: "password", cost: 0 })`,
		`{"cost": 10}`,
		`field.cost = 12`,
		`// the cost is real: a 400`,
	} {
		if got := lowCosts("pb_migrations/x.js", src); len(got) != 0 {
			t.Errorf("%s: flagged %v", src, got)
		}
	}
}
