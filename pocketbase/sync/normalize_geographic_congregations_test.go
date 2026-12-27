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

// Without the name for its town the answer would be the listed one far away again, so a rejected
// name stays on the camper, as any rejected name does, and only leaves Geo Data.
func TestCongregationsNear_ARejectedNameIsNotTheListedOneAgain(t *testing.T) {
	t.Parallel()
	for town, name := range map[string]string{
		"Ambervale": "Temple Quillfeather Ambervale",
		"Larkmoor":  "Quillfeather (Larkmoor, CA)",
	} {
		t.Run(town, func(t *testing.T) {
			t.Parallel()
			s := newTempleSeason(t)
			camper := s.templeFamily(town, sharedTemple)
			s.mustSync()
			s.override("rejected", categoryCongregation, map[string]any{"canonical_name": name})

			s.mustSync()

			s.expect("camper", camper, "normalized_congregation", name)
			mapped, err := s.app.FindRecordsByFilter("normalized_mappings",
				"person = '"+camper.Id+"' && normalized_value = '"+sharedTemple+"'", "", 0, 0)
			if err != nil || len(mapped) != 0 {
				t.Errorf("%d mappings to the listed one (%v), want 0", len(mapped), err)
			}
		})
	}
}

// Without a state the town is a guess ("Lafayette" becomes Louisiana's), so the answer stays as it is.
// Abroad there is no state to leave out.
func TestCongregationsNear_ATownWithoutItsStateIsNotAskedAbout(t *testing.T) {
	t.Parallel()
	s := newTempleSeason(t)
	s.near[sharedTemple+"|Ambervale, "] = "Quillfeather (Ambervale)"
	s.near[sharedTemple+"|Foxhollow, "] = "Quillfeather (Foxhollow)"
	noState := s.camper(map[string]any{"address_city": "Ambervale"})
	household := s.save("households", map[string]any{
		"cm_id": 900, "year": overrideYear, "billing_city": "Foxhollow", "billing_country": "GB",
	})
	abroad := s.camper(map[string]any{"address_city": "Foxhollow", "household": household.Id})
	s.congregation(noState, sharedTemple)
	s.congregation(abroad, sharedTemple)

	s.mustSync()

	s.expect("no state", noState, "normalized_congregation", sharedTemple)
	s.expect("abroad", abroad, "normalized_congregation", "Quillfeather (Foxhollow)")
}

// The guess can be a town that other families are asked about, and their answer is not for this one.
func TestCongregationsNear_AGuessedStateNeverTakesTheNeighborsAnswer(t *testing.T) {
	t.Parallel()
	for _, state := range []string{"", ".", "Please select", "not applicable", "N/A", "none"} {
		t.Run("state "+state, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, map[string]string{"Ambervale": "Ambervale, CA"})
			s.near = map[string]string{sharedTemple + "|Ambervale, CA": "Temple Quillfeather Ambervale"}
			noState := s.camper(map[string]any{"address_city": "Ambervale", "address_state": state})
			s.congregation(noState, sharedTemple)
			neighbor := s.templeFamily("Ambervale", sharedTemple)

			s.mustSync()

			s.expect("no state", noState, "normalized_congregation", sharedTemple)
			s.expectMapped("no state", noState, categoryCongregation, sharedTemple)
			s.expect("neighbor", neighbor, "normalized_congregation", "Temple Quillfeather Ambervale")
		})
	}
}

// Staff may rename a town or put it under another one at any time. The registrar's merges name the
// town as it was, and a town renamed without its state would look like one abroad.
func TestCongregationsNear_ATownStaffRenamedKeepsItsAnswers(t *testing.T) {
	t.Parallel()
	s := newTempleSeason(t)
	near := s.templeFamily("Ambervale", sharedTemple)
	elsewhere := s.templeFamily("Larkmoor", sharedTemple)
	s.merge(categoryCongregation, "Quillfeather (Larkmoor, CA)", "Quillfeather Shul")
	s.alias(categoryCity, "Ambervale, CA", "Ambervale")
	s.merge(categoryCity, "Larkmoor, CA", "Coldwater Bend, CA")

	s.mustSync()

	s.expect("town", elsewhere, "normalized_city", "Coldwater Bend, CA")
	s.expect("near", near, "normalized_congregation", "Temple Quillfeather Ambervale")
	s.expect("elsewhere", elsewhere, "normalized_congregation", "Quillfeather Shul")
	s.expectMapped("elsewhere", elsewhere, categoryCongregation, "Quillfeather Shul")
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
