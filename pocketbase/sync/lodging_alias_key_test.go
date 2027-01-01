package sync

import (
	"encoding/json"
	"os"
	"testing"
)

// The pages look a typed cabin name up in lodging_name_meanings by a key they make themselves
// (housing_lookup_key, api/services/lodging_rules.py). tests/unit/api/services/test_housing_lookup_key.py runs the
// same cases on that side: a key that differs finds no line, and the page shows the typed words.
func TestAliasLookupKey_ThePagesMakeTheSameKey(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("../../tests/fixtures/cabin_name_key_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Case  string `json:"case"`
		Typed string `json:"typed"`
		Key   string `json:"key"`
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
			if got := AliasLookupKey(tc.Typed); got != tc.Key {
				t.Errorf("AliasLookupKey(%q) = %q, want %q", tc.Typed, got, tc.Key)
			}
		})
	}
}
