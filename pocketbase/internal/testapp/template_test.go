package testapp_test

import (
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// fromTemplate is testapp.FromTemplate with the clone's Cleanup registered.
func fromTemplate(t *testing.T, key string, build func(*testing.T, core.App)) *tests.TestApp {
	t.Helper()
	app := testapp.FromTemplate(t, key, build)
	t.Cleanup(app.Cleanup)
	return app
}

func mustSave(t testing.TB, app core.App, m core.Model) {
	t.Helper()
	if err := app.Save(m); err != nil {
		t.Fatalf("save %T: %v", m, err)
	}
}

// buildNotes is a fixture shaped like the real ones: a relation to an earlier
// collection, a self-relation added by a SECOND save of the same collection, a
// unique index, rules, and one seeded row with a fixed id.
func buildNotes(t *testing.T, app core.App) {
	t.Helper()
	authors := core.NewBaseCollection("authors")
	authors.Fields.Add(&core.TextField{Name: "name"})
	mustSave(t, app, authors)

	notes := core.NewBaseCollection("notes")
	notes.Fields.Add(&core.TextField{Name: "title", Required: true})
	notes.Fields.Add(&core.NumberField{Name: "year", OnlyInt: true})
	notes.Fields.Add(&core.RelationField{Name: "author", CollectionId: authors.Id, MaxSelect: 1})
	notes.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true})
	notes.AddIndex("idx_notes_title_year", true, "title, year", "")
	rule := `@request.auth.id != ""`
	notes.ListRule = &rule
	mustSave(t, app, notes)
	notes.Fields.Add(&core.RelationField{Name: "parent", CollectionId: notes.Id, MaxSelect: 1})
	mustSave(t, app, notes)

	a := core.NewRecord(authors)
	a.Id = "author000000001"
	a.Set("name", "Olivia Chen")
	mustSave(t, app, a)
	n := core.NewRecord(notes)
	n.Set("title", "seeded")
	n.Set("year", 2026)
	n.Set("author", a.Id)
	mustSave(t, app, n)
}

// (a) A clone of the template holds exactly what building the fixture on a
// fresh per-test app holds: every collection, field, index and rule, and every
// row the build saved.
func TestTemplateCloneMatchesAPerTestBuild(t *testing.T) {
	t.Parallel()
	direct := newApp(t)
	buildNotes(t, direct)

	clone := fromTemplate(t, "match", buildNotes)
	testapp.RequireSameDB(t, direct, clone)
}

// RequireSameDB is the equivalence check every converted fixture leans on, so
// it has to see each kind of difference a template could introduce.
func TestRequireSameDBSeesEveryKindOfDifference(t *testing.T) {
	t.Parallel()
	cases := map[string]func(t *testing.T, app core.App){
		"a missing collection": func(t *testing.T, app core.App) {
			mustSave(t, app, core.NewBaseCollection("extra"))
		},
		"a field": func(t *testing.T, app core.App) {
			c, _ := app.FindCollectionByNameOrId("notes")
			c.Fields.Add(&core.TextField{Name: "body"})
			mustSave(t, app, c)
		},
		"a field option": func(t *testing.T, app core.App) {
			c, _ := app.FindCollectionByNameOrId("notes")
			c.Fields.GetByName("year").(*core.NumberField).OnlyInt = false
			mustSave(t, app, c)
		},
		"an index": func(t *testing.T, app core.App) {
			c, _ := app.FindCollectionByNameOrId("notes")
			c.RemoveIndex("idx_notes_title_year")
			mustSave(t, app, c)
		},
		"a rule": func(t *testing.T, app core.App) {
			c, _ := app.FindCollectionByNameOrId("notes")
			c.ListRule = nil
			mustSave(t, app, c)
		},
		"a row": func(t *testing.T, app core.App) {
			c, _ := app.FindCollectionByNameOrId("authors")
			r := core.NewRecord(c)
			r.Set("name", "Emma Johnson")
			mustSave(t, app, r)
		},
		"a row's value": func(t *testing.T, app core.App) {
			r, err := app.FindRecordById("authors", "author000000001")
			if err != nil {
				t.Fatal(err)
			}
			r.Set("name", "Samuel Johnson")
			mustSave(t, app, r)
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			want := newApp(t)
			buildNotes(t, want)
			got := newApp(t)
			buildNotes(t, got)
			mutate(t, got)

			rec := &recordingTB{TB: t}
			testapp.RequireSameDB(rec, want, got)
			if len(rec.msgs) == 0 {
				t.Errorf("RequireSameDB reported nothing for %s", name)
			}
		})
	}
}

// (b) Hooks live on the app instance, never in the data dir, so none is copied
// into a clone: not one the template build itself bound, and not one bound on a
// sibling clone.
func TestHooksBoundOnOneCloneNeverFireOnAnother(t *testing.T) {
	t.Parallel()
	first := fromTemplate(t, "hooks", buildNotes)
	second := fromTemplate(t, "hooks", buildNotes)

	var onFirst, onSecond atomic.Int32
	first.OnRecordCreate("authors").BindFunc(func(e *core.RecordEvent) error {
		onFirst.Add(1)
		return e.Next()
	})
	second.OnRecordCreate("authors").BindFunc(func(e *core.RecordEvent) error {
		onSecond.Add(1)
		return e.Next()
	})

	saveAuthor(t, second, "Emma Johnson")
	if onFirst.Load() != 0 || onSecond.Load() != 1 {
		t.Fatalf("after a save in the second clone: first's hook ran %d time(s), second's %d; want 0 and 1",
			onFirst.Load(), onSecond.Load())
	}
	saveAuthor(t, first, "Liam Garcia")
	if onFirst.Load() != 1 || onSecond.Load() != 1 {
		t.Fatalf("after a save in the first clone: first's hook ran %d time(s), second's %d; want 1 and 1",
			onFirst.Load(), onSecond.Load())
	}

	// And each clone is a full TestApp of its own: its event counters saw only
	// its own save.
	if got := first.EventCalls["OnRecordCreate"]; got != 1 {
		t.Errorf("first clone counted %d OnRecordCreate events, want 1", got)
	}
}

// A buildSchema that binds a hook is mixing schema with wiring: that hook would
// fire during the build, and then exist in no clone. FromTemplate refuses it
// rather than hand out clones that silently lack it.
func TestABuildThatBindsAHookIsRefused(t *testing.T) {
	t.Parallel()
	rec := &recordingTB{TB: t}
	func() {
		defer func() { _ = recover() }()
		testapp.FromTemplate(rec, "binds-a-hook", func(_ *recordingTB, app core.App) {
			app.OnRecordCreate().BindFunc(func(e *core.RecordEvent) error { return e.Next() })
			mustSave(t, app, core.NewBaseCollection("hooked"))
		})
	}()
	if !rec.fatal || !strings.Contains(rec.text(), "hook") {
		t.Fatalf("FromTemplate accepted a build that binds a hook; reported %q", rec.text())
	}
}

// (c) A clone is a private copy: what one test writes -- a row, a field, a
// whole collection -- is in neither the template nor any later clone.
func TestCloneWritesStayInTheClone(t *testing.T) {
	t.Parallel()
	first := fromTemplate(t, "writes", buildNotes)
	before := testapp.TemplateFingerprint(t, "writes")

	saveAuthor(t, first, "Emma Johnson")
	notes, err := first.FindCollectionByNameOrId("notes")
	if err != nil {
		t.Fatal(err)
	}
	notes.Fields.Add(&core.TextField{Name: "only_in_first"})
	mustSave(t, first, notes)
	mustSave(t, first, core.NewBaseCollection("only_in_first"))

	if after := testapp.TemplateFingerprint(t, "writes"); after != before {
		t.Fatal("writing to a clone changed the template's files")
	}
	later := fromTemplate(t, "writes", buildNotes)
	if n, _ := later.CountRecords("authors"); n != 1 {
		t.Errorf("a later clone has %d authors, want the 1 the template seeded", n)
	}
	if c, _ := later.FindCollectionByNameOrId("notes"); c.Fields.GetByName("only_in_first") != nil {
		t.Error("a field added in one clone appeared in a later clone")
	}
	if _, err := later.FindCollectionByNameOrId("only_in_first"); err == nil {
		t.Error("a collection created in one clone appeared in a later clone")
	}
	if first.DataDir() == later.DataDir() {
		t.Fatalf("both clones share data dir %s", first.DataDir())
	}
}

// Parallel tests asking for one key build it once; another key builds its own.
func TestATemplateIsBuiltOncePerKey(t *testing.T) {
	t.Parallel()
	var builds atomic.Int32
	// Keys unique to this run: templates outlive a test, so under -count=N a
	// fixed key would already be built on the second run.
	key := fmt.Sprintf("once-%p", &builds)
	build := func(t *testing.T, app core.App) {
		builds.Add(1)
		buildNotes(t, app)
	}
	// The group returns only once its eight parallel callers have finished.
	t.Run("concurrent callers", func(t *testing.T) {
		for i := range 8 {
			t.Run(fmt.Sprint(i), func(t *testing.T) {
				t.Parallel()
				app := fromTemplate(t, key, build)
				if n, _ := app.CountRecords("notes"); n != 1 {
					t.Errorf("clone has %d notes, want 1", n)
				}
			})
		}
	})
	fromTemplate(t, key+"-other", build)
	if got := builds.Load(); got != 2 {
		t.Errorf("build ran %d times for two keys, want 2", got)
	}
}

// A key names one fixture. Reusing it with a different build would silently
// hand the second caller the first fixture's schema.
func TestAKeyCannotBeReusedForADifferentBuild(t *testing.T) {
	t.Parallel()
	fromTemplate(t, "reused", buildNotes)
	rec := &recordingTB{TB: t}
	func() {
		defer func() { _ = recover() }()
		testapp.FromTemplate(rec, "reused", func(_ *recordingTB, app core.App) {
			mustSave(t, app, core.NewBaseCollection("other"))
		})
	}()
	if !rec.fatal || !strings.Contains(rec.text(), "reused") {
		t.Fatalf("a second build under one key was accepted; reported %q", rec.text())
	}
}

// A build that fails fails the test that ran it, and every later caller of the
// key gets the failure too, not an empty template.
func TestAFailedBuildFailsEveryCaller(t *testing.T) {
	t.Parallel()
	build := func(tb *recordingTB, _ core.App) { tb.Fatalf("boom") }
	for i := range 2 {
		rec := &recordingTB{TB: t}
		func() {
			defer func() { _ = recover() }()
			testapp.FromTemplate(rec, "fails", build)
		}()
		if !rec.fatal {
			t.Fatalf("caller %d was handed a clone of a template whose build failed", i)
		}
	}
}

// A build that reports a failure without stopping (tb.Errorf from a helper that
// carries on) is still a failed build: its half-built dir must not become the
// template every later caller of the key clones.
func TestABuildThatReportsAnErrorIsRefused(t *testing.T) {
	t.Parallel()
	build := func(tb *recordingTB, app core.App) {
		tb.Errorf("save an index: boom")
		mustSave(t, app, core.NewBaseCollection("half_built"))
	}
	for i := range 2 {
		rec := &recordingTB{TB: t}
		func() {
			defer func() { _ = recover() }()
			testapp.FromTemplate(rec, "reports-an-error", build)
		}()
		if !rec.fatal {
			t.Fatalf("caller %d was handed a clone of a template whose build reported a failure", i)
		}
	}
}

func saveAuthor(t *testing.T, app core.App, name string) {
	t.Helper()
	c, err := app.FindCollectionByNameOrId("authors")
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(c)
	r.Set("name", name)
	mustSave(t, app, r)
}

// recordingTB collects what a helper reports instead of failing the real test.
// Fatalf panics so the helper stops, as it would after runtime.Goexit.
type recordingTB struct {
	testing.TB
	mu    sync.Mutex
	msgs  []string
	fatal bool
}

type fatalPanic struct{}

func (r *recordingTB) Helper() {}

func (r *recordingTB) Errorf(format string, args ...any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.msgs = append(r.msgs, fmt.Sprintf(format, args...))
}

// Failed reports what this recorder saw, not the real test's state.
func (r *recordingTB) Failed() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.msgs) > 0
}

func (r *recordingTB) Error(args ...any) { r.Errorf("%s", fmt.Sprint(args...)) }

func (r *recordingTB) Fatalf(format string, args ...any) {
	r.Errorf(format, args...)
	r.mu.Lock()
	r.fatal = true
	r.mu.Unlock()
	panic(fatalPanic{})
}

func (r *recordingTB) Fatal(args ...any) { r.Fatalf("%s", fmt.Sprint(args...)) }

func (r *recordingTB) text() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return strings.Join(r.msgs, "\n")
}

// A template is built lazily, by whichever test asks first, so it could be
// built while the root package's migrated-schema harness has core.AppMigrations
// swapped for every Kindred migration (newMigratedTestApp). A per-test app built
// in that window is one polluted test; a template built in it would pollute
// every clone. So FromTemplate refuses a template whose applied migrations are
// not exactly the empty base's.
//
// Not parallel: it swaps a package global, and parallel tests only start once
// every serial top-level test has finished.
//
//nolint:paralleltest // swaps core.AppMigrations; see above
func TestATemplateBuiltWithExtraMigrationsIsRefused(t *testing.T) {
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	core.AppMigrations.Register(func(core.App) error { return nil }, nil, "9999999999_swapped_in.go")
	defer func() { core.AppMigrations = saved }()

	rec := &recordingTB{TB: t}
	func() {
		defer func() { _ = recover() }()
		testapp.FromTemplate(rec, "extra-migrations", func(_ *recordingTB, app core.App) { buildNotes(t, app) })
	}()
	if !rec.fatal || !strings.Contains(rec.text(), "migration") {
		t.Fatalf("a template built with an extra migration was accepted; reported %q", rec.text())
	}
}

// buildReshapedUsers reshapes "users" the way the rbac and audit fixtures do:
// fields added, rules and auth options changed, then saved.
func buildReshapedUsers(t *testing.T, app core.App) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	users.Fields.Add(&core.BoolField{Name: "is_admin"})
	users.PasswordAuth.Enabled = false
	users.OAuth2.Enabled = true
	mustSave(t, app, users)
}

// A template that reshapes an auth collection keeps the base's bcrypt cost, so
// its clones' seed users hash at bcrypt.MinCost too.
func TestATemplateKeepsTheMinimumPasswordCost(t *testing.T) {
	t.Parallel()
	requireMinCostHashing(t, fromTemplate(t, "reshaped-users", buildReshapedUsers))
}
