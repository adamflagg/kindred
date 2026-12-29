package testapp_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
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
const bootedDB = "clones the migration-booted database (KINDRED_PROD_SCHEMA_DB)"

var allowedDirectApps = map[string]string{
	// The !race migrated-schema harness: it bootstraps an empty dir and then
	// replays every pb_migrations/*.js through jsvm, so it is testing the real
	// migrations rather than a fixture. It runs only in the Migrations & Schema
	// Agreement job, without the race detector, and stays as it is.
	"main_anonymous_access_test.go:newTestAppMigratedFrom": "replays pb_migrations on an empty dir (!race)",

	// These clone the database the Migrations job's smoke test booted with the
	// real pb_migrations (KINDRED_PROD_SCHEMA_DB), so the schema under test is
	// production's. They skip everywhere else.
	"rbac/batch_booted_test.go:newBootedTestApp":              bootedDB,
	"sync/sweep_delete_unique_blank_test.go:newBootedSyncApp": bootedDB,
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
func moduleRoot() (string, error) {
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		return "", fmt.Errorf("abs: %w", err)
	}
	if _, err := os.Stat(filepath.Join(root, "go.mod")); err != nil {
		return "", fmt.Errorf("%s is not the pocketbase module root: %w", root, err)
	}
	return root, nil
}

var (
	moduleOnce  sync.Once
	moduleFiles []parsedFile
	moduleErr   error
)

// parseModule parses every .go file in the module except this package's own,
// once per test binary: several guards read it.
func parseModule(t *testing.T) []parsedFile {
	t.Helper()
	moduleOnce.Do(func() { moduleFiles, moduleErr = walkModule() })
	if moduleErr != nil {
		t.Fatal(moduleErr)
	}
	if len(moduleFiles) == 0 {
		t.Fatal("parsed no Go files -- the walk is broken, and this guard would pass vacuously")
	}
	return moduleFiles
}

func walkModule() ([]parsedFile, error) {
	root, err := moduleRoot()
	if err != nil {
		return nil, err
	}
	var files []parsedFile
	walkErr := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if rel == "." {
				return nil
			}
			name := d.Name()
			// testdata and nested modules are not this module's code; the go
			// tool ignores them too, and they may hold Go that does not parse.
			if strings.HasPrefix(name, ".") || name == "node_modules" || name == "testdata" ||
				name == "pb_data" || name == "pb_migrations" || name == "pb_hooks" || rel == helperDir {
				return filepath.SkipDir
			}
			if _, statErr := os.Stat(filepath.Join(path, "go.mod")); statErr == nil {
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
	if walkErr != nil {
		return nil, fmt.Errorf("walk %s: %w", root, walkErr)
	}
	return files, nil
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

// importNames is every local name a file gives path -- a file may import the
// same package twice under two names -- with "." for a dot import.
func importNames(f *ast.File, path string) []string {
	var names []string
	for _, spec := range f.Imports {
		p, err := strconv.Unquote(spec.Path.Value)
		if err != nil || p != path {
			continue
		}
		if spec.Name != nil {
			names = append(names, spec.Name.Name)
		} else {
			names = append(names, path[strings.LastIndex(path, "/")+1:])
		}
	}
	return names
}

func isNil(e ast.Expr) bool {
	id, ok := e.(*ast.Ident)
	return ok && id.Name == "nil"
}

// isBranch matches the statements whose bodies run only sometimes. The one
// exception is `if s.TestAppFactory == nil { s.TestAppFactory = f }`: either
// way the scenario ends up with a factory.
func isBranch(n ast.Node) bool {
	switch x := n.(type) {
	case *ast.IfStmt:
		return !isFactoryNilCheck(x.Cond)
	case *ast.SwitchStmt, *ast.TypeSwitchStmt, *ast.SelectStmt, *ast.CaseClause, *ast.CommClause:
		return true
	}
	return false
}

// isFactoryNilCheck matches `<x>.TestAppFactory == nil`, either way round.
func isFactoryNilCheck(cond ast.Expr) bool {
	bin, ok := cond.(*ast.BinaryExpr)
	if !ok || bin.Op != token.EQL {
		return false
	}
	isFactory := func(e ast.Expr) bool {
		sel, ok := e.(*ast.SelectorExpr)
		return ok && sel.Sel.Name == "TestAppFactory"
	}
	return (isFactory(bin.X) && isNil(bin.Y)) || (isNil(bin.X) && isFactory(bin.Y))
}

// setsFactory reports whether as assigns a non-nil value to some
// `<x>.TestAppFactory`.
func setsFactory(as *ast.AssignStmt) bool {
	for i, lhs := range as.Lhs {
		sel, ok := lhs.(*ast.SelectorExpr)
		if !ok || sel.Sel.Name != "TestAppFactory" {
			continue
		}
		if len(as.Rhs) == len(as.Lhs) && !isNil(as.Rhs[i]) {
			return true
		}
	}
	return false
}

// assignsTestAppFactory reports whether body sets `<x>.TestAppFactory = ...`
// UNCONDITIONALLY somewhere -- the loop pattern `for _, s := range scenarios {
// s.TestAppFactory = factory; s.Test(t) }` that fills the field after the
// literal. An assignment under an if, switch or select does not count: on the
// path that skips it, the scenario falls back to the demo data.
func assignsTestAppFactory(body ast.Node) bool {
	var stack []ast.Node
	found := false
	ast.Inspect(body, func(n ast.Node) bool {
		if found {
			return false
		}
		if n == nil {
			stack = stack[:len(stack)-1]
			return false
		}
		if as, ok := n.(*ast.AssignStmt); ok && setsFactory(as) && !slices.ContainsFunc(stack, isBranch) {
			found = true
			return false
		}
		stack = append(stack, n)
		return true
	})
	return found
}

// keysFactory reports whether lit sets TestAppFactory to something other than
// nil.
func keysFactory(lit *ast.CompositeLit) bool {
	for _, elt := range lit.Elts {
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			if id, ok := kv.Key.(*ast.Ident); ok && id.Name == "TestAppFactory" && !isNil(kv.Value) {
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

// scenarioSite is one place that makes an ApiScenario. table is the
// []tests.ApiScenario{...} or map[...]tests.ApiScenario{...} literal it is an
// element of, or nil.
type scenarioSite struct {
	node  ast.Node
	table *ast.CompositeLit
}

// scenarioSites returns every place in n that makes an ApiScenario: a
// composite literal (including the type-elided elements of a scenario slice or
// map literal), a new(tests.ApiScenario), and a zero-value
// `var s tests.ApiScenario`.
func scenarioSites(n ast.Node, pkg string) []scenarioSite {
	var sites []scenarioSite
	ast.Inspect(n, func(node ast.Node) bool {
		switch x := node.(type) {
		case *ast.CallExpr:
			if id, ok := x.Fun.(*ast.Ident); ok && id.Name == "new" && len(x.Args) == 1 && isScenarioType(x.Args[0], pkg) {
				sites = append(sites, scenarioSite{node: x})
			}
		case *ast.ValueSpec:
			if x.Type != nil && len(x.Values) == 0 && isScenarioType(x.Type, pkg) {
				sites = append(sites, scenarioSite{node: x})
			}
		case *ast.CompositeLit:
			if x.Type != nil && isScenarioType(x.Type, pkg) {
				sites = append(sites, scenarioSite{node: x})
				return true
			}
			var elem ast.Expr
			switch typ := x.Type.(type) {
			case *ast.ArrayType:
				elem = typ.Elt
			case *ast.MapType:
				elem = typ.Value
			}
			if elem == nil || !isScenarioType(elem, pkg) {
				return true
			}
			for _, e := range x.Elts {
				if kv, ok := e.(*ast.KeyValueExpr); ok {
					e = kv.Value
				}
				if u, ok := e.(*ast.UnaryExpr); ok && u.Op == token.AND {
					e = u.X
				}
				if inner, ok := e.(*ast.CompositeLit); ok && inner.Type == nil {
					sites = append(sites, scenarioSite{node: inner, table: x})
				}
			}
		}
		return true
	})
	return sites
}

// filledTables returns the scenario tables in f that some range loop fills:
// `for _, s := range <table> { s.TestAppFactory = factory; ... }`, where
// <table> is the literal itself or a variable assigned it anywhere in the file
// (a package-level table is usually filled by the test function that ranges
// it). A fill in one loop covers only the table that loop ranges.
func filledTables(f *ast.File) map[*ast.CompositeLit]bool {
	filledNames := map[string]bool{}
	filledLits := map[*ast.CompositeLit]bool{}
	names := map[*ast.CompositeLit]string{}
	bind := func(lhs []ast.Expr, rhs []ast.Expr) {
		if len(lhs) != len(rhs) {
			return
		}
		for i := range lhs {
			id, ok := lhs[i].(*ast.Ident)
			lit, isLit := rhs[i].(*ast.CompositeLit)
			if ok && isLit {
				names[lit] = id.Name
			}
		}
	}
	ast.Inspect(f, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.RangeStmt:
			if assignsTestAppFactory(x.Body) {
				switch r := x.X.(type) {
				case *ast.Ident:
					filledNames[r.Name] = true
				case *ast.CompositeLit:
					filledLits[r] = true
				}
			}
		case *ast.AssignStmt:
			bind(x.Lhs, x.Rhs)
		case *ast.ValueSpec:
			lhs := make([]ast.Expr, len(x.Names))
			for i, id := range x.Names {
				lhs[i] = id
			}
			bind(lhs, x.Values)
		}
		return true
	})
	filled := map[*ast.CompositeLit]bool{}
	for lit := range filledLits {
		filled[lit] = true
	}
	for lit, name := range names {
		if filledNames[name] {
			filled[lit] = true
		}
	}
	return filled
}

// helperImportsOutsideTests lists the non-test files that import this
// package. Only _test.go files may: the TestMain census reads _test.go files,
// so a support package handing the helper to other packages' tests would let
// their binaries build a base nothing removes.
func helperImportsOutsideTests(files []parsedFile) []string {
	var bad []string
	for _, pf := range files {
		if strings.HasSuffix(pf.rel, "_test.go") || len(importNames(pf.file, helperImport)) == 0 {
			continue
		}
		bad = append(bad, pf.rel)
	}
	sort.Strings(bad)
	return bad
}

// eachTopLevel visits each top-level declaration with its name, so a violation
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
	return violationsIn(parseModule(t))
}

// violationsIn is the guard itself, over already-parsed files, so
// guard_fixture_test.go can hold it to every escape form.
func violationsIn(files []parsedFile) (found []violation, allowedSeen map[string]bool) {
	allowedSeen = map[string]bool{}
	for _, pf := range files {
		for _, pkg := range importNames(pf.file, pbTestsImport) {
			if pkg == "." {
				found = append(found, violation{
					pos: pf.fset.Position(pf.file.Package).String(),
					what: "dot-imports " + pbTestsImport + ", which hides its NewTestApp and ApiScenario " +
						"from this guard -- import it by name",
				})
				continue
			}
			found = append(found, fileViolations(pf, pkg, allowedSeen)...)
		}
	}
	return found, allowedSeen
}

func fileViolations(pf parsedFile, pkg string, allowedSeen map[string]bool) (found []violation) {
	tables := filledTables(pf.file)
	eachTopLevel(pf.file, func(fn string, node ast.Node) {
		key := pf.rel + ":" + fn
		ast.Inspect(node, func(n ast.Node) bool {
			switch x := n.(type) {
			case *ast.SelectorExpr:
				// Calls and method values alike: `mk := tests.NewTestApp` is
				// the same app once it is called.
				for _, name := range []string{"NewTestApp", "NewTestAppWithConfig"} {
					if !isSel(x, pkg, name) {
						continue
					}
					if _, ok := allowedDirectApps[key]; ok {
						allowedSeen[key] = true
						continue
					}
					found = append(found, violation{
						pos:  pf.fset.Position(x.Pos()).String(),
						what: fmt.Sprintf("%s.%s in %s -- use testapp.%s", pkg, name, fnLabel(fn), name),
					})
				}
			case *ast.TypeSpec:
				if isScenarioType(x.Type, pkg) {
					found = append(found, violation{
						pos: pf.fset.Position(x.Pos()).String(),
						what: fmt.Sprintf("type %s renames %s.ApiScenario, which hides its literals from this "+
							"guard -- use %s.ApiScenario directly", x.Name.Name, pkg, pkg),
					})
				}
			}
			return true
		})

		fills := assignsTestAppFactory(node)
		for _, site := range scenarioSites(node, pkg) {
			if lit, ok := site.node.(*ast.CompositeLit); ok && keysFactory(lit) {
				continue
			}
			// An element of a table needs a loop that fills THAT table; a lone
			// scenario needs an unconditional fill somewhere in its function.
			if site.table != nil && tables[site.table] || site.table == nil && fills {
				continue
			}
			found = append(found, violation{
				pos: pf.fset.Position(site.node.Pos()).String(),
				what: fmt.Sprintf("%s.ApiScenario with no TestAppFactory in %s -- it falls back to "+
					"PocketBase's demo data; set TestAppFactory to a testapp-built app", pkg, fnLabel(fn)),
			})
		}
	})
	return found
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

	if bad := helperImportsOutsideTests(parseModule(t)); len(bad) > 0 {
		t.Errorf("%d non-test file(s) import internal/testapp; only _test.go files may, or the TestMain "+
			"census below cannot see which test binaries build a base:\n  %s", len(bad), strings.Join(bad, "\n  "))
	}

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
