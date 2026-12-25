package main

import (
	"os"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/geonames"
)

// Undo on Geographic Data goes through this route. main() is not callable from a test, so the registration is pinned
// by source.
func TestMainServesTheGeoUndoRoute(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "geonames.RegisterRoute(e)") {
		t.Error("main.go must call geonames.RegisterRoute(e)")
	}
	// test_geo_saved_names.py pins the same path on FastAPI's side.
	if geonames.UndoPath != "/api/custom/geo/undo-saved-name" {
		t.Errorf("FastAPI calls another path than %s", geonames.UndoPath)
	}
}
