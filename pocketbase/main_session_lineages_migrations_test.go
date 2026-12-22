package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// session_lineages is the staff-edited table that links a session to the
// same program in another season (lineage package, spec 2026-12-17). Like the other
// migration tests this asserts on the migration FILE, because tests.NewTestApp()
// does not run JS migrations.
const sessionLineagesMigration = "pb_migrations/1500000273_session_lineages.js"

func splitSessionLineagesMigration(t *testing.T) (up, down string) {
	t.Helper()
	raw, err := os.ReadFile(sessionLineagesMigration)
	if err != nil {
		t.Fatalf("read %s: %v", sessionLineagesMigration, err)
	}
	up, down, found := strings.Cut(string(raw), "}, (app) => {")
	if !found {
		t.Fatalf("%s: could not find the up/down boundary", sessionLineagesMigration)
	}
	return up, down
}

func TestSessionLineagesMigrationShape(t *testing.T) {
	up, down := splitSessionLineagesMigration(t)
	field := func(kind, name, props string) string {
		return fmt.Sprintf(`{ type: %q, name: %q, %s }`, kind, name, props)
	}
	for _, want := range []string{
		`name: "session_lineages"`,
		field("number", "year", "required: true, presentable: false, min: 2000, max: 2100, onlyInt: true"),
		field("number", "session_cm_id", "required: true, presentable: false, min: 1, max: null, onlyInt: true"),
		field("text", "lineage_key", "required: true, presentable: true, min: 1, max: 64, "+
			`pattern: "^[A-Z][A-Z0-9]*:[A-Za-z0-9-]+$"`),
		field("select", "role", "required: true, presentable: false, "+
			`values: ["member", "part", "placeholder", "duplicate"], maxSelect: 1`),
		field("number", "lineage_season", "required: false, presentable: false, min: null, max: null, onlyInt: true"),
		field("text", "note", `required: false, presentable: false, min: 0, max: 500, pattern: ""`),
		field("text", "reviewed_name", `required: false, presentable: false, min: 0, max: 200, pattern: ""`),
		field("autodate", "created", "required: false, presentable: false, onCreate: true, onUpdate: false"),
		field("autodate", "updated", "required: false, presentable: false, onCreate: true, onUpdate: true"),
		"CREATE UNIQUE INDEX `idx_session_lineages_year_cm` ON `session_lineages` (`year`, `session_cm_id`)",
	} {
		if !strings.Contains(up, want) {
			t.Errorf("up must contain %q", want)
		}
	}
	if strings.Contains(up, `name: "theme"`) {
		t.Error("the collection carries no theme field")
	}
	if strings.Contains(up, "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
	if !strings.Contains(down, `app.delete(app.findCollectionByNameOrId("session_lineages"))`) {
		t.Error("down must delete session_lineages")
	}
}

// In PocketBase an API rule of "" is PUBLIC and null is superuser-only. The
// collection holds real session ids and program labels, so a signed-in user may read it
// (the board's resolver runs as them) and nobody writes through the collection API: the
// lineage edit route, which checks a permission and writes an audit row, writes it as the app.
func TestSessionLineagesMigrationRules(t *testing.T) {
	up, _ := splitSessionLineagesMigration(t)
	want := map[string]string{
		"listRule":   "'@request.auth.id != \"\"'",
		"viewRule":   "'@request.auth.id != \"\"'",
		"createRule": "null",
		"updateRule": "null",
		"deleteRule": "null",
	}
	rules := aidRuleLine.FindAllStringSubmatch(up, -1)
	if len(rules) != len(want) {
		t.Fatalf("declares %d rules, want %d", len(rules), len(want))
	}
	for _, rule := range rules {
		if got := strings.TrimSpace(rule[2]); got != want[rule[1]] {
			t.Errorf("%s = %s, want %s", rule[1], got, want[rule[1]])
		}
	}
	if strings.Contains(up, `Rule: ""`) || strings.Contains(up, `Rule: ''`) {
		t.Error(`a rule of "" is PUBLIC in PocketBase`)
	}
}
