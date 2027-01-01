package main

import (
	"os"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/seasonfacts"
)

// Every fee, aid deadline and cancelled session save on Manage > Registration goes through these routes. main() is not
// callable from a test, so the registration is pinned by source.
func TestMainServesTheSeasonFactsRoutes(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "seasonfacts.RegisterRoutes(e)") {
		t.Error("main.go must call seasonfacts.RegisterRoutes(e)")
	}
	// test_season_facts_service.py and test_season_cancellations_service.py pin the same paths on FastAPI's side.
	if seasonfacts.DeadlinePath != "/api/custom/season-facts/aid-deadline" ||
		seasonfacts.PricesPath != "/api/custom/season-facts/session-prices" ||
		seasonfacts.CancelledPath != "/api/custom/season-facts/cancelled-sessions" {
		t.Errorf("FastAPI calls other paths than %s, %s and %s", seasonfacts.DeadlinePath, seasonfacts.PricesPath,
			seasonfacts.CancelledPath)
	}
}
