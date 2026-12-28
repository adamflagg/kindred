package geonames

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

const (
	sentence = "We belong to Quillfeather Shul"
	approved = "Our Oakdale Shul"
	named    = "Congregation Quillfeather"
	// One camper has one answer (owner ruling 265); a list of campers says "Other answers".
	oneAnswer = `"normalized_congregation":"Other answer"`
)

type familyAnswerCases struct {
	Words []struct {
		Answer      string `json:"answer"`
		AboutFamily bool   `json:"about_family"`
	} `json:"words"`
	Settled []struct {
		Case    string           `json:"case"`
		Season  int              `json:"season"`
		Rows    []map[string]any `json:"rows"`
		Settled bool             `json:"settled"`
	} `json:"settled"`
}

func loadFamilyAnswerCases(t *testing.T) (cases familyAnswerCases) {
	t.Helper()
	raw, err := os.ReadFile("../../tests/fixtures/family_answer_cases.json")
	must(t, err)
	must(t, json.Unmarshal(raw, &cases))
	if len(cases.Words) == 0 || len(cases.Settled) == 0 {
		t.Fatal("the shared cases are empty")
	}
	return cases
}

func TestASentenceAboutTheFamilyIsToldFromAName(t *testing.T) {
	for _, tc := range loadFamilyAnswerCases(t).Words {
		if got := aboutFamily.MatchString(tc.Answer); got != tc.AboutFamily {
			t.Errorf("%q about the family = %v, want %v", tc.Answer, got, tc.AboutFamily)
		}
	}
}

func TestWhichNamesAreSettledOnGeoData(t *testing.T) {
	const answer = "Our Shul"
	for _, tc := range loadFamilyAnswerCases(t).Settled {
		t.Run(tc.Case, func(t *testing.T) {
			s := newServer(t)
			for _, row := range tc.Rows {
				fields := map[string]any{"category": "congregation"}
				for key, value := range row {
					if value == "ANSWER" {
						value = answer
					}
					fields[key] = value
				}
				s.saved(fields)
			}
			got, err := settledSynagogue(s.app, answer, tc.Season)
			must(t, err)
			if got != tc.Settled {
				t.Errorf("settled = %v, want %v", got, tc.Settled)
			}
		})
	}
}

// people seeds a camper per synagogue, each with a sign-up that points at them.
func (s *server) people(t *testing.T, synagogues ...string) (firstID string) {
	t.Helper()
	open := `@request.auth.id != ""`
	persons := core.NewBaseCollection("persons")
	persons.Fields.Add(&core.TextField{Name: "first_name"}, &core.TextField{Name: "normalized_congregation"},
		&core.NumberField{Name: "year"})
	persons.ListRule, persons.ViewRule = &open, &open
	must(t, s.app.Save(persons))
	attendees := core.NewBaseCollection("attendees")
	attendees.Fields.Add(&core.RelationField{Name: "person", CollectionId: persons.Id, MaxSelect: 1})
	attendees.ListRule, attendees.ViewRule = &open, &open
	must(t, s.app.Save(attendees))

	for _, synagogue := range synagogues {
		person := core.NewRecord(persons)
		person.Load(map[string]any{"first_name": "Pilar", "normalized_congregation": synagogue, "year": 2026})
		must(t, s.app.Save(person))
		attendee := core.NewRecord(attendees)
		attendee.Set("person", person.Id)
		must(t, s.app.Save(attendee))
		if firstID == "" {
			firstID = person.Id
		}
	}
	return firstID
}

func (s *server) read(who, path string) (status int, body string) {
	req := httptest.NewRequest(http.MethodGet, "/api/collections/"+path, http.NoBody)
	req.Header.Set("Authorization", s.tokens[who])
	rec := httptest.NewRecorder()
	s.mux.ServeHTTP(rec, req)
	return rec.Code, rec.Body.String()
}

// Owner ruling 219: the camper page reads persons straight from PocketBase, which is open to everyone signed in.
func TestAFamilysSentenceIsReadWithTheGeoDataPermissionOnly(t *testing.T) {
	s := newServer(t)
	s.account("viewer", "users", "pilar.birdsong@example.com", map[string]any{
		"cached_permissions": []string{"bunking.manage"},
	})
	first := s.people(t, sentence, approved, named)
	s.saved(map[string]any{"category": "congregation", "override_type": "canonical", "canonical_name": approved})

	for who, words := range map[string]bool{"viewer": false, "editor": true, "admin": true, "service": true} {
		for path, all := range map[string]bool{
			"persons/records": true,
			"persons/records?fields=normalized_congregation":           true,
			"attendees/records?expand=person":                          true,
			"persons/records/" + first:                                 false,
			"persons/records?filter=" + url.QueryEscape("year = 2026"): true,
		} {
			status, body := s.read(who, path)
			if status != http.StatusOK {
				t.Fatalf("%s, %s: %d %s", who, path, status, body)
			}
			if got := strings.Contains(body, sentence); got != words {
				t.Errorf("%s, %s: the sentence was sent = %v, want %v", who, path, got, words)
			}
			if got := strings.Contains(body, oneAnswer); got == words {
				t.Errorf("%s, %s: %s was sent = %v, want %v", who, path, oneAnswer, got, !words)
			}
			if all && (!strings.Contains(body, approved) || !strings.Contains(body, named)) {
				t.Errorf("%s, %s: a synagogue's name is missing: %s", who, path, body)
			}
		}
	}
}

// Asking who wrote a word would give the sentence away one guess at a time.
func TestNobodyWithoutThePermissionAsksByASynagogue(t *testing.T) {
	s := newServer(t)
	s.account("viewer", "users", "pilar.birdsong@example.com", nil)
	s.people(t, sentence)
	for _, path := range []string{
		"persons/records?filter=" + url.QueryEscape(`normalized_congregation ~ "belong"`),
		"persons/records?sort=-normalized_congregation",
		"attendees/records?filter=" + url.QueryEscape(`person.normalized_congregation ~ "belong"`),
		"attendees/records?sort=person.normalized_congregation",
	} {
		if status, body := s.read("viewer", path); status != http.StatusBadRequest || strings.Contains(body, "items") {
			t.Errorf("viewer, %s: %d %s", path, status, body)
		}
		if status, body := s.read("editor", path); status != http.StatusOK {
			t.Errorf("editor, %s: %d %s", path, status, body)
		}
	}
}
