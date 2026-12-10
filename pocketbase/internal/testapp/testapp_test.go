package testapp_test

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"golang.org/x/crypto/bcrypt"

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

// Seed users are hashed at bcrypt's minimum cost. At PocketBase's default cost
// (10) each SetPassword spends tens of milliseconds, and far more under -race,
// which made seed-user hashing the largest cost left in the rbac and audit
// suites. Every auth collection in the base carries the lower cost, so every
// clone and every template built on one hashes at it from the first record.
// Production is untouched: pb_migrations never set a cost
// (password_cost_guard_test.go), and this package is test-only.
func TestCloneAuthCollectionsHashAtBcryptMinCost(t *testing.T) {
	t.Parallel()
	app := newApp(t)
	requireMinCostHashing(t, app)
}

// requireMinCostHashing checks that every auth collection's password field has
// Cost bcrypt.MinCost and that a record saved in it is hashed at that cost.
func requireMinCostHashing(t *testing.T, app core.App) {
	t.Helper()
	auths, err := app.FindAllCollections(core.CollectionTypeAuth)
	if err != nil {
		t.Fatalf("list auth collections: %v", err)
	}
	if len(auths) == 0 {
		t.Fatal("no auth collections in the clone")
	}
	for _, col := range auths {
		pw, ok := col.Fields.GetByName(core.FieldNamePassword).(*core.PasswordField)
		if !ok {
			t.Errorf("%s: no password field", col.Name)
			continue
		}
		if pw.Cost != bcrypt.MinCost {
			t.Errorf("%s: password Cost = %d, want bcrypt.MinCost (%d)", col.Name, pw.Cost, bcrypt.MinCost)
		}
		rec := core.NewRecord(col)
		rec.SetEmail("cost-check@example.com")
		rec.SetPassword("correct-horse-battery-staple")
		if err := app.Save(rec); err != nil {
			t.Errorf("%s: save: %v", col.Name, err)
			continue
		}
		fresh, err := app.FindRecordById(col, rec.Id)
		if err != nil {
			t.Errorf("%s: reload: %v", col.Name, err)
			continue
		}
		cost, err := bcrypt.Cost([]byte(fresh.GetString(core.FieldNamePassword + ":hash")))
		if err != nil {
			t.Errorf("%s: read hash cost: %v", col.Name, err)
			continue
		}
		if cost != bcrypt.MinCost {
			t.Errorf("%s: stored hash cost = %d, want %d", col.Name, cost, bcrypt.MinCost)
		}
	}
}
