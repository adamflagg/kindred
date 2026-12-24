package testapp_test

import (
	"go/ast"
	"go/token"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

// A test gated on KINDRED_PROD_SCHEMA_* skips wherever the variable is unset,
// which is everywhere but the CI steps that set it. One that no step names has
// never run and reports nothing, which is what happened to
// rbac.TestBootedSchemaHasLastSeenAndOverrides.
//
// It runs in the -race shards, which a new Go test file triggers through the
// `go` paths-filter and an edit to a ci.yml step triggers through goJobDef.

const bootedEnvPrefix = "KINDRED_PROD_SCHEMA_"

type ciStep struct {
	Name string            `yaml:"name"`
	Run  string            `yaml:"run"`
	Env  map[string]string `yaml:"env"`
}

// envGatedTests maps "<package dir>.<Test name>" to the KINDRED_PROD_SCHEMA_*
// variables it reads, itself or through helpers in the same package.
func envGatedTests(files []parsedFile) map[string][]string {
	reads := map[string]map[string]bool{} // "dir.func" -> variables
	calls := map[string][]string{}        // "dir.func" -> "dir.func" it names
	for _, pf := range files {
		if !strings.HasSuffix(pf.rel, "_test.go") {
			continue
		}
		dir := path.Dir(pf.rel)
		for _, decl := range pf.file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Recv != nil || fn.Body == nil {
				continue
			}
			key := dir + "." + fn.Name.Name
			reads[key] = map[string]bool{}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				if id, ok := call.Fun.(*ast.Ident); ok {
					calls[key] = append(calls[key], dir+"."+id.Name)
				}
				if isSel(call.Fun, "os", "Getenv") && len(call.Args) == 1 {
					if lit, ok := call.Args[0].(*ast.BasicLit); ok && lit.Kind == token.STRING {
						if v, err := strconv.Unquote(lit.Value); err == nil && strings.HasPrefix(v, bootedEnvPrefix) {
							reads[key][v] = true
						}
					}
				}
				return true
			})
		}
	}
	for changed := true; changed; {
		changed = false
		for caller, callees := range calls {
			for _, callee := range callees {
				for v := range reads[callee] {
					if !reads[caller][v] {
						reads[caller][v] = true
						changed = true
					}
				}
			}
		}
	}
	gated := map[string][]string{}
	for key, vars := range reads {
		name := key[strings.LastIndex(key, ".")+1:]
		if strings.HasPrefix(name, "Test") && len(vars) > 0 {
			gated[key] = slices.Sorted(maps.Keys(vars))
		}
	}
	return gated
}

// provenBy reports whether step sets every variable, names the test, and fails
// unless the test PASSED (`go test -run` exits 0 on a skip or no match).
func provenBy(step ciStep, test string, vars []string) bool {
	for _, v := range vars {
		if step.Env[v] == "" {
			return false
		}
	}
	return regexp.MustCompile(`\b`+test+`\b`).MatchString(step.Run) && strings.Contains(step.Run, "--- PASS: ")
}

func TestEveryBootedSchemaTestIsRunByCI(t *testing.T) {
	t.Parallel()
	root, err := moduleRoot()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(root, "..", ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var wf struct {
		Jobs map[string]struct {
			Steps []ciStep `yaml:"steps"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(raw, &wf); err != nil {
		t.Fatal(err)
	}
	gated := envGatedTests(parseModule(t))
	// One test that reads the variable itself and one that reaches it through a
	// helper, so a scanner that lost either cannot pass vacuously.
	for _, want := range []string{"rbac.TestBootedSchemaAuthRules", "rbac.TestBootedBatchSettings"} {
		if _, ok := gated[want]; !ok {
			t.Fatalf("scanner did not find %s among %d env-gated tests", want, len(gated))
		}
	}
	for _, key := range slices.Sorted(maps.Keys(gated)) {
		test := key[strings.LastIndex(key, ".")+1:]
		proven := false
		for _, job := range wf.Jobs {
			for _, step := range job.Steps {
				proven = proven || provenBy(step, test, gated[key])
			}
		}
		if !proven {
			t.Errorf("%s skips without %s, and no ci.yml step sets that, names it and requires a PASS",
				key, strings.Join(gated[key], " + "))
		}
	}
}
