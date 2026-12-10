package testapp_test

import (
	"fmt"
	"go/ast"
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
// reach production. Three ways it could:
//
//   - a migration sets a password field's cost below bcrypt's default. The
//     first guard below reads pb_migrations/*.js and pb_hooks/*.js for one.
//   - production Go sets a password field's cost. The second guard fails on
//     any non-test file that names core.PasswordField and touches a Cost.
//   - production code uses this package. TestEveryPackageUsingTheHelperRemovesItsBase
//     (guard_test.go) already fails on any non-test file importing it.
//
// A cost of 0 is PocketBase's "use bcrypt.DefaultCost", so it is allowed.

// jsCost matches a cost set in JS to a number literal: `cost: 4`, `"cost": 4`,
// `field.cost = 4`, `field["cost"] = 4`, with the value on the same line or the
// next. A cost set from a variable or an expression is not matched.
var jsCost = regexp.MustCompile(`(?i)["']?\bcost["']?\]?\s*[:=]\s*(\d+)`)

// lowCosts lists every cost in src that is set but below bcrypt.DefaultCost,
// as "<rel>:<line>: <match>".
func lowCosts(rel, src string) []string {
	var bad []string
	for _, loc := range jsCost.FindAllStringSubmatchIndex(src, -1) {
		n, err := strconv.Atoi(src[loc[2]:loc[3]])
		if err != nil || (n != 0 && n < bcrypt.DefaultCost) {
			line := strings.Count(src[:loc[0]], "\n") + 1
			match := strings.Join(strings.Fields(src[loc[0]:loc[1]]), " ")
			bad = append(bad, fmt.Sprintf("%s:%d: %s", rel, line, match))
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
	scanned := map[string]int{}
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
			scanned[dir]++
		}
	}
	if scanned["pb_migrations"] == 0 {
		t.Fatal("read no pb_migrations/*.js -- the scan is broken, and this guard would pass vacuously")
	}
	if len(bad) > 0 {
		t.Errorf("a password cost below bcrypt's default (%d) would weaken production hashes; "+
			"only the test base (internal/testapp) may lower it. A `cost` that is not a password "+
			"field's (a fee, say) matches too: rename it rather than weaken jsCost.\n  %s",
			bcrypt.DefaultCost, strings.Join(bad, "\n  "))
	}
}

// TestNoProductionGoSetsThePasswordCost is the Go half: a non-test file that
// names core.PasswordField and touches a Cost (`pw.Cost = 4`,
// `&core.PasswordField{Cost: 4}`) fails. Only this package may set it, and
// parseModule skips this package.
func TestNoProductionGoSetsThePasswordCost(t *testing.T) {
	t.Parallel()
	var bad []string
	for _, pf := range parseModule(t) {
		if strings.HasSuffix(pf.rel, "_test.go") {
			continue
		}
		for _, pkg := range importNames(pf.file, "github.com/pocketbase/pocketbase/core") {
			namesField := false
			var costs []string
			ast.Inspect(pf.file, func(n ast.Node) bool {
				switch n := n.(type) {
				case *ast.SelectorExpr:
					if isSel(n, pkg, "PasswordField") {
						namesField = true
					}
					if n.Sel.Name == "Cost" {
						costs = append(costs, pf.fset.Position(n.Pos()).String())
					}
				case *ast.KeyValueExpr:
					if id, ok := n.Key.(*ast.Ident); ok && id.Name == "Cost" {
						costs = append(costs, pf.fset.Position(n.Pos()).String())
					}
				}
				return true
			})
			if namesField {
				bad = append(bad, costs...)
			}
		}
	}
	if len(bad) > 0 {
		t.Errorf("production Go touches a password field's Cost; only internal/testapp may:\n  %s",
			strings.Join(bad, "\n  "))
	}
}

func TestPasswordCostGuardCatchesEveryForm(t *testing.T) {
	t.Parallel()
	for _, src := range []string{
		`new PasswordField({ name: "password", cost: 4 })`,
		`{"name": "password", "type": "password", "cost": 4}`,
		`field.cost = 9`,
		`pw.Cost=5`,
		`field["cost"] = 4`,
		"new PasswordField({\n  cost:\n    4,\n})",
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
		`if (field.cost == 4) {}`,
	} {
		if got := lowCosts("pb_migrations/x.js", src); len(got) != 0 {
			t.Errorf("%s: flagged %v", src, got)
		}
	}
}
