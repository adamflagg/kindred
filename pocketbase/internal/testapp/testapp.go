// Package testapp gives tests a PocketBase app cloned from an EMPTY data dir
// that is bootstrapped once per test binary.
//
// It replaces two older ways of getting a test app, both slow:
//
//   - tests.NewTestApp() clones PocketBase's bundled DEMO data dir. That dir
//     holds three VIEW collections, and PocketBase re-derives every view on
//     every collection save, so each fixture collection a Kindred test saved
//     paid for views no Kindred test reads. Under -race, newSyncTestApp took
//     3.7s on the demo data and 0.9s on an empty dir.
//   - tests.NewTestAppWithConfig(core.BaseAppConfig{DataDir: t.TempDir()})
//     re-ran PocketBase's system migrations for every test (~0.67s under -race
//     against ~0.17s for a clone).
//
// The base is what that second pattern produced: PocketBase's system
// collections ("_superusers", "users", "_externalAuths", ...) and nothing else.
// Every call still gets its own private copy of it -- tests.NewTestAppWithConfig
// clones the dir it is given -- so tests share no state through it.
//
// The one thing clones do share is the base's auth-collection token secrets,
// where a per-test bootstrap generated fresh ones. A token is still signed with
// its own record's tokenKey too, and records are created per test, so a token
// minted in one test's app is never valid in another's.
//
// The base also differs from a fresh bootstrap in one deliberate way: every
// auth collection's password field has bcrypt.MinCost, so the seed users and
// superusers tests create are hashed in well under a millisecond instead of
// tens of milliseconds (far more under -race). Hashing was the largest cost
// left in the rbac and audit suites. Each test still creates its own records;
// only the hashing is cheaper. Production never sees this: pb_migrations set
// no cost, and only _test.go files may import this package
// (password_cost_guard_test.go, guard_test.go).
//
// A fixture that builds the same collections for every test can go one step
// further with FromTemplate (template.go): its schema is built once per test
// binary on a clone of the base, and each test gets a clone of that. Only the
// DB contents are shared that way. Hooks live on the app object, so each clone
// is wired by its caller, after FromTemplate returns.
//
// A package that uses this helper must remove the base when its tests finish:
//
//	func TestMain(m *testing.M) { testapp.Main(m) }
//
// internal/testapp/guard_test.go holds the module to all of this.
package testapp

import (
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"golang.org/x/crypto/bcrypt"
)

var (
	baseOnce sync.Once
	baseDir  string
	baseErr  error
	// baseMigrations is the base's _migrations, in order: what every
	// template must have applied too, and nothing more.
	baseMigrations []string
)

// NewTestApp is tests.NewTestApp() on the shared empty base instead of
// PocketBase's demo data. The caller owns the app and must Cleanup() it.
func NewTestApp() (*tests.TestApp, error) {
	return NewTestAppWithConfig(core.BaseAppConfig{EncryptionEnv: "pb_test_env"})
}

// NewTestAppWithConfig is tests.NewTestAppWithConfig on the shared empty base.
// config.DataDir must be empty: the helper owns it.
//
//nolint:gocritic // hugeParam: by value, as tests.NewTestAppWithConfig takes it, so call sites read the same
func NewTestAppWithConfig(config core.BaseAppConfig) (*tests.TestApp, error) {
	if config.DataDir != "" {
		return nil, fmt.Errorf("testapp: DataDir %q is set; the helper supplies the data dir", config.DataDir)
	}
	dir, err := base()
	if err != nil {
		return nil, err
	}
	config.DataDir = dir
	app, err := tests.NewTestAppWithConfig(config)
	if err != nil {
		return nil, fmt.Errorf("testapp: clone base: %w", err)
	}
	return app, nil
}

// Main builds the base, runs the package's tests, then removes the base.
//
// The base is built here, before any test starts, rather than by whichever
// test asks first. Building it runs core.AppMigrations, a package global that
// the root package's migrated-schema harness (newMigratedTestApp) swaps out for
// the duration of a test; a base built during that window would carry every
// Kindred migration into every clone. A build error is not fatal here: each
// NewTestApp call returns it to its test.
func Main(m *testing.M) {
	_, _ = base()
	code := m.Run()
	removeTemplates()
	if baseDir != "" {
		_ = os.RemoveAll(baseDir)
	}
	os.Exit(code)
}

func base() (string, error) {
	baseOnce.Do(func() { baseDir, baseErr = build() })
	return baseDir, baseErr
}

// build bootstraps a fresh PocketBase on an empty dir, applies its system
// migrations, and closes it, leaving a data dir every later call clones.
func build() (dir string, err error) {
	dir, err = os.MkdirTemp("", "kindred_testapp_base_*")
	if err != nil {
		return "", fmt.Errorf("testapp: base dir: %w", err)
	}
	defer func() {
		if err != nil {
			_ = os.RemoveAll(dir)
			dir = ""
		}
	}()

	app := core.NewBaseApp(core.BaseAppConfig{DataDir: dir})
	if err := app.Bootstrap(); err != nil {
		return "", fmt.Errorf("testapp: bootstrap base: %w", err)
	}
	if err := app.RunAllMigrations(); err != nil {
		_ = app.ClearBootstrap()
		return "", fmt.Errorf("testapp: migrate base: %w", err)
	}
	if err := lowerPasswordCost(app); err != nil {
		_ = app.ClearBootstrap()
		return "", fmt.Errorf("testapp: base: %w", err)
	}

	// tests.NewTestAppWithConfig copies the dir's files, so everything must be
	// in data.db and auxiliary.db themselves, not in a -wal beside them: a
	// prototype that copied a base with its WAL pending got clones with no
	// collections at all. Closing the last connection normally checkpoints as
	// well, but only when nothing else holds the file, so do it explicitly and
	// fail loudly if it cannot complete.
	migrations, migErr := appliedMigrations(app)
	baseMigrations = migrations
	checkpointErr := errors.Join(migErr, checkpoint(app.DB()), checkpoint(app.AuxDB()))
	if err := errors.Join(checkpointErr, app.ClearBootstrap()); err != nil {
		return "", fmt.Errorf("testapp: close base: %w", err)
	}
	return dir, nil
}

// lowerPasswordCost gives every auth collection's password field
// bcrypt.MinCost. It runs on the base, before any record exists, so every hash
// a clone or template makes is made at that cost.
func lowerPasswordCost(app core.App) error {
	auths, err := app.FindAllCollections(core.CollectionTypeAuth)
	if err != nil {
		return fmt.Errorf("list auth collections: %w", err)
	}
	for _, col := range auths {
		pw, ok := col.Fields.GetByName(core.FieldNamePassword).(*core.PasswordField)
		if !ok {
			return fmt.Errorf("%s has no password field", col.Name)
		}
		pw.Cost = bcrypt.MinCost
		if err := app.Save(col); err != nil {
			return fmt.Errorf("lower %s password cost: %w", col.Name, err)
		}
	}
	return nil
}

func appliedMigrations(app core.App) ([]string, error) {
	var files []string
	if err := app.DB().NewQuery("SELECT file FROM _migrations ORDER BY file").Column(&files); err != nil {
		return nil, fmt.Errorf("read _migrations: %w", err)
	}
	return files, nil
}

func checkpoint(db dbx.Builder) error {
	var res struct {
		Busy         int `db:"busy"`
		Log          int `db:"log"`
		Checkpointed int `db:"checkpointed"`
	}
	if err := db.NewQuery("PRAGMA wal_checkpoint(TRUNCATE)").One(&res); err != nil {
		return fmt.Errorf("wal_checkpoint: %w", err)
	}
	if res.Busy != 0 {
		return errors.New("wal_checkpoint: database busy, WAL not fully checkpointed")
	}
	return nil
}
