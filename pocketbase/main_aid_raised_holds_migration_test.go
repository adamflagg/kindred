package main

import (
	"strings"
	"testing"
)

// #3155: the first day a calculator hold was raised, one append-only row per
// (request, check code, latest posted round).
const aidRaisedHoldsMigration = "pb_migrations/1500000270_aid_raised_holds.js"

func TestAidRaisedHoldsMigrationLocksEveryRule(t *testing.T) {
	up := readAidMigrationUp(t, aidRaisedHoldsMigration)
	if !strings.Contains(up, `name: "aid_raised_holds"`) {
		t.Fatal("must create aid_raised_holds")
	}
	rules := aidRuleLine.FindAllStringSubmatch(up, -1)
	if len(rules) != 5 {
		t.Errorf("declares %d rules, want 5", len(rules))
	}
	for _, rule := range rules {
		if strings.TrimSpace(rule[2]) != "null" {
			t.Errorf("%s = %s, want null (spec 14.3: superuser only)", rule[1], rule[2])
		}
	}
	if strings.Contains(up, "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
}

func TestAidRaisedHoldsMigrationDeclaresItsShape(t *testing.T) {
	up := readAidMigrationUp(t, aidRaisedHoldsMigration)
	block := aidScenarioCollection(t, up, "aid_raised_holds")
	for _, want := range []string{
		`{ type: "number", name: "year", required: true, presentable: false, min: 2017, max: 2100, onlyInt: true }`,
		`{ type: "relation", name: "request", required: true, presentable: false, collectionId: requests.id, ` +
			`cascadeDelete: false, minSelect: null, maxSelect: 1 }`,
		`{ type: "text", name: "code", required: true, presentable: false, min: 1, max: 64, pattern: "^[a-z][a-z0-9_]*$" }`,
		`{ type: "number", name: "after_round", required: false, presentable: false, min: 0, max: 99, onlyInt: true }`,
		`{ type: "text", name: "actor", required: true, presentable: false, min: 1, max: 200, pattern: "" }`,
		`{ type: "autodate", name: "created", required: false, presentable: false, onCreate: true, onUpdate: false }`,
		"CREATE UNIQUE INDEX `idx_aid_raised_holds_request_code` ON `aid_raised_holds` (`request`, `code`, `after_round`)",
	} {
		if !strings.Contains(block, want) {
			t.Errorf("aid_raised_holds must declare %q", want)
		}
	}
	if got := strings.Count(block, "{ type: "); got != 6 {
		t.Errorf("declares %d fields, want 6", got)
	}
}
