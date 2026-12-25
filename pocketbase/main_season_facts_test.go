package main

import (
	"os"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/seasonfacts"
)

// Every fee and aid deadline save on Manage > Registration goes through these two routes. main() is not callable from
// a test, so the registration is pinned by source.
func TestMainServesTheSeasonFactsRoutes(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "seasonfacts.RegisterRoutes(e)") {
		t.Error("main.go must call seasonfacts.RegisterRoutes(e)")
	}
	// test_season_facts_service.py pins the same two paths on FastAPI's side.
	if seasonfacts.DeadlinePath != "/api/custom/season-facts/aid-deadline" ||
		seasonfacts.PricesPath != "/api/custom/season-facts/session-prices" {
		t.Errorf("FastAPI calls other paths than %s and %s", seasonfacts.DeadlinePath, seasonfacts.PricesPath)
	}
}
