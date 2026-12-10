package testapp

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// A template is one fixture's schema, built once per test binary on a clone of
// the empty base and then only ever copied.
type template struct {
	once  sync.Once
	build uintptr // the buildSchema it was built with, to refuse a reused key
	dir   string
	err   error
}

var (
	tplMu sync.Mutex
	tpls  = map[string]*template{}
)

// FromTemplate returns a private clone of the data dir that buildSchema built
// for key, ONCE per test binary. The caller owns the app and must Cleanup() it,
// as with NewTestApp.
//
// The template holds DB contents only: collections, fields, indexes, rules and
// any rows buildSchema saved. Hooks, routes and cron jobs live on an app
// instance, not in its data dir, so no clone ever inherits one. Each clone is a
// fresh *tests.TestApp, and the caller wires it -- RegisterHooks, wireHooks,
// audit.Register, t.Setenv -- after FromTemplate returns, exactly as it wired
// the app its old per-test builder returned.
//
// So buildSchema must do DB work and nothing else. FromTemplate checks the
// part it can see: a buildSchema that binds a hook or adds a cron job on the
// app fails the test, because that hook would fire during the build and then be
// missing from every clone. Converting a builder that registered hooks BEFORE
// or BETWEEN its saves is not a mechanical change; see pocketbase/CLAUDE.md.
// It cannot see the rest, so buildSchema must not do it either: in-memory
// app.Store() or unsaved app.Settings() changes reach no clone, and tb.Cleanup,
// tb.TempDir and tb.Setenv belong to whichever test ran the build and are undone
// when THAT test ends, while its clones live on.
//
// The build starts from a NewTestApp() clone of the base, the same app a
// per-test builder starts from, so it runs the same (system-only) migrations.
// It runs lazily, in the first test that asks for key, and t.Parallel callers of
// one key wait for that build. If the build fails, the test that ran it fails
// and so does every later caller of key. A build that calls tb.Errorf and
// carries on counts as failed too.
//
// A key names one fixture: reusing it with a different buildSchema fails. The
// check compares code pointers, so it cannot tell two instances of one closure
// literal apart: a closure capturing a per-test parameter under one key hands
// every caller the first caller's schema. Pass a named function.
func FromTemplate[T testing.TB](tb T, key string, buildSchema func(T, core.App)) *tests.TestApp {
	tb.Helper()
	fn := reflect.ValueOf(buildSchema).Pointer()

	tplMu.Lock()
	tpl, ok := tpls[key]
	if !ok {
		tpl = &template{build: fn}
		tpls[key] = tpl
	}
	tplMu.Unlock()
	if tpl.build != fn {
		tb.Fatalf("testapp: template key %q is reused with a different buildSchema; give each fixture its own key", key)
	}

	tpl.once.Do(func() {
		// Set before the build: a buildSchema that calls tb.Fatal exits this
		// func through runtime.Goexit, and once.Do still counts it as done.
		tpl.err = fmt.Errorf("testapp: template %q: its build did not finish in another test "+
			"(it failed or was skipped there)", key)
		tpl.dir, tpl.err = buildTemplate(tb, key, buildSchema)
	})
	if tpl.err != nil {
		tb.Fatalf("%v", tpl.err)
	}

	app, err := tests.NewTestAppWithConfig(core.BaseAppConfig{DataDir: tpl.dir, EncryptionEnv: "pb_test_env"})
	if err != nil {
		tb.Fatalf("testapp: clone template %q: %v", key, err)
	}
	return app
}

func buildTemplate[T testing.TB](tb T, key string, buildSchema func(T, core.App)) (dir string, err error) {
	app, err := NewTestApp()
	if err != nil {
		return "", err
	}
	defer func() {
		if dir == "" {
			app.Cleanup()
		}
	}()

	// The build starts from the app a per-test builder gets, so it ran the
	// same migrations -- unless core.AppMigrations was swapped while it was
	// made (newMigratedTestApp, root package). A per-test app made then is one
	// polluted test; a template would pollute every clone.
	applied, err := appliedMigrations(app)
	if err != nil {
		return "", fmt.Errorf("testapp: template %q: %w", key, err)
	}
	if !slices.Equal(applied, baseMigrations) {
		return "", fmt.Errorf("testapp: template %q: applied migrations %v, want exactly the empty base's %v "+
			"(was core.AppMigrations swapped while it was built?)", key, applied, baseMigrations)
	}

	failedBefore := tb.Failed()
	before := instanceState(app)
	buildSchema(tb, app)
	if !failedBefore && tb.Failed() {
		return "", fmt.Errorf("testapp: template %q: buildSchema reported a failure, so its half-built schema "+
			"is not used as the template", key)
	}
	if changed := instanceState(app).diff(before); len(changed) > 0 {
		return "", fmt.Errorf("testapp: template %q: buildSchema changed the app instance, not just its DB (%s). "+
			"That wiring would not reach any clone: bind it on the clone, after FromTemplate returns",
			key, strings.Join(changed, ", "))
	}

	// Same as the base: everything must be in data.db and auxiliary.db
	// themselves before the dir is copied, not in a -wal beside them.
	checkpointErr := errors.Join(checkpoint(app.DB()), checkpoint(app.AuxDB()))
	if err := errors.Join(checkpointErr, app.ClearBootstrap()); err != nil {
		return "", fmt.Errorf("testapp: template %q: close: %w", key, err)
	}
	return app.DataDir(), nil
}

// removeTemplates deletes every template dir; Main calls it once the
// package's tests are done.
func removeTemplates() {
	tplMu.Lock()
	defer tplMu.Unlock()
	for _, tpl := range tpls {
		if tpl.dir != "" {
			_ = os.RemoveAll(tpl.dir)
		}
	}
}

// appInstanceState is what lives on an app object rather than in its data dir:
// the handler count of every On* hook, and the cron jobs.
type appInstanceState map[string]int

func instanceState(app core.App) appInstanceState {
	state := appInstanceState{"cron jobs": app.Cron().Total()}
	v := reflect.ValueOf(app)
	t := v.Type()
	for i := range t.NumMethod() {
		m := t.Method(i)
		if !strings.HasPrefix(m.Name, "On") || m.Type.NumOut() != 1 {
			continue
		}
		// Hooks take no arguments, or only variadic tags.
		if in := m.Type.NumIn() - 1; in != 0 && (in != 1 || !m.Type.IsVariadic()) {
			continue
		}
		length := v.Method(i).Call(nil)[0].MethodByName("Length")
		if !length.IsValid() {
			continue
		}
		state[m.Name+" handlers"] = int(length.Call(nil)[0].Int())
	}
	return state
}

func (s appInstanceState) diff(before appInstanceState) []string {
	var changed []string
	for k, n := range s {
		if before[k] != n {
			changed = append(changed, fmt.Sprintf("%s %d -> %d", k, before[k], n))
		}
	}
	sort.Strings(changed)
	return changed
}

// RequireSameDB reports, through tb.Errorf, every way got's database differs
// from want's: the set of collections, each collection's definition (fields
// with their options but not their order, indexes, rules, auth settings), each
// collection's rows,
// the applied migrations and the settings.
//
// Rows are compared by their values without their id, autodate, password and
// tokenKey columns, which a per-test build and a template build generate
// independently. A relation to a row with a generated id therefore shows up as
// a difference: seed such rows with fixed ids.
func RequireSameDB(tb testing.TB, want, got core.App) {
	tb.Helper()
	w, err := describe(want)
	if err != nil {
		tb.Fatalf("describe want: %v", err)
	}
	g, err := describe(got)
	if err != nil {
		tb.Fatalf("describe got: %v", err)
	}
	keys := map[string]bool{}
	for k := range w {
		keys[k] = true
	}
	for k := range g {
		keys[k] = true
	}
	sorted := make([]string, 0, len(keys))
	for k := range keys {
		sorted = append(sorted, k)
	}
	sort.Strings(sorted)
	for _, k := range sorted {
		wv, inW := w[k]
		gv, inG := g[k]
		switch {
		case !inW:
			tb.Errorf("%s: only in got: %s", k, gv)
		case !inG:
			tb.Errorf("%s: only in want: %s", k, wv)
		case wv != gv:
			tb.Errorf("%s differs:\n  want %s\n  got  %s", k, wv, gv)
		}
	}
}

// describe flattens a database into "kind name" -> canonical JSON.
func describe(app core.App) (map[string]string, error) {
	out := map[string]string{}
	cols, err := app.FindAllCollections()
	if err != nil {
		return nil, fmt.Errorf("collections: %w", err)
	}
	for _, c := range cols {
		def, defErr := collectionJSON(c)
		if defErr != nil {
			return nil, defErr
		}
		out["collection "+c.Name] = def
		if c.IsView() {
			continue
		}
		rows, rowsErr := rowsJSON(app, c)
		if rowsErr != nil {
			return nil, rowsErr
		}
		out["rows of "+c.Name] = rows
	}

	migrations, err := appliedMigrations(app)
	if err != nil {
		return nil, err
	}
	out["applied migrations"] = strings.Join(migrations, ",")

	settings, err := json.Marshal(app.Settings())
	if err != nil {
		return nil, fmt.Errorf("settings: %w", err)
	}
	out["settings"] = string(settings)
	return out, nil
}

func collectionJSON(c *core.Collection) (string, error) {
	raw, err := json.Marshal(c)
	if err != nil {
		return "", fmt.Errorf("marshal %s: %w", c.Name, err)
	}
	var m map[string]any
	if err = json.Unmarshal(raw, &m); err != nil {
		return "", fmt.Errorf("unmarshal %s: %w", c.Name, err)
	}
	delete(m, "created")
	delete(m, "updated")
	// Field order is not compared: it is only the column order, and a builder
	// that adds fields from a map (newFAApplicationsTestApp) gets a different
	// order on every build, per-test or not.
	if fields, ok := m["fields"].([]any); ok {
		slices.SortFunc(fields, func(a, b any) int {
			return strings.Compare(fieldName(a), fieldName(b))
		})
	}
	if idx, ok := m["indexes"].([]any); ok {
		slices.SortFunc(idx, func(a, b any) int { return strings.Compare(fmt.Sprint(a), fmt.Sprint(b)) })
	}
	b, err := json.Marshal(m)
	return string(b), err
}

func rowsJSON(app core.App, c *core.Collection) (string, error) {
	records, err := app.FindAllRecords(c)
	if err != nil {
		return "", fmt.Errorf("rows of %s: %w", c.Name, err)
	}
	rows := make([]string, 0, len(records))
	for _, r := range records {
		values := map[string]any{}
		for _, f := range c.Fields {
			name := f.GetName()
			if _, auto := f.(*core.AutodateField); auto || name == core.FieldNameId ||
				name == core.FieldNamePassword || name == core.FieldNameTokenKey {
				continue
			}
			values[name] = r.Get(name)
		}
		b, err := json.Marshal(values)
		if err != nil {
			return "", fmt.Errorf("marshal a %s row: %w", c.Name, err)
		}
		rows = append(rows, string(b))
	}
	sort.Strings(rows)
	return "[" + strings.Join(rows, ",") + "]", nil
}

func fieldName(field any) string {
	m, _ := field.(map[string]any)
	name, _ := m["name"].(string)
	return name
}
