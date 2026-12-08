package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// Who pays, PR 1 (add and fill): aid_sources.payer and decided_at, aid_grantors.notes, the season-scoped
// aid_fund_terms collection, and a backfill that decides every line's payer BY RULE from the old fields. Asserts on
// the migration FILE (tests.NewTestApp() does not run JS migrations);
// pocketbase/rbac/financial_aid_rules_booted_test.go
// checks every aid_ collection's booted rules in CI. Located by suffix, so the number the stack gives it never breaks
// the test.
func aidWhoPaysMigration(t *testing.T) string {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_aid_who_pays.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_aid_who_pays.js, got %v (err %v)", matches, err)
	}
	return matches[0]
}

func TestAidWhoPaysMigrationAddsThePayerFields(t *testing.T) {
	t.Parallel()
	up := readAidMigrationUp(t, aidWhoPaysMigration(t))
	for _, want := range []string{
		`sources.fields.add(new Field({ type: "text", name: "payer", required: false, presentable: false, ` +
			`min: 0, max: 60, pattern: "" }))`,
		`sources.fields.add(new Field({ type: "date", name: "decided_at", required: false, presentable: false, ` +
			`min: "", max: "" }))`,
		`grantors.fields.add(new Field({ type: "text", name: "notes", required: false, presentable: false, ` +
			`min: 0, max: 2000, pattern: "" }))`,
	} {
		if !strings.Contains(up, want) {
			t.Errorf("missing %s", want)
		}
	}
	if strings.Contains(up, "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
}

func TestAidWhoPaysMigrationCreatesFundTerms(t *testing.T) {
	t.Parallel()
	up := readAidMigrationUp(t, aidWhoPaysMigration(t))
	if !strings.Contains(up, `name: "aid_fund_terms"`) {
		t.Error("must create aid_fund_terms")
	}
	rules := aidRuleLine.FindAllStringSubmatch(up, -1)
	if len(rules) != 5 {
		t.Errorf("declares %d rules, want 5", len(rules))
	}
	for _, rule := range rules {
		if strings.TrimSpace(rule[2]) != "null" {
			t.Errorf("%s = %s, want null (spec 14.3)", rule[1], rule[2])
		}
	}
	for _, want := range []string{
		`{ type: "text", name: "fund_key", required: true, presentable: true, ` +
			`min: 1, max: 60, pattern: "^[a-z][a-z0-9_]*$" }`,
		`{ type: "number", name: "year", required: true, presentable: false, min: 2017, max: 2100, onlyInt: true }`,
		`{ type: "select", name: "side", required: true, presentable: false, values: ["camp", "outside"], maxSelect: 1 }`,
		`{ type: "bool", name: "by_request", required: false, presentable: false }`,
		`{ type: "json", name: "program_families", required: false, presentable: false, maxSize: 2000 }`,
		`{ type: "bool", name: "incentive", required: false, presentable: false }`,
		`{ type: "bool", name: "pays_after_camp_aid", required: false, presentable: false }`,
		`{ type: "select", name: "aid_form_question", required: false, presentable: false, ` +
			`values: ["one_happy_camper", "synagogue"], maxSelect: 1 }`,
		`{ type: "date", name: "changed_at", required: false, presentable: false, min: "", max: "" }`,
		"CREATE UNIQUE INDEX `idx_aid_fund_terms_fund_key_year` ON `aid_fund_terms` (`fund_key`, `year`)",
	} {
		if !strings.Contains(up, want) {
			t.Errorf("missing %s", want)
		}
	}
}

// The backfill decides by rule and never defaults: a line it cannot place by rule (an outside line with no grantor,
// a fund whose lines disagree) stops the migration with the list, so it is fixed by hand before the deploy. It deletes
// nothing.
func TestAidWhoPaysMigrationBackfillStopsInsteadOfGuessing(t *testing.T) {
	t.Parallel()
	up := readAidMigrationUp(t, aidWhoPaysMigration(t))
	for _, want := range []string{"throw new Error(", "who-pays backfill stopped"} {
		if !strings.Contains(up, want) {
			t.Errorf("missing %s", want)
		}
	}
	if strings.Contains(up, ".delete(") {
		t.Error("the up migration must delete nothing")
	}
}

// Spec 6's "two pools" check without the season's rules: a fund whose lines carry different non-empty
// implied_program_families sets (compared sorted; a line with none does not vote) stops instead of taking a union.
func TestAidWhoPaysMigrationStopsWhenAFundsLinesDisagreeOnFamilies(t *testing.T) {
	t.Parallel()
	up := readAidMigrationUp(t, aidWhoPaysMigration(t))
	for _, want := range []string{
		`const familySet = Array.from(new Set(families)).sort().join(",")`,
		`if (families.length > 0) {`,
		`vote.familySets[familySet] = true`,
		`if (Object.keys(vote.familySets).length > 1) {`,
		`stops.push({ grantor: fundKey, reason: "its lines carry different program families" })`,
	} {
		if !strings.Contains(up, want) {
			t.Errorf("missing %s", want)
		}
	}
}

// The new own_aid grantor carries the same timestamp as its terms row's changed_at (the latest updated of the lines
// it absorbs), written by SQL so the save's "now" does not read as a change to today's check on grantors' updated.
func TestAidWhoPaysMigrationDatesOwnAidLikeItsLines(t *testing.T) {
	t.Parallel()
	up := readAidMigrationUp(t, aidWhoPaysMigration(t))
	for _, want := range []string{
		"UPDATE aid_grantors SET created = {:at}, updated = {:at} WHERE id = {:id}",
		`if (decided.ownAidChangedAt !== "") {`,
	} {
		if !strings.Contains(up, want) {
			t.Errorf("missing %s", want)
		}
	}
}

// A grantor key such as "constructor" is valid (GrantorKey), so every object the backfill keys by a stored value has
// no prototype: on a plain {} that key reads an inherited function, which skips the missing-grantor STOP and makes
// the vote write throw.
func TestAidWhoPaysMigrationKeysNoObjectByAnInheritedProperty(t *testing.T) {
	t.Parallel()
	content, err := os.ReadFile(aidWhoPaysMigration(t))
	if err != nil {
		t.Fatal(err)
	}
	file := string(content)
	for _, want := range []string{
		"return Object.create(null)",
		"const grantorByKey = emptyMap()",
		"const votes = emptyMap()",
		"const FORM_QUESTION_BY_FAMILY = Object.assign(Object.create(null), {",
		"families: emptyMap(), familySets: emptyMap(), incentive: emptyMap(), questions: emptyMap()",
	} {
		if !strings.Contains(file, want) {
			t.Errorf("missing %s", want)
		}
	}
	if regexp.MustCompile(`=\s*\{\s*\}|:\s*\{\s*\}`).MatchString(file) {
		t.Error("an object literal {} keyed by a stored value inherits Object.prototype; use emptyMap()")
	}
}

// down deletes every own_aid grantor, so up must be the only maker of one: an own_aid grantor that already exists
// STOPs the backfill (never reused, never guessed), and up creates its own unconditionally.
func TestAidWhoPaysMigrationStopsOnAnExistingOwnAid(t *testing.T) {
	t.Parallel()
	up := readAidMigrationUp(t, aidWhoPaysMigration(t))
	want := `stops.push({ grantor: OWN_AID, ` +
		`reason: "an own_aid grantor already exists; the backfill makes that fund itself" })`
	if !strings.Contains(up, want) {
		t.Errorf("missing %s", want)
	}
	if strings.Contains(up, "hasOwnAid") {
		t.Error("up must not reuse an existing own_aid grantor (down would delete one it did not make)")
	}
}

// Words that appear in funding-source names but name no funder on their own. "Camp" is the generic camp-side fund's
// name ("Camp's own aid"); the rest are ordinary words a comment may need.
var aidWhoPaysGenericWords = []string{
	"Award", "Back", "Camp", "Camper", "Campership", "Children", "Community", "County", "East", "Family",
	"Federation", "Foundation", "Fund", "Grant", "Greater", "Incentive", "New", "North", "Northern", "One",
	"Quest", "Services", "Small", "Summer", "Synagogue",
}

var aidWhoPaysCapitalisedWord = regexp.MustCompile(`\b[A-Z][A-Za-z]+\b`)

// aidWhoPaysFunderWords reads the capitalised words of the private config's source names (kindred-local). It skips
// when the file is absent (CI), empty, unreadable as JSON, or names nothing, so only a checkout holding the real
// names runs the check.
func aidWhoPaysFunderWords(t *testing.T) []string {
	t.Helper()
	raw, err := os.ReadFile("../config/aid_sources.local.json")
	if errors.Is(err, fs.ErrNotExist) {
		t.Skip("config/aid_sources.local.json absent (CI has no private config)")
	}
	if err != nil {
		t.Fatalf("read config/aid_sources.local.json: %v", err)
	}
	if strings.TrimSpace(string(raw)) == "" {
		t.Skip("config/aid_sources.local.json is empty")
	}
	var doc any
	if err = json.Unmarshal(raw, &doc); err != nil {
		t.Skipf("config/aid_sources.local.json is not JSON: %v", err)
	}
	var entries []any
	switch v := doc.(type) {
	case []any:
		entries = v
	case map[string]any:
		entries, _ = v["sources"].([]any)
	}
	seen := map[string]bool{}
	for _, e := range entries {
		row, _ := e.(map[string]any)
		name, _ := row["source_name"].(string)
		for _, word := range aidWhoPaysCapitalisedWord.FindAllString(name, -1) {
			if !slices.Contains(aidWhoPaysGenericWords, word) {
				seen[word] = true
			}
		}
	}
	if len(seen) == 0 {
		t.Skip("config/aid_sources.local.json names no source")
	}
	words := make([]string, 0, len(seen))
	for w := range seen {
		words = append(words, w)
	}
	slices.Sort(words)
	return words
}

// The repository is public: the backfill works by rule, never by a funder's name, and the one fund it creates is the
// generic own_aid.
func TestAidWhoPaysMigrationNamesNoFunder(t *testing.T) {
	t.Parallel()
	content, err := os.ReadFile(aidWhoPaysMigration(t))
	if err != nil {
		t.Fatal(err)
	}
	file := string(content)
	for _, want := range []string{`"own_aid"`, `"Camp's own aid"`} {
		if !strings.Contains(file, want) {
			t.Errorf("missing %s", want)
		}
	}
	lowered := strings.ToLower(file)
	for _, word := range aidWhoPaysFunderWords(t) {
		if regexp.MustCompile(`\b` + regexp.QuoteMeta(strings.ToLower(word)) + `\b`).MatchString(lowered) {
			// The word itself is private, so the failure names only its length.
			t.Errorf("the migration contains a word from a funding source's name (%d letters)", len(word))
		}
	}
}

// The camp's own funds are the "camp" side: the camp's name is never a stored value or a comment. The name comes from
// the private branding config (kindred-local), so the check runs only where that file is present.
func TestAidWhoPaysMigrationNamesNoCamp(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("../config/branding.local.json")
	if errors.Is(err, fs.ErrNotExist) {
		t.Skip("config/branding.local.json absent (CI has no private config)")
	}
	if err != nil {
		t.Fatalf("read config/branding.local.json: %v", err)
	}
	var branding struct {
		CampName      string `json:"camp_name"`
		CampNameShort string `json:"camp_name_short"`
	}
	if err = json.Unmarshal(raw, &branding); err != nil {
		t.Skipf("config/branding.local.json is not JSON: %v", err)
	}
	content, err := os.ReadFile(aidWhoPaysMigration(t))
	if err != nil {
		t.Fatal(err)
	}
	file := strings.ToLower(string(content))
	checked := map[string]bool{}
	for _, word := range aidWhoPaysCapitalisedWord.FindAllString(branding.CampName+" "+branding.CampNameShort, -1) {
		if slices.Contains(aidWhoPaysGenericWords, word) || checked[word] {
			continue
		}
		checked[word] = true
		if regexp.MustCompile(`\b` + regexp.QuoteMeta(strings.ToLower(word)) + `\b`).MatchString(file) {
			t.Errorf("the migration names the camp (a %d-letter word); its own funds are the \"camp\" side", len(word))
		}
	}
	if len(checked) == 0 {
		t.Skip("config/branding.local.json names no camp")
	}
}
