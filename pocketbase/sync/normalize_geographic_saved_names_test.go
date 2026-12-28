package sync

import (
	"cmp"
	"encoding/json"
	"os"
	"testing"

	"github.com/pocketbase/dbx"
)

// Undo on Geographic Data tells staff what a name goes back to, from a Python copy of these rules
// (api/services/geo_saved_names.py). tests/unit/api/test_geo_saved_names.py runs the same cases on that side.
func TestGeoOverrides_TheUndoPageReadsThemTheSameWay(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("../../tests/fixtures/geo_saved_name_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Case   string `json:"case"`
		Season int    `json:"season"` // overrideYear when left out, as in a row
		Rows   []struct {
			Kind string `json:"kind"`
			From string `json:"from"`
			To   string `json:"to"`
			Year int    `json:"year"`
		} `json:"rows"`
		Leads map[string]string `json:"leads"`
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("no cases")
	}
	for _, tc := range cases {
		t.Run(tc.Case, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, nil)
			for _, row := range tc.Rows {
				fields := map[string]any{"year": cmp.Or(row.Year, overrideYear)}
				switch row.Kind {
				case "merge":
					fields["canonical_name"], fields["merged_into"] = row.From, row.To
					s.override("merge", categorySchool, fields)
				case "mapping":
					fields["raw_value"], fields["canonical_name"] = row.From, row.To
					s.override("alias", categorySchool, fields)
				case "rename":
					fields["raw_value"], fields["canonical_name"] = row.From, row.To
					s.override("canonical", categorySchool, fields)
				default:
					t.Fatalf("unknown kind %q", row.Kind)
				}
			}
			aliases, merges, _, err := NewNormalizeGeographicSync(s.app).loadGeoOverrides(cmp.Or(tc.Season, overrideYear))
			if err != nil {
				t.Fatal(err)
			}
			for name, want := range tc.Leads {
				if got := followOverrides(name, categorySchool, aliases, merges); got != want {
					t.Errorf("%q leads to %q, want %q", name, got, want)
				}
			}
		})
	}
}

// Undo on Geographic Data deletes the saved row. The run after it is what puts the old name back.
func TestGeoOverrides_AnUndoneChoiceIsGoneAfterTheNextRun(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	merged := s.camper(map[string]any{"school": "Oakwood Academy"})
	mapped := s.camper(map[string]any{"school": "The Oaks"})
	s.merge(categorySchool, "Oakwood Academy", "Oakwood Day School")
	s.alias(categorySchool, "The Oaks", "Oakwood Academy")
	s.mustSync()
	s.expect("the camper whose school was mapped", mapped, "normalized_school", "Oakwood Day School")

	merge, err := s.app.FindFirstRecordByData("geo_overrides", "override_type", "merge")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.app.Delete(merge); err != nil {
		t.Fatal(err)
	}
	s.mustSync()

	s.expect("the camper whose school was merged", merged, "normalized_school", "Oakwood Academy")
	s.expectMapped("the camper whose school was merged", merged, categorySchool, "Oakwood Academy")
	s.expect("the camper whose school was mapped", mapped, "normalized_school", "Oakwood Academy")
	s.expect("what the family wrote", mapped, "school", "The Oaks")
}

// A merge saved with this season open moves last season's campers too. Else a comparison of the two says the place is
// gone, while its families only stand under the new name.
func TestGeoOverrides_ASaveMovesTheSeasonBeforeToo(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	merged := s.camper(map[string]any{"school": "Oakwood Academy"})
	rejected := s.camper(map[string]any{"school": "The Oaks"})
	later := s.camper(map[string]any{"school": "Riverbank"})
	for _, save := range []struct {
		kind   string
		fields map[string]any
	}{
		{"merge", map[string]any{"canonical_name": "Oakwood Academy", "merged_into": "Oakwood Day School"}},
		{"rejected", map[string]any{"canonical_name": "The Oaks"}},
	} {
		save.fields["year"] = overrideYear + 1
		s.override(save.kind, categorySchool, save.fields)
	}
	s.override("merge", categorySchool, map[string]any{
		"canonical_name": "Riverbank", "merged_into": "Riverbank Elementary", "year": overrideYear + 2,
	})

	s.mustSync()

	s.expect("the camper whose school was merged", merged, "normalized_school", "Oakwood Day School")
	s.expectMapped("the camper whose school was merged", merged, categorySchool, "Oakwood Day School")
	if n, err := s.app.CountRecords("normalized_mappings", dbx.HashExp{"person": rejected.Id}); err != nil || n != 0 {
		t.Errorf("%d rows for the rejected name (%v), want 0", n, err)
	}
	s.expect("the camper of a save two seasons on", later, "normalized_school", "Riverbank")
}
