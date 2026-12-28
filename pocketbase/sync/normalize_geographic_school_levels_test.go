package sync

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// A school typed with and without its level (ruling 132). Which listed school is near a town
// is decided in Python (bunking/geo_normalizer/school_levels.py); these check that every
// person is asked about with their own town, and that staff's word wins over the answer.

// answerByTown stands in for both routes that need the family's town, and returns what it was asked.
func (s *geoSeason) answerByTown(w http.ResponseWriter, r *http.Request, names map[string]string) []townAnswer {
	var req townAnswersRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		s.t.Errorf("decoding request: %v", err)
	}
	resp := townJoinsResponse{}
	for _, a := range req.Answers {
		if name, ok := names[a.Value+"|"+a.Town]; ok {
			resp.Joins = append(resp.Joins, townJoin{Value: a.Value, Town: a.Town, Name: name})
		}
	}
	_ = json.NewEncoder(w).Encode(resp)
	return req.Answers
}

// failRoute stands in front of the season's API and fails that one route.
func failRoute(t *testing.T, apiURL, path string) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == path {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		http.Redirect(w, r, apiURL+r.URL.Path, http.StatusTemporaryRedirect)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func pearmainFrom(town string) map[string]any {
	return map[string]any{"school": "Pearmain", "address_city": town, "address_state": "CA"}
}

func newPearmainSeason(t *testing.T) *geoSeason {
	t.Helper()
	s := newGeoSeason(t, nil)
	s.joins = map[string]string{"Pearmain|Ambervale, CA": "Pearmain Middle"}
	return s
}

func TestSchoolLevels_OnlyTheFamiliesNearTheSchoolJoinIt(t *testing.T) {
	t.Parallel()
	s := newPearmainSeason(t)
	near := s.camper(pearmainFrom("Ambervale"))
	sibling := s.relative(pearmainFrom("Ambervale"))
	elsewhere := s.camper(pearmainFrom("Larkmoor"))
	noAddress := s.camper(map[string]any{"school": "Pearmain"})

	s.mustSync()

	s.expect("camper near the school", near, "normalized_school", "Pearmain Middle")
	s.expectMapped("camper near the school", near, categorySchool, "Pearmain Middle")
	s.expect("sibling with no enrollment", sibling, "normalized_school", "Pearmain Middle")
	s.expect("camper from elsewhere", elsewhere, "normalized_school", "Pearmain")
	s.expectMapped("camper from elsewhere", elsewhere, categorySchool, "Pearmain")
	s.expect("camper with no address", noAddress, "normalized_school", "Pearmain")
}

func TestSchoolLevels_AsksOnceForEachAnswerAndTown(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, map[string]string{"pearmian": "Pearmain", "Ambervle": "Ambervale"})
	s.camper(pearmainFrom("Ambervale"))
	s.camper(pearmainFrom("Ambervle"))
	s.camper(map[string]any{"school": "pearmian", "address_city": "Larkmoor", "address_state": "CA"})
	s.relative(pearmainFrom("Larkmoor"))

	s.mustSync()

	want := []townAnswer{
		{Value: "Pearmain", Name: "Pearmain", Town: "Ambervale, CA"},
		{Value: "Pearmain", Name: "Pearmain", Town: "Larkmoor, CA"},
		{Value: "pearmian", Name: "Pearmain", Town: "Larkmoor, CA"},
	}
	if !slices.Equal(s.asked, want) {
		t.Errorf("asked %+v, want %+v", s.asked, want)
	}
}

func TestSchoolLevels_ANameStaffDecidedIsLeftAlone(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		save func(*geoSeason)
		want string
	}{
		"renamed": {func(s *geoSeason) { s.alias(categorySchool, "pearmain", "Pearmain Annex") }, "Pearmain Annex"},
		"merged":  {func(s *geoSeason) { s.merge(categorySchool, "Pearmain", "Pearmain Annex") }, "Pearmain Annex"},
		"chosen for another name": {
			func(s *geoSeason) { s.alias(categorySchool, "Pearmane", "Pearmain") }, "Pearmain",
		},
		"another merged into it": {
			func(s *geoSeason) { s.merge(categorySchool, "Pearmain Annex", "Pearmain") }, "Pearmain",
		},
		"approved": {
			func(s *geoSeason) {
				s.override("canonical", categorySchool, map[string]any{"canonical_name": "Pearmain"})
			},
			"Pearmain",
		},
		"approved for next season, which counts here too": {
			func(s *geoSeason) {
				s.override("canonical", categorySchool,
					map[string]any{"canonical_name": "Pearmain", "year": overrideYear + 1})
			},
			"Pearmain",
		},
		"rejected": {
			func(s *geoSeason) {
				s.override("rejected", categorySchool, map[string]any{"canonical_name": "Pearmain"})
			},
			"Pearmain",
		},
		"the listed name rejected": {
			func(s *geoSeason) {
				s.override("rejected", categorySchool, map[string]any{"canonical_name": "Pearmain Middle"})
			},
			"Pearmain",
		},
		// Staff's name for the listed school is where its campers are, so the join ends there too.
		"the listed name renamed": {
			func(s *geoSeason) { s.alias(categorySchool, "Pearmain Middle", "Pearmain Academy") }, "Pearmain Academy",
		},
		"the listed name merged": {
			func(s *geoSeason) { s.merge(categorySchool, "Pearmain Middle", "Pearmain Academy") }, "Pearmain Academy",
		},
		"the name it was merged into rejected": {
			func(s *geoSeason) {
				s.merge(categorySchool, "Pearmain Middle", "Pearmain Academy")
				s.override("rejected", categorySchool, map[string]any{"canonical_name": "Pearmain Academy"})
			},
			"Pearmain",
		},
		// A town's or a synagogue's name is another matter.
		"a town of the name": {func(s *geoSeason) { s.alias(categoryCity, "Pearmain", "Larkmoor") }, "Pearmain Middle"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newPearmainSeason(t)
			camper := s.camper(pearmainFrom("Ambervale"))
			sibling := s.relative(pearmainFrom("Ambervale"))
			tc.save(s)

			s.mustSync()

			for who, person := range map[string]*core.Record{"camper": camper, "sibling": sibling} {
				s.expect(who, person, "normalized_school", tc.want)
			}
		})
	}
}

// Going on without the answer would put the two rows back apart until the next night.
func TestSchoolLevels_AFailedAnswerEndsTheRunBeforeAnyWrite(t *testing.T) {
	t.Parallel()
	s := newPearmainSeason(t)
	camper := s.camper(pearmainFrom("Ambervale"))
	s.mustSync()
	s.apiURL = failRoute(t, s.apiURL, schoolLevelsPath)

	if _, err := s.sync(); err == nil {
		t.Error("the run went on without the answer")
	}
	s.expect("camper", camper, "normalized_school", "Pearmain Middle")
}
