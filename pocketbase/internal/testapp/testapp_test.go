package testapp_test

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

func TestMain(m *testing.M) { testapp.Main(m) }

func newApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("testapp.NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)
	return app
}

func collectionNames(t *testing.T, app core.App) map[string]bool {
	t.Helper()
	cols, err := app.FindAllCollections()
	if err != nil {
		t.Fatalf("list collections: %v", err)
	}
	names := make(map[string]bool, len(cols))
	for _, c := range cols {
		names[c.Name] = true
	}
	return names
}

// A clone carries PocketBase's own system collections. A base copied with its
// writes still in a WAL file comes out with none at all.
func TestCloneHasTheSystemCollections(t *testing.T) {
	t.Parallel()
	names := collectionNames(t, newApp(t))
	for _, want := range []string{core.CollectionNameSuperusers, "users", core.CollectionNameExternalAuths,
		core.CollectionNameMFAs, core.CollectionNameOTPs, core.CollectionNameAuthOrigins} {
		if !names[want] {
			t.Errorf("clone has no %q collection; got %v", want, names)
		}
	}
}

// The whole point: none of PocketBase's demo collections, above all its three
// VIEW collections, which PocketBase re-derives on every collection save.
func TestCloneHasNoDemoData(t *testing.T) {
	t.Parallel()
	app := newApp(t)
	for name := range collectionNames(t, app) {
		switch name {
		case "demo1", "demo2", "demo3", "demo4", "demo5", "view1", "view2", "numeric_id_view", "clients", "nologin":
			t.Errorf("clone carries demo collection %q", name)
		}
	}
	views, err := app.FindAllCollections(core.CollectionTypeView)
	if err != nil {
		t.Fatalf("list views: %v", err)
	}
	if len(views) != 0 {
		t.Errorf("clone carries %d view collection(s); want none", len(views))
	}
	users, err := app.CountRecords("users")
	if err != nil {
		t.Fatalf("count users: %v", err)
	}
	if users != 0 {
		t.Errorf("clone has %d users; want an empty table", users)
	}
}

// Each call gets its own copy: a write to one app is invisible to the next.
func TestClonesAreIndependent(t *testing.T) {
	t.Parallel()
	first := newApp(t)
	col := core.NewBaseCollection("only_in_first")
	col.Fields.Add(&core.TextField{Name: "name"})
	if err := first.Save(col); err != nil {
		t.Fatalf("save: %v", err)
	}

	second := newApp(t)
	if collectionNames(t, second)["only_in_first"] {
		t.Fatal("a collection saved in one clone appeared in another")
	}
	if first.DataDir() == second.DataDir() {
		t.Fatalf("both apps share data dir %s", first.DataDir())
	}
}

func TestNewTestAppWithConfigKeepsTheCallersSettings(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{IsDev: true, EncryptionEnv: "pb_test_env"})
	if err != nil {
		t.Fatalf("NewTestAppWithConfig: %v", err)
	}
	t.Cleanup(app.Cleanup)
	if !app.IsDev() {
		t.Error("IsDev was dropped")
	}
	if !collectionNames(t, app)["users"] {
		t.Error("config variant did not start from the shared base")
	}
}

// The helper owns DataDir. A caller that sets one meant a different base, and
// silently ignoring it would hide that.
func TestNewTestAppWithConfigRefusesADataDir(t *testing.T) {
	t.Parallel()
	app, err := testapp.NewTestAppWithConfig(core.BaseAppConfig{DataDir: t.TempDir()})
	if err == nil {
		app.Cleanup()
		t.Fatal("a caller-supplied DataDir was accepted")
	}
}
