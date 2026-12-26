package main

import (
	"os"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/geonames"
)

// Saving a name on Geographic Data, and Undo, go through these routes. main() is not callable from a test, so the
// registration is pinned by source.
func TestMainServesTheGeoNameRoutes(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "geonames.RegisterRoutes(e)") {
		t.Error("main.go must call geonames.RegisterRoutes(e)")
	}
	// test_geo_saved_names.py pins the same path on FastAPI's side.
	if geonames.UndoPath != "/api/custom/geo/undo-saved-name" || geonames.SavePath != "/api/custom/geo/save-name" {
		t.Errorf("FastAPI calls other paths than %s and %s", geonames.UndoPath, geonames.SavePath)
	}
}
