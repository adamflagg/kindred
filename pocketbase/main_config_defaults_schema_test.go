//go:build !race

// Applies every JS migration, so CI runs it in the non-race "Migrated-schema
// tests" step; see main_anonymous_access_test.go for why.

package main

import (
	"reflect"
	"testing"
)

// On a new install every setting stands at its default, so Reset to Defaults changes nothing there.
func TestAFreshDatabasesSettingsStandAtTheirDefaults(t *testing.T) {
	app := newMigratedTestApp(t)
	rows, err := app.FindAllRecords("config")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Fatal("a fresh database has no settings")
	}
	for _, row := range rows {
		var value any
		if err := row.UnmarshalJSONField("value", &value); err != nil {
			t.Fatal(err)
		}
		if def := configMetadata(t, row)["default_value"]; !reflect.DeepEqual(value, def) {
			t.Errorf("%s.%s.%s starts at %v and its default is %v",
				row.GetString("category"), row.GetString("subcategory"), row.GetString("config_key"), value, def)
		}
	}
}
