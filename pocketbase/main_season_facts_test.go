package main

import (
	"os"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/seasonfacts"
)

// Every fee and aid deadline save on Manage > Registration goes through these two routes. main() is not callable from
// a test, so the registration is pinned by source, and so is the path FastAPI calls.
func TestSeasonFactsRoutesAreServedWhereFastAPICallsThem(t *testing.T) {
	for path, wants := range map[string][]string{
		"main.go": {"seasonfacts.RegisterRoutes(e)"},
		"../api/services/season_facts_repository.py": {
			`"` + seasonfacts.DeadlinePath + `"`, `"` + seasonfacts.PricesPath + `"`,
		},
	} {
		src, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		for _, want := range wants {
			if !strings.Contains(string(src), want) {
				t.Errorf("%s must hold %s", path, want)
			}
		}
	}
}
