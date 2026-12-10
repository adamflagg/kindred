package testapp_test

import (
	"go/parser"
	"go/token"
	"strings"
	"testing"
)

// parseFixture parses src as if it were a file at rel in the module.
func parseFixture(t *testing.T, rel, src string) parsedFile {
	t.Helper()
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, rel, src, 0)
	if err != nil {
		t.Fatalf("parse fixture: %v", err)
	}
	return parsedFile{rel: rel, file: f, fset: fset}
}

// fixture is a test file importing testing and, under each of names, the
// PocketBase tests package, followed by body.
func fixture(body string, names ...string) string {
	if len(names) == 0 {
		names = []string{"pbtests"}
	}
	var b strings.Builder
	b.WriteString("package x\n\nimport (\n\t\"testing\"\n")
	for _, n := range names {
		b.WriteString("\t" + n + " \"github.com/pocketbase/pocketbase/tests\"\n")
	}
	b.WriteString(")\n\nvar _ testing.TB\n\n")
	b.WriteString(body)
	return b.String()
}

const mkParam = "mk func(testing.TB) *pbtests.TestApp"

// The guard is only as good as the escapes it catches. Each fixture below is a
// way to reach PocketBase's demo data (or a per-test bootstrap) that the guard
// must flag, and the controls are the shapes it must leave alone.
func TestGuardCatchesEveryEscapeForm(t *testing.T) {
	t.Parallel()

	escapes := map[string]string{
		"aliased call":                  fixture(`func f() { _, _ = pbtests.NewTestApp() }`),
		"method value":                  fixture(`func f() { mk := pbtests.NewTestApp; _, _ = mk() }`),
		"method value in a package var": fixture(`var mk = pbtests.NewTestAppWithConfig`),
		"second alias of the same import": fixture(`var _ pbtests.TestApp
func f() { _, _ = other.NewTestApp() }`, "pbtests", "other"),
		"dot import": fixture(`func f() { _, _ = NewTestApp() }`, "."),
		"scenario without factory": fixture(`func f(t *testing.T) {
	s := pbtests.ApiScenario{Name: "x"}
	s.Test(t)
}`),
		"scenario in a slice": fixture(`func f(t *testing.T) {
	for _, s := range []pbtests.ApiScenario{{Name: "x"}} {
		s.Test(t)
	}
}`),
		"scenario pointer in a slice": fixture(`func f(t *testing.T) {
	for _, s := range []*pbtests.ApiScenario{{Name: "x"}} {
		s.Test(t)
	}
}`),
		"scenario in a map": fixture(`func f(t *testing.T) {
	for _, s := range map[string]pbtests.ApiScenario{"a": {Name: "x"}} {
		s.Test(t)
	}
}`),
		"factory keyed to nil": fixture(`func f(t *testing.T) {
	s := pbtests.ApiScenario{TestAppFactory: nil}
	s.Test(t)
}`),
		"factory set conditionally": fixture(`func f(t *testing.T, ok bool, ` + mkParam + `) {
	s := pbtests.ApiScenario{Name: "x"}
	if ok {
		s.TestAppFactory = mk
	}
	s.Test(t)
}`),
		"factory set in a switch case": fixture(`func f(t *testing.T, n int, ` + mkParam + `) {
	s := pbtests.ApiScenario{Name: "x"}
	switch n {
	case 1:
		s.TestAppFactory = mk
	}
	s.Test(t)
}`),
		"factory assigned nil": fixture(`func f(t *testing.T) {
	s := pbtests.ApiScenario{Name: "x"}
	s.TestAppFactory = nil
	s.Test(t)
}`),
		"second slice in a function that fills the first": fixture(`func f(t *testing.T, ` + mkParam + `) {
	a := []pbtests.ApiScenario{{Name: "a"}}
	for _, s := range a {
		s.TestAppFactory = mk
		s.Test(t)
	}
	b := []pbtests.ApiScenario{{Name: "b"}}
	for _, s := range b {
		s.Test(t)
	}
}`),
		"zero-value var": fixture(`func f(t *testing.T) {
	var s pbtests.ApiScenario
	s.Name = "x"
	s.Test(t)
}`),
		"new()":        fixture(`func f(t *testing.T) { s := new(pbtests.ApiScenario); s.Test(t) }`),
		"type alias":   fixture(`type scenario = pbtests.ApiScenario`),
		"defined type": fixture(`type scenario pbtests.ApiScenario`),
	}
	for name, src := range escapes {
		found, _ := violationsIn([]parsedFile{parseFixture(t, "fixture/x_test.go", src)})
		if len(found) == 0 {
			t.Errorf("%s: the guard let it through", name)
		}
	}

	controls := map[string]string{
		"factory keyed in the literal": fixture(`func f(t *testing.T, ` + mkParam + `) {
	s := pbtests.ApiScenario{Name: "x", TestAppFactory: mk}
	s.Test(t)
}`),
		"factory filled in the range loop": fixture(`func f(t *testing.T, ` + mkParam + `) {
	for _, s := range []pbtests.ApiScenario{{Name: "x"}} {
		s.TestAppFactory = mk
		s.Test(t)
	}
}`),
		"factory defaulted when nil": fixture(`func f(t *testing.T, ` + mkParam + `) {
	for _, s := range []pbtests.ApiScenario{{Name: "x"}} {
		if s.TestAppFactory == nil {
			s.TestAppFactory = mk
		}
		s.Test(t)
	}
}`),
		"zero-value var filled before Test": fixture(`func f(t *testing.T, ` + mkParam + `) {
	var s pbtests.ApiScenario
	s.TestAppFactory = mk
	s.Test(t)
}`),
		"package-level table filled in the test": fixture(`var scenarios = []pbtests.ApiScenario{{Name: "x"}}

func TestRoutes(t *testing.T, ` + mkParam + `) {
	for _, s := range scenarios {
		s.TestAppFactory = mk
		s.Test(t)
	}
}`),
		"types only": fixture(`func f() *pbtests.TestApp { return nil }`),
	}
	for name, src := range controls {
		if found, _ := violationsIn([]parsedFile{parseFixture(t, "fixture/x_test.go", src)}); len(found) != 0 {
			t.Errorf("%s: flagged a legitimate shape: %v", name, found)
		}
	}
}

// A non-test package that imports the helper hands it to every test binary
// that imports that package, and the TestMain census only reads _test.go
// files, so it would never see those binaries leak their base.
func TestGuardRefusesTheHelperOutsideTestFiles(t *testing.T) {
	t.Parallel()
	const src = "package p\n\nimport \"github.com/camp/kindred/pocketbase/internal/testapp\"\n\n" +
		"var _ = testapp.NewTestApp\n"
	support := parseFixture(t, "audit/audittest/audittest.go", src)
	if got := helperImportsOutsideTests([]parsedFile{support}); len(got) != 1 {
		t.Errorf("a non-test file importing internal/testapp: got %v, want one violation", got)
	}
	testFile := parseFixture(t, "audit/x_test.go", src)
	if got := helperImportsOutsideTests([]parsedFile{testFile}); len(got) != 0 {
		t.Errorf("a _test.go file importing internal/testapp was flagged: %v", got)
	}
}
