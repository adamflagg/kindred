package main

import (
	"maps"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// Who pays, PR 4 (drop the old fields): the per-line classification that aid_sources.payer and aid_fund_terms
// replaced. Asserts on the migration FILE (tests.NewTestApp() does not run JS migrations). Located by suffix, so the
// number the stack gives it never breaks the test.
func aidWhoPaysDropMigration(t *testing.T) string {
	t.Helper()
	matches, err := filepath.Glob("pb_migrations/*_aid_who_pays_drop_legacy.js")
	if err != nil || len(matches) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_aid_who_pays_drop_legacy.js, got %v (err %v)", matches, err)
	}
	return matches[0]
}

// The spec's list, and nothing else: pays_after_camp_aid lives on aid_fund_terms since PR 1, and aid_grants keeps its
// own grantor_key.
var aidWhoPaysDroppedFields = map[string][]string{
	"aid_sources": {"classified_by", "counts_as_aid", "counts_toward_budget", "funder_type", "grantor_key",
		"implied_program_families", "incentive", "source_family"},
	"aid_postings": {"counts_toward_budget", "funder_type", "source_family"},
	"aid_grantors": {"aliases", "contacts", "covers_canteen", "eligibility", "full_coverage", "pays_after_camp_aid"},
}

var (
	aidMigrationCollectionVar = regexp.MustCompile(`const (\w+) = app\.findCollectionByNameOrId\("(\w+)"\)`)
	aidMigrationRemoveField   = regexp.MustCompile(`(\w+)\.fields\.removeByName\("(\w+)"\)`)
	aidMigrationAddField      = regexp.MustCompile(`(\w+)\.fields\.add\(new Field\((\{.*\})\)\)`)
	aidMigrationFieldName     = regexp.MustCompile(`name: "(\w+)"`)
)

// fieldsByCollection maps each collection to the field names the pattern's calls name, through the file's
// `const x = app.findCollectionByNameOrId("...")` bindings.
func aidMigrationFieldsByCollection(t *testing.T, src string, call *regexp.Regexp) map[string][]string {
	t.Helper()
	vars := map[string]string{}
	for _, m := range aidMigrationCollectionVar.FindAllStringSubmatch(src, -1) {
		vars[m[1]] = m[2]
	}
	out := map[string][]string{}
	for _, m := range call.FindAllStringSubmatch(src, -1) {
		collection, ok := vars[m[1]]
		if !ok {
			t.Fatalf("%q is not bound to a collection by findCollectionByNameOrId", m[1])
		}
		name := m[2]
		if call == aidMigrationAddField {
			found := aidMigrationFieldName.FindStringSubmatch(m[2])
			if found == nil {
				t.Fatalf("field without a name: %s", m[2])
			}
			name = found[1]
		}
		out[collection] = append(out[collection], name)
	}
	for k := range out {
		slices.Sort(out[k])
	}
	return out
}

func aidWhoPaysDropHalves(t *testing.T) (up, down string) {
	t.Helper()
	path := aidWhoPaysDropMigration(t)
	up = readAidMigrationUp(t, path)
	content := readMigration(t, path)
	_, down, _ = strings.Cut(content, "}, (app) => {")
	return up, down
}

func TestAidWhoPaysDropMigrationRemovesExactlyTheOldFields(t *testing.T) {
	t.Parallel()
	up, _ := aidWhoPaysDropHalves(t)
	got := aidMigrationFieldsByCollection(t, up, aidMigrationRemoveField)
	if !maps.EqualFunc(got, aidWhoPaysDroppedFields, slices.Equal) {
		t.Errorf("up removes %v, want exactly %v", got, aidWhoPaysDroppedFields)
	}
	for _, forbidden := range []string{".delete(", "DELETE FROM", "DROP TABLE", "fields.add("} {
		if strings.Contains(up, forbidden) {
			t.Errorf("up must only drop the listed columns; found %s", forbidden)
		}
	}
}

// down re-adds every dropped field with the definition the migration that created it used (1500000196 aid_sources,
// 1500000198 aid_postings, 1500000210 aid_grantors and aid_sources.grantor_key, 1500000217 pays_after_camp_aid,
// 1500000229 aid_sources.incentive). It cannot restore the values: export_legacy_classification.py keeps those.
func TestAidWhoPaysDropMigrationDownRestoresTheOriginalDefinitions(t *testing.T) {
	t.Parallel()
	_, down := aidWhoPaysDropHalves(t)
	got := aidMigrationFieldsByCollection(t, down, aidMigrationAddField)
	if !maps.EqualFunc(got, aidWhoPaysDroppedFields, slices.Equal) {
		t.Errorf("down re-adds %v, want exactly %v", got, aidWhoPaysDroppedFields)
	}
	families := `values: ["camp_fa", "one_happy_camper", "synagogue_federation", "new_israeli", "pj", "jfcs", ` +
		`"jfam_incentive", "named_fund", "other_outside", "application_marker", "placeholder", "unclassified"]`
	funderType := `{ type: "select", name: "funder_type", required: true, presentable: false, ` +
		`values: ["camp", "outside", "incentive", "unknown"], maxSelect: 1 }`
	for _, want := range []string{
		`sources.fields.add(new Field({ type: "select", name: "source_family", required: true, presentable: false, ` +
			families + `, maxSelect: 1 }))`,
		`sources.fields.add(new Field(` + funderType + `))`,
		`sources.fields.add(new Field({ type: "bool", name: "counts_as_aid", required: false, presentable: false }))`,
		`sources.fields.add(new Field({ type: "bool", name: "counts_toward_budget", required: false, ` +
			`presentable: false }))`,
		`sources.fields.add(new Field({ type: "json", name: "implied_program_families", required: false, ` +
			`presentable: false, maxSize: 2000 }))`,
		`sources.fields.add(new Field({ type: "select", name: "classified_by", required: true, presentable: false, ` +
			`values: ["unclassified", "config_file", "staff"], maxSelect: 1 }))`,
		`sources.fields.add(new Field({ type: "text", name: "grantor_key", required: false, presentable: false, ` +
			`min: 0, max: 60, pattern: "" }))`,
		`sources.fields.add(new Field({ type: "bool", name: "incentive", required: false, presentable: false }))`,
		`postings.fields.add(new Field({ type: "select", name: "source_family", required: true, presentable: false, ` +
			families + `, maxSelect: 1 }))`,
		`postings.fields.add(new Field(` + funderType + `))`,
		`postings.fields.add(new Field({ type: "bool", name: "counts_toward_budget", required: false, ` +
			`presentable: false }))`,
		`grantors.fields.add(new Field({ type: "json", name: "aliases", required: false, presentable: false, ` +
			`maxSize: 20000 }))`,
		`grantors.fields.add(new Field({ type: "bool", name: "full_coverage", required: false, presentable: false }))`,
		`grantors.fields.add(new Field({ type: "select", name: "covers_canteen", required: true, presentable: false, ` +
			`values: ["unknown", "yes", "no"], maxSelect: 1 }))`,
		`grantors.fields.add(new Field({ type: "text", name: "eligibility", required: false, presentable: false, ` +
			`min: 0, max: 2000, pattern: "" }))`,
		`grantors.fields.add(new Field({ type: "text", name: "contacts", required: false, presentable: false, ` +
			`min: 0, max: 2000, pattern: "" }))`,
		`grantors.fields.add(new Field({ type: "bool", name: "pays_after_camp_aid", required: false, ` +
			`presentable: false }))`,
	} {
		if !strings.Contains(down, want) {
			t.Errorf("down is missing %s", want)
		}
	}
	if strings.Contains(down, "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
}

func TestAidWhoPaysDropMigrationStartsWithTheTypesReference(t *testing.T) {
	t.Parallel()
	content := readMigration(t, aidWhoPaysDropMigration(t))
	if !strings.HasPrefix(content, `/// <reference path="../pb_data/types.d.ts" />`) {
		t.Error("a migration starts with the types reference")
	}
}
