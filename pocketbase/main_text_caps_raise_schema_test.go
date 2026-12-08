//go:build !race

package main

import (
	"context"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Needs newMigratedTestApp, which replays every JS migration and so is excluded under -race
// (see main_anonymous_access_test.go). The measured lengths live in the file beside this one.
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

