package main

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Past-season answers longer than their mirror column's cap made PocketBase refuse the whole
// record, so 22 records across 2018-2025 failed on every re-read and marked that season's sync job
// failed. 1500000260 raises those caps and their sibling columns. Each value below is the longest
// answer measured in the 2026-10-16 production snapshot (read-only, 2018-2027); the test writes a
// value of exactly that length through the migrated field's own validator.
//
// Applied through newMigratedTestApp, the real migration chain, because the point is what the
// production schema holds after every migration has run.
const textCapsMigration = "pb_migrations/1500000260_raise_mirror_text_caps.js"

var measuredAnswerLengths = map[string]map[string]int{
	"staff_applications": {
		"cant_work_explain": 1625, "ref_1_phone": 151, "ref_1_years": 155,
		"advice_would_give": 5772, "how_look_at_camp": 2336, "qualifications": 4950,
		"why_tawonga": 3673, "why_work_again": 3694, "working_across_differences": 3023,
		"ref_1_relationship": 143, "ref_1_name": 131, "ref_1_email": 151,
	},
	"camper_transportation": {
		"pickup_name": 536, "alt_pickup_1_phone": 280, "pickup_phone": 133,
		"dropoff_name": 261, "alt_pickup_1_name": 191, "pickup_relationship": 153,
	},
	"quest_registrations": {
		"biggest_concern": 2641, "fears_anxieties": 1401, "situations_transitions": 1560,
		"concerns_for_child": 1535, "anything_else": 1362,
	},
	"staff_skills": {"raw_value": 5166},
}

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

func TestMirrorTextCapsMigrationNeverLowersACap(t *testing.T) {
	raw, err := os.ReadFile(textCapsMigration)
	if err != nil {
		t.Fatal(err)
	}
	up := string(raw)
	if strings.Contains(up, "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
	if !strings.Contains(up, "Math.max(") {
		t.Error("must raise through Math.max so it can never lower a cap or fail on re-run")
	}
}
