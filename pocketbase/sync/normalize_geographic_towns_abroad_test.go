package sync

import (
	"context"
	"slices"
	"testing"
	"time"
)

// These run one after the other: withNow changes the clock for the whole package, and Setenv the season's override.

func TestTownsAbroad_AreLookedUpInASyncedSeason(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC))
	s := newGeoSeason(t, nil)
	s.camper(map[string]any{"address_city": "London"})

	s.mustSync()

	if want := []string{"2026"}; !slices.Equal(s.spotsOf, want) {
		t.Errorf("looked up the towns of %v, want %v", s.spotsOf, want)
	}
}

func TestTownsAbroad_AClosedSeasonAsksNothing(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, time.Date(2028, 6, 1, 12, 0, 0, 0, time.UTC))
	s := newGeoSeason(t, nil)
	s.camper(map[string]any{"address_city": "London"})

	s.mustSync()

	if len(s.spotsOf) != 0 {
		t.Errorf("looked up the towns of %v, a closed season", s.spotsOf)
	}
}

func TestTownsAbroad_ADryRunAsksNothing(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC))
	s := newGeoSeason(t, nil)
	s.camper(map[string]any{"address_city": "London"})
	n := NewNormalizeGeographicSync(s.app)
	n.Year, n.APIURL, n.DryRun = overrideYear, s.apiURL, true

	if err := n.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}

	if len(s.spotsOf) != 0 {
		t.Errorf("looked up the towns of %v in a dry run", s.spotsOf)
	}
}

func TestTownsAbroad_AFailedLookupKeepsTheNames(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC))
	s := newGeoSeason(t, map[string]string{"londn": "London, "})
	camper := s.camper(map[string]any{"address_city": "londn"})
	s.apiURL = failRoute(t, s.apiURL, townsAbroadPath)

	stats := s.mustSync()

	s.expect("camper", camper, "normalized_city", "London, ")
	if stats.Errors != 0 {
		t.Errorf("Errors = %d: a town without its dot is no failed run", stats.Errors)
	}
}
