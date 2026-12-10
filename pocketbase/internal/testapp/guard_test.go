package testapp_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// Every PocketBase test app in this module starts from the empty data dir this
// package builds once per test binary. Two older ways of getting one are what
// made the Go suite slow, and this guard keeps them from creeping back one test
// at a time:
//
//   - tests.NewTestApp() clones PocketBase's bundled DEMO data dir, which holds
//     three VIEW collections. PocketBase re-derives every view on every
//     collection save, so each fixture collection a Kindred test saves pays for
//     views no Kindred test reads. Under -race, newSyncTestApp took 3.7s on the
//     demo data and 0.9s on an empty dir.
//   - tests.NewTestAppWithConfig(core.BaseAppConfig{DataDir: t.TempDir()})
//     re-runs PocketBase's system migrations for every test.
//
// A tests.ApiScenario with no TestAppFactory is the same demo-data clone in
// disguise: ApiScenario.Test falls back to tests.NewTestApp().
//
// The tests below fail on any of these outside this package.

const (
	pbTestsImport = "github.com/pocketbase/pocketbase/tests"
	helperImport  = "github.com/camp/kindred/pocketbase/internal/testapp"
	helperDir     = "internal/testapp"
)

// allowedDirectApps names the functions still allowed to build an app
// directly, keyed "<file relative to pocketbase/>:<func>", with the reason.
// Same bar as serialGroups in main_test_parallelism_test.go: a line here is a
// real cost and needs a real reason.
var allowedDirectApps = map[string]string{
	// The !race migrated-schema harness: it bootstraps an empty dir and then
	// replays every pb_migrations/*.js through jsvm, so it is testing the real
	// migrations rather than a fixture. It runs only in the Migrations & Schema
	// Agreement job, without the race detector, and stays as it is.
	"main_anonymous_access_test.go:newMigratedTestApp": "applies the real pb_migrations to an empty dir (!race, Migrations job)",

	// These clone the database the Migrations job's smoke test booted with the
	// real pb_migrations (KINDRED_PROD_SCHEMA_DB), so the schema under test is
	// production's. They skip everywhere else.
	"rbac/batch_booted_test.go:newBootedTestApp":              "clones the migration-booted database (KINDRED_PROD_SCHEMA_DB)",
	"sync/sweep_delete_unique_blank_test.go:newBootedSyncApp": "clones the migration-booted database (KINDRED_PROD_SCHEMA_DB)",
}

type violation struct {
	pos  string
	what string
}

type parsedFile struct {
	rel  string
	file *ast.File
	fset *token.FileSet
}

// moduleRoot is pocketbase/, two levels up from this package.
func moduleRoot(t *testing.T) string {
	t.Helper()
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("abs: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "go.mod")); err != nil {
		t.Fatalf("%s is not the pocketbase module root: %v", root, err)
	}
	return root
}

// parseModule parses every .go file in the module except this package's own.
func parseModule(t *testing.T) []parsedFile {
	t.Helper()
	root := moduleRoot(t)
	var files []parsedFile
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			name := d.Name()
			if rel != "." && (strings.HasPrefix(name, ".") || name == "node_modules" ||
				name == "pb_data" || name == "pb_migrations" || name == "pb_hooks" || rel == helperDir) {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return fmt.Errorf("parse %s: %w", rel, err)
		}
		files = append(files, parsedFile{rel: rel, file: f, fset: fset})
		return nil
	})
	if err != nil {
		t.Fatalf("walk %s: %v", root, err)
	}
	if len(files) == 0 {
		t.Fatal("parsed no Go files -- the walk is broken, and this guard would pass vacuously")
	}
	return files
}

// importName is the local name a file uses for path, or "" if it does not
// import it.
func importName(f *ast.File, path string) string {
	for _, spec := range f.Imports {
		p, err := strconv.Unquote(spec.Path.Value)
		if err != nil || p != path {
			continue
		}
		if spec.Name != nil {
			return spec.Name.Name
		}
		return path[strings.LastIndex(path, "/")+1:]
	}
	return ""
}

func isSel(expr ast.Expr, pkg, name string) bool {
	sel, ok := expr.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	id, ok := sel.X.(*ast.Ident)
	return ok && id.Name == pkg && sel.Sel.Name == name
}

// assignsTestAppFactory reports whether body sets `<x>.TestAppFactory = ...`
// anywhere -- the loop pattern `for _, s := range scenarios { s.TestAppFactory
// = factory; s.Test(t) }` that fills the field after the literal.
func assignsTestAppFactory(body ast.Node) bool {
	found := false
	ast.Inspect(body, func(n ast.Node) bool {
		as, ok := n.(*ast.AssignStmt)
		if !ok {
			return !found
		}
		for _, lhs := range as.Lhs {
			if sel, ok := lhs.(*ast.SelectorExpr); ok && sel.Sel.Name == "TestAppFactory" {
				found = true
			}
		}
		return !found
	})
	return found
}

func hasKey(lit *ast.CompositeLit, key string) bool {
	for _, elt := range lit.Elts {
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			if id, ok := kv.Key.(*ast.Ident); ok && id.Name == key {
				return true
			}
		}
	}
	return false
}

// isScenarioType matches tests.ApiScenario and *tests.ApiScenario.
func isScenarioType(expr ast.Expr, pkg string) bool {
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	return isSel(expr, pkg, "ApiScenario")
}

// scenarioLiterals returns every ApiScenario composite literal in n, including
// the type-elided elements of a []tests.ApiScenario{...} or a
// map[...]tests.ApiScenario{...}.
func scenarioLiterals(n ast.Node, pkg string) []*ast.CompositeLit {
	var lits []*ast.CompositeLit
	ast.Inspect(n, func(node ast.Node) bool {
		lit, ok := node.(*ast.CompositeLit)
		if !ok {
			return true
		}
		if lit.Type != nil && isScenarioType(lit.Type, pkg) {
			lits = append(lits, lit)
			return true
		}
		var elem ast.Expr
		switch typ := lit.Type.(type) {
		case *ast.ArrayType:
			elem = typ.Elt
		case *ast.MapType:
			elem = typ.Value
		}
		if elem == nil || !isScenarioType(elem, pkg) {
			return true
		}
		for _, e := range lit.Elts {
			if kv, ok := e.(*ast.KeyValueExpr); ok {
				e = kv.Value
			}
			if u, ok := e.(*ast.UnaryExpr); ok && u.Op == token.AND {
				e = u.X
			}
			if inner, ok := e.(*ast.CompositeLit); ok && inner.Type == nil {
				lits = append(lits, inner)
			}
		}
		return true
	})
	return lits
}

// enclosingFuncs maps each top-level declaration to its name, so a violation
// can be matched against allowedDirectApps.
func eachTopLevel(f *ast.File, visit func(name string, node ast.Node)) {
	for _, decl := range f.Decls {
		switch d := decl.(type) {
		case *ast.FuncDecl:
			visit(d.Name.Name, d)
		case *ast.GenDecl:
			visit("", d)
		}
	}
}

func directAppViolations(t *testing.T) (found []violation, allowedSeen map[string]bool) {
	t.Helper()
	allowedSeen = map[string]bool{}
	for _, pf := range parseModule(t) {
		pkg := importName(pf.file, pbTestsImport)
		if pkg == "" {
			continue
		}
		eachTopLevel(pf.file, func(fn string, node ast.Node) {
			key := pf.rel + ":" + fn
			ast.Inspect(node, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				for _, name := range []string{"NewTestApp", "NewTestAppWithConfig"} {
					if !isSel(call.Fun, pkg, name) {
						continue
					}
					if _, ok := allowedDirectApps[key]; ok {
						allowedSeen[key] = true
						continue
					}
					found = append(found, violation{
						pos:  pf.fset.Position(call.Pos()).String(),
						what: fmt.Sprintf("%s.%s in %s -- use testapp.%s", pkg, name, fnLabel(fn), name),
					})
				}
				return true
			})

			fills := assignsTestAppFactory(node)
			for _, lit := range scenarioLiterals(node, pkg) {
				if hasKey(lit, "TestAppFactory") || fills {
					continue
				}
				found = append(found, violation{
					pos: pf.fset.Position(lit.Pos()).String(),
					what: fmt.Sprintf("%s.ApiScenario with no TestAppFactory in %s -- it falls back to "+
						"PocketBase's demo data; set TestAppFactory to a testapp-built app", pkg, fnLabel(fn)),
				})
			}
		})
	}
	return found, allowedSeen
}

func fnLabel(fn string) string {
	if fn == "" {
		return "a package-level declaration"
	}
	return fn
}

func report(t *testing.T, found []violation, header string) {
	t.Helper()
	if len(found) == 0 {
		return
	}
	lines := make([]string, len(found))
	for i, v := range found {
		lines[i] = v.pos + ": " + v.what
	}
	sort.Strings(lines)
	t.Errorf("%d %s:\n  %s", len(found), header, strings.Join(lines, "\n  "))
}

func TestNoTestAppBypassesTheSharedEmptyBase(t *testing.T) {
	t.Parallel()
	found, _ := directAppViolations(t)
	report(t, found, "PocketBase test app(s) built outside internal/testapp "+
		"(demo data or a per-test bootstrap; see this file's header)")
}

// A stale allowance is worse than none: it reads as "this function needs its
// own bootstrap" long after the function changed or went away.
func TestDirectAppAllowancesAreAllStillUsed(t *testing.T) {
	t.Parallel()
	_, seen := directAppViolations(t)
	var stale []string
	for key, reason := range allowedDirectApps {
		if !seen[key] {
			stale = append(stale, fmt.Sprintf("%s: no longer builds an app directly -- reason was %q", key, reason))
		}
	}
	sort.Strings(stale)
	if len(stale) > 0 {
		t.Errorf("%d stale entr(ies) in allowedDirectApps:\n  %s", len(stale), strings.Join(stale, "\n  "))
	}
}

// The shared base dir lives in os.TempDir() for the whole test binary, so only
// TestMain can remove it once every test is done. A package that uses the
// helper without testapp.Main leaves one data dir behind per `go test` run.
func TestEveryPackageUsingTheHelperRemovesItsBase(t *testing.T) {
	t.Parallel()

	users := map[string]string{} // dir -> first file importing the helper
	mains := map[string]bool{}   // dir -> has a TestMain that calls testapp.Main
	for _, pf := range parseModule(t) {
		if !strings.HasSuffix(pf.rel, "_test.go") {
			continue
		}
		dir := filepath.ToSlash(filepath.Dir(pf.rel))
		name := importName(pf.file, helperImport)
		if name == "" {
			continue
		}
		if _, ok := users[dir]; !ok {
			users[dir] = pf.rel
		}
		for _, decl := range pf.file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Recv != nil || fn.Name.Name != "TestMain" || fn.Body == nil {
				continue
			}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				if call, ok := n.(*ast.CallExpr); ok && isSel(call.Fun, name, "Main") {
					mains[dir] = true
				}
				return true
			})
		}
	}
	if len(users) == 0 {
		t.Fatal("no package imports internal/testapp -- the census is broken, and this guard would pass vacuously")
	}

	var missing []string
	for dir, file := range users {
		if !mains[dir] {
			missing = append(missing, fmt.Sprintf("%s (e.g. %s)", dir, file))
		}
	}
	sort.Strings(missing)
	if len(missing) > 0 {
		t.Errorf("%d package(s) use internal/testapp without `func TestMain(m *testing.M) { testapp.Main(m) }`:\n  %s",
			len(missing), strings.Join(missing, "\n  "))
	}
}
