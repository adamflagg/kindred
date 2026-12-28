package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"regexp"
	"strings"
	"testing"
)

// Past-season answers longer than their mirror column's cap made PocketBase refuse the whole
// record, so a few records across 2018-2025 failed on every re-read and marked that season's sync job
// failed. 1500000260 raises those caps and their sibling columns. Each value below is the longest
// answer measured in the 2026-10-16 production snapshot (read-only, 2018-2027).
// main_text_caps_raise_schema_test.go writes a value of exactly that length through each migrated
// field's own validator, on the real migration chain (newMigratedTestApp).
const textCapsMigration = "pb_migrations/1500000260_raise_mirror_text_caps.js"

var measuredAnswerLengths = map[string]map[string]int{
	"staff_applications": {
		"cant_work_explain": 1625, "ref_1_phone": 151, "ref_1_years": 155,
		"advice_would_give": 5772, "how_look_at_camp": 2336, "qualifications": 4950,
		"why_work_again": 3694, "working_across_differences": 3023,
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

// That the migration never lowers a cap and re-runs clean is asserted against the engine by
// TestMirrorTextCapsMigrationNeverLowersACapAndReRunsClean; this only guards the syntax trap.
func TestMirrorTextCapsMigrationUsesNoOptionsWrapper(t *testing.T) {
	raw, err := os.ReadFile(textCapsMigration)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
}

// Two staff_applications columns embed the camp's short name, which the Private Names Guard keeps
// out of tracked files and whose baseline refuses a new file. The migration reaches every column by
// type instead of by name, so it never spells them, not even split across string literals (the
// guard cannot see 'ab' + 'cd'; this test can). The name comes from the private branding config,
// so the check runs only where that file is present.
func TestMirrorTextCapsMigrationNeverSpellsTheCampName(t *testing.T) {
	raw, err := os.ReadFile("../config/branding.local.json")
	if errors.Is(err, fs.ErrNotExist) {
		t.Skip("config/branding.local.json absent (CI has no private config)")
	}
	if err != nil {
		t.Fatalf("read config/branding.local.json: %v", err)
	}
	var branding struct {
		CampNameShort string `json:"camp_name_short"`
	}
	if err = json.Unmarshal(raw, &branding); err != nil {
		t.Skipf("config/branding.local.json is not JSON: %v", err)
	}
	name := strings.ToLower(strings.TrimSpace(branding.CampNameShort))
	if name == "" {
		t.Skip("config/branding.local.json names no camp")
	}
	src, err := os.ReadFile(textCapsMigration)
	if err != nil {
		t.Fatal(err)
	}
	// Join adjacent string literals: drop quotes, plus signs and whitespace.
	joined := regexp.MustCompile(`['"\x60+\s]`).ReplaceAllString(strings.ToLower(string(src)), "")
	if strings.Contains(joined, name) {
		t.Errorf("the migration spells the camp's short name (%d letters), even if split across literals", len(name))
	}
}
