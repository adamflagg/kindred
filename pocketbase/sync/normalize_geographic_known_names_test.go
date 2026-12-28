package sync

import (
	"slices"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// The matcher groups each season's spellings on its own. So that a group keeps its name from one season to the next,
// the job sends along the names staff saved and the ones last season ended with.
// bunking/geo_normalizer/normalizer.py decides which wins.

func (s *geoSeason) expectKnown(category string, want ...knownName) {
	s.t.Helper()
	if got := s.known[category]; !slices.Equal(got, want) {
		s.t.Errorf("%s names sent = %v, want %v", category, got, want)
	}
}

func TestKnownNames_WhatStaffSavedIsSent(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		save func(*geoSeason)
		want []knownName
	}{
		"approved": {func(s *geoSeason) {
			s.override("canonical", categorySchool, map[string]any{"canonical_name": "Oakwood Academy"})
		}, []knownName{{Name: "Oakwood Academy", Kind: nameApproved}}},
		// Without its country a school abroad would name a group here.
		"approved abroad": {func(s *geoSeason) {
			s.override("canonical", categorySchool,
				map[string]any{"canonical_name": "Rivertown Primary", "address_country": "GB"})
		}, []knownName{{Name: "Rivertown Primary", Kind: nameApproved, Country: "GB"}}},
		"created under the name it had": {func(s *geoSeason) {
			s.override("canonical", categorySchool,
				map[string]any{"raw_value": "Oakwood Academy", "canonical_name": "Oakwood Academy"})
		}, []knownName{{Name: "Oakwood Academy", Kind: nameApproved}}},
		"rejected": {func(s *geoSeason) {
			s.override("rejected", categorySchool, map[string]any{"canonical_name": "Oakwood Academy"})
		}, []knownName{{Name: "Oakwood Academy", Kind: nameSaved}}},
		"merged": {func(s *geoSeason) {
			s.merge(categorySchool, "Oakwood Academy", "Oakwood Day School")
		}, []knownName{{Name: "Oakwood Academy", Kind: nameSaved}, {Name: "Oakwood Day School", Kind: nameSaved}}},
		"a whole group renamed": {func(s *geoSeason) {
			s.override("canonical", categorySchool, map[string]any{
				"raw_value": "Oakwod", "canonical_name": "Oakwood Academy", "merged_into": "Oakwood Academy",
			})
		}, []knownName{{Name: "Oakwod", Kind: nameSaved}, {Name: "Oakwood Academy", Kind: nameSaved}}},
		"one spelling fixed": {func(s *geoSeason) {
			s.alias(categorySchool, "Oakwod", "Oakwood Academy")
		}, []knownName{{Name: "Oakwod", Kind: nameOneSpelling}, {Name: "Oakwood Academy", Kind: nameSaved}}},
		// Auto-fill looks up a spot. Nobody chose the name.
		"a spot looked up": {func(s *geoSeason) {
			s.override("canonical", categorySchool,
				map[string]any{"canonical_name": "Oakwood Academy", "nominatim_status": "resolved"})
		}, nil},
		"saved for next season": {func(s *geoSeason) {
			s.override("canonical", categorySchool,
				map[string]any{"canonical_name": "Oakwood Academy", "year": overrideYear + 1})
		}, []knownName{{Name: "Oakwood Academy", Kind: nameApproved}}},
		"saved for the season after next": {func(s *geoSeason) {
			s.override("canonical", categorySchool,
				map[string]any{"canonical_name": "Oakwood Academy", "year": overrideYear + 2})
		}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, nil)
			s.camper(map[string]any{"school": "Riverside Elementary", "address_city": "Oakdale", "address_state": "CA"})
			tc.save(s)

			s.mustSync()

			s.expectKnown(categorySchool, tc.want...)
			s.expectKnown(categoryCity)
		})
	}
}

// A season the nightly no longer redoes keeps the names it ended with.
func TestKnownNames_AClosedSeasonSendsTheNamesItEndedWith(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	for _, row := range []map[string]any{
		{"category": categorySchool, "normalized_value": "The Oaks", "address_country": "US"},
		{"category": categorySchool, "normalized_value": "The Oaks", "address_country": "US"},
		{"category": categorySchool, "normalized_value": "Rivertown Primary", "address_country": "GB"},
		{"category": categoryCity, "normalized_value": "Oakdale, CA", "address_country": ""},
		{"category": categorySchool, "normalized_value": "Two seasons ago", "year": overrideYear - 2},
	} {
		if row["year"] == nil {
			row["year"] = overrideYear - 1
		}
		s.save("normalized_mappings", row)
	}
	s.camper(map[string]any{"school": "Oaks", "address_city": "Oakdale", "address_state": "CA"})

	s.mustSync()

	s.expectKnown(categorySchool,
		knownName{Name: "Rivertown Primary", Kind: nameLastSeason, Country: "GB"},
		knownName{Name: "The Oaks", Kind: nameLastSeason, Country: "US"})
	s.expectKnown(categoryCity, knownName{Name: "Oakdale, CA", Kind: nameLastSeason})
}

// The nightly does this season before last season. Reading the names last season was left with the night before would
// bring back, for one more day, a name staff had just undone.
func TestKnownNames_LastSeasonIsWorkedOutAgainWhileItIsStillSynced(t *testing.T) {
	t.Parallel()
	seasons, err := SyncedSeasons(time.Now())
	if err != nil {
		t.Fatal(err)
	}
	this, last := seasons[0], seasons[1]
	s := newGeoSeason(t, map[string]string{"oakwod": "Oakwood Academy"})
	enrolled := func(year int, school string) *core.Record {
		person := s.save("persons", map[string]any{"school": school, "year": year})
		s.save("attendees", map[string]any{"person": person.Id, "session": s.session.Id, "year": year})
		return person
	}
	before := enrolled(last, "oakwod")
	enrolled(this, "Riverside Elementary")
	s.save("normalized_mappings", map[string]any{
		"category": categorySchool, "normalized_value": "An Undone Name", "year": last, "person": before.Id,
	})

	n := NewNormalizeGeographicSync(s.app)
	n.Year, n.APIURL = this, s.apiURL
	if err := n.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}

	s.expectKnown(categorySchool, knownName{Name: "Oakwood Academy", Kind: nameLastSeason})
	s.expectMapped("last season's camper", before, categorySchool, "An Undone Name") // only read, not written
}
