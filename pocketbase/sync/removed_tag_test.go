package sync

import (
	"slices"
	"testing"
)

// persons.tags cascaded on delete: PocketBase deletes a row whose LAST value of a cascading relation
// goes away, so one tag dropped in CampMinder took every person, in every season, who carried only
// that tag. This runs the real tags job against the real migrated schema (newBootedSyncApp), because
// the bug lives in the relation's cascadeDelete flag and a hand-built fixture would pin its own.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestBootedRemovedTagKeepsItsPeople(t *testing.T) {
	app := newBootedSyncApp(t)
	job := NewPersonTagDefinitionsSync(app, newTestCampMinderClient(t, quietTestYear))
	tags := func(names ...string) fakeCampMinder {
		rows := make([]map[string]any, 0, len(names))
		for _, name := range names {
			rows = append(rows, map[string]any{"Name": name})
		}
		return fakeCampMinder{"persons/tags": rows}
	}
	run := func(names ...string) {
		t.Helper()
		serveCampMinder(t, tags(names...))
		if status := quietVerdict(job); status.Status != statusSuccess {
			t.Fatalf("tags job: status = %q, error = %q", status.Status, status.Error)
		}
	}
	tagID := func(name string) string {
		t.Helper()
		rec, err := app.FindFirstRecordByData("person_tag_defs", "name", name)
		if err != nil {
			t.Fatalf("tag %s: %v", name, err)
		}
		return rec.Id
	}

	run("Alumni", "Volunteer")
	removed, kept := tagID("Alumni"), tagID("Volunteer")

	const onlyRemoved, both = 9500001, 9500002
	years := []int{quietTestYear, 2019}
	for _, year := range years {
		saveRecord(t, app, "persons", map[string]any{
			"cm_id": onlyRemoved, "first_name": "Emma", "last_name": "Johnson", "year": year,
			"tags": []string{removed},
		})
		saveRecord(t, app, "persons", map[string]any{
			"cm_id": both, "first_name": "Liam", "last_name": "Garcia", "year": year,
			"tags": []string{removed, kept},
		})
	}

	run("Volunteer")

	if n := countRows(t, app, "person_tag_defs", "name = 'Alumni'"); n != 0 {
		t.Errorf("the removed tag is still stored (%d rows)", n)
	}
	for _, year := range years {
		for _, person := range []struct {
			cmID int
			tags []string
		}{{onlyRemoved, nil}, {both, []string{kept}}} {
			if !existsByCMID(t, app, "persons", person.cmID, year) {
				t.Errorf("person %d (%d) was deleted with the tag", person.cmID, year)
				continue
			}
			got := findByCMID(t, app, "persons", person.cmID, year).GetStringSlice("tags")
			if !slices.Equal(got, person.tags) {
				t.Errorf("person %d (%d) tags = %v, want %v", person.cmID, year, got, person.tags)
			}
		}
	}
}
