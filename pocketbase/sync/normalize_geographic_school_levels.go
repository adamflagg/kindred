package sync

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"

	"github.com/camp/kindred/pocketbase/fastapi"
)

// A school typed without its level ("Rosa Parks") is the one on the state's list only where
// exactly one school of that name is near the camper. That needs the camper's town, which the
// first call to the API does not have, so it is a second one, after names and towns are known.
// The rule itself is in bunking/geo_normalizer/school_levels.py.

const schoolLevelsPath = "/api/internal/school-levels"

// townAnswer is one typed school or synagogue from one town, and the name it is stored under so far.
type townAnswer struct {
	Value string `json:"value"`
	Name  string `json:"name"`
	Town  string `json:"town"`
}

type townAnswersRequest struct {
	Answers []townAnswer `json:"answers"`
}

// townJoin is an answer that its town gives another name.
type townJoin struct {
	Value string `json:"value"`
	Town  string `json:"town"`
	Name  string `json:"name"`
}

type townJoinsResponse struct {
	Joins []townJoin `json:"joins"`
}

type answerTownKey struct{ answer, town string }

// townQuestions collects the answers of one category that go to the API with their town.
type townQuestions struct {
	stored  map[string]normalizedEntry // what each typed answer is stored under so far
	decided map[string]bool            // names staff decided about, in lower case
	asked   map[answerTownKey]townAnswer
}

func (q *townQuestions) ask(answer, town string) {
	entry, ok := q.stored[answer]
	if !ok || town == "" || q.decided[strings.ToLower(answer)] || q.decided[strings.ToLower(entry.Canonical)] {
		return
	}
	q.asked[answerTownKey{answer, town}] = townAnswer{Value: answer, Name: entry.Canonical, Town: town}
}

// joinSchoolLevels fills lookup.schoolByTown for every answer staff decided nothing about.
func (n *NormalizeGeographicSync) joinSchoolLevels(
	ctx context.Context,
	lookup *normalizationLookup,
	data []attendeeGeoData,
	aliasOverrides, mergeOverrides map[string]map[string]string,
	rejectedOverrides map[string]map[string]bool,
	year int,
) error {
	decided, err := n.namesStaffDecided(categorySchool, year)
	if err != nil {
		return err
	}
	questions := townQuestions{stored: lookup.school, decided: decided, asked: make(map[answerTownKey]townAnswer)}
	for i := range data {
		d := &data[i]
		questions.ask(d.School, lookup.cityName(d.City, d.AddressState, d.AddressCountry, aliasOverrides, mergeOverrides))
	}
	// A parent or a sibling with no enrollment, whose column is written too
	var people []struct {
		School string `db:"school"`
		City   string `db:"address_city"`
		State  string `db:"address_state"`
	}
	err = n.App.DB().
		Select("school", "address_city", "address_state").Distinct(true).
		From("persons").
		Where(dbx.HashExp{"year": year}).
		WithContext(ctx).
		All(&people)
	if err != nil {
		return fmt.Errorf("loading the season's schools by town: %w", err)
	}
	for _, p := range people {
		questions.ask(p.School, lookup.cityNameAnyCountry(p.City, p.State, aliasOverrides, mergeOverrides))
	}
	lookup.schoolByTown, err = n.namesByTown(
		ctx, schoolLevelsPath, categorySchool, &questions, aliasOverrides, mergeOverrides, rejectedOverrides)
	return err
}

// namesByTown sends the questions and returns the names that change, without those staff rejected.
func (n *NormalizeGeographicSync) namesByTown(
	ctx context.Context,
	path, category string,
	questions *townQuestions,
	aliasOverrides, mergeOverrides map[string]map[string]string,
	rejectedOverrides map[string]map[string]bool,
) (map[answerTownKey]string, error) {
	names := make(map[answerTownKey]string)
	if len(questions.asked) == 0 {
		return names, nil
	}
	answers := slices.Collect(maps.Values(questions.asked))
	slices.SortFunc(answers, func(a, b townAnswer) int {
		return strings.Compare(a.Value+"\x00"+a.Town, b.Value+"\x00"+b.Town)
	})
	joins, err := callTownAPI(ctx, n.apiBaseURL()+path, answers)
	if err != nil {
		return nil, err
	}

	rejected := rejectedOverrides[category]
	for _, j := range joins {
		stored := followOverrides(j.Name, category, aliasOverrides, mergeOverrides)
		if !rejected[strings.ToLower(j.Name)] && !rejected[strings.ToLower(stored)] {
			names[answerTownKey{j.Value, j.Town}] = j.Name
		}
	}
	slog.Info("Checked answers against the family's town",
		"category", category, "answers", len(answers), "changed", len(names))
	return names, nil
}

// namesStaffDecided is every name of the category in a decision saved up to this season, in lower
// case: renamed, merged, approved or rejected. Staff's word is the last one.
//
// A school name counts from either end of a decision. A synagogue that others were put under does
// not: the registrar does that to listed names all the time, and it says nothing about the families
// from elsewhere who wrote the listed name itself.
func (n *NormalizeGeographicSync) namesStaffDecided(category string, year int) (map[string]bool, error) {
	records, err := n.App.FindRecordsByFilter(
		"geo_overrides", "category = {:category} && year <= {:year}", "", 0, 0,
		dbx.Params{"category": category, "year": year},
	)
	if err != nil {
		return nil, fmt.Errorf("loading the %s names staff decided: %w", category, err)
	}
	decided := make(map[string]bool)
	for _, record := range records {
		raw, name := record.GetString("raw_value"), record.GetString("canonical_name")
		names := []string{raw, name, record.GetString("merged_into")}
		if category == categoryCongregation {
			names = []string{cmp.Or(raw, name)}
		}
		for _, name := range names {
			if name != "" {
				decided[strings.ToLower(name)] = true
			}
		}
	}
	return decided, nil
}

// cityName is the town an address is stored under, or "" when the run has not seen it.
func (l *normalizationLookup) cityName(
	city, state, country string, aliasOverrides, mergeOverrides map[string]map[string]string,
) string {
	key := cityLookupKey(city, state, country)
	name, _ := resolveValueKeyed(city, key, categoryCity, l.city, aliasOverrides, mergeOverrides)
	return name
}

// cityNameAnyCountry is cityName for an address whose country isn't known: the name every country agrees on.
func (l *normalizationLookup) cityNameAnyCountry(
	city, state string, aliasOverrides, mergeOverrides map[string]map[string]string,
) string {
	key := cityLookupKey(city, state, "")
	name, _ := resolveValueKeyed(city, key, categoryCity, l.cityByState, aliasOverrides, mergeOverrides)
	return name
}

// schoolName is the name a typed school is stored under for a family in this town.
func (l *normalizationLookup) schoolName(
	school, town string, aliasOverrides, mergeOverrides map[string]map[string]string,
) (name string, confidence float64) {
	if joined, ok := l.schoolByTown[answerTownKey{school, town}]; ok {
		return followOverrides(joined, categorySchool, aliasOverrides, mergeOverrides), l.school[school].Confidence
	}
	return resolveValue(school, categorySchool, l.school, aliasOverrides, mergeOverrides)
}

func callTownAPI(ctx context.Context, endpoint string, answers []townAnswer) ([]townJoin, error) {
	body, err := json.Marshal(townAnswersRequest{Answers: answers})
	if err != nil {
		return nil, fmt.Errorf("marshaling request: %w", err)
	}
	req, err := fastapi.NewInternalRequest(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("building request to %s: %w", endpoint, err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := geoNormalizeClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("calling %s: %w", endpoint, err)
	}
	defer func() { _ = resp.Body.Close() }()
	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("reading response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s returned %d: %s", endpoint, resp.StatusCode, string(respBody))
	}
	var result townJoinsResponse
	if err := json.Unmarshal(respBody, &result); err != nil {
		return nil, fmt.Errorf("parsing response of %s: %w", endpoint, err)
	}
	return result.Joins, nil
}
