//go:build !race

package main

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
)

// Needs newMigratedTestApp, which replays every JS migration and so is excluded under -race
// (see main_anonymous_access_test.go); CI runs these in the "Migrated-schema tests (no race
// detector)" step. The measured lengths live in the file beside this one.
func TestMirrorTextCapsHoldTheLongestMeasuredAnswer(t *testing.T) {
	app := newMigratedTestApp(t)
	for coll, fields := range measuredAnswerLengths {
		c, err := app.FindCollectionByNameOrId(coll)
		if err != nil {
			t.Fatalf("%s: %v", coll, err)
		}
		for name, n := range fields {
			f, ok := c.Fields.GetByName(name).(*core.TextField)
			if !ok {
				t.Errorf("%s.%s is not a text field", coll, name)
				continue
			}
			rec := core.NewRecord(c)
			rec.Set(name, strings.Repeat("x", n))
			if err := f.ValidateValue(context.Background(), app, rec); err != nil {
				t.Errorf("%s.%s rejects a %d-character answer (cap %d): %v", coll, name, n, f.Max, err)
			}
		}
	}
}

// The sibling rule covers EVERY answer column of the four tables, not only the ones that
// overflowed: each lands on the free-text cap or the short cap. Only the record id and the
// identity-shaped staff_skills columns keep their own caps.
func TestMirrorTextCapsCoverEverySiblingColumn(t *testing.T) {
	app := newMigratedTestApp(t)
	keepOwnCap := map[string]bool{"id": true, "skill_name": true, "first_name": true, "last_name": true}
	for coll := range measuredAnswerLengths {
		c, err := app.FindCollectionByNameOrId(coll)
		if err != nil {
			t.Fatalf("%s: %v", coll, err)
		}
		for _, field := range c.Fields {
			f, ok := field.(*core.TextField)
			if !ok || keepOwnCap[f.Name] {
				continue
			}
			if f.Max != 900 && f.Max != 10000 {
				t.Errorf("%s.%s keeps cap %d; the sibling rule raises every answer column to 900 or 10000", coll, f.Name, f.Max)
			}
		}
	}
}

// textCapsMigrationUp returns 1500000260's up function, bound to its own jsvm runtime, so a test
// can run it again against a schema it has changed. core.AppMigrations is swapped out and restored,
// as newMigratedTestApp does.
func textCapsMigrationUp(t *testing.T, app core.App) func(core.App) error {
	t.Helper()
	saved := core.AppMigrations
	core.AppMigrations = core.MigrationsList{}
	defer func() { core.AppMigrations = saved }()
	if err := jsvm.Register(app, jsvm.Config{MigrationsDir: "pb_migrations", HooksDir: t.TempDir()}); err != nil {
		t.Fatalf("register jsvm migrations: %v", err)
	}
	for _, m := range core.AppMigrations.Items() {
		if filepath.Base(m.File) == filepath.Base(textCapsMigration) {
			return m.Up
		}
	}
	t.Fatalf("%s is not among the registered migrations", textCapsMigration)
	return nil
}

func textCap(t *testing.T, app core.App, coll, name string) int {
	t.Helper()
	c, err := app.FindCollectionByNameOrId(coll)
	if err != nil {
		t.Fatalf("%s: %v", coll, err)
	}
	f, ok := c.Fields.GetByName(name).(*core.TextField)
	if !ok {
		t.Fatalf("%s.%s is not a text field", coll, name)
	}
	return f.Max
}

func setTextCap(t *testing.T, app core.App, coll, name string, maxLen int) {
	t.Helper()
	c, err := app.FindCollectionByNameOrId(coll)
	if err != nil {
		t.Fatalf("%s: %v", coll, err)
	}
	c.Fields.GetByName(name).(*core.TextField).Max = maxLen
	if err := app.Save(c); err != nil {
		t.Fatalf("save %s: %v", coll, err)
	}
}

// The migration never lowers a cap, and a second run changes nothing. A text field with max 0 is
// PocketBase's DEFAULT cap of 5000, not a short field: treating 0 as short would set it to 900.
func TestMirrorTextCapsMigrationNeverLowersACapAndReRunsClean(t *testing.T) {
	app := newMigratedTestApp(t)
	up := textCapsMigrationUp(t, app)

	setTextCap(t, app, "staff_skills", "raw_value", 0)                // PocketBase default: 5000
	setTextCap(t, app, "camper_transportation", "pickup_name", 12000) // already above its floor
	if err := up(app); err != nil {
		t.Fatalf("re-run: %v", err)
	}
	if got := textCap(t, app, "staff_skills", "raw_value"); got != 10000 {
		t.Errorf("staff_skills.raw_value at max 0 (default 5000) became %d, want 10000", got)
	}
	if got := textCap(t, app, "camper_transportation", "pickup_name"); got != 12000 {
		t.Errorf("camper_transportation.pickup_name at 12000 became %d; the migration may never lower a cap", got)
	}

	before := map[string]int{}
	for coll := range measuredAnswerLengths {
		c, _ := app.FindCollectionByNameOrId(coll)
		for _, f := range c.Fields {
			if tf, ok := f.(*core.TextField); ok {
				before[coll+"."+tf.Name] = tf.Max
			}
		}
	}
	if err := up(app); err != nil {
		t.Fatalf("second re-run: %v", err)
	}
	for key, want := range before {
		coll, name, _ := strings.Cut(key, ".")
		if got := textCap(t, app, coll, name); got != want {
			t.Errorf("a re-run moved %s from %d to %d", key, want, got)
		}
	}
}
