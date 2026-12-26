package sync

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// A synagogue name that several towns have (question 152). Which one is near a town is decided in
// Python (bunking/geo_normalizer/shared_congregations.py); these check that every family is asked
// about with its own town, and that staff's word wins over the answer.

const sharedTemple = "Temple Quillfeather"

// templeFamily is a camper from town whose family wrote answer.
func (s *geoSeason) templeFamily(town, answer string) *core.Record {
	s.t.Helper()
	fields := map[string]any{}
	if town != "" {
		fields = map[string]any{"address_city": town, "address_state": "CA"}
	}
	camper := s.camper(fields)
	s.congregation(camper, answer)
	return camper
}

func newTempleSeason(t *testing.T) *geoSeason {
	t.Helper()
	s := newGeoSeason(t, map[string]string{"temple quilfeather": sharedTemple})
	s.near = map[string]string{
		sharedTemple + "|Ambervale, CA": "Temple Quillfeather Ambervale",
		sharedTemple + "|Larkmoor, CA":  "Quillfeather (Larkmoor, CA)",
	}
	return s
}

func TestCongregationsNear_EveryFamilyGetsTheOneNearIt(t *testing.T) {
	t.Parallel()
	s := newTempleSeason(t)
	near := s.templeFamily("Ambervale", sharedTemple)
	elsewhere := s.templeFamily("Larkmoor", sharedTemple)
	unchanged := s.templeFamily("Coldwater Bend", sharedTemple)
	noAddress := s.templeFamily("", sharedTemple)

	s.mustSync()

	for _, tc := range []struct {
		who    string
		person *core.Record
		want   string
	}{
		{"near another one", near, "Temple Quillfeather Ambervale"},
		{"from elsewhere", elsewhere, "Quillfeather (Larkmoor, CA)"},
		{"near the listed one", unchanged, sharedTemple},
		{"no address", noAddress, sharedTemple},
	} {
		s.expect(tc.who, tc.person, "normalized_congregation", tc.want)
		s.expectMapped(tc.who, tc.person, categoryCongregation, tc.want)
	}
}

func TestCongregationsNear_AsksOnceForEachAnswerAndTown(t *testing.T) {
	t.Parallel()
	s := newTempleSeason(t)
	s.templeFamily("Ambervale", sharedTemple)
	s.templeFamily("Ambervale", sharedTemple)
	s.templeFamily("Larkmoor", "temple quilfeather")

	s.mustSync()

	want := []townAnswer{
		{Value: sharedTemple, Name: sharedTemple, Town: "Ambervale, CA"},
		{Value: "temple quilfeather", Name: sharedTemple, Town: "Larkmoor, CA"},
	}
	if !slices.Equal(s.askedOf, want) {
		t.Errorf("asked %+v, want %+v", s.askedOf, want)
	}
}

func TestCongregationsNear_StaffsWordIsTheLastOne(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		save func(*geoSeason)
		want string
	}{
		"the words renamed": {
			func(s *geoSeason) { s.alias(categoryCongregation, sharedTemple, "Quillfeather Shul") }, "Quillfeather Shul",
		},
		"the words merged": {
			func(s *geoSeason) { s.merge(categoryCongregation, sharedTemple, "Quillfeather Shul") }, "Quillfeather Shul",
		},
		"the words approved": {
			func(s *geoSeason) {
				s.override("canonical", categoryCongregation, map[string]any{"canonical_name": sharedTemple})
			},
			sharedTemple,
		},
		"the one near it merged": {
			func(s *geoSeason) {
				s.merge(categoryCongregation, "Temple Quillfeather Ambervale", "Quillfeather Shul")
			},
			"Quillfeather Shul",
		},
		"the one near it rejected": {
			func(s *geoSeason) {
				s.override("rejected", categoryCongregation, map[string]any{"canonical_name": "Temple Quillfeather Ambervale"})
			},
			sharedTemple,
		},
		// The registrar puts other spellings under the listed name all the time. That says nothing
		// about the families from elsewhere who wrote the name itself.
		"another one merged into it": {
			func(s *geoSeason) { s.merge(categoryCongregation, "Quillfeather Shul", sharedTemple) },
			"Temple Quillfeather Ambervale",
		},
		"another spelling renamed to it": {
			func(s *geoSeason) { s.alias(categoryCongregation, "Quillf.", sharedTemple) },
			"Temple Quillfeather Ambervale",
		},
		"a new name made of another spelling": {
			func(s *geoSeason) {
				s.override("canonical", categoryCongregation,
					map[string]any{"raw_value": "Quillf.", "canonical_name": sharedTemple})
			},
			"Temple Quillfeather Ambervale",
		},
		"a school of the name": {
			func(s *geoSeason) { s.alias(categorySchool, sharedTemple, "Quillfeather Day") },
			"Temple Quillfeather Ambervale",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newTempleSeason(t)
			camper := s.templeFamily("Ambervale", sharedTemple)
			tc.save(s)

			s.mustSync()

			s.expect("camper", camper, "normalized_congregation", tc.want)
		})
	}
}

func TestCongregationsNear_AFailedAnswerEndsTheRunBeforeAnyWrite(t *testing.T) {
	t.Parallel()
	s := newTempleSeason(t)
	camper := s.templeFamily("Ambervale", sharedTemple)
	s.mustSync()
	s.apiURL = failRoute(t, s.apiURL, congregationsNearPath)

	if _, err := s.sync(); err == nil {
		t.Error("the run went on without the answer")
	}
	s.expect("camper", camper, "normalized_congregation", "Temple Quillfeather Ambervale")
}
