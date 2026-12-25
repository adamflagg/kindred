package sync

import (
	"encoding/json"
	"os"
	"testing"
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
		Case string `json:"case"`
		Rows []struct {
			Kind string `json:"kind"`
			From string `json:"from"`
			To   string `json:"to"`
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
				switch row.Kind {
				case "merge":
					s.merge(categorySchool, row.From, row.To)
				case "mapping":
					s.alias(categorySchool, row.From, row.To)
				case "rename":
					s.override("canonical", categorySchool, map[string]any{"raw_value": row.From, "canonical_name": row.To})
				default:
					t.Fatalf("unknown kind %q", row.Kind)
				}
			}
			aliases, merges, _, err := NewNormalizeGeographicSync(s.app).loadGeoOverrides(overrideYear)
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
